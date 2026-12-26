import {
  auth, onAuthStateChanged, fbErr, isDenied, dbGet, dbSet, dbUpdate, dbRemove,
  dbListen, newKey, signIn, signUp, signOutUser, sendVerify, checkVerified, setNick, emailVerified, canRead
} from './firebase.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ic = (n, c = '') => `<svg class="i${c ? ' ' + c : ''}"><use href="#i-${n}"/></svg>`;

let vTimer = null;
let askDone = null;

const S = {
  user: null, nick: '', role: { role: 'user', canViewLinks: false, canModerate: false },
  isAdmin: false, isStaff: false, canLinks: false,
  apps: {}, library: {}, users: {}, unsub: [], appsLoaded: false, viewId: null, revs: {}, revsLoaded: false, revUnsub: null, rate: 0, afterLaunch: null,
  cur: 'store', prev: 'store', tab: 'pending', editId: null, mode: 'login',
  pendingLaunch: new URLSearchParams(location.search).get('launch'), uvUid: null
};
const ACC_KEY = 'mas_accounts';
const STATUS = { pending: 'На проверке', approved: 'Опубликовано', rejected: 'Отклонено', banned: 'Забанено' };
const TITLES = { store: 'Витрина', library: 'Библиотека', dev: 'Кабинет разработчика', profile: 'Профиль', admin: 'Админ-панель', userview: 'Пользователь', appview: '', launch: '' };

/* ================= Защита от консоли разработчика ================= */
(function guard() {
  const noop = () => {};
  ['log', 'info', 'warn', 'error', 'debug', 'table', 'dir', 'trace', 'group', 'groupEnd'].forEach(k => { try { console[k] = noop; } catch (_) {} });
  const stop = e => { e.preventDefault(); e.stopPropagation(); return false; };
  const inField = e => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  addEventListener('contextmenu', e => { if (!inField(e)) stop(e); });
  addEventListener('dragstart', stop);
  addEventListener('copy', e => { if (!inField(e)) stop(e); });
  addEventListener('keydown', e => {
    const k = (e.key || '').toLowerCase(), c = e.ctrlKey || e.metaKey;
    if (e.key === 'F12' || (c && e.shiftKey && ['i', 'j', 'c', 'k'].includes(k)) ||
        (c && ['u', 's'].includes(k)) || (e.metaKey && e.altKey && ['i', 'j', 'c', 'u'].includes(k))) stop(e);
  }, true);

  const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  const lock = $('#guard');
  let on = false;
  setInterval(() => {
    const t = performance.now();
    (function () { debugger; })();
    const paused = performance.now() - t > 100;
    const docked = !touch && (outerWidth - innerWidth > 160 || outerHeight - innerHeight > 200);
    const open = paused || docked;
    if (open !== on) {
      on = open;
      lock.hidden = !open;
      document.body.classList.toggle('locked', open);
      if (open) closeLaunch();
    }
    try { console.clear(); } catch (_) {}
  }, 1000);
})();

/* ================= Утилиты ================= */
let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2800);
}

function ask(title, placeholder = '', value = '', ok = 'Подтвердить', showInput = true) {
  if (askDone) askDone(null);
  return new Promise(res => {
    const d = $('#dlg'), inp = $('#dlgInput');
    $('#dlgTitle').textContent = title; $('#dlgOk').textContent = ok; inp.value = value; inp.placeholder = placeholder; inp.hidden = !showInput; d.hidden = false;
    if (showInput) { inp.focus(); if (value) inp.select(); }
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); done(null); }
      else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(inp.value.trim()); }
    };
    const done = v => {
      document.removeEventListener('keydown', onKey, true);
      d.hidden = true; $('#dlgOk').onclick = $('#dlgNo').onclick = null; askDone = null; res(v);
    };
    askDone = done;
    document.addEventListener('keydown', onKey, true);
    $('#dlgOk').onclick = () => done(inp.value.trim());
    $('#dlgNo').onclick = () => done(null);
  });
}

function letterSvg(title, cls = '') {
  let h = 0; for (const ch of title) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg"${cls ? ` class="${cls}"` : ''} viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="hsl(${h} 45% 34%)"/><text x="24" y="32" text-anchor="middle" font-size="22" font-weight="700" fill="#fff" font-family="system-ui,sans-serif">${esc((title[0] || '?').toUpperCase())}</text></svg>`;
}
const iconOk = u => /^https:\/\/\S{4,}$/i.test(u || '');
function appIcon(title, cls = 'ico', url = '') {
  if (iconOk(url)) return `<img class="${cls}" src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-t="${esc(title)}">`;
  return letterSvg(title, cls);
}
document.addEventListener('error', e => {
  const t = e.target;
  if (!(t && t.tagName === 'IMG' && t.dataset && t.dataset.t !== undefined)) return;
  if (!t.dataset.retry) {
    t.dataset.retry = '1'; t.removeAttribute('referrerpolicy');
    const src = t.getAttribute('src'); t.removeAttribute('src'); t.setAttribute('src', src);
    return;
  }
  t.outerHTML = appIcon(t.dataset.t, t.className);
}, true);

const getAccs = () => { try { return JSON.parse(localStorage.getItem(ACC_KEY)) || []; } catch (_) { return []; } };
const setAccs = a => { try { localStorage.setItem(ACC_KEY, JSON.stringify(a)); } catch (_) {} };
function rememberAccount() {
  const u = S.user; if (!u) return;
  const list = getAccs().filter(a => a.uid !== u.uid);
  list.unshift({ uid: u.uid, email: u.email, nick: S.nick || u.email });
  setAccs(list.slice(0, 8));
}

/* ================= Навигация ================= */
function show(name) {
  if (S.cur === 'dev' && name !== 'dev') resetDevForm();
  if (name !== 'appview' && name !== 'launch') stopRevs();
  if (!['launch', 'userview', 'appview'].includes(name)) S.prev = name;
  S.cur = name;
  $$('.screen').forEach(s => { s.hidden = s.id !== 's-' + name; });
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.go === S.prev));
  $('#topTitle').textContent = TITLES[name] || '';
  $('#topBack').hidden = !['userview', 'appview'].includes(name);
  document.body.classList.toggle('fullscreen', name === 'launch');
  render();
}

function render() {
  ({ store: renderStore, library: renderLibrary, dev: renderDev, profile: renderProfile, admin: renderAdmin, userview: renderUserView, appview: renderAppView }[S.cur] || (() => {}))();
}

function bootDone() { const b = $('#boot'); if (b) { b.dataset.done = '1'; b.hidden = true; } }

function showVerify() {
  bootDone();
  $('#app').hidden = true; $('#auth').hidden = true; $('#verify').hidden = false;
  $('#vEmail').textContent = S.user.email; $('#vErr').textContent = '';
}
function showAuth() {
  bootDone();
  $('#verify').hidden = true;
  $('#app').hidden = true; $('#auth').hidden = false;
  renderSaved();
}
function showApp() {
  bootDone();
  $('#auth').hidden = true; $('#verify').hidden = true; $('#app').hidden = false;
  $('#navAdmin').hidden = !S.isStaff;
  show('store');
}

/* ================= Авторизация ================= */
function setMode(m) {
  S.mode = m;
  $$('#authTabs button').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  $('#nickWrap').hidden = m !== 'register';
  $('#aSubmit').textContent = m === 'login' ? 'Войти' : 'Создать аккаунт';
  $('#aPass').autocomplete = m === 'login' ? 'current-password' : 'new-password';
  $('#aErr').textContent = '';
}

function renderSaved() {
  const accs = getAccs();
  $('#savedAccs').innerHTML = accs.map(a => `<button class="btn wide" data-fill="${esc(a.email)}">${ic('user')}${esc(a.nick)} · ${esc(a.email)}</button>`).join('');
}

$('#authTabs').onclick = e => { const b = e.target.closest('button'); if (b) setMode(b.dataset.mode); };
$('#savedAccs').onclick = e => {
  const b = e.target.closest('[data-fill]'); if (!b) return;
  setMode('login'); $('#aEmail').value = b.dataset.fill; $('#aPass').focus();
};

$('#aSubmit').onclick = async () => {
  const email = $('#aEmail').value.trim(), pass = $('#aPass').value, nick = $('#aNick').value.trim();
  const err = $('#aErr'); err.textContent = '';
  if (!email || !pass) { err.textContent = 'Введите email и пароль'; return; }
  if (S.mode === 'register' && (nick.length < 2 || nick.length > 24)) { err.textContent = 'Ник: от 2 до 24 символов'; return; }
  const btn = $('#aSubmit'); btn.disabled = true;
  try {
    if (S.mode === 'register') {
      const cred = await signUp(email, pass);
      await setNick(cred.user, nick);
      S.nick = nick;
      try { await sendVerify(cred.user); } catch (e) { toast(fbErr(e)); }
    } else {
      await signIn(email, pass);
    }
    $('#aPass').value = '';
  } catch (e) { err.textContent = fbErr(e); }
  btn.disabled = false;
};

async function loadIdentity() {
  const u = S.user;
  S.role = { role: 'user', canViewLinks: false, canModerate: false };
  S.isAdmin = S.isStaff = false;
  try { const r = await dbGet('roles/' + u.uid); if (r) S.role = { ...S.role, ...r }; } catch (e) { if (!isDenied(e)) toast(fbErr(e)); }
  try {
    S.isStaff = await canRead('adminMeta');
    S.isAdmin = S.isStaff && await canRead('roles');
  } catch (e) { toast(fbErr(e)); }
  S.canLinks = S.isAdmin || S.role.canViewLinks === true || S.role.role === 'moderator';
  try {
    let p = await dbGet('users/' + u.uid);
    if (!p) {
      let nick = (u.displayName || (u.email || 'user').split('@')[0]).slice(0, 24);
      if (nick.length < 2) nick = nick.padEnd(2, '_');
      p = { nick, email: u.email || '', createdAt: Date.now() };
      await dbSet('users/' + u.uid, p);
    }
    S.nick = p.nick;
  } catch (e) { S.nick = u.displayName || u.email; if (!isDenied(e)) toast(fbErr(e)); }
}

function cleanup() {
  S.unsub.forEach(f => { try { f(); } catch (_) {} });
  S.unsub = []; S.apps = {}; S.library = {}; S.users = {}; S.appsLoaded = false; stopRevs();
  clearInterval(vTimer); vTimer = null;
  const rb = $('#vResend'); if (rb) { rb.disabled = false; rb.textContent = 'Отправить письмо ещё раз'; }
  closeLaunch();
}

function flushLaunch() {
  if (!S.pendingLaunch || !S.appsLoaded || !S.user) return;
  const id = S.pendingLaunch; S.pendingLaunch = null;
  openApp(id);
}

function startListeners() {
  const u = S.user.uid, onErr = e => { if (!isDenied(e)) toast(fbErr(e)); };
  S.unsub.push(dbListen('apps', v => {
    S.apps = v || {}; S.appsLoaded = true;
    if (!['launch', 'userview'].includes(S.cur)) render();
    flushLaunch();
  }, e => { S.appsLoaded = true; onErr(e); flushLaunch(); }));
  S.unsub.push(dbListen('libraries/' + u, v => { S.library = v || {}; if (!['launch', 'userview'].includes(S.cur)) render(); }, onErr));
}

async function enter(u) {
  cleanup();
  if (!u) { S.user = null; showAuth(); return; }
  S.user = u;
  if (!emailVerified(u)) { showVerify(); return; }
  await loadIdentity();
  rememberAccount();
  startListeners();
  showApp();
  maybeOfferInstall();
  flushLaunch();
}
onAuthStateChanged(auth, enter);

$('#vCheck').onclick = async () => {
  const u = auth.currentUser || S.user; if (!u) return;
  const btn = $('#vCheck'); btn.disabled = true; $('#vErr').textContent = '';
  try {
    if (await checkVerified(u)) await enter(auth.currentUser || u);
    else $('#vErr').textContent = 'Почта ещё не подтверждена';
  } catch (e) { $('#vErr').textContent = fbErr(e); }
  btn.disabled = false;
};
$('#vResend').onclick = async () => {
  const u = auth.currentUser || S.user; if (!u) return;
  const btn = $('#vResend'); $('#vErr').textContent = '';
  try { await sendVerify(u); } catch (e) { $('#vErr').textContent = fbErr(e); return; }
  let n = 60; btn.disabled = true; clearInterval(vTimer);
  const tick = () => {
    btn.textContent = n > 0 ? `Отправлено, повтор через ${n} с` : 'Отправить письмо ещё раз';
    if (n-- <= 0) { clearInterval(vTimer); vTimer = null; btn.disabled = false; }
  };
  tick(); vTimer = setInterval(tick, 1000);
};
$('#vOut').onclick = () => signOutUser();

/* ================= Витрина ================= */
function appCard(id, a, opts = {}) {
  const inLib = !!S.library[id];
  return `<article class="item" data-id="${esc(id)}">
    <div class="item-head">${appIcon(a.title, 'ico', a.iconUrl)}<div class="meta"><b>${esc(a.title)}</b><small>${esc(a.category)} · v${esc(a.version)}</small></div>${opts.badge ? `<span class="badge ${esc(a.status)}">${STATUS[a.status] || ''}</span>` : ''}</div>
    <p>${esc(a.description)}</p>${a.reason && opts.badge ? `<div class="reason">Причина: ${esc(a.reason)}</div>` : ''}
    <div class="actions">${opts.actions || `
      <button class="btn sm primary" data-act="open">${ic('play')}Открыть</button>
      <button class="btn sm" data-act="${inLib ? 'unlib' : 'lib'}">${ic(inLib ? 'x' : 'plus')}${inLib ? 'Убрать' : 'В библиотеку'}</button>`}</div>
  </article>`;
}

function renderStore() {
  const q = $('#q').value.trim().toLowerCase();
  const items = Object.entries(S.apps).filter(([, a]) => a.status === 'approved' && (!q || (a.title + ' ' + a.category + ' ' + a.description).toLowerCase().includes(q)));
  $('#storeList').innerHTML = items.length ? items.map(([id, a]) => appCard(id, a)).join('') : '<div class="empty">Ничего не найдено</div>';
}
$('#q').oninput = renderStore;

async function libToggle(id, add) {
  try { add ? await dbSet(`libraries/${S.user.uid}/${id}`, true) : await dbRemove(`libraries/${S.user.uid}/${id}`); }
  catch (e) { toast(fbErr(e)); }
}

/* ================= Библиотека ================= */
function renderLibrary() {
  const items = Object.keys(S.library).filter(id => S.apps[id] && S.apps[id].status === 'approved');
  $('#libEmpty').hidden = items.length > 0;
  $('#libGrid').innerHTML = items.map(id => `<div class="tile-cell" data-id="${esc(id)}" data-act="open">
    <button class="tile" type="button">${appIcon(S.apps[id].title, 'ico', S.apps[id].iconUrl)}<span>${esc(S.apps[id].title)}</span></button>
    <button class="link-btn" type="button" data-act="shortcut">На рабочий стол</button>
    <button class="link-btn" type="button" data-act="copy">Ссылка запуска</button></div>`).join('');
}

/* ================= Запуск ================= */
async function openApp(id) {
  const a = S.apps[id];
  if (!a) return toast('Приложение не найдено');
  if (a.status !== 'approved' && !S.isStaff && a.ownerUid !== S.user.uid) return toast('Приложение недоступно');
  let url;
  try { url = await dbGet('appSecrets/' + id + '/url'); }
  catch (e) { return toast(isDenied(e) ? 'Ссылка скрыта: запуск доступен администраторам и выданным ролям' : fbErr(e)); }
  if (!url || !/^https?:\/\//i.test(url)) return toast('Ссылка недоступна');
  $('#launchTitle').textContent = a.title;
  const f = $('#frame');
  f.onload = () => { f.onload = null; f.removeAttribute('src'); };
  f.src = url;
  S.afterLaunch = S.cur === 'appview' ? 'appview' : null;
  show('launch');
}
function closeLaunch() {
  const f = $('#frame'); if (f) { f.onload = null; f.src = 'about:blank'; }
  if (S.cur === 'launch') show(S.afterLaunch || S.prev);
}
$('#lClose').onclick = closeLaunch;

/* ================= Страница приложения и отзывы ================= */
const plural = (n, f) => f[n % 100 > 10 && n % 100 < 15 ? 2 : [2, 0, 1, 1, 1, 2][Math.min(n % 10, 5)]];
const stars = n => [1, 2, 3, 4, 5].map(i => `<svg class="i star${i <= n ? ' on' : ''}"><use href="#i-star"/></svg>`).join('');

function stopRevs() { if (S.revUnsub) { try { S.revUnsub(); } catch (_) {} S.revUnsub = null; } }

function openDetail(id) {
  stopRevs();
  S.viewId = id; S.revs = {}; S.revsLoaded = false;
  S.revUnsub = dbListen('reviews/' + id, v => {
    const first = !S.revsLoaded;
    S.revs = v || {}; S.revsLoaded = true;
    if (S.cur === 'appview' && S.viewId === id) { renderAppView(); if (first) renderReviewForm(); }
  }, e => { S.revsLoaded = true; if (!isDenied(e)) toast(fbErr(e)); if (S.cur === 'appview') renderReviewForm(); });
  show('appview');
  renderReviewForm();
}

function renderAppView() {
  const id = S.viewId, a = S.apps[id];
  ['#avHead', '#avForm', '#avList'].forEach(s => $(s).setAttribute('data-id', id || ''));
  if (!a) { $('#avHead').innerHTML = '<div class="empty">Приложение не найдено</div>'; $('#avList').innerHTML = ''; return; }
  $('#topTitle').textContent = a.title;
  const list = Object.entries(S.revs).map(([uid, r]) => ({ uid, ...r })).sort((x, y) => (y.updatedAt || 0) - (x.updatedAt || 0));
  const cnt = [0, 0, 0, 0, 0, 0];
  list.forEach(r => { if (r.rating >= 1 && r.rating <= 5) cnt[r.rating]++; });
  const avg = list.length ? list.reduce((s, r) => s + (r.rating || 0), 0) / list.length : 0;
  const inLib = !!S.library[id], ok = a.status === 'approved';
  $('#avHead').innerHTML = `<div class="av-top">${appIcon(a.title, 'ico av-ico', a.iconUrl)}
      <div class="meta"><h3>${esc(a.title)}</h3><small>${esc(a.category)} · v${esc(a.version)}</small>
      <div class="rate">${stars(Math.round(avg))}<span>${list.length ? avg.toFixed(1) + ' · ' + list.length + ' ' + plural(list.length, ['отзыв', 'отзыва', 'отзывов']) : 'Нет отзывов'}</span></div></div></div>
    ${ok ? '' : `<span class="badge ${esc(a.status)}">${STATUS[a.status] || ''}</span>`}
    <p class="av-desc">${esc(a.description)}</p>
    <div class="actions">
      <button class="btn primary" data-act="open">${ic('play')}Открыть</button>
      <button class="btn" data-act="${inLib ? 'unlib' : 'lib'}">${ic(inLib ? 'x' : 'plus')}${inLib ? 'Убрать' : 'В библиотеку'}</button>
      ${ok ? `<button class="btn" data-act="shortcut">${ic('download')}Ярлык</button>` : ''}
    </div>
    ${list.length ? `<div class="hist">${[5, 4, 3, 2, 1].map(n => `<div><span>${n}</span><div class="bar"><i style="width:${Math.round(cnt[n] / list.length * 100)}%"></i></div><span>${cnt[n]}</span></div>`).join('')}</div>` : ''}`;
  $('#avList').innerHTML = list.length ? list.map(r => `<article class="rev">
      <div class="rev-head"><b>${esc(r.nick || 'Пользователь')}</b><span class="rate">${stars(r.rating)}</span></div>
      ${r.text ? `<p>${esc(r.text)}</p>` : ''}
      <small>${new Date(r.updatedAt || r.createdAt || 0).toLocaleDateString('ru-RU')}</small>
      ${S.isStaff && r.uid !== S.user.uid ? `<button class="btn sm danger" data-act="delrev" data-uid="${esc(r.uid)}">${ic('trash')}Удалить</button>` : ''}
    </article>`).join('') : '<div class="empty">Отзывов пока нет</div>';
}

function paintStars() {
  $$('#starsPick button').forEach(b => b.classList.toggle('on', +b.dataset.n <= S.rate));
}

function renderReviewForm() {
  const id = S.viewId, a = S.apps[id], box = $('#avForm');
  if (!a) { box.innerHTML = ''; return; }
  if (a.status !== 'approved') { box.innerHTML = '<p class="hint">Отзывы доступны после публикации приложения.</p>'; return; }
  if (a.ownerUid === S.user.uid) { box.innerHTML = '<p class="hint">Разработчик не может оставить отзыв на своё приложение.</p>'; return; }
  if (!S.revsLoaded) { box.innerHTML = '<p class="hint">Загрузка…</p>'; return; }
  const mine = S.revs[S.user.uid];
  S.rate = mine ? mine.rating : 0;
  box.innerHTML = `<h3>${mine ? 'Ваш отзыв' : 'Оставить отзыв'}</h3>
    <div class="stars-pick" id="starsPick">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-act="star" data-n="${n}" aria-label="${n}"><svg class="i"><use href="#i-star"/></svg></button>`).join('')}</div>
    <div class="field"><textarea id="rvText" rows="3" maxlength="500" placeholder="Расскажите о приложении"></textarea></div>
    <div class="actions"><button class="btn primary" type="button" data-act="revsave">${ic('check')}${mine ? 'Сохранить' : 'Отправить'}</button>
    ${mine ? `<button class="btn danger" type="button" data-act="revdel">${ic('trash')}Удалить</button>` : ''}</div>
    <p class="err" id="rvErr"></p>`;
  $('#rvText').value = mine ? (mine.text || '') : '';
  paintStars();
}

async function saveReview(id) {
  const err = $('#rvErr'); err.textContent = '';
  if (S.rate < 1) { err.textContent = 'Поставьте оценку от 1 до 5'; return; }
  const text = $('#rvText').value.trim().slice(0, 500), old = S.revs[S.user.uid];
  try {
    await dbSet(`reviews/${id}/${S.user.uid}`, {
      nick: (S.nick || 'Пользователь').slice(0, 24), rating: S.rate, text,
      createdAt: (old && old.createdAt) || Date.now(), updatedAt: Date.now()
    });
    toast('Отзыв сохранён'); renderReviewForm();
  } catch (e) { err.textContent = `Ошибка при сохранении отзыва: ${fbErr(e)}`; }
}

async function delReview(id, uid) {
  if (!confirm('Удалить отзыв?')) return;
  try { await dbRemove(`reviews/${id}/${uid}`); if (uid === S.user.uid) renderReviewForm(); }
  catch (e) { toast(fbErr(e)); }
}

/* ================= Ярлык приложения на рабочий стол ================= */
let scState = null;
function restoreShortcut() {
  if (!scState) return;
  const s = scState; scState = null;
  if (s.mCreated) s.mLink.remove(); else s.mLink.setAttribute('href', s.mHref);
  URL.revokeObjectURL(s.blob);
  if (s.apple) { if (s.appleCreated) s.apple.remove(); else s.apple.setAttribute('href', s.appleHref); }
  document.title = s.title;
  try { history.replaceState(null, '', s.path); } catch (_) {}
}

async function makeShortcut(id) {
  const a = S.apps[id]; if (!a) return;
  restoreShortcut();
  const dir = location.origin + location.pathname.replace(/[^/]*$/, '');
  const start = location.origin + location.pathname + '?launch=' + encodeURIComponent(id);
  const fallback = 'data:image/svg+xml;utf8,' + encodeURIComponent(letterSvg(a.title));
  const icons = iconOk(a.iconUrl)
    ? [{ src: a.iconUrl, sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: a.iconUrl, sizes: '512x512', type: 'image/png', purpose: 'any' }]
    : [{ src: fallback, sizes: 'any', type: 'image/svg+xml', purpose: 'any' }];
  const mf = { name: a.title, short_name: a.title.slice(0, 12), id: start, start_url: start, scope: dir, display: 'standalone', background_color: '#0e1116', theme_color: '#0e1116', icons };
  const blob = URL.createObjectURL(new Blob([JSON.stringify(mf)], { type: 'application/manifest+json' }));
  let mLink = document.querySelector('link[rel="manifest"]'), mCreated = false;
  if (!mLink) { mLink = document.createElement('link'); mLink.rel = 'manifest'; document.head.appendChild(mLink); mCreated = true; }
  let apple = null, appleCreated = false;
  if (iconOk(a.iconUrl)) {
    apple = document.querySelector('link[rel="apple-touch-icon"]');
    if (!apple) { apple = document.createElement('link'); apple.rel = 'apple-touch-icon'; document.head.appendChild(apple); appleCreated = true; }
  }
  scState = {
    mLink, mCreated, mHref: mLink.getAttribute('href'), blob,
    apple, appleCreated, appleHref: apple && apple.getAttribute('href'),
    title: document.title, path: location.pathname + location.search + location.hash
  };
  mLink.setAttribute('href', blob);
  if (apple) apple.setAttribute('href', a.iconUrl);
  document.title = a.title;
  try { history.replaceState(null, '', location.pathname + '?launch=' + encodeURIComponent(id)); } catch (_) {}
  await ask('Ярлык «' + a.title + '»\nОткройте меню браузера и выберите «Добавить на главный экран» (iOS Safari: «Поделиться» → «На экран Домой»), затем нажмите «Готово».', '', '', 'Готово', false);
  restoreShortcut();
}

/* ================= Кабинет разработчика ================= */
function renderDev() {
  const mine = Object.entries(S.apps).filter(([, a]) => a.ownerUid === S.user.uid);
  $('#devList').innerHTML = mine.length ? mine.map(([id, a]) => appCard(id, a, {
    badge: true,
    actions: a.status === 'banned' ? '' : `<button class="btn sm" data-act="edit">${ic('edit')}Изменить</button><button class="btn sm danger" data-act="del">${ic('trash')}Удалить</button>`
  })).join('') : '<div class="empty">Заявок пока нет</div>';
}

function resetDevForm() {
  S.editId = null;
  ['#dTitle', '#dDesc', '#dUrl', '#dIcon'].forEach(s => { $(s).value = ''; });
  $('#dVer').value = '1.0.0'; $('#dCat').selectedIndex = 0;
  $('#devFormTitle').textContent = 'Новая заявка'; $('#dCancel').hidden = true; $('#dErr').textContent = '';
  $('#dHint').textContent = 'Ссылка хранится в закрытом узле и недоступна обычным пользователям.';
}
$('#dCancel').onclick = resetDevForm;

$('#dSave').onclick = async () => {
  const title = $('#dTitle').value.trim(), description = $('#dDesc').value.trim(),
    category = $('#dCat').value, version = $('#dVer').value.trim() || '1.0.0',
    url = $('#dUrl').value.trim(), icon = $('#dIcon').value.trim();
  const err = $('#dErr'); err.textContent = '';
  if (!title || !description) { err.textContent = 'Заполните название и описание'; return; }
  if (!S.editId && !url) { err.textContent = 'Укажите ссылку на приложение'; return; }
  if (url && !/^https?:\/\/.{3,}/i.test(url)) { err.textContent = 'Ссылка должна начинаться с http:// или https://'; return; }
  if (icon && !iconOk(icon)) { err.textContent = 'Ссылка на иконку должна начинаться с https://'; return; }
  const btn = $('#dSave'); btn.disabled = true;
  const isNew = !S.editId;
  let step = 'заявки';
  try {
    const id = S.editId || newKey('apps');
    const old = S.apps[id];
    const data = {
      title, description, category, version, ownerUid: S.user.uid, status: 'pending', reason: '',
      createdAt: (old && old.createdAt) || Date.now(), updatedAt: Date.now()
    };
    if (icon) data.iconUrl = icon;
    await dbSet('apps/' + id, data);
    if (url) {
      step = 'ссылки';
      try { await dbSet(`appSecrets/${id}/url`, url); }
      catch (e) { if (isNew) { try { await dbRemove('apps/' + id); } catch (_) {} } throw e; }
    }
    toast('Заявка отправлена на проверку');
    resetDevForm();
  } catch (e) { err.textContent = `Ошибка при сохранении ${step}: ${fbErr(e)}`; toast(err.textContent); }
  btn.disabled = false;
};

function editApp(id) {
  const a = S.apps[id]; if (!a) return;
  S.editId = id;
  $('#dTitle').value = a.title; $('#dDesc').value = a.description; $('#dCat').value = a.category; $('#dVer').value = a.version; $('#dUrl').value = ''; $('#dIcon').value = a.iconUrl || '';
  $('#devFormTitle').textContent = 'Редактирование'; $('#dCancel').hidden = false;
  $('#dHint').textContent = 'Оставьте ссылку пустой, чтобы не менять её. После правки заявка уйдёт на повторную проверку.';
  scrollTo(0, 0); $('#s-dev').scrollIntoView();
}

async function delApp(id) {
  if (!confirm('Удалить приложение?')) return;
  try { await dbRemove('apps/' + id); } catch (e) { toast(fbErr(e)); return; }
  try { await dbRemove('appSecrets/' + id); } catch (e) { if (!isDenied(e)) toast(fbErr(e)); }
}

/* ================= Профиль ================= */
function roleLabel() {
  if (S.isAdmin) return 'Главный админ';
  return { moderator: 'Модератор', trusted: 'Доверенный', user: 'Пользователь' }[S.role.role] || 'Пользователь';
}

function renderProfile() {
  if (!S.user) return;
  $('#profCard').innerHTML = `<h3>${esc(S.nick)}</h3>
    <div class="kv"><span>Email</span><span>${esc(S.user.email)}</span></div>
    <div class="kv"><span>Роль</span><span>${esc(roleLabel())}</span></div>
    <div class="kv"><span>Просмотр ссылок</span><span>${S.canLinks ? 'да' : 'нет'}</span></div>
    <div class="kv"><span>Модерация</span><span>${S.isStaff ? 'да' : 'нет'}</span></div>`;
  $('#accList').innerHTML = getAccs().map(a => `<div class="acc"><div class="meta"><b>${esc(a.nick)}</b><small>${esc(a.email)}</small></div>
    ${a.uid === S.user.uid ? '<span class="badge approved">Текущий</span>' : `<button class="btn sm" data-sw="${esc(a.email)}">${ic('switch')}Войти</button>`}</div>`).join('');
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  $('#installHelp').textContent = ios
    ? 'iOS (Safari): «Поделиться» → «На экран Домой».'
    : 'Android (Chrome): меню ⋮ → «Установить приложение» или «Добавить на главный экран».';
}

$('#accList').onclick = async e => {
  const b = e.target.closest('[data-sw]'); if (!b) return;
  const email = b.dataset.sw;
  await signOutUser();
  setMode('login'); $('#aEmail').value = email; $('#aPass').focus();
};
$('#accAdd').onclick = async () => { await signOutUser(); setMode('login'); $('#aEmail').value = ''; $('#aPass').value = ''; $('#aEmail').focus(); };
$('#logoutBtn').onclick = () => signOutUser();

let deferred = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; maybeOfferInstall(); });
addEventListener('appinstalled', () => { deferred = null; $('#installBar').hidden = true; toast('Ярлык установлен'); });

const ASK_KEY = 'mas_install_asked';
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const markAsked = () => { try { localStorage.setItem(ASK_KEY, String(Date.now())); } catch (_) {} };
function maybeOfferInstall() {
  if (!S.user || $('#app').hidden || isStandalone()) return;
  let last = 0; try { last = +localStorage.getItem(ASK_KEY) || 0; } catch (_) {}
  if (Date.now() - last < 7 * 864e5) return;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (!deferred && !ios) return;
  $('#ibText').textContent = deferred ? 'Установить ярлык приложения на рабочий стол?' : 'Чтобы добавить ярлык: «Поделиться» → «На экран Домой».';
  $('#ibYes').textContent = deferred ? 'Установить' : 'Понятно';
  $('#installBar').hidden = false;
}
$('#ibYes').onclick = async () => {
  $('#installBar').hidden = true; markAsked();
  if (deferred) { deferred.prompt(); try { await deferred.userChoice; } catch (_) {} deferred = null; }
};
$('#ibNo').onclick = () => { $('#installBar').hidden = true; markAsked(); };
$('#installBtn').onclick = async () => {
  if (deferred) { deferred.prompt(); try { await deferred.userChoice; } catch (_) {} deferred = null; }
  else toast('Используйте инструкцию ниже');
};

/* ================= Админ-панель ================= */
function renderAdmin() {
  if (!S.isStaff) { $('#admBody').innerHTML = '<div class="empty">Нет доступа</div>'; return; }
  $$('#admTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  $('#admQ').hidden = S.tab !== 'users';
  const body = $('#admBody');
  if (S.tab === 'users') {
    const q = $('#admQ').value.trim().toLowerCase();
    const list = Object.entries(S.users).filter(([, u]) => !q || ((u.nick || '') + (u.email || '')).toLowerCase().includes(q));
    body.innerHTML = list.length ? list.map(([uid, u]) => `<div class="acc" data-uid="${esc(uid)}" data-act="user"><div class="meta"><b>${esc(u.nick)}</b><small>${esc(u.email)}</small></div>${ic('back', 'flip')}</div>`).join('') : '<div class="empty">Пользователей нет</div>';
    return;
  }
  const items = Object.entries(S.apps).filter(([, a]) => a.status === S.tab);
  body.innerHTML = items.length ? items.map(([id, a]) => {
    const prev = S.canLinks ? `<button class="btn sm" data-act="peek">${ic('link')}Ссылка</button><button class="btn sm" data-act="open">${ic('eye')}Предпросмотр</button>` : '';
    const acts = {
      pending: `${prev}<button class="btn sm ok" data-act="approve">${ic('check')}Одобрить</button><button class="btn sm danger" data-act="reject">${ic('x')}Отклонить</button>`,
      approved: `${prev}<button class="btn sm danger" data-act="ban">${ic('ban')}Забанить</button>`,
      banned: `${prev}<button class="btn sm ok" data-act="unban">${ic('check')}Разбанить</button>`
    }[S.tab];
    return appCard(id, a, { badge: true, actions: acts }).replace('</article>', '<div class="linkbox" hidden></div></article>');
  }).join('') : '<div class="empty">Пусто</div>';
}

async function loadUsers() {
  try { S.users = (await dbGet('users')) || {}; } catch (e) { toast(fbErr(e)); }
  renderAdmin();
}

$('#admTabs').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  S.tab = b.dataset.tab;
  if (S.tab === 'users') loadUsers(); else renderAdmin();
};
$('#admQ').oninput = renderAdmin;

async function setStatus(id, status, reason = '') {
  try { await dbUpdate('apps/' + id, { status, reason, moderatedBy: S.user.uid, moderatedAt: Date.now() }); toast('Готово'); }
  catch (e) { toast(fbErr(e)); }
}

async function peek(id, box) {
  try {
    const url = await dbGet('appSecrets/' + id + '/url');
    box.textContent = url || 'Ссылка не задана'; box.hidden = !box.hidden;
  } catch (e) { toast(fbErr(e)); }
}

/* ================= Профиль пользователя (для ролей) ================= */
async function openUser(uid) {
  S.uvUid = uid; show('userview');
}
async function renderUserView() {
  const box = $('#uvCard'), uid = S.uvUid;
  if (!uid) return;
  box.innerHTML = '<div class="empty">Загрузка…</div>';
  let u = S.users[uid], r = { role: 'user', canViewLinks: false, canModerate: false };
  try { if (!u) u = await dbGet('users/' + uid); } catch (e) { box.innerHTML = `<p class="err">${esc(fbErr(e))}</p>`; return; }
  try { const rr = await dbGet('roles/' + uid); if (rr) r = { ...r, ...rr }; } catch (e) { if (!isDenied(e)) toast(fbErr(e)); }
  u = u || {};
  const mine = Object.values(S.apps).filter(a => a.ownerUid === uid).length;
  box.innerHTML = `<h3>${esc(u.nick || uid)}</h3>
    <div class="kv"><span>Email</span><span>${esc(u.email)}</span></div>
    <div class="kv"><span>Приложений</span><span>${mine}</span></div>
    <div class="field" style="margin-top:12px"><label>Роль</label>
      <select id="uvRole" ${S.isAdmin ? '' : 'disabled'}>
        <option value="user">user</option><option value="trusted">trusted</option><option value="moderator">moderator</option>
      </select></div>
    <label class="chk"><input type="checkbox" id="uvLinks" ${S.isAdmin ? '' : 'disabled'}>Видеть скрытые ссылки (canViewLinks)</label>
    <label class="chk"><input type="checkbox" id="uvMod" ${S.isAdmin ? '' : 'disabled'}>Модерировать приложения (canModerate)</label>
    ${S.isAdmin ? `<button class="btn primary wide" id="uvSave">${ic('check')}Сохранить</button>` : '<p class="hint">Назначать роли может только главный админ.</p>'}`;
  $('#uvRole').value = r.role || 'user'; $('#uvLinks').checked = r.canViewLinks === true; $('#uvMod').checked = r.canModerate === true;
  const save = $('#uvSave');
  if (save) save.onclick = async () => {
    try {
      await dbSet('roles/' + uid, { role: $('#uvRole').value, canViewLinks: $('#uvLinks').checked, canModerate: $('#uvMod').checked });
      toast('Роль сохранена');
    } catch (e) { toast(fbErr(e)); }
  };
}
$('#topBack').onclick = () => show(S.cur === 'appview' ? S.prev : 'admin');

/* ================= Делегирование событий ================= */
document.addEventListener('click', e => {
  const nav = e.target.closest('#nav [data-go]');
  if (nav) { const g = nav.dataset.go; show(g); if (g === 'admin' && S.tab === 'users') loadUsers(); return; }
  const act = e.target.closest('[data-act]');
  if (!act) {
    const card = !e.target.closest('.linkbox') && e.target.closest('.item[data-id]');
    if (card) openDetail(card.dataset.id);
    return;
  }
  const host = act.closest('[data-id]');
  const id = host && host.dataset.id, a = act.dataset.act;
  if (a === 'user') return openUser(act.dataset.uid || act.closest('[data-uid]').dataset.uid);
  if (!id) return;
  if (a === 'star') { S.rate = +act.dataset.n; return paintStars(); }
  if (a === 'revsave') return saveReview(id);
  if (a === 'revdel') return delReview(id, S.user.uid);
  if (a === 'delrev') return delReview(id, act.dataset.uid);
  if (a === 'open') return openApp(id);
  if (a === 'lib') return libToggle(id, true);
  if (a === 'unlib') return libToggle(id, false);
  if (a === 'edit') return editApp(id);
  if (a === 'del') return delApp(id);
  if (a === 'peek') return peek(id, host.querySelector('.linkbox'));
  if (a === 'approve') return setStatus(id, 'approved');
  if (a === 'unban') return setStatus(id, 'approved');
  if (a === 'reject') return ask('Причина отклонения', 'Комментарий разработчику').then(r => r !== null && setStatus(id, 'rejected', r));
  if (a === 'ban') return ask('Причина бана', 'Нарушение правил').then(r => r !== null && setStatus(id, 'banned', r));
  if (a === 'shortcut') return makeShortcut(id);
  if (a === 'copy') {
    const link = location.origin + location.pathname + '?launch=' + id;
    (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject())
      .then(() => toast('Ссылка запуска скопирована'), () => { ask('Ссылка запуска', '', link); });
  }
});

if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
