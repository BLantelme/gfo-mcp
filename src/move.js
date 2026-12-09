// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { GfoError } from './jail.js';

/**
 * Moves `src` to `dst` without ever replacing an existing `dst`.
 *
 * Node's fs.rename replaces an existing file on Windows (libuv calls MoveFileEx with
 * MOVEFILE_REPLACE_EXISTING) and on POSIX. A check before the rename leaves a small window
 * in which another process could create the target. Where possible, the operating system
 * itself must refuse an occupied target:
 *
 *  - Windows, files: .NET File.Move (MoveFile without the replace flag) via Windows PowerShell.
 *    The paths are passed in environment variables, never on a command line.
 *  - Windows, folders: MoveFileEx cannot replace a folder, so fs.rename is already safe.
 *  - macOS / Linux: Node offers no "no-replace" rename; check-then-rename is used (documented).
 */
export function moveNoReplace(src, dst, { caseOnly = false, isDir = false } = {}) {
  if (!caseOnly && lexists(dst)) throw new GfoError('target_exists', 'Target already exists.');

  if (process.platform === 'win32' && !isDir && !caseOnly) {
    return windowsFileMove(src, dst);
  }
  try {
    fs.renameSync(src, dst);
  } catch (err) {
    throw mapError(err);
  }
}

const PS_SCRIPT =
  "$ErrorActionPreference='Stop';" +
  'try { [System.IO.File]::Move($env:GFO_SRC, $env:GFO_DST); exit 0 }' +
  ' catch [System.IO.IOException] { if (Test-Path -LiteralPath $env:GFO_DST) { exit 17 } else { [Console]::Error.WriteLine($_.Exception.Message); exit 1 } }' +
  ' catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }';

function windowsFileMove(src, dst) {
  const res = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_SCRIPT], {
    env: { ...process.env, GFO_SRC: src, GFO_DST: dst },
    windowsHide: true,
    encoding: 'utf8',
    timeout: 60000,
  });
  if (res.error) {
    throw new GfoError('io_error', `Atomic move not available (Windows PowerShell could not be started: ${res.error.code ?? res.error.message}). Nothing was moved.`);
  }
  if (res.status === 0) return;
  if (res.status === 17) throw new GfoError('target_exists', 'Target already exists (refused by the operating system).');
  throw new GfoError('io_error', `Move failed: ${(res.stderr || '').trim() || `exit code ${res.status}`}`);
}

function mapError(err) {
  if (err.code === 'EXDEV') return new GfoError('cross_device', 'Source and target are on different drives. Copy-and-delete is not allowed.');
  if (err.code === 'EEXIST' || err.code === 'ENOTEMPTY') return new GfoError('target_exists', 'Target already exists.');
  return new GfoError('io_error', `${err.code ?? 'Error'}: ${err.message}`);
}

function lexists(p) {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}
