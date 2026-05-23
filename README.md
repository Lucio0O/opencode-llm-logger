# LLM Logger — OpenCode Plugin

Record every LLM interaction in OpenCode sessions: messages, tool calls, model params, provider info, and compaction history — browsable via a built-in web viewer.

```
opencode_llm_logs/
  {sessionID}.meta.json      # Session metadata (title, model, agent, time)
  {sessionID}.jsonl           # Per-turn log (JSONL, one line = one turn)
  {sessionID}.defs.json       # Tool definitions snapshot
  {sessionID}.mcp.json        # MCP server list
```

## Features

- **Automatic capture** — no manual action needed after install
- **Full session context** — system prompt, user/assistant messages, tool calls & outputs, response token counts & cost
- **Tool source detection** — distinguishes `builtin`, `MCP`, `skill`, and `task` tools
- **Model params & headers** — logs temperature, topP, agent, provider, and raw chat headers per turn
- **Compaction tracking** — records when session compaction occurs, auto-continue settings, and overflow state
- **Safety truncation** — large fields (>100KB) and huge payloads (>500KB) are truncated to keep logs sane
- **Built-in web viewer** — browse sessions, search, inspect turn-level detail with collapsible sections (dark theme)
- **Zero config** — works out of the box; logs are written to `~/.local/share/opencode/llm-logs/`

## Installation

Clone or copy the plugin directory under your OpenCode config:

```jsonc
// ~/.config/opencode/opencode.json
{
  "plugin": [
    "./plugins/llm-logger"    // path to this plugin
  ]
}
```

Restart OpenCode. Logs will appear automatically in `~/.local/share/opencode/llm-logs/`.

> **Note:** The `@opencode-ai/plugin` dependency in `package.json` is a placeholder for future type definitions and is not required at runtime.

## Quick Start

After a few sessions, launch the viewer:

```bash
node ~/.config/opencode/plugins/llm-logger/viewer/server.js
```

Or on Windows, double-click `start-viewer.bat` (included in the plugin directory).

## Web Viewer

The viewer is a standalone dark-theme SPA served by a zero-dependency Node.js HTTP server.

| Page | Description |
|------|-------------|
| Session list (sidebar) | Title, model, turn count, last activity time |
| Search | Full-text search across session titles, IDs, and all turn content |
| Turn list | Chronological turns with tool names, token counts, and cost badges |
| Detail tabs | System prompt, request messages, response (with parts), tools (input/output/definition), headers |
| Tool cards | Source badge (`builtin`/`MCP`/`skill`/`task`), collapsible input/output sections, tool definition, execution duration |
| Params bar | Provider, agent, temperature, topP, maxOutputTokens |
| Compaction notice | Auto-continue status and overflow info |
| Stats bar | Token counts (input/output), total cost per turn |

### Viewer API

The viewer server exposes a REST API for programmatic access:

| Route | Description |
|-------|-------------|
| `GET /api/sessions` | List all sessions (optional `?q=` search) |
| `GET /api/sessions/:id` | Turn summaries for a session |
| `GET /api/sessions/:id/:turn` | Single turn detail |
| `GET /api/sessions/:id/all` | All turns |
| `GET /api/sessions/:id?raw` | Raw JSONL content |
| `GET /api/sessions/:id?defs` | Tool definitions |

## Hooks

The plugin hooks into these OpenCode lifecycle events:

| Hook | Purpose |
|------|---------|
| `experimental.chat.system.transform` | Capture system prompt |
| `experimental.chat.messages.transform` | Capture request messages (triggers a new turn) |
| `experimental.session.compacting` | Record compaction events |
| `experimental.compaction.autocontinue` | Record auto-continue and overflow state |
| `event` | Handle session lifecycle, message updates, MCP tool changes |
| `tool.definition` | Index tool definitions |
| `chat.params` | Capture model parameters per turn |
| `chat.headers` | Capture raw chat headers |
| `tool.execute.before` | Log tool call start |
| `tool.execute.after` | Log tool output and duration |

## Data Safety

- Fields longer than 100 KB are truncated with `...[TRUNCATED]`
- Arrays with more than 200 items are trimmed
- Total JSONL line size is capped at 500 KB
- Stringification errors never break the plugin — fallback to `{_error: "..."}`
- Recursive objects are caught with a depth limit

## License

MIT
