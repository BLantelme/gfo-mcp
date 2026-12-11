# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.2] – 2026-12-11

### Added

- Releases are published to the official MCP Registry as `io.github.BLantelme/gfo-mcp`, and a fixed-name copy `gfo-mcp.mcpb` is attached to each release.

### Changed

- Plainer descriptions in the extension manifest, `package.json` and `server.json`. They now mention that any other local folder works as well.

## [0.2.1] – 2026-12-09

### Changed

- The approval page explains what to do when it is opened without a valid access token (typed address, bookmark, new tab, or GFO restarted) and why there is no link to type or bookmark.

## [0.2.0] – 2026-12-09

### Security

- The approval page's access token is no longer returned to the assistant. The server opens the page in the user's browser itself; the new tool `open_approval_page` reopens it. The page removes the token from the address bar. ([#5](https://github.com/BLantelme/gfo-mcp/issues/5))
- On Windows, files are moved with an operation the operating system refuses when the target exists, closing the window between the final check and the move. ([#6](https://github.com/BLantelme/gfo-mcp/issues/6))
- Folders that contain protected items or the audit log folder can no longer be moved or renamed, so protected items never move along. ([#7](https://github.com/BLantelme/gfo-mcp/issues/7))

### Added

- Wildcards `*` and `?` in protected names. ([#3](https://github.com/BLantelme/gfo-mcp/issues/3))
- `list_dir` tells the assistant when protected items were hidden (without naming them).

### Changed

- Instructions tell the assistant never to operate the approval page itself.

## [0.1.1] – 2026-12-09

### Changed

- The assistant is told which folder GFO manages and whether it is synced with Google Drive, OneDrive or Dropbox, and to prefer GFO over cloud connectors or a browser for organising it.
- Undo batches state on the approval page and to the assistant that folders created by the original batch stay behind.
- README: "Status and scope" section, undo limitation, note that protected names apply to GFO only.

## [0.1.0] – 2026-12-09 (test build, not published)

### Added

- MCP tools `list_dir`, `submit_batch`, `batch_status` and `undo_batch`.
- Operations `move`, `rename` and `mkdir`; no delete, copy or overwrite.
- Confinement to one root folder: no absolute paths, no `..`, no symbolic links or junctions, real-path check.
- Local approval page on `127.0.0.1` with per-start token, Host/Origin checks and strict Content Security Policy.
- Append-only JSONL audit log; history and undo survive restarts.
- Protected names that are hidden and never touched.
- Claude Desktop extension (`.mcpb`) with settings for root, log folder, protected names, port, browser behaviour and batch size.
