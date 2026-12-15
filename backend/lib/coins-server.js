/* ============================================================
   PIXELTube backend — lib/coins-server.js
   Pixelated Coins ledger. Browsers can READ wallets but never
   write them (database.rules.json); every reward and purchase
   goes through here, checked against the real data first.

   Wallet: pixeltube/coins/<uid>
     earned/<key> { amount, reason, at }   key is deterministic, so a
                                           reward can't be paid twice
     spent/<id>   { amount, item, detail, at }
     addons       { storageBytes, downloadBytes }
     boosts/<vid>, videoAds/<vid>  until-timestamps
   Keep the numbers in sync with js/coins.js.
   ============================================================ */
import { dbGet, dbTransaction } from './firebase-admin.js';

const GB = 1024 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const PROMO_MS = 7 * DAY_MS;

export const EARN = { upload: 10, views: 15, subs: 15, login: 5, share: 5, ad: 2 };
const VIEWS_STEP = 100;
const SUBS_STEP = 10;
const OVERAGE_COINS_PER_GB = 10;
const PRICES = { storage50: 50, downloads10: 40, boost: 30, videoad: 200, embed: 50 };

const utcDay = () => new Date().toISOString().slice(0, 10);
const sum = (obj) => Object.values(obj || {}).reduce((t, e) => t + (Number(e?.amount) || 0), 0);
const balanceOf = (w) => sum(w?.earned) - sum(w?.spent);
const httpError = (message, status = 400) => Object.assign(new Error(message), { status });
const walletPath = (uid) => `pixeltube/coins/${uid}`;
const cleanTitle = (t) => String(t || 'video').slice(0, 60);

/* ---------------- earning ---------------- */

async function creatorStats(uid) {
  const q = (field) => `?orderBy=${encodeURIComponent(JSON.stringify(field))}&equalTo=${encodeURIComponent(JSON.stringify(uid))}`;
  const [videos, channels, verifiedViews, adImpressions, users] = await Promise.all([
    dbGet('pixeltube/videos', q('createdBy')),
    dbGet('pixeltube/channels', q('ownerUid')),
    dbGet('pixeltube/verifiedViews'),
    dbGet('pixeltube/adImpressions'),
    dbGet('pixeltube/users')
  ]);
  const vids = Object.values(videos || {}).filter(v => v && v.id && v.createdBy === uid);
  const cids = new Set(Object.keys(channels || {}));
  // Subscribers are counted from each account's own subs list, which only
  // that account can write — one subscription per real account.
  let subs = 0;
  for (const [key, u] of Object.entries(users || {})) {
    if (!key.startsWith('pl_') || key === 'pl_' + uid || !u?.subs) continue;
    for (const cid of Object.keys(u.subs)) if (cids.has(cid) && u.subs[cid]) subs++;
  }
  return {
    posted: vids.filter(v => v.srcBackend !== 'youtube'),
    views: vids.reduce((t, v) => t + (Number(verifiedViews?.[v.id]) || 0), 0),
    ads: vids.reduce((t, v) => t + (Number(adImpressions?.[v.id]) || 0), 0),
    subs
  };
}

function grantInto(wallet, rewards) {
  const earned = wallet.earned || (wallet.earned = {});
  const at = Date.now();
  const granted = [];
  for (const r of rewards) {
    if (earned[r.key]) continue;
    earned[r.key] = { amount: r.amount, reason: r.reason, at };
    granted.push({ key: r.key, amount: r.amount, reason: r.reason });
  }
  return granted;
}

/** Daily login plus every reward the creator's real numbers have unlocked. */
export async function syncCoins(uid) {
  const stats = await creatorStats(uid);
  let granted = [];
  const { value } = await dbTransaction(walletPath(uid), (current) => {
    const wallet = current || {};
    const rewards = [{ key: 'login_' + utcDay(), amount: EARN.login, reason: 'Daily login' }];
    stats.posted.forEach(v => rewards.push({ key: 'upload_' + v.id, amount: EARN.upload, reason: `Posted "${cleanTitle(v.title)}"` }));
    for (let n = 1; n <= Math.floor(stats.views / VIEWS_STEP); n++) rewards.push({ key: 'views_' + n, amount: EARN.views, reason: `Reached ${n * VIEWS_STEP} views` });
    for (let n = 1; n <= Math.floor(stats.subs / SUBS_STEP); n++) rewards.push({ key: 'subs_' + n, amount: EARN.subs, reason: `Reached ${n * SUBS_STEP} subscribers` });
    const paidAds = Object.keys(wallet.earned || {}).reduce((m, k) => {
      const n = /^ads_(\d+)$/.exec(k); return n ? Math.max(m, Number(n[1])) : m;
    }, 0);
    const newAds = stats.ads - paidAds;
    if (newAds > 0) rewards.push({ key: 'ads_' + stats.ads, amount: EARN.ad * newAds, reason: `${newAds} ad break${newAds === 1 ? '' : 's'} ran on your videos` });
    granted = grantInto(wallet, rewards);
    return granted.length ? wallet : undefined;
  });
  return { granted, balance: balanceOf(value), stats };
}

/** Once-a-day reward for sharing the site (the user confirms they shared). */
export async function shareReward(uid) {
  let granted = [];
  const { value } = await dbTransaction(walletPath(uid), (current) => {
    const wallet = current || {};
    granted = grantInto(wallet, [{ key: 'share_' + utcDay(), amount: EARN.share, reason: 'Shared PIXELTube' }]);
    return granted.length ? wallet : undefined;
  });
  return { granted, balance: balanceOf(value) };
}

/* ---------------- spending ---------------- */

async function ownVideo(uid, vid) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(vid || ''))) throw httpError('Pick one of your own videos');
  const v = await dbGet(`pixeltube/videos/${vid}`);
  if (!v || v.createdBy !== uid) throw httpError('Pick one of your own videos');
  return v;
}

/** Validate a purchase, then charge it and apply its effect in one guarded write. */
export async function spendCoins(uid, { item, vid, bytes, title } = {}) {
  let cost, detail, spendId = 's_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  let apply = () => {};
  const now = Date.now();

  if (item === 'storage50') {
    cost = PRICES.storage50; detail = 'Add-On: +50 GB upload allowance';
    apply = (w) => { w.addons = w.addons || {}; w.addons.storageBytes = (Number(w.addons.storageBytes) || 0) + 50 * GB; };
  } else if (item === 'downloads10') {
    cost = PRICES.downloads10; detail = 'Add-On: +10 GB downloads';
    apply = (w) => { w.addons = w.addons || {}; w.addons.downloadBytes = (Number(w.addons.downloadBytes) || 0) + 10 * GB; };
  } else if (item === 'boost' || item === 'videoad') {
    const v = await ownVideo(uid, vid);
    if (item === 'videoad' && v.srcBackend === 'youtube') throw httpError('YouTube embeds can\'t run as ads — pick an uploaded video');
    cost = PRICES[item];
    detail = item === 'boost' ? `Boosted "${cleanTitle(v.title)}" for 7 days` : `Ran "${cleanTitle(v.title)}" as an ad for 7 days`;
    const node = item === 'boost' ? 'boosts' : 'videoAds';
    apply = (w) => { w[node] = w[node] || {}; w[node][vid] = Math.max(now, Number(w[node][vid]) || 0) + PROMO_MS; };
  } else if (item === 'overage') {
    const size = Number(bytes) || 0;
    if (size <= 0 || size > 1000 * GB) throw httpError('Invalid upload size');
    const gb = Math.max(1, Math.ceil(size / GB));
    cost = gb * OVERAGE_COINS_PER_GB;
    detail = `Uploaded past allowance: +${gb} GB for "${cleanTitle(title)}"`;
    apply = (w) => { w.addons = w.addons || {}; w.addons.storageBytes = (Number(w.addons.storageBytes) || 0) + gb * GB; };
  } else if (item === 'embed') {
    // Paid before the embed is published: the database rules only let a
    // YouTube video be created when spent/embed_<vid> exists.
    if (!/^v_[a-z0-9]{4,16}$/.test(String(vid || ''))) throw httpError('Invalid video id');
    if (await dbGet(`pixeltube/videos/${vid}`)) throw httpError('That video already exists');
    cost = PRICES.embed; detail = `Embedded "${cleanTitle(title)}"`; spendId = 'embed_' + vid;
  } else {
    throw httpError('Unknown item');
  }

  const { value } = await dbTransaction(walletPath(uid), (current) => {
    const wallet = current || {};
    if (wallet.spent?.[spendId]) throw httpError('Already paid');
    const have = balanceOf(wallet);
    if (have < cost) throw httpError(`You need ${cost} Pixelated Coins — you have ${have}.`, 402);
    wallet.spent = wallet.spent || {};
    wallet.spent[spendId] = { amount: cost, item, detail, at: now };
    apply(wallet);
    return wallet;
  });
  return { ok: true, cost, balance: balanceOf(value), addons: value.addons || {} };
}

/** Give an embed payment back when publishing failed (the video never appeared). */
export async function refundEmbed(uid, vid) {
  if (!/^v_[a-z0-9]{4,16}$/.test(String(vid || ''))) throw httpError('Invalid video id');
  if (await dbGet(`pixeltube/videos/${vid}`)) throw httpError('That video was published — no refund');
  const { committed, value } = await dbTransaction(walletPath(uid), (current) => {
    const paid = current?.spent?.['embed_' + vid];
    if (!paid || Date.now() - (Number(paid.at) || 0) > 15 * 60 * 1000) return undefined;
    delete current.spent['embed_' + vid];
    return current;
  });
  return { ok: committed, balance: balanceOf(value) };
}
