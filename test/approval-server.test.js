// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { ApprovalServer } from '../src/approval-server.js';
import { AuditLog } from '../src/audit.js';
import { BatchStore } from '../src/batches.js';
import { Jail } from '../src/jail.js';
import { exists, makeTree } from './helpers.js';

const t = makeTree(['Scan In/a.pdf', 'Archive/']);
const store = new BatchStore({ jail: Jail.create(t.root), audit: new AuditLog(t.logs), maxOps: 10 });
const ui = new ApprovalServer({ store, root: t.root, port: 0 });
before(() => ui.start());
after(async () => {
  await ui.stop();
  t.cleanup();
});

/** Raw request so that Host and Origin can be set freely. */
function request(method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: ui.port, method, path: urlPath, headers: { host: `127.0.0.1:${ui.port}`, ...headers } }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}
const auth = () => ({ 'x-gfo-token': ui.token });

describe('ApprovalServer', () => {
  it('serves the page with strict security headers', async () => {
    const res = await request('GET', '/');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-security-policy'], /default-src 'none'/);
    assert.equal(res.headers['x-frame-options'], 'DENY');
  });

  it('rejects foreign Host headers (DNS rebinding)', async () => {
    const res = await request('GET', '/api/state', { headers: { host: 'evil.example', ...auth() } });
    assert.equal(res.status, 421);
  });

  it('rejects API calls without the token', async () => {
    assert.equal((await request('GET', '/api/state')).status, 403);
    assert.equal((await request('GET', '/api/state', { headers: { 'x-gfo-token': 'wrong' } })).status, 403);
  });

  it('rejects cross-origin requests', async () => {
    const res = await request('GET', '/api/state', { headers: { ...auth(), origin: 'https://evil.example' } });
    assert.equal(res.status, 403);
  });

  it('requires JSON for decisions', async () => {
    const { batch } = store.submit([{ op: 'mkdir', path: 'Archive/form' }]);
    const res = await request('POST', `/api/batches/${batch.id}/approve`, { headers: { ...auth(), 'content-type': 'text/plain' }, body: '{}' });
    assert.equal(res.status, 415);
    store.reject(batch.id);
  });

  it('approves a batch end to end', async () => {
    const { batch } = store.submit([{ op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive' }]);
    const state = JSON.parse((await request('GET', '/api/state', { headers: auth() })).body);
    assert.ok(state.batches.some((b) => b.id === batch.id && b.status === 'pending'));
    const res = await request('POST', `/api/batches/${batch.id}/approve`, { headers: { ...auth(), 'content-type': 'application/json' }, body: { exclude: [] } });
    assert.equal(res.status, 200);
    assert.ok(exists(path.join(t.root, 'Archive', 'a.pdf')));
    const again = await request('POST', `/api/batches/${batch.id}/approve`, { headers: { ...auth(), 'content-type': 'application/json' }, body: {} });
    assert.equal(again.status, 409);
  });
});
