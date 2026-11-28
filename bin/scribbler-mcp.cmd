@echo off
rem Starts the Scribbler chat bridge on Windows (scribbler-mcp beside this file is for macOS and Linux).
rem The bridge is a local stdio MCP server: it reads and writes files in %APPDATA%\Scribbler\Bridge
rem and opens no network connection.
setlocal
set "node=%USERPROFILE%\.scribbler\bin\node.exe"
set "server=%USERPROFILE%\.scribbler\Bridge\server.mjs"
if not exist "%node%" goto missing
if not exist "%server%" goto missing
"%node%" "%server%"
exit /b %errorlevel%
:missing
echo Scribbler is not installed on this computer. Download it from https://tryscribbler.com and open it once; then run /reload-plugins. 1>&2
exit /b 1
