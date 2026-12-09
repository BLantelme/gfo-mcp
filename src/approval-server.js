// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toErrorInfo } from './ops.js';

const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui');
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
};
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};
const MAX_BODY = 64 * 1024;

/**
 * Local approval page. Listens on 127.0.0.1 only.
 *
 * Protection layers:
 *  - Host header must be 127.0.0.1:<port> or localhost:<port> (blocks DNS rebinding).
 *  - Every API call needs the per-start random token in the X-GFO-Token header. A custom
 *    header cannot be sent cross-origin without a CORS preflight, which this server never grants.
 *  - Origin, when present, must be this server.
 */
export class ApprovalServer {
  constructor({ store, root, port, log = () => {} }) {
    this.store = store;
    this.root = root;
    this.preferredPort = port;
    this.log = log;
    this.token = crypto.randomBytes(24).toString('hex');
    this.lastSeen = 0;
    this.server = http.createServer((req, res) => this.handle(req, res).catch((err) => this.fail(res, 500, toErrorInfo(err))));
  }

  async start() {
    this.port = await listen(this.server, this.preferredPort).catch(async (err) => {
      if (err.code !== 'EADDRINUSE' || this.preferredPort === 0) throw err;
      this.log(`Port ${this.preferredPort} is in use, falling back to a random port.`);
      return listen(this.server, 0);
    });
    // The full URL carries the token and is only ever handed to the user's browser.
    this.url = `http://127.0.0.1:${this.port}/?t=${this.token}`;
    this.publicUrl = `http://127.0.0.1:${this.port}/`;
    return this.publicUrl;
  }

  stop() {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  /** True if an approval page polled within the last few seconds. */
  isPageOpen() {
    return Date.now() - this.lastSeen < 6000;
  }

  async handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const host = String(req.headers.host ?? '').toLowerCase();
    if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) return this.fail(res, 421, 'Invalid host.');

    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      const body = fs.readFileSync(path.join(UI_DIR, file));
      res.writeHead(200, { 'Content-Type': type, ...SECURITY_HEADERS });
      return res.end(body);
    }

    if (!url.pathname.startsWith('/api/')) return this.fail(res, 404, 'Not found.');
    if (!this.checkToken(req.headers['x-gfo-token'])) return this.fail(res, 403, 'Invalid or missing token. Ask the assistant to open the approval page again.');
    const origin = req.headers.origin;
    if (origin && origin !== `http://127.0.0.1:${this.port}` && origin !== `http://localhost:${this.port}`) {
      return this.fail(res, 403, 'Cross-origin requests are not allowed.');
    }

    if (req.method === 'GET' && url.pathname === '/api/state') {
      this.lastSeen = Date.now();
      return this.json(res, 200, { root: this.root, batches: this.store.list().slice(0, 100) });
    }

    const m = url.pathname.match(/^\/api\/batches\/([\w-]+)\/(approve|reject)$/);
    if (req.method === 'POST' && m) {
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return this.fail(res, 415, 'JSON expected.');
      const body = await readJson(req);
      try {
        const batch = m[2] === 'approve' ? this.store.approve(m[1], body.exclude ?? []) : this.store.reject(m[1], 'rejected on approval page');
        return this.json(res, 200, { batch });
      } catch (err) {
        return this.fail(res, 409, toErrorInfo(err));
      }
    }
    return this.fail(res, 404, 'Not found.');
  }

  checkToken(value) {
    if (typeof value !== 'string') return false;
    const a = Buffer.from(value);
    const b = Buffer.from(this.token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  json(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS });
    res.end(JSON.stringify(data));
  }

  fail(res, status, error) {
    if (res.headersSent) return res.end();
    this.json(res, status, { error: typeof error === 'string' ? { message: error } : error });
  }
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve(server.address().port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

/** Opens a URL in the default browser without going through a shell. */
export function openInBrowser(url) {
  let cmd;
  let args;
  if (process.platform === 'win32') {
    cmd = 'rundll32.exe';
    args = ['url.dll,FileProtocolHandler', url];
  } else if (process.platform === 'darwin') {
    cmd = 'open';
    args = [url];
  } else {
    cmd = 'xdg-open';
    args = [url];
  }
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}
