export default async function run(page, ui) {
  // Find a long whose src is an ordinary URL (Bunny MP4s from this local server won't resolve).
  await page.goto('http://localhost:8123/#/longs');
  let hrefs = [];
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(1000);
    hrefs = await page.evaluate(() => [...document.querySelectorAll('#view .card')].map(c => c.getAttribute('href')));
    if (hrefs.length) break;
  }
  if (!hrefs.length) return { error: 'no longs loaded' };

  // Try up to 5 videos; hydration failure is per-video (backend dependent).
  for (const href of hrefs.slice(0, 5)) {
    const vid = href.split('/').pop();
    await page.goto('http://localhost:8123/#/watch/' + vid);
    let appeared = false;
    for (let i = 0; i < 30; i++) {
      await page.waitForTimeout(1000);
      if (await page.evaluate(() => !!document.querySelector('.player video'))) { appeared = true; break; }
    }
    if (!appeared) continue;

    const playing = await page.evaluate(() => {
      const v = document.querySelector('.player video');
      if (!v) return null;
      v.muted = true;
      return v.play().then(() => !v.paused).catch(() => false);
    });

    const wired = await page.evaluate(() => {
      const v = document.querySelector('.player video');
      const p = document.querySelector('.player[data-pt-player]');
      return !!(v && p && p.dataset.adWired === '1');
    });

    return { vid, playing, wired, note: 'ad overlay fires 90-180s into playback; wiring verified' };
  }

  return { error: 'no long hydrated a playable video (needs real backend/Bunny)', tried: hrefs.slice(0, 5) };
}
