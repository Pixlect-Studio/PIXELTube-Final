/* ============================================================
   PIXELTube — "Download app" launcher + platform chooser
   Opened from the sidebar button / topbar button (data-download-app).
   Downloads are static packages built into /apps/dist by apps/build.py.
   Install prompt is captured so ChromeOS / Chrome / Edge can install
   the PWA without leaving the page.
   ============================================================ */

/* Every package is served from the production domain. The desktop and
   Android shells also open the live site there, so sign-in, uploads and
   the latest feed are always the same PIXELTube. */
const SITE_URL = 'https://www.pixeltube.pixlect-studios.com';

const PLATFORM_DOWNLOADS = {
  windows: {
    file: 'PIXELTube-Setup.exe',
    label: 'Windows',
    runtime: 'Installer',
    note: 'One-click installer: adds PIXELTube to the Start menu and opens the live site in its own window.',
    alt: { file: 'PIXELTube-Windows.zip', key: 'windowsZip', label: 'Portable .zip' }
  },
  android: {
    file: 'PIXELTube.apk',
    label: 'Android',
    runtime: 'APK',
    note: 'Native app shell around www.pixeltube.pixlect-studios.com. Install the APK and sign in as usual.'
  },
  macos: { file: 'PIXELTube-macOS.zip', label: 'macOS', runtime: 'Python 3', note: 'Universal launcher plus a helper that builds a real PIXELTube.app bundle.' },
  linux: { file: 'PIXELTube-Linux.zip', label: 'Linux', runtime: 'Python 3', note: 'Install script drops a menu entry and an app icon in your local share folder.' },
  pwa: { file: null, label: 'ChromeOS / Chrome', runtime: 'PWA', note: 'Install straight from the browser. Works offline once installed.' }
};

const STEPS = {
  pwa: [
    'Open the install button in the address bar (or the ⋮ menu → Save and share → Install PIXELTube).',
    'Confirm Install. PIXELTube opens in its own window like a native app.',
    'On ChromeOS the app appears in the launcher and the shelf — it keeps working offline.'
  ],
  windows: [
    'Run PIXELTube-Setup.exe. If SmartScreen appears, choose More info → Run anyway (the build is not code-signed).',
    'The installer copies the app to %LOCALAPPDATA%\\PIXELTube and creates Start menu + desktop shortcuts.',
    'Launch PIXELTube from the shortcut. It opens www.pixeltube.pixlect-studios.com in a chrome-less window; the PWA cache keeps it usable offline.',
    'Prefer no installer? Grab the portable .zip, extract it, and run PIXELTube.bat.'
  ],
  android: [
    'Download PIXELTube.apk and tap it in your Downloads/notification shade.',
    'Allow "Install unknown apps" for the browser or Files app when Android asks.',
    'Open PIXELTube and sign in. The app wraps www.pixeltube.pixlect-studios.com with a WebView, so it updates itself.',
    'Prefer the Play-style route? Chrome menu ⋮ → Add to Home screen installs the same site as a PWA.'
  ],
  macos: [
    'Download the ZIP and double-click it to unpack.',
    'Double-click PIXELTube.command (macOS may ask to allow it in System Settings → Privacy & Security).',
    'Optional: run make-app.sh once to build a drag-to-Applications PIXELTube.app.'
  ],
  linux: [
    'Download the ZIP and unpack it: unzip PIXELTube-Linux.zip.',
    'Run ./install.sh — it copies the app to ~/.local/share/pixeltube and adds a menu entry.',
    'Launch PIXELTube from your app menu, or run ~/.local/bin/pixeltube.'
  ]
};

let installPrompt = null;
let installBound = false;

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event;
    refreshInstallButtons();
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    refreshInstallButtons(true);
  });
}

function detectPlatform() {
  const ua = navigator.userAgent || '';
  if (/CrOS/.test(ua)) return 'pwa';
  if (/Android/.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/.test(ua)) return 'ios';
  if (/Windows NT/.test(ua)) return 'windows';
  if (/Mac OS X|Macintosh/.test(ua)) return 'macos';
  if (/Linux|X11/.test(ua)) return 'linux';
  return 'pwa';
}

function platformName(key) {
  return ({ pwa: 'ChromeOS', windows: 'Windows', macos: 'macOS', linux: 'Linux', android: 'Android', ios: 'iPhone / iPad' }[key]) || 'your device';
}

function alreadyInstalled() {
  return window.matchMedia && window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
}

function refreshInstallButtons(installed) {
  const button = document.getElementById('dlPwaInstall');
  if (!button) return;
  if (installed || alreadyInstalled()) {
    button.disabled = true;
    button.textContent = '✓ Installed';
    const status = document.getElementById('dlPwaStatus');
    if (status) status.textContent = 'PIXELTube is already installed on this device.';
    return;
  }
  button.disabled = false;
  button.textContent = installPrompt ? 'Install for this device' : 'Show install steps';
  const status = document.getElementById('dlPwaStatus');
  if (status) {
    status.textContent = installPrompt
      ? 'One click and PIXELTube gets its own window, icon, and offline cache.'
      : 'Use the install icon in your browser address bar — it turns this site into an app.';
  }
}

async function installPwa() {
  const status = document.getElementById('dlPwaStatus');
  if (!installPrompt) {
    const steps = document.querySelector('.dl-card[data-platform="pwa"] .dl-steps');
    if (steps) {
      steps.open = true;
      steps.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    if (status) status.textContent = 'Your browser has not offered the one-click prompt yet. Use the install icon in the address bar, or follow the steps above.';
    return;
  }
  try {
    installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    installPrompt = null;
    if (choice && choice.outcome === 'accepted') {
      if (status) status.textContent = 'Installing… PIXELTube will appear in your launcher in a moment.';
    } else if (status) {
      status.textContent = 'No problem — the web version keeps working, and you can install any time.';
    }
    refreshInstallButtons();
  } catch (error) {
    if (status) status.textContent = 'The install prompt closed. You can retry from the browser menu.';
  }
}

function platformIcon(key) {
  const common = 'viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"';
  if (key === 'windows') {
    return `<svg ${common}><path d="M3 5.5 10.6 4.4v7.1H3zm8.8-1.2L21 3v8.5h-9.2zM3 12.7h7.6v7.1L3 18.7zm8.8 0H21V21l-9.2-1.3z"/></svg>`;
  }
  if (key === 'macos') {
    return `<svg ${common}><path d="M16.2 12.6c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.1-2.9.9-3.6.9-.8 0-1.9-.9-3.1-.9-1.6 0-3.1.9-3.9 2.4-1.7 2.9-.4 7.3 1.2 9.7.8 1.2 1.7 2.5 3 2.4 1.2-.1 1.7-.8 3.1-.8 1.5 0 1.9.8 3.2.7 1.3 0 2.1-1.2 2.9-2.4.9-1.3 1.3-2.6 1.3-2.7-.1 0-2.7-1-2.7-3.7zM13.9 5.4c.7-.8 1.1-1.9 1-3-1 0-2.2.6-2.9 1.4-.6.7-1.1 1.9-1 3 1.1.1 2.2-.6 2.9-1.4z"/></svg>`;
  }
  if (key === 'linux') {
    return `<svg ${common}><path d="M12 2c-2.2 0-3.5 1.8-3.5 3.9 0 1.4.4 2.4.4 3.5 0 1.2-1.2 2-1.8 3.4-.5 1.1-.1 2 .5 2.4-.9 1-.9 2.6.6 3.3 1 .5 2.2.7 3.8.7s2.8-.2 3.8-.7c1.5-.7 1.5-2.3.6-3.3.6-.4 1-1.3.5-2.4-.6-1.4-1.8-2.2-1.8-3.4 0-1.1.4-2.1.4-3.5C15.5 3.8 14.2 2 12 2zm-1.4 3.2c.4 0 .7.4.7.9s-.3.9-.7.9-.7-.4-.7-.9.3-.9.7-.9zm2.8 0c.4 0 .7.4.7.9s-.3.9-.7.9-.7-.4-.7-.9.3-.9.7-.9zM12 8.1c.9 0 1.9.5 1.9.9 0 .5-1 1.3-1.9 1.3s-1.9-.8-1.9-1.3c0-.4 1-.9 1.9-.9z"/></svg>`;
  }
  if (key === 'android') {
    return `<svg ${common}><path d="M7.2 8.5h9.6c.6 0 1 .4 1 1v6.4c0 .8-.7 1.5-1.5 1.5h-.8v2.1a1.2 1.2 0 0 1-2.4 0v-2.1h-3.4v2.1a1.2 1.2 0 0 1-2.4 0v-2.1h-.8c-.8 0-1.5-.7-1.5-1.5V9.5c0-.6.4-1 1-1zm-2.3.1c.6 0 1 .4 1 1v4.1a1 1 0 0 1-2 0V9.6c0-.6.4-1 1-1zm14.2 0c.6 0 1 .4 1 1v4.1a1 1 0 0 1-2 0V9.6c0-.6.4-1 1-1zM8.6 3.2l1.2-1.2.6.6-1.2 1.2a5.4 5.4 0 0 1 5.6 0L13.6 2.6l.6-.6 1.2 1.2a4.9 4.9 0 0 1 2.2 3.8H6.4c.1-1.6.9-3 2.2-3.8zM9.5 5a.7.7 0 1 0 0-1.4.7.7 0 0 0 0 1.4zm5 0a.7.7 0 1 0 0-1.4.7.7 0 0 0 0 1.4z"/></svg>`;
  }
  if (key === 'tv') {
    return `<svg ${common}><path d="M3 4h18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-7v2h3v2H7v-2h3v-2H3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 2v10h18V6z"/></svg>`;
  }
  if (key === 'pwa' || key === 'chromeos') {
    return `<svg ${common}><path d="M12 2a10 10 0 0 1 8.6 5H12a5 5 0 0 0-4.5 2.8L4.2 4.9A10 10 0 0 1 12 2zM2.1 7.2l4.4 7.6A5 5 0 0 0 12 17c.2 0 .4 0 .6-.1L9.9 22A10 10 0 0 1 2.1 7.2zM15.5 9.1A5 5 0 0 1 17 12c0 1-.3 1.9-.8 2.7H8.9A5 5 0 0 1 12 7h8.4a10 10 0 0 1-1.3 2.1z"/></svg>`;
  }
  return `<svg ${common}><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2c1.7 0 3.2.7 4.4 1.8L12 4zm-4.5.9 4.4 7.6a5 5 0 0 0 4.4 2.5h4.5A10 10 0 0 1 7.5 4.9zM3.2 9.6 7.6 17a5 5 0 0 0 2.8 2.4A8 8 0 0 1 3.2 9.6z"/></svg>`;
}

function card(key, extraClass) {
  const data = PLATFORM_DOWNLOADS[key];
  const steps = STEPS[key] || [];
  const ext = data.file ? data.file.split('.').pop() : '';
  const download = data.file
    ? `<a class="btn-primary dl-download" href="${SITE_URL}/apps/dist/${data.file}" download>
         <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M12 3a1 1 0 0 1 1 1v8.6l3.3-3.3 1.4 1.4-5.7 5.7-5.7-5.7 1.4-1.4L11 12.6V4a1 1 0 0 1 1-1zM4 19h16v2H4z"/></svg>
         Download .${ext} <span class="dl-size" data-size="${key}"></span>
       </a>`
    : '';
  const alt = data.alt
    ? `<a class="btn-secondary dl-download" href="${SITE_URL}/apps/dist/${data.alt.file}" download>${data.alt.label} <span class="dl-size" data-size="${data.alt.key}"></span></a>`
    : '';
  return `<article class="dl-card ${extraClass || ''}" data-platform="${key}">
    <span class="dl-ico">${platformIcon(key)}</span>
    <div class="dl-card-main">
      <h3>${data.label} <span class="dl-tag">${data.runtime}</span>${key === 'pwa' ? '<span class="dl-tag dl-tag-soft">Recommended</span>' : ''}</h3>
      <p>${data.note}</p>
      <div class="dl-actions">
        ${key === 'pwa' ? `<button class="btn-primary dl-download" id="dlPwaInstall" type="button">Install from the browser</button>` : download + alt}
        <details class="dl-steps"><summary>Setup steps</summary><ol>${steps.map((s) => '<li>' + s + '</li>').join('')}</ol></details>
      </div>
    </div>
  </article>`;
}

function moreCard() {
  return `<article class="dl-card dl-card-wide">
    <span class="dl-ico">${platformIcon('tv')}</span>
    <div class="dl-card-main">
      <h3>More platforms <span class="dl-tag dl-tag-soft">PWA</span></h3>
      <p>Anywhere Chrome, Edge, or Safari runs, PIXELTube can be added to the home screen or dock.</p>
      <div class="dl-actions">
        <details class="dl-steps"><summary>Android, iPhone, Fire TV &amp; smart TVs</summary><ol>
          <li><b>Android:</b> grab the APK above, or use Chrome menu ⋮ → Add to Home screen for the PWA.</li>
          <li><b>iPhone / iPad:</b> Safari → Share → Add to Home Screen.</li>
          <li><b>Fire TV / smart TV:</b> open the site in Silk or the TV browser, then add it to the home row. Casting from your phone also works.</li>
          <li><b>Chromebook (Linux):</b> use the Linux package in a Crostini container.</li>
        </ol></details>
      </div>
    </div>
  </article>`;
}

export function openDownloadApp() {
  const root = document.getElementById('modalRoot');
  if (!root) return;

  const detected = detectPlatform();
  const suggestion = Object.prototype.hasOwnProperty.call(PLATFORM_DOWNLOADS, detected) ? detected : 'pwa';

  root.innerHTML = `<div class="modal-backdrop" data-download-backdrop>
    <div class="modal-wrap dl-modal-wrap">
      <div class="modal dl-modal" role="dialog" aria-modal="true" aria-label="Download PIXELTube">
        <button class="close" type="button" data-download-close aria-label="Close download options">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg>
        </button>
        <h2>Download PIXELTube</h2>
        <p class="lede">Pick your platform. Every build opens the same live PIXELTube at <b>www.pixeltube.pixlect-studios.com</b>, and the Arcade stays playable without Wi-Fi.</p>

        <div class="dl-detected">Detected: <b>${platformName(detected)}</b>${suggestion === 'pwa' ? ' — the PWA is the fastest route.' : ' — highlighted below.'}</div>

        <div class="dl-grid">
          ${card('pwa', suggestion === 'pwa' ? 'is-suggested' : '')}
          ${card('windows', suggestion === 'windows' ? 'is-suggested' : '')}
          ${card('android', suggestion === 'android' ? 'is-suggested' : '')}
          ${card('macos', suggestion === 'macos' ? 'is-suggested' : '')}
          ${card('linux', suggestion === 'linux' ? 'is-suggested' : '')}
        </div>

        ${moreCard()}

        <p class="dl-status" id="dlPwaStatus">Install the web app for an offline-capable window, or grab a desktop build for a double-click launch.</p>
        <p class="dl-foot">Downloads come from <b>www.pixeltube.pixlect-studios.com</b>. The Windows and Android builds open that same address in an app window / WebView, so they always run the current site. Source is in <a href="./apps/README.md" target="_blank" rel="noopener">apps/</a>.</p>
      </div>
    </div>
  </div>`;

  /* --- close behaviour --- */
  const close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  root.querySelector('[data-download-close]').addEventListener('click', close);
  root.querySelector('[data-download-backdrop]').addEventListener('click', (event) => {
    if (event.target === event.currentTarget) close();
  });

  /* --- install button --- */
  refreshInstallButtons();
  const installButton = root.querySelector('#dlPwaInstall');
  if (installButton) installButton.addEventListener('click', installPwa);

  /* --- sizes / version from the build manifest --- */
  fetch('./apps/dist/index.json', { cache: 'no-store' })
    .then((response) => response.ok ? response.json() : null)
    .then((data) => {
      if (!data || !root.querySelector('.dl-modal')) return;
      const files = data.platforms || {};
      root.querySelectorAll('[data-size]').forEach((node) => {
        const info = files[node.dataset.size];
        if (!info || !info.size) return;
        const mb = info.size / 1048576;
        node.textContent = '· ' + (mb >= 0.1 ? mb.toFixed(1) + ' MB' : Math.max(1, Math.round(info.size / 1024)) + ' KB');
      });
      const versionNode = root.querySelector('.dl-detected');
      if (versionNode && data.version) {
        versionNode.insertAdjacentHTML('beforeend', ` <span class="dl-version">v${data.version}</span>`);
      }
    })
    .catch(() => { /* offline: keep the plain download links */ });

  const first = root.querySelector('[data-download-close]');
  if (first) first.focus({ preventScroll: true });
}

/* Delegate so re-rendered sidebars/topbars keep working. */
document.addEventListener('click', (event) => {
  const trigger = event.target.closest('[data-download-app]');
  if (!trigger) return;
  event.preventDefault();
  openDownloadApp();
});
