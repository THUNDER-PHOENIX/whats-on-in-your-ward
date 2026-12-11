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
      <p class="links"><a href="${map}" target="_blank" rel="noopener">Open in maps</a><a href="${ics(e)}" download="event-${e.id}.ics">Add to calendar</a></p>
    </div></article>`;
}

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
  $('#list').innerHTML = n ? events.map(card).join('') : emptyState();
  document.documentElement.style.setProperty('--base', '0ms');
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
  loadAreas();
  render();
}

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
  const btn = ev.target.querySelector('button.primary');
  btn.disabled = true;
  try {
    if (LIVE) {
      const res = await fetch(`${API}/events`, {
        method: 'POST',
        headers: { ...HEAD, Prefer: 'return=minimal' },
        body: JSON.stringify({ ...e, status: 'pending' }),
      });
      if (!res.ok) throw new Error('submit returned ' + res.status);
    } else {
      const s = readStore();
      s.added.push({ id: 'local-' + s.nextId++, ...e, status: 'pending', submitted_at: new Date().toISOString() });
      writeStore(s);
    }
    say('Thanks. Your event will appear once it is approved.', 'ok');
    ev.target.reset();
  } catch (err) {
    console.error(err);
    say('Could not send it just now. Try again in a moment.', 'err');
  } finally {
    btn.disabled = false;
  }
};

$('#bunting').innerHTML = Array.from({length: 16}, (_, i) => `<i style="--i:${i}"></i>`).join('');
setInterval(tick, 1000);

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
