/* ============================================================
   PIXELTube — embeds.js
   Full-page embeds of the Pixlect Studios community sites:

     #/chat    → Community Chat   https://www.chat.pixlect-studios.com
     #/arcade  → Arcade           https://unblocked-free-games.lovable.app

   Both are third-party pages loaded in an iframe. If a site refuses to
   be framed (X-Frame-Options / frame-ancestors), the "Open in new tab"
   action in the header is the fallback.
   ============================================================ */

export const EMBEDS = {
  chat: {
    url: 'https://www.chat.pixlect-studios.com/',
    title: 'Community Chat',
    blurb: 'Live chat with the PIXELTube community',
    icon: '💬',
    allow: 'autoplay; clipboard-write; microphone; camera; encrypted-media; fullscreen; picture-in-picture'
  },
  arcade: {
    url: 'https://unblocked-free-games.lovable.app/',
    title: 'Arcade',
    blurb: 'Free browser games — no installs, no downloads',
    icon: '🕹️',
    allow: 'autoplay; fullscreen; clipboard-write; gamepad; encrypted-media'
  }
};

export function hasEmbed(key) {
  return Object.prototype.hasOwnProperty.call(EMBEDS, key);
}

export function viewEmbed(key) {
  const app = EMBEDS[key];
  if (!app) return '';

  return `<section class="embed-page" data-embed="${key}">
    <header class="embed-head">
      <span class="embed-ico" aria-hidden="true">${app.icon}</span>
      <div class="embed-titles">
        <h1>${app.title}</h1>
        <p>${app.blurb}</p>
      </div>
      <div class="embed-tools">
        <button class="embed-btn" type="button" data-embed-reload>↻ Reload</button>
        <a class="embed-btn embed-btn-primary" href="${app.url}" target="_blank" rel="noopener noreferrer">Open ↗</a>
      </div>
    </header>

    <div class="embed-stage">
      <iframe class="embed-frame" src="${app.url}" data-embed-src="${app.url}"
              title="${app.title}" allow="${app.allow}" allowfullscreen
              referrerpolicy="strict-origin-when-cross-origin"></iframe>
    </div>

    <p class="embed-note">
      Runs at <b>${app.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</b>.
      If the panel stays blank the site blocks embedding in another tab — use <b>Open ↗</b>.
    </p>
  </section>`;
}

/* Header actions. Called right after the view HTML is inserted. */
export function initEmbed(root) {
  const page = (root || document).querySelector('.embed-page');
  if (!page) return;
  const frame = page.querySelector('.embed-frame');
  const reload = page.querySelector('[data-embed-reload]');
  if (frame && reload) {
    reload.addEventListener('click', () => {
      const url = frame.dataset.embedSrc || frame.src;
      /* Re-assigning the same URL is a no-op in some browsers, so blank it first. */
      frame.src = 'about:blank';
      requestAnimationFrame(() => { frame.src = url; });
    });
  }
}
