/* ============================================================
   PIXELTube — storage.js
   Backend abstraction for video uploads and playback.

   Routing:
     Uploads <= 5 MB → Firebase/RTDB (base64) directly
     Uploads > 5 MB  → Bunny Stream (primary) → Firebase/RTDB fallback

   V2.1 note (resolved): the Bunny API key now lives only in
   backend/data.env. The frontend asks POST /api/uploads/init for a
   pre-signed tus payload — the key never reaches the browser. A
   locally configured key (./data.env) is still honoured as fallback.

   Public API:
     uploadVideo(ctx, file, vid, kind, onProgress)
     uploadFromUrl(url)
     resolvePlaybackUrl(ctx, vid)
     deleteVideoSource(ctx, vid)
     capabilities                    ← static capability snapshot
   ============================================================ */
import { loadEnv, getEnv, apiBase } from './env.js';
import {
  FIREBASE_DATASET02,
  FIREBASE_DATASET03,
  RTDB_FALLBACK_ORDER,
  FIREBASE_DATASET02_DB,
  FIREBASE_DATASET03_DB
} from './firebase-configs.js';
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getDatabase, ref, set, get } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";


/* ------------------------------------------------------------
   Upload plans

   Standard channels: 5 GB stored, 5 GB per rolling 7 days.
   Verified channels: 10 GB stored, no weekly cap.
   The quota ledger lives at pixeltube/quotas/<uid>/uploads/<vid>
   so usage survives reloads and follows the account, not a device.
   Deleted uploads are marked deleted: they free storage but keep counting
   toward the rolling weekly allowance for the rest of its 7-day window.
   ------------------------------------------------------------ */
export const GB = 1024 * 1024 * 1024;
export const STANDARD_STORAGE_BYTES = 5 * GB;
export const VERIFIED_STORAGE_BYTES = 10 * GB;
export const STANDARD_WEEKLY_BYTES  = 5 * GB;
export const QUOTA_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export const BASE_UPLOAD_BYTES      = STANDARD_STORAGE_BYTES; // kept for older imports
export const VERIFIED_UPLOAD_BYTES  = VERIFIED_STORAGE_BYTES;
export const MAX_LONG_UPLOAD_BYTES  = STANDARD_STORAGE_BYTES;
export const MAX_MINI_UPLOAD_BYTES  = STANDARD_STORAGE_BYTES;
export const FALLBACK_MAX_BYTES     = 500 * 1024 * 1024; // base64 fallback ceiling

/* Extra allowance bought with Pixelated Coins. It raises both the stored
   total and the weekly cap, so the space paid for is actually usable. */
let planBonusBytes = 0;
export function setPlanBonusBytes(bytes) { planBonusBytes = Math.max(0, Number(bytes) || 0); }

export function quotaPlan(channel) {
  const verified = !!(channel && channel.verified);
  return {
    verified,
    name: verified ? 'Verified' : 'Standard',
    bonusBytes: planBonusBytes,
    storageBytes: (verified ? VERIFIED_STORAGE_BYTES : STANDARD_STORAGE_BYTES) + planBonusBytes,
    weeklyBytes: verified ? 0 : STANDARD_WEEKLY_BYTES + planBonusBytes
  };
}

/* Uploads under 10 MB are always free: they never hit the allowance gate
   and never cost Pixelated Coins. They are still recorded in the ledger. */
export const FREE_UPLOAD_BYTES = 10 * 1024 * 1024;
export const isFreeUpload = (bytes) => (Number(bytes) || 0) < FREE_UPLOAD_BYTES;

/** Bytes still missing for an upload of `bytes`, across storage and weekly caps (0 = fits). */
export function quotaShortfall(quota, bytes) {
  if (!quota) return 0;
  const size = Math.max(0, Number(bytes) || 0);
  const storageGap = size - quota.remaining;
  const weeklyGap = quota.verified ? 0 : size - quota.weeklyRemaining;
  return Math.max(0, storageGap, weeklyGap);
}

/** Total storage allowance for a channel. */
export function uploadLimitBytes(channel) {
  return quotaPlan(channel).storageBytes;
}

/** Weekly upload allowance (0 = no weekly cap). */
export function weeklyLimitBytes(channel) {
  return quotaPlan(channel).weeklyBytes;
}

function resetLabel(ts) {
  try {
    return new Date(ts).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  } catch (_) { return 'soon'; }
}

function quotaNode(ctx, uid) {
  return `pixeltube/quotas/${uid}/uploads`;
}

/** Read the account's quota ledger and combine it with older videos
    that were published before byte sizes were recorded. */
export async function readQuota(ctx, channel) {
  const plan = quotaPlan(channel);
  const uid = ctx?.PIXLECT?.user?.uid || '';
  const now = Date.now();
  const out = {
    ...plan,
    used: 0,
    weeklyUsed: 0,
    remaining: plan.storageBytes,
    weeklyRemaining: plan.weeklyBytes || Infinity,
    resetAt: 0,
    entries: 0
  };
  if (!uid || !ctx?.db || !ctx?.ref || !ctx?.get) return out;

  const entries = {};
  try {
    const snap = await ctx.get(ctx.ref(ctx.db, quotaNode(ctx, uid)));
    const data = snap.val() || {};
    for (const [id, entry] of Object.entries(data)) {
      if (entry && typeof entry === 'object') entries[id] = entry;
    }
  } catch (err) {
    console.warn('[storage] quota read failed:', err?.message || err);
  }

  const add = (bytes, at, deleted = false) => {
    const b = Math.max(0, Number(bytes) || 0);
    if (!b) return;
    if (!deleted) {
      out.used += b;
      out.entries += 1;
    }
    // Deleted uploads still count against the rolling weekly allowance,
    // otherwise delete + reupload would make the weekly cap meaningless.
    if (at > now - QUOTA_WINDOW_MS) {
      out.weeklyUsed += b;
      const expires = at + QUOTA_WINDOW_MS;
      out.resetAt = out.resetAt ? Math.min(out.resetAt, expires) : expires;
    }
  };

  for (const entry of Object.values(entries)) add(entry.bytes, Number(entry.at) || 0, !!entry.deleted);

  // Videos from before quota tracking: count them once, as long as they
  // have a recorded byte size and no ledger entry of their own.
  const videos = Object.values(ctx.state?.videos || {});
  for (const v of videos) {
    if (!v || v.createdBy !== uid || entries[v.id]) continue;
    add(v.bytes, Number(v.createdAt) || 0);
  }

  out.remaining = Math.max(0, plan.storageBytes - out.used);
  out.weeklyRemaining = plan.weeklyBytes ? Math.max(0, plan.weeklyBytes - out.weeklyUsed) : Infinity;
  return out;
}

/** Synchronous policy check used by the form and again before upload. */
export function checkQuota(quota, bytes) {
  if (!quota) return { ok: true };
  const size = Math.max(0, Number(bytes) || 0);
  if (size > quota.storageBytes) {
    return {
      ok: false,
      code: 'storage_limit',
      message: `${quota.name} channels can store ${quota.storageBytes / GB} GB. This file is ${(size / GB).toFixed(2)} GB.`
    };
  }
  if (size > quota.remaining) {
    return {
      ok: false,
      code: 'storage_limit',
      message: `Not enough space: ${(quota.used / GB).toFixed(2)} GB of ${quota.storageBytes / GB} GB used, ${(quota.remaining / GB).toFixed(2)} GB left. ` +
        'Delete a video, or spend Pixelated Coins to upload past your allowance.'
    };
  }
  if (!quota.verified && size > quota.weeklyRemaining) {
    return {
      ok: false,
      code: 'weekly_limit',
      message: `Weekly limit reached: you can upload ${(quota.weeklyBytes / GB).toFixed(0)} GB every 7 days. ${(quota.weeklyRemaining / GB).toFixed(2)} GB left${quota.resetAt ? ' until ' + resetLabel(quota.resetAt) : ''}.`
    };
  }
  return { ok: true };
}

/** Record a successful upload in the account ledger. */
export async function recordUsage(ctx, vid, bytes, channel) {
  const uid = ctx?.PIXLECT?.user?.uid || '';
  const size = Math.max(0, Number(bytes) || 0);
  if (!uid || !size || !ctx?.db || !ctx?.ref || !ctx?.set) return;
  try {
    await ctx.set(ctx.ref(ctx.db, `${quotaNode(ctx, uid)}/${vid}`), {
      bytes: size,
      at: Date.now(),
      channelId: channel?.id || '',
      verified: !!channel?.verified
    });
  } catch (err) {
    console.warn('[storage] quota record failed:', err?.message || err);
  }
}

/** Mark a deleted video as gone. The bytes stay in the ledger so the
    rolling weekly allowance still counts them; storage usage ignores them. */
export async function removeUsage(ctx, vid, ownerUid) {
  const uid = ownerUid || ctx?.PIXLECT?.user?.uid || '';
  if (!uid || !ctx?.db || !ctx?.ref || !ctx?.update) return;
  try {
    await ctx.update(ctx.ref(ctx.db, `${quotaNode(ctx, uid)}/${vid}`), {
      deleted: true,
      deletedAt: Date.now()
    });
  } catch (err) {
    console.warn('[storage] quota cleanup failed:', err?.message || err);
  }
}
let BUNNY_LIBRARY_ID = '';
let BUNNY_API_KEY    = '';
let BUNNY_CDN_HOST   = '';

const TUS_ENDPOINT = 'https://video.bunnycdn.com/tusupload';

function applyEnv() {
  const env = getEnv();
  BUNNY_LIBRARY_ID = env.BUNNY_LIBRARY_ID     || '';
  BUNNY_API_KEY    = env.BUNNY_STREAM_API_KEY || '';
  BUNNY_CDN_HOST   = env.BUNNY_CDN_HOST       || '';
}

async function ensureEnv() {
  applyEnv();
  if (BUNNY_LIBRARY_ID && BUNNY_API_KEY && BUNNY_CDN_HOST) return;
  await loadEnv();
  applyEnv();
}

loadEnv().then(() => {
  applyEnv();
  const library = !!BUNNY_LIBRARY_ID;
  const key     = !!BUNNY_API_KEY;
  const cdn     = !!BUNNY_CDN_HOST;
  console.log(
    '[storage] env ready:',
    'library=' + (library ? '✓' : '✗'),
    'key='     + (key     ? '✓' : '—'),
    'cdn='     + (cdn     ? '✓' : '—')
  );
  if (!library) {
    console.error('[storage] BUNNY_LIBRARY_ID is missing. Bunny playback and uploads are unavailable; Firebase fallback will be used.');
  }
  if (key) {
    console.warn('[storage] BUNNY_STREAM_API_KEY found in the browser — remove it from data.env / env vars; the backend should hold it.');
  }
  if (!cdn) {
    console.warn('[storage] BUNNY_CDN_HOST missing — Bunny CDN playback unavailable in this build.');
  }
  console.info('[storage] Bunny API key is held server-side; uploads are pre-signed by the backend (/api/uploads/init).');
}).catch((err) => {
  console.warn('[storage] env load failed:', err?.message || err);
});

export const capabilities = {
  bunnyUploads: false,
  cdnPlayback: false,
  firebaseFallbackUploads: true,
  fallbackMaxBytes: FALLBACK_MAX_BYTES
};

function refreshCapabilities() {
  capabilities.bunnyUploads = !!(BUNNY_LIBRARY_ID && BUNNY_API_KEY && BUNNY_CDN_HOST);
capabilities.rtdbFallbackUploads = true;  // Try RTDB when Bunny fails
  capabilities.cdnPlayback  = !!BUNNY_CDN_HOST;
}
loadEnv().then(refreshCapabilities).catch(() => {});

async function bunnyCreateVideo(title) {
  await ensureEnv();
  if (!BUNNY_LIBRARY_ID || !BUNNY_API_KEY) {
    throw new Error('Bunny Stream not configured — set BUNNY_LIBRARY_ID and BUNNY_STREAM_API_KEY');
  }

  const res = await fetch(
    `https://video.bunnycdn.com/library/${BUNNY_LIBRARY_ID}/videos`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'AccessKey': BUNNY_API_KEY
      },
      body: JSON.stringify({ title })
    }
  );

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Bunny create video failed (${res.status}): ${txt.slice(0, 200)}`);
  }

  const data = await res.json();
  const videoId = data.guid;
  if (!videoId) throw new Error('Bunny did not return a video guid');

  const expirationTime = Math.floor(Date.now() / 1000) + 86400;
  const signatureInput = `${BUNNY_LIBRARY_ID}${BUNNY_API_KEY}${expirationTime}${videoId}`;
  const signature = await sha256Hex(signatureInput);

  return { videoId, signature, expirationTime, libraryId: BUNNY_LIBRARY_ID };
}

/* Backend upload init — dual-end path.
   The backend creates the Bunny video and signs the tus payload with
   the API key held in backend/data.env. The browser never sees it. */
async function backendInitUpload(title, meta = {}) {
  const res = await fetch(apiBase() + '/api/uploads/init', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, ...meta })
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    let friendly = '';
    let code = '';
    try { const body = JSON.parse(txt); friendly = body?.error || ''; code = body?.code || ''; } catch (_) {}
    const error = new Error(friendly || `Backend upload init failed (${res.status}): ${txt.slice(0, 200)}`);
    error.code = code || (res.status === 413 ? 'storage_limit' : '');
    error.status = res.status;
    throw error;
  }
  const data = await res.json();
  if (!data.videoId || !data.signature) {
    throw new Error('Backend upload init returned incomplete payload');
  }
  return data;
}

let backendProbe = null;
async function hasUploadBackend() {
  if (backendProbe !== null) return backendProbe;
  try {
    const res = await fetch(apiBase() + '/api/uploads/health', { cache: 'no-store' });
    backendProbe = !!res.ok;
  } catch (_) {
    backendProbe = false;
  }
  return backendProbe;
}

async function bunnyUpload(file, title, onProgress, meta = {}) {
  // Prefer the backend (key stays server-side); fall back to a locally
  // configured key only when no backend is reachable.
  let init = null;
  try {
    init = await backendInitUpload(title, meta);
  } catch (backendErr) {
    // Never route around a quota rejection through the legacy local key.
    if (backendErr?.status === 413 || backendErr?.code === 'storage_limit' || backendErr?.code === 'weekly_limit') throw backendErr;
    if (!(BUNNY_LIBRARY_ID && BUNNY_API_KEY)) throw backendErr;
    console.warn('[storage] backend init unavailable, using legacy local key:', backendErr?.message);
    init = await bunnyCreateVideo(title);
  }

  const { videoId, signature, expirationTime } = init;
  const libraryId = init.libraryId || BUNNY_LIBRARY_ID;

  return new Promise((resolve, reject) => {
    if (typeof tus === 'undefined' || !tus.Upload) {
      reject(new Error('tus-js-client is not loaded — add it to the page'));
      return;
    }

    const upload = new tus.Upload(file, {
      endpoint: init.tusEndpoint || TUS_ENDPOINT,
      retryDelays: [0, 3000, 5000, 10000, 20000, 60000],
      headers: {
        AuthorizationSignature: signature,
        AuthorizationExpire: String(expirationTime),
        VideoId: videoId,
        LibraryId: String(libraryId)
      },
      metadata: {
        filetype: file.type || 'video/mp4',
        title: title || file.name
      },
      onError(error) {
        console.error('[storage] Bunny TUS error:', error);
        reject(new Error(`Bunny upload failed: ${error?.message || error}`));
      },
      onProgress(bytesUploaded, bytesTotal) {
        if (onProgress) onProgress(bytesUploaded, bytesTotal);
      },
      onSuccess() {
        resolve(videoId);
      }
    });

    upload.start();
  });
}

function bunnyPublicUrl(videoId) {
  if (!BUNNY_CDN_HOST) return '';
  return `https://${BUNNY_CDN_HOST}/${videoId}/playlist.m3u8`;
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

async function firebaseUpload(ctx, vid, fileOrDataUrl) {
  const { db, dbBackup, ref, set } = ctx;

  let dataUrl;
  if (typeof fileOrDataUrl === 'string' && fileOrDataUrl.startsWith('data:')) {
    dataUrl = fileOrDataUrl;
  } else {
    dataUrl = await fileToDataURL(fileOrDataUrl);
  }

  if (db) {
    try {
      await set(ref(db, `pixeltube/videoSrc/${vid}`), dataUrl);
      return 'firebase';
    } catch (e) {
      console.warn('[storage] Firebase primary failed:', e?.message);
    }
  }

  if (dbBackup) {
    try {
      await set(ref(dbBackup, `pixeltube/videoSrc/${vid}`), dataUrl);
      return 'firebase-backup';
    } catch (e) {
      console.error('[storage] Firebase backup failed:', e?.message);
    }
  }

  throw new Error('Firebase rejected the write');
}

async function firebaseRead(ctx, vid, preferBackend) {
  const { db, dbBackup, ref, get } = ctx;
  const tryOne = async (h) => {
    if (!h) return '';
    try {
      const snap = await get(ref(h, `pixeltube/videoSrc/${vid}`));
      return snap.val() || '';
    } catch (_) {
      return '';
    }
  };
  if (preferBackend === 'firebase-backup') {
    return (await tryOne(dbBackup)) || (await tryOne(db));
  }
  return (await tryOne(db)) || (await tryOne(dbBackup));
}

async function firebaseDelete(ctx, vid) {
  const { db, dbBackup, ref, remove } = ctx;
  if (db)       { try { await remove(ref(db,       `pixeltube/videoSrc/${vid}`)); } catch (_) {} }
  if (dbBackup) { try { await remove(ref(dbBackup, `pixeltube/videoSrc/${vid}`)); } catch (_) {} }
}

async function readStoredSrc(ctx, vid) {
  const { db, ref, get } = ctx;
  if (!db) return '';
  try {
    const snap = await get(ref(db, `pixeltube/videoSrc/${vid}`));
    return snap.val() || '';
  } catch (_) {
    return '';
  }
}

export async function uploadVideo(ctx, file, vid, kind, onProgress) {
  let storedSrc = '';
  let srcBackend = null;
  const uid = ctx.PIXLECT?.user?.uid;
  if (!uid) throw new Error('Not signed in');

  const cid = ctx.state?.activeChannelId;
  const channel = (ctx.state?.channels?.[cid]) || Object.values(ctx.state?.channels || {})
    .find(c => c && c.ownerUid === uid);
  const maxBytes = uploadLimitBytes(channel);
  if (file.size > maxBytes) {
    throw new Error(`${kind === 'mini' ? 'Mini' : 'Long'} uploads are limited to ${maxBytes / GB} GB for ${channel?.verified ? 'verified' : 'standard'} channels.`);
  }

  // Account-wide storage + weekly allowance, checked before any bytes move.
  if (!isFreeUpload(file.size)) {
    const quota = await readQuota(ctx, channel);
    const verdict = checkQuota(quota, file.size);
    if (!verdict.ok) throw new Error(verdict.message);
  }

  // Upload routing: small files to Firebase, larger via Bunny + fallback
  // Route uploads under 5MB to Firebase directly
  const MAX_FIREBASE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
  if (file.size <= MAX_FIREBASE_UPLOAD_BYTES) {
    // Small uploads (≤5 MB): use Firebase RTDB base64 directly
    await ensureEnv();
    refreshCapabilities();
    try {
      const dataUrl = await fileToDataURL(file);
      await firebaseUpload(ctx, vid, dataUrl);
      return { storedSrc: dataUrl, srcBackend: 'firebase' };
    } catch (e) {
      console.warn('[storage] Firebase upload failed:', e?.message);
      // Fall through to large-file flow if Firebase fails
    }
  }

  // Large uploads (>5 MB): try Bunny first, fall back to Firebase
  const title = file.name || 'Untitled';

  const backendReady = await hasUploadBackend();
  if ((BUNNY_LIBRARY_ID && BUNNY_API_KEY && BUNNY_CDN_HOST) || backendReady) {
    try {
      const videoId = await bunnyUpload(file, title, onProgress, {
        size: file.size,
        uid,
        verified: !!channel?.verified,
        channelId: cid || channel?.id || ''
      });
      return { storedSrc: videoId, srcBackend: 'bunny' };
    } catch (e) {
      console.warn('[storage] Bunny upload failed, falling back to RTDB/Firebase:', e?.message);
    }
  } else {
    console.warn('[storage] Bunny not configured — using Firebase base64 fallback');
  }

  // Attempt RTDB/Firebase fallback (dataURL) for large files
  try {
    const dataUrl = await fileToDataURL(file);
    try {
      const db02Ref = ref(FIREBASE_DATASET02_DB, 'pixeltube/videos/' + vid);
      await set(db02Ref, { storedSrc: dataUrl, ts: Date.now() });
    } catch (e02) {
      console.warn('[storage] RTDB dataset 02 upload failed:', e02?.message);
      try {
        const db03Ref = ref(FIREBASE_DATASET03_DB, 'pixeltube/videos/' + vid);
        await set(db03Ref, { storedSrc: dataUrl, ts: Date.now() });
      } catch (e03) {
        console.warn('[storage] RTDB dataset 03 upload failed:', e03?.message);
      }
    }
  } catch (eRTDB) {
    console.warn('[storage] RTDB fallback failed:', eRTDB?.message);
  }

  if (file.size > FALLBACK_MAX_BYTES) {
    throw new Error(
      `Uploads larger than ${Math.round(FALLBACK_MAX_BYTES / 1024 / 1024)} MB require a server-side upload endpoint.`
    );
  }
  const backend = await firebaseUpload(ctx, vid, file);
  return { storedSrc: '', srcBackend: backend };
}

export function uploadFromUrl(url) {
  return { storedSrc: url, srcBackend: 'url' };
}

export async function resolvePlaybackUrl(ctx, vid) {
  const v = ctx.state?.videos?.[vid];
  if (!v) return '';

  const backend = v.srcBackend || 'firebase';
  if (backend === 'youtube') return ''; // embedded by main.js, no direct media URL

  if (backend === 'bunny') {
    await ensureEnv();
    const videoId = await readStoredSrc(ctx, vid);
    if (!videoId) return '';
    const url = bunnyPublicUrl(videoId);
    if (!url) {
      console.warn('[storage] Bunny CDN host missing — cannot resolve playback URL');
      return '';
    }
    return url;
  }

  if (backend === 'supabase' || backend === 'url' || backend === 'url-backup') {
    return await readStoredSrc(ctx, vid);
  }

  return await firebaseRead(ctx, vid, backend);
}

export async function deleteVideoSource(ctx, vid) {
  const v = ctx.state?.videos?.[vid];
  const backend = v?.srcBackend || 'firebase';

  if (backend === 'firebase' || backend === 'firebase-backup') {
    await firebaseDelete(ctx, vid);
  }

  const { db, ref, remove } = ctx;
  if (db) {
    try { await remove(ref(db, `pixeltube/videoSrc/${vid}`)); } catch (_) {}
  }
}

export const storageInternals = {
  bunnyUpload,
  bunnyCreateVideo,
  bunnyPublicUrl,
  firebaseUpload,
  firebaseRead,
  firebaseDelete,
  fileToDataURL,
  sha256Hex,
  ensureEnv,
  refreshCapabilities
};