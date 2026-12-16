import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getDatabase, ref, onValue, get, set, remove, update, runTransaction, push, increment, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import {
  getAuth, signInWithCustomToken, onAuthStateChanged, signOut as firebaseSignOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { apiBase } from './env.js';
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import {
  $, $$, esc, fmt, fmtBytes, timeAgo, initial,
  avatarHTML, thumbHTML, captureThumbnailFromFile, resizeImageFile,
  parseDuration, getSearchHistory, pushSearchHistory, clearSearchHistory,
  hasSearchHistory
} from './helpers.js';

import * as storage from './storage.js?v=108';
import { promptCreateChannel, promptEditChannel } from './channel.js?v=2';
import {
  offlineDownloads, isOfflineDownloaded, saveOfflineVideo,
  removeOfflineVideo, offlinePlaybackSource, clearOfflinePlaybackUrls,
  setOfflineBonusBytes, offlineLimitBytes
} from './offline.js?v=2';
import {
  initCoins, reconcileCoins, addonBytes, boostedVideos, balance as coinBalance,
  viewAddons, viewTransactions, handleCoinsClick, overageQuote, buyOverage, payForEmbed, EMBED_COST, COIN_NAME,
  activeVideoAds, recordAdImpression, refundEmbed
} from './coins.js?v=5';

import {
  promptReportVideo, promptGuidelines,
  canCurrentUserUpload, hasAcceptedGuidelines,
  suspendChannel, unsuspendChannel, isUserSuspended, isChannelSuspended, getChannelSuspensionInfo,
  viewAdmin, isAdminUser, viewModerationInbox
} from './sec.js?v=33';

import { viewStudio } from './studio.js';
import { viewPrivacy, viewTerms, viewGuidelines } from './legal.js?v=2';
import { viewGame, initGame } from './game.js?v=2';
import { initSupport } from './ai.js?v=102';
import './apps.js?v=104';
import { viewEmbed, initEmbed, hasEmbed } from './embeds.js?v=1';
import { getAdConfig, bindAdminAds, parseAdSource, pickAdSource, applyRemoteAdConfig, setAdConfigPublisher } from './ads.js?v=5';
import {
  FIREBASE_PRIMARY,
  FIREBASE_BACKUP,
  FIREBASE_STATS,
  FIREBASE_DATASET02,
  FIREBASE_DATASET03,
  SUPABASE_PRIMARY,
  RTDB_FALLBACK_ORDER,
  FIREBASE_DATASET02_DB,
  FIREBASE_DATASET03_DB
} from './firebase-configs.js';


const MAX_LONG_BYTES   = storage.MAX_LONG_UPLOAD_BYTES;
const MAX_MINI_BYTES   = storage.MAX_MINI_UPLOAD_BYTES;
const BASE_UPLOAD_BYTES   = storage.BASE_UPLOAD_BYTES;
const VERIFIED_UPLOAD_BYTES = storage.VERIFIED_UPLOAD_BYTES;
const uploadLimitBytes = storage.uploadLimitBytes;
const MAX_LONG_SECONDS = 60 * 60;
const MAX_MINI_SECONDS = 5 * 60;
const MAX_EXTRA_CHANNELS = 5;

let supaPrimary = null;
try {
  supaPrimary = createClient(SUPABASE_PRIMARY.url, SUPABASE_PRIMARY.key, { auth: { persistSession: false } });
} catch (e) { console.warn('[main.js] Supabase init failed:', e); }

/* ============================================================
   PIXLECT AUTH
   ============================================================ */
const PIXLECT = {
  AUTH_URL: 'https://www.account.pixlect-studios.com/index.html',
  ORIGIN:   'https://www.account.pixlect-studios.com',
  APP:      'PIXELTube',
  user:     null
};

const PIXLECT_TRUSTED_ORIGINS = [
  'https://www.account.pixlect-studios.com',
  'https://account.pixlect-studios.com',
  'https://accounts.pixlect-studios.com',
  'http://localhost:8080',
  'http://localhost:3000',
  'http://127.0.0.1:8080',
  'http://127.0.0.1:3000'
];

// The old js/login.js kept its own copy of the user; it is no longer loaded.
try { localStorage.removeItem('pixeltube:pixlect_user'); } catch (_) {}

try {
  const raw = localStorage.getItem('pixeltube_pixlect');
  if (raw) PIXLECT.user = JSON.parse(raw);
} catch (_) {}

/* ============================================================
   ADMINS
   ============================================================ */
const ADMIN_USERNAMES = ['admin14', 'DASHORTSGOD', 'aaraiz.adnan2020', 'tope.gaming14'];
const ADMIN_UIDS      = ['dSs1Y55uKrcCeaXYLOqI2yco4HL2', 'SqQBVRd7A1aVxllN5XxKbLVGprw1', '67f9CRKuPAUk0dMpAz3TygtfQSW2', 'LnxFnPobLvap8n70EiFy35H2jOJ3', 'OqCW6v05RAQnPGb2gpA20cDSMTf1'];
const HARDCODED_ADMIN_UIDS = new Set(ADMIN_UIDS);

/* Ad Manager changes are written to the database so every browser plays them. */
setAdConfigPublisher(async (cfg) => {
  if (state.mode !== 'firebase' || !db) { toast('Ads not saved to the database — PIXELTube is in offline mode.'); return; }
  if (!isAdmin()) { toast('Ads not saved — only admins can change ads.'); return; }
  if (!fbAuth?.currentUser) { toast('Ads not saved — sign out and sign in again so the database knows you are an admin.'); return; }
  try {
    // Refresh the session token so a newly granted admin claim is used.
    await fbAuth.currentUser.getIdToken(true);
    await set(ref(db, 'pixeltube/adConfig'), JSON.parse(JSON.stringify(cfg)));
    toast('Ads saved to the database ✓');
  } catch (e) {
    console.warn('[main.js] ad config publish failed:', e);
    toast(/permission/i.test(e?.message || '')
      ? 'Ads not saved — the database refused it. Sign out and back in, then try again.'
      : 'Ads not saved to the database: ' + (e?.message || e));
  }
});

function isAdmin() {
  if (!PIXLECT.user) return false;
  if (ADMIN_USERNAMES.includes(PIXLECT.user.username)
      || ADMIN_UIDS.includes(PIXLECT.user.uid)) return true;
  // Database-promoted admins (pixeltube/admins/<uid> = { username, addedBy, addedAt })
  const uid = PIXLECT.user.uid;
  return !!(state.admins && (state.admins[uid] || state.admins['pl_' + uid]));
}

function getLocalUid() {
  let u = localStorage.getItem('pixeltube_uid');
  if (!u) {
    const rand = (crypto && crypto.randomUUID)
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
    u = 'u_' + rand + Date.now().toString(36).slice(-4);
    localStorage.setItem('pixeltube_uid', u);
  }
  return u;
}

function pixlectSignIn() {
  const w = 520, h = 640;
  const left = Math.max(0, window.screenX + (window.outerWidth  - w) / 2);
  const top  = Math.max(0, window.screenY + (window.outerHeight - h) / 2);
  const url = new URL(PIXLECT.AUTH_URL);
  url.searchParams.set('app', PIXLECT.APP);
  url.searchParams.set('mode', 'popup');
  url.searchParams.set('origin', location.origin);
  window.open(url.toString(), 'pixlect-auth',
    `width=${w},height=${h},left=${left},top=${top},popup=yes,resizable=yes,scrollbars=yes`);
}

function pixlectSignOut() {
  if (fbAuth) firebaseSignOut(fbAuth).catch(() => {});
  PIXLECT.user = null;
  localStorage.removeItem('pixeltube_pixlect');
  state.uid = getLocalUid();
  state.activeChannelId = null;
  state.myChannelIds = [];
  reloadUserScopedData();
  renderTopbar();
  renderSidebar();
  render(true);
  toast('Signed out');
}

async function persistPixlectProfile(uid, proposedName, explicitName = '') {
  const userPath = `pixeltube/users/pl_${uid}`;
  let savedProfile = null;
  let ownedChannel = null;

  if (state.mode === 'firebase' && db) {
    try {
      const profileSnap = await get(ref(db, `${userPath}/profile`));
      savedProfile = profileSnap.val();
      if (!savedProfile?.username) {
        const channelSnap = await get(ref(db, `pixeltube/channels/pl_${uid}`));
        const channel = channelSnap.val();
        if (channel?.ownerUid === uid) ownedChannel = channel;
      }
    } catch (e) {
      console.warn('[pixlect] profile lookup failed:', e?.message || e);
    }
  } else if (state.mode === 'local' && localDB) {
    const userData = localDB.users[`pl_${uid}`] || {};
    savedProfile = userData.profile;
    const channel = localDB.channels[`pl_${uid}`];
    if (channel?.ownerUid === uid) ownedChannel = channel;
  }

  const username = String(
    explicitName || savedProfile?.username || ownedChannel?.ownerUsername || proposedName || 'user'
  ).trim().slice(0, 60) || 'user';
  const profile = { username, updatedAt: Date.now() };

  if (state.mode === 'firebase' && db) {
    try { await set(ref(db, `${userPath}/profile`), profile); }
    catch (e) { console.warn('[pixlect] profile save failed:', e?.message || e); }
  } else if (state.mode === 'local' && localDB) {
    const userData = localDB.users[`pl_${uid}`] || (localDB.users[`pl_${uid}`] = {});
    userData.profile = profile;
    persistLocal();
  }
  return username;
}

async function handlePixlectMessage(d) {
  if (!d || typeof d !== 'object') return false;
  let user = null;
  if (d.type === 'PIXLECT_AUTH' && d.status === 'success' && d.user) user = d.user;
  else if (d.type === 'PIXLECT_AUTH_SUCCESS' && d.user) user = d.user;
  else if (d.source === 'pixlect' && d.user) user = d.user;
  else if (d.username && (d.uid || d.id)) user = { username: d.username, uid: d.uid || d.id, icon: d.icon };
  else if (d.payload && d.payload.user) user = d.payload.user;
  if (!user) return false;

  const clean = {
    username: String(user.username || user.name || (user.email ? user.email.split('@')[0] : 'user')),
    uid:      String(user.uid || user.id || ''),
    icon:     user.icon || { bg: '#38bdf8', emoji: '👤' }
  };
  if (!clean.uid) {
    console.warn('[pixlect] auth message had no uid:', d);
    return false;
  }

  /* The database only trusts a verified sign-in: the PIXLECT ID token is
     checked by our backend, which returns a token for the database. */
  if (state.mode !== 'local') {
    if (!d.idToken) { toast('Sign-in could not be verified — please try again.'); return false; }
    try {
      const res = await fetch(apiBase() + '/api/auth/firebase-token', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: d.idToken })
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok || !out.customToken) throw new Error(out.error || 'verification failed');
      if (!fbAuth) throw new Error('database not ready');
      const cred = await signInWithCustomToken(fbAuth, out.customToken);
      if (cred.user.uid !== clean.uid) throw new Error('account mismatch');
      const displayName = String(out.user?.displayName || '').trim();
      const popupName = clean.username !== out.user?.username ? clean.username : '';
      clean.username = await persistPixlectProfile(
        clean.uid,
        out.user?.username || clean.username,
        displayName || popupName
      );
    } catch (e) {
      console.warn('[pixlect] database sign-in failed:', e);
      toast('Sign-in failed: ' + (e?.message || e));
      return false;
    }
  }

  PIXLECT.user = clean;
  localStorage.setItem('pixeltube_pixlect', JSON.stringify(clean));
  state.uid = 'pl_' + clean.uid;

  reloadUserScopedData();
  ensurePrimaryChannel().then(() => {
    renderTopbar();
    renderSidebar();
    render(true);
  });
  statsLogEvent('signin', { username: clean.username });
  toast('Signed in as ' + clean.username + (isAdmin() ? ' (admin)' : ''));
  return true;
}

window.addEventListener('message', (ev) => {
  if (!PIXLECT_TRUSTED_ORIGINS.includes(ev.origin)) return;
  handlePixlectMessage(ev.data);
});

/* ============================================================
   STATE
   ============================================================ */
const state = {
  uid: PIXLECT.user ? ('pl_' + PIXLECT.user.uid) : getLocalUid(),
  mode: 'connecting',
  videos: {}, channels: {}, playlists: {}, subs: {}, likes: {}, dislikes: {},
  subscriberCounts: {},
  users: {}, reports: {}, comments: {}, audit: {}, admins: {}, coins: {}, adImpressions: {}, verifiedViews: {},
  search: '', route: ['home'],
  viewedThisSession: new Set(),
  myChannelIds: [],
  activeChannelId: null
};

let db = null;
let fbAuth = null;
let dbBackup = null;
let dbStats = null;
let localDB = null;
let lastData = null;
let commentsUnsub = null;

/* ============================================================
   DERIVED HELPERS
   ============================================================ */
const subsOf = cid => {
  const storedCount = state.subscriberCounts[cid];
  if (storedCount !== undefined && storedCount !== null) {
    const count = Number(storedCount);
    if (Number.isFinite(count) && count >= 0) return count;
  }
  const count = Number(state.channels[cid]?.subs);
  return Number.isFinite(count) && count >= 0 ? count : 0;
};
const likesOf    = vid => (state.videos[vid]?.likes) || 0;
const dislikesOf = vid => (state.videos[vid]?.dislikes) || 0;
const viewsOf    = vid => (state.videos[vid]?.views) || 0;
const isSubbed   = cid => !!state.subs[cid];
const isLiked    = vid => !!state.likes[vid];
const isDisliked = vid => !!state.dislikes[vid];
const chanOf     = vid => state.channels[state.videos[vid]?.channelId] || { name: 'Unknown', color: '#555' };

function videosSorted() {
  return Object.values(state.videos)
    .filter(v => !isChannelSuspended({ state }, v.channelId))
    .filter(v => !(v.moderation?.hidden || v.moderation?.restricted) || (PIXLECT.user && (v.createdBy === PIXLECT.user.uid || isAdmin())))
    .filter(v => !['pending', 'ignored', 'disapproved'].includes(String(v.reviewStatus || '').toLowerCase()) || (PIXLECT.user && (v.createdBy === PIXLECT.user.uid || isAdmin())))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}
const minisSorted = () => videosSorted().filter(v => v.kind === 'mini');
const longsSorted = () => videosSorted().filter(v => v.kind !== 'mini');

/* ============================================================
   UI UTIL
   ============================================================ */
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function setLoaderStatus(msg) {
  const s = document.getElementById('loaderStatus');
  if (s) s.textContent = msg;
}
function hideLoader() {
  state.booting = false;
  // boot.js owns the cinematic timeline + news; delegate when present.
  if (window.PIXELBoot && typeof window.PIXELBoot.appReady === 'function') {
    window.PIXELBoot.appReady();
    return;
  }
  const l = document.getElementById('loader');
  if (l) l.classList.add('hide');
}

function openModal(html) {
  const root = $('#modalRoot');
  if (!root) return;
  root.innerHTML = `<div class="modal-backdrop" data-modal-backdrop>
    <div class="modal-wrap"><div class="modal">${html}</div></div></div>`;
}
function closeModal() {
  const root = $('#modalRoot');
  if (root) root.innerHTML = '';
}
const TERMS_VERSION = '2026-12-11-search-activity';

function showUpdatedTermsConsent() {
  let acceptedVersion = '';
  try { acceptedVersion = localStorage.getItem('pixeltube_terms_accepted_version') || ''; } catch (_) {}
  if (acceptedVersion === TERMS_VERSION) return;

  const root = $('#modalRoot');
  if (!root) return;
  root.innerHTML = `<div class="modal-backdrop"><div class="modal-wrap">
    <section class="modal terms-consent" data-terms-consent role="dialog" aria-modal="true" aria-labelledby="termsConsentTitle">
      <h2 id="termsConsentTitle">Our Terms Of Service Has Updated</h2>
      <p class="lede">Review the updated Terms below. You must agree to continue using PIXELTube.</p>
      <div class="terms-consent-document">${viewTerms()}</div>
      <label class="terms-consent-check"><input type="checkbox" data-terms-consent-check> I have reviewed and agree to the Terms of Service.</label>
      <div class="form-actions"><button class="btn-primary" data-terms-consent-agree type="button" disabled>Review and Agree</button></div>
    </section>
  </div></div>`;

  const checkbox = root.querySelector('[data-terms-consent-check]');
  const agreeButton = root.querySelector('[data-terms-consent-agree]');
  checkbox?.addEventListener('change', () => { agreeButton.disabled = !checkbox.checked; });
  agreeButton?.addEventListener('click', () => {
    if (!checkbox?.checked) return;
    try { localStorage.setItem('pixeltube_terms_accepted_version', TERMS_VERSION); } catch (_) {}
    closeModal();
  });
}
document.addEventListener('click', (e) => {
  if (e.target.matches('[data-modal-backdrop]')) closeModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !document.querySelector('[data-terms-consent]')) closeModal();
});

/* ============================================================
   STATS
   ============================================================ */
let statsWritable = null;

async function statsRegisterView(vid) {
  if (!dbStats || statsWritable === false) return;
  try {
    await runTransaction(ref(dbStats, `pixeltube_stats/views/${vid}`), n => (Number(n) || 0) + 1);
    statsWritable = true;
  } catch (e) {
    if (String(e?.message || '').includes('permission_denied')) {
      statsWritable = false;
    }
  }
}

const subscriberCountsSeeded = new Set();

function watchSubscriberCounts() {
  if (!dbStats) return;
  onValue(ref(dbStats, 'pixeltube_stats/subscribers'), snap => {
    state.subscriberCounts = snap.val() || {};
    syncDynamic();
    reconcileCoins();
  }, error => {});
}

async function seedSubscriberCounts(channels) {
  if (!dbStats || statsWritable === false) return;
  await Promise.all(Object.values(channels || {}).map(async channel => {
    if (!channel?.id || subscriberCountsSeeded.has(channel.id)) return;
    if (statsWritable === false) return;
    subscriberCountsSeeded.add(channel.id);
    try {
      await runTransaction(ref(dbStats, `pixeltube_stats/subscribers/${channel.id}`), count => {
        if (count !== null) return count;
        const legacyCount = Number(channel.subs);
        return Number.isFinite(legacyCount) && legacyCount >= 0 ? legacyCount : 0;
      });
      statsWritable = true;
    } catch (error) {
      subscriberCountsSeeded.delete(channel.id);
      if (String(error?.message || '').includes('permission_denied')) {
        statsWritable = false;
      }
    }
  }));
}

async function statsAdjustSubscriberCount(cid, delta) {
  if (!dbStats || statsWritable === false) throw new Error('Stats unavailable');
  const legacyCount = Number(state.channels[cid]?.subs);
  const initialCount = Number.isFinite(legacyCount) && legacyCount >= 0 ? legacyCount : 0;
  await runTransaction(ref(dbStats, `pixeltube_stats/subscribers/${cid}`), count =>
    Math.max(0, (count === null ? initialCount : Number(count) || 0) + delta));
  statsWritable = true;
}

async function statsLogEvent(type, payload) {
  if (!dbStats || statsWritable === false) return;
  try {
    const day = new Date().toISOString().slice(0, 10);
    await push(ref(dbStats, `pixeltube_stats/events/${day}`), {
      type, ts: Date.now(), uid: PIXELTUBE_stats_uid(), ...payload
    });
    await runTransaction(ref(dbStats, `pixeltube_stats/daily/${day}/${type}`), n => (Number(n) || 0) + 1);
    statsWritable = true;
  } catch (e) {
    if (String(e?.message || '').includes('permission_denied')) {
      statsWritable = false;
    }
  }
}

function PIXELTUBE_stats_uid() { return PIXLECT.user?.uid || 'anon'; }

async function statsFetchTotals() {
  if (!dbStats) return { views: {}, daily: {}, events: 0 };
  try {
    const snap = await get(ref(dbStats, 'pixeltube_stats'));
    return snap.val() || { views: {}, daily: {}, events: 0 };
  } catch (e) { return { views: {}, daily: {}, events: 0 }; }
}

/* ============================================================
   CHANNEL HELPERS
   ============================================================ */
const primaryChannelId = () => PIXLECT.user ? ('pl_' + PIXLECT.user.uid) : null;

function myChannels() {
  return state.myChannelIds.map(id => state.channels[id]).filter(Boolean);
}
function myChannel() {
  if (state.activeChannelId && state.channels[state.activeChannelId]) {
    return state.channels[state.activeChannelId];
  }
  const p = primaryChannelId();
  return p && state.channels[p] ? state.channels[p] : null;
}
const myChannelId = () => myChannel()?.id || null;
const hasChannel = () => myChannels().length > 0;

function extraChannelCount() {
  const p = primaryChannelId();
  return state.myChannelIds.filter(id => id !== p).length;
}
function canCreateExtra() { return extraChannelCount() < MAX_EXTRA_CHANNELS; }

async function ensurePrimaryChannel() {
  if (!PIXLECT.user) return;
  const p = primaryChannelId();
  if (!state.channels[p]) {
    await saveChannel(p, {
      name: PIXLECT.user.username,
      handle: '@' + PIXLECT.user.username,
      color: PIXLECT.user.icon?.bg || '#38bdf8',
      avatar: '',
      banner: ''
    });
  }
  await addChannelToIndex(p);
  if (!state.activeChannelId) await setActiveChannel(p);
}

async function addChannelToIndex(cid) {
  if (!PIXLECT.user) return;
  if (state.mode === 'firebase' && db) {
    try { await set(ref(db, `pixeltube/users/${state.uid}/channels/${cid}`), true); }
    catch (e) {}
  } else if (state.mode === 'local' && localDB) {
    const u = localDB.users[state.uid] || (localDB.users[state.uid] = {});
    u.channels = u.channels || {};
    u.channels[cid] = true;
    persistLocal();
    applyData(localDB);
  }
}

async function setActiveChannel(cid) {
  state.activeChannelId = cid;
  if (state.mode === 'firebase' && db) {
    try { await set(ref(db, `pixeltube/users/${state.uid}/activeChannel`), cid); }
    catch (e) {}
  } else if (state.mode === 'local' && localDB) {
    const u = localDB.users[state.uid] || (localDB.users[state.uid] = {});
    u.activeChannel = cid;
    persistLocal();
  }
}

async function saveChannel(cid, data) {
  const existing = state.channels[cid] || {};

  /* Uniqueness guard: no two channels may share the same name or handle.
     Compare case/space-insensitively and exclude the channel being saved
     (so editing a channel keeps its own name/handle). */
  const norm = v => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const newName = norm(data.name || existing.name);
  const newHandle = norm(data.handle || existing.handle);
  const conflict = Object.entries(state.channels || {}).find(([id, c]) =>
    c && id !== cid && c.id !== cid && (
      (newName && norm(c.name) === newName) ||
      (newHandle && newHandle !== '@' && norm(c.handle) === newHandle)
    ));
  if (conflict) {
    const c = conflict[1];
    throw new Error(newName && norm(c.name) === newName
      ? `The channel name "${c.name}" is already taken. Choose a different name.`
      : `The handle "${c.handle}" is already taken. Choose a different handle.`);
  }

  const ch = {
    id: cid,
    name: data.name || existing.name || PIXLECT.user.username,
    handle: data.handle || existing.handle || ('@' + PIXLECT.user.username),
    color: data.color || existing.color || (PIXLECT.user.icon?.bg || '#38bdf8'),
    avatar: data.avatar !== undefined ? data.avatar : (existing.avatar || ''),
    banner: data.banner !== undefined ? data.banner : (existing.banner || ''),
    donateLinks: data.donateLinks !== undefined ? data.donateLinks : (existing.donateLinks || null),
    ownerUid: PIXLECT.user.uid,
    ownerUsername: PIXLECT.user.username,
    createdAt: existing.createdAt || Date.now()
  };
  
  if (state.mode === 'firebase' && db) {
    try { 
      console.log('[DEBUG] Attempting to save channel...', cid);
      // Merge so admin-set fields (verified, moderation, inbox) survive an edit.
      const savePromise = set(ref(db, `pixeltube/channels/${cid}`), { ...existing, ...ch });
      const timeoutPromise = new Promise((_, reject) => 
        setTimeout(() => reject(new Error('Firebase timeout: Your Database Rules are blocking the write.')), 5000)
      );
      await Promise.race([savePromise, timeoutPromise]);
      console.log('[DEBUG] ✅ Channel saved successfully!');
    }
    catch (e) { 
      console.error('[DEBUG] ❌ FIREBASE REJECTED THE WRITE:', e);
      toast('Could not save channel: ' + (e?.message || e)); 
      throw e; 
    }
  } else if (state.mode === 'local' && localDB) {
    localDB.channels[cid] = { ...existing, ...ch };
    persistLocal();
    applyData(localDB);
  }
}

async function createExtraChannel(data) {
  if (!PIXLECT.user) { toast('Sign in to create channels'); pixlectSignIn(); return null; }
  if (!canCreateExtra()) {
    toast(`You've reached the limit of ${MAX_EXTRA_CHANNELS} extra channels.`);
    return null;
  }
  const cid = 'c_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  try {
    await saveChannel(cid, data);
  } catch (e) {
    toast(e?.message || 'Could not create channel');
    return null;
  }
  await addChannelToIndex(cid);
  await setActiveChannel(cid);
  renderTopbar();
  renderSidebar();
  render(true);
  toast('Channel created 🎉');
  statsLogEvent('channel_create', { cid });
  return cid;
}

async function deleteChannel(cid) {
  if (!PIXLECT.user) return false;
  if (cid === primaryChannelId()) { toast('Your primary channel can\'t be deleted.'); return false; }
  const videos = Object.values(state.videos).filter(v => v.channelId === cid);
  if (videos.length) {
    toast(`This channel has ${videos.length} video${videos.length === 1 ? '' : 's'}. Delete or move them first.`);
    return false;
  }
  if (state.mode === 'firebase' && db) {
    try {
      await remove(ref(db, `pixeltube/channels/${cid}`));
      await remove(ref(db, `pixeltube/users/${state.uid}/channels/${cid}`));
      if (state.activeChannelId === cid) {
        const p = primaryChannelId();
        if (p && state.channels[p]) await setActiveChannel(p);
      }
    } catch (e) { toast('Could not delete channel'); return false; }
  } else if (state.mode === 'local' && localDB) {
    delete localDB.channels[cid];
    if (localDB.users[state.uid]?.channels) delete localDB.users[state.uid].channels[cid];
    if (state.activeChannelId === cid) state.activeChannelId = primaryChannelId();
    persistLocal();
    applyData(localDB);
  }
  toast('Channel deleted');
  statsLogEvent('channel_delete', { cid });
  return true;
}

/* ============================================================
   DATA LAYER
   ============================================================ */
async function boot() {
  state.booting = true;
  setLoaderStatus('Connecting to Firebase…');
  try {
    const app = initializeApp(FIREBASE_PRIMARY, 'primary');
    db = getDatabase(app);
    fbAuth = getAuth(app);
    await new Promise(resolve => { const stop = onAuthStateChanged(fbAuth, () => { stop(); resolve(); }); });
    if (PIXLECT.user && fbAuth.currentUser?.uid !== PIXLECT.user.uid) {
      // Signed in before verified sign-in existed (or the session ended): sign in again.
      PIXLECT.user = null;
      localStorage.removeItem('pixeltube_pixlect');
      state.uid = getLocalUid();
      setTimeout(() => toast('Please sign in again — PIXELTube now verifies your account.'), 1500);
    } else if (!PIXLECT.user && fbAuth.currentUser) {
      firebaseSignOut(fbAuth).catch(() => {});
    }

    try {
      const app2 = initializeApp(FIREBASE_BACKUP, 'backup');
      dbBackup = getDatabase(app2);
    } catch (e) { console.warn('[main.js] Backup Firebase init failed:', e); }

    try {
      const statsApp = initializeApp(FIREBASE_STATS, 'stats');
      dbStats = getDatabase(statsApp);
      watchSubscriberCounts();
      console.log('[main.js] Stats Firebase ready');
    } catch (e) { console.warn('[main.js] Stats Firebase init failed:', e); }

    state.mode = 'firebase';

    await new Promise((resolve) => {
      let done = false;
      let initialLoadTimer = null;
      /* Listen to each section instead of the whole 'pixeltube' node: that
         node also holds videoSrc (small videos stored as text, 40+ MB),
         which is fetched per video on demand and must never block the feed. */
      const NODES = ['videos', 'channels', 'playlists', 'users', 'reports', 'moderationAudit', 'audit',
        'admins', 'comments', 'adConfig', 'coins', 'adImpressions', 'verifiedViews'];
      const data = {};
      const loaded = new Set();
      let flushTimer = null;
      const flush = () => { flushTimer = null; applyData({ ...data }); setStatus(); };

      const showCachedView = () => {
        try {
          const raw = JSON.parse(localStorage.getItem('pixeltube_db') || 'null');
          if (raw && !lastData) applyData(raw);
        } catch (cacheError) {}
        hideLoader();
      };

      const finishInitialLoad = () => {
        if (done || loaded.size < NODES.length) return;
        done = true;
        if (initialLoadTimer) clearTimeout(initialLoadTimer);
        flush();
        setLoaderStatus('Loaded.');
        setTimeout(hideLoader, 100);
        resolve();
      };

      NODES.forEach(node => onValue(ref(db, 'pixeltube/' + node),
        snap => {
          if (snap.exists()) data[node] = snap.val(); else delete data[node];
          loaded.add(node);
          if (!done) { finishInitialLoad(); return; }
          // Batch bursts (several nodes changing together) into one render.
          if (!flushTimer) flushTimer = setTimeout(flush, 50);
        },
        err => {
          console.warn('[main.js] stream error on', node, err);
          loaded.add(node); // a section we can't read shouldn't hold up the rest
          if (!done && node === 'videos') {
            done = true;
            if (initialLoadTimer) clearTimeout(initialLoadTimer);
            setLoaderStatus('Using offline mode…');
            setTimeout(() => { bootLocal(); hideLoader(); }, 200);
            resolve();
            return;
          }
          finishInitialLoad();
        }
      ));

      initialLoadTimer = setTimeout(() => {
        if (!done) {
          done = true;
          setLoaderStatus('Still connecting — showing cached content…');
          showCachedView();
          resolve();
        }
      }, 5000);
    });

    setStatus();
    if (PIXLECT.user) {
      await migrateUserChannels();
      await ensurePrimaryChannel();
    }
  } catch (e) {
    console.warn('[main.js] Firebase unavailable → local mode.', e);
    setLoaderStatus('Offline mode.');
    bootLocal();
    setTimeout(hideLoader, 400);
  }
}

function bootLocal() {
  state.mode = 'local';
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem('pixeltube_db') || 'null'); } catch (_) {}
  if (!raw) raw = { channels: {}, videos: {}, videoSrc: {}, users: {}, comments: {}, playlists: {}, reports: {} };
  localDB = raw;
  applyData(localDB);
  setStatus();
  hideLoader();
  if (PIXLECT.user) ensurePrimaryChannel();
}

function persistLocal() {
  try { localStorage.setItem('pixeltube_db', JSON.stringify(localDB)); } catch (_) {}
}

function applyData(d) {
  lastData = d;
  state.videos    = d.videos    || {};
  state.channels  = d.channels  || {};
  seedSubscriberCounts(state.channels);
  offlineDownloads().forEach(item => {
    if (!item.video?.id) return;
    if (!state.videos[item.video.id]) state.videos[item.video.id] = item.video;
    if (item.channel?.id && !state.channels[item.channel.id]) state.channels[item.channel.id] = item.channel;
  });
  state.playlists = d.playlists || {};
  state.users     = d.users     || {};
  state.reports   = d.reports   || {};
  state.audit     = d.moderationAudit || d.audit || {};
  state.admins    = d.admins     || state.admins || {};
  state.comments  = d.comments  || {};
  applyRemoteAdConfig(d.adConfig);
  state.coins     = d.coins     || {};
  state.adImpressions = d.adImpressions || {};
  state.verifiedViews = d.verifiedViews || {};
  refreshCreatorAds();
  const bonus = addonBytes();
  storage.setPlanBonusBytes(bonus.storage);
  setOfflineBonusBytes(bonus.downloads);
  const u = (d.users && d.users[state.uid]) || {};
  state.subs     = u.subs     || {};
  state.likes    = u.likes    || {};
  state.dislikes = u.dislikes || {};
  updateJoinedUserCount();

  const idx = u.channels || {};
  const ids = Object.keys(idx);
  const p = primaryChannelId();
  if (p && state.channels[p] && !ids.includes(p)) ids.unshift(p);
  state.myChannelIds = ids;

  const storedActive = u.activeChannel;
  if (storedActive && ids.includes(storedActive)) state.activeChannelId = storedActive;
  else if (p && ids.includes(p)) state.activeChannelId = p;
  else state.activeChannelId = ids[0] || null;

  renderSidebar();
  render();
  reconcileCoins();
}

function updateJoinedUserCount() {
  const counter = document.getElementById('joinedUserCount');
  if (!counter) return;
  if (state.mode !== 'firebase') {
    counter.textContent = 'Community count unavailable offline';
    return;
  }
  const joinedUsers = Object.keys(state.users).filter(uid => uid.startsWith('pl_') && uid.length > 3).length;
  counter.textContent = `${fmt(joinedUsers)} ${joinedUsers === 1 ? 'user' : 'users'} joined PIXELTube`;
}

async function migrateUserChannels() {
  if (!PIXLECT.user) return;
  const uid = state.uid;
  const p = primaryChannelId();
  if (!state.channels[p]) return;
  const u = state.users[uid] || {};
  const idx = u.channels || {};
  if (idx[p]) return;
  await addChannelToIndex(p);
  if (!u.activeChannel) await setActiveChannel(p);
}

function reloadUserScopedData() {
  if (state.mode === 'local' && localDB) applyData(localDB);
  else if (lastData) applyData(lastData);
}

function setStatus() {
  const p = $('#statusPill');
  if (!p) return;
  if (state.mode === 'firebase') { p.textContent = 'Realtime DB'; p.className = 'status-pill live'; }
  else if (state.mode === 'local') { p.textContent = 'Local mode'; p.className = 'status-pill local'; }
  else { p.textContent = 'connecting'; p.className = 'status-pill'; }
}

/* ============================================================
   ACTIONS
   ============================================================ */
async function toggleSub(cid) {
  if (!cid) return;
  if (!PIXLECT.user) { toast('Sign in with PIXLECT to subscribe'); pixlectSignIn(); return; }
  const on = isSubbed(cid), delta = on ? -1 : 1;
  if (state.mode === 'firebase') {
    try {
      const p = `pixeltube/users/${state.uid}/subs/${cid}`;
      if (on) await remove(ref(db, p)); else await set(ref(db, p), true);
      if (dbStats && statsWritable !== false) await statsAdjustSubscriberCount(cid, delta);
    } catch (e) { toast('Could not update subscription'); return; }
  } else {
    const u = localDB.users[state.uid] || (localDB.users[state.uid] = {});
    const s = u.subs || (u.subs = {});
    if (on) delete s[cid]; else s[cid] = true;
    const ch = localDB.channels[cid];
    if (ch) ch.subs = Math.max(0, (Number(ch.subs) || 0) + delta);
    persistLocal();
    applyData(localDB);
  }
  toast(on ? 'Unsubscribed' : 'Subscribed 🔔');
  statsLogEvent(on ? 'unsubscribe' : 'subscribe', { cid });
}

async function toggleLike(vid) {
  if (!vid) return;
  if (!PIXLECT.user) { toast('Sign in with PIXLECT to like'); pixlectSignIn(); return; }
  const on = isLiked(vid), delta = on ? -1 : 1;
  const wasDisliked = isDisliked(vid);

  if (state.mode === 'firebase') {
    try {
      const pLike    = `pixeltube/users/${state.uid}/likes/${vid}`;
      const pDislike = `pixeltube/users/${state.uid}/dislikes/${vid}`;
      if (on) await remove(ref(db, pLike)); else await set(ref(db, pLike), true);
      await runTransaction(ref(db, `pixeltube/videos/${vid}/likes`), n => Math.max(0, (Number(n) || 0) + delta));
      if (wasDisliked && !on) {
        await remove(ref(db, pDislike));
        await runTransaction(ref(db, `pixeltube/videos/${vid}/dislikes`), n => Math.max(0, (Number(n) || 0) - 1));
      }
    } catch (e) { toast('Could not update like'); }
  } else {
    const u = localDB.users[state.uid] || (localDB.users[state.uid] = {});
    const l = u.likes || (u.likes = {});
    const d = u.dislikes || (u.dislikes = {});
    if (on) delete l[vid]; else l[vid] = true;
    const v = localDB.videos[vid];
    if (v) {
      v.likes = Math.max(0, (Number(v.likes) || 0) + delta);
      if (wasDisliked && !on) { delete d[vid]; v.dislikes = Math.max(0, (Number(v.dislikes) || 0) - 1); }
    }
    persistLocal();
    applyData(localDB);
  }
  statsLogEvent(on ? 'unlike' : 'like', { vid });
}

async function toggleDislike(vid) {
  if (!vid) return;
  if (!PIXLECT.user) { toast('Sign in with PIXLECT to dislike'); pixlectSignIn(); return; }
  const on = isDisliked(vid), delta = on ? -1 : 1;
  const wasLiked = isLiked(vid);

  if (state.mode === 'firebase') {
    try {
      const pLike    = `pixeltube/users/${state.uid}/likes/${vid}`;
      const pDislike = `pixeltube/users/${state.uid}/dislikes/${vid}`;
      if (on) await remove(ref(db, pDislike)); else await set(ref(db, pDislike), true);
      await runTransaction(ref(db, `pixeltube/videos/${vid}/dislikes`), n => Math.max(0, (Number(n) || 0) + delta));
      if (wasLiked && !on) {
        await remove(ref(db, pLike));
        await runTransaction(ref(db, `pixeltube/videos/${vid}/likes`), n => Math.max(0, (Number(n) || 0) - 1));
      }
    } catch (e) { toast('Could not update dislike'); }
  } else {
    const u = localDB.users[state.uid] || (localDB.users[state.uid] = {});
    const l = u.likes || (u.likes = {});
    const d = u.dislikes || (u.dislikes = {});
    if (on) delete d[vid]; else d[vid] = true;
    const v = localDB.videos[vid];
    if (v) {
      v.dislikes = Math.max(0, (Number(v.dislikes) || 0) + delta);
      if (wasLiked && !on) { delete l[vid]; v.likes = Math.max(0, (Number(v.likes) || 0) - 1); }
    }
    persistLocal();
    applyData(localDB);
  }
  statsLogEvent(on ? 'undislike' : 'dislike', { vid });
}

async function registerView(vid) {
  if (!vid || state.viewedThisSession.has(vid)) return;
  state.viewedThisSession.add(vid);
  if (state.mode === 'firebase' && db) {
    try { await runTransaction(ref(db, `pixeltube/videos/${vid}/views`), n => (Number(n) || 0) + 1); } catch (e) {}
    const viewer = fbAuth?.currentUser?.uid;
    if (viewer && state.videos[vid]?.createdBy && state.videos[vid].createdBy !== viewer) {
      update(ref(db), {
        [`pixeltube/verifiedViews/${vid}`]: increment(1),
        [`pixeltube_private/viewStamps/${vid}/${viewer}`]: serverTimestamp()
      }).catch(() => {}); // refused inside the 30-minute window — expected
    }
  } else if (state.mode === 'local' && localDB) {
    const v = localDB.videos[vid];
    if (v) { v.views = (Number(v.views) || 0) + 1; persistLocal(); applyData(localDB); }
  }
  statsRegisterView(vid);
  statsLogEvent('view', { vid });
}

/* ============================================================
   VIDEO SOURCE & PLAYER
   ============================================================ */
function showPlaybackError(video, message) {
  const player = video.parentElement;
  if (!player) return;
  let loading = player.querySelector('.loading');
  if (!loading) {
    loading = document.createElement('div');
    loading.className = 'loading';
    player.append(loading);
  }
  loading.textContent = message;
}

function playbackErrorMessage(url) {
  if (location.protocol === 'file:' && /^https?:\/\/[^/]+\.b-cdn\.net(?:\/|$)/i.test(url)) {
    return 'Open PIXELTube from its website or a local web server to play this stream.';
  }
  return 'Unable to play video';
}

/* ---- Adaptive streaming helpers ---- */
function networkEstimateBps() {
  const c = navigator.connection;
  const mbps = Number(c?.downlink);
  return Number.isFinite(mbps) && mbps > 0 ? Math.round(mbps * 1e6) : 2e6;
}

/* Highest rendition (by height) allowed on the current connection; -1 = no cap. */
function applyNetworkCap(player) {
  const c = navigator.connection;
  const levels = player.levels || [];
  if (!levels.length) return;
  let maxHeight = Infinity;
  if (c?.saveData || c?.effectiveType === 'slow-2g' || c?.effectiveType === '2g') maxHeight = 240;
  else if (c?.effectiveType === '3g') maxHeight = 480;
  if (maxHeight === Infinity) { player.autoLevelCapping = -1; return; }
  let cap = 0;
  levels.forEach((l, i) => { if ((l.height || 0) <= maxHeight && (l.height || 0) >= (levels[cap].height || 0)) cap = i; });
  player.autoLevelCapping = cap;
}

/* Quality picker in the player controls: Auto (adapts to the connection) or a fixed rendition. */
function mountQualityMenu(video, player, Hls) {
  if (video.classList.contains('pt-ad-video')) return;
  const controls = video.closest('.player')?.querySelector('.player-controls');
  if (!controls || controls.querySelector('.pt-quality') || player.levels.length < 2) return;
  const sel = document.createElement('select');
  sel.className = 'pt-quality';
  sel.title = 'Quality';
  sel.setAttribute('aria-label', 'Video quality');
  const levels = player.levels.map((l, i) => ({ i, h: l.height || 0 })).sort((a, b) => b.h - a.h);
  sel.innerHTML = `<option value="-1">Auto</option>` + levels.map(l => `<option value="${l.i}">${l.h ? l.h + 'p' : 'Level ' + (l.i + 1)}</option>`).join('');
  const label = () => {
    const now = player.levels[player.currentLevel] || player.levels[player.nextLoadLevel];
    sel.options[0].textContent = player.autoLevelEnabled && now?.height ? `Auto (${now.height}p)` : 'Auto';
  };
  sel.addEventListener('change', () => { player.currentLevel = Number(sel.value); label(); });
  sel.addEventListener('click', (e) => e.stopPropagation());
  player.on(Hls.Events.LEVEL_SWITCHED, label);
  controls.insertBefore(sel, controls.querySelector('.fullscreen'));
  label();
}

async function attachPlaybackSource(video, url, isHls = false, opts = {}) {
  if (!isHls && !/\.m3u8(?:$|[?#])/i.test(url)) {
    video.src = url;
    return true;
  }

  let Hls = window.Hls;
  if (!Hls) {
    try { ({ default: Hls } = await import('https://cdn.jsdelivr.net/npm/hls.js@1.5.17/+esm')); }
    catch (error) { console.error('[main.js] could not load HLS.js:', error); }
  }

  if (Hls?.isSupported()) {
    /* Adaptive bitrate: hls.js measures real download speed and switches
       between Bunny's renditions on its own. The browser's network hint seeds
       the first guess, and slow / data-saver connections are capped. */
    const player = new Hls({
      capLevelToPlayerSize: true,
      startLevel: -1,
      abrEwmaDefaultEstimate: networkEstimateBps()
    });
    const onNetworkChange = () => { if (!video.isConnected) player.destroy(); else applyNetworkCap(player); };
    player.on(Hls.Events.MANIFEST_PARSED, () => {
      if (!player.levels.length) return;
      player.currentLevel = -1;
      applyNetworkCap(player);
      navigator.connection?.addEventListener?.('change', onNetworkChange);
      mountQualityMenu(video, player, Hls);
    });
    player.on(Hls.Events.DESTROYING, () => navigator.connection?.removeEventListener?.('change', onNetworkChange));
    player.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;
      console.error('[main.js] fatal HLS playback error:', data);
      player.destroy();
      if (opts.onFatal) { opts.onFatal(); return; }
      // hls.js uses XHR, which Bunny's CDN can block by CORS; a plain <video> MP4 needs no CORS.
      const mp4Fallback = url.replace(/playlist\.m3u8(?=$|[?#])/i, 'play_720p.mp4');
      if (mp4Fallback !== url && video.canPlayType('video/mp4')) {
        console.warn('[main.js] HLS failed; falling back to Bunny MP4 rendition');
        video.src = mp4Fallback;
        video.load();
        return;
      }
      showPlaybackError(video, playbackErrorMessage(url));
    });
    player.loadSource(url);
    player.attachMedia(video);
    return true;
  }

  if (video.canPlayType('application/vnd.apple.mpegurl') || video.canPlayType('application/x-mpegURL')) {
    video.src = url;
    return true;
  }

  const mp4Url = url.replace(/playlist\.m3u8(?=$|[?#])/i, 'play_720p.mp4');
  if (mp4Url !== url && video.canPlayType('video/mp4')) {
    console.warn('[main.js] HLS unavailable; falling back to Bunny MP4 rendition');
    video.src = mp4Url;
    return true;
  }

  showPlaybackError(video, 'This browser cannot play this video format');
  return false;
}

async function hydrateVideosInView(root) {
  const vids = $$('video[data-vid]', root || document);
  await Promise.all(vids.map(async (v) => {
    const vid = v.dataset.vid;
    if (v.dataset.hydrated === '1') return;
    v.dataset.hydrated = '1';
    try {
      let offlineSource = null;
      try { offlineSource = await offlinePlaybackSource(vid); } catch (error) {}
      const url = offlineSource?.url || await storage.resolvePlaybackUrl(CTX, vid);
      if (url) {
        v.addEventListener('error', () => showPlaybackError(v, playbackErrorMessage(url)), { once: true });
        const attached = await attachPlaybackSource(v, url, offlineSource?.isHls || false);
        const loading = v.parentElement.querySelector('.loading');
        if (loading && attached) loading.remove();
        initCustomPlayer(v);
      } else {
        const loading = v.parentElement.querySelector('.loading');
        if (loading) loading.textContent = 'Video source unavailable';
        v.remove();
      }
    } catch (e) {
      console.warn('[main.js] hydrate failed for', vid, e);
      const loading = v.parentElement.querySelector('.loading');
      if (loading) loading.textContent = 'Video source unavailable';
      v.remove();
    }
  }));
}

/* ============================================================
   YOUTUBE EMBEDS
   ============================================================ */
function youtubeIdFrom(input) {
  const raw = String(input || '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
  const m = raw.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : '';
}
function youtubeThumb(id) {
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : '';
}
function youtubeEmbedHTML(id, title) {
  return `<iframe class="yt-embed" src="https://www.youtube-nocookie.com/embed/${esc(id)}?rel=0&modestbranding=1" title="${esc(title || 'YouTube video')}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
}

/* ============================================================
   CREATE VIDEO
   ============================================================ */
async function createVideo(payload) {
  if (!PIXLECT.user) { toast('Sign in to upload'); pixlectSignIn(); return null; }
  const block = canCurrentUserUpload(CTX);
  if (block) { toast('You cannot upload right now.'); return null; }

  const ch = myChannel();
  if (!ch) { promptCreateChannel(CTX); return null; }

  const cid = ch.id;
  const vid = 'v_' + Math.random().toString(36).slice(2, 10);
  const kind = payload.kind === 'mini' ? 'mini' : 'long';

  let storedSrc = '';
  let srcBackend = 'url';

  try {
    if (payload.file) {
      const result = await storage.uploadVideo(CTX, payload.file, vid, kind);
      storedSrc = result.storedSrc;
      srcBackend = result.srcBackend;
    } else if (payload.src) {
      if (state.mode !== 'firebase') { toast(`Embedding needs an internet connection — it costs ${EMBED_COST} ${COIN_NAME}.`); return null; }
      if (coinBalance() < EMBED_COST) { toast(`Embedding a video costs ${EMBED_COST} ${COIN_NAME} — you have ${fmt(coinBalance())}.`); return null; }
      await payForEmbed(vid, payload.title);
      storedSrc = payload.src;
      srcBackend = 'youtube';
    } else {
      toast('No video source provided');
      return null;
    }
  } catch (e) {
    console.error('[main.js] upload failed:', e);
    toast('Upload failed: ' + (e?.message || e));
    return null;
  }

  const meta = {
    id: vid, title: payload.title, channelId: cid, kind,
    thumb: payload.thumb || (srcBackend === 'youtube' ? youtubeThumb(storedSrc) : ''), dur: payload.dur || '0:00',
    views: 0, likes: 0, dislikes: 0, desc: payload.desc || '',
    createdAt: Date.now(), createdBy: PIXLECT.user.uid, srcBackend,
    bytes: Number(payload.file?.size || 0),
    ...(srcBackend === 'youtube' ? { youtubeId: storedSrc } : {}),
    ...(String(ch.publishingMode || 'FREE').toUpperCase() === 'REVIEW' ? { reviewStatus: 'pending', reviewSubmittedAt: Date.now() } : {})
  };

  if (state.mode === 'firebase') {
    try {
      await set(ref(db, `pixeltube/videos/${vid}`), meta);
      if (srcBackend !== 'firebase' && srcBackend !== 'firebase-backup') {
        await set(ref(db, `pixeltube/videoSrc/${vid}`), storedSrc);
      }
      await storage.recordUsage(CTX, vid, payload.file?.size || 0, ch);
      statsLogEvent('upload', { vid, kind, channelId: cid });
      reconcileCoins(true); // pay the +10 posting reward now
      if (meta.reviewStatus === 'pending') toast('Upload saved privately and sent to the review queue.');
      return vid;
    } catch (e) {
      toast('Publish failed: ' + (e?.message || e));
      try { await remove(ref(db, `pixeltube/videos/${vid}`)); } catch (_) {}
      if (srcBackend === 'youtube') {
        try { await remove(ref(db, `pixeltube/videoSrc/${vid}`)); } catch (_) {}
        refundEmbed(vid);
      }
      return null;
    }
  } else {
    localDB.videos[vid] = meta;
    localDB.videoSrc = localDB.videoSrc || {};
    localDB.videoSrc[vid] = storedSrc;
    persistLocal(); applyData(localDB);
    statsLogEvent('upload', { vid, kind, channelId: cid });
    if (meta.reviewStatus === 'pending') toast('Upload saved privately and sent to the review queue.');
    return vid;
  }
}

async function deleteVideo(vid) {
  const v = state.videos[vid];
  if (!v) return;
  const isMine = PIXLECT.user && v.createdBy === PIXLECT.user.uid;
  if (!isMine && !isAdmin()) { toast('You don\'t have permission to delete this'); return; }
  if (state.mode === 'firebase' && db) {
    try {
      await storage.deleteVideoSource(CTX, vid);
      await remove(ref(db, `pixeltube/videos/${vid}`));
      await storage.removeUsage(CTX, vid, v.createdBy);
    } catch (e) { toast('Could not delete'); }
  } else if (localDB) {
    delete localDB.videos[vid];
    if (localDB.videoSrc) delete localDB.videoSrc[vid];
    persistLocal(); applyData(localDB);
  }
  statsLogEvent('video_delete', { vid });
}

/* ============================================================
   COMMENTS
   ============================================================ */
async function addComment(vid, text) {
  if (!PIXLECT.user) { toast('Sign in to comment'); pixlectSignIn(); return; }
  const cid = 'c_' + Math.random().toString(36).slice(2, 10);
  const comment = {
    uid: PIXLECT.user.uid, username: PIXLECT.user.username,
    icon: PIXLECT.user.icon || { bg: '#38bdf8', emoji: '👤' }, text, ts: Date.now()
  };
  if (state.mode === 'firebase') {
    try { await set(ref(db, `pixeltube/comments/${vid}/${cid}`), comment); } catch (e) { toast('Could not post comment'); }
  } else {
    const c = localDB.comments || (localDB.comments = {});
    const v = c[vid] || (c[vid] = {});
    v[cid] = comment;
    persistLocal(); renderComments(vid, v);
  }
  statsLogEvent('comment', { vid });
}

function subscribeComments(vid) {
  if (commentsUnsub) { commentsUnsub(); commentsUnsub = null; }
  const target = document.getElementById('commentList');
  if (!target) return;
  if (state.mode === 'firebase' && db) {
    commentsUnsub = onValue(ref(db, `pixeltube/comments/${vid}`), s => renderComments(vid, s.val() || {}), err => {});
  } else if (localDB) {
    renderComments(vid, (localDB.comments && localDB.comments[vid]) || {});
  }
}

function renderComments(vid, map) {
  const target = document.getElementById('commentList');
  if (!target) return;
  const list = Object.values(map).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  if (!list.length) { target.innerHTML = `<div class="no-comments">No comments yet. Be the first!</div>`; return; }
  target.innerHTML = list.map(c => `
    <div class="comment">
      ${c.icon?.avatar ? `<span class="pic"><img src="${esc(c.icon.avatar)}" alt=""></span>` : `<span class="pic" style="background:${esc(c.icon?.bg || '#38bdf8')}">${esc(c.icon?.emoji || '👤')}</span>`}
      <div class="body">
        <div class="meta"><b>${esc(c.username || 'user')}</b><span>${esc(timeAgo(c.ts || Date.now()))}</span></div>
        <div class="text">${esc(c.text)}</div>
      </div>
    </div>`).join('');
}

/* ============================================================
   PLAYLISTS
   ============================================================ */
function playlistsOfUser() {
  const out = [];
  for (const pl of Object.values(state.playlists)) {
    if (pl.ownerUid === PIXLECT.user?.uid) out.push(pl);
  }
  return out.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}

async function createPlaylist(name) {
  if (!PIXLECT.user) { toast('Sign in to create playlists'); pixlectSignIn(); return null; }
  const pid = 'pl_' + Math.random().toString(36).slice(2, 10);
  const now = Date.now();
  const pl = { id: pid, name: name.trim().slice(0, 80) || 'Untitled playlist', ownerUid: PIXLECT.user.uid, ownerName: PIXLECT.user.username, videoIds: {}, createdAt: now, updatedAt: now };
  if (state.mode === 'firebase' && db) {
    try { await set(ref(db, `pixeltube/playlists/${pid}`), pl); state.playlists[pid] = pl; return pid; }
    catch (e) { toast('Could not create playlist'); return null; }
  } else if (localDB) {
    localDB.playlists = localDB.playlists || {};
    localDB.playlists[pid] = pl;
    persistLocal(); applyData(localDB); return pid;
  }
  return null;
}

function ownsPlaylist(pl) {
  return !!(pl && PIXLECT.user && pl.ownerUid === PIXLECT.user.uid);
}

async function deletePlaylist(pid) {
  const pl = state.playlists[pid];
  if (!ownsPlaylist(pl)) { toast('You can only delete your own playlists'); return; }
  if (state.mode === 'firebase' && db) {
    try { await remove(ref(db, `pixeltube/playlists/${pid}`)); delete state.playlists[pid]; }
    catch (_) { toast('Could not delete playlist'); }
  } else if (localDB) {
    delete localDB.playlists[pid]; persistLocal(); applyData(localDB);
  }
}

async function addToPlaylist(pid, vid) {
  const pl = state.playlists[pid];
  if (!pl) { toast('Playlist not found'); return; }
  if (!ownsPlaylist(pl)) { toast('You can only edit your own playlists'); return; }
  const entry = { addedAt: Date.now() };
  if (state.mode === 'firebase' && db) {
    try {
      await set(ref(db, `pixeltube/playlists/${pid}/videoIds/${vid}`), entry);
      await update(ref(db, `pixeltube/playlists/${pid}`), { updatedAt: entry.addedAt });
      pl.videoIds = { ...(pl.videoIds || {}), [vid]: entry };
      pl.updatedAt = entry.addedAt;
    } catch (e) { toast('Could not add to playlist'); }
  } else if (localDB) {
    const local = localDB.playlists[pid];
    if (!local) return;
    local.videoIds = local.videoIds || {};
    local.videoIds[vid] = entry;
    local.updatedAt = entry.addedAt;
    persistLocal(); applyData(localDB);
  }
}

async function removeFromPlaylist(pid, vid) {
  const pl = state.playlists[pid];
  if (!pl) { toast('Playlist not found'); return; }
  if (!ownsPlaylist(pl)) { toast('You can only edit your own playlists'); return; }
  if (state.mode === 'firebase' && db) {
    try {
      await remove(ref(db, `pixeltube/playlists/${pid}/videoIds/${vid}`));
      await update(ref(db, `pixeltube/playlists/${pid}`), { updatedAt: Date.now() });
      if (pl.videoIds) delete pl.videoIds[vid];
    } catch (_) { toast('Could not remove from playlist'); }
  } else if (localDB) {
    const local = localDB.playlists[pid];
    if (!local) return;
    if (local.videoIds) delete local.videoIds[vid];
    local.updatedAt = Date.now();
    persistLocal(); applyData(localDB);
  }
}

function playlistVideos(pid) {
  const pl = state.playlists[pid];
  if (!pl) return [];
  return Object.entries(pl.videoIds || {})
    .map(([id, meta]) => ({ video: state.videos[id], addedAt: meta && typeof meta === 'object' ? Number(meta.addedAt) || 0 : 0 }))
    .filter(item => item.video)
    .sort((a, b) => a.addedAt - b.addedAt)
    .map(item => item.video);
}

/* ============================================================
   CTX
   ============================================================ */
const CTX = {
  state, PIXLECT, isAdmin,
  HARDCODED_ADMIN_UIDS,
  get db() { return db; },
  get dbBackup() { return dbBackup; },
  get dbStats() { return dbStats; },
  get localDB() { return localDB; },
  get supa() { return supaPrimary; },
  SUPABASE_BUCKET: 'PIXELTUBE_VIDEOS',

  subsOf, likesOf, dislikesOf, viewsOf, isSubbed, isLiked, isDisliked, chanOf,
  videosSorted, minisSorted, longsSorted,

  myChannelId, myChannel, hasChannel, myChannels, primaryChannelId,
  createExtraChannel, deleteChannel, setActiveChannel, saveChannel, addChannelToIndex,
  extraChannelCount, canCreateExtra, MAX_EXTRA_CHANNELS,

  toggleSub, toggleLike, toggleDislike, registerView, createVideo, deleteVideo,
  addComment,
  createPlaylist, deletePlaylist, addToPlaylist, removeFromPlaylist,
  playlistsOfUser, playlistVideos,

  pixlectSignIn, toast, openModal, closeModal,
  renderTopbar, renderSidebar, render,
  persistLocal, applyData, remove, ref, get, set, update, push, runTransaction, increment, serverTimestamp,
  get fbAuth() { return fbAuth; }, apiBase,

  hydrateVideosInView,
  statsLogEvent, statsRegisterView, statsFetchTotals,

  get route() { return state.route; }
};

window.__CTX = CTX;
initCoins(CTX);
window.__PIXLECT = PIXLECT;
window.__state = state;
window.__isAdmin = isAdmin;
window.__stats = { statsFetchTotals, statsLogEvent };
window.PIXELTubeToast = toast;

/* ============================================================
   CARD BUILDERS
   ============================================================ */
function cardHTML(v, opts) {
  const c = chanOf(v.id);
  const href = v.kind === 'mini' ? `#/mini/${esc(v.id)}` : `#/watch/${esc(v.id)}`;
  const boosted = opts && opts.boosted ? '<span class="boost-badge">⚡ Boosted</span>' : '';
  return `<a class="card${boosted ? ' boosted' : ''}" href="${href}"><div class="thumb">${thumbHTML(v)}${boosted}<span class="dur">${esc(v.dur)}</span></div><div class="info">${avatarHTML(c)}<div style="min-width:0"><h3>${esc(v.title)}</h3><div class="sub">${esc(c.name)} ${c.verified ? '<span class="admin-verified" title="Verified channel">✓</span>' : ''}</div><div class="sub">${fmt(v.views)} views · ${esc(timeAgo(v.createdAt))}</div></div></div></a>`;
}
function shortCardHTML(v) {
  const c = chanOf(v.id);
  return `<a class="short-card" href="#/mini/${esc(v.id)}"><div class="t">${thumbHTML(v)}<span class="badge">MINI</span><span class="views"><svg viewBox="0 0 24 24"><path d="M12 5c-7 0-10 7-10 7s3 7 10 7 10-7 10-7-3-7-10-7zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8z"/></svg>${fmt(v.views)}</span></div><h3>${esc(v.title)}</h3><div class="sub">${esc(c.name)} ${c.verified ? '<span class="admin-verified" title="Verified channel">✓</span>' : ''}</div></a>`;
}
/* Videos promoted with the Boosted Advertisement add-on, shown above Feed and Longs. */
function boostedShelf() {
  if (state.booting || (state.search && state.search.trim())) return '';
  const list = boostedVideos(videosSorted()).filter(v => v && v.kind !== 'mini').slice(0, 4);
  if (!list.length) return '';
  return `<section class="boost-shelf"><div class="page-head"><h2>⚡ Boosted</h2><p>Promoted by creators with ${COIN_NAME}</p></div><div class="grid">${list.map(v => cardHTML(v, { boosted: true })).join('')}</div></section>`;
}

function emptyState(icon, title, text, cta) {
  return `<div class="empty"><div class="big">${icon}</div><h2>${esc(title)}</h2><p>${text}</p>${cta || ''}</div>`;
}

CTX.cardHTML = cardHTML;
CTX.shortCardHTML = shortCardHTML;
CTX.emptyState = emptyState;

/* ============================================================
   TOPBAR
   ============================================================ */
function renderTopbar() {
  const slot = $('#authSlot');
  if (!slot) return;

  if (!PIXLECT.user) {
    slot.innerHTML = `<button class="signin-btn" id="pixlectSignIn" title="Sign in with PIXLECT" type="button"><svg class="pix" viewBox="0 0 24 24"><path d="M12 2 2 7v10l10 5 10-5V7zm0 2.3 7.5 3.7L12 11.7 4.5 8zM4 9.7l7.5 3.8v7.2L4 16.9zm16 0v7.2l-7.5 3.8v-7.2z"/></svg>Sign in</button>`;
    $('#pixlectSignIn').onclick = pixlectSignIn;
    return;
  }

  const u = PIXLECT.user;
  const ch = myChannel();
  const displayName = ch ? ch.name : u.username;
  const avHTML = ch && ch.avatar ? `<span class="pic"><img src="${esc(ch.avatar)}" alt=""></span>` : ch ? `<span class="pic" style="background:${esc(ch.color || '#38bdf8')}">${esc(initial(ch.name))}</span>` : `<span class="pic" style="background:${esc(u.icon?.bg || '#38bdf8')}">${esc(u.icon?.emoji || '👤')}</span>`;

  const channels = myChannels();
  const hasMulti = channels.length > 1;

  const channelListHTML = channels.length > 1 ? `
    <div class="sep"></div>
    <div style="padding:6px 12px 4px;font-size:11px;text-transform:uppercase;letter-spacing:.6px;color:var(--muted);font-weight:800">Your channels</div>
    ${channels.map(c => `<button data-action="switch-channel" data-cid="${esc(c.id)}" type="button" style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 12px;border-radius:9px;font-size:13px;font-weight:600;color:var(--text);${c.id === ch?.id ? 'background:var(--surface2)' : ''}">${c.avatar ? `<span style="width:22px;height:22px;border-radius:50%;overflow:hidden;flex:none"><img src="${esc(c.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover"></span>` : `<span style="width:22px;height:22px;border-radius:50%;background:${esc(c.color || '#38bdf8')};display:grid;place-items:center;font-size:11px;color:#0a0e1a;font-weight:900;flex:none">${esc(initial(c.name))}</span>`}<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.name)}</span>${c.id === ch?.id ? '<span style="color:var(--accent);font-size:11px;font-weight:800">✓</span>' : ''}</button>`).join('')}
    ${canCreateExtra() ? `<button id="menuAddChannel" type="button" style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 12px;border-radius:9px;font-size:13px;font-weight:600;color:var(--accent)"><svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z"/></svg>Add a channel (${extraChannelCount()}/${MAX_EXTRA_CHANNELS})</button>` : `<div style="padding:9px 12px;font-size:12px;color:var(--muted)">${MAX_EXTRA_CHANNELS} extra channels — limit reached.</div>`}
  ` : '';

  const channelBlock = ch
    ? `<button id="menuEditChannel" type="button"><svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75z"/></svg>Edit "${esc(ch.name)}"</button><a href="#/channel/${esc(ch.id)}" style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:10px 12px;border-radius:9px;font-size:13.5px;font-weight:600" id="menuViewChannel"><svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" opacity="0.8"><path d="M12 5c-7 0-10 7-10 7s3 7 10 7 10-7 10-7-3-7-10-7zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8z"/></svg>View this channel</a>`
    : `<button id="menuCreateChannel" type="button"><svg viewBox="0 0 24 24"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z"/></svg>Create PIXELChannel</button>`;

  const adminBadge = isAdmin() ? `<div style="display:flex;align-items:center;gap:8px;padding:10px 12px;font-size:11.5px;color:var(--warn);font-weight:800;letter-spacing:.6px"><svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M12 1l3 6 6 1-4.5 4.5L18 19l-6-3-6 3 1.5-6.5L3 8l6-1z"/></svg>ADMIN</div>` : '';

  const pendingReportCount = Object.values(state.reports || {}).filter(r => !['resolved', 'dismissed'].includes(String(r.status || 'pending').toLowerCase())).length;
  const pendingReviewCount = Object.values(state.videos || {}).filter(v => String(v.reviewStatus || '').toLowerCase() === 'pending').length;
  const moderationUnreadCount = Object.values(state.channels || {}).filter(c => c && c.ownerUid === u.uid).reduce((sum, c) => sum + Object.values(c.moderationInbox || {}).filter(t => { if (!t || t.closed) return false; const latest = Object.values(t.messages || {}).sort((a,b)=>(b.ts||0)-(a.ts||0))[0]; return latest && latest.senderRole === 'admin'; }).length, 0);
  const inboxLink = `<a class="moderation-inbox-nav" href="#/inbox" title="Messages from PIXELTube Admin">✉ Admin Messages ${moderationUnreadCount ? `<span>${moderationUnreadCount}</span>` : ''}</a>`;
  const cautionLink = isAdmin() ? `<a class="caution-nav-link" href="#/admin/dashboard" title="Open moderation dashboard" aria-label="Caution and reports"><span aria-hidden="true">⚠</span> Caution / Reports ${(pendingReportCount + pendingReviewCount) > 0 ? `<span class="caution-nav-count">${pendingReportCount + pendingReviewCount}</span>` : ''}</a>` : '';

  slot.innerHTML = `
    ${cautionLink}
    ${inboxLink}
    <button class="user-chip" id="userChip" type="button">${avHTML}<span class="nm">${esc(displayName)}</span></button>
    <div class="user-menu" id="userMenu">
      <div class="head">${avHTML}<div style="min-width:0"><strong>${esc(displayName)}</strong><small>@${esc(u.username)}${hasMulti ? ` · ${channels.length} channels` : (ch ? ' · PIXELChannel' : ' · No channel')}${isAdmin() ? ' · ADMIN' : ''}</small></div></div>
      ${channelBlock}
      <a href="#/inbox" style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:10px 12px;border-radius:9px;font-size:13.5px;font-weight:600" id="menuModerationInbox">✉ Admin Messages</a>
      ${channelListHTML}
      ${adminBadge}
      <div class="sep"></div>
      <button id="menuSignOut" type="button"><svg viewBox="0 0 24 24"><path d="M16 13v-2H7V8l-5 4 5 4v-3zM20 3h-8v2h8v14h-8v2h8a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z"/></svg>Sign out</button>
    </div>`;

  const chip = $('#userChip');
  const menu = $('#userMenu');
  if (chip && menu) chip.onclick = (e) => { e.stopPropagation(); menu.classList.toggle('open'); };

  const mc = document.getElementById('menuCreateChannel');
  if (mc) mc.onclick = () => { menu.classList.remove('open'); promptCreateChannel(CTX); };

  const me = document.getElementById('menuEditChannel');
  if (me) me.onclick = () => { menu.classList.remove('open'); promptEditChannel(CTX); };

  const mv = document.getElementById('menuViewChannel');
  if (mv) mv.onclick = () => menu.classList.remove('open');

  const ma = document.getElementById('menuAddChannel');
  if (ma) ma.onclick = () => { menu.classList.remove('open'); promptCreateExtraChannel(); };

  const so = $('#menuSignOut');
  if (so) so.onclick = () => { menu.classList.remove('open'); pixlectSignOut(); };

  if (!renderTopbar._closeBound) {
    document.addEventListener('click', (e) => {
      const openMenu = document.getElementById('topbarMenu');
      const btn = document.getElementById('menuBtn');
      if (openMenu && !openMenu.contains(e.target) && e.target !== btn && !btn?.contains(e.target)) {
        openMenu.classList.remove('open');
      }
    });
    renderTopbar._closeBound = true;
  }
}

/* ============================================================
   MODALS
   ============================================================ */
function promptCreateExtraChannel() {
  if (!PIXLECT.user) { pixlectSignIn(); return; }
  if (!canCreateExtra()) { toast(`You've reached the limit of ${MAX_EXTRA_CHANNELS} extra channels.`); return; }

  openModal(`
    <button class="close" type="button" onclick="document.getElementById('modalRoot').innerHTML=''"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M19 6.4L17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg></button>
    <h2>Add a channel</h2>
    <p class="lede">You've made <b>${extraChannelCount()}</b> of ${MAX_EXTRA_CHANNELS} extra channels.</p>
    <div class="avatar-preview"><div class="av" id="chAvPreview">N</div><div class="meta"><strong>New channel</strong><small>Extra channels are separate from your primary</small></div></div>
    <div class="field"><label for="chName">Channel name *</label><input id="chName" type="text" maxlength="60" placeholder="e.g. Pixel Gaming" /><div id="chNameHint" style="font-size:11.5px;margin-top:5px;color:var(--muted);display:none"></div></div>
    <div class="field"><label for="chHandle">Handle</label><input id="chHandle" type="text" maxlength="30" placeholder="@pixelgaming" /></div>
    <div class="form-actions"><button type="button" class="btn-secondary" onclick="document.getElementById('modalRoot').innerHTML=''">Cancel</button><button type="button" class="btn-primary" id="chCreateBtn">Create channel</button></div>
  `);

  let chAvData = '';
  const avPreview = document.getElementById('chAvPreview');
  const nameInput = document.getElementById('chName');
  const handleInput = document.getElementById('chHandle');

  nameInput.addEventListener('input', () => {
    if (!handleInput.dataset.touched) {
      const slug = nameInput.value.trim().toLowerCase().replace(/\s+/g, '').replace(/[^a-z0-9._-]/g, '');
      handleInput.value = slug ? ('@' + slug) : '';
    }
    avPreview.innerHTML = esc(initial(nameInput.value || 'N'));
    const n = nameInput.value.trim().toLowerCase().replace(/\s+/g, ' ');
    const hint = document.getElementById('chNameHint');
    const hit = n && Object.values(state.channels || {}).find(c => c && String(c.name || '').trim().toLowerCase().replace(/\s+/g, ' ') === n);
    if (hit) {
      hint.style.display = '';
      hint.style.color = 'var(--accent)';
      hint.textContent = `⚠ "${hit.name}" is already taken — pick a different name.`;
    } else if (hint) hint.style.display = 'none';
  });
  handleInput.addEventListener('input', () => { handleInput.dataset.touched = '1'; });
  avPreview.innerHTML = esc(initial(nameInput.value || 'N'));

  document.getElementById('chCreateBtn').onclick = async () => {
    const name = nameInput.value.trim();
    const handle = handleInput.value.trim() || ('@' + name.toLowerCase().replace(/\s+/g, ''));
    if (!name) { toast('Channel name is required'); return; }
    const dupName = Object.values(state.channels || {}).find(c => c && String(c.name || '').trim().toLowerCase().replace(/\s+/g, ' ') === name.toLowerCase().replace(/\s+/g, ' '));
    if (dupName) { toast(`"${dupName.name}" is already taken — choose a different name.`); return; }
    const dupHandle = handle.trim() && Object.values(state.channels || {}).find(c => c && String(c.handle || '').trim().toLowerCase().replace(/\s+/g, ' ') === handle.toLowerCase().replace(/\s+/g, ' '));
    if (dupHandle) { toast(`The handle "${dupHandle.handle}" is already taken — choose a different handle.`); return; }
    try {
      const cid = await createExtraChannel({ name, handle, avatar: chAvData });
      if (cid) closeModal();
    } catch (e) {
      toast(e?.message || 'Could not create channel');
    }
  };
}

function promptSwitchChannel() {
  const channels = myChannels();
  if (channels.length < 2) return;

  openModal(`
    <button class="close" type="button" onclick="document.getElementById('modalRoot').innerHTML=''"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M19 6.4L17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg></button>
    <h2>Switch channel</h2>
    <p class="lede">Pick which channel you're uploading and managing as.</p>
    <div style="display:flex;flex-direction:column;gap:6px">
      ${channels.map(c => {
        const isActive = c.id === state.activeChannelId;
        return `<button data-action="switch-channel" data-cid="${esc(c.id)}" type="button" style="display:flex;align-items:center;gap:12px;width:100%;text-align:left;padding:12px;border-radius:12px;border:1px solid ${isActive ? 'var(--accent)' : 'var(--line)'};background:${isActive ? 'var(--surface2)' : 'var(--surface)'};transition:.15s;color:var(--text)">
          ${c.avatar ? `<span style="width:38px;height:38px;border-radius:50%;overflow:hidden;flex:none"><img src="${esc(c.avatar)}" alt="" style="width:100%;height:100%;object-fit:cover"></span>` : `<span style="width:38px;height:38px;border-radius:50%;background:${esc(c.color || '#38bdf8')};display:grid;place-items:center;font-weight:900;color:#0a0e1a;font-size:16px;flex:none">${esc(initial(c.name))}</span>`}
          <div style="flex:1;min-width:0"><strong style="display:block;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.name)}</strong><small style="color:var(--muted);font-size:11.5px">${esc(c.handle || '')} · ${fmt(subsOf(c.id))} subs</small></div>
          ${isActive ? '<span style="color:var(--accent);font-weight:800;font-size:12px">ACTIVE</span>' : ''}
        </button>`;
      }).join('')}
    </div>
    <div class="form-actions" style="justify-content:flex-start;gap:10px">
      ${canCreateExtra() ? `<button type="button" class="btn-primary" id="chSwitchAdd" style="margin-right:auto">+ New channel</button>` : ''}
      <button type="button" class="btn-secondary" onclick="document.getElementById('modalRoot').innerHTML=''">Close</button>
    </div>
  `);

  const addBtn = document.getElementById('chSwitchAdd');
  if (addBtn) addBtn.onclick = () => { closeModal(); promptCreateExtraChannel(); };
}

/* ============================================================
   SIDEBAR
   ============================================================ */
const ICONS = {
  feed: '<svg viewBox="0 0 24 24"><path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h10v2H4z"/></svg>',
  longs: '<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4zm2 2v12h12V6zm3 2 6 4-6 4z"/></svg>',
  minis: '<svg viewBox="0 0 24 24"><path d="M13 2L4.5 13H11l-1 9L18.5 11H12z"/></svg>',
  subs: '<svg viewBox="0 0 24 24"><path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h10v2H4z"/><circle cx="18" cy="16" r="3"/></svg>',
  like: '<svg viewBox="0 0 24 24"><path d="M2 20h3V9H2zm19.8-9.4c0-.9-.7-1.6-1.6-1.6h-5l.8-3.9.03-.3c0-.3-.1-.6-.3-.8L14.9 3 9.4 8.6c-.3.2-.4.6-.4.9V18c0 .9.7 1.6 1.6 1.6h7.2c.7 0 1.2-.4 1.4-1l2.4-5.7c.1-.2.1-.4.1-.6z"/></svg>',
  create: '<svg viewBox="0 0 24 24"><path d="M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11z"/></svg>',
  game: '<svg viewBox="0 0 24 24"><path d="M7 7h10a5 5 0 0 1 4.9 6l-.9 3.6A2.6 2.6 0 0 1 16 18l-1.6-2H9.6L8 18a2.6 2.6 0 0 1-5-1.4L2.1 13A5 5 0 0 1 7 7zm1 3v2H6v2h2v2h2v-2h2v-2H8v-2H8zm7.5.5a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5zm2.5 2.5a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5z"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm3 5v2h10V8H7zm0 4v2h7v-2H7z"/></svg>',
  arcade: '<svg viewBox="0 0 24 24"><path d="M6 8h12a5 5 0 0 1 4.8 3.6l1 3.6A3 3 0 0 1 19 19l-2.4-2.3H7.4L5 19a3 3 0 0 1-5.8-3.8l1-3.6A5 5 0 0 1 6 8zm1 3v2H5v2h2v2h2v-2h2v-2H7v-2H7zm9.5.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm3 3a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5z"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 3a1 1 0 0 1 1 1v8.6l3.3-3.3 1.4 1.4-5.7 5.7-5.7-5.7 1.4-1.4L11 12.6V4a1 1 0 0 1 1-1zM4 19h16v2H4z"/></svg>'
};

function renderSidebar() {
  const [page] = state.route;
  const subIds = Object.keys(state.subs);
  const likeCount = Object.keys(state.likes).length;
  const channels = myChannels();
  const active = myChannel();
  const myPls = playlistsOfUser();

  const userBlock = PIXLECT.user ? `
    <div class="side-user">
      ${active ? (active.avatar ? `<span class="pic"><img src="${esc(active.avatar)}" alt=""></span>` : `<span class="pic" style="background:${esc(active.color || '#38bdf8')}">${esc(initial(active.name))}</span>`) : `<span class="pic" style="background:${esc(PIXLECT.user.icon?.bg || '#38bdf8')}">${esc(PIXLECT.user.icon?.emoji || '👤')}</span>`}
      <div class="t"><strong>${esc(active ? active.name : PIXLECT.user.username)}</strong><small>${active ? 'PIXELChannel' : 'No channel'}${isAdmin() ? ' · ADMIN' : ''}</small></div>
    </div>
    ${channels.length > 1 ? `<button class="btn-secondary" style="margin:8px 4px 0;width:calc(100% - 8px);font-size:12.5px;padding:8px 12px" id="sideSwitchChannel" type="button">🔄 Switch channel (${channels.length})</button>` : ''}
    ${!active && canCreateExtra() ? `<button class="btn-primary" style="margin:8px 4px 0;width:calc(100% - 8px)" id="sideCreateChannel" type="button">Create PIXELChannel</button>` : ''}
    ${active && canCreateExtra() ? `<button class="btn-secondary" style="margin:8px 4px 0;width:calc(100% - 8px);font-size:12.5px;padding:8px 12px" id="sideAddChannel" type="button">+ Add channel (${extraChannelCount()}/${MAX_EXTRA_CHANNELS})</button>` : ''}
  ` : `<div class="side-note">Not signed in.<br>Sign in to upload, like, and comment.</div>`;

  const sb = $('#sidebar');
  if (!sb) return;

  sb.innerHTML = `
    <a class="nav ${page === 'home' ? 'active' : ''}" href="#/">${ICONS.feed} Feed</a>
    <a class="nav ${page === 'longs' ? 'active' : ''}" href="#/longs">${ICONS.longs} Longs</a>
    <a class="nav ${page === 'minis' ? 'active' : ''}" href="#/minis">${ICONS.minis} Minis</a>
    <a class="nav ${page === 'subs' ? 'active' : ''}" href="#/subs">${ICONS.subs} Subscriptions <span class="count">${subIds.length || ''}</span></a>
    <a class="nav ${page === 'liked' ? 'active' : ''}" href="#/liked">${ICONS.like} Liked <span class="count">${likeCount || ''}</span></a>
    <a class="nav ${page === 'downloads' ? 'active' : ''}" href="#/downloads">↓ Downloads <span class="count">${offlineDownloads().length || ''}</span></a>
    ${!navigator.onLine ? `<a class="nav ${page === 'game' ? 'active' : ''}" href="#/game">${ICONS.game} Game <span class="count">NO WIFI</span></a>` : ''}
    <a class="nav ${page === 'addons' ? 'active' : ''}" href="#/addons" title="${COIN_NAME}"><span class="coin-ico" aria-hidden="true">◉</span> Add-Ons ${PIXLECT.user ? `<span class="count coin-count">${fmt(coinBalance())}</span>` : ''}</a>
    <a class="nav ${page === 'transactions' ? 'active' : ''}" href="#/transactions">⇄ Transactions</a>
    <a class="nav ${page === 'create' ? 'active' : ''}" href="#/create">${ICONS.create} Create</a>
    ${PIXLECT.user && active ? `<a class="nav ${page === 'studio' ? 'active' : ''}" href="#/studio">Studio</a>` : ''}
    ${isAdmin() ? `<a class="nav ${page === 'admin' ? 'active' : ''}" href="#/admin">Admin</a>` : ''}
    ${isAdmin() ? `<a class="nav ${page === 'database' ? 'active' : ''}" href="#/database">🗄️ Database</a>` : ''}
    <button class="nav nav-download" type="button" data-download-app">${ICONS.download} Download app</button>

    <h4>Community</h4>
    <a class="nav ${page === 'chat' ? 'active' : ''}" href="#/chat">${ICONS.chat} Community Chat</a>
    <a class="nav ${page === 'arcade' ? 'active' : ''}" href="#/arcade">${ICONS.arcade} Arcade</a>

    <h4>More Apps</h4>
    <a class="nav" href="https://www.flickhub.lovable.app" target="_blank" rel="noopener noreferrer">🎬 FlickHub</a>
    <a class="nav" href="https://www.point-tube.lovable.app" target="_blank" rel="noopener noreferrer">📹 Point Tube</a>

    <h4>Playlists</h4>
    ${myPls.length ? myPls.map(pl => `<a class="pl-row" href="#/playlist/${esc(pl.id)}"><span class="avatar sm" style="background:linear-gradient(135deg,var(--accent),var(--accent2));color:#fff">♪</span><span class="nm">${esc(pl.name)}</span></a>`).join('') : ''}
    <a class="pl-row" href="#/playlists" style="color:var(--muted);font-size:13px"><span class="avatar sm" style="background:var(--surface2);color:var(--muted)">+</span><span class="nm">${myPls.length ? 'Manage playlists' : 'Create a playlist'}</span></a>

    <h4>Subscriptions</h4>
    ${subIds.length ? subIds.map(cid => {
      const c = state.channels[cid];
      if (!c) return '';
      return `<a class="sub-row" href="#/channel/${esc(cid)}">${avatarHTML(c, 'sm')}<span class="nm">${esc(c.name)}</span></a>`;
    }).join('') : `<div class="side-note">No subscriptions yet.</div>`}

    <h4>Account</h4>
    ${userBlock}
  `;

  const sc = document.getElementById('sideCreateChannel');
  if (sc) sc.onclick = () => promptCreateChannel(CTX);

  const sa = document.getElementById('sideAddChannel');
  if (sa) sa.onclick = () => promptCreateExtraChannel();

  const ss = document.getElementById('sideSwitchChannel');
  if (ss) ss.onclick = () => promptSwitchChannel();
}

/* ============================================================
   ROUTER / RENDER
   ============================================================ */
let renderedKey = null;

function render(force = false) {
  const key = state.route.join('/');
  const sameRoute = key === renderedKey;
  /* Embeds are stateful too: re-rendering them would reload the iframe on
     every database update. The upload form holds the picked file and typed
     fields, so a database update must not rebuild it either. */
  const isStateful = !force && key === renderedKey &&
    (state.route[0] === 'watch' || state.route[0] === 'minis' || state.route[0] === 'mini' ||
     state.route[0] === 'game' || state.route[0] === 'create' ||
     (state.route[0] === 'admin' && state.route[1] === 'ads') || hasEmbed(state.route[0]));
  if (isStateful) { syncDynamic(); return; }
  renderedKey = key;

  const view = $('#view');
  if (!view) return;
  view.classList.toggle('snap', state.route[0] === 'minis');
  if (!sameRoute) view.scrollTop = 0;

  const [page, arg] = state.route;

  if      (page === 'home')      view.innerHTML = boostedShelf() + viewFeed(CTX);
  else if (page === 'longs')     view.innerHTML = boostedShelf() + viewLongs(CTX);
  else if (page === 'addons')    view.innerHTML = viewAddons();
  else if (page === 'transactions') view.innerHTML = viewTransactions();
  else if (page === 'minis')     { view.innerHTML = viewMinis(CTX); hydrateVideosInView(view); setupMinis(CTX); }
  else if (page === 'mini')      {
    view.innerHTML = viewMiniViewer(CTX, arg);
    setupMinis(CTX);
    hydrateVideosInView(view);
    requestAnimationFrame(() => {
      const el = document.getElementById('mini-' + arg);
      if (el) el.scrollIntoView({ block: 'start' });
    });
  }
  else if (page === 'subs')      view.innerHTML = viewSubs(CTX);
  else if (page === 'liked')     view.innerHTML = viewLiked(CTX);
  else if (page === 'downloads') view.innerHTML = viewDownloads(CTX);
  else if (page === 'create')    { view.innerHTML = viewCreate(); setupCreateForm(); }
  else if (page === 'watch')     { view.innerHTML = viewWatch(CTX, arg); subscribeComments(arg); setupCommentForm(CTX, arg); hydrateVideosInView(view); }
  else if (page === 'channel')   view.innerHTML = viewChannel(CTX, arg);
  else if (page === 'playlists') view.innerHTML = viewPlaylists(CTX);
  else if (page === 'playlist')  view.innerHTML = viewPlaylist(CTX);
  else if (page === 'admin')     { view.innerHTML = viewAdmin(CTX, arg || 'dashboard', state.route[2] || ''); if ((arg || 'dashboard') === 'ads') bindAdminAds(view, () => render(true)); }
  else if (page === 'inbox')     view.innerHTML = viewModerationInbox(CTX);
  else if (page === 'database')  view.innerHTML = viewDatabase(CTX);
  else if (page === 'studio')    {
    view.innerHTML = viewStudio(CTX, arg || 'dashboard');
    if (!arg || arg === 'dashboard') setupStudioStats();
  }
  else if (page === 'privacy')   view.innerHTML = viewPrivacy();
  else if (page === 'terms')     view.innerHTML = viewTerms();
  else if (page === 'guidelines')view.innerHTML = viewGuidelines();
  else if (page === 'game') {
    if (navigator.onLine) view.innerHTML = emptyState('📶', 'Game is offline only', 'PIXEL Runner appears only when you have no Wi-Fi/internet. Turn off connection to play.', `<a class="btn-ghost" href="#/">Back to Feed</a>`);
    else { view.innerHTML = viewGame(); initGame(view); }
  }
  else if (hasEmbed(page)) { view.innerHTML = viewEmbed(page); initEmbed(view); }
  else                           view.innerHTML = viewFeed(CTX);

  syncDynamic();
}

function syncDynamic() {
  $$('[data-dyn]').forEach(el => {
    const t = el.dataset.dyn;
    if (t === 'like') {
      const on = isLiked(el.dataset.video);
      el.classList.toggle('active', on);
      const lbl = el.querySelector('.lbl');
      if (lbl) lbl.textContent = fmt(likesOf(el.dataset.video));
    } else if (t === 'dislike') {
      const on = isDisliked(el.dataset.video);
      el.classList.toggle('active', on);
      const lbl = el.querySelector('.lbl');
      if (lbl) lbl.textContent = fmt(dislikesOf(el.dataset.video));
    } else if (t === 'sub') {
      const on = isSubbed(el.dataset.channel);
      el.classList.toggle('subbed', on);
      el.textContent = on ? 'Subscribed' : 'Subscribe';
    } else if (t === 'subcount') {
      el.textContent = fmt(subsOf(el.dataset.channel)) + ' subscribers';
    } else if (t === 'subcount-value') {
      el.textContent = fmt(subsOf(el.dataset.channel));
    } else if (t === 'subcount-label') {
      const count = subsOf(el.dataset.channel);
      el.textContent = `${fmt(count)} ${count === 1 ? 'subscriber' : 'subscribers'}`;
    } else if (t === 'views') {
      el.textContent = fmt(viewsOf(el.dataset.video)) + ' views';
    }
  });
  renderSidebar();
}

/* ============================================================
   STUDIO STATS
   ============================================================ */
async function setupStudioStats() {
  const totalEl = document.getElementById('studioStatsTotal');
  const dailyEl = document.getElementById('studioStatsDaily');
  if (!totalEl || !dbStats) return;

  const data = await statsFetchTotals();
  const total = Object.values(data.views || {}).reduce((s, n) => s + (Number(n) || 0), 0);
  totalEl.textContent = fmt(total);

  const days = Object.entries(data.daily || {}).sort().slice(-7).reverse();
  if (!days.length) {
    dailyEl.textContent = 'No activity yet today.';
    return;
  }
  dailyEl.innerHTML = days.map(([day, events]) => {
    const totalEvents = Object.values(events).reduce((s, n) => s + (Number(n) || 0), 0);
    return `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid var(--line)"><span>${esc(day)}</span><span><b>${totalEvents}</b> events</span></div>`;
  }).join('');
}

/* ============================================================
   FEED / SUBS / LIKED / PLAYLISTS / CHANNEL / WATCH / CREATE
   ============================================================ */
function viewFeed(ctx) {
  const { state, chanOf, videosSorted, cardHTML, shortCardHTML, emptyState, hasChannel, PIXLECT } = ctx;

  if (state.booting && !state.search) {
    return `<div style="padding:60px 24px; text-align:center;"><div class="support-spinner" style="width:48px;height:48px;margin:0 auto 16px;"></div><p style="color:var(--muted);font-size:14px;">Loading videos…</p></div>`;
  }

  if (state.search && state.search.trim()) {
    const q = state.search.trim().toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    const matches = (t) => t && tokens.every(tok => String(t).toLowerCase().includes(tok));
    const videos = videosSorted().filter(v => {
      const c = chanOf(v.id);
      return matches(v.title) || matches(v.desc) || matches(c.name);
    });
    const longs = videos.filter(v => v.kind !== 'mini');
    const minis = videos.filter(v => v.kind === 'mini');
    const channels = Object.values(state.channels).filter(c => matches(c.name) || matches(c.handle)).sort((a, b) => subsOf(b.id) - subsOf(a.id));

    if (!videos.length && !channels.length) return emptyState('🔍', `No results for "${state.search}"`, 'Try a different search term.', '');

    const channelsBlock = channels.length ? `<div class="page-head" style="padding-top:14px"><h2 style="font-size:16px;font-weight:800">Channels</h2><p>${channels.length} result${channels.length === 1 ? '' : 's'}</p></div><div class="chan-grid">${channels.map(c => `<a class="chan-card" href="#/channel/${esc(c.id)}">${avatarHTML(c, 'lg')}<div class="chan-card-info"><h3>${esc(c.name)} ${c.verified ? '<span class="admin-verified" title="Verified channel">✓</span>' : ''}</h3><div class="sub">${esc(c.handle || '')} · <span data-dyn="subcount-label" data-channel="${esc(c.id)}">${fmt(subsOf(c.id))} subscriber${subsOf(c.id) === 1 ? '' : 's'}</span></div></div></a>`).join('')}</div>` : '';
    const videosBlock = longs.length ? `<div class="page-head" style="padding-top:14px"><h2 style="font-size:16px;font-weight:800">Longs</h2><p>${longs.length} result${longs.length === 1 ? '' : 's'}</p></div><div class="grid">${longs.map(cardHTML).join('')}</div>` : '';
    const minisBlock = minis.length ? `<div class="page-head" style="padding-top:14px"><h2 style="font-size:16px;font-weight:800">Minis</h2><p>${minis.length} result${minis.length === 1 ? '' : 's'}</p></div><div class="shorts-grid">${minis.map(shortCardHTML).join('')}</div>` : '';

    return `<div class="page-head"><h1>Results for "${esc(state.search)}"</h1><p>${channels.length} channel${channels.length === 1 ? '' : 's'} · ${videos.length} video${videos.length === 1 ? '' : 's'}</p></div>${channelsBlock}${videosBlock}${minisBlock}`;
  }

  if (!hasSearchHistory()) {
    return `<div class="empty" style="padding:120px 24px"><div class="big" style="font-size:56px">🔍</div><h2 style="font-size:22px;margin-bottom:10px">Search To Find Videos Here</h2><p style="max-width:420px">The Feed is built from what you search for. Try searching for <b style="color:var(--text)">Minecraft</b>, <b style="color:var(--text)">music</b>, or <b style="color:var(--text)">vlog</b> — then come back here.</p></div>`;
  }

  const hist = getSearchHistory();
  const tokens = new Map();
  hist.forEach((h, i) => {
    const weight = Math.max(1, 20 - i);
    h.q.split(/\s+/).filter(Boolean).forEach(tok => { if (tok.length < 2) return; tokens.set(tok, (tokens.get(tok) || 0) + weight); });
  });

  const scored = videosSorted().filter(v => v.kind !== 'mini')
    .map(v => {
      const c = chanOf(v.id);
      let s = 0;
      tokens.forEach((w, tok) => {
        if ((v.title || '').toLowerCase().includes(tok)) s += 6 * w;
        if ((v.desc || '').toLowerCase().includes(tok))  s += 3 * w;
        if ((c.name || '').toLowerCase().includes(tok))  s += 4 * w;
      });
      return { v, s };
    }).filter(x => x.s > 0).sort((a, b) => b.s - a.s);

  if (!scored.length) {
    const latest = hist[0]?.q || '';
    return `<div class="empty" style="padding:120px 24px"><div class="big" style="font-size:56px">🎬</div><h2 style="font-size:22px;margin-bottom:10px">No videos match yet</h2><p style="max-width:420px">We found your recent search${latest ? ` for <b style="color:var(--text)">"${esc(latest)}"</b>` : ''}, but nobody has uploaded anything matching it yet.</p></div>`;
  }

  const longs = scored.slice(0, 40).map(x => x.v);
  return `<div class="page-head"><h1>Longs for you</h1><p>${longs.length} long-form video${longs.length === 1 ? '' : 's'} based on your searches</p></div>${longs.length ? `<div class="grid">${longs.map(cardHTML).join('')}</div>` : ''}`;
}

function viewLongs(ctx) {
  const { longsSorted, cardHTML, emptyState } = ctx;
  const all = longsSorted();
  if (!all.length) return emptyState('🎬', 'No Longs yet', 'Long-form videos will appear here.', '');
  /* Load only 10 so the page renders fast */
  const list = all.slice(0, 10);
  return `<div class="page-head"><h1>Longs</h1><p>${list.length} long-form video${list.length === 1 ? '' : 's'}</p></div><div class="grid">${list.map(cardHTML).join('')}</div>`;
}

function viewSubs(ctx) {
  const { state, videosSorted, cardHTML, shortCardHTML, emptyState, PIXLECT } = ctx;
  const ids = Object.keys(state.subs);
  if (!ids.length) {
    return emptyState('📺', 'No subscriptions yet', PIXLECT.user ? 'Subscribe to channels and their newest videos show up here.' : 'Sign in with PIXLECT to subscribe.', PIXLECT.user ? '' : `<button class="btn-primary" onclick="window.dispatchEvent(new Event('pixeltube:signin'))" type="button">Sign in with PIXLECT</button>`);
  }
  const list = videosSorted().filter(v => state.subs[v.channelId]);
  return `<div class="page-head"><h1>Subscriptions</h1><p>${ids.length} channel${ids.length === 1 ? '' : 's'} · ${list.length} video${list.length === 1 ? '' : 's'}</p></div>${list.length ? videoTypeSections(list, cardHTML, shortCardHTML) : emptyState('📭', 'Nothing new yet', 'Channels you subscribe to haven\'t uploaded anything.', '')}`;
}

function viewLiked(ctx) {
  const { state, videosSorted, cardHTML, shortCardHTML, emptyState, PIXLECT } = ctx;
  const ids = Object.keys(state.likes);
  if (!ids.length) {
    return emptyState('👍', 'No liked videos', PIXLECT.user ? 'Videos you like are saved here.' : 'Sign in with PIXLECT to save likes.', PIXLECT.user ? '' : `<button class="btn-primary" onclick="window.dispatchEvent(new Event('pixeltube:signin'))" type="button">Sign in with PIXLECT</button>`);
  }
  const list = videosSorted().filter(v => state.likes[v.id]);
  return `<div class="page-head"><h1>Liked videos</h1><p>${list.length} video${list.length === 1 ? '' : 's'}</p></div>${videoTypeSections(list, cardHTML, shortCardHTML)}`;
}

function viewDownloads(ctx) {
  const { emptyState, cardHTML } = ctx;
  const downloads = offlineDownloads();
  if (!downloads.length) return emptyState('⬇️', 'No offline downloads', 'Save a video from its watch page to view it offline.', '');
  return `<div class="page-head"><h1>Downloads</h1><p>${downloads.length} saved video${downloads.length === 1 ? '' : 's'} · ${Math.round(offlineLimitBytes() / storage.GB)} GB limit</p></div><div class="grid offline-grid">${downloads.map(item => { const video = item.video; if (!video?.id || !state.videos[video.id]) return ''; return `<div class="offline-item">${cardHTML(video)}<button class="pill" data-action="offline-remove" data-video="${esc(video.id)}" type="button">Remove download</button></div>`; }).join('')}</div>`;
}

function videoTypeSections(videos, cardHTML, shortCardHTML) {
  /* Load only 10 longs + 10 minis so sections stay fast */
  const longs = videos.filter(v => v.kind !== 'mini').slice(0, 10);
  const minis = videos.filter(v => v.kind === 'mini').slice(0, 10);
  return `${longs.length ? `<div class="page-head"><h2>Longs</h2><p>${longs.length} video${longs.length === 1 ? '' : 's'}</p></div><div class="grid">${longs.map(cardHTML).join('')}</div>` : ''}${minis.length ? `<section class="shorts-shelf"><div class="shelf-head"><div class="icon"><svg viewBox="0 0 24 24"><path d="M13 2L4.5 13 11 13l-1 9 8.5-11H12z"/></svg></div><h2>Minis</h2></div><div class="shorts-grid">${minis.map(shortCardHTML).join('')}</div></section>` : ''}`;
}

function viewPlaylists(ctx) {
  const { playlistsOfUser, playlistVideos, emptyState, PIXLECT } = ctx;
  if (!PIXLECT.user) return emptyState('🎵', 'Sign in to use playlists', 'Playlists let you group videos and watch them in sequence.', `<button class="btn-primary" onclick="window.dispatchEvent(new Event('pixeltube:signin'))" type="button">Sign in with PIXLECT</button>`);
  const pls = playlistsOfUser();
  return `<div class="page-head"><h1>Your playlists</h1><p>${pls.length} playlist${pls.length === 1 ? '' : 's'}</p><button class="btn-primary" id="newPlaylistBtn" type="button" style="margin-left:auto">+ New playlist</button></div>${pls.length ? `<div class="grid">${pls.map(pl => { const vids = playlistVideos(pl.id); return `<a class="card" href="#/playlist/${esc(pl.id)}"><div class="thumb" style="background:linear-gradient(135deg,var(--accent),var(--accent2));display:grid;place-items:center"><svg viewBox="0 0 24 24" width="52" height="52" fill="rgba(255,255,255,.9)"><path d="M3 6h13v2H3zm0 5h13v2H3zm0 5h9v2H3zm14-1v6l5-3z"/></svg><span class="dur">${vids.length} video${vids.length === 1 ? '' : 's'}</span></div><div class="info"><div style="min-width:0"><h3>${esc(pl.name)}</h3><div class="sub">${vids.length ? 'Updated ' + esc(timeAgo(pl.updatedAt || pl.createdAt)) : 'Empty playlist'}</div></div></div></a>`; }).join('')}</div>` : emptyState('🎵', 'No playlists yet', 'Create your first playlist to organize videos.', '')}`;
}

function viewDatabase(ctx) {
  const { state } = ctx;
  const videos = Object.values(state.videos || {});
  const channels = Object.values(state.channels || {});
  const users = Object.keys(state.users || {}).length;

  const byBackend = {};
  let firebaseCount = 0;
  let bunnyCount = 0;
  let under5Count = 0;
  let knownSizeCount = 0;
  let totalKnownBytes = 0;
  const FIVE_MB = 5 * 1024 * 1024;

  for (const v of videos) {
    const b = v.srcBackend || 'firebase';
    byBackend[b] = (byBackend[b] || 0) + 1;
    if (b === 'firebase' || b === 'firebase-backup' || b === 'rtdb02' || b === 'rtdb03') firebaseCount++;
    if (b === 'bunny') bunnyCount++;
    const size = Number(v.size || v.bytes || v.fileSize || 0);
    if (size > 0) {
      knownSizeCount++;
      totalKnownBytes += size;
      if (size <= FIVE_MB) under5Count++;
    }
  }

  const fmtBytes = (n) => {
    if (!n) return '0 B';
    const k = 1024;
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(n) / Math.log(k)), units.length - 1);
    const val = n / Math.pow(k, i);
    return `${val.toFixed(val >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
  };

  const backendRows = Object.entries(byBackend).sort((a, b) => b[1] - a[1]).map(([name, count]) => `
    <div style="display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--line,rgba(255,255,255,.08))">
      <span style="font-weight:600;text-transform:uppercase;letter-spacing:.04em;font-size:12px;color:var(--muted,#94a3b8)">${esc(name)}</span>
      <span style="font-weight:700">${count} video${count === 1 ? '' : 's'}</span>
    </div>`).join('');

  return `
    <div class="page-head">
      <h1>🗄️ Database</h1>
      <p>Storage stats and upload routing for PIXELTube.</p>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;margin:0 0 20px">
      <div style="background:var(--panel,#151a24);border:1px solid var(--line,rgba(255,255,255,.08));border-radius:16px;padding:20px">
        <div style="font-size:12px;color:var(--muted,#94a3b8);text-transform:uppercase;letter-spacing:.06em">Total Videos</div>
        <div style="font-size:32px;font-weight:800;margin-top:6px">${fmt(videos.length)}</div>
      </div>
      <div style="background:var(--panel,#151a24);border:1px solid var(--line,rgba(255,255,255,.08));border-radius:16px;padding:20px">
        <div style="font-size:12px;color:var(--muted,#94a3b8);text-transform:uppercase;letter-spacing:.06em">Channels</div>
        <div style="font-size:32px;font-weight:800;margin-top:6px">${fmt(channels.length)}</div>
      </div>
      <div style="background:var(--panel,#151a24);border:1px solid var(--line,rgba(255,255,255,.08));border-radius:16px;padding:20px">
        <div style="font-size:12px;color:var(--muted,#94a3b8);text-transform:uppercase;letter-spacing:.06em">Firebase Videos</div>
        <div style="font-size:32px;font-weight:800;margin-top:6px">${fmt(firebaseCount)}</div>
        <div style="font-size:12px;color:var(--muted,#94a3b8);margin-top:4px">Stored in Firebase/RTDB</div>
      </div>
      <div style="background:var(--panel,#151a24);border:1px solid var(--line,rgba(255,255,255,.08));border-radius:16px;padding:20px">
        <div style="font-size:12px;color:var(--muted,#94a3b8);text-transform:uppercase;letter-spacing:.06em">Bunny Videos</div>
        <div style="font-size:32px;font-weight:800;margin-top:6px">${fmt(bunnyCount)}</div>
        <div style="font-size:12px;color:var(--muted,#94a3b8);margin-top:4px">Stored on Bunny Stream</div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px">
      <div style="background:var(--panel,#151a24);border:1px solid var(--line,rgba(255,255,255,.08));border-radius:16px;padding:20px">
        <h2 style="margin:0 0 12px;font-size:18px">Upload Routing</h2>
        <div style="padding:12px 14px;border-radius:12px;background:rgba(34,197,94,.12);border:1px solid rgba(34,197,94,.25);margin-bottom:12px">
          <div style="font-weight:700;color:#22c55e;margin-bottom:4px">✅ Under 5 MB → Firebase</div>
          <div style="font-size:13px;color:var(--muted,#94a3b8)">All uploads under 5 MB are routed to Firebase/RTDB for storage.</div>
        </div>
        <div style="padding:12px 14px;border-radius:12px;background:rgba(59,130,246,.12);border:1px solid rgba(59,130,246,.25)">
          <div style="font-weight:700;color:#60a5fa;margin-bottom:4px">☁️ Over 5 MB → Bunny / Fallback</div>
          <div style="font-size:13px;color:var(--muted,#94a3b8)">Larger uploads use Bunny Stream when available, with Firebase fallback where configured.</div>
        </div>
        <div style="margin-top:14px;font-size:13px;color:var(--muted,#94a3b8)">
          <div>Known-size videos: <strong style="color:var(--text,#f8fafc)">${knownSizeCount}</strong></div>
          <div>Known-size under 5 MB: <strong style="color:var(--text,#f8fafc)">${under5Count}</strong></div>
          <div>Total known upload size: <strong style="color:var(--text,#f8fafc)">${fmtBytes(totalKnownBytes)}</strong></div>
        </div>
      </div>

      <div style="background:var(--panel,#151a24);border:1px solid var(--line,rgba(255,255,255,.08));border-radius:16px;padding:20px">
        <h2 style="margin:0 0 12px;font-size:18px">Backend Breakdown</h2>
        ${backendRows || '<div style="color:var(--muted,#94a3b8)">No videos found.</div>'}
        <div style="margin-top:14px;font-size:12px;color:var(--muted,#94a3b8)">Backends reflect <code>video.srcBackend</code> values in current app state.</div>
      </div>
    </div>
  `;
}

function viewPlaylist(ctx) {
  const { state, route, playlistVideos, chanOf, emptyState, PIXLECT } = ctx;
  const pid = route[1];
  const pl = state.playlists[pid];
  if (!pl) return emptyState('🚫', 'Playlist not found', '', `<a class="btn-ghost" href="#/playlists">Back to playlists</a>`);
  const vids = playlistVideos(pid);
  const isOwner = PIXLECT.user && pl.ownerUid === PIXLECT.user.uid;

  return `<div class="playlist-header"><div class="playlist-cover"><svg viewBox="0 0 24 24"><path d="M3 6h13v2H3zm0 5h13v2H3zm0 5h9v2H3zm14-1v6l5-3z"/></svg></div><div class="txt"><h1>${esc(pl.name)}</h1><div class="meta">${esc(pl.ownerName || 'user')} · ${vids.length} video${vids.length === 1 ? '' : 's'}</div></div>${isOwner ? `<button class="btn-secondary" id="plDeleteBtn" type="button" style="color:var(--accent)">Delete playlist</button>` : ''}</div>${vids.length ? `<div class="playlist-videos">${vids.map((v, i) => { const c = chanOf(v.id); const videoHref = v.kind === 'mini' ? `#/mini/${esc(v.id)}` : `#/watch/${esc(v.id)}`; return `<div class="pl-item" data-pl-item="${esc(v.id)}"><div class="idx">${i + 1}</div><a class="t" href="${videoHref}">${thumbHTML(v)}<span class="dur">${esc(v.dur)}</span></a><div class="info"><a href="${videoHref}"><h4>${esc(v.title)}</h4></a><div class="sub">${esc(c.name)} · ${fmt(v.views)} views</div></div>${isOwner ? `<button class="remove" data-action="pl-remove" data-pid="${esc(pid)}" data-vid="${esc(v.id)}" type="button">Remove</button>` : ''}</div>`; }).join('')}</div>` : emptyState('📭', 'This playlist is empty', isOwner ? 'Add videos from any watch page.' : '', '')}`;
}

function viewChannel(ctx, cid) {
  const { state, videosSorted, cardHTML, shortCardHTML, emptyState, subsOf, isSubbed, PIXLECT, myChannels } = ctx;
  const c = state.channels[cid];
  if (!c) return emptyState('🚫', 'Channel not found', '', `<a class="btn-ghost" href="#/">Go to Feed</a>`);

  const list = videosSorted().filter(v => v.channelId === cid);
  const longs = list.filter(v => v.kind !== 'mini');
  const minis = list.filter(v => v.kind === 'mini');
  const subbed = isSubbed(cid);
  const myIds = (myChannels() || []).map(x => x.id);
  const isMine = PIXLECT.user && c.ownerUid === PIXLECT.user.uid && myIds.includes(cid);
  const isActive = PIXLECT.user && state.activeChannelId === cid;
  const suspensionInfo = getChannelSuspensionInfo(ctx, cid);

  const bannerStyle = c.banner ? `background-image:url('${esc(c.banner)}')` : `background:linear-gradient(120deg,${esc(c.color || '#38bdf8')},#12121a 70%)`;

  const actions = isMine
    ? `<div style="display:flex;gap:8px;flex-wrap:wrap">${!isActive ? `<button class="btn-primary" id="makeActiveBtn" data-cid="${esc(cid)}" type="button" style="font-size:13px;padding:9px 16px">Set as active</button>` : ''}<button class="btn-secondary" id="editChBtn" type="button" style="font-size:13px;padding:9px 16px">Edit channel</button></div>`
    : `<button class="btn-sub ${subbed ? 'subbed' : ''}" data-action="sub" data-channel="${esc(cid)}" data-dyn="sub" type="button">${subbed ? 'Subscribed' : 'Subscribe'}</button>`;

  return `<div class="banner" style="${bannerStyle}"></div>${suspensionInfo ? (isMine ? `<div class="admin-note" role="status" style="margin:12px 0;padding:14px"><b>⚠ This channel is suspended until ${esc(new Date(suspensionInfo.expiresAt).toLocaleString())}.</b><br>Reason: ${esc(suspensionInfo.reason || 'Community Guidelines')}<br>Your other channels and main account are not suspended.</div>` : `<div class="admin-note" role="status" style="margin:12px 0;padding:14px"><b>This channel is temporarily unavailable due to a moderation action.</b></div>`) : ''}<div class="chan-head">${avatarHTML(c, 'lg')}<div class="txt"><h1>${esc(c.name)} ${c.verified ? '<span class="admin-verified" title="Verified channel">✓ Verified</span>' : ''}</h1><div class="meta">${esc(c.handle)} · <span data-dyn="subcount" data-channel="${esc(cid)}">${fmt(subsOf(cid))} subscribers</span> · ${list.length} video${list.length === 1 ? '' : 's'}</div></div>${actions}</div>${minis.length ? `<section class="shorts-shelf"><div class="shelf-head"><div class="icon"><svg viewBox="0 0 24 24"><path d="M13 2L4.5 13H11l-1 9L18.5 11H12z"/></svg></div><h2>Minis</h2></div><div class="shorts-grid">${minis.map(shortCardHTML).join('')}</div></section>` : ''}${longs.length ? `<div class="grid">${longs.map(cardHTML).join('')}</div>` : (minis.length ? '' : emptyState('📭', 'No videos on this channel yet', 'When they upload, they\'ll appear here.', ''))}${donateLinksHTML(c)}`;
}

/* Channel donate links (set in Edit channel). Only https links are shown. */
function donateLinksHTML(c) {
  const links = (Array.isArray(c?.donateLinks) ? c.donateLinks : Object.values(c?.donateLinks || {}))
    .filter(l => l && /^https:\/\/[^\s]+$/i.test(String(l.url || '')))
    .slice(0, 3);
  if (!links.length) return '';
  return `<section class="donate-links"><h2>💖 Support ${esc(c.name || 'this channel')}</h2><div class="donate-row">${links.map(l => `<a class="donate-btn" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer nofollow">${esc(String(l.label || 'Donate').slice(0, 40))} ↗</a>`).join('')}</div></section>`;
}

function viewWatch(ctx, vid) {
  const { state, chanOf, isLiked, isDisliked, isSubbed, subsOf, likesOf, dislikesOf, viewsOf, videosSorted, playlistsOfUser, emptyState, PIXLECT, myChannel, isAdmin } = ctx;
  const v = state.videos[vid];
  if (!v) return emptyState('🚫', 'Video not found', 'It may have been removed.', `<a class="btn-ghost" href="#/">Go to Feed</a>`);

  const c = chanOf(vid);
  const channelSuspension = getChannelSuspensionInfo(ctx, c.id);
  const isChannelOwner = !!(PIXLECT.user && c.ownerUid === PIXLECT.user.uid);
  if (channelSuspension && !isAdmin() && !isChannelOwner) {
    return emptyState('🚫', 'Channel temporarily suspended', 'Videos from this channel are unavailable while the channel suspension is active.', `<a class="btn-ghost" href="#/">Back to Feed</a>`);
  }
  const liked = isLiked(vid), disliked = isDisliked(vid), subbed = isSubbed(c.id);
  const isMine = PIXLECT.user && v.createdBy === PIXLECT.user.uid;
  
  if (['pending', 'ignored', 'disapproved'].includes(String(v.reviewStatus || '').toLowerCase()) && !isAdmin() && !isMine) {
    return emptyState('🔒', 'Video not available', 'This video is not publicly available.', `<a class="btn-ghost" href="#/">Back to Feed</a>`);
  }
  if ((v.moderation?.hidden || v.moderation?.restricted) && !isAdmin() && !isMine) {
    return emptyState('🔒', 'Video restricted', 'This video is currently hidden by moderation.', `<a class="btn-ghost" href="#/">Back to Feed</a>`);
  }
  
  const canDelete = isMine || isAdmin();
  const canReport = PIXLECT.user && !isMine;

  const upNext = videosSorted().filter(x => x.id !== vid && (x.kind === 'mini') === (v.kind === 'mini')).sort((a, b) => (b.channelId === c.id) - (a.channelId === c.id)).slice(0, 10);

  const userIcon = PIXLECT.user
    ? (myChannel()?.avatar ? `<span class="pic"><img src="${esc(myChannel().avatar)}" alt=""></span>` : `<span class="pic" style="background:${esc(myChannel()?.color || PIXLECT.user.icon?.bg || '#38bdf8')}">${esc(myChannel() ? initial(myChannel().name) : (PIXLECT.user.icon?.emoji || '👤'))}</span>`)
    : `<span class="pic" style="background:#2a2a36">👤</span>`;

  const commentForm = PIXLECT.user
    ? `<form class="comment-form" id="commentForm">${userIcon}<div class="input-wrap"><textarea id="commentText" placeholder="Add a comment…" maxlength="2000"></textarea><div class="actions"><button type="button" class="btn-secondary" id="commentCancel">Cancel</button><button type="submit" class="btn-primary" id="commentSubmit" disabled>Comment</button></div></div></form>`
    : `<div class="no-comments">Sign in with PIXLECT to join the conversation.</div>`;

  const myPls = playlistsOfUser();
  const plMenu = myPls.length
    ? `<div style="position:relative"><button class="pill" id="savePlBtn" type="button"><svg viewBox="0 0 24 24"><path d="M3 6h13v2H3zm0 5h13v2H3zm0 5h9v2H3zm14-1v6l5-3z"/></svg>Save</button><div id="savePlMenu" style="display:none;position:absolute;top:calc(100% + 8px);right:0;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:6px;min-width:220px;box-shadow:0 18px 50px rgba(0,0,0,.7);z-index:90">${myPls.map(pl => `<button data-action="pl-add" data-pid="${esc(pl.id)}" data-vid="${esc(vid)}" type="button" style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 12px;border-radius:8px;font-size:13.5px;font-weight:600;color:var(--text)"><svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" opacity="0.7"><path d="M3 6h13v2H3zm0 5h13v2H3zm0 5h9v2H3zm14-1v6l5-3z"/></svg>${esc(pl.name)}</button>`).join('')}<div style="height:1px;background:var(--line);margin:6px 4px"></div><button id="newPlBtn" type="button" style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 12px;border-radius:8px;font-size:13.5px;font-weight:600;color:var(--text)"><svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" opacity="0.7"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z"/></svg>New playlist</button></div></div>`
    : `<button class="pill" id="newPlBtn" type="button"><svg viewBox="0 0 24 24"><path d="M3 6h13v2H3zm0 5h13v2H3zm0 5h9v2H3zm14-1v6l5-3z"/></svg>Save</button>`;

  const reportBtn = canReport ? `<button class="pill" data-action="report-video" data-video="${esc(vid)}" type="button"><svg viewBox="0 0 24 24"><path d="M12 2L1 21h22zM13 18h-2v-2h2zm0-4h-2V9h2z"/></svg>Report</button>` : '';
  const deleteBtn = canDelete ? `<button class="pill" data-action="del-video" data-video="${esc(vid)}" type="button" style="color:var(--accent)"><svg viewBox="0 0 24 24"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z"/></svg>Delete</button>` : '';
  const adminTag = isAdmin() ? `<span style="display:inline-flex;align-items:center;gap:4px;margin-left:8px;font-size:10.5px;font-weight:800;letter-spacing:.5px;color:var(--warn);background:rgba(251,191,36,.12);padding:3px 8px;border-radius:99px;border:1px solid rgba(251,191,36,.35)">ADMIN</span>` : '';

  return `<div class="watch"><div>${['pending', 'ignored', 'disapproved'].includes(String(v.reviewStatus || '').toLowerCase()) && (isMine || isAdmin()) ? `<div class="admin-note" role="status" style="margin:0 0 12px;padding:14px"><b>Review status: ${esc(String(v.reviewStatus).toUpperCase())}</b>${v.reviewReason ? `<div>${esc(v.reviewReason)}</div>` : ''}${v.reviewStatus === 'pending' || v.reviewStatus === 'ignored' ? '<div>This video is not public while it awaits approval.</div>' : '<div>This video remains private after disapproval.</div>'}</div>` : ''}${v.srcBackend === 'youtube' ? `<div class="player player-yt">${youtubeEmbedHTML(v.youtubeId, v.title)}</div>` : `<div class="player" data-pt-player>
  <div class="loading">Loading video…</div>
  <video data-vid="${esc(vid)}" autoplay playsinline referrerpolicy="origin" poster="${esc(v.thumb || '')}"></video>
  <button class="pt-big-play" type="button" aria-label="Play" data-pt-action="toggle">▶</button>
  <div class="player-controls">
    <button class="pt-ctrl play-pause" data-pt-action="toggle" type="button" aria-label="Play"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></button>
    <button class="pt-ctrl mute" data-pt-action="mute" type="button" aria-label="Mute" title="Mute"><svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8.97v6.02c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg></button>
    <input type="range" class="seek pt-seek" min="0" max="100" value="0" step="0.1" aria-label="Seek">
    <span class="pt-time"><span class="time-current">0:00</span> / <span class="time-duration">0:00</span></span>
    <button class="pt-ctrl fullscreen" data-pt-action="fullscreen" type="button" aria-label="Fullscreen" title="Fullscreen"><svg viewBox="0 0 24 24"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/></svg></button>
  </div>
</div>`}</div><h1 class="w-title">${esc(v.title)}</h1><div class="w-row"><div class="w-chan">${avatarHTML(c, 'lg')}<div style="min-width:0"><a class="nm" href="#/channel/${esc(c.id)}">${esc(c.name)} ${c.verified ? '<span class="admin-verified" title="Verified channel">✓</span>' : ''}</a>${adminTag}<div class="sb" data-dyn="subcount" data-channel="${esc(c.id)}">${fmt(subsOf(c.id))} subscribers</div></div></div><button class="btn-sub ${subbed ? 'subbed' : ''}" data-action="sub" data-channel="${esc(c.id)}" data-dyn="sub" type="button">${subbed ? 'Subscribed' : 'Subscribe'}</button><button class="pill ${liked ? 'active' : ''}" data-action="like" data-video="${esc(vid)}" data-dyn="like" type="button"><svg viewBox="0 0 24 24"><path d="M2 20h3V9H2zm19.8-9.4c0-.9-.7-1.6-1.6-1.6h-5l.8-3.9.03-.3c0-.3-.1-.6-.3-.8L14.9 3 9.4 8.6c-.3.2-.4.6-.4.9V18c0 .9.7 1.6 1.6 1.6h7.2c.7 0 1.2-.4 1.4-1l2.4-5.7c.1-.2.1-.4.1-.6z"/></svg><span class="lbl">${fmt(likesOf(vid))}</span></button><button class="pill ${disliked ? 'active' : ''}" data-action="dislike" data-video="${esc(vid)}" data-dyn="dislike" type="button"><svg viewBox="0 0 24 24"><path d="M2 4h3v11H2zm19.8 9.4c0 .9-.7 1.6-1.6 1.6h-5l.8 3.9.03.3c0 .3-.1.6-.3.8L14.9 21l-5.5-5.6c-.3-.2-.4-.6-.4-.9V6c0-.9.7-1.6 1.6-1.6h7.2c.7 0 1.2.4 1.4 1l2.4 5.7c.1.2.1.4.1.6z"/></svg><span class="lbl">${fmt(dislikesOf(vid))}</span></button>${plMenu}<button class="pill" data-action="share" data-video="${esc(vid)}" type="button"><svg viewBox="0 0 24 24"><path d="M14 9V5l7 7-7 7v-4.1C9.5 12.9 5.6 14.4 3 18c.5-4.5 2.9-8 11-9z"/></svg>Share</button><button class="pill" data-action="${isOfflineDownloaded(vid) ? 'offline-remove' : 'offline-save'}" data-video="${esc(vid)}" type="button">${isOfflineDownloaded(vid) ? 'Saved offline' : 'Download offline'}</button>${reportBtn}${deleteBtn}</div><div class="desc"><span class="stats"><span data-dyn="views" data-video="${esc(vid)}">${fmt(viewsOf(vid))} views</span>· ${esc(timeAgo(v.createdAt))} · ${fmt(likesOf(vid))} likes · ${fmt(dislikesOf(vid))} dislikes · ${v.kind === 'mini' ? 'Mini' : 'Long'}</span>${esc(v.desc || '')}${donateLinksHTML(c)}</div><section class="comments"><h2>Comments</h2>${commentForm}<div class="comment-list" id="commentList"><div class="no-comments">Loading comments…</div></div></section></div><aside class="upnext"><h2>Up next</h2>${upNext.length ? upNext.map(x => { const xc = chanOf(x.id); return `<a class="mini-card" href="#/watch/${esc(x.id)}"><div class="t">${thumbHTML(x)}<span class="dur">${esc(x.dur)}</span></div><div style="min-width:0"><h4>${esc(x.title)}</h4><div class="sub">${esc(xc.name)}</div><div class="sub">${fmt(x.views)} views · ${esc(timeAgo(x.createdAt))}</div></div></a>`; }).join('') : `<div class="no-comments">No other videos yet.</div>`}</aside></div>`;
}

function setupCommentForm(ctx, vid) {
  const { createPlaylist, addToPlaylist, toast, addComment } = ctx;
  const form = document.getElementById('commentForm');
  if (form) {
    const ta = document.getElementById('commentText');
    const submit = document.getElementById('commentSubmit');
    const cancel = document.getElementById('commentCancel');
    ta.addEventListener('input', () => { submit.disabled = !ta.value.trim(); });
    cancel.addEventListener('click', () => { ta.value = ''; submit.disabled = true; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      if (!text) return;
      submit.disabled = true;
      submit.textContent = 'Posting…';
      await addComment(vid, text);
      ta.value = '';
      submit.textContent = 'Comment';
    });
  }
  const saveBtn = document.getElementById('savePlBtn');
  const saveMenu = document.getElementById('savePlMenu');
  if (saveBtn && saveMenu) {
    saveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      saveMenu.style.display = saveMenu.style.display === 'none' ? 'block' : 'none';
    });
    document.addEventListener('click', () => { saveMenu.style.display = 'none'; });
  }
  const newPlBtn = document.getElementById('newPlBtn');
  if (newPlBtn) {
    newPlBtn.addEventListener('click', () => {
      const name = prompt('Playlist name:');
      if (!name) return;
      createPlaylist(name).then((pid) => {
        if (!pid) return;
        addToPlaylist(pid, vid);
        toast('Saved to "' + name + '"');
        if (saveMenu) saveMenu.style.display = 'none';
      });
    });
  }
}

/* ============================================================
   AD BREAKS — mid-roll ads played from the local ads/ folder.
   All behaviour (enabled, sources, timing, badge, skip button)
   comes from js/ads.js getAdConfig(), editable in the admin
   panel's Ad Manager tab. An ad break fires at a random point
   in playback for both Longs (watch page) and Minis, and pauses
  the real video while the ad plays. Ad audio follows the viewer's
  mute setting, with a manual sound fallback when autoplay is blocked.
   ============================================================ */
const AD_DEFAULT_TIMING = { firstMin: 8, firstMax: 15, gapMin: 20, gapMax: 45 };

/* Creator videos bought as ads (Add-Ons). Their playback URLs are resolved
   ahead of time so an ad break can start instantly. */
const creatorAdUrls = new Map();
function refreshCreatorAds() {
  for (const vid of activeVideoAds()) {
    if (creatorAdUrls.has(vid)) continue;
    creatorAdUrls.set(vid, '');
    storage.resolvePlaybackUrl(CTX, vid)
      .then(url => { if (url) creatorAdUrls.set(vid, url); else creatorAdUrls.delete(vid); })
      .catch(() => creatorAdUrls.delete(vid));
  }
}

/* Half the breaks go to creator video ads when any are running; the rest
   (or all, if none are) use the admin's ad list. */
function pickAd(hostVid) {
  const creatorPool = activeVideoAds().filter(vid => vid !== hostVid && creatorAdUrls.get(vid));
  const adminEntry = pickAdSource();
  if (creatorPool.length && (!adminEntry || Math.random() < 0.5)) {
    const vid = creatorPool[Math.floor(Math.random() * creatorPool.length)];
    return { src: creatorAdUrls.get(vid), link: '#/watch/' + vid, sponsorVid: vid };
  }
  return adminEntry ? parseAdSource(adminEntry) : null;
}

/* Ads are paced by seconds the viewer has actually watched, shared across
   every video on the site. Playback position can't be used: Minis loop and
   viewers scroll between them, which used to fire a break on every loop. */
let adWatched = 0;      /* seconds watched since the last break */
let adNeeded = null;    /* seconds of watching required before the next break */

function scheduleNextAd(first) {
  const cfg = getAdConfig();
  const rand = (min, max) => min + Math.random() * (max - min);
  adWatched = 0;
  adNeeded = first
    ? rand(cfg.firstMin ?? AD_DEFAULT_TIMING.firstMin, cfg.firstMax ?? AD_DEFAULT_TIMING.firstMax)
    : rand(cfg.gapMin ?? AD_DEFAULT_TIMING.gapMin, cfg.gapMax ?? AD_DEFAULT_TIMING.gapMax);
}

let activeAd = null;

/* A re-render can remove an ad box mid-break; drop it so it can't block playback. */
function adIsActive() {
  if (activeAd && !activeAd.box.isConnected) activeAd.done();
  return !!activeAd;
}

function initAdBreaks(video, player) {
  if (player.dataset.adWired === '1') return;
  player.dataset.adWired = '1';

  let lastTime = null;

  const onTimeUpdate = () => {
    const now = video.currentTime;
    const delta = lastTime == null ? 0 : now - lastTime;
    lastTime = now;
    if (adIsActive() || video.paused) return;
    if (!getAdConfig().enabled) return;
    /* Count only normal forward playback — ignore seeks and loop restarts. */
    if (delta > 0 && delta < 1.5) adWatched += delta;
    if (adNeeded == null) scheduleNextAd(true);
    if (adWatched >= adNeeded) startAdBreak(video, player, () => scheduleNextAd(false));
  };

  video.addEventListener('timeupdate', onTimeUpdate);
  video.addEventListener('seeking', () => { lastTime = null; if (activeAd && activeAd.video === video) activeAd.done(); });
}

function startAdBreak(video, player, schedule) {
  const cfg = getAdConfig();
  if (!cfg.enabled) { if (schedule) schedule(); return; }
  const picked = activeAd ? null : pickAd(video.dataset.vid);
  if (!picked) { if (schedule) schedule(); return; }
  const { src, link, sponsorVid } = picked;
  const isHlsAd = /\.m3u8(?:$|[?#])/i.test(src || '');
  /* A malformed entry (empty path) must never kill playback — just skip it. */
  if (!src) { if (schedule) schedule(); return; }

  const badge = esc(cfg.badgeText || 'AD');
  const wasMuted = video.muted;
  const playAdAudio = !wasMuted && video.volume > 0;
  const skipBtn = cfg.skippable ? `<button class="pt-ad-skip" type="button">Skip ad ✕</button>` : '';
  const soundBtn = playAdAudio ? `<button class="pt-ad-sound" type="button" hidden>Enable sound</button>` : '';
  /* Top-left box: badge, and when the ad has a promo link, the whole
     box becomes an anchor that opens the advertiser's site in a tab. */
  const tagInner = sponsorVid
    ? `<a class="pt-ad-linkbox" href="${esc(link)}"><span class="pt-ad-tag">${badge}</span><span class="pt-ad-visit">Watch ${esc(chanOf(sponsorVid).name || 'video')} ↗</span></a>`
    : link
    ? `<a class="pt-ad-linkbox" href="${esc(link)}" target="_blank" rel="noopener sponsored"><span class="pt-ad-tag">${badge}</span><span class="pt-ad-visit">Visit site ↗</span></a>`
    : `<div class="pt-ad-tag">${badge}</div>`;
  const box = document.createElement('div');
  box.className = 'pt-ad-break';
  box.innerHTML = `
    <video class="pt-ad-video" ${isHlsAd ? '' : `src="${esc(src)}"`} autoplay playsinline ${playAdAudio ? '' : 'muted'}></video>
    ${tagInner}
    ${soundBtn}
    ${skipBtn}
    <div class="pt-ad-count">Ad playing…</div>`;
  document.querySelectorAll('video').forEach(otherVideo => {
    if (otherVideo !== video) otherVideo.pause();
  });
  player.appendChild(box);

  const ad = box.querySelector('video');
  const skip = box.querySelector('.pt-ad-skip');
  const sound = box.querySelector('.pt-ad-sound');
  ad.volume = video.volume;
  video.pause();
  video.muted = true;

  const timers = [];
  let settled = false;
  /* ended, skip, error and the failsafe can all fire — only the first counts,
     otherwise stale timers keep re-scheduling breaks. */
  const done = () => {
    if (settled) return;
    settled = true;
    timers.forEach(clearTimeout);
    if (activeAd && activeAd.box === box) endAdBreak(video, player);
    if (schedule) schedule();
  };
  activeAd = { box, video, player, wasMuted, finished: false, done };
  ad.addEventListener('ended', done);
  if (isHlsAd) attachPlaybackSource(ad, src, true, { onFatal: done });
  // The creator of the video the ad ran on earns coins for it.
  recordAdImpression(video.dataset.vid);
  if (sound) {
    sound.addEventListener('click', () => {
      ad.muted = false;
      ad.play().then(() => { sound.hidden = true; }).catch(() => { ad.muted = true; });
    });
    ad.play().catch(() => {
      ad.muted = true;
      ad.play().then(() => { sound.hidden = false; }).catch(() => {});
    });
  }
  ad.addEventListener('error', () => {
    /* A broken ad file shouldn't flash-and-skip; fall back to the
       failsafe countdown so the break still lasts a sensible time. */
    console.warn('[ads] ad video failed to load:', ad.currentSrc || src);
    timers.push(setTimeout(done, Math.min(10000, Math.max(5, cfg.failsafeSeconds || 45) * 1000) / 10));
  }, { once: true });
  if (skip) skip.addEventListener('click', (e) => { e.preventDefault(); done(); });

  /* Failsafe: never trap the viewer longer than the configured max. */
  timers.push(setTimeout(done, Math.max(5, cfg.failsafeSeconds || 45) * 1000));
}

function endAdBreak(video, player) {
  if (!activeAd || activeAd.video !== video) return;
  const { box, wasMuted, finished } = activeAd;
  activeAd = null;
  video.muted = wasMuted;
  if (!finished) video.play().catch(() => {});
  box.remove();
}

/* ============================================================
   MINIS FEED RANKING — personalizes the vertical scroll feed
   like YouTube Shorts: liked videos, subscribed channels and
   your search history all push matching Minis to the top.
   ============================================================ */
const MINI_FEED_BATCH = 5;
let minisLoaded = 0;
let minisLoading = false;
let minisScrollHandler = null;

function miniFeedTokens() {
  const map = new Map();
  try {
    const hist = JSON.parse(localStorage.getItem('pixeltube_search_history') || '[]');
    hist.forEach((h, i) => {
      const w = Math.max(1, 20 - i);
      String(h.q || h || '').toLowerCase().split(/\s+/).filter(t => t.length >= 2)
        .forEach(t => map.set(t, (map.get(t) || 0) + w));
    });
  } catch (e) {}
  return map;
}

function rankMinis(ctx) {
  const { state, chanOf, minisSorted } = ctx;
  const tokens = miniFeedTokens();
  return minisSorted()
    .map(v => {
      const c = chanOf(v.id) || {};
      const title = String(v.title || '').toLowerCase();
      const desc = String(v.desc || '').toLowerCase();
      const chan = String(c.name || '').toLowerCase();
      let s = 0;
      tokens.forEach((w, tok) => {
        if (title.includes(tok)) s += 6 * w;
        if (desc.includes(tok))  s += 3 * w;
        if (chan.includes(tok))  s += 4 * w;
      });
      /* Things you liked / subscribed to come first — that's the Shorts signal */
      if (state.likes && state.likes[v.id]) s += 40;
      if (state.subs && state.subs[v.channelId]) s += 25;
      if (state.dislikes && state.dislikes[v.id]) s -= 60;
      /* Engagement + freshness as tiebreaker */
      s += Math.min(10, (Number(v.likes) || 0) / 5) + Math.min(5, (Number(v.views) || 0) / 1000);
      const ageDays = (Date.now() - (v.createdAt || 0)) / 86400000;
      s += Math.max(0, 3 - ageDays * 0.1);
      return { v, s };
    })
    .sort((a, b) => b.s - a.s)
    .map(x => x.v);
}

function viewMinis(ctx) {
  const { emptyState, hasChannel, PIXLECT, minisSorted } = ctx;
  const all = minisSorted();
  if (!all.length) {
    return emptyState('⚡', 'No Minis yet', PIXLECT.user ? (hasChannel() ? 'Upload a Mini to fill this feed.' : 'Create your channel to upload Minis.') : 'Sign in with PIXLECT to upload Minis.', PIXLECT.user ? (hasChannel() ? `<a class="btn-ghost" href="#/create">Upload a Mini</a>` : `<button class="btn-primary" id="emptyCreateChannel" type="button">Create your PIXELChannel</button>`) : `<button class="btn-primary" onclick="window.dispatchEvent(new Event('pixeltube:signin'))" type="button">Sign in with PIXLECT</button>`);
  }

  const list = rankMinis(ctx);
  minisLoaded = 0;
  minisLoading = false;
  const first = list.slice(0, MINI_FEED_BATCH);
  minisLoaded = first.length;
  const hasMore = list.length > minisLoaded;

  queueMicrotask(() => attachMinisFeedLoader(ctx, list));

  return `${first.map(v => miniSectionHTML(v, ctx, false)).join('')}${hasMore ? '<div id="minisSentinel" style="height:1px"></div>' : ''}`;
}

function attachMinisFeedLoader(ctx, list) {
  const view = $('#view');
  if (!view) return;
  if (minisScrollHandler) {
    view.removeEventListener('scroll', minisScrollHandler);
    window.removeEventListener('scroll', minisScrollHandler);
    minisScrollHandler = null;
  }
  const onScroll = () => {
    if (minisLoading || !document.getElementById('minisSentinel')) return;
    if (minisLoaded >= list.length) return;
    const remaining = view.scrollHeight - view.scrollTop - view.clientHeight;
    if (remaining > view.clientHeight * 2) return;
    minisLoading = true;
    const next = list.slice(minisLoaded, minisLoaded + MINI_FEED_BATCH);
    const sentinel = document.getElementById('minisSentinel');
    if (!sentinel || !next.length) { minisLoading = false; return; }
    sentinel.insertAdjacentHTML('beforebegin', next.map(v => miniSectionHTML(v, ctx, false)).join(''));
    minisLoaded += next.length;
    if (minisLoaded >= list.length) sentinel.remove();
    hydrateVideosInView(view);
    setupMinis(ctx);
    syncDynamic();
    minisLoading = false;
  };
  view.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });
  minisScrollHandler = onScroll;
  onScroll();
}

function viewMiniViewer(ctx, currentVid) {
  const { minisSorted, emptyState } = ctx;
  const list = minisSorted();
  if (!list.length) return emptyState('⚡', 'Mini not found', '', `<a class="btn-ghost" href="#/minis">Back to Minis</a>`);
  const exists = list.some(v => v.id === currentVid);
  const ordered = exists ? [list.find(v => v.id === currentVid), ...list.filter(v => v.id !== currentVid)] : list;
  return ordered.map(v => miniSectionHTML(v, ctx, true)).join('');
}

function miniSectionHTML(v, ctx, viewerMode) {
  const { chanOf, PIXLECT, isAdmin } = ctx;
  const c = chanOf(v.id);
  const isMine = PIXLECT.user && v.createdBy === PIXLECT.user.uid;
  const canDelete = isMine || isAdmin();
  const canReport = PIXLECT.user && !isMine;

  return `<section class="mini" data-mini="${esc(v.id)}" ${viewerMode ? `id="mini-${esc(v.id)}"` : ''}><div class="mini-inner" data-mini-box>${v.srcBackend === 'youtube' ? youtubeEmbedHTML(v.youtubeId, v.title) : `<video data-vid="${esc(v.id)}" loop playsinline preload="metadata" referrerpolicy="origin" poster="${esc(v.thumb || '')}"></video>`}<div class="shade"></div><button class="mute-btn" data-action="mute" type="button" aria-label="Turn video sound off" title="Turn video sound off">🔊</button>${viewerMode ? `<a class="mini-close" href="#/minis" title="Back to Minis">✕</a>` : ''}<div class="rail"><button class="rail-btn" data-action="like" data-video="${esc(v.id)}" data-dyn="like" type="button"><span class="circ"><svg viewBox="0 0 24 24"><path d="M2 20h3V9H2zm19.8-9.4c0-.9-.7-1.6-1.6-1.6h-5l.8-3.9.03-.3c0-.3-.1-.6-.3-.8L14.9 3 9.4 8.6c-.3.2-.4.6-.4.9V18c0 .9.7 1.6 1.6 1.6h7.2c.7 0 1.2-.4 1.4-1l2.4-5.7c.1-.2.1-.4.1-.6z"/></svg></span><span class="lbl">${fmt(v.likes)}</span></button><button class="rail-btn" data-action="sub" data-channel="${esc(c.id)}" data-dyn="sub" type="button"><span class="circ"><svg viewBox="0 0 24 24"><path d="M12 12a5 5 0 1 0-5-5 5 5 0 0 0 5 5zm0 2c-4 0-8 2-8 4.5V21h16v-2.5C20 16 16 14 12 14z"/></svg></span></button><details class="mini-more"><summary class="rail-btn" aria-label="More video actions"><span class="circ more-circ">⋯</span><span class="lbl">More</span></summary><div class="mini-more-menu"><button class="mini-more-item" data-action="dislike" data-video="${esc(v.id)}" data-dyn="dislike" type="button"><svg viewBox="0 0 24 24"><path d="M2 4h3v11H2zm19.8 9.4c0 .9-.7 1.6-1.6 1.6h-5l.8 3.9.03.3c0 .3-.1.6-.3.8L14.9 21l-5.5-5.6c-.3-.2-.4-.6-.4-.9V6c0-.9.7-1.6 1.6-1.6h7.2c.7 0 1.2.4 1.4 1l2.4 5.7c.1.2.1.4.1.6z"/></svg><span>Dislike <span class="lbl">${fmt(v.dislikes)}</span></span></button><button class="mini-more-item" data-action="share" data-video="${esc(v.id)}" type="button"><svg viewBox="0 0 24 24"><path d="M14 9V5l7 7-7 7v-4.1C9.5 12.9 5.6 14.4 3 18c.5-4.5 2.9-8 11-9z"/></svg><span>Share</span></button><button class="mini-more-item" data-action="${isOfflineDownloaded(v.id) ? 'offline-remove' : 'offline-save'}" data-video="${esc(v.id)}" type="button"><span class="more-download-icon">↓</span><span>${isOfflineDownloaded(v.id) ? 'Remove download' : 'Download offline'}</span></button>${canReport ? `<button class="mini-more-item" data-action="report-video" data-video="${esc(v.id)}" type="button"><svg viewBox="0 0 24 24"><path d="M12 2L1 21h22zM13 18h-2v-2h2zm0-4h-2V9h2z"/></svg><span>Report</span></button>` : ''}${canDelete ? `<button class="mini-more-item" data-action="del-video" data-video="${esc(v.id)}" type="button"><svg viewBox="0 0 24 24"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z"/></svg><span>Delete</span></button>` : ''}</div></details></div><div class="bottom"><div class="ch">${avatarHTML(c, 'sm')}<a class="nm" href="#/channel/${esc(c.id)}">${esc(c.name)}</a></div><h3>${esc(v.title)}</h3><div class="views" data-dyn="views" data-video="${esc(v.id)}">${fmt(v.views)} views</div></div></div></section>`;
}

/* ============================================================
   MINI SIZING — the player box follows the clip's real aspect ratio
   Vertical (9:16-ish) clips keep the phone-width column; landscape
   clips get a wider box instead of being cropped to a portrait strip.
   ============================================================ */
const MINI_MAX_W_PORTRAIT = 432;
const MINI_MAX_W_LANDSCAPE = 960;

function fitMiniBox(box) {
  if (!box || !box.isConnected) return;
  const video = box.querySelector('video');
  if (!video || !video.videoWidth || !video.videoHeight) return;
  const section = box.closest('.mini');
  if (!section) return;

  const ar = video.videoWidth / video.videoHeight;
  const portrait = ar <= 1;
  /* Desktop Minis sections carry 16px padding top/bottom. */
  const gutter = window.matchMedia('(min-width:900px)').matches ? 32 : 0;
  const availW = section.clientWidth - (portrait ? 0 : 24);
  /* The scroll container is what the viewer can actually see — a section can
     be a few pixels taller than it, which used to clip the bottom of the box. */
  const host = box.closest('.main') || section.parentElement;
  const visibleH = host && host.clientHeight ? host.clientHeight : section.clientHeight;
  const availH = Math.min(section.clientHeight, visibleH) - gutter;
  if (availW < 80 || availH < 80) return;

  let width = Math.min(availW, portrait ? MINI_MAX_W_PORTRAIT : MINI_MAX_W_LANDSCAPE);
  let height = width / ar;
  if (height > availH) { height = availH; width = height * ar; }
  if (width < 80 || height < 80) return;

  box.style.width = Math.round(width) + 'px';
  box.style.height = Math.round(height) + 'px';
  box.dataset.aspect = portrait ? 'portrait' : 'landscape';
}

function refitMinis() {
  document.querySelectorAll('.mini-inner[data-mini-box]').forEach(fitMiniBox);
}

let miniFitTimer = null;
window.addEventListener('resize', () => {
  if (!document.querySelector('.mini-inner[data-mini-box]')) return;
  clearTimeout(miniFitTimer);
  miniFitTimer = setTimeout(refitMinis, 160);
});

let miniObserver = null;
function setupMinis(ctx) {
  const { registerView } = ctx;
  if (miniObserver) miniObserver.disconnect();
  const vids = document.querySelectorAll('.mini video');
  if (!vids.length) return;

  /* Size every box to its video, now and whenever metadata arrives. */
  vids.forEach(v => {
    const box = v.closest('.mini-inner[data-mini-box]');
    if (!box) return;
    initAdBreaks(v, box);
    if (box.dataset.fitWired !== '1') {
      box.dataset.fitWired = '1';
      const refit = () => fitMiniBox(box);
      v.addEventListener('loadedmetadata', refit);
      v.addEventListener('loadeddata', refit);
      v.addEventListener('resize', refit);
    }
    fitMiniBox(box);
  });

  miniObserver = new IntersectionObserver(entries => {
    entries.forEach(en => {
      const v = en.target;
      if (!v.isConnected) return;
      if (adIsActive()) { v.pause(); return; }
      if (en.isIntersecting && en.intersectionRatio > 0.6) {
        v.play().catch(() => {
          v.muted = true;
          const btn = v.parentElement.querySelector('.mute-btn');
          if (btn) { btn.textContent = '🔇'; btn.setAttribute('aria-label', 'Turn video sound on'); btn.title = 'Turn video sound on'; }
          v.play().catch(() => {});
        });
        if (v.dataset.vid) registerView(v.dataset.vid);
      } else { v.pause(); }
    });
  }, { threshold: [0, 0.6, 1] });
  vids.forEach(v => miniObserver.observe(v));
}

function resetMinisPagination() { /* no-op in this build */ }

function viewCreate() {
  if (!PIXLECT.user) return emptyState('🎬', 'Sign in to upload', 'You need a PIXLECT account to publish videos on PIXELTube.', `<button class="btn-primary" id="createSignIn" type="button">Sign in with PIXLECT</button>`);

  const block = canCurrentUserUpload(CTX);
  if (block && block.reason === 'suspended') {
    const info = block.info || {};
    return emptyState('🚫', 'Your account is suspended', `Reason: ${esc(info.reason || 'Violation of community guidelines')}.`, `<a class="btn-ghost" href="#/guidelines">Read Community Guidelines</a>`);
  }

  const channels = myChannels();
  if (!channels.length) {
    return emptyState('🎬', 'Create your PIXELChannel first', 'Before uploading, you need a PIXELChannel.', `<button class="btn-primary" id="createChannelBtn" type="button">Create PIXELChannel</button>`);
  }
  const ch = myChannel();
  const channelOptions = channels.map(c => `<option value="${esc(c.id)}"${c.id === ch.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('');

  return `<div class="form-wrap"><h1>Upload to PIXELTube</h1><p class="lede">Publishing to <b>${esc(ch.name)}</b>. By uploading, you agree to our <a href="#/guidelines" style="color:var(--accent)">Community Guidelines</a>.</p><div class="quota-card" id="quotaCard" hidden><div class="quota-head"><span class="quota-plan" id="quotaPlan">Standard plan</span><span class="quota-amount" id="quotaAmount">—</span></div><div class="quota-track"><i id="quotaFill"></i></div><div class="quota-foot" id="quotaFoot">5 GB storage · 5 GB per week</div></div><form id="createForm" autocomplete="off">${channels.length > 1 ? `<div class="field"><label for="f-channel">Publish as *</label><select id="f-channel">${channelOptions}</select></div>` : ''}<div class="field"><label for="f-title">Title *</label><input id="f-title" type="text" maxlength="120" required placeholder="What's your video called?" /></div><div class="field"><label>Video source *</label><div class="source-tabs"><button type="button" class="source-tab active" data-source="upload">📁 Upload file</button><button type="button" class="source-tab" data-source="youtube">▶ YouTube</button></div><div id="paneUpload"><div class="dropzone" id="dropzone"><input type="file" id="f-file" accept="video/mp4,video/webm,video/quicktime" /><div id="dropzoneEmpty"><div class="dz-icon">⬆️</div><div class="dz-title">Click to choose or drop a video</div><div class="dz-sub">MP4, WebM or MOV — 5 GB storage (10 GB when verified). Standard channels upload 5 GB per week.</div></div><div id="dropzoneFile" class="dz-file" style="display:none"><div style="font-size:30px">🎬</div><div style="min-width:0;text-align:left"><div class="nm" id="dzFileName">video.mp4</div><div class="sz" id="dzFileSize">—</div></div></div><div class="progress" id="progress" style="display:none"><div class="bar" id="progressBar"></div></div><div class="lbl" id="progressLabel" style="display:none"></div></div><div class="size-warn" id="sizeWarn" style="display:none"></div></div><div id="paneYoutube" style="display:none"><input id="f-src" type="text" placeholder="https://www.youtube.com/watch?v=… or video ID" /><div class="info-note">Videos are embedded from YouTube and play on PIXELTube. Only public or unlisted YouTube videos work. <b>Each embed costs ${EMBED_COST} ${COIN_NAME}</b> (you have ${fmt(coinBalance())}).</div></div></div><div class="field"><label>Thumbnail</label><div class="thumb-preview" id="thumbPreview"><div class="empty" id="thumbPreviewEmpty">No thumbnail yet — upload a video to auto‑generate one.</div><img id="thumbPreviewImg" style="display:none" alt="" /><span class="badge" id="thumbPreviewBadge" style="display:none">AUTO</span></div><div class="source-tabs" style="margin-top:6px"><button type="button" class="source-tab thumb-tab active" data-thumb="auto">✨ Auto</button><button type="button" class="source-tab thumb-tab" data-thumb="upload">🖼️ Upload</button><button type="button" class="source-tab thumb-tab" data-thumb="url">🔗 URL</button></div><div id="thumbPaneAuto"><div class="info-note" id="thumbAutoNote">Auto‑thumbnail will be captured from the video you upload.</div></div><div id="thumbPaneUpload" style="display:none"><div class="dropzone" id="thumbDropzone"><input type="file" id="f-thumbfile" accept="image/*" /><div id="thumbDzEmpty"><div class="dz-icon">🖼️</div><div class="dz-title">Click to choose an image</div><div class="dz-sub">JPG, PNG, WebP · resized to 480px wide</div></div><div id="thumbDzFile" class="dz-file" style="display:none"><div style="font-size:30px">🖼️</div><div style="min-width:0;text-align:left"><div class="nm" id="thumbDzName">image.jpg</div><div class="sz" id="thumbDzSize">—</div></div></div></div></div><div id="thumbPaneUrl" style="display:none"><input id="f-thumb" type="url" placeholder="https://example.com/thumb.jpg" /></div></div><div class="form-row"><div class="field"><label for="f-kind">Type</label><select id="f-kind"><option value="long">Long</option><option value="mini">Mini / Short</option></select></div><div class="field"><label for="f-dur">Duration</label><input id="f-dur" type="text" placeholder="e.g. 4:21" value="0:00" /></div></div><div class="field"><label for="f-desc">Description</label><textarea id="f-desc" maxlength="4000" placeholder="Tell viewers about your video…"></textarea></div><div class="form-actions"><a class="btn-secondary" href="#/">Cancel</a><button type="submit" class="btn-primary" id="createSubmit">Publish</button></div></form></div>`;
}

function setupCreateForm() {
  const signIn = document.getElementById('createSignIn');
  if (signIn) signIn.onclick = pixlectSignIn;
  const cc = document.getElementById('createChannelBtn');
  if (cc) cc.onclick = () => promptCreateChannel(CTX);

  const form = document.getElementById('createForm');
  if (!form) return;

  const channelSelect = document.getElementById('f-channel');
  const tabs = $$('.source-tab[data-source]');
  const paneUpload = document.getElementById('paneUpload');
  const paneYoutube = document.getElementById('paneYoutube');
  let sourceMode = 'upload';

  tabs.forEach(t => t.addEventListener('click', () => {
    tabs.forEach(x => x.classList.remove('active'));
    t.classList.add('active');
    sourceMode = t.dataset.source;
    paneUpload.style.display = sourceMode === 'upload' ? '' : 'none';
    paneYoutube.style.display = sourceMode === 'youtube' ? '' : 'none';
  }));

  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('f-file');
  const dzEmpty = document.getElementById('dropzoneEmpty');
  const dzFile = document.getElementById('dropzoneFile');
  const dzFileName = document.getElementById('dzFileName');
  const dzFileSize = document.getElementById('dzFileSize');
  const progress = document.getElementById('progress');
  const progressBar = document.getElementById('progressBar');
  const progressLabel = document.getElementById('progressLabel');
  const sizeWarn = document.getElementById('sizeWarn');
  const kindSelect = document.getElementById('f-kind');

  let pickedFile = null;
  let pickedDuration = 0;
  let autoThumbDataUrl = '';
  const quotaCard = document.getElementById('quotaCard');
  const quotaPlanEl = document.getElementById('quotaPlan');
  const quotaAmountEl = document.getElementById('quotaAmount');
  const quotaFill = document.getElementById('quotaFill');
  const quotaFoot = document.getElementById('quotaFoot');
  let quotaState = null;

  function activeChannel() {
    const picker = document.getElementById('f-channel');
    const id = (picker && picker.value) || CTX.state?.activeChannelId;
    return CTX.state?.channels?.[id] || myChannel();
  }

  async function loadQuota() {
    quotaState = await storage.readQuota(CTX, activeChannel());
    if (!quotaCard) return;
    quotaCard.hidden = false;
    const fmtQuota = (b) => (b >= storage.GB * 0.1
      ? (b / storage.GB).toFixed(1).replace(/\.0$/, '') + ' GB'
      : fmtBytes(b));
    quotaPlanEl.textContent = quotaState.name + ' plan';
    quotaAmountEl.textContent = fmtQuota(quotaState.used) + ' of ' + fmtQuota(quotaState.storageBytes);
    const pct = quotaState.storageBytes ? Math.min(100, (quotaState.used / quotaState.storageBytes) * 100) : 0;
    quotaFill.style.width = pct + '%';
    quotaFill.dataset.tone = pct >= 100 ? 'full' : pct >= 85 ? 'high' : '';
    if (quotaState.verified) {
      quotaFoot.textContent = 'Verified: 10 GB storage · no weekly cap';
    } else {
      const reset = quotaState.resetAt
        ? new Date(quotaState.resetAt).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
        : '';
      quotaFoot.textContent = '5 GB every 7 days · ' + fmtBytes(quotaState.weeklyUsed) + ' used this week' + (reset ? ' · frees up ' + reset : '');
    }
  }

  function limitFor(kind) {
    const chan = activeChannel();
    const bytes = uploadLimitBytes(chan);
    return kind === 'mini' ? { bytes, seconds: MAX_MINI_SECONDS } : { bytes, seconds: MAX_LONG_SECONDS };
  }

  function validate() {
    if (!pickedFile) return true;
    const lim = limitFor(kindSelect.value);
    if (pickedFile.size > lim.bytes && !quotaState && !storage.isFreeUpload(pickedFile.size)) {
      sizeWarn.style.display = ''; sizeWarn.innerHTML = `⚠️ <b>${fmtBytes(pickedFile.size)}</b> is above the ${fmtBytes(lim.bytes)} limit.`; return false;
    }
    if (pickedDuration && pickedDuration > lim.seconds + 1) {
      const m = Math.floor(pickedDuration / 60); const s = Math.round(pickedDuration % 60);
      sizeWarn.style.display = ''; sizeWarn.innerHTML = `⚠️ Video is ${m}:${String(s).padStart(2, '0')} — limit is ${Math.floor(lim.seconds / 60)} min.`; return false;
    }
    if (quotaState && !storage.isFreeUpload(pickedFile.size)) {
      const gate = storage.checkQuota(quotaState, pickedFile.size);
      if (!gate.ok) {
        // Past the allowance: still allowed if the coins cover the extra space.
        const { gb, cost } = overageQuote(storage.quotaShortfall(quotaState, pickedFile.size));
        const canPay = coinBalance() >= cost;
        sizeWarn.style.display = '';
        sizeWarn.innerHTML = `⚠️ ${esc(gate.message)}<br>${canPay
          ? `🪙 You can publish anyway for <b>${cost} ${COIN_NAME}</b> (+${gb} GB allowance).`
          : `🪙 Uploading past your allowance costs <b>${cost} ${COIN_NAME}</b> — you have ${fmt(coinBalance())}.`}`;
        return canPay;
      }
    }
    sizeWarn.style.display = 'none'; return true;
  }

  function readFile(file) {
    if (!file) return;
    if (!/^video\//.test(file.type)) { toast('Please choose a video file'); return; }
    pickedFile = file; pickedDuration = 0;
    dzEmpty.style.display = 'none'; dzFile.style.display = 'flex';
    dzFileName.textContent = file.name; dzFileSize.textContent = fmtBytes(file.size) + ' · ' + file.type;
    dropzone.classList.add('has-file'); progress.style.display = ''; progressBar.style.width = '0%';
    progressLabel.style.display = ''; progressLabel.textContent = 'Reading metadata…';

    const v = document.createElement('video');
    v.preload = 'metadata'; v.src = URL.createObjectURL(file);
    v.addEventListener('loadedmetadata', () => {
      if (isFinite(v.duration) && v.duration > 0) {
        pickedDuration = v.duration; const d = Math.round(v.duration);
        document.getElementById('f-dur').value = `${Math.floor(d / 60)}:${String(d % 60).padStart(2, '0')}`;
      }
      progress.style.display = 'none'; progressLabel.style.display = 'none';
      validate(); URL.revokeObjectURL(v.src);
    }, { once: true });
    v.addEventListener('error', () => {
      progress.style.display = 'none'; progressLabel.style.display = 'none';
      validate(); URL.revokeObjectURL(v.src);
    }, { once: true });

    const autoNote = document.getElementById('thumbAutoNote');
    autoNote.textContent = 'Capturing thumbnail…';
    captureThumbnailFromFile(file).then((thumb) => {
      if (thumb) { autoThumbDataUrl = thumb; autoNote.innerHTML = '✅ Auto‑thumbnail captured.'; if (thumbMode === 'auto') updateThumbPreview(); }
      else { autoThumbDataUrl = ''; autoNote.innerHTML = `<span style="color:var(--warn)">⚠️ Could not capture a frame.</span>`; if (thumbMode === 'auto') updateThumbPreview(); }
    });
  }

  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => readFile(e.target.files[0]));
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('drag'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
  dropzone.addEventListener('drop', (e) => { e.preventDefault(); dropzone.classList.remove('drag'); if (e.dataTransfer.files.length) readFile(e.dataTransfer.files[0]); });
  kindSelect.addEventListener('change', validate);
  if (channelSelect) channelSelect.addEventListener('change', () => { loadQuota(); validate(); });

  const thumbTabs = $$('.thumb-tab');
  const thumbPaneAuto = document.getElementById('thumbPaneAuto');
  const thumbPaneUpload = document.getElementById('thumbPaneUpload');
  const thumbPaneUrl = document.getElementById('thumbPaneUrl');
  const thumbPreviewImg = document.getElementById('thumbPreviewImg');
  const thumbPreviewEmpty = document.getElementById('thumbPreviewEmpty');
  const thumbPreviewBadge = document.getElementById('thumbPreviewBadge');

  let thumbMode = 'auto';
  let uploadedThumbDataUrl = '';
  let urlThumbValue = '';

  function currentThumb() { if (thumbMode === 'auto') return autoThumbDataUrl; if (thumbMode === 'upload') return uploadedThumbDataUrl; if (thumbMode === 'url') return urlThumbValue.trim(); return ''; }
  function updateThumbPreview() {
    const val = currentThumb();
    if (val) { thumbPreviewImg.src = val; thumbPreviewImg.style.display = 'block'; thumbPreviewEmpty.style.display = 'none'; thumbPreviewBadge.style.display = ''; thumbPreviewBadge.textContent = thumbMode === 'auto' ? 'AUTO' : (thumbMode === 'upload' ? 'UPLOADED' : 'URL'); }
    else { thumbPreviewImg.removeAttribute('src'); thumbPreviewImg.style.display = 'none'; thumbPreviewEmpty.style.display = ''; thumbPreviewBadge.style.display = 'none'; }
  }
  thumbTabs.forEach(t => t.addEventListener('click', () => {
    thumbTabs.forEach(x => x.classList.remove('active')); t.classList.add('active');
    thumbMode = t.dataset.thumb;
    thumbPaneAuto.style.display = thumbMode === 'auto' ? '' : 'none';
    thumbPaneUpload.style.display = thumbMode === 'upload' ? '' : 'none';
    thumbPaneUrl.style.display = thumbMode === 'url' ? '' : 'none';
    updateThumbPreview();
  }));

  const thumbDropzone = document.getElementById('thumbDropzone');
  const thumbFileInput = document.getElementById('f-thumbfile');
  const thumbDzEmpty = document.getElementById('thumbDzEmpty');
  const thumbDzFile = document.getElementById('thumbDzFile');
  const thumbDzName = document.getElementById('thumbDzName');
  const thumbDzSize = document.getElementById('thumbDzSize');

  function readThumbFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast('Please choose an image file'); return; }
    thumbDzEmpty.style.display = 'none'; thumbDzFile.style.display = 'flex';
    thumbDzName.textContent = file.name; thumbDzSize.textContent = fmtBytes(file.size) + ' · ' + file.type;
    thumbDropzone.classList.add('has-file');
    resizeImageFile(file).then((dataUrl) => { if (dataUrl) { uploadedThumbDataUrl = dataUrl; updateThumbPreview(); } else toast('Could not read the image'); });
  }
  thumbDropzone.addEventListener('click', () => thumbFileInput.click());
  thumbFileInput.addEventListener('change', (e) => readThumbFile(e.target.files[0]));
  thumbDropzone.addEventListener('dragover', (e) => { e.preventDefault(); thumbDropzone.classList.add('drag'); });
  thumbDropzone.addEventListener('dragleave', () => thumbDropzone.classList.remove('drag'));
  thumbDropzone.addEventListener('drop', (e) => { e.preventDefault(); thumbDropzone.classList.remove('drag'); if (e.dataTransfer.files.length) readThumbFile(e.dataTransfer.files[0]); });

  const thumbUrlInput = document.getElementById('f-thumb');
  thumbUrlInput.addEventListener('input', () => { urlThumbValue = thumbUrlInput.value; if (thumbMode === 'url') updateThumbPreview(); });

  const doSubmit = async (e) => {
    e.preventDefault();
    const btn = document.getElementById('createSubmit');
    const block = canCurrentUserUpload(CTX);
    if (block && block.reason === 'suspended') { toast('This channel is suspended and cannot upload.'); return; }
    if (channelSelect && channelSelect.value && channelSelect.value !== state.activeChannelId) { await setActiveChannel(channelSelect.value); renderTopbar(); renderSidebar(); }
    const title = document.getElementById('f-title').value.trim(); const kind = kindSelect.value;
    const dur = document.getElementById('f-dur').value.trim() || '0:00'; const desc = document.getElementById('f-desc').value.trim();
    if (!title) { toast('Title is required'); return; }
    let src = ''; let file = null;
    if (sourceMode === 'youtube') { src = youtubeIdFrom(document.getElementById('f-src').value); if (!src) { toast('Paste a valid YouTube link or video ID'); return; } }
    else { if (!pickedFile) { toast('Choose a video file first'); return; } if (!validate()) { toast('File exceeds the limit'); return; } file = pickedFile; }
    const thumb = currentThumb();
    if (sourceMode === 'youtube' && coinBalance() < EMBED_COST) { toast(`Embedding a video costs ${EMBED_COST} ${COIN_NAME} — you have ${fmt(coinBalance())}.`); return; }
    if (sourceMode === 'youtube' && !confirm(`Publishing this embed costs ${EMBED_COST} ${COIN_NAME}. Continue?`)) return;
    if (file && !storage.isFreeUpload(file.size)) {
      const fresh = await storage.readQuota(CTX, activeChannel());
      const gate = storage.checkQuota(fresh, file.size);
      if (!gate.ok) {
        const shortfall = storage.quotaShortfall(fresh, file.size);
        const { gb, cost } = overageQuote(shortfall);
        if (coinBalance() < cost) { toast(`${gate.message} Uploading past it costs ${cost} ${COIN_NAME} — you have ${fmt(coinBalance())}.`); return; }
        if (!confirm(`This upload goes ${fmtBytes(shortfall)} past your allowance.

Spend ${cost} ${COIN_NAME} to add ${gb} GB and publish?`)) return;
        const before = addonBytes().storage;
        let boughtGb = 0;
        try { boughtGb = await buyOverage(shortfall, title); }
        catch (err) { toast(err?.message || 'Could not spend coins'); return; }
        // The database echo may or may not have landed yet; never count the purchase twice.
        storage.setPlanBonusBytes(Math.max(addonBytes().storage, before + boughtGb * storage.GB));
        quotaState = await storage.readQuota(CTX, activeChannel());
      }
    }
    btn.disabled = true; btn.textContent = 'Uploading…';
    const vid = await createVideo({ title, src, thumb, kind, dur, desc, file });
    if (vid) { 
      toast('Video published 🎉'); 
      setTimeout(() => { location.hash = '#/watch/' + vid; }, 1500);
    }
    else { btn.disabled = false; btn.textContent = 'Publish'; }
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!hasAcceptedGuidelines()) { promptGuidelines(() => doSubmit(e)); return; }
    doSubmit(e);
  });

  loadQuota();
}

/* ============================================================
   GLOBAL EVENTS
   ============================================================ */
async function recoverPrimaryOwner(rawSourceUid, rawTargetUid) {
  if (!isAdmin()) { toast('Admin only'); return; }
  if (state.mode !== 'firebase' || !db) { toast('Account recovery requires the live database'); return; }

  const sourceUid = String(rawSourceUid || '').trim().replace(/^pl_/, '');
  const targetUid = String(rawTargetUid || '').trim().replace(/^pl_/, '');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(sourceUid)) { toast('Enter a valid source account UID'); return; }
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(targetUid)) { toast('Enter a valid destination account UID'); return; }
  const cid = `pl_${sourceUid}`;
  const channel = state.channels[cid];
  if (!channel) { toast('No primary channel was found for that UID'); return; }

  const previousOwnerUid = String(channel.ownerUid || '').replace(/^pl_/, '');
  const targetAccount = state.users[`pl_${targetUid}`] || {};
  const detachedUids = new Set([sourceUid, previousOwnerUid].filter(uid => uid && uid !== targetUid));
  const attachedVideos = Object.entries(state.videos || {}).filter(([, video]) => video?.channelId === cid);
  const alreadyLinked = channel.ownerUid === targetUid
    && targetAccount.channels?.[cid]
    && [...detachedUids].every(uid => !state.users[`pl_${uid}`]?.channels?.[cid])
    && attachedVideos.every(([, video]) => video?.createdBy === targetUid);
  if (alreadyLinked) { toast('This channel is already linked to the destination account'); return; }

  const targetName = String(targetAccount.profile?.username || (PIXLECT.user?.uid === targetUid ? PIXLECT.user.username : '') || 'User').trim().slice(0, 60) || 'User';
  if (!confirm(`Transfer primary channel "${channel.name || cid}" from UID ${sourceUid} to PIXLECT UID ${targetUid}? Its ${attachedVideos.length} attached video(s) will also be assigned to the destination account.`)) return;

  try {
    const now = Date.now();
    const updates = {
      [`pixeltube/channels/${cid}/ownerUid`]: targetUid,
      [`pixeltube/channels/${cid}/ownerUsername`]: targetName,
      [`pixeltube/users/pl_${targetUid}/channels/${cid}`]: true,
    };
    for (const detachedUid of detachedUids) {
      const detachedAccount = state.users[`pl_${detachedUid}`] || {};
      updates[`pixeltube/users/pl_${detachedUid}/channels/${cid}`] = null;
      if (detachedAccount.activeChannel === cid) {
        const remainingChannel = Object.keys(detachedAccount.channels || {}).find(id => id !== cid && state.channels[id]);
        updates[`pixeltube/users/pl_${detachedUid}/activeChannel`] = remainingChannel || null;
      }
    }
    if (!targetAccount.activeChannel || !state.channels[targetAccount.activeChannel]) {
      updates[`pixeltube/users/pl_${targetUid}/activeChannel`] = cid;
    }
    if (!targetAccount.profile?.username && targetName !== 'User') {
      updates[`pixeltube/users/pl_${targetUid}/profile`] = { username: targetName, updatedAt: now };
    }
    attachedVideos.forEach(([vid]) => {
      updates[`pixeltube/videos/${vid}/createdBy`] = targetUid;
    });
    await update(ref(db), updates);

    if (lastData) {
      lastData.channels[cid] = { ...channel, ownerUid: targetUid, ownerUsername: targetName };
      lastData.users = lastData.users || {};
      const target = lastData.users[`pl_${targetUid}`] || (lastData.users[`pl_${targetUid}`] = {});
      target.channels = { ...(target.channels || {}), [cid]: true };
      for (const detachedUid of detachedUids) {
        const detached = lastData.users[`pl_${detachedUid}`] || (lastData.users[`pl_${detachedUid}`] = {});
        detached.channels = { ...(detached.channels || {}) };
        delete detached.channels[cid];
        if (detached.activeChannel === cid) {
          detached.activeChannel = Object.keys(detached.channels).find(id => state.channels[id]) || null;
        }
      }
      if (!target.activeChannel || !state.channels[target.activeChannel]) target.activeChannel = cid;
      if (!target.profile?.username && targetName !== 'User') {
        target.profile = { username: targetName, updatedAt: now };
      }
      attachedVideos.forEach(([vid, video]) => { video.createdBy = targetUid; });
      applyData(lastData);
    }
    try {
      const { writeModerationAudit } = await import('./sec.js?v=32');
      await writeModerationAudit(CTX, 'channel-owner-recovered', 'channel', cid,
        `Transferred to PIXLECT UID ${targetUid}`, `Previous owner UID: ${channel.ownerUid}; videos reassigned: ${attachedVideos.length}`);
    } catch (_) {}
    toast(`Channel transferred to PIXLECT UID ${targetUid}${targetName !== 'User' ? ` (${targetName})` : ''}`);
    renderTopbar(); renderSidebar(); render(true);
  } catch (error) {
    toast('Could not recover account: ' + (error?.message || 'database error'));
  }
}

window.addEventListener('pixeltube:signin', pixlectSignIn);

document.addEventListener('submit', (e) => {
  const form = e.target.closest('[data-admin-recover-form]');
  if (!form) return;
  e.preventDefault();
  recoverPrimaryOwner(form.elements.sourceUid.value, form.elements.targetUid.value);
});

document.addEventListener('click', async (e) => {
  const sw = e.target.closest('[data-action="switch-channel"]');
  if (sw) {
    e.preventDefault(); const cid = sw.dataset.cid;
    if (cid) { await setActiveChannel(cid); closeModal(); renderTopbar(); renderSidebar(); render(true); }
    return;
  }
  if (e.target.id === 'makeActiveBtn') { await setActiveChannel(e.target.dataset.cid); renderTopbar(); renderSidebar(); render(true); return; }
  if (e.target.id === 'editChBtn') { promptEditChannel(CTX); return; }

  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  if (action === 'share-site' || action === 'buy-addon') { e.preventDefault(); handleCoinsClick(el); return; }
  const moreMenu = el.closest('.mini-more');
  if (moreMenu) moreMenu.open = false;
  if (action === 'menu') { e.preventDefault(); document.body.classList.toggle('nav-open'); return; }
  if (action === 'like') { e.preventDefault(); e.stopPropagation(); toggleLike(el.dataset.video); return; }
  if (action === 'dislike') { e.preventDefault(); e.stopPropagation(); toggleDislike(el.dataset.video); return; }
  if (action === 'sub') { e.preventDefault(); e.stopPropagation(); toggleSub(el.dataset.channel); return; }
  if (action === 'play-pause') {
    e.preventDefault(); e.stopPropagation();
    const player = el.closest('.player');
    const v = player ? player.querySelector('video') : null;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    return;
  }
  if (action === 'mute') {
    e.preventDefault(); 
    e.stopPropagation();
    // Try mini first, then player controls
    const mini = el.closest('.mini');
    const player = el.closest('.player');
    const v = mini ? mini.querySelector('video') : (player ? player.querySelector('video') : null);
    if (!v) return;
    
    // Fix: Toggle mute state and force volume to max
    v.muted = !v.muted; 
    v.volume = v.muted ? 0 : 1.0; 
    
    const label = v.muted ? 'Turn video sound on' : 'Turn video sound off';
    if (mini) {
      el.textContent = v.muted ? '🔇' : '🔊'; 
    } else {
      el.innerHTML = v.muted ? '<svg viewBox="0 0 24 24"><path d="M16.5 12A4.5 4.5 0 0 0 14 8.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73 4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8.97v6.02c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>';
    }
    el.setAttribute('aria-label', label); 
    el.title = label;
    return;
  }
  if (action === 'share') {
    e.preventDefault(); const url = location.origin + location.pathname + '#/watch/' + el.dataset.video;
    navigator.clipboard?.writeText(url).then(() => toast('Link copied'), () => toast(url)); return;
  }
  if (action === 'offline-save') {
    e.preventDefault(); const previousContent = el.innerHTML;
    el.disabled = true; el.textContent = 'Saving…';
    try {
      const vid = el.dataset.video;
      if (state.videos[vid]?.srcBackend === 'youtube') throw new Error('YouTube videos cannot be downloaded.');
      const sourceUrl = await storage.resolvePlaybackUrl(CTX, vid);
      if (!sourceUrl) throw new Error('Video source is unavailable.');
      await saveOfflineVideo(state.videos[vid], chanOf(vid), sourceUrl);
      toast('Video saved for offline playback'); render(true);
    } catch (error) {
      console.error('[main.js] offline download failed:', error);
      toast(error.message || 'Could not save this video offline');
      el.disabled = false; el.innerHTML = previousContent;
    }
    return;
  }
  if (action === 'offline-remove') {
    e.preventDefault();
    try { await removeOfflineVideo(el.dataset.video); applyData(lastData || {}); render(true); toast('Offline download removed'); }
    catch (error) { toast('Could not remove offline download'); }
    return;
  }
  if (action === 'report-video') { e.preventDefault(); promptReportVideo(CTX, el.dataset.video); return; }
  if (action === 'del-video') {
    e.preventDefault(); if (!confirm('Delete this video permanently?')) return;
    deleteVideo(el.dataset.video).then(() => { location.hash = '#/'; toast('Video deleted'); }); return;
  }
  if (action === 'admin-report-under-review') {
    e.preventDefault(); if (!isAdmin()) { toast('Admin only'); return; }
    const rid = el.dataset.rid; const report = state.reports?.[rid];
    if (!report) { toast('Report not found; refresh the report list'); return; }
    (async () => {
      try {
        const patch = { status: 'under-review', reviewStartedAt: Date.now(), reviewStartedBy: PIXLECT.user.username };
        if (state.mode === 'local' && localDB) { localDB.reports = localDB.reports || {}; localDB.reports[rid] = { ...report, ...patch }; persistLocal(); applyData(localDB); }
        else { await update(ref(db, `pixeltube/reports/${rid}`), patch); state.reports[rid] = { ...report, ...patch }; }
        try { const { writeModerationAudit } = await import('./sec.js?v=32'); await writeModerationAudit(CTX, 'report-under-review', 'report', rid); } catch (_) {}
        toast('Report marked under review'); render(true);
      } catch (err) { toast('Could not update report: ' + (err?.message || 'database error')); }
    })(); return;
  }
  if (action === 'admin-dismiss' || action === 'admin-resolve') {
    e.preventDefault(); if (!isAdmin()) { toast('Admin only'); return; }
    const rid = el.dataset.rid; const report = state.reports?.[rid];
    if (!report) { toast('Report not found; refresh the report list'); return; }
    const verb = action === 'admin-resolve' ? 'resolve' : 'dismiss';
    const note = prompt(`${verb === 'resolve' ? 'Resolution' : 'Dismissal'} note (optional; visible to admins):`, report.moderationNote || '');
    if (note === null) return;
    (async () => {
      try {
        const patch = { status: verb === 'resolve' ? 'resolved' : 'dismissed', resolvedAt: Date.now(), resolvedBy: PIXLECT.user.username, action: verb, moderationNote: note.trim().slice(0, 500) };
        if (state.mode === 'local' && localDB) { localDB.reports = localDB.reports || {}; localDB.reports[rid] = { ...report, ...patch }; persistLocal(); applyData(localDB); }
        else { await update(ref(db, `pixeltube/reports/${rid}`), patch); state.reports[rid] = { ...report, ...patch }; }
        try { const { writeModerationAudit } = await import('./sec.js?v=32'); await writeModerationAudit(CTX, `report-${verb === 'resolve' ? 'resolved' : 'dismissed'}`, 'report', rid, note.trim()); } catch (_) {}
        toast(verb === 'resolve' ? 'Report resolved' : 'Report dismissed'); render(true);
      } catch (err) { toast('Could not update report: ' + (err?.message || 'database error')); }
    })(); return;
  }
  if (action === 'admin-delete') {
    e.preventDefault(); if (!confirm('Delete this video permanently?')) return;
    (async () => {
      await deleteVideo(el.dataset.vid);
      try { await update(ref(db, `pixeltube/reports/${el.dataset.rid}`), { status: 'resolved', resolvedAt: Date.now(), resolvedBy: PIXLECT.user.username, action: 'deleted-video' }); } catch (_) {}
      toast('Video deleted and report resolved'); render(true);
    })(); return;
  }
  if (action === 'admin-suspend') {
    e.preventDefault(); const targetChannel = state.channels[el.dataset.cid];
    if (!targetChannel) { toast('Channel not found'); return; }
    if (el.dataset.cid === ('pl_' + targetChannel.ownerUid)) {
      if (!confirm('You are suspending this owner’s MAIN channel. Continue?')) return;
    }
    const reason = prompt('Reason shown to the channel owner:'); if (!reason || !reason.trim()) return;
    const daysRaw = prompt('Suspension duration in days (1–3650):', '7'); if (daysRaw === null) return;
    const days = Number(daysRaw);
    if (!Number.isInteger(days) || days < 1 || days > 3650) { toast('Enter a whole number from 1 to 3650 days'); return; }
    (async () => {
      const ok = await suspendChannel(CTX, el.dataset.cid, reason.trim(), days);
      if (!ok) return;
      if (el.dataset.rid) { try { await update(ref(db, `pixeltube/reports/${el.dataset.rid}`), { status: 'resolved', resolvedAt: Date.now(), resolvedBy: PIXLECT.user.username, action: 'suspended-channel' }); } catch (_) {} }
      render(true);
    })(); return;
  }
  if (action === 'admin-delete-standalone') {
    e.preventDefault(); if (!confirm('Delete this video permanently?')) return;
    deleteVideo(el.dataset.vid).then(() => { toast('Video deleted'); render(true); }); return;
  }
  if (action === 'admin-publishing-mode') {
    e.preventDefault(); const cid = el.dataset.cid;
    const current = String(state.channels[cid]?.publishingMode || 'FREE').toUpperCase() === 'REVIEW' ? 'REVIEW' : 'FREE';
    const next = current === 'REVIEW' ? 'FREE' : 'REVIEW';
    const reason = prompt(`Change this channel's publishing mode from ${current} to ${next}. Reason (optional):`, '');
    if (reason === null) return;
    import('./sec.js?v=32').then(({ setPublishingMode }) => setPublishingMode(CTX, cid, next, reason)).then(ok => { if (ok) render(true); }); return;
  }
  if (action === 'admin-review-approve' || action === 'admin-review-ignore' || action === 'admin-review-disapprove') {
    e.preventDefault(); const vid = el.dataset.vid;
    const decision = action === 'admin-review-approve' ? 'approve' : action === 'admin-review-ignore' ? 'ignore' : 'disapprove';
    let reason = '';
    if (decision === 'disapprove') { reason = prompt('Reason for disapproving this video (required; shown to the creator):', ''); if (reason === null) return; if (!reason.trim()) { toast('A disapproval reason is required'); return; } }
    const label = decision === 'approve' ? 'Approve this video and make it public?' : decision === 'ignore' ? 'Ignore this review item? The video will stay private.' : 'Disapprove this video? It will stay private.';
    if (!confirm(label)) return;
    import('./sec.js?v=32').then(({ reviewVideo }) => reviewVideo(CTX, vid, decision, reason)).then(ok => { if (ok) render(true); }); return;
  }
  if (action === 'admin-unsuspend') {
    e.preventDefault(); unsuspendChannel(CTX, el.dataset.cid).then(ok => { if (ok) render(true); }); return;
  }
  if (action === 'admin-flag-video') {
    e.preventDefault(); const vid = el.dataset.vid; const video = state.videos[vid]; if (!video || !isAdmin()) return;
    const current = (video.moderationTags || []).join(', ');
    const raw = prompt('Enter flag labels separated by commas (examples: AI, unsafe, #over10yrs). Leave blank to clear all flags:', current);
    if (raw === null) return;
    const tags = [...new Set(raw.split(',').map(t => t.trim().slice(0,40)).filter(Boolean))].slice(0,20);
    (async()=>{const ok=await adminPersistRecord('video',vid,{moderationTags:tags,moderation:{...(video.moderation||{}),flagged:tags.length>0,flaggedAt:Date.now(),flaggedBy:PIXLECT.user?.username||'admin'}}); if(ok){try{const {writeModerationAudit}=await import('./sec.js?v=32');await writeModerationAudit(CTX,'video-flagged','video',vid,tags.join(', '));}catch(_){} toast(tags.length?'Video flags saved':'Video flags cleared');render(true);}})(); return;
  }
  if (action === 'admin-video-toggle-restrict') {
    e.preventDefault(); const vid = el.dataset.vid; const v = state.videos[vid];
    if (!v || !isAdmin()) { toast('Admin only'); return; }
    const hidden = !!(v.moderation?.hidden || v.moderation?.restricted);
    const nextHidden = !hidden;
    if (!confirm(`${nextHidden ? 'Hide/restrict' : 'Restore public visibility for'} “${v.title || vid}”?`)) return;
    (async () => {
      const moderation = { ...(v.moderation || {}), hidden: nextHidden, restricted: nextHidden, visibilityChangedAt: Date.now(), visibilityChangedBy: PIXLECT.user?.username || 'admin' };
      const ok = await adminPersistRecord('video', vid, { moderation });
      if (ok) { try { const { writeModerationAudit } = await import('./sec.js?v=32'); await writeModerationAudit(CTX, nextHidden ? 'video-restricted' : 'video-restored', 'video', vid); } catch (_) {} toast(nextHidden ? 'Video hidden from public discovery' : 'Video visibility restored'); render(true); }
    })(); return;
  }
  if (action === 'admin-rename-video') {
    e.preventDefault(); const vid=el.dataset.vid; const v=state.videos[vid]; if(!v||!isAdmin())return;
    const title=prompt('New video title:',v.title||''); if(title===null)return; if(!title.trim()){toast('Title cannot be empty');return;}
    (async()=>{const ok=await adminPersistRecord('video',vid,{title:title.trim().slice(0,180),moderationLastRenamedAt:Date.now(),moderationLastRenamedBy:PIXLECT.user?.username||'admin'});if(ok){try{const {writeModerationAudit}=await import('./sec.js?v=32');await writeModerationAudit(CTX,'video-renamed','video',vid,'',`Old: ${v.title||''} → New: ${title.trim()}`);}catch(_){}toast('Video title updated');render(true);}})();return;
  }
  if (action === 'admin-verify-channel') {
    e.preventDefault(); const cid=el.dataset.cid; const ch=state.channels[cid]; if(!ch||!isAdmin())return;
    const verified=!ch.verified; if(!confirm(`${verified?'Grant':'Revoke'} verified badge for ${ch.name||cid}?`))return;
    adminPersistRecord('channel',cid,{verified,verifiedAt:verified?Date.now():null,verifiedBy:verified?(PIXLECT.user?.username||'admin'):null}).then(async ok=>{if(ok){try{const {writeModerationAudit}=await import('./sec.js?v=32');await writeModerationAudit(CTX,verified?'channel-verified':'channel-unverified','channel',cid);}catch(_){}toast(verified?'Channel verified':'Verification revoked');render(true);}});return;
  }
  if (action === 'admin-qvids-toggle') {
    e.preventDefault(); const cid=el.dataset.cid; const ch=state.channels[cid]; if(!ch||!isAdmin())return;
    const current=String(ch.publishingMode||'FREE').toUpperCase()==='REVIEW'?'REVIEW':'FREE'; const next=current==='REVIEW'?'FREE':'REVIEW';
    if(!confirm(`${next==='REVIEW'?'Enable QVids: every new upload from this channel must be approved before becoming public.':'Disable QVids: new uploads will follow normal publishing rules.'}\n\nChannel: ${ch.name||cid}`))return;
    import('./sec.js?v=32').then(({setPublishingMode})=>setPublishingMode(CTX,cid,next,'QVids toggle')).then(ok=>{if(ok)render(true);});return;
  }
  if (action === 'admin-channel-warn' || action === 'admin-channel-email') {
    e.preventDefault(); const cid=el.dataset.cid; const ch=state.channels[cid]; if(!ch||!isAdmin())return;
    const subject=prompt(action==='admin-channel-warn'?'Warning subject:':'Inbox message subject:',action==='admin-channel-warn'?'Community Guidelines warning':'Message from PIXELTube Admin'); if(subject===null)return;
    const reason=prompt(action==='admin-channel-warn'?'Warning reason / policy violated:':'Message to send to this channel owner:',''); if(reason===null)return;
    adminCreateModerationThread(cid,subject,reason,action==='admin-channel-warn'?'warning':'message').then(ok=>{if(ok)render(true);});return;
  }
  if (action === 'admin-warn-video') {
    e.preventDefault(); const vid=el.dataset.vid; const v=state.videos[vid]; const cid=el.dataset.cid||v?.channelId; if(!v||!cid||!isAdmin())return;
    const reason=prompt(`Warning for video “${v.title||vid}” — include the reason/policy:`, ''); if(reason===null)return;
    adminCreateModerationThread(cid,'Warning about video: '+(v.title||vid),reason,'video-warning',vid).then(ok=>{if(ok)render(true);});return;
  }
  if (action === 'admin-thread-reply') {
    e.preventDefault(); const cid=el.dataset.cid,tid=el.dataset.tid,ch=state.channels[cid],thread=ch?.moderationInbox?.[tid]; const box=document.querySelector(`[data-admin-thread-reply][data-cid="${CSS.escape(cid)}"][data-tid="${CSS.escape(tid)}"]`); const message=String(box?.value||'').trim();
    if(!isAdmin()||!ch||!thread||thread.closed){toast('This conversation is not available for replies');return;} if(!message){toast('Write a reply first');return;}
    const mid='m_'+Date.now().toString(36)+Math.random().toString(36).slice(2,5);const next={...thread,updatedAt:Date.now(),messages:{...(thread.messages||{}),[mid]:{senderUid:PIXLECT.user?.uid||'',senderName:PIXLECT.user?.username||'PIXELTube Admin',senderRole:'admin',text:message.slice(0,1000),ts:Date.now()}}};
    adminPersistRecord('channel',cid,{moderationInbox:{...(ch.moderationInbox||{}),[tid]:next}}).then(ok=>{if(ok){toast('Reply sent');render(true);}});return;
  }
  if (action === 'admin-thread-reopen') {
    e.preventDefault(); const cid=el.dataset.cid, tid=el.dataset.tid, ch=state.channels[cid], thread=ch?.moderationInbox?.[tid]; if(!isAdmin()||!ch||!thread||!thread.closed){toast('Only an administrator can reopen a closed conversation');return;} const next={...thread,closed:false,reopenedAt:Date.now(),reopenedBy:PIXLECT.user?.username||'admin',updatedAt:Date.now()}; adminPersistRecord('channel',cid,{moderationInbox:{...(ch.moderationInbox||{}),[tid]:next}}).then(ok=>{if(ok){toast('Conversation reopened');render(true);}}); return;
  }
  if (action === 'admin-thread-close') {
    e.preventDefault(); const cid=el.dataset.cid, tid=el.dataset.tid, ch=state.channels[cid], thread=ch?.moderationInbox?.[tid]; if(!ch||!thread||!isAdmin())return;
    if(!confirm('Close this conversation? The channel owner will no longer be able to reply to this thread.'))return;
    const next={...thread,closed:true,closedAt:Date.now(),closedBy:PIXLECT.user?.username||'admin',updatedAt:Date.now()};
    adminPersistRecord('channel',cid,{moderationInbox:{...(ch.moderationInbox||{}),[tid]:next}}).then(ok=>{if(ok){toast('Conversation closed');render(true);}});return;
  }
  if (action === 'admin-recover-primary-owner') {
    e.preventDefault();
    const cid = el.dataset.cid;
    const sourceUid = cid?.startsWith('pl_') ? cid.slice(3) : '';
    recoverPrimaryOwner(sourceUid, PIXLECT.user?.uid);
    return;
  }
  if (action === 'admin-channel-delete') {
    e.preventDefault(); const cid=el.dataset.cid, ch=state.channels[cid]; if(!ch||!isAdmin())return;
    const ownedVideos=Object.values(state.videos||{}).filter(v=>v.channelId===cid);
    if(ownedVideos.length){toast(`Delete or reassign the ${ownedVideos.length} video(s) first. Channel deletion will not cascade-delete content.`);return;}
    if(!confirm(`Permanently delete channel “${ch.name||cid}”? This cannot be undone.`))return;
    (async()=>{try{if(state.mode==='local'&&localDB){delete localDB.channels[cid];persistLocal();applyData(localDB);}else{await remove(ref(db,`pixeltube/channels/${cid}`));if(ch.ownerUid)await remove(ref(db,`pixeltube/users/pl_${ch.ownerUid}/channels/${cid}`));}toast('Channel deleted');location.hash='#/admin/users';render(true);}catch(err){toast('Could not delete channel: '+(err?.message||'database error'));}})();return;
  }
  if (action === 'admin-add') {
    e.preventDefault(); if (!isAdmin()) { toast('Admin only'); return; }
    const box = document.getElementById('newAdminUid');
    const raw = String(box?.value || '').trim();
    if (!raw) { toast('Paste a PIXLECT UID first'); return; }
    const uid = raw.replace(/^pl_/, '');
    if (state.admins && (state.admins[uid] || state.admins['pl_' + uid])) { toast('That user is already an admin'); return; }
    (async () => {
      try {
        const entry = { username: '', addedBy: PIXLECT.user?.username || 'admin', addedAt: Date.now() };
        if (state.mode === 'local' && localDB) {
          localDB.admins = localDB.admins || {}; localDB.admins[uid] = entry; persistLocal(); applyData(localDB);
        } else {
          if (!db) throw new Error('Firebase is not connected');
          await set(ref(db, `pixeltube/admins/${uid}`), entry);
          state.admins[uid] = entry;
        }
        try { const { writeModerationAudit } = await import('./sec.js?v=32'); await writeModerationAudit(CTX, 'admin-promoted', 'user', uid); } catch (_) {}
        toast('Admin added'); render(true);
      } catch (err) { toast('Could not add admin: ' + (err?.message || 'database error')); }
    })();
    return;
  }
  if (action === 'admin-revoke') {
    e.preventDefault(); if (!isAdmin()) { toast('Admin only'); return; }
    const uid = el.dataset.uid;
    if (HARDCODED_ADMIN_UIDS.has(String(uid).replace(/^pl_/, ''))) { toast('Hardcoded super admins cannot be revoked'); return; }
    if (!confirm(`Revoke admin access for ${uid}?`)) return;
    (async () => {
      try {
        if (state.mode === 'local' && localDB) {
          if (localDB.admins) { delete localDB.admins[uid]; delete localDB.admins['pl_' + uid]; } persistLocal(); applyData(localDB);
        } else {
          if (!db) throw new Error('Firebase is not connected');
          await remove(ref(db, `pixeltube/admins/${uid}`));
          await remove(ref(db, `pixeltube/admins/pl_${uid}`));
          delete state.admins[uid]; delete state.admins['pl_' + uid];
        }
        try { const { writeModerationAudit } = await import('./sec.js?v=32'); await writeModerationAudit(CTX, 'admin-revoked', 'user', uid); } catch (_) {}
        toast('Admin revoked'); render(true);
      } catch (err) { toast('Could not revoke admin: ' + (err?.message || 'database error')); }
    })();
    return;
  }
  if (action === 'admin-bulk-flag') {
    e.preventDefault(); const ids=[...document.querySelectorAll('[data-admin-video-select]:checked')].map(x=>x.value); if(!ids.length){toast('Select at least one video');return;}
    const raw=prompt(`Flags for ${ids.length} selected video(s), comma-separated (e.g. AI, unsafe, #over10yrs):`,'');if(raw===null)return; const tags=[...new Set(raw.split(',').map(t=>t.trim().slice(0,40)).filter(Boolean))].slice(0,20);
    (async()=>{let okCount=0;for(const vid of ids){const v=state.videos[vid];if(v&&await adminPersistRecord('video',vid,{moderationTags:tags,moderation:{...(v.moderation||{}),flagged:tags.length>0,flaggedAt:Date.now(),flaggedBy:PIXLECT.user?.username||'admin'}}))okCount++;}toast(`Updated flags on ${okCount}/${ids.length} videos`);render(true);})();return;
  }
  if (['admin-bulk-hide', 'admin-bulk-restore', 'admin-bulk-approve', 'admin-bulk-ignore', 'admin-bulk-disapprove'].includes(action)) {
    e.preventDefault();
    if (!isAdmin()) { toast('Admin only'); return; }
    const ids = [...document.querySelectorAll('[data-admin-video-select]:checked')].map(box => box.value);
    if (!ids.length) { toast('Select at least one video'); return; }
    let reason = '';
    if (action === 'admin-bulk-disapprove') { reason = prompt('Reason for declining all selected videos (required):', ''); if (reason === null) return; if (!reason.trim()) { toast('A reason is required'); return; } }
    const label = ({'admin-bulk-hide':'hide/restrict','admin-bulk-restore':'restore visibility for','admin-bulk-approve':'approve','admin-bulk-ignore':'ignore review for','admin-bulk-disapprove':'decline'})[action];
    if (!confirm(`${label} ${ids.length} selected video(s)?`)) return;
    (async () => {
      let success = 0;
      for (const vid of ids) {
        const video = state.videos[vid]; if (!video) continue;
        let ok = false;
        if (action === 'admin-bulk-hide' || action === 'admin-bulk-restore') {
          const hidden = action === 'admin-bulk-hide';
          ok = await adminPersistRecord('video', vid, { moderation: { ...(video.moderation || {}), hidden, restricted: hidden, visibilityChangedAt: Date.now(), visibilityChangedBy: PIXLECT.user?.username || 'admin' } });
          if (ok) { try { const { writeModerationAudit } = await import('./sec.js?v=32'); await writeModerationAudit(CTX, hidden ? 'video-restricted' : 'video-restored', 'video', vid); } catch (_) {} }
        } else {
          const decision = action === 'admin-bulk-approve' ? 'approve' : action === 'admin-bulk-ignore' ? 'ignore' : 'disapprove';
          ok = await (await import('./sec.js?v=32')).reviewVideo(CTX, vid, decision, reason);
        }
        if (ok) success++;
      }
      toast(`Updated ${success}/${ids.length} selected videos`); render(true);
    })(); return;
  }
  if (action === 'admin-bulk-delete') {
    e.preventDefault(); const ids=[...document.querySelectorAll('[data-admin-video-select]:checked')].map(x=>x.value); if(!ids.length){toast('Select at least one video');return;}
    if(!confirm(`Permanently delete ${ids.length} selected video(s)? This cannot be undone.`))return;
    (async()=>{let count=0;for(const vid of ids){try{await deleteVideo(vid);if(!state.videos[vid])count++;}catch(err){console.error(err);}}toast(`Deleted ${count}/${ids.length} selected videos`);render(true);})();return;
  }
  if (action === 'inbox-new') {
    e.preventDefault(); if (!isAdmin()) { toast('Only PIXELTube Admin can start an admin inbox conversation'); return; } if(!PIXLECT.user){pixlectSignIn();return;} const cid=document.getElementById('inboxNewChannel')?.value; const ch=state.channels[cid]; const type=String(document.getElementById('inboxNewType')?.value||'message'); const subject=String(document.getElementById('inboxNewSubject')?.value||'').trim() || (type==='appeal'?'Appeal a moderation decision':'Message to PIXELTube moderation'); const message=String(document.getElementById('inboxNewMessage')?.value||'').trim();
    if(!ch||ch.ownerUid!==PIXLECT.user.uid){toast('Choose one of your channels');return;} if(!message){toast('Write a message first');return;}
    const now=Date.now(),tid='user_'+now.toString(36)+Math.random().toString(36).slice(2,6),mid='m_'+now.toString(36); const thread={id:tid,type:type==='appeal'?'user-appeal':'user-message',subject:subject.slice(0,120),reason:message.slice(0,1000),closed:false,createdAt:now,updatedAt:now,createdBy:PIXLECT.user.username||'channel owner',messages:{[mid]:{senderUid:PIXLECT.user.uid,senderName:PIXLECT.user.username||'Channel owner',senderRole:'user',text:message.slice(0,1000),ts:now}}};
    (async()=>{try{if(state.mode==='local'&&localDB){localDB.channels[cid]={...ch,moderationInbox:{...(ch.moderationInbox||{}),[tid]:thread}};persistLocal();applyData(localDB);}else{await set(ref(db,`pixeltube/channels/${cid}/moderationInbox/${tid}`),thread);state.channels[cid]={...ch,moderationInbox:{...(ch.moderationInbox||{}),[tid]:thread}};}toast('Message sent to moderation');render(true);}catch(err){toast('Could not send message: '+(err?.message||'database error'));}})();return;
  }
  if (action === 'inbox-reopen') {
    e.preventDefault(); if (!isAdmin()) { toast('Only PIXELTube Admin can reopen a conversation'); return; }
    const cid = el.dataset.cid, tid = el.dataset.tid, ch = state.channels[cid], thread = ch?.moderationInbox?.[tid];
    if (!PIXLECT.user || !ch || ch.ownerUid !== PIXLECT.user.uid || !thread) { toast('You cannot reopen this conversation'); return; }
    if (!confirm('Reopen this conversation so you can reply again?')) return;
    const next = { ...thread, closed: false, reopenedAt: Date.now(), reopenedBy: PIXLECT.user.username || 'channel owner', updatedAt: Date.now() };
    (async () => { try { if (state.mode === 'local' && localDB) { localDB.channels[cid] = { ...ch, moderationInbox: { ...(ch.moderationInbox || {}), [tid]: next } }; persistLocal(); applyData(localDB); } else { await update(ref(db, `pixeltube/channels/${cid}/moderationInbox/${tid}`), next); state.channels[cid] = { ...ch, moderationInbox: { ...(ch.moderationInbox || {}), [tid]: next } }; } toast('Conversation reopened'); render(true); } catch (err) { toast('Could not reopen conversation: ' + (err?.message || 'database error')); } })();
    return;
  }
  if (action === 'inbox-reply') {
    e.preventDefault(); const cid=el.dataset.cid,tid=el.dataset.tid,ch=state.channels[cid],thread=ch?.moderationInbox?.[tid]; const box=document.querySelector(`[data-inbox-reply][data-cid="${CSS.escape(cid)}"][data-tid="${CSS.escape(tid)}"]`); const message=String(box?.value||'').trim();
    if(!PIXLECT.user||!ch||ch.ownerUid!==PIXLECT.user.uid){toast('You cannot reply to this channel thread');return;} if(!thread||!Object.values(thread.messages||{}).some(m=>m && m.senderRole==='admin') && thread.createdByRole!=='admin'){toast('You can only reply to conversations started by PIXELTube Admin');return;} if(thread.closed){toast('This admin conversation is closed. Only an administrator can reopen it.');return;} if(!message){toast('Write a message first');return;}
    const mid='m_'+Date.now().toString(36)+Math.random().toString(36).slice(2,5); const next={...thread,updatedAt:Date.now(),messages:{...(thread.messages||{}),[mid]:{senderUid:PIXLECT.user.uid,senderName:PIXLECT.user.username||'Channel owner',senderRole:'user',text:message.slice(0,1000),ts:Date.now()}}};
    (async()=>{try{if(state.mode==='local'&&localDB){localDB.channels[cid]={...ch,moderationInbox:{...(ch.moderationInbox||{}),[tid]:next}};persistLocal();applyData(localDB);}else{await update(ref(db,`pixeltube/channels/${cid}/moderationInbox/${tid}`),next);state.channels[cid]={...ch,moderationInbox:{...(ch.moderationInbox||{}),[tid]:next}};}toast('Reply sent');render(true);}catch(err){toast('Could not send reply: '+(err?.message||'database error'));}})();return;
  }

  if (action === 'pl-add') { e.preventDefault(); addToPlaylist(el.dataset.pid, el.dataset.vid); toast('Added to playlist'); return; }
  if (action === 'pl-remove') { e.preventDefault(); removeFromPlaylist(el.dataset.pid, el.dataset.vid); toast('Removed from playlist'); render(true); return; }
});

document.addEventListener('play', (e) => {
  const v = e.target;
  if (v.tagName === 'VIDEO' && v.dataset.vid) registerView(v.dataset.vid);
}, true);

document.addEventListener('click', (e) => {
  if (e.target.id === 'emptyCreateChannel') promptCreateChannel(CTX);
  if (e.target.id === 'studioCreateChannel') promptCreateChannel(CTX);
  if (e.target.id === 'newPlaylistBtn') {
    const name = prompt('Playlist name:');
    if (name) createPlaylist(name).then(pid => { if (pid) location.hash = '#/playlist/' + pid; });
  }
  if (e.target.id === 'plDeleteBtn') {
    const pid = state.route[1];
    if (!confirm('Delete this playlist?')) return;
    deletePlaylist(pid).then(() => { location.hash = '#/playlists'; toast('Playlist deleted'); });
  }
});

// PIXELTube V3 admin controls: flags, verification, channel inbox and bulk selection.
async function adminPersistRecord(type, id, patch) {
  if (!isAdmin()) { toast('Admin only'); return false; }
  const collection = type === 'video' ? 'videos' : 'channels';
  const existing = state[collection]?.[id];
  if (!existing) { toast(`${type} not found`); return false; }
  try {
    if (state.mode === 'local' && localDB) {
      localDB[collection] = localDB[collection] || {};
      localDB[collection][id] = { ...existing, ...patch };
      persistLocal(); applyData(localDB);
    } else {
      if (!db) throw new Error('Firebase is not connected');
      await update(ref(db, `pixeltube/${collection}/${id}`), patch);
      state[collection][id] = { ...existing, ...patch };
    }
    return true;
  } catch (error) { console.error('[admin] record update failed', error); toast('Could not save: ' + (error?.message || 'database error')); return false; }
}

async function adminCreateModerationThread(cid, subject, reason, type = 'warning', videoId = '') {
  if (!isAdmin()) { toast('Admin only'); return false; }
  const channel = state.channels[cid];
  if (!channel) { toast('Channel not found'); return false; }
  if (!reason.trim()) { toast('A reason/message is required'); return false; }
  const now = Date.now();
  const tid = 'mod_' + now.toString(36) + Math.random().toString(36).slice(2, 7);
  const thread = { id: tid, type, subject: String(subject).slice(0,120), reason: String(reason).slice(0,1000), videoId: videoId || '', closed: false, createdAt: now, updatedAt: now, createdBy: PIXLECT.user?.username || 'admin', messages: { ['m_' + now.toString(36)]: { senderUid: PIXLECT.user?.uid || '', senderName: PIXLECT.user?.username || 'PIXELTube Admin', senderRole: 'admin', text: String(reason).slice(0,1000), ts: now } } };
  try {
    const inbox = { ...(channel.moderationInbox || {}), [tid]: thread };
    const ok = await adminPersistRecord('channel', cid, { moderationInbox: inbox });
    if (!ok) return false;
    try { const { writeModerationAudit } = await import('./sec.js?v=32'); await writeModerationAudit(CTX, type, 'channel', cid, reason, subject + (videoId ? ` · video ${videoId}` : '')); } catch (e) {}
    toast('Message sent to the channel moderation inbox'); return true;
  } catch (e) { console.error(e); toast('Could not send inbox message'); return false; }
}

document.addEventListener('change', (event) => {
  if (event.target.matches('[data-admin-select-all]')) {
    document.querySelectorAll('[data-admin-video-select]').forEach(box => { box.checked = event.target.checked; });
  }
});

function wireSearchInput() {
  const input = document.getElementById('searchInput');
  if (!input) return;
  let debounce = null;
  input.addEventListener('input', (e) => {
    state.search = e.target.value;
    if (state.route[0] !== 'home' && state.search.trim()) location.hash = '#/';
    else render(true);
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      const q = state.search.trim();
      if (q.length >= 2) pushSearchHistory(q);
    }, 900);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = state.search.trim();
      if (q.length >= 2) pushSearchHistory(q);
    }
  });
}
function wireClearHistory() {
  document.addEventListener('click', (e) => {
    if (e.target.id === 'clearHistoryBtn') {
      clearSearchHistory();
      toast('Search history cleared');
      render(true);
    }
  });
}

wireSearchInput();
wireClearHistory();

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  return parts.length ? parts : ['home'];
}

window.addEventListener('hashchange', () => {
  if (window.PIXELArcade && typeof window.PIXELArcade.dispose === 'function') {
    try { window.PIXELArcade.dispose(); } catch (e) { /* game already gone */ }
  }
  clearOfflinePlaybackUrls();
  if (commentsUnsub) { commentsUnsub(); commentsUnsub = null; }
  state.route = parseRoute();
  /* Legacy #/ai link → offline game. #/arcade is its own page now. */
  if (state.route[0] === 'ai') {
    state.route = ['game'];
    history.replaceState(null, '', '#/game');
  }
  document.body.classList.remove('nav-open');
  render(true);
});

console.log('[main.js] bootstrapping PIXELTube');

/* Force Studio / Admin route when loaded as creator.html / admin.html */
if (document.body.dataset.page === 'creator') {
  location.hash = '#/studio';
}
if (document.body.dataset.page === 'admin') {
  location.hash = '#/admin/dashboard';
}

state.route = parseRoute();
if (state.route[0] === 'ai') {
  state.route = ['game'];
  history.replaceState(null, '', '#/game');
}
renderTopbar();
renderSidebar();
initSupport();
render(true);
showUpdatedTermsConsent();
boot();

function syncConnectionUI() {
  const inGame = state.route[0] === 'game';
  if (inGame && window.PIXELArcade && typeof window.PIXELArcade.dispose === 'function') {
    try { window.PIXELArcade.dispose(); } catch (error) { /* game already gone */ }
  }
  renderSidebar();
  if (inGame) render(true);
  else syncDynamic();
}
window.addEventListener('online', syncConnectionUI);
window.addEventListener('offline', syncConnectionUI);
function initCustomPlayer(video) {
  const player = video.closest('.player');
  if (!player || player.dataset.ptBound === '1') return;
  player.dataset.ptBound = '1';
  initAdBreaks(video, player);

  const playBtn = player.querySelector('[data-pt-action="toggle"].play-pause');
  const bigPlay = player.querySelector('.pt-big-play');
  const muteBtn = player.querySelector('[data-pt-action="mute"]');
  const seek = player.querySelector('.seek');
  const timeCur = player.querySelector('.time-current');
  const timeDur = player.querySelector('.time-duration');
  const fsBtn = player.querySelector('[data-pt-action="fullscreen"]');

  const fmtTime = (s) => {
    if (!isFinite(s) || s < 0) return '0:00';
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = Math.floor(s % 60);
    return (h > 0 ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
  };

  const syncPlayIcon = () => {
    const playing = !video.paused;
    if (playBtn) playBtn.innerHTML = playing
      ? '<svg viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
    if (playBtn) playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    if (bigPlay) bigPlay.style.display = playing ? 'none' : '';
    player.classList.toggle('is-playing', playing);
  };

  const syncMuteIcon = () => {
    const muted = video.muted || video.volume === 0;
    if (muteBtn) muteBtn.innerHTML = muted
      ? '<svg viewBox="0 0 24 24"><path d="M16.5 12A4.5 4.5 0 0 0 14 8.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73 4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8.97v6.02c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>';
    if (muteBtn) { muteBtn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute'); muteBtn.title = muted ? 'Unmute' : 'Mute'; }
  };

  const togglePlay = () => { if (video.paused) video.play().catch(() => {}); else video.pause(); };
  const toggleMute = () => { video.muted = !video.muted; if (!video.muted && video.volume === 0) video.volume = 1; syncMuteIcon(); };

  playBtn?.addEventListener('click', (e) => { e.preventDefault(); togglePlay(); });
  bigPlay?.addEventListener('click', (e) => { e.preventDefault(); togglePlay(); });
  muteBtn?.addEventListener('click', (e) => { e.preventDefault(); toggleMute(); });
  video.addEventListener('click', togglePlay);
  video.addEventListener('play', syncPlayIcon);
  video.addEventListener('pause', syncPlayIcon);
  video.addEventListener('volumechange', syncMuteIcon);

  if (seek) {
    seek.addEventListener('input', (e) => {
      if (!isFinite(video.duration)) return;
      video.currentTime = (Number(e.target.value) / 100) * video.duration;
    });
  }
  video.addEventListener('timeupdate', () => {
    if (!isFinite(video.duration)) return;
    if (seek) seek.value = String((video.currentTime / video.duration) * 100);
    if (timeCur) timeCur.textContent = fmtTime(video.currentTime);
  });
  video.addEventListener('loadedmetadata', () => { if (timeDur) timeDur.textContent = fmtTime(video.duration); syncPlayIcon(); syncMuteIcon(); });
  video.addEventListener('durationchange', () => { if (timeDur) timeDur.textContent = fmtTime(video.duration); });

  fsBtn?.addEventListener('click', (e) => {
    e.preventDefault();
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else (player.requestFullscreen || player.webkitRequestFullscreen || (() => {})).call(player);
  });

  syncPlayIcon();
  syncMuteIcon();
}
