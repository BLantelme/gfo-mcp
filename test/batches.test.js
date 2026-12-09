// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { AuditLog } from '../src/audit.js';
import { BatchStore } from '../src/batches.js';
import { Jail } from '../src/jail.js';
import { exists, makeTree } from './helpers.js';

let t;
let store;
let audit;
const make = () => new BatchStore({ jail: Jail.create(t.root), audit, maxOps: 5 });
beforeEach(() => {
  t = makeTree(['Scan In/a.pdf', 'Scan In/b.pdf', 'Archive/']);
  audit = new AuditLog(t.logs);
  store = make();
});
afterEach(() => t.cleanup());

describe('BatchStore', () => {
  it('does nothing until approved, then executes and logs', () => {
    const { batch } = store.submit([{ op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive' }], { note: 'n' });
    assert.equal(batch.status, 'pending');
    assert.ok(exists(path.join(t.root, 'Scan In', 'a.pdf')));
    store.approve(batch.id);
    assert.equal(batch.status, 'done');
    assert.ok(exists(path.join(t.root, 'Archive', 'a.pdf')));
    const events = audit.readAll().map((e) => e.event);
    assert.deepEqual(events, ['batch_submitted', 'batch_approved', 'op_done', 'batch_finished']);
  });

  it('respects excluded operations', () => {
    const { batch } = store.submit([
      { op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive' },
      { op: 'move', from: 'Scan In/b.pdf', to_dir: 'Archive' },
    ]);
    store.approve(batch.id, [1]);
    assert.deepEqual(batch.ops.map((o) => o.status), ['done', 'excluded']);
    assert.ok(exists(path.join(t.root, 'Scan In', 'b.pdf')));
  });

  it('rejection executes nothing', () => {
    const { batch } = store.submit([{ op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive' }]);
    store.reject(batch.id);
    assert.equal(batch.status, 'rejected');
    assert.ok(exists(path.join(t.root, 'Scan In', 'a.pdf')));
    assert.throws(() => store.approve(batch.id), { code: 'not_pending' });
  });

  it('stops at the first failure and skips the rest', () => {
    const { batch } = store.submit([
      { op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive' },
      { op: 'move', from: 'Scan In/b.pdf', to_dir: 'Archive' },
    ]);
    fs.writeFileSync(path.join(t.root, 'Archive', 'a.pdf'), 'appeared meanwhile');
    store.approve(batch.id);
    assert.equal(batch.status, 'failed');
    assert.deepEqual(batch.ops.map((o) => o.status), ['failed', 'skipped']);
    assert.equal(fs.readFileSync(path.join(t.root, 'Archive', 'a.pdf'), 'utf8'), 'appeared meanwhile');
  });

  it('enforces the batch size limit', () => {
    const ops = Array.from({ length: 6 }, (_, i) => ({ op: 'mkdir', path: `Archive/d${i}` }));
    assert.throws(() => store.submit(ops), { code: 'invalid_batch' });
  });

  it('rebuilds history from the log and expires pending batches after a restart', () => {
    const { batch: done } = store.submit([{ op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive' }]);
    store.approve(done.id);
    const { batch: pending } = store.submit([{ op: 'move', from: 'Scan In/b.pdf', to_dir: 'Archive' }]);
    const restarted = make();
    assert.equal(restarted.get(done.id).status, 'done');
    assert.equal(restarted.get(pending.id).status, 'expired');
    assert.throws(() => restarted.approve(pending.id), { code: 'not_pending' });
  });

  it('builds an undo batch that needs approval and restores the original state', () => {
    const { batch } = store.submit([
      { op: 'mkdir', path: 'Archive/2026' },
      { op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive/2026', new_name: 'Invoice.pdf' },
    ]);
    store.approve(batch.id);
    const { ops, notReversible } = make().buildUndo(batch.id);
    assert.equal(notReversible.length, 1);
    const { batch: undo } = store.submit(ops, { undoOf: batch.id });
    assert.equal(undo.status, 'pending');
    store.approve(undo.id);
    assert.ok(exists(path.join(t.root, 'Scan In', 'a.pdf')));
    assert.ok(!exists(path.join(t.root, 'Archive', '2026', 'Invoice.pdf')));
  });

  it('waitForDecision resolves on approval', async () => {
    const { batch } = store.submit([{ op: 'mkdir', path: 'Archive/x' }]);
    setTimeout(() => store.approve(batch.id), 50);
    const b = await store.waitForDecision(batch.id, 5000);
    assert.equal(b.status, 'done');
  });

  it('waitForDecision returns pending after the timeout', async () => {
    const { batch } = store.submit([{ op: 'mkdir', path: 'Archive/y' }]);
    const b = await store.waitForDecision(batch.id, 50);
    assert.equal(b.status, 'pending');
  });
});
