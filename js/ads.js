/* ============================================================
   PIXELTube — ads.js
   Ad system configuration + admin editor.

   Playback reads getConfig() every break, so changes made in the
   admin Ad Manager apply immediately (no reload needed).

   Each ad source entry is:  "video|link|keywords"
     - video     local path (ads/file.mp4) or a direct HTTP(S) video URL
     - link      optional advertiser site, shown as a clickable box
     - keywords  optional comma-separated tags used for search targeting
                 (e.g. "bloxz, gaming, roblox"). When a viewer's recent
                 searches match a keyword, that ad is picked first.

   Public API:
     getAdConfig()            merged config (defaults + saved)
     saveAdConfig(partial)    persist to localStorage, returns config
     resetAdConfig()          restore defaults
     adSources()              current list of ad source entries
     parseAdSource(entry)     split an entry into { src, link, keywords }
     buildAdEntry(src,link,kw) join fields back into one entry string
     pickAdSource()           choose the next ad (search-aware, no repeats)
     preloadAdSources()       instantly warm the video cache for added URLs
     viewAdminAds(ctx)        admin editor HTML
     bindAdminAds(root, saveHook)  wire the editor's controls
   ============================================================ */

const AD_CONFIG_KEY = 'pixeltube_ad_config';

export const AD_DEFAULTS = {
  enabled: true,
  sources: ['ads/bloxz_ad.mp4||bloxz, roblox, gaming, game'],
  firstMin: 8,      /* seconds of playback before the first break */
  firstMax: 15,
  gapMin: 20,       /* playback seconds between later breaks */
  gapMax: 45,
  skippable: true,
  failsafeSeconds: 45,  /* never trap the viewer longer than this */
  badgeText: 'AD'
};

export function getAdConfig() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(AD_CONFIG_KEY) || '{}'); } catch (_) { }
  const cfg = { ...AD_DEFAULTS, ...saved };
  if (!Array.isArray(cfg.sources) || !cfg.sources.length) cfg.sources = [...AD_DEFAULTS.sources];
  ['firstMin', 'firstMax', 'gapMin', 'gapMax', 'failsafeSeconds'].forEach(k => {
    cfg[k] = Number(cfg[k]) || AD_DEFAULTS[k];
  });
  if (cfg.firstMin > cfg.firstMax) cfg.firstMin = cfg.firstMax;
  if (cfg.gapMin > cfg.gapMax) cfg.gapMin = cfg.gapMax;
  cfg.skippable = cfg.skippable !== false;
  cfg.enabled = cfg.enabled !== false;
  cfg.badgeText = String(cfg.badgeText || AD_DEFAULTS.badgeText).slice(0, 12);
  return cfg;
}

/* main.js registers a function that writes the config to Firebase; every
   save goes through it so all browsers get the change. */
let adConfigPublisher = null;
export function setAdConfigPublisher(fn) { adConfigPublisher = fn; }
function publishAdConfig(cfg) {
  if (typeof adConfigPublisher !== 'function') return;
  lastRemoteAdConfig = JSON.stringify(cfg);
  Promise.resolve(adConfigPublisher(cfg)).catch(e => console.warn('[ads] could not publish config:', e));
}

export function saveAdConfig(partial) {
  const next = { ...getAdConfig(), ...(partial || {}) };
  try { localStorage.setItem(AD_CONFIG_KEY, JSON.stringify(next)); } catch (e) { console.warn('[ads] could not save config:', e); }
  publishAdConfig(next);
  return next;
}

/* The shared copy lives in Firebase at pixeltube/adConfig so every browser
   plays the same ads. localStorage is only the local cache that getAdConfig()
   reads synchronously; call this whenever the database copy arrives. */
let lastRemoteAdConfig = '';
export function applyRemoteAdConfig(remote) {
  if (!remote || typeof remote !== 'object') return false;
  const json = JSON.stringify(remote);
  if (json === lastRemoteAdConfig) return false;
  lastRemoteAdConfig = json;
  try { localStorage.setItem(AD_CONFIG_KEY, json); } catch (_) { }
  preloadAdSources();
  return true;
}

export function resetAdConfig() {
  try { localStorage.removeItem(AD_CONFIG_KEY); } catch (_) { }
  preloaded.clear();
  publishAdConfig({ ...AD_DEFAULTS });
  return { ...AD_DEFAULTS };
}

export function adSources() {
  return getAdConfig().sources.filter(Boolean);
}

/* Split "src|link|keywords" into its parts. Very defensive: any
   malformed entry still yields a usable src. */
export function parseAdSource(entry) {
  const raw = String(entry || '').trim();
  if (!raw) return { src: '', link: '', keywords: [] };
  const parts = raw.split('|');
  const src = (parts[0] || '').trim();
  let link = (parts[1] || '').trim();
  if (link && !/^https?:\/\//i.test(link)) link = 'https://' + link;
  const keywords = (parts[2] || '')
    .split(/[,\n]/).map(k => k.trim().toLowerCase()).filter(k => k.length >= 2);
  return { src, link: /^https?:\/\/.+\..+/i.test(link) ? link : '', keywords };
}

/* Join the three fields back into a single "src|link|keywords" entry. */
export function buildAdEntry(src, link, keywords) {
  src = String(src || '').trim();
  link = String(link || '').trim();
  const kw = String(keywords || '').split(',').map(k => k.trim()).filter(Boolean).join(', ');
  return [src, link, kw].filter(Boolean).join('|');
}

/* ============================================================
   SEARCH-TARGETED AD PICKING
   Recent searches (shared with the feed's history) are matched
   against each ad's keywords. Search "bloxz" → ads tagged
   bloxz / gaming play first. Non-matching searches fall back to
   the full pool. The same ad never plays twice in a row.
   ============================================================ */
function recentSearchTerms() {
  let hist = [];
  try { hist = JSON.parse(localStorage.getItem('pixeltube_search_history') || '[]'); } catch (_) { }
  const terms = new Set();
  (Array.isArray(hist) ? hist : []).forEach(h => {
    String((h && h.q) || h || '').toLowerCase().split(/\s+/)
      .forEach(t => { if (t.length >= 2) terms.add(t); });
  });
  return [...terms];
}

function adMatchesSearch(keywords, terms) {
  return keywords.some(k => terms.some(t => t.includes(k) || k.includes(t)));
}

function relatedAdMatches(ad, directMatches) {
  if (directMatches.includes(ad)) return true;
  const relatedKeywords = new Set(directMatches.flatMap(match => match.keywords));
  return ad.keywords.some(keyword => relatedKeywords.has(keyword));
}

let lastAdEntry = '';

export function pickAdSource() {
  const cfg = getAdConfig();
  if (!cfg.enabled) return null;
  const parsed = adSources()
    .map(entry => ({ entry, ...parseAdSource(entry) }))
    .filter(a => a.src);
  if (!parsed.length) return null;

  const terms = recentSearchTerms();
  const directMatches = parsed.filter(a => a.keywords.length && adMatchesSearch(a.keywords, terms));
  const matched = directMatches.length
    ? parsed.filter(a => relatedAdMatches(a, directMatches))
    : [];
  let pool = matched.length ? matched : parsed;

  /* Rotate: prefer anything other than the ad that just played, so
     every added ad actually gets airtime. */
  const fresh = pool.filter(a => a.entry !== lastAdEntry);
  const pickFrom = fresh.length ? fresh : pool;
  const chosen = pickFrom[Math.floor(Math.random() * pickFrom.length)];
  lastAdEntry = chosen.entry;
  return chosen.entry;
}

/* ============================================================
   INSTANT LOADING — warm the browser's video cache as soon as an
   ad is added (or config changes), so the break starts with zero
   buffering even on a remote URL.
   ============================================================ */
const preloaded = new Set();

export function preloadAdSources(sources) {
  if (typeof document === 'undefined') return;
  (sources || adSources()).forEach(entry => {
    const { src } = parseAdSource(entry);
    if (!src || preloaded.has(src)) return;
    preloaded.add(src);
    const v = document.createElement('video');
    v.preload = 'auto';
    v.muted = true;
    v.src = src;
    v.load();
  });
}

/* ============================================================
   ADMIN EDITOR VIEW — rendered inside the admin panel shell
   ============================================================ */
function srcRowHTML(entry) {
  const { src, link, keywords } = parseAdSource(entry);
  return `
    <div class="ad-src-row ad-src-row-multi" data-ad-src-row>
      <div class="ad-src-fields">
        <input type="text" data-ad-src value="${escAd(src)}" placeholder="ads/your_ad.mp4 or https://cdn.site.com/ad.mp4" maxlength="1000" aria-label="Ad video">
        <input type="text" data-ad-link value="${escAd(link)}" placeholder="Advertiser link (optional) — https://site.com" maxlength="1000" aria-label="Advertiser link">
        <input type="text" data-ad-keywords value="${escAd(keywords.join(', '))}" placeholder="Search keywords (optional) — e.g. bloxz, gaming, driven" maxlength="300" aria-label="Search keywords">
      </div>
      <button class="btn-secondary" data-ad-src-remove type="button" title="Remove">✕</button>
    </div>`;
}

export function viewAdminAds(ctx) {
  const c = getAdConfig();
  const srcRows = c.sources.map(srcRowHTML).join('');

  return `
    <div class="admin-head">
      <h1>Ad Manager</h1>
      <p>Control which ads play, when mid-roll breaks fire, and how the overlay looks. Every change below applies to new playback immediately — no reload needed.</p>
    </div>

    <section class="admin-section">
      <h2>General</h2>
      <label class="ad-check"><input type="checkbox" data-ad-enabled ${c.enabled ? 'checked' : ''}> <b>Ads enabled</b> — mid-roll breaks play during Longs and Minis</label>
      <label class="ad-check"><input type="checkbox" data-ad-skippable ${c.skippable ? 'checked' : ''}> Show the <i>Skip ad ✕</i> button</label>
      <div class="ad-field">
        <label>Badge text (top-left overlay label)</label>
        <input type="text" data-ad-badge value="${escAd(c.badgeText)}" maxlength="12">
      </div>
    </section>

    <section class="admin-section">
      <h2>Timing (seconds of playback)</h2>
      <div class="ad-grid">
        <div class="ad-field"><label>First break — earliest</label><input type="number" data-ad-first-min min="0" max="3600" value="${c.firstMin}"></div>
        <div class="ad-field"><label>First break — latest</label><input type="number" data-ad-first-max min="0" max="3600" value="${c.firstMax}"></div>
        <div class="ad-field"><label>Later breaks — min gap</label><input type="number" data-ad-gap-min min="1" max="3600" value="${c.gapMin}"></div>
        <div class="ad-field"><label>Later breaks — max gap</label><input type="number" data-ad-gap-max min="1" max="3600" value="${c.gapMax}"></div>
        <div class="ad-field"><label>Max ad length / failsafe (s)</label><input type="number" data-ad-failsafe min="5" max="120" value="${c.failsafeSeconds}"></div>
      </div>
      <p class="admin-meta">Timing counts seconds actually watched across all videos — pausing, seeking, looping Minis or scrolling between them never speeds up the next break.</p>
    </section>

    <section class="admin-section">
      <h2>Ad videos</h2>
      <p class="admin-meta">Add a direct HTTP(S) video URL or an <code>ads/file.mp4</code> path — it is saved and preloaded instantly, ready for the very next ad break. Each ad can also carry an advertiser link and <b>search keywords</b>: when a viewer searches for a keyword (e.g. <code>BloxZ</code>), ads tagged with it — <code>bloxz</code>, <code>gaming</code>, <code>driven</code>… — play first. Every added ad gets airtime; the same ad never plays twice in a row.</p>

      <div class="ad-url-add">
        <input type="url" data-ad-url placeholder="https://example.com/ad.mp4" maxlength="1000" aria-label="Ad video URL">
        <input type="text" data-ad-url-link placeholder="Advertiser link (optional)" maxlength="1000" aria-label="Advertiser link">
        <input type="text" data-ad-url-keywords placeholder="Search keywords (optional) — e.g. bloxz, gaming" maxlength="300" aria-label="Search keywords">
        <button class="btn-primary" data-ad-url-add type="button">Add URL &amp; load instantly</button>
      </div>

      <div id="adSrcList">${srcRows}</div>
      <button class="btn-secondary" data-ad-src-add type="button">+ Add ad video</button>
    </section>

    <section class="admin-section">
      <div class="admin-control-grid">
        <button class="btn-primary" data-ad-save type="button">Save ad settings</button>
        <button class="btn-secondary" data-ad-preview type="button">Preview an ad break</button>
        <button class="btn-secondary" data-ad-reset type="button" style="color:var(--accent)">Reset to defaults</button>
      </div>
      <p class="admin-meta" data-ad-status role="status"></p>
    </section>
  `;
}

/* Wire the editor. saveHook(results) receives parsed settings when
   settings change — persistence stays with the caller. */
export function bindAdminAds(root, saveHook) {
  const status = (msg, ok = true) => {
    const el = root.querySelector('[data-ad-status]');
    if (el) { el.textContent = msg; el.style.color = ok ? '' : 'var(--accent)'; }
  };

  /* Rebuild the sources array from the current rows and persist right
     away, so adding/removing never depends on remembering "Save". */
  const persistSources = () => {
    const sources = [...root.querySelectorAll('[data-ad-src-row]')]
      .map(row => buildAdEntry(
        row.querySelector('[data-ad-src]')?.value,
        row.querySelector('[data-ad-link]')?.value,
        row.querySelector('[data-ad-keywords]')?.value
      ))
      .filter(entry => parseAdSource(entry).src);
    const cfg = saveAdConfig({ sources });
    preloadAdSources(cfg.sources);
    return cfg;
  };

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;

    if (btn.hasAttribute('data-ad-url-add')) {
      const urlInput = root.querySelector('[data-ad-url]');
      const value = urlInput?.value.trim() || '';
      let url;
      try { url = new URL(value); } catch (_) { }
      if (!url || !['http:', 'https:'].includes(url.protocol)) {
        status('Enter a valid HTTP(S) video URL.', false);
        urlInput?.focus();
        return;
      }
      const entry = buildAdEntry(
        url.href,
        root.querySelector('[data-ad-url-link]')?.value,
        root.querySelector('[data-ad-url-keywords]')?.value
      );
      const cfg = saveAdConfig({ sources: [...adSources(), entry] });
      const list = root.querySelector('#adSrcList');
      if (list) list.insertAdjacentHTML('beforeend', srcRowHTML(entry));
      if (urlInput) urlInput.value = '';
      const linkInput = root.querySelector('[data-ad-url-link]');
      const kwInput = root.querySelector('[data-ad-url-keywords]');
      if (linkInput) linkInput.value = '';
      if (kwInput) kwInput.value = '';
      /* Instant load: warm the cache the moment it's added. */
      preloadAdSources(cfg.sources);
      if (typeof saveHook === 'function') saveHook(cfg);
      status('URL added ✓ saved and preloading now — plays instantly at the next ad break.');
      return;
    }

    if (btn.hasAttribute('data-ad-src-add')) {
      const list = root.querySelector('#adSrcList');
      if (list) list.insertAdjacentHTML('beforeend', srcRowHTML(''));
      return;
    }

    if (btn.hasAttribute('data-ad-src-remove')) {
      const row = btn.closest('[data-ad-src-row]');
      if (row) row.remove();
      const cfg = persistSources();
      if (typeof saveHook === 'function') saveHook(cfg);
      status('Ad removed ✓ change is live for the next break.');
      return;
    }

    if (btn.hasAttribute('data-ad-save')) {
      const cfg = persistSources();
      const full = saveAdConfig({
        firstMin: Number(root.querySelector('[data-ad-first-min]')?.value) || AD_DEFAULTS.firstMin,
        firstMax: Number(root.querySelector('[data-ad-first-max]')?.value) || AD_DEFAULTS.firstMax,
        gapMin: Number(root.querySelector('[data-ad-gap-min]')?.value) || AD_DEFAULTS.gapMin,
        gapMax: Number(root.querySelector('[data-ad-gap-max]')?.value) || AD_DEFAULTS.gapMax,
        failsafeSeconds: Number(root.querySelector('[data-ad-failsafe]')?.value) || AD_DEFAULTS.failsafeSeconds,
        skippable: !!root.querySelector('[data-ad-skippable]')?.checked,
        enabled: !!root.querySelector('[data-ad-enabled]')?.checked,
        badgeText: (root.querySelector('[data-ad-badge]')?.value || AD_DEFAULTS.badgeText).trim().slice(0, 12)
      });
      if (full.firstMin > full.firstMax) { status('First-break minimum cannot exceed its maximum.', false); return; }
      if (full.gapMin > full.gapMax) { status('Break gap minimum cannot exceed its maximum.', false); return; }
      preloadAdSources(full.sources);
      if (typeof saveHook === 'function') saveHook({ ...full, sources: cfg.sources });
      status(`Saved ✓ ${cfg.sources.length} ad${cfg.sources.length === 1 ? '' : 's'} in rotation, all preloaded for instant playback.`);
      return;
    }

    if (btn.hasAttribute('data-ad-reset')) {
      if (!confirm('Restore default ad settings?')) return;
      const d = resetAdConfig();
      const fresh = document.createElement('div');
      fresh.innerHTML = viewAdminAds({});
      const newRoot = fresh.firstElementChild ? fresh : null;
      /* Simplest correct refresh: swap this section's parent content. */
      const shell = root.closest('.admin-main') || root;
      if (newRoot) { shell.innerHTML = ''; shell.appendChild(fresh); bindAdminAds(shell, saveHook); }
      preloadAdSources();
      status('Defaults restored.');
      return;
    }

    if (btn.hasAttribute('data-ad-preview')) {
      status('Playing a preview break on any visible video player…');
      try { window.dispatchEvent(new CustomEvent('pixeltube:ad-preview')); } catch (_) { }
    }
  });

  /* Edits to any row persist automatically (debounced) — the video list
     is always live, even if Save is never pressed. */
  let saveTimer = null;
  root.addEventListener('input', (e) => {
    if (!e.target.closest('[data-ad-src-row]')) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      persistSources();
    }, 600);
  });
}

function escAd(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
