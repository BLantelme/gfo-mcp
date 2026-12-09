// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import fs from 'node:fs';
import path from 'node:path';

export const AUDIT_FILE = 'gfo-audit.jsonl';

/**
 * Append-only audit log in JSON Lines format. One event per line, flushed to disk
 * before the call returns. File contents are never logged, only paths and outcomes.
 */
export class AuditLog {
  constructor(logDir) {
    fs.mkdirSync(logDir, { recursive: true });
    this.dir = logDir;
    this.file = path.join(logDir, AUDIT_FILE);
  }

  append(event, data = {}) {
    const line = `${JSON.stringify({ ts: new Date().toISOString(), event, ...data })}\n`;
    const fd = fs.openSync(this.file, 'a');
    try {
      fs.writeSync(fd, line);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }

  /** Reads all events; skips lines that cannot be parsed (e.g. a torn last line after a crash). */
  readAll() {
    let text;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
    const events = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {
        // ignore malformed line
      }
    }
    return events;
  }
}
