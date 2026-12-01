/* ============================================================
   PIXELTube - Support chat
   The hosted chatbot lives in a bottom-right support panel.
   It is loaded lazily, only when the panel is opened.
   ============================================================ */

export const SUPPORT_EMBED_URL = 'https://embeddable.live/embed/Ei97zOshiy';

let started = false;

export function initSupport() {
  if (started) return;
  const root = document.getElementById('pixSupport');
  if (!root) return;
  started = true;

  const fab = root.querySelector('#supportFab');
  const panel = root.querySelector('#supportPanel');
  const frame = root.querySelector('#supportFrame');
  const loading = root.querySelector('#supportLoading');
  const offline = root.querySelector('#supportOffline');
  const status = root.querySelector('#supportStatus');
  const closeBtn = root.querySelector('#supportClose');
  const reloadBtn = root.querySelector('#supportReload');
  const retryBtn = root.querySelector('#supportRetry');
  if (!fab || !panel || !frame || !loading || !offline) return;

  const src = frame.dataset.src || SUPPORT_EMBED_URL;
  let loaded = false;

  function setStatus(online, text) {
    root.dataset.online = online ? '1' : '0';
    if (!status) return;
    status.dataset.online = online ? '1' : '0';
    const label = status.querySelector('span');
    if (label) label.textContent = text || (online ? 'Online' : 'Offline');
  }

  function showOffline() {
    offline.hidden = false;
    loading.hidden = true;
    frame.hidden = true;
    frame.removeAttribute('src');
    loaded = false;
    setStatus(false, 'Offline');
  }

  function loadFrame(force) {
    if (!navigator.onLine) { showOffline(); return; }
    offline.hidden = true;
    frame.hidden = false;
    setStatus(true, loaded && !force ? 'Connected' : 'Connecting...');
    if (force || !frame.getAttribute('src')) {
      loaded = false;
      loading.hidden = false;
      frame.setAttribute('src', src);
    } else {
      loading.hidden = true;
    }
  }

  function open() {
    root.dataset.open = '1';
    fab.setAttribute('aria-expanded', 'true');
    panel.setAttribute('aria-hidden', 'false');
    document.body.classList.add('support-open');
    loadFrame(false);
    window.setTimeout(function () { if (closeBtn) closeBtn.focus(); }, 80);
  }

  function close() {
    root.dataset.open = '0';
    fab.setAttribute('aria-expanded', 'false');
    panel.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('support-open');
    fab.focus();
  }

  fab.addEventListener('click', function () {
    if (root.dataset.open === '1') close(); else open();
  });
  if (closeBtn) closeBtn.addEventListener('click', close);
  if (reloadBtn) reloadBtn.addEventListener('click', function () {
    if (!navigator.onLine) { showOffline(); return; }
    frame.removeAttribute('src');
    loading.hidden = false;
    loadFrame(true);
  });
  if (retryBtn) retryBtn.addEventListener('click', function () { loadFrame(true); });

  frame.addEventListener('load', function () {
    if (!frame.getAttribute('src')) return;
    loaded = true;
    loading.hidden = true;
    if (navigator.onLine) setStatus(true, 'Connected');
  });

  window.addEventListener('online', function () {
    setStatus(true, 'Connecting...');
    if (root.dataset.open === '1') loadFrame(false);
  });
  window.addEventListener('offline', function () {
    showOffline();
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && root.dataset.open === '1') close();
  });

  if (navigator.onLine) {
    setStatus(true, 'Online');
  } else {
    showOffline();
  }
}
