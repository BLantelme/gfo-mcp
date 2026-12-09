// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Jail } from '../src/jail.js';
import { executeOp, normaliseOp, validateBatch } from '../src/ops.js';
import { exists, makeTree } from './helpers.js';

let t;
let jail;
beforeEach(() => {
  t = makeTree(['Scan In/a.pdf', 'Scan In/b.pdf', 'Archive/existing.pdf', 'Archive/Sub/']);
  jail = Jail.create(t.root);
});
afterEach(() => t.cleanup());

const errorsOf = (ops) => validateBatch(jail, ops).map((v) => v.error?.code ?? null);

describe('validateBatch', () => {
  it('accepts a valid batch and simulates earlier operations', () => {
    assert.deepEqual(
      errorsOf([
        { op: 'mkdir', path: 'Archive/2026' },
        { op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive/2026', new_name: 'Invoice.pdf' },
        { op: 'rename', path: 'Archive/2026/Invoice.pdf', new_name: 'Invoice 12-2026.pdf' },
      ]),
      [null, null, null],
    );
  });

  it('never allows overwriting', () => {
    assert.deepEqual(errorsOf([{ op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive', new_name: 'existing.pdf' }]), ['target_exists']);
    assert.deepEqual(errorsOf([{ op: 'mkdir', path: 'Archive/Sub' }]), ['target_exists']);
    assert.deepEqual(
      errorsOf([
        { op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive', new_name: 'x.pdf' },
        { op: 'move', from: 'Scan In/b.pdf', to_dir: 'Archive', new_name: 'x.pdf' },
      ]),
      [null, 'target_exists'],
    );
  });

  it('rejects missing sources and target folders', () => {
    assert.deepEqual(errorsOf([{ op: 'move', from: 'Scan In/nope.pdf', to_dir: 'Archive' }]), ['source_missing']);
    assert.deepEqual(errorsOf([{ op: 'move', from: 'Scan In/a.pdf', to_dir: 'Nowhere' }]), ['target_parent_missing']);
  });

  it('rejects moving a folder into itself', () => {
    assert.deepEqual(errorsOf([{ op: 'move', from: 'Archive', to_dir: 'Archive/Sub' }]), ['invalid_op']);
  });

  it('rejects operations below a folder moved earlier in the batch', () => {
    assert.deepEqual(
      errorsOf([
        { op: 'rename', path: 'Archive', new_name: 'Archiv' },
        { op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archiv/Sub' },
      ]),
      [null, 'batch_conflict'],
    );
  });

  it('rejects unknown operations such as delete', () => {
    assert.deepEqual(errorsOf([{ op: 'delete', path: 'Scan In/a.pdf' }]), ['invalid_op']);
    assert.deepEqual(errorsOf([{ op: 'copy', from: 'Scan In/a.pdf', to_dir: 'Archive' }]), ['invalid_op']);
  });

  it('rejects invalid new names', () => {
    assert.deepEqual(errorsOf([{ op: 'rename', path: 'Scan In/a.pdf', new_name: '../a.pdf' }]), ['invalid_name']);
  });
});

describe('executeOp', () => {
  it('moves and renames files', () => {
    executeOp(jail, normaliseOp({ op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive', new_name: 'A.pdf' }));
    assert.ok(exists(path.join(t.root, 'Archive', 'A.pdf')));
    assert.ok(!exists(path.join(t.root, 'Scan In', 'a.pdf')));
    assert.equal(fs.readFileSync(path.join(t.root, 'Archive', 'A.pdf'), 'utf8'), 'content of Scan In/a.pdf');
  });

  it('re-validates at execution time and refuses to overwrite a file that appeared later', () => {
    const n = normaliseOp({ op: 'move', from: 'Scan In/a.pdf', to_dir: 'Archive', new_name: 'late.pdf' });
    fs.writeFileSync(path.join(t.root, 'Archive', 'late.pdf'), 'do not overwrite');
    assert.throws(() => executeOp(jail, n), { code: 'target_exists' });
    assert.equal(fs.readFileSync(path.join(t.root, 'Archive', 'late.pdf'), 'utf8'), 'do not overwrite');
    assert.ok(exists(path.join(t.root, 'Scan In', 'a.pdf')));
  });

  it('allows a case-only rename on case-insensitive file systems', { skip: process.platform === 'linux' }, () => {
    executeOp(jail, normaliseOp({ op: 'rename', path: 'Scan In/a.pdf', new_name: 'A.pdf' }));
    assert.ok(fs.readdirSync(path.join(t.root, 'Scan In')).includes('A.pdf'));
  });
});

describe('protected items inside folders', () => {
  it('refuses to move or rename a folder that contains a protected name (also via wildcard)', () => {
    const tree = makeTree(['Docs/Sub/pw.txt', 'Docs/a.pdf', 'Plain/b.pdf', 'Target/']);
    try {
      const j = Jail.create(tree.root, { protectedNames: ['pw.*'] });
      const codes = (ops) => validateBatch(j, ops).map((v) => v.error?.code ?? null);
      assert.deepEqual(codes([{ op: 'rename', path: 'Docs', new_name: 'Documents' }]), ['contains_protected']);
      assert.deepEqual(codes([{ op: 'move', from: 'Docs', to_dir: 'Target' }]), ['contains_protected']);
      assert.deepEqual(codes([{ op: 'move', from: 'Docs/a.pdf', to_dir: 'Target' }]), [null]);
      assert.deepEqual(codes([{ op: 'move', from: 'Plain', to_dir: 'Target' }]), [null]);
    } finally {
      tree.cleanup();
    }
  });

  it('refuses to move a folder that contains a protected path (e.g. the audit log)', () => {
    const tree = makeTree(['Archive/logs/', 'Archive/a.pdf', 'Target/']);
    try {
      const j = Jail.create(tree.root, { protectedPaths: [path.join(fs.realpathSync(tree.root), 'Archive', 'logs')] });
      const codes = (ops) => validateBatch(j, ops).map((v) => v.error?.code ?? null);
      assert.deepEqual(codes([{ op: 'rename', path: 'Archive', new_name: 'Old' }]), ['contains_protected']);
    } finally {
      tree.cleanup();
    }
  });
});
