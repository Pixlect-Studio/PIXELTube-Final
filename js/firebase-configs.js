/* ============================================================
   PIXELTube — firebase-configs.js
   Shared Firebase project configurations (RTDB datasets).

   Dataset 01 → Bunny CDN (primary video host, see storage.js)
   Dataset 02 → Firebase RTDB fallback #1 (base64)
   Dataset 03 → Firebase RTDB fallback #2 (base64)
   Primary / Backup / Stats → legacy RTDB projects (main.js)
   ============================================================ */

export const FIREBASE_PRIMARY = {
  apiKey: "AIzaSyBLc2W7w4F0XSnsNlHbmlaSyM982Ha2bhM",
  authDomain: "the-amazing-digital-fanbase.firebaseapp.com",
  databaseURL: "https://the-amazing-digital-fanbase-default-rtdb.firebaseio.com",
  projectId: "the-amazing-digital-fanbase",
  storageBucket: "the-amazing-digital-fanbase.firebasestorage.app",
  messagingSenderId: "899632202736",
  appId: "1:899632202736:web:3b6de3d2e312bd6d6b5335"
};

export const FIREBASE_BACKUP = {
  apiKey: "AIzaSyDrhgWrgdhGb4z3w91bOXDb-LWlLYDEw7A",
  authDomain: "mass-control.firebaseapp.com",
  databaseURL: "https://mass-control-default-rtdb.firebaseio.com",
  projectId: "mass-control",
  storageBucket: "mass-control.firebasestorage.app",
  messagingSenderId: "946293545012",
  appId: "1:946293545012:web:2da37c440910d239dc5261"
};

export const FIREBASE_STATS = {
  apiKey: "AIzaSyC_RoYfDWEEws0Byx_79QCOoQXARpjUp60",
  authDomain: "pixquiz-5fd01.firebaseapp.com",
  databaseURL: "https://pixquiz-5fd01-default-rtdb.firebaseio.com",
  projectId: "pixquiz-5fd01",
  storageBucket: "pixquiz-5fd01.firebasestorage.app",
  messagingSenderId: "838894677501",
  appId: "1:838894677501:web:489511ad3ddb1294547d94"
};

export const FIREBASE_DATASET02 = {
  apiKey: "AIzaSyD3bsaZP2RmQx2jEiHO6Jak7VvkqH58qVg",
  authDomain: "pixeltube-database-02-firebase.firebaseapp.com",
  databaseURL: "https://pixeltube-database-02-firebase-default-rtdb.firebaseio.com",
  projectId: "pixeltube-database-02-firebase",
  storageBucket: "pixeltube-database-02-firebase.firebasestorage.app",
  messagingSenderId: "414917780668",
  appId: "1:414917780668:web:58421073bfc4d10b241cb9",
  measurementId: "G-1M7ETGXCK8"
};

export const FIREBASE_DATASET03 = {
  apiKey: "AIzaSyC3L9NKZbUfey67pN_TI-Bv5FTvQ56jTlc",
  authDomain: "pixeltube-database-03-firebase.firebaseapp.com",
  databaseURL: "https://pixeltube-database-03-firebase-default-rtdb.firebaseio.com",
  projectId: "pixeltube-database-03-firebase",
  storageBucket: "pixeltube-database-03-firebase.firebasestorage.app",
  messagingSenderId: "811361843122",
  appId: "1:811361843122:web:60139a876130091aab56ab",
  measurementId: "G-6484MRKGGJ"
};

export const SUPABASE_PRIMARY = {
  url: 'https://finuvmxyymhfvmscmgac.supabase.co',
  key: 'sb_publishable_UAbpVV0jSe2h6aPkbYEgtw_kWzaT7qt'
};

/** Upload order when Bunny is out of quota / unavailable. */
export const RTDB_FALLBACK_ORDER = ['dataset02', 'dataset03'];


import { initializeApp, getApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

/* Eventual-consistency guard: if this module is evaluated twice (two import
   URLs, a cached copy plus a fresh one), reuse the named app instead of
   throwing app/duplicate-app and taking the whole page down. */
function databaseFor(config, name) {
  try {
    return getDatabase(initializeApp(config, name));
  } catch (error) {
    return getDatabase(getApp(name));
  }
}

export const FIREBASE_DATASET02_DB = databaseFor(FIREBASE_DATASET02, 'dataset02');
export const FIREBASE_DATASET03_DB = databaseFor(FIREBASE_DATASET03, 'dataset03');
