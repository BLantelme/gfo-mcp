// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { moveNoReplace } from '../src/move.js';
import { makeTree } from './helpers.js';

let t;
beforeEach(() => {
  t = makeTree(['a.pdf', 'b.pdf', 'Dir/x.txt', 'Other/']);
});
afterEach(() => t.cleanup());
const p = (...s) => path.join(t.root, ...s);

describe('moveNoReplace', () => {
  it('moves a file (with spaces and umlauts in the name)', () => {
    moveNoReplace(p('a.pdf'), p('Other', 'Prämie 2027 [neu].pdf'));
    assert.equal(fs.readFileSync(p('Other', 'Prämie 2027 [neu].pdf'), 'utf8'), 'content of a.pdf');
    assert.ok(!fs.existsSync(p('a.pdf')));
  });

  it('refuses an existing target file and leaves both files untouched', () => {
    assert.throws(() => moveNoReplace(p('a.pdf'), p('b.pdf')), { code: 'target_exists' });
    assert.equal(fs.readFileSync(p('b.pdf'), 'utf8'), 'content of b.pdf');
    assert.equal(fs.readFileSync(p('a.pdf'), 'utf8'), 'content of a.pdf');
  });

  it('moves a folder', () => {
    moveNoReplace(p('Dir'), p('Other', 'Dir'), { isDir: true });
    assert.ok(fs.existsSync(p('Other', 'Dir', 'x.txt')));
  });

  it('refuses an existing target folder', () => {
    fs.mkdirSync(p('Other', 'Dir'));
    assert.throws(() => moveNoReplace(p('Dir'), p('Other', 'Dir'), { isDir: true }), { code: 'target_exists' });
    assert.ok(fs.existsSync(p('Dir', 'x.txt')));
  });
});
