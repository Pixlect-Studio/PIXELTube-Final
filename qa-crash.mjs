i export default async function run(page, ui) {
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });

  // Sign in as admin + save a linked ad source (worst case config), then watch a long.
  await page.goto('http://localhost:8124/#/admin/ads');
  await page.waitForTimeout(8000);
  await page.evaluate(() => {
    window.postMessage({ type: 'PIXLECT_AUTH', app: 'PIXELTube', status: 'success', user: { uid: 'dSs1Y55uKrcCeaXYLOqI2yco4HL2', username: 'admin14', icon: { bg: '#38bdf8', emoji: 'A' } } }, window.location.origin);
  });
  await page.waitForTimeout(5000);
  await page.evaluate(() => {
    const raw = localStorage.getItem('pixeltube:pixlect_user');
    if (raw) localStorage.setItem('pixeltube_pixlect', raw);
  });
  await page.reload();
  await page.waitForTimeout(15000);

  // Leave a linked source in place (the configuration that crashes for the user).
  await page.evaluate(() => {
    const row = document.querySelector('[data-ad-src]');
    if (row) { row.value = 'ads/bloxz_ad.mp4|https://bloxz.example.com'; document.querySelector('[data-ad-save]').click(); }
  });

  // Try playback.
  await page.goto('http://localhost:8124/#/longs');
  let href = null;
  for (let i = 0; i < 50; i++) {
    await page.waitForTimeout(1000);
    href = await page.evaluate(() => { const c = document.querySelector('#view .card'); return c ? c.getAttribute('href') : null; });
    if (href) break;
  }

  let playback = null;
  if (href) {
    await page.goto('http://localhost:8124/#/watch/' + href.split('/').pop());
    for (let i = 0; i < 30; i++) {
      await page.waitForTimeout(1000);
      if (await page.evaluate(() => !!document.querySelector('.player video'))) break;
    }
    playback = await page.evaluate(() => {
      const v = document.querySelector('.player video');
      if (!v) return { video: false };
      v.muted = true;
      return v.play().then(() => ({ video: true, playing: !v.paused })).catch(e => ({ video: true, playErr: String(e) }));
    });
    await page.waitForTimeout(20000);
  }

  const crashState = await page.evaluate(() => ({
    bodyLen: document.body.innerText.length,
    view: document.getElementById('view').innerText.slice(0, 120),
    hasPlayer: !!document.querySelector('.player video')
  }));

  return { errors: errors.slice(0, 12), href, playback, crashState };
}
