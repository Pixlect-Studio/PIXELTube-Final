/* ============================================================
   PIXELTube backend — lib/firebase-admin.js
   Service-account access to the main database (The Amazing
   Digital Fanbase), written with Web Crypto only so it runs on
   Vercel Edge as well as Node 18+.

     createCustomToken(uid, claims) → Firebase custom token
     dbGet / dbPatch / dbUpdateWallet → admin REST access
                                        (bypasses security rules)

   Needs FIREBASE_SERVICE_ACCOUNT: the service-account JSON from
   Firebase console → Project settings → Service accounts →
   "Generate new private key", pasted as one line.
   ============================================================ */
import { configValue } from './config.js';

const DEFAULT_DB_URL = 'https://the-amazing-digital-fanbase-default-rtdb.firebaseio.com';
const CUSTOM_TOKEN_AUD = 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';
const OAUTH_URL = 'https://oauth2.googleapis.com/token';
const DB_SCOPES = 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email';

export function dbUrl() {
  return configValue('FIREBASE_DATABASE_URL', DEFAULT_DB_URL).replace(/\/+$/, '');
}

let cachedAccount = null;
function serviceAccount() {
  if (cachedAccount) return cachedAccount;
  const raw = configValue('FIREBASE_SERVICE_ACCOUNT');
  if (!raw) throw Object.assign(new Error('FIREBASE_SERVICE_ACCOUNT is not configured on the backend'), { status: 503 });
  let acct;
  try { acct = JSON.parse(raw); } catch (_) { throw Object.assign(new Error('FIREBASE_SERVICE_ACCOUNT is not valid JSON'), { status: 503 }); }
  if (!acct.client_email || !acct.private_key) throw Object.assign(new Error('FIREBASE_SERVICE_ACCOUNT is missing client_email/private_key'), { status: 503 });
  cachedAccount = { email: acct.client_email, key: acct.private_key.replace(/\\n/g, '\n') };
  return cachedAccount;
}

export function adminConfigured() {
  try { serviceAccount(); return true; } catch (_) { return false; }
}

/* ---------------- JWT signing (RS256) ---------------- */
let cachedKey = null;
async function signingKey() {
  if (cachedKey) return cachedKey;
  const pem = serviceAccount().key;
  const b64 = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  cachedKey = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  return cachedKey;
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const b64urlJson = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));

async function signJwt(payload) {
  const head = b64urlJson({ alg: 'RS256', typ: 'JWT' });
  const body = b64urlJson(payload);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await signingKey(), new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

/** Firebase custom token: the browser exchanges it with signInWithCustomToken. */
export async function createCustomToken(uid, claims = {}) {
  const { email } = serviceAccount();
  const iat = Math.floor(Date.now() / 1000);
  return signJwt({ iss: email, sub: email, aud: CUSTOM_TOKEN_AUD, iat, exp: iat + 3600, uid: String(uid).slice(0, 128), claims });
}

/* ---------------- OAuth access token for admin DB access ---------------- */
let cachedAccess = { token: '', exp: 0 };
async function accessToken() {
  if (cachedAccess.token && cachedAccess.exp > Date.now() + 60000) return cachedAccess.token;
  const { email } = serviceAccount();
  const iat = Math.floor(Date.now() / 1000);
  const assertion = await signJwt({ iss: email, scope: DB_SCOPES, aud: OAUTH_URL, iat, exp: iat + 3600 });
  const res = await fetch(OAUTH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${assertion}`
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error('Service account token request failed: ' + (data.error_description || data.error || res.status));
  cachedAccess = { token: data.access_token, exp: Date.now() + Number(data.expires_in || 3600) * 1000 };
  return cachedAccess.token;
}

/* ---------------- Realtime Database REST ---------------- */
const enc = (path) => String(path).split('/').map(encodeURIComponent).join('/');

async function dbFetch(path, { method = 'GET', body, query = '', headers = {} } = {}) {
  const res = await fetch(`${dbUrl()}/${enc(path)}.json${query}`, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  return res;
}

export async function dbGet(path, query = '') {
  const res = await dbFetch(path, { query });
  if (!res.ok) throw new Error(`DB read ${path} failed (${res.status})`);
  return res.json();
}

export async function dbPatch(path, body) {
  const res = await dbFetch(path, { method: 'PATCH', body });
  if (!res.ok) throw new Error(`DB write ${path} failed (${res.status})`);
  return res.json();
}

/** Read-modify-write of a node with an ETag guard, retried on conflict,
    so two requests can never both spend the same coins. `mutate` returns
    the new value, or undefined to leave it untouched. */
export async function dbTransaction(path, mutate, tries = 5) {
  for (let i = 0; i < tries; i++) {
    const res = await dbFetch(path, { headers: { 'X-Firebase-ETag': 'true' } });
    if (!res.ok) throw new Error(`DB read ${path} failed (${res.status})`);
    const etag = res.headers.get('ETag');
    const current = await res.json();
    const next = await mutate(current);
    if (next === undefined) return { committed: false, value: current };
    const put = await dbFetch(path, { method: 'PUT', body: next, headers: { 'if-match': etag } });
    if (put.status === 412) continue; // someone else wrote first — re-read and retry
    if (!put.ok) throw new Error(`DB write ${path} failed (${put.status})`);
    return { committed: true, value: next };
  }
  throw Object.assign(new Error('Wallet is busy — try again'), { status: 409 });
}
