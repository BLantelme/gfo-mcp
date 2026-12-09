// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import fs from 'node:fs';
import path from 'node:path';

/** File systems on Windows and macOS are case-insensitive by default. */
export const CASE_INSENSITIVE = process.platform === 'win32' || process.platform === 'darwin';

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
// eslint-disable-next-line no-control-regex
const INVALID_CHARS = /[<>:"/\\|?*\u0000-\u001f]/;
const MAX_NAME_LENGTH = 255;
const MAX_SCAN_ENTRIES = 20000;

/**
 * Turns a protected name into a matcher for a single path segment.
 * "*" matches any number of characters, "?" exactly one; everything else is literal.
 */
export function compilePattern(pattern) {
  const key = compareKey(pattern.trim());
  const body = [...key]
    .map((ch) => (ch === '*' ? '.*' : ch === '?' ? '.' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${body}$`, 'u');
}

/** Real path if it exists (resolves Windows 8.3 short names, /private on macOS), else the resolved path. */
function canonical(p) {
  try {
    return fs.realpathSync.native(path.resolve(p));
  } catch {
    return path.resolve(p);
  }
}

export class GfoError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** Key used to compare paths: Unicode NFC, lower-cased on case-insensitive platforms. */
export function compareKey(p) {
  const n = p.normalize('NFC');
  return CASE_INSENSITIVE ? n.toLowerCase() : n;
}

/** True if `child` equals `parent` or lies below it. Both must be absolute. */
export function isWithin(parent, child) {
  const rel = path.relative(compareKey(parent), compareKey(child));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/**
 * Validates a single file or folder name. The rules are the union of Windows, macOS and
 * Google Drive for Desktop restrictions, so a name that passes works everywhere.
 */
export function validateName(name) {
  if (typeof name !== 'string' || name.length === 0) throw new GfoError('invalid_name', 'Name is empty.');
  if (name.length > MAX_NAME_LENGTH) throw new GfoError('invalid_name', `Name is longer than ${MAX_NAME_LENGTH} characters.`);
  if (name === '.' || name === '..') throw new GfoError('invalid_name', `"${name}" is not a valid name.`);
  if (INVALID_CHARS.test(name)) {
    throw new GfoError('invalid_name', `"${name}" contains a character that is not allowed (< > : " / \\ | ? * or control characters).`);
  }
  if (/[. ]$/.test(name)) throw new GfoError('invalid_name', `"${name}" must not end with a dot or a space.`);
  if (/^ /.test(name)) throw new GfoError('invalid_name', `"${name}" must not start with a space.`);
  if (WINDOWS_RESERVED.test(name)) throw new GfoError('invalid_name', `"${name}" is a reserved name on Windows.`);
  return name;
}

/**
 * Confines every path to one root folder.
 *
 * Paths from the client are always relative to the root and use "/" or "\" as separators.
 * Absolute paths, ".." segments, symbolic links and junctions (anywhere on the way) and
 * protected names are rejected. This is a self-imposed confinement, not an OS sandbox:
 * the process still runs with the user's rights.
 */
export class Jail {
  /** @param {string} rootReal real (symlink-free) absolute path of the root */
  constructor(rootReal, { protectedNames = [], protectedPaths = [] } = {}) {
    this.root = rootReal;
    this.protectedPatterns = protectedNames.map(compilePattern);
    this.protectedPaths = protectedPaths.map(canonical);
  }

  static create(root, options) {
    let real;
    try {
      real = fs.realpathSync.native(path.resolve(root));
    } catch {
      throw new GfoError('root_missing', `Root folder does not exist: ${root}`);
    }
    if (!fs.statSync(real).isDirectory()) throw new GfoError('root_missing', `Root is not a folder: ${root}`);
    return new Jail(real, options);
  }

  /** Converts an absolute path inside the root to the client-facing relative form ("a/b/c"). */
  toRel(abs) {
    const rel = path.relative(this.root, abs);
    return rel.split(path.sep).join('/');
  }

  /** True if a single file/folder name matches one of the protected names (wildcards * and ? allowed). */
  isProtectedName(name) {
    const key = compareKey(name);
    return this.protectedPatterns.some((re) => re.test(key));
  }

  /** True if anything protected lies inside `absDir` (the folder itself is checked separately). */
  containsProtected(absDir, limit = MAX_SCAN_ENTRIES) {
    if (this.protectedPaths.some((p) => compareKey(p) !== compareKey(absDir) && isWithin(absDir, p))) return true;
    if (this.protectedPatterns.length === 0) return false;
    let seen = 0;
    const stack = [absDir];
    while (stack.length) {
      const dir = stack.pop();
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (err) {
        throw new GfoError('io_error', `Cannot check the contents of ${this.toRel(dir)}: ${err.code ?? err.message}`);
      }
      for (const e of entries) {
        if (++seen > limit) {
          throw new GfoError('too_large', `${this.toRel(absDir)} contains more than ${limit} items; moving it is refused because its contents cannot be checked for protected items.`);
        }
        if (this.isProtectedName(e.name)) return true;
        if (e.isDirectory() && !e.isSymbolicLink()) stack.push(path.join(dir, e.name));
      }
    }
    return false;
  }

  isProtectedPath(abs) {
    return this.protectedPaths.some((p) => isWithin(p, abs));
  }

  /**
   * Resolves a client path. Throws GfoError if it leaves the root, crosses a link,
   * or touches a protected name/path.
   * @returns {{abs: string, rel: string, segments: string[], stat: fs.Stats|null}}
   */
  resolve(relPath) {
    if (typeof relPath !== 'string') throw new GfoError('invalid_path', 'Path must be a string.');
    if (relPath.includes('\u0000')) throw new GfoError('invalid_path', 'Path contains a NUL character.');
    if (path.isAbsolute(relPath) || path.win32.isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath)) {
      throw new GfoError('outside_root', `Absolute paths are not accepted, use a path relative to the root: ${relPath}`);
    }

    const segments = relPath.split(/[\\/]+/).filter((s) => s !== '' && s !== '.');
    for (const s of segments) {
      if (s === '..') throw new GfoError('outside_root', `".." is not allowed in paths: ${relPath}`);
      if (this.isProtectedName(s)) throw new GfoError('protected', `Path touches a protected name: ${relPath}`);
    }

    const abs = path.join(this.root, ...segments);
    if (!isWithin(this.root, abs)) throw new GfoError('outside_root', `Path leaves the root: ${relPath}`);
    if (this.isProtectedPath(abs)) throw new GfoError('protected', `Path is protected: ${relPath}`);

    // Walk every component: no symlink or junction may appear anywhere on the way.
    let current = this.root;
    let stat = null;
    for (let i = 0; i < segments.length; i++) {
      current = path.join(current, segments[i]);
      try {
        stat = fs.lstatSync(current);
      } catch (err) {
        if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
          stat = null;
          break; // the rest does not exist yet
        }
        throw new GfoError('io_error', `Cannot access ${relPath}: ${err.code ?? err.message}`);
      }
      if (stat.isSymbolicLink()) {
        throw new GfoError('link_rejected', `Symbolic links and junctions are not followed: ${this.toRel(current)}`);
      }
      if (i < segments.length - 1 && !stat.isDirectory()) {
        throw new GfoError('invalid_path', `Not a folder: ${this.toRel(current)}`);
      }
    }
    if (segments.length === 0) stat = fs.lstatSync(this.root);

    // Defence in depth: the real path of the deepest existing component must be inside the root.
    if (stat) {
      const real = fs.realpathSync.native(abs);
      if (!isWithin(this.root, real)) throw new GfoError('outside_root', `Path resolves outside the root: ${relPath}`);
    }

    return { abs, rel: segments.join('/'), segments, stat };
  }
}
