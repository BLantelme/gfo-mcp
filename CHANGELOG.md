# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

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
