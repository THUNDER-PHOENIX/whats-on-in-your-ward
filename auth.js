// Accounts: sign up, log in, log out, and "my submissions".
// Uses Supabase Auth through supabase-js loaded from a CDN. If the database has
// not had the user_id column added yet, the board keeps working the old way and
// this panel says so instead of breaking submissions.
(() => {
  const CFG = window.EVENT_BOARD || {};
  const LIVE = !!(CFG.supabaseUrl && CFG.supabaseAnonKey);
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const when = v => String(v || '').replace('T', ' ').slice(0, 16);

  let client = null;
  let user = null;
  let token = null;
  let hasUserCol = false;
  let mode = 'login';

  const BoardAuth = {
    getUser: () => user,
    token: () => token,
    hasUserColumn: () => hasUserCol,
    needsSignIn: () => LIVE && hasUserCol,
    open: m => openDialog(m || 'login'),
    // Headers carrying the signed-in person's token, so the database knows who
    // is asking. Falls back to the publishable key when nobody is signed in.
    headers: () => ({
      apikey: CFG.supabaseAnonKey,
      Authorization: 'Bearer ' + (token || CFG.supabaseAnonKey),
      'Content-Type': 'application/json',
    }),
    // A token can go stale on a phone that has been asleep; try once to renew it.
    refresh: async () => {
      if (!client) return null;
      try {
        const { data, error } = await client.auth.refreshSession();
        if (error || !data || !data.session) return null;
        token = data.session.access_token;
        user = data.session.user;
        return token;
      } catch { return null; }
    },
  };
  window.BoardAuth = BoardAuth;

  const base = () => CFG.supabaseUrl.replace(/\/+$/, '') + '/rest/v1';
  const head = () => ({
    apikey: CFG.supabaseAnonKey,
    Authorization: 'Bearer ' + CFG.supabaseAnonKey,
    'Content-Type': 'application/json',
  });

  function sayAuth(text, kind) {
    const m = $('#authMsg');
    if (!m) return;
    m.textContent = text;
    m.className = kind || '';
  }

  const displayName = () => {
    const n = user && user.user_metadata && user.user_metadata.name;
    return (n && String(n).trim()) || (user && user.email ? user.email.split('@')[0] : 'you');
  };

  function renderHeader() {
    const box = $('#userArea');
    if (!box) return;
    if (!LIVE) { box.innerHTML = ''; return; }
    if (user) {
      box.innerHTML = `<button type="button" class="linkish who" id="nameBtn" title="Change your name">${esc(displayName())}</button>
        <button type="button" class="linkish" id="myBtn">My submissions</button>
        <button type="button" class="linkish" id="logoutBtn">Log out</button>`;
      $('#nameBtn').onclick = () => openDialog('profile');
      $('#myBtn').onclick = () => showMine();
      $('#logoutBtn').onclick = async () => {
        await client.auth.signOut();
        user = null;
        token = null;
        renderHeader();
        hideMine();
        if (window.__boardRefresh) window.__boardRefresh();
      };
    } else {
      box.innerHTML = `<button type="button" class="linkish" id="loginBtn">Log in</button>
        <button type="button" class="linkish" id="signupBtn">Sign up</button>`;
      $('#loginBtn').onclick = () => openDialog('login');
      $('#signupBtn').onclick = () => openDialog('signup');
    }
  }

  function openDialog(m) {
    if (!LIVE) return;
    mode = m === 'profile' ? 'profile' : m === 'signup' ? 'signup' : 'login';
    const dlg = $('#authDlg');
    if (!dlg) return;
    const nameRow = $('#nameRow'), emailRow = $('#emailRow'), passRow = $('#passRow');
    const showName = mode === 'signup' || mode === 'profile';
    nameRow.hidden = !showName;
    emailRow.hidden = mode === 'profile';
    passRow.hidden = mode === 'profile';
    nameRow.querySelector('input').disabled = !showName;
    emailRow.querySelector('input').disabled = mode === 'profile';
    passRow.querySelector('input').disabled = mode === 'profile';
    nameRow.querySelector('input').required = mode === 'signup';
    $('#authTitle').textContent = mode === 'profile' ? 'Your name' : mode === 'signup' ? 'Create an account' : 'Log in';
    $('#authSubmit').textContent = mode === 'profile' ? 'Save' : mode === 'signup' ? 'Sign up' : 'Log in';
    $('#authSwitch').hidden = mode === 'profile';
    $('#authSwitch').textContent = mode === 'signup' ? 'Already have an account? Log in' : 'New here? Create an account';
    $('#authForm [name=password]').setAttribute('autocomplete', mode === 'signup' ? 'new-password' : 'current-password');
    $('#authForm').reset();
    if (mode === 'profile' && user) nameRow.querySelector('input').value = displayName();
    sayAuth('', '');
    dlg.showModal();
  }

  async function submitAuth(ev) {
    ev.preventDefault();
    if (!client) return;
    const email = $('#authForm [name=email]').value.trim();
    const password = $('#authForm [name=password]').value;
    const name = ($('#authForm [name=name]').value || '').trim();
    const btn = $('#authSubmit');
    btn.disabled = true;
    try {
      if (mode === 'profile') {
        const { data, error } = await client.auth.updateUser({ data: { name } });
        if (error) throw error;
        user = data.user || user;
        $('#authDlg').close();
        renderHeader();
        return;
      }
      if (mode === 'signup') {
        const { data, error } = await client.auth.signUp({ email, password, options: { data: { name } } });
        if (error) throw error;
        if (!data.session) {
          sayAuth('Account created. Check your email for the confirmation link, then log in.', 'ok');
          return;
        }
        user = data.user;
        token = data.session ? data.session.access_token : null;
        sayAuth('Account created.', 'ok');
      } else {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
        user = data.user;
        token = data.session ? data.session.access_token : null;
      }
      $('#authDlg').close();
      renderHeader();
      if (window.__boardRefresh) window.__boardRefresh();
    } catch (err) {
      const msg = String(err.message || err);
      sayAuth(/confirm/i.test(msg) ? 'Confirm your email first, then log in.' : msg, 'err');
    } finally {
      btn.disabled = false;
    }
  }

  async function probeUserColumn() {
    try {
      const res = await fetch(`${base()}/events?select=user_id&limit=1`, { headers: head() });
      hasUserCol = res.ok;
    } catch { hasUserCol = false; }
  }

  async function showMine() {
    const sec = $('#mine');
    if (!sec) return;
    $('#board').hidden = true;
    $('#admin').hidden = true;
    sec.hidden = false;
    const list = $('#mineList');
    if (!hasUserCol) {
      $('#mineNote').textContent = 'My submissions needs the updated supabase-setup.sql (it adds the user_id column). Until that runs, submissions are saved without an owner.';
      list.innerHTML = '';
      return;
    }
    $('#mineNote').textContent = 'Everything you have sent in, waiting or live.';
    list.innerHTML = '<p class="note">Loading...</p>';
    try {
      const res = await fetch(`${base()}/events?select=*&user_id=eq.${encodeURIComponent(user.id)}&order=starts_at.asc`, { headers: BoardAuth.headers() });
      const rows = res.ok ? await res.json() : [];
      list.innerHTML = rows.length ? rows.map(e => `<article class="ev ${e.status === 'pending' ? 'pending' : ''}" data-cat="${esc(String(e.category).toLowerCase())}">
        <div class="stub"><span>${new Date(e.starts_at).toLocaleString([], {month: 'short'})}</span><b>${new Date(e.starts_at).getDate()}</b><span>${new Date(e.starts_at).toLocaleString([], {weekday: 'short'})}</span></div>
        <div class="body">
          <p class="badge">${e.status === 'pending' ? 'Waiting for approval' : 'Live on the board'}</p>
          <h2>${esc(e.title)}</h2>
          <p class="meta">${esc(when(e.starts_at))} at ${esc(e.venue || e.area)}, ${esc(e.area)} (${esc(e.category)})</p>
        </div></article>`).join('') : '<p class="empty">You have not submitted anything yet.</p>';
    } catch {
      list.innerHTML = '<p class="empty">Could not load your submissions just now.</p>';
    }
  }

  function hideMine() {
    const sec = $('#mine');
    if (sec) sec.hidden = true;
    const list = $('#mineList');
    if (list) list.innerHTML = '';
    const board = $('#board');
    if (board) board.hidden = false;
  }

  async function boot() {
    if (!LIVE || !window.supabase || !window.supabase.createClient) {
      renderHeader();
      return;
    }
    client = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
    try {
      const { data } = await client.auth.getSession();
      user = data && data.session ? data.session.user : null;
      token = data && data.session ? data.session.access_token : null;
    } catch { user = null; token = null; }
    renderHeader();
    client.auth.onAuthStateChange((_evt, session) => {
      user = session ? session.user : null;
      token = session ? session.access_token : null;
      renderHeader();
    });
    await probeUserColumn();
    $('#authForm').addEventListener('submit', submitAuth);
    $('#authClose').addEventListener('click', () => $('#authDlg').close());
    $('#authSwitch').addEventListener('click', () => openDialog(mode === 'signup' ? 'login' : 'signup'));
    $('#mineBack').addEventListener('click', hideMine);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
