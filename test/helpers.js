// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Creates a temporary root with the given files ("dir/" entries are folders). */
export function makeTree(entries) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gfo-test-'));
  const root = path.join(base, 'root');
  const logs = path.join(base, 'logs');
  fs.mkdirSync(root);
  for (const e of entries) {
    const abs = path.join(root, ...e.split('/').filter(Boolean));
    if (e.endsWith('/')) fs.mkdirSync(abs, { recursive: true });
    else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, `content of ${e}`);
    }
  }
  return { base, root, logs, cleanup: () => fs.rmSync(base, { recursive: true, force: true }) };
}

export const exists = (p) => fs.existsSync(p);
