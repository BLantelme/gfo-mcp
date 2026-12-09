// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { GfoError, Jail, validateName } from '../src/jail.js';
import { makeTree } from './helpers.js';

const t = makeTree(['Scan In/a.pdf', 'Scan In/PW.txt', 'Archive/']);
const outside = path.join(t.base, 'outside');
fs.mkdirSync(outside);
fs.writeFileSync(path.join(outside, 'secret.txt'), 'x');
const jail = Jail.create(t.root, { protectedNames: ['PW.txt', 'PW'] });
after(() => t.cleanup());

const rejects = (fn, code) => assert.throws(fn, (err) => err instanceof GfoError && err.code === code);

describe('Jail.resolve', () => {
  it('resolves relative paths with either separator', () => {
    assert.equal(jail.resolve('Scan In/a.pdf').rel, 'Scan In/a.pdf');
    assert.equal(jail.resolve('Scan In\\a.pdf').rel, 'Scan In/a.pdf');
    assert.equal(jail.resolve('').rel, '');
  });

  it('rejects absolute paths', () => {
    rejects(() => jail.resolve(path.join(t.root, 'Scan In')), 'outside_root');
    rejects(() => jail.resolve('C:\\Windows'), 'outside_root');
    rejects(() => jail.resolve('C:foo'), 'outside_root');
    rejects(() => jail.resolve('\\\\server\\share'), 'outside_root');
  });

  it('rejects parent traversal', () => {
    rejects(() => jail.resolve('../outside/secret.txt'), 'outside_root');
    rejects(() => jail.resolve('Scan In/../../outside'), 'outside_root');
    rejects(() => jail.resolve('Scan In/..'), 'outside_root');
  });

  it('rejects NUL bytes', () => rejects(() => jail.resolve('a\u0000b'), 'invalid_path'));

  it('rejects protected names case-insensitively on case-insensitive platforms', () => {
    rejects(() => jail.resolve('Scan In/PW.txt'), 'protected');
    if (process.platform !== 'linux') rejects(() => jail.resolve('Scan In/pw.TXT'), 'protected');
  });

  it('rejects symbolic links and junctions on the way', (ctx) => {
    const link = path.join(t.root, 'escape');
    try {
      fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    } catch {
      ctx.skip('cannot create links here');
      return;
    }
    rejects(() => jail.resolve('escape'), 'link_rejected');
    rejects(() => jail.resolve('escape/secret.txt'), 'link_rejected');
    fs.unlinkSync(link);
  });

  it('rejects a root that does not exist', () => rejects(() => Jail.create(path.join(t.base, 'nope')), 'root_missing'));
});

describe('validateName', () => {
  for (const bad of ['', '.', '..', 'a/b', 'a\\b', 'a:b', 'a*b', 'a?b', 'a"b', 'a<b', 'a>b', 'a|b', 'trail.', 'trail ', ' lead', 'CON', 'nul.txt', 'com1', 'LPT9.pdf', 'x'.repeat(256), 'tab\tname']) {
    it(`rejects ${JSON.stringify(bad.length > 20 ? `${bad.slice(0, 10)}…` : bad)}`, () => rejects(() => validateName(bad), 'invalid_name'));
  }
  for (const good of ['[LÖSCHEN] Rechnung 12-2026.pdf', 'Befund (Kopie).pdf', 'conference.pdf', 'Umlaute äöüß.txt', '.hidden']) {
    it(`accepts ${JSON.stringify(good)}`, () => assert.equal(validateName(good), good));
  }
});

describe('protected name patterns', () => {
  const j = Jail.create(t.root, { protectedNames: ['pw.*', 'secret?', '*.key', '[x]'] });
  it('supports * and ?', () => {
    assert.ok(j.isProtectedName('pw.txt'));
    assert.ok(j.isProtectedName('pw.docx'));
    assert.ok(!j.isProtectedName('pw'));
    assert.ok(j.isProtectedName('secret1'));
    assert.ok(!j.isProtectedName('secret12'));
    assert.ok(j.isProtectedName('id.key'));
  });
  it('treats other characters literally', () => {
    assert.ok(j.isProtectedName('[x]'));
    assert.ok(!j.isProtectedName('x'));
    assert.ok(!j.isProtectedName('pwXtxt'));
  });
});
