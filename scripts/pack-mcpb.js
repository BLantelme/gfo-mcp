#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
// Builds dist/gfo-mcp-<version>.mcpb from a clean copy with production dependencies only.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'manifest.json'), 'utf8'));
if (pkg.version !== manifest.version) {
  console.error(`Version mismatch: package.json ${pkg.version} vs manifest.json ${manifest.version}`);
  process.exit(1);
}

const build = path.join(repo, 'build');
const dist = path.join(repo, 'dist');
fs.rmSync(build, { recursive: true, force: true });
fs.mkdirSync(build, { recursive: true });
fs.mkdirSync(dist, { recursive: true });

for (const item of ['manifest.json', 'package.json', 'package-lock.json', 'LICENSE', 'NOTICE', 'README.md', 'src']) {
  fs.cpSync(path.join(repo, item), path.join(build, item), { recursive: true });
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
execFileSync(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: build, stdio: 'inherit', shell: process.platform === 'win32' });

const out = path.join(dist, `gfo-mcp-${pkg.version}.mcpb`);
const mcpb = path.join(repo, 'node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js');
execFileSync(process.execPath, [mcpb, 'pack', build, out], { stdio: 'inherit' });
console.log(`\nBuilt ${path.relative(repo, out)}`);
