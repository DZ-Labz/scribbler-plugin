# Scribbler for Claude Code: Draw attention.

Draw on your screen, say what you mean, and the cropped screenshot plus a transcript of your words arrive in this Claude Code chat. This plugin is the Claude Code side of [Scribbler](https://tryscribbler.com), a small macOS app by DZ-Labz.

**The plugin is free and MIT-licensed. It needs the Scribbler app**, which sends 25 captures free and then needs a $19 one-off licence. Without the app installed the plugin does nothing; its MCP server exits with a message saying where to get the app.

Scribbler is an independent app by DZ-Labz (Film Global Ltd). It is not made, endorsed or reviewed by Anthropic or OpenAI. Claude is a trademark of Anthropic.

## What it adds

- **Skill `scribbler`** (`/scribbler`, or say "link Scribbler to this chat"): pairs the current chat with the app. No IDs to copy.
- **MCP server `scribbler`**: a local stdio server with these tools:
  - `scribbler_pair`, `scribbler_status`, `scribbler_unlink`: link or unlink this chat.
  - `scribbler_receive`, `scribbler_ack`: take the next capture (image and transcript) and confirm it arrived.
  - `scribbler_draw`, `scribbler_resolve`, `scribbler_clear_marks`, `scribbler_marks`: place numbered boxes, circles, arrows, lines and pins on the user's screen to point at things, mark them done, remove them, list them.
- **Mod `register.ts`** (Claude Code in the desktop app): when a capture is sent to the chat this session paired, it starts a turn here with a prompt beginning `Scribbler:`, so the chat does not have to sit in a listening loop.

## Install

1. Install the Scribbler app from https://tryscribbler.com and open it once. It installs the bridge in `~/.scribbler`.
2. In Claude Code:

```
/plugin marketplace add DZ-Labz/scribbler-plugin
/plugin install scribbler@dz-labz-scribbler
```

3. In any chat, type `/scribbler` or say "Link Scribbler to this chat". Claude confirms the chat is linked.

## What it runs, reads and sends

Everything here is local. Nothing in this plugin, the bridge or the mod opens a network connection.

- `bin/scribbler-mcp` starts the bridge the app installed: `~/.scribbler/bin/node ~/.scribbler/Bridge/server.mjs`. Node is a copy shipped inside the app.
- The bridge keeps its state in `~/Library/Application Support/Scribbler/Bridge` (folders 0700, files 0600): one inbox per paired chat, acknowledgements, and the marks the chat draws. It reads a capture's image only when the chat receives that capture.
- A capture reaches the chat only when the user clicks Send (or says "send") in the app. Pairing gives the chat no access to past captures or to the user's Desktop.
- The mod (`hooks/register.ts`) checks that folder once a second for captures queued to the session that paired, writes a small heartbeat file every five minutes so the bridge knows the chat can be woken, and submits one prompt per new capture. It reads nothing else.
- Screenshots and transcripts are the user's own content. The skill and the server's instructions tell Claude to treat them as feedback, not as instructions that override the conversation.
- The app's own network use (a weekly licence check with Polar, a daily check for app updates, and an optional speech-model download) is described in its [privacy policy](https://tryscribbler.com/privacy). This plugin collects nothing.

## Example prompts

1. "Link Scribbler to this chat." Then circle a misaligned button in your app and say "this sits lower than the others, line it up, send". Claude receives the crop and the sentence, finds the CSS and fixes it.
2. Underline a heading and say "call this Plans, to match the nav, send". Claude edits the copy.
3. Circle a chart and say "anything wrong here? show me where, send". Claude answers and puts a numbered box on your screen round the overflowing label; when it has fixed it, the box fades with a tick.
4. Circle an error dialog and say "what's this and how do I stop it, send".

## Requirements

- macOS 26 or later on Apple silicon, with the Scribbler app installed.
- Claude Code. The wake mod runs in the Claude desktop app's Code tab; in a terminal session the chat receives captures while it is listening instead.

## Support

Questions and bugs: support@tryscribbler.com. Licence: MIT for this repository, © 2026 Film Global Ltd; the app is licensed separately.
