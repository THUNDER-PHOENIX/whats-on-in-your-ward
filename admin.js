// Moderation, inside the site. Opened from the Admin link in the top bar or by
// loading the page with ?admin=1. Everything still needs the passcode.
(() => {
  const CFG = window.EVENT_BOARD || {};
  const LIVE = !!(CFG.supabaseUrl && CFG.supabaseAnonKey);
  const API = LIVE ? CFG.supabaseUrl.replace(/\/+$/, '') + '/rest/v1' : '';
  const HEAD = LIVE ? {
    apikey: CFG.supabaseAnonKey,
    Authorization: 'Bearer ' + CFG.supabaseAnonKey,
    'Content-Type': 'application/json',
  } : {};
  const STORE = 'ward-events-v1';
  const FIELDS = 'id,title,category,area,venue,starts_at,description,organizer,contact';

  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const when = v => String(v || '').replace('T', ' ').slice(0, 16);

  function readStore() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) || '{}');
      return {
        added: Array.isArray(s.added) ? s.added : [],
        deleted: Array.isArray(s.deleted) ? s.deleted : [],
        nextId: Number(s.nextId) || 1000,
      };
    } catch {
      return { added: [], deleted: [], nextId: 1000 };
    }
  }
  const writeStore = s => localStorage.setItem(STORE, JSON.stringify(s));
  const say = (text, kind) => {
    const m = $('#aMsg');
    m.textContent = text;
    m.className = kind || '';
  };

  async function rpc(fn, body) {
    const res = await fetch(`${API}/rpc/${fn}`, { method: 'POST', headers: HEAD, body: JSON.stringify(body) });
    if (!res.ok) throw new Error((await res.text()) || 'rpc ' + res.status);
    return res.json().catch(() => null);
  }

  const row = (e, actions) => `<div class="item">
    <h3>${esc(e.title)}</h3>
    <p class="meta">${esc(e.category)}, ${esc(e.area)}, ${esc(e.venue)}, ${esc(when(e.starts_at))}</p>
    ${e.description ? `<p>${esc(e.description)}</p>` : ''}
    <p class="meta">${esc(e.organizer)} ${esc(e.contact)}</p>
    ${actions}
  </div>`;

  function renderQueue(rows, pass) {
    const m = $('#aMsg');
    m.className = '';
    m.textContent = rows.length ? `${rows.length} waiting for approval.` : 'Nothing waiting. All caught up.';
    $('#aList').innerHTML = rows.map(e => row(e,
      `<button data-id="${esc(e.id)}" data-act="approve" data-pass="${esc(pass)}">Approve</button>
       <button data-id="${esc(e.id)}" data-act="delete" data-pass="${esc(pass)}">Delete</button>`)).join('');
  }

  function renderLive(rows) {
    $('#aLive').innerHTML = rows.length
      ? rows.map(e => row(e, `<button data-id="${esc(e.id)}" data-act="delete" data-pass="${esc($('#aKey').value)}">Remove</button>`)).join('')
      : '<p class="note">Nothing published yet.</p>';
  }

  async function load() {
    if (LIVE) {
      const pass = $('#aKey').value.trim();
      if (!pass) { say('Enter the passcode first.', 'err'); return; }
      try {
        renderQueue(await rpc('admin_pending', { pass }), pass);
      } catch (err) {
        say(/wrong passcode/i.test(String(err.message)) ? 'Wrong passcode.' : 'Could not reach the database.', 'err');
        $('#aList').innerHTML = '';
      }
      try {
        const res = await fetch(`${API}/events?select=${FIELDS}&status=eq.published&order=starts_at.asc`, { headers: HEAD });
        renderLive(res.ok ? await res.json() : []);
      } catch { renderLive([]); }
      return;
    }
    const s = readStore();
    const pending = s.added.filter(e => e.status === 'pending').sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
    const live = s.added.filter(e => e.status === 'published').sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
    renderQueue(pending, '');
    renderLive(live);
  }

  async function act(id, what, pass) {
    if (LIVE) {
      try {
        if (what === 'approve') await rpc('admin_set_status', { event_id: Number(id), new_status: 'published', pass });
        if (what === 'delete') await rpc('admin_delete', { event_id: Number(id), pass });
        await load();
      } catch (err) {
        say(/wrong passcode/i.test(String(err.message)) ? 'Wrong passcode.' : 'That did not go through. Try again.', 'err');
      }
      return;
    }
    const s = readStore();
    const e = s.added.find(x => x.id === id);
    if (!e) return;
    if (what === 'approve') e.status = 'published';
    if (what === 'delete') {
      s.deleted = s.deleted.concat(id);
      s.added = s.added.filter(x => x.id !== id);
    }
    writeStore(s);
    load();
  }

  async function clearAll() {
    const pass = $('#aKey').value.trim();
    if (!pass) { say('Enter the passcode first.', 'err'); return; }
    if (!confirm('Delete every published event from the board? This cannot be undone.')) return;
    try {
      let n;
      try {
        n = await rpc('admin_clear', { pass });
      } catch (err) {
        if (/wrong passcode/i.test(String(err.message || err))) throw err;
        const rows = await (await fetch(`${API}/events?select=id&status=eq.published`, { headers: HEAD })).json();
        for (const r of rows) await rpc('admin_delete', { event_id: Number(r.id), pass });
        n = rows.length;
      }
      say('Removed ' + (typeof n === 'number' ? n : 0) + ' published events.', 'ok');
      await load();
      if (window.__boardRefresh) window.__boardRefresh();
    } catch (err) {
      say(/wrong passcode/i.test(String(err.message || err)) ? 'Wrong passcode.' : 'That did not go through. Try again.', 'err');
    }
  }

  function open(force) {
    const sec = $('#admin');
    if (!sec) return;
    const showing = force === undefined ? sec.hidden : force;
    sec.hidden = !showing;
    $('#board').hidden = showing;
    if (showing) {
      if (LIVE) {
        $('#aMode').textContent = 'Enter the passcode you set in supabase-setup.sql.';
      } else {
        $('#aMode').textContent = 'Demo mode: this uses the same browser storage as the board, so there is no passcode.';
        $('#aGate').hidden = true;
        $('#aClear').hidden = true;
      }
      load();
    }
  }

  function wire() {
    $('#openAdmin').addEventListener('click', () => open(true));
    $('#closeAdmin').addEventListener('click', () => {
      open(false);
      if (window.__boardRefresh) window.__boardRefresh();
    });
    $('#aGo').addEventListener('click', load);
    $('#aKey').addEventListener('keydown', ev => { if (ev.key === 'Enter') load(); });
    $('#aClear').addEventListener('click', clearAll);
    ['#aList', '#aLive'].forEach(sel => $(sel).addEventListener('click', ev => {
      const b = ev.target.closest('button[data-act]');
      if (b) act(b.dataset.id, b.dataset.act, b.dataset.pass || '');
    }));
    if (new URLSearchParams(location.search).get('admin') === '1' || location.hash === '#admin') open(true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
