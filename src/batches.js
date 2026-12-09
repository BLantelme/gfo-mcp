// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { GfoError } from './jail.js';
import { executeOp, normaliseOp, toErrorInfo, validateBatch } from './ops.js';

/**
 * Batch lifecycle:
 *
 *   pending ──approve──▶ executing ──▶ done | failed
 *      │
 *      ├──reject──▶ rejected
 *      └──server restart──▶ expired
 *
 * Every transition is written to the audit log. On start-up the store is rebuilt from the log,
 * so history and undo survive restarts; batches still pending at that point become "expired".
 */
export class BatchStore extends EventEmitter {
  constructor({ jail, audit, maxOps }) {
    super();
    this.setMaxListeners(0);
    this.jail = jail;
    this.audit = audit;
    this.maxOps = maxOps;
    /** @type {Map<string, object>} */
    this.batches = new Map();
    this.replay();
  }

  replay() {
    for (const e of this.audit.readAll()) {
      const b = e.batch_id ? this.batches.get(e.batch_id) : null;
      switch (e.event) {
        case 'batch_submitted':
          this.batches.set(e.batch_id, {
            id: e.batch_id,
            created: e.ts,
            note: e.note ?? '',
            undo_of: e.undo_of ?? null,
            status: 'pending',
            ops: (e.ops ?? []).map(({ _src, _dst, ...op }, index) => ({ index, op, src: _src, dst: _dst, status: 'pending' })),
          });
          break;
        case 'batch_approved':
          if (b) {
            b.status = 'executing';
            for (const i of e.excluded ?? []) if (b.ops[i]) b.ops[i].status = 'excluded';
          }
          break;
        case 'batch_rejected':
          if (b) {
            b.status = 'rejected';
            b.ops.forEach((o) => (o.status = 'rejected'));
          }
          break;
        case 'op_done':
          if (b?.ops[e.index]) Object.assign(b.ops[e.index], { status: 'done', src: e.src, dst: e.dst });
          break;
        case 'op_failed':
          if (b?.ops[e.index]) Object.assign(b.ops[e.index], { status: 'failed', error: e.error });
          break;
        case 'op_skipped':
          if (b?.ops[e.index]) b.ops[e.index].status = 'skipped';
          break;
        case 'batch_finished':
          if (b) {
            b.status = e.status;
            b.finished = e.ts;
          }
          break;
        default:
          break;
      }
    }
    for (const b of this.batches.values()) {
      if (b.status === 'pending' || b.status === 'executing') {
        const was = b.status;
        b.status = 'expired';
        b.ops.forEach((o) => {
          if (o.status === 'pending') o.status = was === 'executing' ? 'unknown' : 'expired';
        });
        this.audit.append('batch_expired', { batch_id: b.id, previous_status: was });
      }
    }
  }

  /**
   * Validates and registers a batch. Nothing is executed until it is approved.
   * @returns {{batch?: object, validation: object[]}}
   */
  submit(ops, { note = '', undoOf = null } = {}) {
    if (!Array.isArray(ops) || ops.length === 0) throw new GfoError('invalid_batch', 'A batch needs at least one operation.');
    if (ops.length > this.maxOps) throw new GfoError('invalid_batch', `A batch may contain at most ${this.maxOps} operations.`);

    const validation = validateBatch(this.jail, ops);
    if (validation.some((v) => v.error)) return { validation };

    const id = newBatchId();
    const stored = validation.map((v) => ({ ...v.op, _src: v.src ?? null, _dst: v.dst }));
    const batch = {
      id,
      created: new Date().toISOString(),
      note,
      undo_of: undoOf,
      status: 'pending',
      ops: validation.map((v) => ({ index: v.index, op: v.op, src: v.src ?? null, dst: v.dst, status: 'pending' })),
    };
    this.batches.set(id, batch);
    this.audit.append('batch_submitted', { batch_id: id, note, undo_of: undoOf, ops: stored });
    this.emit('change', id);
    return { batch, validation };
  }

  get(id) {
    const b = this.batches.get(id);
    if (!b) throw new GfoError('unknown_batch', `Unknown batch: ${id}`);
    return b;
  }

  list() {
    return [...this.batches.values()].sort((a, b) => (a.created < b.created ? 1 : -1));
  }

  /** Executes the approved operations in order. Stops at the first failure. */
  approve(id, excluded = []) {
    const b = this.get(id);
    if (b.status !== 'pending') throw new GfoError('not_pending', `Batch ${id} is ${b.status}, not pending.`);
    const ex = new Set(excluded.filter((i) => Number.isInteger(i) && i >= 0 && i < b.ops.length));
    if (ex.size === b.ops.length) return this.reject(id, 'all operations deselected');

    b.status = 'executing';
    this.audit.append('batch_approved', { batch_id: id, excluded: [...ex] });
    let failed = false;
    for (const o of b.ops) {
      if (ex.has(o.index)) {
        o.status = 'excluded';
        continue;
      }
      if (failed) {
        o.status = 'skipped';
        this.audit.append('op_skipped', { batch_id: id, index: o.index });
        continue;
      }
      try {
        const res = executeOp(this.jail, normaliseOp(o.op));
        Object.assign(o, { status: 'done', src: res.src, dst: res.dst });
        this.audit.append('op_done', { batch_id: id, index: o.index, op: o.op.op, src: res.src, dst: res.dst });
      } catch (err) {
        failed = true;
        Object.assign(o, { status: 'failed', error: toErrorInfo(err) });
        this.audit.append('op_failed', { batch_id: id, index: o.index, op: o.op.op, error: o.error });
      }
    }
    b.status = failed ? 'failed' : 'done';
    b.finished = new Date().toISOString();
    this.audit.append('batch_finished', { batch_id: id, status: b.status });
    this.emit('change', id);
    return b;
  }

  reject(id, reason = '') {
    const b = this.get(id);
    if (b.status !== 'pending') throw new GfoError('not_pending', `Batch ${id} is ${b.status}, not pending.`);
    b.status = 'rejected';
    b.ops.forEach((o) => (o.status = 'rejected'));
    this.audit.append('batch_rejected', { batch_id: id, reason });
    this.emit('change', id);
    return b;
  }

  /** Resolves when the batch leaves "pending"/"executing", or after `timeoutMs`. */
  waitForDecision(id, timeoutMs) {
    const b = this.get(id);
    if (!['pending', 'executing'].includes(b.status) || timeoutMs <= 0) return Promise.resolve(b);
    return new Promise((resolve) => {
      let timer;
      const finish = () => {
        clearTimeout(timer);
        this.off('change', onChange);
        resolve(b);
      };
      const onChange = (changed) => {
        if (changed === id && !['pending', 'executing'].includes(b.status)) finish();
      };
      timer = setTimeout(finish, timeoutMs);
      this.on('change', onChange);
    });
  }

  /**
   * Builds the reverse operations of a finished batch (in reverse order). Folder creations
   * cannot be undone without deleting, so they are reported instead.
   */
  buildUndo(id) {
    const b = this.get(id);
    if (!['done', 'failed'].includes(b.status)) throw new GfoError('not_undoable', `Batch ${id} is ${b.status}; only executed batches can be undone.`);
    const ops = [];
    const notReversible = [];
    for (const o of [...b.ops].reverse()) {
      if (o.status !== 'done') continue;
      if (o.op.op === 'mkdir') {
        notReversible.push({ index: o.index, path: o.dst, reason: 'Created folders are not removed (GFO never deletes). Remove it manually if it is empty.' });
        continue;
      }
      const dir = path.posix.dirname(o.src);
      ops.push({ op: 'move', from: o.dst, to_dir: dir === '.' ? '' : dir, new_name: path.posix.basename(o.src) });
    }
    return { ops, notReversible };
  }
}

function newBatchId() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `b-${stamp}-${crypto.randomBytes(2).toString('hex')}`;
}
