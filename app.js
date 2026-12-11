const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Data layer. If config.js carries Supabase credentials the board reads and
// writes a shared Postgres table through Supabase's REST API. Without them it
// runs from the bundled events.json plus this browser's storage, so the page
// still works with no backend at all.
const CFG = window.EVENT_BOARD || {};
const LIVE = !!(CFG.supabaseUrl && CFG.supabaseAnonKey);
const API = LIVE ? CFG.supabaseUrl.replace(/\/+$/, '') + '/rest/v1' : '';
const HEAD = LIVE ? {
  apikey: CFG.supabaseAnonKey,
  Authorization: 'Bearer ' + CFG.supabaseAnonKey,
  'Content-Type': 'application/json',
} : {};
const FIELDS = 'id,title,category,area,venue,starts_at,description,organizer,contact';
const STORE = 'ward-events-v1';
const CATEGORIES = ['Festival', 'Cultural', 'Religious', 'Sports', 'Market', 'Civic'];
const pad = n => String(n).padStart(2, '0');
const localInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const todayKey = () => localInput(new Date()).slice(0, 10);

let seed = [];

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

function writeStore(s) {
  localStorage.setItem(STORE, JSON.stringify(s));
}

// Seed dates are relative to the day the page opens, so the board always has
// upcoming events instead of a list that ages out.
async function loadSeed() {
  const res = await fetch('./events.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('events.json returned ' + res.status);
  const rows = await res.json();
  const now = new Date();
  seed = rows.map((r, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + Number(r.inDays || 0), Number(r.hour || 0), 0, 0);
    return {
      id: 'seed-' + (i + 1),
      title: r.title,
      category: r.category,
      area: r.area,
      venue: r.venue || '',
      starts_at: localInput(d),
      description: r.description || '',
      organizer: r.organizer || '',
      contact: r.contact || '',
    };
  });
}

let all = [];

function localApproved() {
  const s = readStore();
  const gone = new Set(s.deleted);
  return seed
    .filter(e => !gone.has(e.id))
    .concat(s.added.filter(e => e.status === 'published' && !gone.has(e.id)))
    .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
}

async function fetchPublished() {
  if (!LIVE) return localApproved();
  const res = await fetch(`${API}/events?select=${FIELDS}&status=eq.published&order=starts_at.asc`, { headers: HEAD });
  if (!res.ok) throw new Error('event database returned ' + res.status);
  return res.json();
}

function matches(e) {
  const q = $('#q').value.trim().toLowerCase();
  const cat = $('#cat').value;
  const area = $('#area').value;
  return String(e.starts_at).slice(0, 10) >= todayKey() &&
    (!cat || e.category === cat) &&
    (!area || e.area === area) &&
    (!q || e.title.toLowerCase().includes(q) || (e.description || '').toLowerCase().includes(q));
}

// Same calendar file the server used to send, built in the page instead.
function ics(e) {
  const one = s => String(s ?? '').replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const body = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//local-events//EN', 'BEGIN:VEVENT',
    `UID:${e.id}@local-events`, `DTSTAMP:${stamp}`,
    `DTSTART:${String(e.starts_at).slice(0, 16).replace(/[-:]/g, '')}00`,
    `SUMMARY:${one(e.title)}`, `LOCATION:${one(`${e.venue} ${e.area}`.trim())}`,
    `DESCRIPTION:${one(e.description)}`, 'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  return 'data:text/calendar;charset=utf-8,' + encodeURIComponent(body);
}

const CATCOL = {festival: '#f4a300', cultural: '#8b5cf6', religious: '#e63e6d', sports: '#1fa38a', market: '#4a63e0', civic: '#64748b'};
const MY_KEY = 'ward-my-submissions-v1';

const siteBase = () => location.origin + location.pathname.replace(/[^/]*$/, '');
const shareUrl = e => siteBase() + '?event=' + encodeURIComponent(e.id);
const when = v => new Date(v).toLocaleString([], {weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'});
const fingerprint = e => [String(e.title || '').trim().toLowerCase(), String(e.starts_at).slice(0, 16), String(e.area || '').trim().toLowerCase()].join('|');

function toast(text) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2800);
}

function readMine() {
  try { return JSON.parse(localStorage.getItem(MY_KEY) || '[]'); } catch { return []; }
}
const writeMine = list => localStorage.setItem(MY_KEY, JSON.stringify(list));

// Poster: drawn on a canvas, no service and no key involved.
function wrapText(g, text, x, y, maxW, lh) {
  const words = String(text).split(/\s+/);
  let line = '', out = 0;
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (g.measureText(test).width > maxW && line) { g.fillText(line, x, y + out); out += lh; line = w; }
    else line = test;
  }
  if (line) { g.fillText(line, x, y + out); out += lh; }
  return y + out;
}

function wrapChars(g, text, x, y, maxW, lh) {
  let line = '', out = 0;
  for (const ch of String(text)) {
    const test = line + ch;
    if (g.measureText(test).width > maxW && line) { g.fillText(line, x, y + out); out += lh; line = ch; }
    else line = test;
  }
  if (line) { g.fillText(line, x, y + out); out += lh; }
  return y + out;
}

function posterCanvas(e) {
  const W = 1080, H = 1350;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const col = CATCOL[String(e.category).toLowerCase()] || '#f4a300';
  const ink = '#16213e', muted = '#5b6479';

  g.fillStyle = '#f4f6fb'; g.fillRect(0, 0, W, H);
  const colours = ['#f4a300', '#e63e6d', '#1fa38a', '#4a63e0', '#ffb703'];
  for (let i = 0; i * 72 < W; i++) {
    g.fillStyle = colours[i % colours.length];
    const x = i * 72;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 72, 0); g.lineTo(x + 36, 62); g.closePath(); g.fill();
  }
  g.fillStyle = col; g.fillRect(0, 84, W, 10);

  g.font = '700 30px system-ui, sans-serif';
  const pill = String(e.category || 'Event').toUpperCase();
  const pw = g.measureText(pill).width + 60;
  g.fillStyle = col;
  g.beginPath();
  if (g.roundRect) g.roundRect(80, 150, pw, 64, 32); else g.rect(80, 150, pw, 64);
  g.fill();
  g.fillStyle = '#ffffff'; g.fillText(pill, 110, 194);

  g.fillStyle = ink;
  g.font = '800 80px "Bricolage Grotesque", system-ui, sans-serif';
  const afterTitle = wrapText(g, e.title, 80, 320, W - 160, 94);

  let y = Math.max(afterTitle + 40, 470);
  g.fillStyle = ink;
  g.font = '700 44px system-ui, sans-serif';
  g.fillText(new Date(e.starts_at).toLocaleString([], {weekday: 'long', day: 'numeric', month: 'long'}), 80, y);
  y += 58;
  g.fillStyle = muted;
  g.font = '500 40px system-ui, sans-serif';
  g.fillText(new Date(e.starts_at).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}), 80, y);
  y += 74;

  g.fillStyle = ink;
  g.font = '700 42px system-ui, sans-serif';
  y = wrapText(g, `${e.venue || e.area}${e.area && e.venue ? ', ' + e.area : ''}`, 80, y, W - 160, 52) + 18;

  if (e.organizer) {
    g.fillStyle = muted;
    g.font = '500 34px system-ui, sans-serif';
    y = wrapText(g, `Organised by ${e.organizer}`, 80, y, W - 160, 44) + 10;
  }
  if (e.description) {
    g.fillStyle = muted;
    g.font = '400 34px system-ui, sans-serif';
    y = wrapText(g, e.description.slice(0, 180), 80, y + 10, W - 160, 46);
  }

  // footer link card
  const fy = H - 250;
  g.fillStyle = '#ffffff';
  g.beginPath();
  if (g.roundRect) g.roundRect(80, fy, W - 160, 150, 22); else g.rect(80, fy, W - 160, 150);
  g.fill();
  g.fillStyle = muted; g.font = '600 28px system-ui, sans-serif';
  g.fillText('All the details and directions:', 112, fy + 52);
  g.fillStyle = ink; g.font = '600 28px ui-monospace, monospace';
  wrapChars(g, shareUrl(e), 112, fy + 94, W - 224, 34);

  g.fillStyle = muted; g.font = '600 28px system-ui, sans-serif';
  g.fillText('What\u2019s on in your ward', 80, H - 60);
  return c;
}

const canvasToBlob = c => new Promise(r => c.toBlob(r, 'image/png'));

async function shareLink(e) {
  const url = shareUrl(e);
  const text = `${e.title} - ${when(e.starts_at)} at ${e.venue || e.area}`;
  if (navigator.share) {
    try { await navigator.share({ title: e.title, text, url }); return; }
    catch (err) { if (err && err.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); toast('Link copied'); }
  catch { window.prompt('Copy this link', url); }
}

async function sharePoster(e) {
  let blob;
  try { blob = await canvasToBlob(posterCanvas(e)); } catch (err) { console.error(err); toast('Could not make the poster'); return; }
  if (!blob) { toast('Could not make the poster'); return; }
  const file = new File([blob], `event-${e.id}-poster.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: e.title, text: `${e.title} - ${when(e.starts_at)}` }); return; }
    catch (err) { if (err && err.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `event-${e.id}-poster.png`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Poster saved');
}

async function showMap(e, box) {
  if (!box) return;
  if (box.dataset.loaded === '1') { box.hidden = !box.hidden; return; }
  box.hidden = false;
  box.innerHTML = '<p class="map-note">Finding the venue...</p>';
  const place = `${e.venue || ''} ${e.area || ''}`.trim();
  const cacheKey = 'geo:' + place;
  const town = String(CFG.locality || '').trim();
  const aLat = Number(CFG.localityLat), aLon = Number(CFG.localityLon);
  const maxKm = Number(CFG.mapRadiusKm) || 25;
  const km = (a, b, c, d) => {
    const R = 6371, r = Math.PI / 180;
    const dLat = (c - a) * r, dLon = (d - b) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  try {
    let hit = null;
    try { hit = JSON.parse(localStorage.getItem(cacheKey) || 'null'); } catch { hit = null; }
    if (!hit) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      const ask = async q => {
        const res = await fetch('https://photon.komoot.io/api/?limit=1&q=' + encodeURIComponent(q), { signal: ctrl.signal });
        if (!res.ok) return null;
        const geo = await res.json();
        const f = geo.features && geo.features[0];
        if (!f) return null;
        return {
          lat: Number(f.geometry.coordinates[1]),
          lon: Number(f.geometry.coordinates[0]),
          name: [f.properties.name, f.properties.city, f.properties.country].filter(Boolean).join(', '),
        };
      };
      try {
        // The area first (a campus or a named ground is easier to find than a
        // hall inside it), then the venue itself.
        for (const q of [e.area ? `${e.area}, ${town}` : '', place ? `${place}, ${town}` : '']) {
          if (!q) continue;
          const got = await ask(q);
          if (!got) continue;
          // Ignore a match that lands somewhere else entirely.
          if (aLat && aLon && km(aLat, aLon, got.lat, got.lon) > maxKm) continue;
          hit = got;
          break;
        }
      } finally {
        clearTimeout(timer);
      }
      if (!hit) throw new Error('no match');
      localStorage.setItem(cacheKey, JSON.stringify(hit));
    }
    const dLon = 0.006, dLat = 0.004;
    const bbox = [hit.lon - dLon, hit.lat - dLat, hit.lon + dLon, hit.lat + dLat].join(',');
    box.innerHTML = `<iframe class="map" loading="lazy" title="Map of ${esc(place)}"
      src="https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${hit.lat},${hit.lon}"></iframe>
      <p class="map-note">Approximate area: ${esc(hit.name || place)}</p>`;
    box.dataset.loaded = '1';
  } catch (err) {
    console.warn('map not found for this venue', err && err.message);
    box.innerHTML = `<p class="map-note">The map could not be found for this venue. <a href="https://www.openstreetmap.org/search?query=${encodeURIComponent(place)}" target="_blank" rel="noopener">Open it on a map instead</a>.</p>`;
    box.dataset.loaded = '1';
  }
}

let nextEv = null;
function tick() {
  const el = $('#next');
  el.style.display = nextEv ? 'flex' : 'none';
  if (!nextEv) return;
  const s = Math.floor((new Date(nextEv.starts_at) - Date.now()) / 1000);
  if (s <= 0) { $('#nt').textContent = 'Happening now: ' + nextEv.title; return; }
  const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  $('#nt').textContent = `Next up: ${nextEv.title} in ${d ? d + 'd ' : ''}${h}h ${m}m ${s % 60}s`;
}

function card(e, i) {
  const d = new Date(e.starts_at);
  const time = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
  const where = e.venue || e.area;
  const map = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(`${e.venue} ${e.area}`);
  return `<article class="ev" data-cat="${esc(e.category.toLowerCase())}" style="--i:${i}">
    <div class="stub"><span>${d.toLocaleString([], {month: 'short'})}</span><b>${d.getDate()}</b><span>${d.toLocaleString([], {weekday: 'short'})}</span></div>
    <div class="body">
      <h2>${esc(e.title)}</h2>
      <p class="meta">${time} at ${esc(where)}, ${esc(e.area)} (${esc(e.category)})</p>
      ${e.description ? `<p>${esc(e.description)}</p>` : ''}
      ${e.organizer ? `<p class="meta">Organised by ${esc(e.organizer)}${e.contact ? ', ' + esc(e.contact) : ''}</p>` : ''}
      <p class="links"><a href="${map}" target="_blank" rel="noopener">Open in maps</a><a href="${ics(e)}" download="event-${e.id}.ics">Add to calendar</a><button type="button" class="linkish" data-map="${esc(e.id)}">Map</button><button type="button" class="linkish" data-share="${esc(e.id)}">Share</button><button type="button" class="linkish" data-poster="${esc(e.id)}">Poster</button></p>
      <div class="mapbox" hidden></div>
    </div></article>`;
}

let view = 'list';
let focusId = new URLSearchParams(location.search).get('event');
let calY = null, calM = null, calDay = null;

function render() {
  const events = all.filter(matches);
  nextEv = events[0] || null; tick();
  const n = events.length;
  const count = $('#count');
  if (count) {
    count.textContent = n === 0 ? 'Nothing coming up' : n === 1 ? '1 event coming up' : `${n} events coming up`;
    count.classList.remove('bump');
    void count.offsetWidth;
    count.classList.add('bump');
  }
  if (focusId) { renderFocus(); return; }
  if (view === 'calendar') {
    $('#list').hidden = true;
    $('#cal').hidden = false;
    renderCalendar(events);
  } else {
    $('#cal').hidden = true;
    $('#list').hidden = false;
    $('#list').innerHTML = pendingCards() + (n ? events.map(card).join('') : emptyState());
  }
  document.documentElement.style.setProperty('--base', '0ms');
}

function pendingCards() {
  const published = new Set(all.map(fingerprint));
  let mine;
  if (LIVE) {
    mine = readMine().filter(m => !published.has(m.fp || fingerprint(m)));
  } else {
    mine = readStore().added.filter(e => e.status === 'pending');
  }
  return mine.map((m, i) => {
    const d = new Date(m.starts_at);
    return `<article class="ev pending" style="--i:${i}">
      <div class="stub"><span>${d.toLocaleString([], {month: 'short'})}</span><b>${d.getDate()}</b><span>${d.toLocaleString([], {weekday: 'short'})}</span></div>
      <div class="body">
        <p class="badge">Waiting for approval</p>
        <h2>${esc(m.title)}</h2>
        <p class="meta">${esc(when(m.starts_at))} at ${esc(m.venue || m.area)}, ${esc(m.area)} (${esc(m.category)})</p>
        ${m.description ? `<p>${esc(m.description)}</p>` : ''}
        <p class="meta">Only you can see this until a moderator approves it.</p>
      </div></article>`;
  }).join('');
}

function renderFocus() {
  $('#cal').hidden = true;
  $('#list').hidden = false;
  const e = all.find(x => String(x.id) === String(focusId));
  if (!e) {
    $('#list').innerHTML = `<div class="empty"><p>That event is not on the board any more.</p><button type="button" class="ghost" data-showall>Show all events</button></div>`;
    return;
  }
  $('#list').innerHTML = `<p class="focusbar">You opened a shared event. <button type="button" class="linkish" data-showall>Show all events</button></p>`
    + card(e, 0).replace('class="ev"', 'class="ev focus"');
  document.documentElement.style.setProperty('--base', '0ms');
}

function renderCalendar(events) {
  const now = new Date();
  if (calY === null) {
    calY = now.getFullYear(); calM = now.getMonth();
    if (nextEv) {
      const d = new Date(nextEv.starts_at);
      if (d.getFullYear() !== calY || d.getMonth() !== calM) { calY = d.getFullYear(); calM = d.getMonth(); }
    }
  }
  const byDay = new Map();
  for (const e of events) {
    const k = String(e.starts_at).slice(0, 10);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(e);
  }
  const first = new Date(calY, calM, 1);
  const days = new Date(calY, calM + 1, 0).getDate();
  const pad0 = first.getDay();
  const tKey = todayKey();
  let cells = '';
  for (let i = 0; i < pad0; i++) cells += '<span class="cal-pad"></span>';
  for (let d = 1; d <= days; d++) {
    const k = `${calY}-${pad(calM + 1)}-${pad(d)}`;
    const n = (byDay.get(k) || []).length;
    cells += `<button type="button" class="cal-day${n ? ' has' : ''}${k === tKey ? ' today' : ''}${k === calDay ? ' sel' : ''}" data-day="${k}" aria-label="${k}${n ? ', ' + n + ' events' : ''}"><span>${d}</span>${n ? `<i>${n}</i>` : ''}</button>`;
  }
  const dow = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(d => `<span class="cal-dow">${d}</span>`).join('');
  const sel = calDay ? (byDay.get(calDay) || []) : [];
  const dayList = calDay
    ? (sel.length ? sel.map(card).join('') : '<p class="cal-empty">Nothing on that day.</p>')
    : '<p class="cal-empty">Pick a day to see what is on.</p>';
  $('#cal').innerHTML = `<div class="cal">
    <div class="cal-head">
      <button type="button" class="linkish" data-cal="prev" aria-label="Previous month">&lsaquo;</button>
      <strong>${first.toLocaleString([], {month: 'long', year: 'numeric'})}</strong>
      <button type="button" class="linkish" data-cal="next" aria-label="Next month">&rsaquo;</button>
    </div>
    <div class="cal-grid">${dow}${cells}</div>
    <div class="cal-day-list">${dayList}</div>
  </div>`;
}

function emptyState() {
  return `<div class="empty">
    <svg viewBox="0 0 64 64" width="60" height="60" aria-hidden="true">
      <rect x="7" y="13" width="50" height="44" rx="9" fill="none" stroke="currentColor" stroke-width="3"/>
      <path d="M7 25h50" stroke="currentColor" stroke-width="3"/>
      <path d="M20 7v11M44 7v11" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
      <circle cx="32" cy="41" r="4.5" fill="currentColor"/>
    </svg>
    <p>Nothing matches that yet.</p>
    <button type="button" class="ghost" data-clear>Clear the filters</button>
  </div>`;
}

function loadAreas() {
  const keep = $('#area').value;
  const areas = [...new Set(all.map(e => e.area))].sort();
  $('#area').innerHTML = '<option value="">All areas</option>' + areas.map(a => `<option>${esc(a)}</option>`).join('');
  $('#area').value = areas.includes(keep) ? keep : '';
}

function skeletons() {
  $('#list').innerHTML = Array.from({ length: 3 }, () => `<article class="ev sk">
    <div class="stub"></div>
    <div class="body"><div class="l w70"></div><div class="l w90"></div><div class="l w45"></div></div>
  </article>`).join('');
}

function say(text, kind) {
  const m = $('#msg');
  m.textContent = text;
  m.className = kind || '';
}

async function refresh() {
  if (!all.length) skeletons();
  try {
    if (!LIVE && !seed.length) await loadSeed();
    all = await fetchPublished();
  } catch (err) {
    console.error('Event database unavailable, using the bundled events', err);
    if (!seed.length) await loadSeed().catch(e => console.error(e));
    all = localApproved();
  }
  if (LIVE) {
    const published = new Set(all.map(fingerprint));
    const mine = readMine();
    const keep = mine.filter(m => !published.has(m.fp || fingerprint(m)));
    if (keep.length !== mine.length) writeMine(keep);
  }
  loadAreas();
  render();
}

window.__boardRefresh = refresh;

['q', 'cat', 'area'].forEach(id => $('#' + id).addEventListener('input', render));
$('#list').addEventListener('click', ev => {
  if (ev.target.closest('[data-clear]')) {
    $('#q').value = ''; $('#cat').value = ''; $('#area').value = '';
    render();
  }
});
$('#open').onclick = () => { $('#msg').textContent = ''; $('#dlg').showModal(); };
$('#close').onclick = () => $('#dlg').close();
$('#f').onsubmit = async ev => {
  ev.preventDefault();
  const b = Object.fromEntries(new FormData(ev.target));
  if (b.website) { say('Thanks. Your event will appear once it is approved.', 'ok'); ev.target.reset(); return; }
  const text = (v, n) => String(v ?? '').trim().slice(0, n);
  const e = {
    title: text(b.title, 120), category: text(b.category, 20), area: text(b.area, 60),
    venue: text(b.venue, 120), starts_at: text(b.starts_at, 16), description: text(b.description, 600),
    organizer: text(b.organizer, 80), contact: text(b.contact, 80),
  };
  if (!e.title || !e.area || !e.starts_at || !CATEGORIES.includes(e.category)) {
    say('Add a title, category, area and start time.', 'err');
    return;
  }
  const me = window.BoardAuth && window.BoardAuth.getUser ? window.BoardAuth.getUser() : null;
  if (window.BoardAuth && window.BoardAuth.needsSignIn && window.BoardAuth.needsSignIn() && !me) {
    say('Log in first so the event is saved under your name.', 'err');
    window.BoardAuth.open('login');
    return;
  }
  const btn = ev.target.querySelector('button.primary');
  btn.disabled = true;
  try {
    if (LIVE) {
      const payload = JSON.stringify({ ...e, status: 'pending', ...(me ? { user_id: me.id } : {}) });
      const send = async () => fetch(`${API}/events`, {
        method: 'POST',
        headers: { ...(window.BoardAuth && window.BoardAuth.headers ? window.BoardAuth.headers() : HEAD), Prefer: 'return=minimal' },
        body: payload,
      });
      let res = await send();
      // A phone that has been asleep can hold a stale token; renew and retry once.
      if (res.status === 401 && me && window.BoardAuth && window.BoardAuth.refresh) {
        const fresh = await window.BoardAuth.refresh();
        if (fresh) res = await send();
      }
      if (!res.ok) {
        const body = await res.text();
        const err = new Error(body || ('submit returned ' + res.status));
        err.status = res.status;
        try {
          const j = JSON.parse(body);
          err.detail = j.message || j.error_description || j.msg || '';
        } catch { err.detail = ''; }
        throw err;
      }
      const mine = readMine();
      mine.push({ ...e, fp: fingerprint(e), submitted_at: new Date().toISOString() });
      writeMine(mine);
    } else {
      const s = readStore();
      s.added.push({ id: 'local-' + s.nextId++, ...e, status: 'pending', submitted_at: new Date().toISOString() });
      writeStore(s);
    }
    say('Thanks. Your event will appear once it is approved.', 'ok');
    ev.target.reset();
    await refresh();
  } catch (err) {
    console.error(err);
    const status = err && err.status;
    if (status === 401 || status === 403) {
      say('You are signed out or your session expired. Log in and send it again.', 'err');
      if (window.BoardAuth) window.BoardAuth.open('login');
    } else if (status === 400 && err.detail) {
      say('The board refused it: ' + err.detail, 'err');
    } else if (!navigator.onLine) {
      say('You look offline. Reconnect and send it again.', 'err');
    } else {
      say('Could not send it just now. Check your connection and try again.', 'err');
    }
  } finally {
    btn.disabled = false;
  }
};

$('#bunting').innerHTML = Array.from({length: 16}, (_, i) => `<i style="--i:${i}"></i>`).join('');
setInterval(tick, 1000);

function setView(v) {
  view = v;
  calDay = null;
  const list = $('#v-list'), cal = $('#v-cal');
  list.classList.toggle('on', v === 'list');
  cal.classList.toggle('on', v === 'calendar');
  list.setAttribute('aria-selected', String(v === 'list'));
  cal.setAttribute('aria-selected', String(v === 'calendar'));
  render();
}
$('#v-list').addEventListener('click', () => setView('list'));
$('#v-cal').addEventListener('click', () => setView('calendar'));

// One click handler for everything the cards and the calendar render.
document.addEventListener('click', ev => {
  const hit = sel => ev.target.closest(sel);
  const find = id => all.find(x => String(x.id) === String(id))
    || readMine().find(x => String(x.id) === String(id));

  const showAll = hit('[data-showall]');
  if (showAll) {
    focusId = null;
    history.replaceState(null, '', location.pathname);
    render();
    return;
  }
  const share = hit('[data-share]');
  if (share) { const e = find(share.dataset.share); if (e) shareLink(e); return; }
  const poster = hit('[data-poster]');
  if (poster) { const e = find(poster.dataset.poster); if (e) sharePoster(e); return; }
  const mapBtn = hit('[data-map]');
  if (mapBtn) {
    const e = find(mapBtn.dataset.map);
    const box = mapBtn.closest('.ev')?.querySelector('.mapbox');
    if (e) showMap(e, box);
    return;
  }
  const nav = hit('[data-cal]');
  if (nav) {
    if (nav.dataset.cal === 'prev') calM--; else calM++;
    if (calM < 0) { calM = 11; calY--; }
    if (calM > 11) { calM = 0; calY++; }
    calDay = null;
    render();
    return;
  }
  const day = hit('[data-day]');
  if (day) {
    calDay = calDay === day.dataset.day ? null : day.dataset.day;
    render();
  }
});

(async () => {
  await refresh();
})();

// Local mode only: keep the board in step when another tab approves something.
addEventListener('storage', ev => {
  if (!LIVE && ev.key === STORE) refresh();
});

// Festival sky: fireworks, drifting lanterns, tap anywhere for a burst
(() => {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const cv = document.getElementById('fx'), ctx = cv.getContext('2d');
  const COLORS = ['#f4a300', '#e63e6d', '#1fa38a', '#4a63e0', '#ffb703'];
  const rnd = (a, b) => a + Math.random() * (b - a);
  let W, H, t = 0, parts = [], rockets = [], lanterns = [];
  const pick = () => COLORS[(Math.random() * COLORS.length) | 0];
  const side = () => {
    const m = (W - 760) / 2;
    if (m > 120 && Math.random() < 0.85) return Math.random() < 0.5 ? rnd(30, m - 30) : rnd(W - m + 30, W - 30);
    return rnd(30, W - 30);
  };
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    W = innerWidth; H = innerHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function burst(x, y, c) {
    if (parts.length > 700) return;
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * Math.PI * 2, v = rnd(1.2, 4.2);
      parts.push({x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, c});
    }
  }
  function frame() {
    t += 0.016;
    ctx.clearRect(0, 0, W, H);
    for (const l of lanterns) {
      l.y -= l.sp;
      if (l.y < -70) { l.y = H + 70; l.x = side(); }
      const x = l.x + Math.sin(t * 0.8 + l.ph) * 14, w = 22 * l.s, h = 30 * l.s;
      const g = ctx.createRadialGradient(x, l.y, 2, x, l.y, w * 2.6);
      g.addColorStop(0, 'rgba(255,170,40,.45)'); g.addColorStop(1, 'rgba(255,170,40,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, l.y, w * 2.6, 0, 6.283); ctx.fill();
      ctx.fillStyle = '#f4a300'; ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x - w / 2, l.y - h / 2, w, h, 6 * l.s) : ctx.rect(x - w / 2, l.y - h / 2, w, h);
      ctx.fill();
    }
    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i];
      r.y -= 6;
      ctx.fillStyle = r.c; ctx.fillRect(r.x - 1.5, r.y, 3, 12);
      if (r.y <= r.ty) { burst(r.x, r.y, r.c); rockets.splice(i, 1); }
    }
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.vx *= 0.985; p.vy = p.vy * 0.985 + 0.035; p.x += p.vx; p.y += p.vy; p.life -= 0.014;
      if (p.life <= 0) { parts.splice(i, 1); continue; }
      ctx.globalAlpha = p.life; ctx.fillStyle = p.c;
      ctx.beginPath(); ctx.arc(p.x, p.y, 2.2, 0, 6.283); ctx.fill();
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(frame);
  }
  resize();
  addEventListener('resize', resize);
  lanterns = Array.from({length: 7}, () => ({x: side(), y: rnd(0, H), s: rnd(0.7, 1.2), sp: rnd(0.25, 0.55), ph: rnd(0, 6.28)}));
  setInterval(() => { if (!document.hidden && rockets.length < 3) rockets.push({x: side(), y: H, ty: rnd(H * 0.12, H * 0.5), c: pick()}); }, 1600);
  addEventListener('pointerdown', e => {
    if (e.target.closest('button,a,input,select,textarea,dialog,label')) return;
    burst(e.clientX, e.clientY, pick());
  });
  frame();
})();
