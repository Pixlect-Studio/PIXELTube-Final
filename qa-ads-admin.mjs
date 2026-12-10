export default async function run(page, ui) {
  await page.goto('http://localhost:8124/#/admin/ads');
  await page.waitForTimeout(8000);

  // Sign in.
  await page.evaluate(() => {
    window.postMessage({ type: 'PIXLECT_AUTH', app: 'PIXELTube', status: 'success', user: { uid: 'dSs1Y55uKrcCeaXYLOqI2yco4HL2', username: 'admin14', icon: { bg: '#38bdf8', emoji: 'A' } } }, window.location.origin);
  });
  await page.waitForTimeout(6000);
  await page.evaluate(() => {
    const raw = localStorage.getItem('pixeltube:pixlect_user');
    if (raw) localStorage.setItem('pixeltube_pixlect', raw);
  });
  await page.reload();
  await page.waitForTimeout(15000);

  const result = await page.evaluate(() => {
    const nav = [...document.querySelectorAll('.admin-nav-item')].map(a => a.textContent.trim() + '|' + a.getAttribute('href'));
    const fm = document.querySelector('[data-ad-first-min]');
    if (!fm) return { nav, error: 'editor fields missing' };
    fm.value = '3';
    document.querySelector('[data-ad-first-max]').value = '6';
    document.querySelector('[data-ad-badge]').value = 'SPONSOR';
    document.querySelector('[data-ad-save]').click();
    const cfg = JSON.parse(localStorage.getItem('pixeltube_ad_config') || '{}');
    const status = (document.querySelector('[data-ad-status]') || {}).textContent || '';
    document.querySelector('[data-ad-src-add]').click();
    const rows = document.querySelectorAll('[data-ad-src]').length;
    // Restore defaults.
    document.querySelector('[data-ad-first-min]').value = '8';
    document.querySelector('[data-ad-first-max]').value = '15';
    document.querySelector('[data-ad-badge]').value = 'AD';
    document.querySelector('[data-ad-save]').click();
    return { nav, saved: cfg, status, srcRowsAfterAdd: rows };
  });

  return result;
}
