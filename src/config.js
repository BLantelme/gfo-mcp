// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
import os from 'node:os';
import path from 'node:path';

/**
 * Reads the server configuration from environment variables.
 * In Claude Desktop these are filled from the extension settings (manifest.json → user_config).
 *
 *   GFO_ROOT             Folder the server may organise (required).
 *   GFO_LOG_DIR          Folder for the audit log (default: ~/.gfo-mcp).
 *   GFO_PROTECTED_NAMES  Comma-separated file/folder names (wildcards * and ?) that are hidden and never touched.
 *   GFO_UI_PORT          Port of the local approval page (default 47615, 0 = random).
 *   GFO_OPEN_BROWSER     "false" disables opening the approval page automatically.
 *   GFO_MAX_OPS          Maximum operations per batch (default 50).
 */
export function loadConfig(rawEnv = process.env) {
  const env = withoutPlaceholders(rawEnv);
  const root = (env.GFO_ROOT ?? '').trim();
  if (!root) {
    throw new Error('GFO_ROOT is not set. Configure the folder to organise in the extension settings.');
  }

  const logDir = (env.GFO_LOG_DIR ?? '').trim() || path.join(os.homedir(), '.gfo-mcp');

  const protectedNames = (env.GFO_PROTECTED_NAMES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const port = parseIntOr(env.GFO_UI_PORT, 47615);
  if (port < 0 || port > 65535) throw new Error(`GFO_UI_PORT out of range: ${port}`);

  const maxOps = parseIntOr(env.GFO_MAX_OPS, 50);
  if (maxOps < 1 || maxOps > 500) throw new Error(`GFO_MAX_OPS must be between 1 and 500, got ${maxOps}`);

  const openBrowser = !/^(false|0|no|off)$/i.test((env.GFO_OPEN_BROWSER ?? '').trim());

  return { root, logDir, protectedNames, port, maxOps, openBrowser };
}

/**
 * Hosts may pass an unfilled optional setting through literally (e.g. "${user_config.log_dir}").
 * Such values are treated as "not set".
 */
function withoutPlaceholders(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === 'string' && /^\$\{[^}]*\}$/.test(v.trim())) continue;
    out[k] = v;
  }
  return out;
}

function parseIntOr(value, fallback) {
  if (value === undefined || String(value).trim() === '') return fallback;
  const n = Number.parseInt(String(value), 10);
  if (!Number.isFinite(n)) throw new Error(`Not a number: ${value}`);
  return n;
}
