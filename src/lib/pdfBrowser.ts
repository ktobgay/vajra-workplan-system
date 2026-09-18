/** Launches headless Chromium for PDF export — shared by every PDF route so
 * they all get the same container-safe flags. `--disable-dev-shm-usage` is
 * the one that matters most: Docker gives /dev/shm only 64MB by default,
 * which is the classic cause of Chromium crashing (not hanging, not OOM —
 * a hard crash on launch) inside a container, independent of how much RAM
 * the host actually has. `--disable-gpu` just trims memory further, harmless
 * for a headless render. */
export async function launchPdfBrowser() {
  const puppeteer = (await import('puppeteer')).default;
  return puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
}
