/* ============================================================
   PIXELTube — ads.js
   Ad system configuration + admin editor.

   Playback reads getConfig() every break, so changes made in the
   admin Ad Manager apply immediately (no reload needed).

   Public API:
     getAdConfig()            merged config (defaults + saved)
     saveAdConfig(partial)    persist to localStorage, returns config
     resetAdConfig()          restore defaults
     adSources()              current list of ad file URLs
     viewAdminAds(ctx)        admin editor HTML
     bindAdminAds(root, saveHook)  wire the editor's controls
   ============================================================ */

const AD_CONFIG_KEY = 'pixeltube_ad_config';

export const AD_DEFAULTS = {
  enabled: true,
  sources: ['ads/bloxz_ad.mp4'],
  /* Each source may be "path" or "path|https://advertiser-site.com".
     When a link is present, a clickable box appears top-left on the
     ad overlay and opens the advertiser's site in a new tab. */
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

export function saveAdConfig(partial) {
  const next = { ...getAdConfig(), ...(partial || {}) };
  try { localStorage.setItem(AD_CONFIG_KEY, JSON.stringify(next)); } catch (e) { console.warn('[ads] could not save config:', e); }
  return next;
}

export function resetAdConfig() {
  try { localStorage.removeItem(AD_CONFIG_KEY); } catch (_) { }
  return { ...AD_DEFAULTS };
}

export function adSources() {
  return getAdConfig().sources.filter(Boolean);
}

/* Split "path|https://site" into { src, link }. link is '' when absent.
   Very defensive: any malformed entry still yields a usable src. */
export function parseAdSource(entry) {
  const raw = String(entry || '').trim();
  if (!raw) return { src: '', link: '' };
  const idx = raw.indexOf('|');
  if (idx === -1) return { src: raw, link: '' };
  const src = raw.slice(0, idx).trim();
  let link = raw.slice(idx + 1).trim().split('|')[0] || '';
  if (link && !/^https?:\/\//i.test(link)) link = 'https://' + link;
  return { src, link: /^https?:\/\/.+\..+/i.test(link) ? link : '' };
}

/* ============================================================
   ADMIN EDITOR VIEW — rendered inside the admin panel shell
   ============================================================ */
export function viewAdminAds(ctx) {
  const c = getAdConfig();
  const srcRows = c.sources.map((s, i) => `
    <div class="ad-src-row" data-ad-src-row="${i}">
      <input type="text" data-ad-src value="${escAd(s)}" placeholder="ads/your_ad.mp4" maxlength="300">
      <button class="btn-secondary" data-ad-src-remove="${i}" type="button" title="Remove">✕</button>
    </div>`).join('');

  return `
    <div class="admin-head">
      <h1>Ad Manager</h1>
      <p>Control which ads play, when mid-roll breaks fire, and how the overlay looks. Changes apply to new playback immediately and are saved on this device.</p>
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
      <p class="admin-meta">Timing follows the video's real playback position — pausing the video pauses the countdown. Shorts shorter than the first-break point show the ad mid-clip instead.</p>
    </section>

    <section class="admin-section">
      <h2>Ad videos</h2>
      <p class="admin-meta">Add a direct HTTP(S) video URL to make it available at the next ad break, or enter <code>ads/file.mp4</code> in a row below. Add <code>|https://advertiser-site.com</code> after a video path to show a clickable advertiser link. One entry is picked at random for each break.</p>
      <div class="ad-src-row">
        <input type="url" data-ad-url placeholder="https://example.com/ad.mp4" maxlength="1000" aria-label="Ad video URL">
        <button class="btn-secondary" data-ad-url-add type="button">Add URL</button>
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

/* Wire the editor. saveHook(results) receives parsed settings when Save
   is pressed — adminPersistRecord / persistence stays with the caller. */
export function bindAdminAds(root, saveHook) {
  const status = (msg, ok = true) => {
    const el = root.querySelector('[data-ad-status]');
    if (el) { el.textContent = msg; el.style.color = ok ? '' : 'var(--accent)'; }
  };

  const collect = () => {
    const sources = [...root.querySelectorAll('[data-ad-src]')]
      .map(i => i.value.trim()).filter(Boolean);
    return {
      sources: sources.length ? sources : [...AD_DEFAULTS.sources],
      firstMin: Number(root.querySelector('[data-ad-first-min]')?.value) || AD_DEFAULTS.firstMin,
      firstMax: Number(root.querySelector('[data-ad-first-max]')?.value) || AD_DEFAULTS.firstMax,
      gapMin: Number(root.querySelector('[data-ad-gap-min]')?.value) || AD_DEFAULTS.gapMin,
      gapMax: Number(root.querySelector('[data-ad-gap-max]')?.value) || AD_DEFAULTS.gapMax,
      failsafeSeconds: Number(root.querySelector('[data-ad-failsafe]')?.value) || AD_DEFAULTS.failsafeSeconds,
      skippable: !!root.querySelector('[data-ad-skippable]')?.checked,
      enabled: !!root.querySelector('[data-ad-enabled]')?.checked,
      badgeText: (root.querySelector('[data-ad-badge]')?.value || AD_DEFAULTS.badgeText).trim().slice(0, 12)
    };
  };

  root.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;

    if (btn.hasAttribute('data-ad-url-add')) {
      const input = root.querySelector('[data-ad-url]');
      const value = input?.value.trim() || '';
      let url;
      try { url = new URL(value); } catch (_) { }
      if (!url || !['http:', 'https:'].includes(url.protocol)) {
        status('Enter a valid HTTP(S) video URL.', false);
        input?.focus();
        return;
      }
      const cfg = { ...getAdConfig(), sources: [...getAdConfig().sources, url.href] };
      saveAdConfig(cfg);
      const list = root.querySelector('#adSrcList');
      const row = document.createElement('div');
      row.className = 'ad-src-row';
      row.innerHTML = `<input type="text" data-ad-src value="${escAd(url.href)}" placeholder="https://example.com/ad.mp4" maxlength="1000"><button class="btn-secondary" data-ad-src-remove="new" type="button" title="Remove">✕</button>`;
      list.appendChild(row);
      if (input) input.value = '';
      if (typeof saveHook === 'function') saveHook(cfg);
      status('URL added and ready for the next ad break.');
      return;
    }

    if (btn.hasAttribute('data-ad-src-add')) {
      const list = root.querySelector('#adSrcList');
      const row = document.createElement('div');
      row.className = 'ad-src-row';
      row.innerHTML = `<input type="text" data-ad-src placeholder="ads/your_ad.mp4|https://site.com" maxlength="400"><button class="btn-secondary" data-ad-src-remove="new" type="button" title="Remove">✕</button>`;
      list.appendChild(row);
      return;
    }

    const removeIdx = btn.getAttribute('data-ad-src-remove');
    if (removeIdx !== null && removeIdx !== undefined && btn.hasAttribute('data-ad-src-remove')) {
      const row = btn.closest('.ad-src-row');
      if (row) row.remove();
      return;
    }

    if (btn.hasAttribute('data-ad-save')) {
      const cfg = collect();
      if (cfg.firstMin > cfg.firstMax) { status('First-break minimum cannot exceed its maximum.', false); return; }
      if (cfg.gapMin > cfg.gapMax) { status('Break gap minimum cannot exceed its maximum.', false); return; }
      saveAdConfig(cfg);
      if (typeof saveHook === 'function') saveHook(cfg);
      status('Saved ✓ Ads update on the next playback.');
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
      status('Defaults restored.');
      return;
    }

    if (btn.hasAttribute('data-ad-preview')) {
      status('Playing a preview break on any visible video player…');
      try { window.dispatchEvent(new CustomEvent('pixeltube:ad-preview')); } catch (_) { }
    }
  });
}

function escAd(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
