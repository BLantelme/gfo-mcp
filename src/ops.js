// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import fs from 'node:fs';
import path from 'node:path';
import { CASE_INSENSITIVE, GfoError, compareKey, isWithin, validateName } from './jail.js';

/**
 * Operations a batch may contain. There is deliberately no delete, copy or overwrite.
 *
 *   { op: "move",   from: "Scan In/a.pdf", to_dir: "Archive/2026", new_name?: "b.pdf" }
 *   { op: "rename", path: "Scan In/a.pdf", new_name: "[DELETE] a.pdf" }
 *   { op: "mkdir",  path: "Archive/2027" }
 *
 * Internally every op is normalised to { kind: "move"|"mkdir", src?, dst } with paths
 * relative to the root.
 */
export function normaliseOp(op) {
  if (!op || typeof op !== 'object') throw new GfoError('invalid_op', 'Operation must be an object.');
  switch (op.op) {
    case 'move': {
      requireString(op.from, 'from');
      requireString(op.to_dir, 'to_dir', true);
      const name = op.new_name ?? lastSegment(op.from);
      validateName(name);
      return { kind: 'move', src: op.from, dst: joinRel(op.to_dir, name), op: 'move' };
    }
    case 'rename': {
      requireString(op.path, 'path');
      requireString(op.new_name, 'new_name');
      validateName(op.new_name);
      return { kind: 'move', src: op.path, dst: joinRel(parentRel(op.path), op.new_name), op: 'rename' };
    }
    case 'mkdir': {
      requireString(op.path, 'path');
      validateName(lastSegment(op.path));
      return { kind: 'mkdir', dst: op.path, op: 'mkdir' };
    }
    default:
      throw new GfoError('invalid_op', `Unknown operation "${op.op}". Allowed: move, rename, mkdir.`);
  }
}

/**
 * Checks a whole batch without touching the file system ("dry run"). Later operations see the
 * effect of earlier ones (e.g. a folder created by mkdir can be a move target).
 * @returns {Array<{index:number, op:object, src?:string, dst:string, error?:{code:string,message:string}}>}
 */
export function validateBatch(jail, ops) {
  const overlay = new Overlay(jail);
  return ops.map((raw, index) => {
    try {
      const n = normaliseOp(raw);
      const checked = checkOp(jail, n, overlay);
      overlay.apply(checked);
      return { index, op: raw, kind: n.kind, src: checked.srcRel, dst: checked.dstRel };
    } catch (err) {
      return { index, op: raw, error: toErrorInfo(err) };
    }
  });
}

/**
 * Executes one normalised operation against the live file system. Re-validates first, because
 * the folder may have changed between submission and approval.
 */
export function executeOp(jail, n) {
  const checked = checkOp(jail, n, new Overlay(jail));
  if (checked.kind === 'mkdir') {
    fs.mkdirSync(checked.dstAbs); // not recursive: fails if it already exists
    return { src: null, dst: checked.dstRel };
  }
  // Last-moment check: never replace an existing entry.
  if (!checked.caseOnly && lexists(checked.dstAbs)) {
    throw new GfoError('target_exists', `Target already exists: ${checked.dstRel}`);
  }
  try {
    fs.renameSync(checked.srcAbs, checked.dstAbs);
  } catch (err) {
    if (err.code === 'EXDEV') {
      throw new GfoError('cross_device', 'Source and target are on different drives. Copy-and-delete is not allowed.');
    }
    throw new GfoError('io_error', `${err.code ?? 'Error'}: ${err.message}`);
  }
  return { src: checked.srcRel, dst: checked.dstRel };
}

function checkOp(jail, n, overlay) {
  const dst = jail.resolve(n.dst);
  if (dst.segments.length === 0) throw new GfoError('invalid_op', 'The root itself cannot be a target.');
  const parentAbs = path.dirname(dst.abs);
  const parentRel = jail.toRel(parentAbs);
  jail.resolve(parentRel); // parent must also be clean
  overlay.assertUntouchedByMovedDirs(dst.abs, n.dst);

  if (!overlay.isDir(parentAbs)) throw new GfoError('target_parent_missing', `Target folder does not exist: ${parentRel || '(root)'}`);

  if (n.kind === 'mkdir') {
    if (overlay.exists(dst.abs)) throw new GfoError('target_exists', `Already exists: ${dst.rel}`);
    return { kind: 'mkdir', dstAbs: dst.abs, dstRel: dst.rel };
  }

  const src = jail.resolve(n.src);
  if (src.segments.length === 0) throw new GfoError('invalid_op', 'The root itself cannot be moved.');
  overlay.assertUntouchedByMovedDirs(src.abs, n.src);
  if (!overlay.exists(src.abs)) throw new GfoError('source_missing', `Source does not exist: ${src.rel}`);

  if (compareKey(src.abs) === compareKey(dst.abs) && src.abs === dst.abs) {
    throw new GfoError('no_change', `Source and target are identical: ${src.rel}`);
  }

  // A rename that only changes letter case is fine on case-insensitive file systems.
  const caseOnly = CASE_INSENSITIVE && compareKey(src.abs) === compareKey(dst.abs);
  if (!caseOnly && overlay.exists(dst.abs)) throw new GfoError('target_exists', `Target already exists: ${dst.rel}`);

  const srcIsDir = overlay.isDir(src.abs);
  if (srcIsDir && isWithin(src.abs, dst.abs) && !caseOnly) {
    throw new GfoError('invalid_op', `A folder cannot be moved into itself: ${src.rel} → ${dst.rel}`);
  }

  const srcStat = src.stat ?? null;
  const parentStat = safeStat(parentAbs);
  if (srcStat && parentStat && srcStat.dev !== parentStat.dev) {
    throw new GfoError('cross_device', 'Source and target are on different drives. Copy-and-delete is not allowed.');
  }

  return { kind: 'move', srcAbs: src.abs, srcRel: src.rel, dstAbs: dst.abs, dstRel: dst.rel, srcIsDir, caseOnly };
}

/** Simulates the effect of earlier operations in the same batch. */
class Overlay {
  constructor(jail) {
    this.jail = jail;
    this.state = new Map(); // compareKey(abs) -> 'file' | 'dir' | null (null = removed)
    this.movedDirs = []; // absolute paths (old and new) of folders moved earlier in the batch
  }

  lookup(abs) {
    const key = compareKey(abs);
    if (this.state.has(key)) return this.state.get(key);
    const st = safeLstat(abs);
    if (!st) return null;
    return st.isDirectory() ? 'dir' : 'file';
  }

  exists(abs) {
    return this.lookup(abs) !== null;
  }

  isDir(abs) {
    return this.lookup(abs) === 'dir';
  }

  apply(checked) {
    if (checked.kind === 'mkdir') {
      this.state.set(compareKey(checked.dstAbs), 'dir');
      return;
    }
    const type = this.lookup(checked.srcAbs);
    this.state.set(compareKey(checked.srcAbs), null);
    this.state.set(compareKey(checked.dstAbs), type);
    if (type === 'dir') this.movedDirs.push(checked.srcAbs, checked.dstAbs);
  }

  /** Paths below a folder that was moved earlier in this batch are ambiguous, so they are refused. */
  assertUntouchedByMovedDirs(abs, display) {
    for (const d of this.movedDirs) {
      if (compareKey(d) !== compareKey(abs) && isWithin(d, abs)) {
        throw new GfoError(
          'batch_conflict',
          `${display} lies inside a folder moved earlier in this batch. Submit it in a separate batch.`,
        );
      }
    }
  }
}

export function toErrorInfo(err) {
  if (err instanceof GfoError) return { code: err.code, message: err.message };
  return { code: 'internal_error', message: String(err?.message ?? err) };
}

function requireString(v, field, allowEmpty = false) {
  if (typeof v !== 'string' || (!allowEmpty && v.trim() === '')) {
    throw new GfoError('invalid_op', `Field "${field}" must be a${allowEmpty ? '' : ' non-empty'} string.`);
  }
}

function lastSegment(rel) {
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

function parentRel(rel) {
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  return parts.slice(0, -1).join('/');
}

function joinRel(dir, name) {
  const d = dir.split(/[\\/]+/).filter(Boolean).join('/');
  return d ? `${d}/${name}` : name;
}

function safeLstat(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

function safeStat(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

function lexists(p) {
  return safeLstat(p) !== null;
}
