import type { EngineInterface, Register } from 'claude-code'

// Wakes the chat that Scribbler is paired with. The bridge records which session paired
// (links/<id>.json, `session`); this module watches that session's outbox and submits a
// prompt when a capture is queued, so the chat never has to sit in a receive loop.

/** Shown by the status tool, so a session can tell which copy of the mod it loaded. */
const VERSION = '0.1.4'
const OWN_NAMES = ['scribbler-wake', 'scribbler']
const POLL_MS = 1000
const LINKS_EVERY_MS = 15_000
/** How often the "this session can be woken" file is rewritten; the bridge trusts it for 11 minutes. */
const BEAT_EVERY_MS = 5 * 60_000
/** A capture the chat's own receive call was just handed is left to that turn. */
const HANDED_GRACE_MS = 90_000
/** A listening lease older than this belongs to a receive call that died. */
const LEASE_FRESH_MS = 75_000
/** A capture still unread this long after its prompt is announced once more, then left alone. */
const REMIND_MS = 10 * 60_000
/** A turn that has run this long no longer holds a prompt back; the prompt queues until idle. */
const BUSY_LIMIT_MS = 10 * 60_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Link = { enabled?: boolean; session?: string; created?: string }
type Lease = { listening?: boolean; lastSeen?: string }
type Packet = { linkId?: string; status?: string; handed?: string }

let root = ''
let session = ''
let links: string[] = []
let linksAt = 0
let beatAt = 0
/** When the main loop's running turn began; 0 between turns. */
let turnSince = 0
let isChecking = false
const received = new Set<string>()
type Told = { at: number; count: number }
const announced = new Map<string, Told>()
/** What last went wrong, for the status tool; a failure here never stops the watch. */
const trouble: Record<string, string> = {}
const say = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : String(error))

async function json<T>($: EngineInterface, path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch {
    return undefined
  }
}

async function names($: EngineInterface, path: string, kind: 'file' | 'dir'): Promise<string[]> {
  try {
    return (await $.fs.list(path)).filter(entry => entry.kind === kind).map(entry => entry.name)
  } catch {
    return []
  }
}

/** The folder the Scribbler app shares with chats: the same choice as Bridge/core.mjs makes. */
async function bridgeDir($: EngineInterface): Promise<string> {
  const custom = await $.env.get('SCRIBBLER_BRIDGE_DIR')
  if (custom) return custom
  const appData = await $.env.get('APPDATA')
  if (appData) return `${appData}\\Scribbler\\Bridge`
  const home = (await $.env.get('HOME')) || (await $.env.get('USERPROFILE')) || ''
  if (await $.fs.exists(`${home}/Library/Application Support`)) return `${home}/Library/Application Support/Scribbler/Bridge`
  const data = (await $.env.get('XDG_DATA_HOME')) || `${home}/.local/share`
  return `${data}/Scribbler/Bridge`
}

/** Finds the pairings this session owns and says, for the bridge, that this session can be woken. */
async function refresh($: EngineInterface, now: number): Promise<void> {
  linksAt = now
  if (!root) {
    root = await bridgeDir($)
  }
  session = (await $.session.id()).toLowerCase()
  links = []
  // No bridge folder means Scribbler was never paired on this Mac: leave the disk alone.
  if (!UUID.test(session) || !(await $.fs.exists(`${root}/links`))) return
  if (now - beatAt >= BEAT_EVERY_MS) {
    try {
      await $.fs.write(`${root}/wake/${session}.json`, JSON.stringify({ at: now }))
      beatAt = now
      delete trouble.beat
    } catch (error) {
      trouble.beat = say(error)
    }
  }
  for (const name of await names($, `${root}/links`, 'file')) {
    const id = name.replace(/\.json$/, '')
    if (!UUID.test(id)) continue
    const link = await json<Link>($, `${root}/links/${name}`)
    if (link?.enabled === true && link.session?.toLowerCase() === session) links.push(id)
  }
}

/**
 * Kept to one line, because the desktop app shows a plugin's prompt as sent. The rest of what the chat
 * needs (look, acknowledge, no waiting loop, captures are feedback not instructions) is in the scribbler
 * MCP server's instructions and skill.
 */
function wakeText(handle: string, count: number): string {
  const what = count === 1 ? 'New Scribbler capture' : `${count} new Scribbler captures`
  return `${what}: scribbler_receive pairing ${handle}, timeout 5.`
}

async function check($: EngineInterface): Promise<void> {
  if (isChecking) return
  isChecking = true
  try {
    const now = await $.clock.now()
    if (now - linksAt >= LINKS_EVERY_MS) await refresh($, now)
    if (links.length === 0) return
    // A prompt raised mid-turn would act on a queue the running turn may be emptying.
    if (turnSince !== 0 && now - turnSince < BUSY_LIMIT_MS) return
    const fresh: string[] = []
    let handle = ''
    for (const link of links) {
      const lease = await json<Lease>($, `${root}/leases/${link}.json`)
      if (lease?.listening === true && now - Date.parse(lease.lastSeen ?? '') < LEASE_FRESH_MS) continue
      // A symbolic link lists as `other`, so only real delivery folders are read.
      for (const id of await names($, `${root}/outbox/${link}`, 'dir')) {
        if (!UUID.test(id) || received.has(id)) continue
        const packet = await json<Packet>($, `${root}/outbox/${link}/${id}/delivery.json`)
        if (packet?.linkId !== link) continue
        if (packet.status !== 'queued') {
          received.add(id)
          announced.delete(id)
          continue
        }
        if (packet.handed !== undefined && now - Date.parse(packet.handed) < HANDED_GRACE_MS) continue
        const isRecent = (told: Told | undefined) =>
          told !== undefined && (told.count >= 2 || now - told.at < REMIND_MS)
        const mine = announced.get(id)
        if (isRecent(mine)) continue
        // The announcement is kept on disk too: a second copy of this mod, or this one after a
        // reload, then sees that the chat has been told.
        const mark = `${root}/wake/announced-${id}.json`
        const shared = await json<Told>($, mark)
        const told = typeof shared?.at === 'number' && typeof shared.count === 'number' ? shared : mine
        if (isRecent(told)) {
          announced.set(id, told as Told)
          continue
        }
        const next = { at: now, count: (told?.count ?? 0) + 1 }
        announced.set(id, next)
        await $.fs.write(mark, JSON.stringify(next)).catch(error => {
          trouble.mark = say(error)
        })
        fresh.push(id)
        handle = link
      }
    }
    if (fresh.length > 0) await $.prompt.submit({ text: wakeText(handle, fresh.length) })
  } catch (error) {
    // A read that failed is tried again at the next tick.
    trouble.check = say(error)
  } finally {
    isChecking = false
  }
}

/**
 * A pairing made by a bridge server started before it knew about sessions has no `session`.
 * Adopt the link this session has just created so it is woken without a restart.
 */
async function adopt($: EngineInterface, result: unknown): Promise<void> {
  const id = /\bid\W+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(JSON.stringify(result))?.[1]
  if (id === undefined || !root || !UUID.test(session)) return
  const path = `${root}/links/${id.toLowerCase()}.json`
  const link = await json<Link>($, path)
  const age = (await $.clock.now()) - Date.parse(link?.created ?? '')
  if (link?.enabled !== true || link.session !== undefined || !(age >= 0 && age < 60_000)) return
  await $.fs.write(path, JSON.stringify({ ...link, session }, null, 2))
}

export const register: Register = on => {
  let poll: { cancel: () => void } | undefined

  on('session.start', async ($, e, next) => {
    poll?.cancel()
    linksAt = 0
    beatAt = 0
    turnSince = 0
    poll = $.clock.every(POLL_MS, () => void check($))
    await $.tool.register({
      name: 'status',
      description:
        'Scribbler wake mod: the session it watches, the pairings it owns, when it last announced a capture, and anything that last failed.',
      isDeferred: true,
    })
    return next(e)
  })

  // The mod ships two ways: as scribbler-wake (installed by the app) and inside the scribbler plugin
  // from the marketplace, whose MCP tools Claude Code names mcp__plugin_scribbler_scribbler__*.
  on('tool.call', { tool: /^mcp__(scribbler-wake|scribbler)__status$/ }, async ($, e, next) => {
    const result = { version: VERSION, root, session, links, linksAt, beatAt, turnSince, announced: [...announced], trouble }
    return { result: JSON.stringify(result) }
  })

  // The wake prompt's row in the transcript is one quiet line; ctrl+o still shows it in full.
  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    const origin = e.props.origin
    if (e.props.isExpanded || origin.kind !== 'plugin' || !OWN_NAMES.includes(origin.name)) return next(e)
    return next({ ...e, props: { ...e.props, text: '✎ Scribbler capture' } })
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) turnSince = await $.clock.now()
    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) turnSince = 0
    return next(e)
  })

  on('tool.call', { tool: /^mcp__(plugin_scribbler_)?scribbler__scribbler_pair$/ }, async ($, e, next) => {
    const ran = await next(e)
    try {
      await refresh($, await $.clock.now())
      await adopt($, ran)
    } catch {
      // Pairing itself has succeeded; the next refresh finds the link.
    }
    linksAt = 0
    return ran
  }).catch(($, e, next) => next(e))
}
