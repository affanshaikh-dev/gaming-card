const $ = (s, el = document) => el.querySelector(s);
const app = $('#app'), dlg = $('#dlg');
let brand = 'GameZone';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const date = (t) => (t ? new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const dateTime = (t) => new Date(t).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

// Crisp Minecraft-style pixel block SVGs
const GRASS_BLOCK_SVG = (cls = 'block-logo') => `<svg class="${cls}" viewBox="0 0 16 16" aria-hidden="true">
  <rect x="0" y="0" width="16" height="16" fill="#0e100d"/>
  <rect x="1" y="1" width="14" height="5" fill="#4ad653"/>
  <rect x="1" y="1" width="5" height="3" fill="#77f07f"/>
  <rect x="10" y="2" width="4" height="2" fill="#2ea837"/>
  <rect x="1" y="5" width="3" height="2" fill="#3ec248"/>
  <rect x="7" y="5" width="4" height="2" fill="#3ec248"/>
  <rect x="1" y="6" width="14" height="9" fill="#734e32"/>
  <rect x="3" y="8" width="3" height="2" fill="#523520"/>
  <rect x="10" y="10" width="3" height="3" fill="#523520"/>
  <rect x="5" y="12" width="3" height="2" fill="#8b6243"/>
</svg>`;

const DIAMOND_SVG = `<svg class="tile-ico" viewBox="0 0 16 16" aria-hidden="true">
  <rect x="5" y="2" width="6" height="2" fill="#9cfafa"/>
  <rect x="3" y="4" width="10" height="3" fill="#39e5e5"/>
  <rect x="2" y="7" width="12" height="3" fill="#22bdbd"/>
  <rect x="4" y="10" width="8" height="2" fill="#179191"/>
  <rect x="6" y="12" width="4" height="2" fill="#0f5c5c"/>
  <rect x="5" y="4" width="2" height="4" fill="#d9ffff"/>
</svg>`;

const GOLD_SVG = `<svg class="tile-ico" viewBox="0 0 16 16" aria-hidden="true">
  <rect x="5" y="2" width="6" height="12" fill="#9c7a08"/>
  <rect x="3" y="4" width="10" height="8" fill="#ffd93d"/>
  <rect x="5" y="3" width="6" height="10" fill="#ffd93d"/>
  <rect x="4" y="4" width="4" height="4" fill="#fff49a"/>
  <rect x="7" y="6" width="2" height="4" fill="#c79e10"/>
</svg>`;

const HERO_VOXEL_SVG = `<svg class="voxel-hero-svg" viewBox="0 0 220 210" aria-hidden="true">
  <!-- Main Grass Block Isometric -->
  <polygon points="110,16 196,60 110,104 24,60" fill="#5de066" stroke="#0c0f0b" stroke-width="5"/>
  <polygon points="110,16 146,34 110,52 74,34" fill="#88f790"/>
  <polygon points="146,48 176,60 146,76 122,64" fill="#3ec248"/>
  <polygon points="24,60 110,104 110,188 24,144" fill="#734e32" stroke="#0c0f0b" stroke-width="5"/>
  <polygon points="196,60 110,104 110,188 196,144" fill="#543823" stroke="#0c0f0b" stroke-width="5"/>
  <!-- Grass Overhang Left -->
  <polygon points="24,60 110,104 110,126 92,116 92,128 68,116 68,104 44,92 44,104 24,94" fill="#3ec248" stroke="#0c0f0b" stroke-width="4"/>
  <!-- Grass Overhang Right -->
  <polygon points="196,60 110,104 110,126 130,116 130,102 152,92 152,112 174,100 174,88 196,80" fill="#2ea137" stroke="#0c0f0b" stroke-width="4"/>
  <!-- Dirt Pixel Spots -->
  <rect x="44" y="120" width="14" height="12" fill="#4f331e"/>
  <rect x="76" y="142" width="16" height="14" fill="#8a6040"/>
  <rect x="132" y="132" width="16" height="14" fill="#3b2616"/>
  <rect x="164" y="112" width="12" height="12" fill="#734e32"/>
  <!-- Floating Diamond & Gold Gems -->
  <g transform="translate(152,10)">
    <rect x="8" y="0" width="14" height="6" fill="#9cfafa" stroke="#0c0f0b" stroke-width="3"/>
    <rect x="2" y="6" width="26" height="12" fill="#39e5e5" stroke="#0c0f0b" stroke-width="3"/>
    <rect x="8" y="18" width="14" height="8" fill="#179191" stroke="#0c0f0b" stroke-width="3"/>
  </g>
  <g transform="translate(26,18)">
    <rect x="4" y="4" width="24" height="24" fill="#ffd93d" stroke="#0c0f0b" stroke-width="3"/>
    <rect x="8" y="8" width="8" height="8" fill="#fff49a"/>
  </g>
</svg>`;

const PIXEL_BG_SVG = `<svg class="pixel-bg-art" viewBox="0 0 800 320" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <rect x="40" y="34" width="12" height="12" fill="#fff"/>
  <rect x="190" y="20" width="8" height="8" fill="#fff"/>
  <rect x="330" y="44" width="10" height="10" fill="#ffd93d"/>
  <rect x="520" y="26" width="12" height="12" fill="#39e5e5"/>
  <rect x="700" y="40" width="10" height="10" fill="#fff"/>
  <rect x="640" y="84" width="8" height="8" fill="#fff"/>
  <rect x="110" y="96" width="8" height="8" fill="#5de066"/>
  <rect x="0" y="188" width="800" height="132" fill="#141812"/>
  <rect x="0" y="188" width="800" height="16" fill="#2f8f37"/>
</svg>`;

const xpBarClass = (pts) => {
  const mod = Number(pts ?? 0) % 100;
  if (mod === 0 && pts > 0) return 'p100';
  if (mod >= 75) return 'p75';
  if (mod >= 50) return 'p50';
  return 'p25';
};

async function api(path, method = 'GET', body) {
  let res;
  try {
    res = await fetch('/api' + path, { method, headers: body && { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  } catch { throw new Error('Cannot reach the server'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Request failed'), { status: res.status });
  return data;
}
function toast(message, bad) {
  const el = document.createElement('div');
  el.className = `toast${bad ? ' bad' : ''}`;
  el.textContent = message;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 4000);
}
const guard = (fn) => async (...a) => {
  try { await fn(...a); }
  catch (e) { toast(e.message, true); if (e.status === 401 && location.hash.startsWith('#/admin/')) location.hash = '#/admin'; }
};
function onSubmit(form, fn) {
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    guard(fn)(Object.fromEntries(new FormData(form))).finally(() => (btn.disabled = false));
  });
}
function modal(html) {
  dlg.innerHTML = `<button class="close ghost small" aria-label="Close">X</button>${html}`;
  $('.close', dlg).onclick = () => dlg.close();
  if (!dlg.open) dlg.showModal();
}
const confirmBox = (title, message) => new Promise((done) => {
  modal(`<h2>${esc(title)}</h2><p>${esc(message)}</p><div class="row end"><button class="ghost" id="no">Cancel</button><button id="yes">Confirm</button></div>`);
  let ok = false;
  $('#no', dlg).onclick = () => dlg.close();
  $('#yes', dlg).onclick = () => { ok = true; dlg.close(); };
  dlg.addEventListener('close', () => done(ok), { once: true });
});

const field = (label, name, attrs = '') => `<label>${label}<input name="${name}" ${attrs}></label>`;
const skeleton = (n = 3) => Array.from({ length: n }, () => '<div class="skeleton"></div>').join('');
const badge = (s) => `<span class="badge ${esc(s)}">${esc(s)}</span>`;

function topbar(active, s) {
  const ctaHref = s.admin ? '#/admin/overview' : s.user ? '#/card' : '#/activate';
  const ctaLabel = s.admin ? 'ADMIN' : s.user ? 'MY CARD' : 'PLAY';
  return `<header class="topbar">
    <a class="topbar-brand" href="#/">${GRASS_BLOCK_SVG()}<span>${esc(brand.toUpperCase())}</span></a>
    <nav class="topbar-nav" aria-label="Primary">
      <a href="#/" class="${active === 'home' ? 'on' : ''}">Home</a>
      <a href="#/activate" class="${active === 'activate' ? 'on' : ''}">Points</a>
      <a href="#/card" class="${active === 'card' ? 'on' : ''}">My Card</a>
      <a href="#/history" class="${active === 'history' ? 'on' : ''}">XP Log</a>
      <a href="#/admin" class="${active === 'admin' ? 'on' : ''}">Staff</a>
    </nav>
    <div class="topbar-right">
      <span class="server-pill"><span class="online-dot"></span>ONLINE</span>
      <a class="button small" href="${ctaHref}">${ctaLabel} ▶</a>
    </div>
  </header>`;
}

function bottomDock(active) {
  return `<nav class="bottom-dock" aria-label="Mobile menu">
    <a href="#/" class="${active === 'home' ? 'on' : ''}"><span class="dock-ico">■</span><span>Home</span></a>
    <a href="#/card" class="${active === 'card' || active === 'activate' ? 'on' : ''}"><span class="dock-ico">★</span><span>Card</span></a>
    <a href="#/history" class="${active === 'history' ? 'on' : ''}"><span class="dock-ico">≡</span><span>XP Log</span></a>
    <a href="#/admin" class="${active === 'admin' ? 'on' : ''}"><span class="dock-ico">◆</span><span>Staff</span></a>
  </nav>`;
}

const cardHtml = (c) => `
  <article class="card ${esc(c.card_status)}">
    <div class="grass-bar"></div>
    <div class="card-body">
      <header><span class="logo">▲ ${esc(brand.toUpperCase())} PASS</span>${badge(c.card_status)}</header>
      <div class="points"><strong>${c.points}</strong>TOTAL POINTS</div>
      <div class="xp-label"><span>LVL ${Math.floor((c.points ?? 0) / 100) + 1}</span><span>${(c.points ?? 0) % 100} / 100 XP</span></div>
      <div class="xp-bar"><div class="xp-fill ${xpBarClass(c.points)}"></div></div>
      <h2>${esc(c.full_name)}</h2>
      <div class="cardid">${esc(c.card_id)}</div>
      <dl>
        <div><dt>Mobile</dt><dd>${esc(c.mobile_number)}</dd></div>
        <div><dt>Email</dt><dd>${esc(c.email)}</dd></div>
        <div><dt>Registered</dt><dd>${date(c.registered_at)}</dd></div>
        <div><dt>Valid till</dt><dd>${date(c.expires_at)}</dd></div>
        <div><dt>Referrals</dt><dd>${c.referrals ?? 0}</dd></div>
        ${c.referred_by_card ? `<div><dt>Referred by</dt><dd>${esc(c.referred_by_card)}</dd></div>` : ''}
      </dl>
    </div>
    <div class="dirt-strip"></div>
  </article>`;

const historyHtml = (rows) => rows.length ? `<ul class="history">${rows.map((t) => `
  <li><div><b>${esc(t.description)}</b><small>${dateTime(t.created_at)}${t.expires_at ? ` · ${t.expires_at <= Date.now() ? 'expired' : 'expires'} ${date(t.expires_at)}` : ''}</small></div>
  <span class="${esc(t.type)}">${t.type === 'credit' ? '+' : '-'}${t.points}</span></li>`).join('')}</ul>` : '<p class="empty">NO XP ACTIVITY YET.</p>';

// ---------- landing page ----------
async function landingPage(s) {
  let me = null;
  if (s.user) {
    try { me = await api('/me'); } catch { me = null; }
  }
  const c = me?.card;
  const mainBox = c ? `
    <div class="hero-xp-box">
      <div class="row between"><small>PLAYER: ${esc(c.full_name.toUpperCase())}</small>${badge(c.card_status)}</div>
      <div class="xp-big">${c.points}<span>PTS</span></div>
      <div class="xp-bar"><div class="xp-fill ${xpBarClass(c.points)}"></div></div>
      <div class="row between mb-xs"><code>${esc(c.card_id)}</code><small>VALID TILL ${date(c.expires_at)}</small></div>
      <div class="row mt-sm">
        <a class="button btn-gold" href="#/card">OPEN CARD ▶</a>
        <a class="button ghost" href="#/history">XP LOG</a>
      </div>
    </div>` : `
    <form class="check-slot" id="hero-lookup">
      <label>Check your points balance</label>
      <div class="check-row">
        <input name="mobile_number" type="tel" required autocomplete="tel" placeholder="98765 43210" aria-label="Mobile number">
        <button class="btn-lg" type="submit">VIEW POINTS ▶</button>
      </div>
    </form>`;

  app.innerHTML = `<div class="app-frame">
    ${topbar('home', s)}
    <main class="game-main">
      <section class="hero-stage">
        ${PIXEL_BG_SVG}
        <div class="hero-inner">
          <div>
            <div class="hero-kicker">★ OFFICIAL REWARDS APP</div>
            <h1 class="hero-big">${esc(brand.toUpperCase())}</h1>
            <p class="hero-sub">Enter your mobile number to view your live points, Card ID, and referral bonus.</p>
            ${mainBox}
          </div>
          <div class="hero-showcase">${HERO_VOXEL_SVG}</div>
        </div>
        <div class="grass-bar"></div>
        <div class="dirt-strip"></div>
      </section>

      <section class="tiles-grid">
        <article class="tile">
          <div class="tile-head">${GRASS_BLOCK_SVG('tile-ico')}<div><small>STARTER LOOT</small><div class="tile-val green">+10 PTS</div></div></div>
          <p>Register at the gaming counter and unlock your digital pass with welcome points instantly.</p>
        </article>
        <article class="tile">
          <div class="tile-head">${DIAMOND_SVG}<div><small>FRIEND QUEST</small><div class="tile-val cyan">+10 REF</div></div></div>
          <p>Share your Card ID with friends. Every friend who joins adds instant bonus points to your card.</p>
        </article>
        <article class="tile">
          <div class="tile-head">${GOLD_SVG}<div><small>VALIDITY</small><div class="tile-val">50 DAYS</div></div></div>
          <p>Points stay valid for 50 days and spend soonest-expiring first. Track every drop in your XP log.</p>
        </article>
      </section>

      <section class="panel cta-strip">
        <div>
          <div class="big-label">${c ? `READY TO REFER, ${esc(c.full_name.split(' ')[0].toUpperCase())}?` : 'READY TO CHECK IN?'}</div>
          <p class="m-0">${c ? `Your referral code is ${esc(c.card_id)}. Share it to stack bonus points.` : 'Staff can register new players, manage points, and issue cards from the admin console.'}</p>
        </div>
        <div class="row end">
          ${c ? `<button class="btn-diamond" id="home-copyref">COPY CODE</button>` : `<a class="button btn-diamond" href="#/activate">PLAYER LOGIN</a>`}
          <a class="button ghost" href="#/admin">STAFF LOGIN</a>
        </div>
      </section>
    </main>
    ${bottomDock('home')}
  </div>`;

  const f = $('#hero-lookup');
  if (f) onSubmit(f, async (d) => { await api('/login', 'POST', d); location.hash = '#/card'; });
  if ($('#home-copyref') && c) {
    $('#home-copyref').onclick = () => {
      if (!navigator.clipboard) return toast(c.card_id);
      navigator.clipboard.writeText(c.card_id).then(() => toast('Referral code copied!'), () => toast(c.card_id));
    };
  }
}

// ---------- player login ----------
function activatePage(params, s) {
  const isCode = !!params.get('code');
  app.innerHTML = `<div class="app-frame">
    ${topbar('activate', s)}
    <main class="center"><form class="panel">
      <div class="grass-bar"></div>
      <div class="auth-body">
        <h1>${isCode ? 'ACTIVATE CARD' : 'PLAYER LOGIN'}</h1>
        ${isCode ? `
          <p>Enter your Card ID and one-time activation code.</p>
          ${field('Card ID', 'card_id', `required autocomplete="off" placeholder="GC-XXXX-XXXX" value="${esc(params.get('card'))}"`)}
          ${field('Activation code', 'code', `required autocomplete="off" value="${esc(params.get('code'))}"`)}
          <button class="btn-lg" type="submit">ACTIVATE ▶</button>
          <div class="auth-links"><a href="#/activate">Use Mobile No.</a><a href="#/admin">Staff Login</a></div>`
        : `
          <p>Enter your registered mobile number to open your card and points.</p>
          ${field('Mobile number', 'mobile_number', `type="tel" required autocomplete="tel" placeholder="98765 43210" value="${esc(params.get('mobile'))}"`)}
          <button class="btn-lg" type="submit">VIEW MY CARD ▶</button>
          <div class="auth-links"><a href="#/">← Home</a><a href="#/admin">Staff Login</a></div>`}
      </div>
      <div class="dirt-strip"></div>
    </form></main>
    ${bottomDock('activate')}
  </div>`;
  onSubmit($('form'), async (d) => { await api(isCode ? '/activate' : '/login', 'POST', d); location.hash = '#/card'; });
}

async function playerPage(tab, s) {
  app.innerHTML = `<div class="app-frame">${topbar(tab, s)}<main class="player">${skeleton()}</main>${bottomDock(tab)}</div>`;
  const { card, history } = await api('/me');
  const refMsg = `Join ${brand}! Use my referral code ${card.card_id} when registering at the counter.`;
  app.innerHTML = `<div class="app-frame">
    ${topbar(tab, s)}
    <main class="player">
      <div class="row between mb-md">
        <h1 class="m-0">HI, ${esc(card.full_name.split(' ')[0].toUpperCase())}</h1>
        <button class="ghost small" id="out">LOG OUT</button>
      </div>
      <nav class="tabs">
        <a href="#/card" class="${tab === 'card' ? 'on' : ''}">★ My Card</a>
        <a href="#/history" class="${tab === 'history' ? 'on' : ''}">≡ XP Log</a>
      </nav>
      ${tab === 'card' ? `${cardHtml(card)}
      <section class="panel">
        <h2>◆ REFER A FRIEND</h2>
        <p>Share your Card ID at the counter to earn bonus points: <code>${esc(card.card_id)}</code></p>
        <p><small>FRIENDS REFERRED: ${card.referrals ?? 0}</small></p>
        <div class="row">
          <button class="btn-diamond" id="copyref">COPY CODE</button>
          <a class="button btn-gold" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(refMsg)}">WHATSAPP SHARE</a>
        </div>
      </section>` : `<section class="panel"><h2>≡ POINTS HISTORY</h2><p><b>${card.points}</b> points available</p>${historyHtml(history)}</section>`}
    </main>
    ${bottomDock(tab)}
  </div>`;
  if ($('#copyref')) {
    $('#copyref').onclick = () => {
      if (!navigator.clipboard) return toast(card.card_id);
      navigator.clipboard.writeText(card.card_id).then(() => toast('Referral code copied!'), () => toast(card.card_id));
    };
  }
  $('#out').onclick = guard(async () => {
    if (!(await confirmBox('Log out?', 'You can sign back in anytime with your registered mobile number.'))) return;
    await api('/logout/user', 'POST', {});
    location.hash = '#/';
  });
}

// ---------- admin ----------
function loginPage(s) {
  app.innerHTML = `<div class="app-frame">
    ${topbar('admin', s)}
    <main class="center"><form class="panel">
      <div class="grass-bar"></div>
      <div class="auth-body">
        <h1>STAFF LOGIN</h1>
        <p>Sign in to manage players, cards, and points.</p>
        ${field('Email', 'email', 'type="email" required autocomplete="username"')}
        ${field('Password', 'password', 'type="password" required autocomplete="current-password"')}
        <button class="btn-lg" type="submit">SIGN IN ▶</button>
        <div class="auth-links"><a href="#/">← Home</a><a href="#/activate">Player Login</a></div>
      </div>
      <div class="dirt-strip"></div>
    </form></main>
    ${bottomDock('admin')}
  </div>`;
  onSubmit($('form'), async (d) => { await api('/admin/login', 'POST', d); location.hash = '#/admin/overview'; });
}

const NAV = [['overview', 'Overview'], ['register', 'Register user'], ['users', 'All users'], ['cards', 'Cards'], ['points', 'Points'], ['expired', 'Expired'], ['settings', 'Settings']];

function shell(page, s) {
  app.innerHTML = `<div class="app-frame">
    ${topbar('admin', s)}
    <div class="shell">
      <aside>
        <div class="logo">◆ ADMIN<br>CONSOLE</div>
        <nav>${NAV.map(([k, v]) => `<a href="#/admin/${k}" class="${k === page ? 'on' : ''}">${v}</a>`).join('')}</nav>
        <button class="ghost small" id="out">LOG OUT</button>
      </aside>
      <main><h1>${NAV.find(([k]) => k === page)?.[1] ?? ''}</h1><div id="view">${skeleton(4)}</div></main>
    </div>
    ${bottomDock('admin')}
  </div>`;
  $('#out').onclick = guard(async () => { await api('/logout/admin', 'POST', {}); location.hash = '#/admin'; });
  return $('#view');
}

function shareCode({ user, code, code_expires_at }) {
  const link = `${location.origin}/#/activate?card=${encodeURIComponent(user.card_id)}&code=${encodeURIComponent(code)}`;
  const message = `Your ${brand} player card\nCard ID: ${user.card_id}\nMobile: ${user.mobile_number}\nActivation code: ${code}\nCheck points: ${location.origin}/#/activate\nDirect link: ${link}\nValid till ${dateTime(code_expires_at)}`;
  modal(`<h2>Share with ${esc(user.full_name)}</h2>
    <p>Players can sign in anytime using their mobile number or this one-time link.</p>
    <pre id="msg">${esc(message)}</pre>
    <div class="row end"><a class="button btn-gold" target="_blank" rel="noopener" href="https://wa.me/${user.mobile_number.slice(1)}?text=${encodeURIComponent(message)}">WHATSAPP</a>
    <button id="copy">COPY</button></div>`);
  $('#copy', dlg).onclick = () => {
    if (!navigator.clipboard) return toast('Select the text and copy it', true);
    navigator.clipboard.writeText(message).then(() => toast('Copied!'), () => toast('Select the text and copy it', true));
  };
}

async function overview(view) {
  const s = await api('/admin/stats');
  const stats = [['Registered users', s.total], ['Active cards', s.active], ['Inactive cards', s.inactive], ['Expired cards', s.expired], ['Claimed cards', s.claimed], ['Referrals', s.referrals ?? 0], ['Points issued', s.issued], ['Points available', s.available]];
  view.innerHTML = `<div class="stats">${stats.map(([k, v]) => `<div class="panel"><small>${k}</small><strong>${v}</strong></div>`).join('')}</div>
    <section class="panel"><h2>RECENT STAFF ACTIVITY</h2><ul class="history">${s.recent.map((r) => `<li><div><b>${esc(r.action)}</b><small>${dateTime(r.created_at)}</small></div><span>${esc(r.detail)}</span></li>`).join('')}</ul></section>`;
}

function register(view) {
  view.innerHTML = `<form class="panel narrow">
    ${field('Full name', 'full_name', 'required maxlength="80"')}
    ${field('Mobile number', 'mobile_number', 'type="tel" required placeholder="98765 43210"')}
    ${field('Email address', 'email', 'type="email" required')}
    ${field('Referral Card ID (optional)', 'referral_code', 'autocomplete="off" placeholder="GC-XXXX-XXXX"')}
    <button class="btn-lg" type="submit">REGISTER &amp; CREATE CARD ▶</button></form>`;
  const form = $('form', view);
  onSubmit(form, async (d) => {
    const r = await api('/admin/users', 'POST', d);
    form.reset();
    toast(r.referrer ? `Registered! +${r.referrer.bonus} pts to ${r.referrer.full_name}` : 'Player registered!');
    shareCode(r);
  });
}

const ACTIONS = {
  users: ['view', 'edit', 'points', 'toggle', 'code'],
  cards: ['view', 'toggle', 'renew', 'code'],
  points: ['points', 'view'],
  expired: ['view', 'renew'],
};

function userTable(view, page) {
  const state = { q: '', status: page === 'expired' ? 'expired' : '', sort: 'registered', dir: 'desc', page: 1 };
  view.innerHTML = `<div class="row filters">
      <input id="q" type="search" placeholder="Search name, mobile, email or Card ID" aria-label="Search users">
      ${page === 'expired' ? '' : `<select id="status" aria-label="Filter by status"><option value="">All statuses</option><option>active</option><option>inactive</option><option>expired</option></select>`}
      <select id="sort" aria-label="Sort by"><option value="registered:desc">Newest first</option><option value="registered:asc">Oldest first</option><option value="name:asc">Name A–Z</option><option value="points:desc">Most points</option><option value="expiry:asc">Expiring soonest</option></select>
    </div><div id="results">${skeleton()}</div>`;
  let latest = 0;
  const load = guard(async () => {
    const mine = ++latest;
    const data = await api('/admin/users?' + new URLSearchParams(state));
    if (mine !== latest || !view.isConnected) return;
    const box = $('#results', view);
    if (!data.rows.length) { box.innerHTML = '<div class="panel empty">NO PLAYERS FOUND.</div>'; return; }
    const label = (a, u) => ({ view: 'View', edit: 'Edit', points: 'Points', toggle: u.card_status === 'inactive' ? 'Activate' : 'Deactivate', renew: 'Renew', code: 'New code' })[a];
    box.innerHTML = `<div class="tablewrap"><table><thead><tr><th>Name</th><th>Mobile</th><th>Email</th><th>Card ID</th><th>Registered</th>${page === 'users' ? '' : '<th>Valid till</th>'}${page === 'cards' ? '<th>Activated</th>' : ''}<th>Points</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>${data.rows.map((u) => `<tr data-id="${esc(u.id)}">${[['Name', esc(u.full_name)], ['Mobile', esc(u.mobile_number)], ['Email', esc(u.email)], ['Card ID', `<code>${esc(u.card_id)}</code>`], ['Registered', date(u.registered_at)], ...(page === 'users' ? [] : [['Valid till', date(u.expires_at)]]), ...(page === 'cards' ? [['Activated', date(u.activated_at)]] : []), ['Points', u.points], ['Status', badge(u.card_status)]]
        .map(([k, v]) => `<td data-l="${k}">${v}</td>`).join('')}<td class="actions">${ACTIONS[page].map((a) => `<button class="small ghost" data-a="${a}">${label(a, u)}</button>`).join('')}</td></tr>`).join('')}</tbody></table></div>
      <div class="row between"><small>${data.total} player(s) · page ${data.page} of ${data.pages}</small><span><button class="ghost small" id="prev" ${data.page <= 1 ? 'disabled' : ''}>Prev</button> <button class="ghost small" id="next" ${data.page >= data.pages ? 'disabled' : ''}>Next</button></span></div>`;
    $('#prev', box).onclick = () => { state.page--; load(); };
    $('#next', box).onclick = () => { state.page++; load(); };
    box.querySelectorAll('[data-a]').forEach((b) => (b.onclick = guard(() => act(b.dataset.a, data.rows.find((u) => u.id === b.closest('tr').dataset.id), load))));
  });
  let timer;
  $('#q', view).oninput = (e) => { clearTimeout(timer); timer = setTimeout(() => { state.q = e.target.value; state.page = 1; load(); }, 300); };
  if ($('#status', view)) $('#status', view).onchange = (e) => { state.status = e.target.value; state.page = 1; load(); };
  $('#sort', view).onchange = (e) => { [state.sort, state.dir] = e.target.value.split(':'); state.page = 1; load(); };
  load();
}

async function act(action, u, reload) {
  const base = `/admin/users/${u.id}`;
  if (action === 'view') {
    const d = await api(base);
    modal(`${cardHtml(d.card)}<p><small>First activated: ${date(d.card.activated_at)}</small></p><h2>POINTS HISTORY</h2>${historyHtml(d.history)}`);
  } else if (action === 'edit') {
    modal(`<h2>Edit player</h2><form>${field('Full name', 'full_name', `required value="${esc(u.full_name)}"`)}${field('Mobile number', 'mobile_number', `required value="${esc(u.mobile_number)}"`)}${field('Email', 'email', `type="email" required value="${esc(u.email)}"`)}<button type="submit">SAVE</button></form>`);
    onSubmit($('form', dlg), async (d) => { await api(base, 'PUT', d); dlg.close(); toast('Saved!'); reload(); });
  } else if (action === 'points') {
    modal(`<h2>${esc(u.full_name)}</h2><p>${u.points} points available</p><form>
      <label>Action<select name="type"><option value="credit">Add points</option><option value="debit">Deduct points</option></select></label>
      ${field('Points', 'points', 'type="number" min="1" step="1" required')}${field('Reason', 'description', 'required maxlength="120" placeholder="e.g. 2 hours PS5"')}
      <button type="submit">SAVE</button></form>`);
    onSubmit($('form', dlg), async (d) => { await api(base + '/points', 'POST', { ...d, points: Number(d.points) }); dlg.close(); toast('Points updated!'); reload(); });
  } else if (action === 'toggle') {
    const status = u.card_status === 'inactive' ? 'active' : 'inactive';
    if (!(await confirmBox(status === 'active' ? 'Activate card?' : 'Deactivate card?', `${u.full_name} · ${u.card_id}`))) return;
    await api(base + '/status', 'POST', { status }); toast('Card updated!'); reload();
  } else if (action === 'renew') {
    if (!(await confirmBox('Renew card?', `Validity restarts from today for ${u.full_name}.`))) return;
    await api(base + '/renew', 'POST', {}); toast('Card renewed!'); reload();
  } else if (action === 'code') {
    if (!(await confirmBox('Issue a new code?', `${u.full_name} will be signed out on their current device.`))) return;
    shareCode(await api(base + '/code', 'POST', {}));
  }
}

async function settingsPage(view) {
  const s = await api('/admin/settings');
  const num = (label, name, min) => field(label, name, `type="number" min="${min}" required value="${s[name]}"`);
  view.innerHTML = `<form class="panel narrow" id="cfg"><h2>RULES</h2>${field('Brand name', 'brand_name', `required maxlength="30" value="${esc(s.brand_name)}"`)}
    ${num('Welcome points', 'default_points', 0)}${num('Referral bonus points (to referrer)', 'referral_points', 0)}${num('Points validity (days)', 'points_days', 1)}${num('Card validity (days)', 'card_days', 1)}${num('Activation code validity (hours)', 'code_hours', 1)}
    <p><small>Changes apply to new points, cards and codes only.</small></p><button type="submit">SAVE SETTINGS</button></form>
    <form class="panel narrow" id="pw"><h2>CHANGE PASSWORD</h2>${field('Current password', 'current', 'type="password" required')}${field('New password (10+ characters)', 'next', 'type="password" required minlength="10"')}<button type="submit">CHANGE PASSWORD</button></form>`;
  onSubmit($('#cfg', view), async (d) => {
    for (const k of Object.keys(d)) if (k !== 'brand_name') d[k] = Number(d[k]);
    brand = (await api('/admin/settings', 'PUT', d)).brand_name;
    toast('Settings saved!'); render();
  });
  onSubmit($('#pw', view), async (d) => { await api('/admin/password', 'PUT', d); $('#pw', view).reset(); toast('Password changed!'); });
}

// ---------- router ----------
const render = guard(async () => {
  if (dlg.open) dlg.close();
  const [path, query] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(query);
  const s = await api('/session');
  brand = s.brand; document.title = `${brand} Card`;
  const go = (h) => { location.hash = h; };
  if (!path || path === '/') return landingPage(s);
  if (path.startsWith('/admin')) {
    const page = path.split('/')[2];
    if (!s.admin) return page ? go('#/admin') : loginPage(s);
    if (!NAV.some(([k]) => k === page)) return go('#/admin/overview');
    const view = shell(page, s);
    if (page === 'overview') return overview(view);
    if (page === 'register') return register(view);
    if (page === 'settings') return settingsPage(view);
    return userTable(view, page);
  }
  if (path === '/activate' && params.get('code')) return activatePage(params, s);
  if (s.user) return path === '/history' ? playerPage('history', s) : path === '/card' ? playerPage('card', s) : activatePage(params, s);
  if (path === '/card' || path === '/history') return go('#/activate');
  if (path !== '/activate') return landingPage(s);
  activatePage(params, s);
});
addEventListener('hashchange', render);
render();
