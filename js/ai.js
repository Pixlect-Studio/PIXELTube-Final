/* ============================================================
   PIXELTube — PIXEL AI (chatbot)
   Wraps the hosted embed in a proper page: lazy loading, an
   offline fallback, and retry. The chatbot needs a connection;
   the rest of PIXELTube (and the Arcade) does not.
   ============================================================ */

export const AI_EMBED_URL = 'https://embeddable.live/embed/Ei97zOshiy';

export function viewAI() {
  return `
  <div class="page-head ai-head">
    <div class="ai-heading">
      <h1>PIXEL AI <span class="ai-beta">BETA</span></h1>
      <p>Ask about anything on PIXELTube — the assistant lives in the panel below.</p>
    </div>
    <div class="ai-head-tools">
      <span class="ai-status" id="aiStatus" data-online="1"><i></i><span>Ready</span></span>
      <a class="btn-secondary ai-open" href="${AI_EMBED_URL}" target="_blank" rel="noopener">Open full screen ↗</a>
    </div>
  </div>

  <section class="ai-shell">
    <div class="ai-frame" id="aiFrameWrap">
      <iframe id="aiFrame" class="ai-iframe" title="PIXELTube Chat" data-src="${AI_EMBED_URL}"
        loading="lazy" allow="clipboard-write; microphone; autoplay" referrerpolicy="strict-origin-when-cross-origin"></iframe>
      <div class="ai-offline" id="aiOffline" hidden>
        <span class="ai-offline-ico" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor"><path d="M2.3 3.7 1 5l3.3 3.3A10 10 0 0 0 2 12s3.6 7 10 7c1.4 0 2.7-.3 3.9-.8L20 22.3l1.3-1.3zM12 5c6.4 0 10 7 10 7a19 19 0 0 1-2.2 3.1l-2.6-2.6A5 5 0 0 0 9.5 7.2L7.1 4.8A11 11 0 0 1 12 5zm0 11a4 4 0 0 1-4-4c0-.6.1-1.1.3-1.6l1.6 1.6a2.5 2.5 0 0 0 3.1 3.1l1.6 1.6c-.5.2-1 .3-1.6.3z"/></svg>
        </span>
        <h2>PIXEL AI is offline</h2>
        <p>The assistant runs in the cloud, so it needs a connection. Your downloads, library, and the Arcade still work offline.</p>
        <div class="ai-offline-actions">
          <button class="btn-primary" id="aiRetry" type="button">Try again</button>
          <a class="btn-secondary" href="#/arcade">Play the Arcade instead</a>
        </div>
      </div>
    </div>
    <p class="ai-note">Powered by the PIXELTube chat embed. Don't share passwords or payment details with any assistant.</p>
  </section>`;
}

export function initAI(root) {
  if (!root) return;
  const frame = root.querySelector('#aiFrame');
  const offline = root.querySelector('#aiOffline');
  const status = root.querySelector('#aiStatus');
  const retry = root.querySelector('#aiRetry');
  if (!frame || !offline) return;

  const src = frame.dataset.src || AI_EMBED_URL;
  let loaded = false;

  function setOnline(online) {
    if (status) {
      status.dataset.online = online ? '1' : '0';
      const label = status.querySelector('span');
      if (label) label.textContent = online ? (loaded ? 'Connected' : 'Ready') : 'Offline';
    }
    offline.hidden = online;
    if (!online) {
      frame.removeAttribute('src');
      loaded = false;
    } else if (!frame.getAttribute('src')) {
      frame.setAttribute('src', src);
    }
  }

  function retryConnection() {
    if (!navigator.onLine) {
      setOnline(false);
      return;
    }
    loaded = false;
    setOnline(true);
    frame.setAttribute('src', src);
    if (status) {
      const label = status.querySelector('span');
      if (label) label.textContent = 'Connecting…';
    }
  }

  frame.addEventListener('load', () => {
    loaded = true;
    if (status && navigator.onLine) {
      const label = status.querySelector('span');
      if (label) label.textContent = 'Connected';
    }
  });

  if (retry) retry.addEventListener('click', retryConnection);
  window.addEventListener('online', () => setOnline(true));
  window.addEventListener('offline', () => setOnline(false));
  setOnline(navigator.onLine);
}
