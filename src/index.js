#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import fs from 'node:fs';
import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { ApprovalServer, openInBrowser } from './approval-server.js';
import { AuditLog } from './audit.js';
import { BatchStore } from './batches.js';
import { loadConfig } from './config.js';
import { Jail, isWithin } from './jail.js';
import { SERVER_VERSION, createMcpServer } from './server.js';

// stdout belongs to the MCP protocol; all diagnostics go to stderr.
const log = (msg) => process.stderr.write(`[gfo-mcp] ${msg}\n`);

async function main() {
  const config = loadConfig();
  const rootReal = Jail.create(config.root).root; // fails early if the root does not exist
  const audit = new AuditLog(path.resolve(config.logDir)); // creates the folder if needed
  const logDirReal = fs.realpathSync.native(audit.dir);

  // If the audit log lives inside the root, hide and protect it from the tools.
  const protectedPaths = isWithin(rootReal, logDirReal) ? [logDirReal] : [];
  const jail = Jail.create(config.root, { protectedNames: config.protectedNames, protectedPaths });

  const store = new BatchStore({ jail, audit, maxOps: config.maxOps });
  const ui = new ApprovalServer({ store, root: jail.root, port: config.port, log });
  const url = await ui.start();

  audit.append('server_started', {
    version: SERVER_VERSION,
    root: jail.root,
    protected_names: config.protectedNames,
    ui_port: ui.port,
  });
  log(`v${SERVER_VERSION} root=${jail.root} log=${audit.file}`);
  log(`approval page on ${url} (access token is only passed to the browser)`);

  const server = createMcpServer({ jail, store, ui, openBrowser: openInBrowser, config });
  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = async () => {
    audit.append('server_stopped', {});
    await ui.stop();
    process.exit(0);
  };
  process.stdin.on('close', shutdown);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  log(`fatal: ${err.message}`);
  process.exit(1);
});
