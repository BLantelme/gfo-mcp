// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { makeTree } from './helpers.js';

const entry = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.js');
const t = makeTree(['Scan In/a.pdf', 'Scan In/PW.txt', 'Archive/', '_gfo-logs/']);
let proc;
let nextId = 0;
const waiting = new Map();

function rpc(method, params) {
  const id = ++nextId;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}
async function call(name, args) {
  const res = await rpc('tools/call', { name, arguments: args });
  return { isError: !!res.result.isError, data: JSON.parse(res.result.content[0].text) };
}

before(async () => {
  proc = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      GFO_ROOT: t.root,
      GFO_LOG_DIR: path.join(t.root, '_gfo-logs'), // deliberately inside the root
      GFO_PROTECTED_NAMES: 'PW, PW.txt',
      GFO_OPEN_BROWSER: 'false',
      GFO_UI_PORT: '0',
    },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  let buf = '';
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      waiting.get(msg.id)?.(msg);
    }
  });
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  assert.ok(init.result, 'initialize failed');
  proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
});
after(() => {
  proc.kill();
  t.cleanup();
});

describe('MCP server (stdio)', () => {
  it('offers exactly the five tools, none of them deleting', async () => {
    const res = await rpc('tools/list', {});
    const names = res.result.tools.map((x) => x.name).sort();
    assert.deepEqual(names, ['batch_status', 'list_dir', 'open_approval_page', 'submit_batch', 'undo_batch']);
    for (const tool of res.result.tools) assert.equal(tool.annotations?.destructiveHint, false);
  });

  it('hides protected names and the audit log folder', async () => {
    const { data } = await call('list_dir', { path: '', recursive: true });
    const paths = data.entries.map((e) => e.path);
    assert.ok(paths.includes('Scan In/a.pdf'));
    assert.ok(!paths.some((p) => p.includes('PW')));
    assert.ok(!paths.some((p) => p.startsWith('_gfo-logs')));
    assert.match(data.note, /protected/);
  });

  it('refuses to touch the audit log', async () => {
    const { data } = await call('submit_batch', { operations: [{ op: 'rename', path: '_gfo-logs', new_name: 'x' }] });
    assert.equal(data.submitted, false);
    assert.equal(data.errors[0].code, 'protected');
  });

  it('submits a batch that stays pending until approved', async () => {
    const { data } = await call('submit_batch', { note: 'e2e', operations: [{ op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive' }] });
    assert.equal(data.submitted, true);
    // The approval token must never reach the assistant.
    const raw = JSON.stringify(data);
    assert.doesNotMatch(raw, /[?&]t=/);
    assert.doesNotMatch(raw, /[0-9a-f]{40,}/);
    const status = await call('batch_status', { batch_id: data.batch_id, wait_seconds: 1 });
    assert.equal(status.data.status, 'pending');
  });
});
