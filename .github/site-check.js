// Smoke test of the web version: opens the site, starts an episode, and reports whether the
// recorded clips played (or the browser voice), with the audio responses. Used by site-check.yml.
// Opens the site, starts an episode and reports whether recorded clips or the browser voice played.
const { chromium } = require('playwright');
const base = process.argv[2];
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: { width: 430, height: 900 }, locale: 'en-AU' });
  const page = await ctx.newPage();
  const audio = [];
  page.on('response', (r) => { if (/\/audio\//.test(r.url())) audio.push(`${r.status()} ${r.url().replace(base, '')} ${r.headers()['content-type'] || ''}`); });
  page.on('pageerror', (e) => console.log('page error:', e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('console', m.type(), m.text().slice(0, 200)); });
  await page.addInitScript(() => {
    window.__spoken = [];
    if (window.speechSynthesis) { const s = window.speechSynthesis.speak.bind(window.speechSynthesis); window.speechSynthesis.speak = (u) => { window.__spoken.push(u.text); return s(u); }; }
    const play = HTMLMediaElement.prototype.play; window.__played = [];
    HTMLMediaElement.prototype.play = function () { window.__played.push(this.currentSrc || this.src); return play.call(this); };
  });
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2000);
  await page.getByText('The Bakery Cat').first().click();
  await page.waitForTimeout(800);
  await page.getByText('Start reading').first().click();
  await page.waitForTimeout(800);
  await page.getByText('Start reading').first().click().catch(() => {});
  await page.waitForTimeout(1500);
  await page.getByLabel('Play episode from the bookmark').click();
  await page.waitForTimeout(6000);
  const r = await page.evaluate(() => ({ spoken: window.__spoken.slice(0, 3), played: [...new Set(window.__played)].slice(0, 3) }));
  console.log(JSON.stringify(r, null, 1));
  console.log('audio responses:\n' + audio.slice(0, 8).join('\n'));
  await b.close();
})();
