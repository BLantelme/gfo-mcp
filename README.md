# GFO-MCP – Gated File Organiser

[![CI](https://github.com/BLantelme/gfo-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/BLantelme/gfo-mcp/actions/workflows/ci.yml)
[![Licence: Apache-2.0](https://img.shields.io/badge/licence-Apache--2.0-blue.svg)](LICENSE)
[![GFO – Gated File Organiser MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/BLantelme/gfo-mcp/badges/score.svg)](https://glama.ai/mcp/servers/BLantelme/gfo-mcp)

**[⬇ Download the latest version (gfo-mcp.mcpb)](https://github.com/BLantelme/gfo-mcp/releases/latest/download/gfo-mcp.mcpb)** – for Claude Desktop on Windows and macOS · [all releases](https://github.com/BLantelme/gfo-mcp/releases) · [installation](#installation)

An [MCP](https://modelcontextprotocol.io) server that lets an AI assistant such as Claude **move, rename and create folders inside one local folder**. Every change is submitted as a batch that **you approve on a local approval page** before anything happens. There is **no delete, no copy and no overwrite**, and every action is written to an **audit log**.

Typical use: tidying or sorting within a **Google Drive, OneDrive or Dropbox folder synced to your computer** with Claude's help, without giving it general access to your file system.

> Not affiliated with Anthropic or Google.

## Status and scope

This first version solves one concrete problem: **letting an AI assistant tidy up an existing, locally synced document folder (e.g. Google Drive for Desktop) under human control**, because the cloud connectors cannot move or rename existing files. It deliberately does only that.

Further development is tracked in the [issues](https://github.com/BLantelme/gfo-mcp/issues). Ideas, reviews and reports are welcome – version 0.2.0 already incorporates the findings of an external code review.

## Why

Organising a document archive with an AI assistant works well: it reads a scan, suggests the right folder and a consistent file name. Carrying out the move is the hard part:

- **Cloud connectors can be too limited.** For example, the Google Drive connector in Claude can usually only change files it created itself ([background](https://github.com/anthropics/claude-ai-mcp/issues/1357)). Moving or renaming your existing files is refused.
- **General file-system access is too broad.** A shell or a generic file server would let the assistant delete or overwrite anything.

GFO sits in between: a deliberately small set of operations, confined to one folder, gated by your approval, and fully logged. With Google Drive for Desktop, OneDrive or Dropbox, a move in the local folder syncs as a real move in the cloud – the file keeps its identity, history and sharing.

## How it works

```
Claude ──list_dir──────────▶ GFO ── reads names and metadata (never contents)
Claude ──submit_batch──────▶ GFO ── validates everything, does not start execution
                              │
                              ▼
                 Approval page (http://127.0.0.1, your browser)
                 ┌────────────────────────────────────────────┐
                 │ ☑ move  Scan In/scan_0815.pdf → Tax/2026/… │
                 │ ☑ mkdir Insurance/2027                     │
                 │ [Approve selected]   [Reject batch]        │
                 └────────────────────────────────────────────┘
                              │ you approve
                              ▼
                 GFO re-checks each operation, executes, logs
Claude ──batch_status──────▶ GFO ── per-operation results
```

## Safety model

**What GFO guarantees (enforced in code, independent of the assistant):**

| Guarantee | How |
|---|---|
| No deletion | There is no delete operation. Moving across drives (which the OS would turn into copy + delete) is refused. |
| No overwriting | A target that already exists is refused at validation and again immediately before execution. On Windows the move itself is done so that the operating system refuses an occupied target (atomic). On macOS and Linux the final check happens immediately before the move (see below). |
| One folder only | Paths are relative to the configured root. Absolute paths, `..`, symbolic links and Windows junctions anywhere on the way are refused; the resolved real path must lie inside the root. |
| Human approval | Nothing runs at submission of the batch. Only a click on the local approval page executes a batch. You can deselect single operations. The page's access token is handed only to your browser and never to the assistant, so it cannot open the page or approve on its own (see [The approval page](#the-approval-page)). |
| Audit trail | Submissions, decisions and every result are appended to `gfo-audit.jsonl` and flushed to disk. The log folder is hidden from the assistant and protected, even if it lies inside the root – including against moving or renaming a folder that contains it. |
| Protected names | Names you configure (e.g. `passwords.txt`, or with wildcards `pw.*`) are hidden from listings and can never be touched. A folder that contains a protected item cannot be moved or renamed either, so protected items never move along with their folder. |
| Valid names | New names must be valid on Windows, macOS and cloud sync clients (no reserved names, no forbidden characters, no trailing dot or space). |
| Approval page locked down | Listens on `127.0.0.1` only, requires a random per-start token, rejects foreign `Host` and `Origin` headers, strict Content Security Policy. |

**What GFO is not:**

- **Not an operating-system sandbox.** GFO runs with your user rights and confines itself. It protects against mistakes of the assistant, not against malware on your computer.
- **Not a backup.** Executed batches can be reversed with `undo_batch`, but keep your usual backups.
- **No protection against other tools.** Protected names and the folder limit apply to GFO only. A cloud connector or another tool with access to the same files is not restricted by GFO.
- **Not a content reader.** GFO never opens files. The assistant needs another source (e.g. a read-only cloud connector) to know what a document contains.
- **Not fully atomic on macOS and Linux.** Node.js offers no "move without replacing" there, so GFO checks the target immediately before the move. A file created by another program at the very same name in exactly that moment could be replaced. On Windows the operating system itself refuses an occupied target.
- **No protection if you hand over your browser.** If you let an assistant control the browser in which the approval page is open (e.g. Claude in Chrome), it could click "Approve" there. Keep the approval page in a browser the assistant does not control.

## Installation

### Claude Desktop (Windows, macOS)

1. Download [`gfo-mcp.mcpb`](https://github.com/BLantelme/gfo-mcp/releases/latest/download/gfo-mcp.mcpb) (latest version; versioned files are on the [Releases](https://github.com/BLantelme/gfo-mcp/releases) page).
2. Double-click it (or drag it onto Claude Desktop) and click **Install**.
3. Fill in the settings:

| Setting | Meaning |
|---|---|
| **Folder to organise** (required) | The only folder GFO may touch, e.g. `G:\My Drive` for Google Drive for Desktop on Windows. |
| Audit log folder | Where `gfo-audit.jsonl` is written. Default: `.gfo-mcp` in your home folder. |
| Protected names | Comma-separated file or folder names that are hidden and never touched, anywhere in the folder. `*` matches any characters, `?` one character, e.g. `pw.*, *.key, Private`. Case-insensitive on Windows and macOS. |
| Approval page port | Default `47615`; `0` picks a free port. |
| Open approval page automatically | Opens your browser when a new batch arrives (unless the page is already open). |
| Maximum operations per batch | Default 50. |

Node.js is bundled with Claude Desktop; nothing else needs installing.

#### After installing

- **Enable the extension if needed.** Depending on your Claude Desktop version, a newly installed extension may be switched off. Open **Settings → Plugins** (called "Extensions" in some versions) and enable **GFO – Gated File Organiser**.
- **Changing settings later:** in the same place, open GFO's settings, change the values and save. Claude Desktop restarts the extension with the new values.
- **Permission prompts:** Claude Desktop asks before each tool call. All five GFO tools are safe to set to "Always allow", because none of them changes anything – changes happen only when you approve a batch on the approval page.

### Point Claude to GFO

Claude does not always pick GFO on its own. In particular, when you talk about "my Google Drive", it tends to use the Google Drive connector – which can read your files but often cannot move or rename them – and then offers the browser instead. Add one sentence to your **project instructions** (or custom instructions), adapted to your folder:

> My Google Drive is synced locally at `G:\My Drive`. To move, rename or create folders there, always use the GFO tools (Gated File Organiser), not the Google Drive connector or the browser. Reading file contents via the Google Drive connector is fine.

Reading with a cloud connector and organising with GFO is a good combination: the connector tells Claude what a document contains, GFO carries out the moves under your approval. See [#4](https://github.com/BLantelme/gfo-mcp/issues/4) for the work on making GFO discoverable without such a hint.

### Other MCP clients

GFO is a standard stdio MCP server and needs Node.js 20 or later:

```json
{
  "mcpServers": {
    "gfo": {
      "command": "node",
      "args": ["/path/to/gfo-mcp/src/index.js"],
      "env": {
        "GFO_ROOT": "/path/to/folder",
        "GFO_LOG_DIR": "/path/to/logs",
        "GFO_PROTECTED_NAMES": "passwords.txt"
      }
    }
  }
}
```

Environment variables: `GFO_ROOT` (required), `GFO_LOG_DIR`, `GFO_PROTECTED_NAMES` (wildcards `*` and `?`), `GFO_UI_PORT`, `GFO_OPEN_BROWSER` (`false` to disable), `GFO_MAX_OPS`.

## Usage

Ask the assistant as usual, for example:

> Look at the files in `Scan In`, suggest a target folder and a name for each, and submit them as one batch.

The [approval page](#the-approval-page) opens in your browser. Review, deselect what you do not want, then **Approve selected** or **Reject batch**. The assistant waits for your decision and reports the result.

If the assistant offers a cloud connector or a browser instead, ask it to "use GFO", or add the hint from [Point Claude to GFO](#point-claude-to-gfo) to your instructions.

### The approval page

The approval page is where you – and only you – decide about a batch.

**How you reach it**

- **Automatically:** when the assistant submits a batch, GFO opens the page in your **default browser** (unless it is already open there). New batches appear on the open page within two seconds.
- **Again, if you closed it:** ask the assistant to open the approval page. It calls `open_approval_page`, and GFO opens the page in your default browser once more.
- The page runs only on your own computer at `http://127.0.0.1:<port>/` (port 47615 by default). It is not reachable from other devices or from the internet.

**How you cannot reach it – and why**

- **There is no link in the chat.** The page address contains a secret access token, and whoever has the token can approve. GFO therefore hands the token only to your browser and never to the assistant. If the assistant could see the link, it could open the page with its own browser tools and approve its own batch – by mistake, through a misunderstood instruction or through manipulated content it read. That would defeat the purpose of GFO.
- **Typing or bookmarking `http://127.0.0.1:47615/` does not work.** Without the token the page shows a short explanation of how to open it and why, but no batches. The page also removes the token from the address bar so it does not end up in your history or a bookmark.
- **The token changes every time GFO starts** (e.g. after restarting Claude Desktop). An old tab then shows "Connection lost" or "Missing access token" – ask the assistant to open the page again.
- **Only the browser tab GFO opened holds the token.** Reloading that tab keeps working; a new tab or another browser does not.

**One thing you must do yourself:** keep the approval page in a browser the assistant does not control. If you let an assistant operate that browser (e.g. Claude in Chrome on the same window), it could click "Approve" there.

### Undo

To revert an executed batch, ask the assistant to undo it. The undo is a new batch that moves the files back in reverse order, and you approve it like any other.

**Limitation:** folders created by the original batch are **not removed**, because GFO never deletes anything. After an undo they stay behind – usually empty – and you can remove them yourself. The approval page and the assistant point this out.

### Tools

| Tool | Purpose |
|---|---|
| `list_dir` | List a folder (optionally recursive). Read-only. |
| `submit_batch` | Submit `move`, `rename` and `mkdir` operations for approval. Validates all of them first; if any is invalid, nothing is submitted. |
| `batch_status` | Status and per-operation results; can wait up to 50 s for your decision. |
| `open_approval_page` | Opens the approval page in your default browser again. The page address with its token is never shown to the assistant. |
| `undo_batch` | Submit the reverse of an executed batch. Folders created by the original batch stay behind (see [Undo](#undo)). |

Operations:

```json
{ "op": "move",   "from": "Scan In/scan.pdf", "to_dir": "Tax/2026", "new_name": "Tax notice 2026.pdf" }
{ "op": "rename", "path": "Scan In/old.pdf", "new_name": "[DELETE] old.pdf" }
{ "op": "mkdir",  "path": "Tax/2027" }
```

Batch states: `pending` → `done` / `failed` (stops at the first error, the rest is skipped), or `rejected`. Batches still pending when the server stops become `expired`.

### Audit log

One JSON object per line, for example:

```json
{"ts":"2026-12-09T11:24:03.120Z","event":"op_done","batch_id":"b-20261209-122318-b6b3","index":1,"op":"move","src":"Scan In/a.pdf","dst":"Archive/2026/Invoice.pdf"}
```

Events: `server_started`, `batch_submitted`, `batch_approved`, `batch_rejected`, `op_done`, `op_failed`, `op_skipped`, `batch_finished`, `batch_expired`, `server_stopped`. Only paths and outcomes are logged, never file contents.

## Notes on cloud sync folders

- **Google Drive for Desktop:** use the `My Drive` folder of the mounted drive (e.g. `G:\My Drive`). Moves within My Drive are real Drive moves. Files that are only stored online can be moved without downloading them. Moves between My Drive and shared drives have not been tested.
- Sync clients upload changes in the background. Wait for the sync to finish before checking the result in the web interface.

## Platform support

| Platform | Status |
|---|---|
| Windows 10/11 | Supported, tested manually and in CI |
| macOS | Supported, covered by automated tests only, not manually verified |
| Linux | Runs in CI; Claude Desktop is not available for Linux |

## Directory listings

GFO is listed in the [official MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.BLantelme/gfo-mcp`, on [Glama](https://glama.ai/mcp/servers/BLantelme/gfo-mcp), where you can browse its tools and quality score, and on [mcpservers.org](https://mcpservers.org/servers/blantelme/gfo-mcp).

[![GFO – Gated File Organiser MCP server](https://glama.ai/mcp/servers/BLantelme/gfo-mcp/badges/card.svg)](https://glama.ai/mcp/servers/BLantelme/gfo-mcp)

[![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/blantelme/gfo-mcp)

## Development

```sh
npm ci
npm test              # unit, integration and end-to-end tests
npm run pack:mcpb     # builds dist/gfo-mcp-<version>.mcpb
```

Code layout: `src/jail.js` (path confinement and protected names), `src/ops.js` (validation and execution), `src/move.js` (move without replacing), `src/batches.js` (approval workflow and undo), `src/audit.js` (log), `src/approval-server.js` and `src/ui/` (approval page), `src/server.js` (MCP tools).

Contributions are welcome – see [CONTRIBUTING.md](CONTRIBUTING.md). Security issues: see [SECURITY.md](SECURITY.md).

## Licence

Copyright 2026 Boris Lantelme. Licensed under the [Apache License, Version 2.0](LICENSE). The project names "GFO-MCP" and "Gated File Organiser" are not covered by the licence; please give modified versions a different name (see [NOTICE](NOTICE)).
