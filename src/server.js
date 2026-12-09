// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import fs from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { GfoError } from './jail.js';
import { toErrorInfo } from './ops.js';

export const SERVER_NAME = 'gfo-mcp';
export const SERVER_VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const LIST_LIMIT = 2000;
const MAX_WAIT_SECONDS = 50;

const INSTRUCTIONS = `GFO (Gated File Organiser) lets you organise files inside one folder (the "root").
All paths are relative to the root and use "/" as separator; "" is the root itself.
You can list folders freely. Changes (move, rename, mkdir) are only possible as a batch via submit_batch.
A batch is NOT executed when you submit it: the user reviews it on a local approval page and approves or rejects it.
After submitting, tell the user a batch is waiting, then call batch_status with wait_seconds to get the outcome.
There is no way to delete, copy or overwrite files. To mark a file for deletion, rename it with a prefix the user asked for.
GFO only sees names and metadata; it cannot read file contents.`;

const opSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('move'),
    from: z.string().describe('File or folder to move, relative to the root.'),
    to_dir: z.string().describe('Existing target folder, relative to the root ("" = root).'),
    new_name: z.string().optional().describe('Optional new name; default keeps the current name.'),
  }),
  z.object({
    op: z.literal('rename'),
    path: z.string().describe('File or folder to rename, relative to the root.'),
    new_name: z.string().describe('New name (name only, no folders).'),
  }),
  z.object({
    op: z.literal('mkdir'),
    path: z.string().describe('Folder to create, relative to the root. Its parent must exist (or be created earlier in the same batch).'),
  }),
]);

/**
 * @param {{jail: import('./jail.js').Jail, store: import('./batches.js').BatchStore, ui: import('./approval-server.js').ApprovalServer, openBrowser: (url:string)=>void, config: object}} deps
 */
export function createMcpServer({ jail, store, ui, openBrowser, config }) {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });

  server.registerTool(
    'list_dir',
    {
      title: 'List folder',
      description:
        'Lists files and folders inside the root (read-only). Returns name, type, size and modification time. ' +
        'Protected names, symbolic links and the audit log folder are hidden.',
      inputSchema: z.object({
        path: z.string().default('').describe('Folder relative to the root; "" for the root.'),
        recursive: z.boolean().default(false).describe('Include subfolders.'),
        max_depth: z.number().int().min(1).max(10).default(3).describe('Depth limit when recursive.'),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ path: rel, recursive, max_depth }) =>
      run(() => {
        const dir = jail.resolve(rel ?? '');
        if (!dir.stat?.isDirectory()) throw new GfoError('invalid_path', `Not a folder: ${rel}`);
        const entries = [];
        const truncated = walk(jail, dir.abs, recursive ? max_depth : 1, 1, entries);
        return { root_relative_path: dir.rel, entries, truncated };
      }),
  );

  server.registerTool(
    'submit_batch',
    {
      title: 'Submit batch for approval',
      description:
        'Submits operations (move, rename, mkdir) for human approval. Nothing is executed now. ' +
        'All operations are validated first; if any is invalid, nothing is submitted and the errors are returned. ' +
        `Maximum ${config.maxOps} operations per batch. Existing files are never overwritten. ` +
        'Returns a batch_id; then call batch_status to wait for the decision.',
      inputSchema: z.object({
        note: z.string().max(500).default('').describe('Short explanation shown to the user on the approval page.'),
        operations: z.array(opSchema).min(1),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ note, operations }) =>
      run(() => {
        const { batch, validation } = store.submit(operations, { note });
        if (!batch) {
          return {
            submitted: false,
            message: 'Batch not submitted: fix the listed operations and submit again.',
            errors: validation.filter((v) => v.error).map((v) => ({ index: v.index, ...v.error })),
          };
        }
        return afterSubmit(batch);
      }),
  );

  server.registerTool(
    'batch_status',
    {
      title: 'Batch status',
      description:
        'Returns the status of a batch and the result of each operation. ' +
        `With wait_seconds (max ${MAX_WAIT_SECONDS}) the call waits until the user has decided or the time is up. ` +
        'Statuses: pending, done, failed, rejected, expired.',
      inputSchema: z.object({
        batch_id: z.string(),
        wait_seconds: z.number().int().min(0).max(MAX_WAIT_SECONDS).default(0),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ batch_id, wait_seconds }) =>
      run(async () => {
        const b = await store.waitForDecision(batch_id, wait_seconds * 1000);
        return summarise(b);
      }),
  );

  server.registerTool(
    'undo_batch',
    {
      title: 'Undo batch',
      description:
        'Creates a new batch that reverses the completed operations of an executed batch (in reverse order). ' +
        'The undo batch needs approval like any other. Created folders are not removed.',
      inputSchema: z.object({ batch_id: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ batch_id }) =>
      run(() => {
        const { ops, notReversible } = store.buildUndo(batch_id);
        if (ops.length === 0) return { submitted: false, message: 'Nothing to undo.', not_reversible: notReversible };
        const { batch, validation } = store.submit(ops, { note: `Undo of ${batch_id}`, undoOf: batch_id });
        if (!batch) {
          return {
            submitted: false,
            message: 'Undo batch could not be built; the folder has changed since.',
            errors: validation.filter((v) => v.error).map((v) => ({ index: v.index, ...v.error })),
            not_reversible: notReversible,
          };
        }
        return { ...afterSubmit(batch), not_reversible: notReversible };
      }),
  );

  function afterSubmit(batch) {
    let opened = false;
    if (config.openBrowser && !ui.isPageOpen()) opened = openBrowser(ui.url);
    return {
      submitted: true,
      batch_id: batch.id,
      status: batch.status,
      operations: batch.ops.length,
      approval_page: ui.url,
      approval_page_opened: opened || ui.isPageOpen(),
      next: 'Ask the user to review the batch on the approval page, then call batch_status with wait_seconds.',
    };
  }

  return server;
}

function summarise(b) {
  return {
    batch_id: b.id,
    status: b.status,
    note: b.note,
    undo_of: b.undo_of,
    created: b.created,
    finished: b.finished ?? null,
    operations: b.ops.map((o) => ({
      index: o.index,
      op: o.op.op,
      from: o.src,
      to: o.dst,
      status: o.status,
      ...(o.error ? { error: o.error } : {}),
    })),
  };
}

function walk(jail, absDir, maxDepth, depth, out) {
  let dirents;
  try {
    dirents = fs.readdirSync(absDir, { withFileTypes: true });
  } catch (err) {
    throw new GfoError('io_error', `Cannot read ${jail.toRel(absDir)}: ${err.code ?? err.message}`);
  }
  dirents.sort((a, b) => a.name.localeCompare(b.name));
  for (const d of dirents) {
    if (out.length >= LIST_LIMIT) return true;
    if (jail.isProtectedName(d.name)) continue;
    const abs = path.join(absDir, d.name);
    if (jail.isProtectedPath(abs)) continue;
    if (d.isSymbolicLink()) continue;
    let st;
    try {
      st = fs.lstatSync(abs);
    } catch {
      continue;
    }
    const isDir = st.isDirectory();
    out.push({
      path: jail.toRel(abs),
      type: isDir ? 'dir' : st.isFile() ? 'file' : 'other',
      ...(isDir ? {} : { size: st.size }),
      modified: st.mtime.toISOString(),
      ...(depth > 1 ? { depth } : {}),
    });
    if (isDir && depth < maxDepth) {
      if (walk(jail, abs, maxDepth, depth + 1, out)) return true;
    }
  }
  return false;
}

async function run(fn) {
  try {
    const data = await fn();
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
  } catch (err) {
    return { content: [{ type: 'text', text: JSON.stringify({ error: toErrorInfo(err) }, null, 2) }], isError: true };
  }
}
