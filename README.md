# GFO-MCP: Gated File Organiser

[![CI](https://github.com/BLantelme/gfo-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/BLantelme/gfo-mcp/actions/workflows/ci.yml)
[![Licence: Apache-2.0](https://img.shields.io/badge/licence-Apache--2.0-blue.svg)](LICENSE)
[![Quality and maintenance score on Glama](https://glama.ai/mcp/servers/BLantelme/gfo-mcp/badges/score.svg)](https://glama.ai/mcp/servers/BLantelme/gfo-mcp)

**[Download the latest version for Claude Desktop (gfo-mcp.mcpb)](https://github.com/BLantelme/gfo-mcp/releases/latest/download/gfo-mcp.mcpb)**. Older versions are on the [releases page](https://github.com/BLantelme/gfo-mcp/releases), setup is described under [Installation](#installation).

GFO is an [MCP](https://modelcontextprotocol.io) server that lets an AI assistant such as Claude move and rename files and create folders inside one local folder. The assistant submits its changes as a batch, and nothing is executed until you approve the batch on a local web page. GFO has no operation for deleting, copying or overwriting files. Every submission, decision and result is written to an audit log.

The typical use case is a Google Drive, OneDrive or Dropbox folder that is synced to your computer and that you want to keep in order with Claude's help, without giving Claude general access to your file system.

GFO can be used on any other local folder as well, with one restriction described under [Other local folders](#other-local-folders).

## Status and scope

This first version solves one specific problem. Since late November 2026 the Google Drive connector in Claude can only change files it created itself ([background](https://github.com/anthropics/claude-ai-mcp/issues/1357)), so it can no longer file existing documents. GFO lets the assistant do this again on the locally synced folder, under your control. It deliberately does nothing beyond that.

Further development is tracked in the [issues](https://github.com/BLantelme/gfo-mcp/issues). Ideas, reviews and bug reports are welcome. Version 0.2.0 already includes the findings of an external code review.

## Why

An AI assistant is good at reading a scanned letter and suggesting the right folder and a consistent file name. Carrying out the move is the difficult part. Cloud connectors may be too restricted: the Google Drive connector in Claude refuses to move or rename files it did not create. General file system access, on the other hand, is too broad, because a shell or a generic file server would also allow the assistant to delete or overwrite files.

GFO is a deliberately small set of operations that is confined to one folder, needs your approval and is fully logged. With Google Drive for Desktop, OneDrive or Dropbox, a move in the local folder is synced as a real move in the cloud. The file keeps its ID, version history and sharing settings.

## How it works

```
Claude ──list_dir──────────▶ GFO   reads names and metadata, never contents
Claude ──submit_batch──────▶ GFO   validates all operations, executes nothing
                              │
                              ▼
                 Approval page (http://127.0.0.1, your browser)
                 ┌────────────────────────────────────────────┐
                 │ [x] move  Scan In/scan_0815.pdf → Tax/2026 │
                 │ [x] mkdir Insurance/2027                   │
                 │ [Approve selected]   [Reject batch]        │
                 └────────────────────────────────────────────┘
                              │ you approve
                              ▼
                 GFO checks each operation again, executes it and logs the result
Claude ──batch_status──────▶ GFO   result of each operation
```

## Safety model

The following rules are enforced by GFO itself, independent of what the assistant does.

| Rule | Implementation |
|---|---|
| No deletion | GFO has no delete operation. A move to another drive is refused, because the operating system would carry it out as copy and delete. |
| No overwriting | An existing target is refused during validation and checked again immediately before execution. On Windows the move is done with a system call that fails if the target exists, so the check and the move are atomic. For macOS and Linux see the limitations below. |
| One folder only | All paths are relative to the configured root folder. Absolute paths, `..`, symbolic links and Windows junctions are refused anywhere in the path, and the resolved path must lie inside the root folder. |
| Human approval | Submitting a batch executes nothing. Only a click on the approval page does. You can deselect individual operations. The access token of the page is passed to your browser only and never to the assistant, so the assistant cannot open the page or approve a batch itself (see [The approval page](#the-approval-page)). |
| Audit log | Submissions, decisions and results are appended to `gfo-audit.jsonl` and written to disk immediately. The log folder is hidden from the assistant and protected, also when it lies inside the root folder. This includes moving or renaming a folder that contains it. |
| Protected names | Names you configure, for example `passwords.txt` or with wildcards `pw.*`, are hidden from listings and cannot be changed. A folder that contains a protected item cannot be moved or renamed either, so protected items never move along with their parent folder. |
| Valid names | New names must be valid on Windows, macOS and in cloud sync clients. Reserved names such as `CON`, forbidden characters and a trailing dot or space are refused. |
| Locked approval page | The page listens on `127.0.0.1` only, requires a random token that changes at every start, rejects foreign `Host` and `Origin` headers and uses a strict Content Security Policy. |

Limitations you should know about:

- GFO is not an operating system sandbox. It runs with your user rights and restricts itself. This protects you against mistakes of the assistant, but not against malware on your computer.
- GFO does not replace a backup. Executed batches can be reverted with `undo_batch`, but you should keep your usual backups.
- The restrictions apply to GFO only. A cloud connector or another tool with access to the same files is not affected by protected names or the folder limit.
- GFO never opens files. To know what a document contains, the assistant needs another source, for example the read-only use of a cloud connector.
- On macOS and Linux the move is not atomic. Node.js offers no "move without replacing" there, so GFO checks the target immediately before the move. If another program creates a file with exactly the same name at exactly that moment, it could be replaced. On Windows the operating system refuses an occupied target.
- If you let an assistant control the browser in which the approval page is open, for example with Claude in Chrome, it could click "Approve" there. Keep the approval page in a browser the assistant does not control.

## Installation

### Claude Desktop (Windows, macOS)

1. Download [`gfo-mcp.mcpb`](https://github.com/BLantelme/gfo-mcp/releases/latest/download/gfo-mcp.mcpb). Earlier versions are on the [releases page](https://github.com/BLantelme/gfo-mcp/releases).
2. Open the file with Claude Desktop, by double-clicking it or by dragging it onto the app, and click **Install**.
3. Enter the settings:

| Setting | Meaning |
|---|---|
| Folder to organise (required) | The only folder GFO may change, for example `G:\My Drive` for Google Drive for Desktop on Windows. |
| Audit log folder | Folder for `gfo-audit.jsonl`. Default is `.gfo-mcp` in your home folder. |
| Protected names | Comma-separated file or folder names that are hidden and never changed, anywhere in the folder. `*` stands for any number of characters, `?` for one character, for example `pw.*, *.key, Private`. Upper and lower case are treated alike on Windows and macOS. |
| Approval page port | Default is `47615`. With `0` GFO picks a free port. |
| Open approval page automatically | Opens your browser when a new batch arrives, unless the page is already open. |
| Maximum operations per batch | Default is 50. |

Claude Desktop includes Node.js, so nothing else needs to be installed.

#### After installing

Depending on your version of Claude Desktop, a newly installed extension may be switched off. Open Settings > Plugins (called Extensions in some versions) and enable GFO. The same place lets you change the settings later. Claude Desktop restarts the extension with the new values when you save.

Claude Desktop asks for permission before every tool call. You can safely set all five GFO tools to "Always allow", because none of them changes files. Files are only changed when you approve a batch on the approval page.

### Point Claude to GFO

Claude does not always choose GFO by itself. When you mention "my Google Drive", it tends to use the Google Drive connector, which can read your files but often cannot move or rename them, and then suggests using the browser. Add a sentence like the following to your project instructions or personal preferences and adjust the path:

> My Google Drive is synced locally at `G:\My Drive`. To move, rename or create folders there, always use the GFO tools (Gated File Organiser), not the Google Drive connector or the browser. Reading file contents via the Google Drive connector is fine.

This combination works well: the connector tells Claude what a document contains, and GFO carries out the moves after your approval. Issue [#4](https://github.com/BLantelme/gfo-mcp/issues/4) tracks the work on making GFO discoverable without such a hint.

### Other MCP clients

GFO is a standard stdio MCP server and requires Node.js 20 or later:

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

Environment variables: `GFO_ROOT` (required), `GFO_LOG_DIR`, `GFO_PROTECTED_NAMES` (wildcards `*` and `?`), `GFO_UI_PORT`, `GFO_OPEN_BROWSER` (`false` disables it), `GFO_MAX_OPS`.

## Usage

Ask the assistant as you normally would, for example:

> Look at the files in `Scan In`, suggest a target folder and a name for each, and submit them as one batch.

The [approval page](#the-approval-page) opens in your browser. Check the batch, deselect what you do not want and click **Approve selected** or **Reject batch**. The assistant waits for your decision and reports the result.

If the assistant suggests a cloud connector or the browser instead, ask it to use GFO, or add the sentence from [Point Claude to GFO](#point-claude-to-gfo) to your instructions.

### The approval page

The approval page is the only place where a batch can be approved.

How to reach it:

- When the assistant submits a batch, GFO opens the page in your default browser, unless it is already open. New batches appear on an open page within two seconds.
- If you closed the page, ask the assistant to open it again. It calls `open_approval_page`, and GFO opens the page in your default browser.
- The page runs only on your computer at `http://127.0.0.1:<port>/`, port 47615 by default. Other devices and the internet cannot reach it.

What does not work, and why:

- The chat never contains a link to the page. The address contains a secret access token, and anyone who has it can approve batches. GFO therefore passes the token only to your browser. If the assistant knew the link, it could open the page with its own browser tools and approve its own batch, for example because of a misunderstood instruction or manipulated content in a document it read.
- Typing or bookmarking `http://127.0.0.1:47615/` does not work. Without the token the page only explains how to open it. The page also removes the token from the address bar, so it does not end up in your history or in a bookmark.
- The token changes every time GFO starts, for example after Claude Desktop was restarted. An old tab then shows "Connection lost" or "Missing access token". Ask the assistant to open the page again.
- Only the tab that GFO opened has the token. Reloading that tab works, a new tab or another browser does not.

You have to take care of one thing yourself: keep the approval page in a browser the assistant does not control. If the assistant operates that browser, for example with Claude in Chrome, it could click "Approve".

### Undo

To revert an executed batch, ask the assistant to undo it. The undo is a new batch that moves the files back in reverse order, and you approve it like any other batch.

Folders created by the original batch are not removed, because GFO never deletes anything. After an undo they remain, usually empty, and you can delete them yourself. The approval page and the assistant point this out.

### Tools

| Tool | Purpose |
|---|---|
| `list_dir` | Lists a folder, optionally with subfolders. Read-only. |
| `submit_batch` | Submits `move`, `rename` and `mkdir` operations for approval. All operations are validated first. If one of them is invalid, nothing is submitted. |
| `batch_status` | Returns the status and the result of each operation. Can wait up to 50 seconds for your decision. |
| `open_approval_page` | Opens the approval page in your default browser again. The address with the token is never shown to the assistant. |
| `undo_batch` | Submits a batch that reverts an executed batch. Folders created by the original batch remain (see [Undo](#undo)). |

Operations:

```json
{ "op": "move",   "from": "Scan In/scan.pdf", "to_dir": "Tax/2026", "new_name": "Tax notice 2026.pdf" }
{ "op": "rename", "path": "Scan In/old.pdf", "new_name": "[DELETE] old.pdf" }
{ "op": "mkdir",  "path": "Tax/2027" }
```

A batch starts as `pending` and ends as `done`, `failed` or `rejected`. A failed batch stops at the first error and skips the remaining operations. Batches that are still pending when the server stops become `expired`.

### Audit log

The log contains one JSON object per line, for example:

```json
{"ts":"2026-12-09T11:24:03.120Z","event":"op_done","batch_id":"b-20261209-122318-b6b3","index":1,"op":"move","src":"Scan In/a.pdf","dst":"Archive/2026/Invoice.pdf"}
```

Events: `server_started`, `batch_submitted`, `batch_approved`, `batch_rejected`, `op_done`, `op_failed`, `op_skipped`, `batch_finished`, `batch_expired`, `server_stopped`. The log contains paths and results only, never file contents.

## Notes on cloud sync folders

With Google Drive for Desktop, use the `My Drive` folder of the mounted drive, for example `G:\My Drive`. Moves within My Drive are real moves in Google Drive. Files that are stored online only can be moved without downloading them. Moves between My Drive and shared drives have not been tested.

Sync clients upload changes in the background. Wait until synchronisation has finished before you check the result in the web interface.

## Other local folders

The file operations work on any local folder, not only on synced cloud folders. You can set the root folder to a folder such as `C:\Users\<name>\Downloads` and let the assistant propose a structure for it, without giving it access to the rest of the drive.

The restriction is reading. GFO only provides file names, sizes and dates, never file contents. With a cloud folder the assistant reads the contents through the cloud connector. For a plain local folder there is usually no such connector, so the assistant can only sort by name, file type and date. Sorting by content needs a separate, preferably read-only way for the assistant to read the files. A read-only preview inside GFO is planned as an idea in [#10](https://github.com/BLantelme/gfo-mcp/issues/10).

To switch between folders, change the root folder in the extension settings. Support for several root folders is tracked in [#9](https://github.com/BLantelme/gfo-mcp/issues/9).

## Platform support

| Platform | Status |
|---|---|
| Windows 10/11 | Supported, tested manually and by automated tests |
| macOS | Supported, tested by automated tests only |
| Linux | Automated tests only. Claude Desktop is not available for Linux. |

## Directory listings

GFO is listed in the [official MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.BLantelme/gfo-mcp`, on [Glama](https://glama.ai/mcp/servers/BLantelme/gfo-mcp) with its tools and quality score, and on [mcpservers.org](https://mcpservers.org/servers/blantelme/gfo-mcp).

[![GFO on Glama](https://glama.ai/mcp/servers/BLantelme/gfo-mcp/badges/card.svg)](https://glama.ai/mcp/servers/BLantelme/gfo-mcp)

[![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/blantelme/gfo-mcp)

## Development

```sh
npm ci
npm test              # unit, integration and end-to-end tests
npm run pack:mcpb     # builds dist/gfo-mcp-<version>.mcpb
```

Source files: `src/jail.js` handles the folder restriction and protected names, `src/ops.js` validates and executes operations, `src/move.js` moves without replacing, `src/batches.js` contains the approval workflow and undo, `src/audit.js` writes the log, `src/approval-server.js` and `src/ui/` provide the approval page, and `src/server.js` defines the MCP tools.

Contributions are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md). Please report security issues as described in [SECURITY.md](SECURITY.md).

## Licence

Copyright 2026 Boris Lantelme. Licensed under the [Apache License, Version 2.0](LICENSE). The licence does not cover the project names "GFO-MCP" and "Gated File Organiser". Please give modified versions a different name (see [NOTICE](NOTICE)).
