/* ============================================================
   PIXELTube — coins.js
   Pixelated Coins: earning, spending, Add-Ons and transactions.

   Wallets are written only by the backend (backend/lib/coins-server.js);
   this module reads them and calls the backend to earn or spend.

   Wallet lives at pixeltube/coins/<uid>:
     earned/<key>  { amount, reason, at }   key is deterministic
                                            (upload_<vid>, views_<n>, subs_<n>,
                                            login_<day>, share_<day>) so a
                                            reward can never be granted twice
     spent/<id>    { amount, item, detail, at }
     addons        { storageBytes, downloadBytes }
     boosts/<vid>  until-timestamp
   Balance = sum(earned) - sum(spent).
   ============================================================ */
import { esc, fmt, timeAgo } from './helpers.js';

export const COIN_NAME = 'Pixelated Coins';
const GB = 1024 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

export const EARN = { upload: 10, views: 15, subs: 15, login: 5, share: 5, ad: 2 };
const VIEWS_STEP = 100;
const SUBS_STEP = 10;
export const OVERAGE_COINS_PER_GB = 10;
export const EMBED_COST = 50;

export const ADDONS = [
  { id: 'storage50', icon: '☁', name: 'Upload 50+ GB to your allowance', cost: 50,
    desc: 'Adds 50 GB to your storage and to your weekly upload allowance. Buy it as many times as you like.' },
  { id: 'downloads10', icon: '↓', name: '10 GB more downloads', cost: 40,
    desc: 'Adds 10 GB to the offline downloads you can keep on this account.' },
  { id: 'boost', icon: '⚡', name: 'Boosted Advertisement', cost: 30,
    desc: 'Pins one of your videos to the Boosted shelf at the top of Feed and Longs for 7 days.' },
  { id: 'videoad', icon: '📺', name: 'Make your video an ad', cost: 200,
    desc: 'Your video plays as an ad break on other creators\' videos for 7 days. Viewers can tap it to watch the full video.' }
];

let ctx = null;
export function initCoins(c) { ctx = c; }

const uid = () => ctx?.PIXLECT?.user?.uid || '';
const online = () => !!(ctx && ctx.state.mode === 'firebase' && ctx.db);
const dayKey = () => new Date().toISOString().slice(0, 10); // UTC, same as the backend
const sum = (obj) => Object.values(obj || {}).reduce((t, e) => t + (Number(e?.amount) || 0), 0);

export function wallet(u = uid()) { return (u && ctx?.state.coins?.[u]) || {}; }
export function balance(u = uid()) { const w = wallet(u); return sum(w.earned) - sum(w.spent); }
export function addonBytes(u = uid()) {
  const a = wallet(u).addons || {};
  return { storage: Number(a.storageBytes) || 0, downloads: Number(a.downloadBytes) || 0 };
}

export function transactions(u = uid()) {
  const w = wallet(u);
  const earned = Object.entries(w.earned || {}).map(([id, e]) => ({ id, type: 'earn', amount: Number(e.amount) || 0, label: e.reason || 'Reward', at: Number(e.at) || 0 }));
  const spent = Object.entries(w.spent || {}).map(([id, e]) => ({ id, type: 'spend', amount: Number(e.amount) || 0, label: e.detail || e.item || 'Purchase', at: Number(e.at) || 0 }));
  return [...earned, ...spent].sort((a, b) => b.at - a.at);
}

/** Videos with an active boost, newest boost first. */
export function boostedVideos(visible) {
  const now = Date.now();
  const out = new Map();
  for (const w of Object.values(ctx?.state.coins || {})) {
    for (const [vid, until] of Object.entries(w?.boosts || {})) {
      if (Number(until) > now && (!out.has(vid) || out.get(vid) < until)) out.set(vid, Number(until));
    }
  }
  const allowed = new Set(visible.map(v => v.id));
  return [...out.entries()].filter(([vid]) => allowed.has(vid))
    .sort((a, b) => b[1] - a[1]).map(([vid]) => ctx.state.videos[vid]);
}
export function boostUntil(vid, u = uid()) { return Number(wallet(u).boosts?.[vid]) || 0; }
export function videoAdUntil(vid, u = uid()) { return Number(wallet(u).videoAds?.[vid]) || 0; }

/** Creator videos currently bought as ads (uploaded videos only — embeds can't play in an ad break). */
export function activeVideoAds() {
  const now = Date.now();
  const out = new Set();
  for (const [owner, w] of Object.entries(ctx?.state.coins || {})) {
    for (const [vid, until] of Object.entries(w?.videoAds || {})) {
      const v = ctx.state.videos[vid];
      if (Number(until) > now && v && v.createdBy === owner && v.srcBackend !== 'youtube' &&
          !(v.moderation?.hidden || v.moderation?.restricted) &&
          !['pending', 'ignored', 'disapproved'].includes(String(v.reviewStatus || '').toLowerCase())) out.add(vid);
    }
  }
  return [...out];
}

/** Count one ad break on `vid` for its creator (EARN.ad coins each). The rules
    allow one count per signed-in viewer per video every 10 minutes. */
export async function recordAdImpression(vid) {
  const v = ctx?.state.videos?.[vid];
  const viewer = ctx?.fbAuth?.currentUser?.uid;
  if (!v || !v.createdBy || !online() || !viewer) return;
  if (v.createdBy === viewer) return; // watching ads on your own video earns nothing
  try {
    await ctx.update(ctx.ref(ctx.db), {
      [`pixeltube/adImpressions/${vid}`]: ctx.increment(1),
      [`pixeltube_private/adStamps/${vid}/${viewer}`]: ctx.serverTimestamp()
    });
  } catch (_) { /* refused inside the 10-minute window — expected */ }
}

/* ---------------- backend calls ----------------
   Wallets are read-only for browsers; the backend checks the real numbers
   and writes every reward and purchase. */
async function coinsApi(path, body = {}) {
  const user = ctx?.fbAuth?.currentUser;
  if (!uid() || !user) throw new Error('Sign in to use ' + COIN_NAME);
  if (!online()) throw new Error(COIN_NAME + ' need an internet connection');
  const res = await fetch(ctx.apiBase() + '/api/coins/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + await user.getIdToken() },
    body: JSON.stringify(body)
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || `${COIN_NAME} request failed (${res.status})`);
  return out;
}

function announce(granted) {
  if (!granted?.length) return;
  const isLogin = r => String(r.key || '').startsWith('login_') || r.reason === 'Daily login';
  const login = granted.find(isLogin);
  if (login) {
    showDailyPrize(login, granted.filter(r => !isLogin(r)));
    return;
  }
  const total = granted.reduce((t, r) => t + (Number(r.amount) || 0), 0);
  ctx.toast(granted.length === 1 ? `+${total} ${COIN_NAME} · ${granted[0].reason}` : `+${total} ${COIN_NAME} for ${granted.length} rewards`);
}

/* Display-side numbers, counted the same way the backend counts them. */
function myStats(u) {
  const vids = Object.values(ctx.state.videos || {}).filter(v => v && v.createdBy === u);
  // Embeds are paid for and are not original uploads, so they earn no posting reward.
  const posted = vids.filter(v => v.srcBackend !== 'youtube');
  const views = vids.reduce((t, v) => t + (Number(ctx.state.verifiedViews?.[v.id]) || 0), 0);
  const cids = new Set(Object.values(ctx.state.channels || {}).filter(c => c && c.ownerUid === u).map(c => c.id));
  let subs = 0;
  for (const [key, usr] of Object.entries(ctx.state.users || {})) {
    if (!key.startsWith('pl_') || key === 'pl_' + u || !usr?.subs) continue;
    for (const cid of Object.keys(usr.subs)) if (cids.has(cid) && usr.subs[cid]) subs++;
  }
  const ads = vids.reduce((t, v) => t + (Number(ctx.state.adImpressions?.[v.id]) || 0), 0);
  return { vids, posted, views, subs, ads };
}

/* ---------------- Daily Login Prizes ---------------- */
const shiftDay = (key, days) => new Date(Date.parse(key + 'T00:00:00Z') + days * DAY_MS).toISOString().slice(0, 10);

/** Days in a row (ending today) with a claimed login reward. */
function loginStreak(earned, today) {
  let n = 0;
  for (let d = today; earned['login_' + d] || d === today; d = shiftDay(d, -1)) n++;
  return n;
}

/** The big once-a-day box shown when the backend pays the daily login reward. */
function showDailyPrize(login, others) {
  // Never cover another dialog (terms, uploads…); wait until the screen is clear.
  const root = document.getElementById('modalRoot');
  if (root && root.innerHTML.trim()) { setTimeout(() => showDailyPrize(login, others), 1000); return; }
  const today = dayKey();
  const earned = wallet().earned || {};
  const streak = loginStreak(earned, today);
  const extra = others.reduce((t, r) => t + (Number(r.amount) || 0), 0);
  const days = Array.from({ length: 7 }, (_, i) => shiftDay(today, i - 6));
  const label = d => new Date(Date.parse(d + 'T00:00:00Z')).toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' });
  ctx.openModal(`
    <div class="daily-prize">
      <div class="daily-prize-burst" aria-hidden="true">${coinIcon}</div>
      <h2>Daily Login Prizes</h2>
      <p class="daily-prize-amount">+${fmt(Number(login.amount) || EARN.login)} <span>${COIN_NAME}</span></p>
      <p class="lede">Thanks for coming back! ${streak > 1 ? `You're on a <b>${streak}-day streak</b> 🔥` : 'Come back tomorrow to start a streak 🔥'}</p>
      <div class="daily-prize-week">
        ${days.map(d => {
          const isToday = d === today;
          const got = isToday || !!earned['login_' + d];
          return `<div class="daily-prize-day${got ? ' claimed' : ''}${isToday ? ' today' : ''}">
            <span class="dp-label">${isToday ? 'Today' : esc(label(d))}</span>
            <span class="dp-icon">${got ? '✓' : '·'}</span>
            <span class="dp-amt">+${EARN.login}</span></div>`;
        }).join('')}
      </div>
      ${extra ? `<p class="daily-prize-extra">Plus <b>+${fmt(extra)}</b> from ${others.length} other reward${others.length === 1 ? '' : 's'}</p>` : ''}
      <p class="daily-prize-balance">Balance: ${coinIcon} <b>${fmt(balance() + (earned['login_' + today] ? 0 : (Number(login.amount) || 0) + extra))}</b></p>
      <div class="form-actions"><a class="btn-secondary" href="#/addons" data-coins-cancel>Spend coins</a><button class="btn-primary" type="button" data-coins-cancel>Collect</button></div>
    </div>`);
}

export function progress(u = uid()) {
  const { views, subs, ads } = myStats(u);
  return {
    views, subs, ads,
    viewsToNext: VIEWS_STEP - (views % VIEWS_STEP),
    subsToNext: SUBS_STEP - (subs % SUBS_STEP),
    loginClaimed: !!wallet(u).earned?.['login_' + dayKey()],
    shareClaimed: !!wallet(u).earned?.['share_' + dayKey()]
  };
}

let reconcileTimer = null;
let lastSync = 0;
let syncing = false;
/** Ask the backend to pay any unlocked rewards. Debounced, and at most once a minute. */
export function reconcileCoins(force = false) {
  clearTimeout(reconcileTimer);
  reconcileTimer = setTimeout(async () => {
    if (!uid() || !online() || ctx.state.booting || syncing || !ctx.fbAuth?.currentUser) return;
    if (!force && Date.now() - lastSync < 60000) return;
    syncing = true; lastSync = Date.now();
    try { announce((await coinsApi('sync')).granted); }
    catch (e) { console.warn('[coins] sync failed:', e?.message || e); }
    finally { syncing = false; }
  }, 1500);
}

/** Share the site, then ask the user to confirm before paying the daily reward. */
export async function shareSite() {
  if (!uid()) { ctx.pixlectSignIn(); return; }
  const url = location.origin + location.pathname;
  let opened = false;
  try {
    if (navigator.share) { await navigator.share({ title: 'PIXELTube', text: 'Watch and upload videos on PIXELTube', url }); opened = true; }
  } catch (e) { if (e?.name === 'AbortError') return; }
  if (!opened) {
    try { await navigator.clipboard.writeText(url); ctx.toast('Link copied — paste it to a friend'); opened = true; }
    catch (_) { window.prompt('Copy this link and share it:', url); opened = true; }
  }
  ctx.openModal(`
    <h2>Did you share PIXELTube?</h2>
    <p class="lede">Confirm you sent the link to someone to collect <b>+${EARN.share} ${COIN_NAME}</b>. You can earn this once a day.</p>
    <label class="terms-consent-check"><input type="checkbox" id="shareConfirmCheck"> I shared PIXELTube with someone</label>
    <div class="form-actions"><button class="btn-secondary" type="button" data-coins-cancel>Cancel</button><button class="btn-primary" type="button" id="shareConfirmBtn" disabled>Confirm share</button></div>`);
  const check = document.getElementById('shareConfirmCheck');
  const btn = document.getElementById('shareConfirmBtn');
  check.addEventListener('change', () => { btn.disabled = !check.checked; });
  btn.addEventListener('click', async () => {
    ctx.closeModal();
    try { announce((await coinsApi('share')).granted); }
    catch (e) { ctx.toast(e?.message || 'Could not claim the share reward'); }
  });
}

/* ---------------- spending ---------------- */
export async function buyAddon(id, vid) {
  const addon = ADDONS.find(a => a.id === id);
  if (!addon) throw new Error('Unknown add-on');
  if (balance() < addon.cost) throw new Error(`You need ${addon.cost} ${COIN_NAME} — you have ${balance()}.`);
  await coinsApi('spend', { item: id, vid: vid || '' });
  ctx.toast(`${addon.name} unlocked · −${addon.cost} ${COIN_NAME}`);
}

/** Price, in coins, to upload `bytes` past the current allowance (whole GB, rounded up). */
export function overageQuote(bytes) {
  const gb = Math.max(1, Math.ceil(bytes / GB));
  return { gb, cost: gb * OVERAGE_COINS_PER_GB };
}

/** Pay for a YouTube embed before it is published; the rules require the payment. */
export async function payForEmbed(vid, title) {
  await coinsApi('spend', { item: 'embed', vid, title: String(title || '').slice(0, 60) });
}

/** Give the embed payment back when publishing failed. */
export async function refundEmbed(vid) {
  try { await coinsApi('refund-embed', { vid }); }
  catch (e) { console.warn('[coins] embed refund failed:', e?.message || e); }
}

export async function buyOverage(bytes, title) {
  await coinsApi('spend', { item: 'overage', bytes, title: String(title || '').slice(0, 60) });
  return overageQuote(bytes).gb;
}

/* ---------------- views ---------------- */
const coinIcon = '<span class="coin-ico" aria-hidden="true">◉</span>';

function signInPrompt(title) {
  return ctx.emptyState('🪙', title, `Sign in with PIXLECT to earn and spend ${COIN_NAME}.`,
    `<button class="btn-primary" onclick="window.dispatchEvent(new Event('pixeltube:signin'))" type="button">Sign in with PIXLECT</button>`);
}

function coinsTabs(active) {
  return `<div class="coins-tabs"><a class="${active === 'addons' ? 'active' : ''}" href="#/addons">Add-Ons</a><a class="${active === 'transactions' ? 'active' : ''}" href="#/transactions">Transactions</a></div>`;
}

export function viewAddons() {
  if (!uid()) return signInPrompt('Add-Ons');
  const p = progress();
  const bal = balance();
  const bonus = addonBytes();
  const myVids = Object.values(ctx.state.videos || {}).filter(v => v && v.createdBy === uid()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const earnRow = (icon, title, sub, amount, done) => `<div class="earn-row ${done ? 'done' : ''}"><span class="earn-ico">${icon}</span><div><strong>${title}</strong><small>${sub}</small></div><span class="earn-amt">${done ? '✓ Claimed' : '+' + amount}</span></div>`;

  const addonCard = (a) => {
    const owned = a.id === 'storage50' ? (bonus.storage ? `You have +${Math.round(bonus.storage / GB)} GB extra` : '')
      : a.id === 'downloads10' ? (bonus.downloads ? `You have +${Math.round(bonus.downloads / GB)} GB extra` : '') : '';
    const pickable = a.id === 'videoad' ? myVids.filter(v => v.srcBackend !== 'youtube') : myVids;
    const untilOf = a.id === 'videoad' ? videoAdUntil : boostUntil;
    const needsPick = a.id === 'boost' || a.id === 'videoad';
    const picker = needsPick
      ? (pickable.length ? `<select class="addon-pick" id="pick-${a.id}">${pickable.map(v => { const until = untilOf(v.id); return `<option value="${esc(v.id)}">${esc(String(v.title || 'Untitled').slice(0, 50))}${until > Date.now() ? ' — active, ' + Math.ceil((until - Date.now()) / DAY_MS) + 'd left' : ''}</option>`; }).join('')}</select>` : `<small class="addon-owned">${a.id === 'videoad' ? 'Upload a video (not an embed) first.' : 'Upload a video first to boost it.'}</small>`)
      : '';
    const disabled = bal < a.cost || (needsPick && !pickable.length);
    return `<article class="addon-card"><div class="addon-ico">${a.icon}</div><h3>${esc(a.name)}</h3><p>${esc(a.desc)}</p>${owned ? `<small class="addon-owned">${owned}</small>` : ''}${picker}<button class="btn-primary" type="button" data-action="buy-addon" data-addon="${a.id}" ${disabled ? 'disabled' : ''}>${coinIcon} ${a.cost} · ${bal < a.cost ? 'Not enough coins' : 'Get it'}</button></article>`;
  };

  return `<section class="coins-page">
    <div class="coins-hero"><div><div class="coins-label">${COIN_NAME}</div><div class="coins-balance">${coinIcon} ${fmt(bal)}</div><p>Earn coins by posting, growing your channel and sharing PIXELTube, then spend them on Add-Ons.</p></div>${coinsTabs('addons')}</div>
    <h2 class="coins-h">Earn ${COIN_NAME}</h2>
    <div class="earn-list">
      ${earnRow('📅', 'Daily login', 'Open PIXELTube once a day', EARN.login, p.loginClaimed)}
      ${earnRow('📤', 'Post a video', 'Every video you upload (embeds excluded)', EARN.upload, false)}
      ${earnRow('👁', 'Every 100 views', `${fmt(p.views)} total views · ${fmt(p.viewsToNext)} to the next reward`, EARN.views, false)}
      ${earnRow('⭐', 'Every 10 subscribers', `${fmt(p.subs)} subscribers · ${fmt(p.subsToNext)} to the next reward`, EARN.subs, false)}
      ${earnRow('📺', 'Every ad that runs on your videos', `${fmt(p.ads)} ad break${p.ads === 1 ? '' : 's'} so far · ads you watch on your own videos don't count`, EARN.ad, false)}
      <div class="earn-row ${p.shareClaimed ? 'done' : ''}"><span class="earn-ico">🔗</span><div><strong>Share this website</strong><small>Share PIXELTube and confirm — once a day</small></div>${p.shareClaimed ? '<span class="earn-amt">✓ Claimed</span>' : `<button class="btn-secondary earn-btn" type="button" data-action="share-site">Share · +${EARN.share}</button>`}</div>
    </div>
    <h2 class="coins-h">Add-Ons</h2>
    <div class="addon-grid">${ADDONS.map(addonCard).join('')}</div>
    <h2 class="coins-h">What costs coins</h2>
    <div class="earn-list">
      ${earnRow('🆓', 'Uploads under 10 MB', 'Always free — never blocked by your allowance', 0, false).replace('+0', 'Free')}
      ${earnRow('📦', 'Uploading past your allowance', 'Charged when you publish, per extra GB (rounded up)', OVERAGE_COINS_PER_GB, false).replace('+' + OVERAGE_COINS_PER_GB, OVERAGE_COINS_PER_GB + ' / GB')}
      ${earnRow('▶', 'Embedding a YouTube video', 'Charged each time you publish an embed', EMBED_COST, false).replace('+' + EMBED_COST, String(EMBED_COST))}
    </div>
  </section>`;
}

export function viewTransactions() {
  if (!uid()) return signInPrompt('Transactions');
  const list = transactions();
  const earned = list.filter(t => t.type === 'earn').reduce((t, x) => t + x.amount, 0);
  const spent = list.filter(t => t.type === 'spend').reduce((t, x) => t + x.amount, 0);
  return `<section class="coins-page">
    <div class="coins-hero"><div><div class="coins-label">${COIN_NAME}</div><div class="coins-balance">${coinIcon} ${fmt(balance())}</div><p>${fmt(earned)} earned · ${fmt(spent)} spent</p></div>${coinsTabs('transactions')}</div>
    <h2 class="coins-h">Transactions</h2>
    ${list.length ? `<div class="tx-list">${list.map(t => `<div class="tx-row ${t.type}"><span class="tx-ico">${t.type === 'earn' ? '＋' : '−'}</span><div><strong>${esc(t.label)}</strong><small>${t.type === 'earn' ? 'Earned' : 'Spent'} · ${esc(timeAgo(t.at))}</small></div><span class="tx-amt">${t.type === 'earn' ? '+' : '−'}${fmt(t.amount)}</span></div>`).join('')}</div>`
      : ctx.emptyState('🪙', 'No transactions yet', `Coins you earn and spend will be listed here.`, '')}
  </section>`;
}

/** Click handling for the coins pages. Returns true when it handled the click. */
export async function handleCoinsClick(el) {
  const action = el.dataset.action;
  if (action === 'share-site') { shareSite(); return true; }
  if (action === 'buy-addon') {
    const id = el.dataset.addon;
    const addon = ADDONS.find(a => a.id === id);
    const vid = document.getElementById('pick-' + id)?.value || '';
    if (!addon || !confirm(`Spend ${addon.cost} ${COIN_NAME} on "${addon.name}"?`)) return true;
    el.disabled = true;
    try { await buyAddon(id, vid); }
    catch (e) { ctx.toast(e?.message || 'Purchase failed'); el.disabled = false; }
    return true;
  }
  return false;
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-coins-cancel]')) ctx?.closeModal(); });
