// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('requires a root', () => assert.throws(() => loadConfig({}), /GFO_ROOT/));

  it('treats unfilled ${...} placeholders as unset', () => {
    const c = loadConfig({ GFO_ROOT: '/x', GFO_LOG_DIR: '${user_config.log_dir}', GFO_UI_PORT: '${user_config.ui_port}' });
    assert.match(c.logDir, /\.gfo-mcp$/);
    assert.equal(c.port, 47615);
  });

  it('parses protected names and flags', () => {
    const c = loadConfig({ GFO_ROOT: '/x', GFO_PROTECTED_NAMES: ' PW, PW.txt ,,', GFO_OPEN_BROWSER: 'false', GFO_MAX_OPS: '10' });
    assert.deepEqual(c.protectedNames, ['PW', 'PW.txt']);
    assert.equal(c.openBrowser, false);
    assert.equal(c.maxOps, 10);
  });

  it('rejects out-of-range values', () => {
    assert.throws(() => loadConfig({ GFO_ROOT: '/x', GFO_MAX_OPS: '0' }));
    assert.throws(() => loadConfig({ GFO_ROOT: '/x', GFO_UI_PORT: '70000' }));
  });
});

describe('release metadata', () => {
  it('package.json and manifest.json versions match', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)));
    const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url)));
    assert.equal(pkg.version, manifest.version);
  });

  it('server.json (MCP Registry) matches name and version', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)));
    const server = JSON.parse(fs.readFileSync(new URL('../server.json', import.meta.url)));
    assert.equal(server.version, pkg.version);
    assert.equal(server.name, 'io.github.BLantelme/gfo-mcp');
    assert.ok(server.description.length <= 100);
    assert.match(server.packages[0].identifier, new RegExp(`/v${pkg.version}/gfo-mcp-${pkg.version}\\.mcpb$`));
  });
});
