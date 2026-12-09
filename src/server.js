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

/**
 * Describes the root so the assistant can map the user's words ("my Google Drive folder X")
 * to this server, and prefers GFO over connectors or a browser for moving files.
 */
export function describeRoot(root) {
  const name = root.split(/[\\/]/).filter(Boolean).pop() || root;
  let sync = '';
  if (/[\\/](my drive|meine ablage|google drive|googledrive|shared drives|geteilte ablagen)([\\/]|$)/i.test(root) || /^[a-z]:[\\/]my drive/i.test(root)) {
    sync = ' This folder is synced with Google Drive (Google Drive for Desktop): its files are the user\'s Google Drive files, and moves made here are real moves in Google Drive.';
  } else if (/[\\/]onedrive( - [^\\/]+)?([\\/]|$)/i.test(root)) {
    sync = ' This folder is synced with Microsoft OneDrive: moves made here are real moves in OneDrive.';
  } else if (/[\\/]dropbox( \([^)]+\))?([\\/]|$)/i.test(root)) {
    sync = ' This folder is synced with Dropbox: moves made here are real moves in Dropbox.';
  }
  return { name, text: `The root is the local folder "${root}" (folder name "${name}").${sync}` };
}

function buildInstructions(root) {
  return `GFO (Gated File Organiser) lets you organise files inside one folder (the "root").
${describeRoot(root).text}
Use GFO whenever the user wants files in this folder (or any of its subfolders) sorted, moved, renamed or put into new folders. Prefer it over cloud connectors or a browser: those often cannot move or rename existing files.
All paths are relative to the root and use "/" as separator; "" is the root itself.
You can list folders freely. Changes (move, rename, mkdir) are only possible as a batch via submit_batch.
A batch is NOT executed when you submit it: the user reviews it on a local approval page and approves or rejects it. Never say files were moved before batch_status reports "done".
After submitting, tell the user a batch is waiting, then call batch_status with wait_seconds to get the outcome.
The user may have protected some names: they are hidden from listings, and neither they nor folders containing them can be moved or renamed.
Only the user can approve a batch, on a page in their own browser. Never try to open or operate the approval page yourself (for example with browser tools).
There is no way to delete, copy or overwrite files. To mark a file for deletion, rename it with a prefix the user asked for. undo_batch does not remove folders created by the original batch.
GFO only sees names and metadata; it cannot read file contents.`;
}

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
  const root = describeRoot(jail.root);
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: buildInstructions(jail.root) });

  server.registerTool(
    'list_dir',
    {
      title: 'List folder',
      description:
        `Lists files and folders in "${root.name}" (read-only). ${root.text} ` +
        'Returns name, type, size and modification time. ' +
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
        const hidden = { count: 0 };
        const truncated = walk(jail, dir.abs, recursive ? max_depth : 1, 1, entries, hidden);
        return {
          root_relative_path: dir.rel,
          entries,
          truncated,
          ...(hidden.count ? { note: 'Some items are hidden because the user protected them. They cannot be moved, renamed, or moved along with their folder.' } : {}),
        };
      }),
  );

  server.registerTool(
    'submit_batch',
    {
      title: 'Submit batch for approval',
      description:
        `Sorts, moves, renames and creates folders in "${root.name}" – submitted for human approval, nothing is executed now. ` +
        'Prefer this over cloud connectors or a browser for organising files in this folder. ' +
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
    'open_approval_page',
    {
      title: 'Open approval page',
      description:
        "Opens the GFO approval page in the user's default browser (for example if they closed it). " +
        'The page address with its access token is passed to the browser only and is never returned to you.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () =>
      run(() => ({
        opened: openBrowser(ui.url),
        message: "The approval page was opened in the user's default browser.",
      })),
  );

  server.registerTool(
    'undo_batch',
    {
      title: 'Undo batch',
      description:
        'Creates a new batch that reverses the completed operations of an executed batch (in reverse order). ' +
        'The undo batch needs approval like any other. Folders created by the original batch are not removed ' +
        '(GFO never deletes); tell the user they stay behind, empty, and can be removed manually.',
      inputSchema: z.object({ batch_id: z.string() }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ batch_id }) =>
      run(() => {
        const { ops, notReversible } = store.buildUndo(batch_id);
        if (ops.length === 0) return { submitted: false, message: 'Nothing to undo.', not_reversible: notReversible };
        const leftover = notReversible.map((n) => n.path);
        const note = leftover.length
          ? `Undo of ${batch_id}. Not reversed: created folder(s) ${leftover.join(', ')} stay behind (GFO never deletes) – remove them manually if empty.`
          : `Undo of ${batch_id}`;
        const { batch, validation } = store.submit(ops, { note: note.slice(0, 500), undoOf: batch_id });
        if (!batch) {
          return {
            submitted: false,
            message: 'Undo batch could not be built; the folder has changed since.',
            errors: validation.filter((v) => v.error).map((v) => ({ index: v.index, ...v.error })),
            not_reversible: notReversible,
          };
        }
        return {
          ...afterSubmit(batch),
          not_reversible: notReversible,
          tell_user: leftover.length ? `After the undo, these created folders remain (empty if nothing else was added): ${leftover.join(', ')}. GFO does not delete them.` : undefined,
        };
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
      approval_page_open: opened || ui.isPageOpen(),
      next:
        'Tell the user the batch is waiting on the GFO approval page in their browser, then call batch_status with wait_seconds. ' +
        'Only the user can approve; if they cannot find the page, call open_approval_page.',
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

function walk(jail, absDir, maxDepth, depth, out, hidden) {
  let dirents;
  try {
    dirents = fs.readdirSync(absDir, { withFileTypes: true });
  } catch (err) {
    throw new GfoError('io_error', `Cannot read ${jail.toRel(absDir)}: ${err.code ?? err.message}`);
  }
  dirents.sort((a, b) => a.name.localeCompare(b.name));
  for (const d of dirents) {
    if (out.length >= LIST_LIMIT) return true;
    const abs = path.join(absDir, d.name);
    if (jail.isProtectedName(d.name) || jail.isProtectedPath(abs)) {
      hidden.count++;
      continue;
    }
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
      if (walk(jail, abs, maxDepth, depth + 1, out, hidden)) return true;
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
