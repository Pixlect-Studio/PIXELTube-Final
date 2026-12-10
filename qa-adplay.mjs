export default async function run(page, ui) {
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));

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

  // Linked source config (the case that "instant finished").
  await page.evaluate(() => {
    const row = document.querySelector('[data-ad-src]');
    if (row) { row.value = 'ads/bloxz_ad.mp4|https://bloxz.example.com'; document.querySelector('[data-ad-save]').click(); }
  });

  // Find a long video and play it.
  await page.goto('http://localhost:8124/#/longs');
  let href = null;
  for (let i = 0; i < 50; i++) {
    await page.waitForTimeout(1000);
    href = await page.evaluate(() => { const c = document.querySelector('#view .card'); return c ? c.getAttribute('href') : null; });
    if (href) break;
  }
  if (!href) return { errors, error: 'no longs' };

  await page.goto('http://localhost:8124/#/watch/' + href.split('/').pop());
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(1000);
    if (await page.evaluate(() => !!document.querySelector('.player video'))) break;
  }

  const play = await page.evaluate(() => {
    const v = document.querySelector('.player video');
    if (!v) return { video: false };
    v.muted = true;
    return v.play().then(() => ({ video: true, playing: !v.paused })).catch(e => ({ video: true, playErr: String(e) }));
  });

  // Speed to the first break (8–15s) fast.
  await page.evaluate(() => { const v = document.querySelector('.player video'); if (v) v.playbackRate = 4; });

  // Wait for the ad overlay.
  let adShown = false, adInfo = null;
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(1000);
    if (await page.evaluate(() => !!document.querySelector('.pt-ad-break'))) { adShown = true; break; }
  }
  if (adShown) {
    adInfo = await page.evaluate(() => ({
      linkBox: !!document.querySelector('.pt-ad-linkbox'),
      linkHref: (document.querySelector('.pt-ad-linkbox') || {}).getAttribute ? document.querySelector('.pt-ad-linkbox').getAttribute('href') : null,
      visitLabel: (document.querySelector('.pt-ad-visit') || {}).textContent || null,
      badge: (document.querySelector('.pt-ad-tag') || {}).textContent || null,
      adSrc: ((document.querySelector('.pt-ad-video') || {}).currentSrc || '').split('/').pop(),
      mainPaused: (document.querySelector('.player video') || {}).paused
    }));
    // How long does the ad actually stay up? Sample every 0.5s for 15s.
    let ms = 0, stillUp = true;
    while (ms < 15000) {
      await page.waitForTimeout(500); ms += 500;
      if (!(await page.evaluate(() => !!document.querySelector('.pt-ad-break')))) { stillUp = false; break; }
    }
    adInfo.stayedUpMs = stillUp ? '>=15000' : ms;
  }

  // Restore plain source.
  await page.evaluate(() => {
    const row = document.querySelector('[data-ad-src]');
    if (row) { row.value = 'ads/bloxz_ad.mp4'; document.querySelector('[data-ad-save]').click(); }
  });

  return { errors: errors.slice(0, 8), play, adShown, adInfo };
}
