// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Boris Lantelme
'use strict';

(() => {
  // Keep the token out of the address bar and browser history; remember it for this tab only.
  let token = new URLSearchParams(location.search).get('t') ?? '';
  try {
    if (token) sessionStorage.setItem('gfo-token', token);
    else token = sessionStorage.getItem('gfo-token') ?? '';
  } catch {
    // storage unavailable: keep the token in memory only
  }
  if (location.search) history.replaceState(null, '', '/');
  const $ = (id) => document.getElementById(id);
  const statusEl = $('status');
  let busy = false;
  let lastRender = '';

  function showNoAccess(reason) {
    $('no-access-reason').textContent = reason;
    $('no-access').hidden = false;
    $('main-pending').hidden = true;
    $('main-history').hidden = true;
    document.querySelector('.root').hidden = true;
    statusEl.textContent = '';
    document.title = 'GFO – access token needed';
  }

  if (!token) {
    showNoAccess('This tab was not opened by GFO (for example, the address was typed, bookmarked or opened in a new tab), so it has no access token.');
    return;
  }
  let stopped = false;

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: { 'X-GFO-Token': token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && url === '/api/state') {
      stopped = true;
      try {
        sessionStorage.removeItem('gfo-token');
      } catch {
        // ignore
      }
      showNoAccess('The access token of this tab is no longer valid – GFO has been restarted since this tab was opened (e.g. Claude Desktop was restarted).');
      throw new Error('token expired');
    }
    if (!res.ok) throw new Error(data?.error?.message ?? `HTTP ${res.status}`);
    return data;
  }

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  function describe(o) {
    const op = o.op ?? {};
    if (op.op === 'mkdir') return { from: '', to: o.dst ?? op.path };
    return { from: o.src ?? op.from ?? op.path, to: o.dst };
  }

  function opsTable(batch, selectable) {
    const head = el('tr', {},
      selectable ? el('th', { class: 'num' }, '✓') : null,
      el('th', { class: 'num' }, '#'),
      el('th', {}, 'Operation'),
      el('th', {}, 'From'),
      el('th', {}, ''),
      el('th', {}, 'To'),
      selectable ? null : el('th', {}, 'Result'));
    const rows = batch.ops.map((o) => {
      const d = describe(o);
      return el('tr', {},
        selectable ? el('td', { class: 'num' }, el('input', { type: 'checkbox', checked: '', 'data-index': o.index, 'aria-label': `Include operation ${o.index + 1}` })) : null,
        el('td', { class: 'num' }, o.index + 1),
        el('td', { class: 'op' }, o.op?.op ?? '?'),
        el('td', {}, el('code', {}, d.from)),
        el('td', { class: 'arrow' }, d.from ? '→' : ''),
        el('td', {}, el('code', {}, d.to)),
        selectable ? null : el('td', {},
          el('span', { class: `badge s-${o.status}` }, o.status),
          o.error ? el('div', { class: 'error' }, o.error.message) : null));
    });
    return el('table', {}, el('thead', {}, head), el('tbody', {}, rows));
  }

  function pendingCard(batch) {
    const card = el('article', { class: 'batch pending' });
    const approve = el('button', { class: 'approve', onclick: () => decide(batch.id, 'approve', card) }, 'Approve selected');
    const reject = el('button', { class: 'reject', onclick: () => decide(batch.id, 'reject', card) }, 'Reject batch');
    card.append(...[
      el('header', {}, el('strong', {}, batch.id), el('span', { class: 'meta' }, `${batch.ops.length} operation(s) · ${new Date(batch.created).toLocaleString()}`)),
      batch.note ? el('p', { class: 'note' }, batch.note) : null,
      opsTable(batch, true),
      el('div', { class: 'actions' }, approve, reject),
    ].filter(Boolean));
    return card;
  }

  function historyCard(batch) {
    const done = batch.ops.filter((o) => o.status === 'done').length;
    return el('details', { class: 'batch' },
      el('summary', {},
        el('span', { class: `badge s-${batch.status}` }, batch.status), ' ',
        el('strong', {}, batch.id), ' ',
        el('span', { class: 'meta' }, `${done}/${batch.ops.length} done · ${new Date(batch.created).toLocaleString()}`),
        batch.note ? el('span', { class: 'meta' }, ` · ${batch.note}`) : null),
      opsTable(batch, false));
  }

  async function decide(id, action, card) {
    if (busy) return;
    busy = true;
    card.querySelectorAll('button').forEach((b) => (b.disabled = true));
    const exclude = [...card.querySelectorAll('input[type=checkbox]')].filter((c) => !c.checked).map((c) => Number(c.dataset.index));
    try {
      await api('POST', `/api/batches/${encodeURIComponent(id)}/${action}`, { exclude });
      statusEl.textContent = '';
    } catch (err) {
      statusEl.textContent = `Could not ${action} batch ${id}: ${err.message}`;
    } finally {
      busy = false;
      lastRender = '';
      refresh();
    }
  }

  async function refresh() {
    if (busy || stopped) return;
    try {
      const state = await api('GET', '/api/state');
      $('root').textContent = state.root;
      const pending = state.batches.filter((b) => b.status === 'pending');
      const history = state.batches.filter((b) => b.status !== 'pending');
      document.title = pending.length ? `(${pending.length}) GFO – approval needed` : 'GFO – Gated File Organiser';

      // Re-render only when something changed, so checkbox choices are not lost while reading.
      const signature = JSON.stringify(state.batches.map((b) => [b.id, b.status]));
      if (signature !== lastRender) {
        lastRender = signature;
        $('pending').replaceChildren(...(pending.length ? pending.map(pendingCard) : [el('p', { class: 'empty' }, 'Nothing to approve.')]));
        $('history').replaceChildren(...(history.length ? history.slice(0, 30).map(historyCard) : [el('p', { class: 'empty' }, 'No batches yet.')]));
      }
      if (statusEl.dataset.offline) {
        statusEl.textContent = '';
        delete statusEl.dataset.offline;
      }
    } catch (err) {
      if (stopped) return;
      statusEl.textContent = `Connection to GFO lost (${err.message}). Is Claude Desktop still running? After a restart, ask the assistant to open the approval page again.`;
      statusEl.dataset.offline = '1';
    }
  }

  refresh();
  setInterval(refresh, 2000);
})();
