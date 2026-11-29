#!/bin/sh
# Starts the Overclock MCP server from a plugin install. The repo ships a prebuilt bundle (dist/, dependencies
# included) and the compiled contracts (build/), so the first start needs no `npm install` and no compile and
# answers in about a second; Claude Code gives an MCP server 30 s to connect.
# Fallback for a checkout without them: install the runtime dependencies (to stderr, so the stdio channel
# stays clean), then run from source.
cd "$(dirname "$0")/.." || exit 1
if [ -f dist/overclock-mcp.js ] && [ -f build/Overclock.json ]; then
  exec node dist/overclock-mcp.js "$@"
fi
if [ ! -d node_modules/@modelcontextprotocol/sdk ]; then
  npm install --omit=dev --no-audit --no-fund >&2 || exit 1
fi
exec node bin/overclock-mcp.js "$@"
