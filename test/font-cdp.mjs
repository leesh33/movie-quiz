import { chromium } from '/workspace/reelpin-verify-v2.13/node_modules/playwright/index.mjs';
const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await page.goto('http://127.0.0.1:8123/index.html', { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);
const cdp = await ctx.newCDPSession(page);
await cdp.send('DOM.enable');
await cdp.send('CSS.enable');
const doc = await cdp.send('DOM.getDocument', { depth: -1 });
async function fontsFor(selector) {
  const node = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector });
  const res = await cdp.send('CSS.getPlatformFontsForNode', { nodeId: node.nodeId });
  return res.fonts;
}
console.log('h1 더코:', JSON.stringify(await fontsFor('.brand-text h1')));
console.log('brand p:', JSON.stringify(await fontsFor('.brand-text p')));
console.log('mode name:', JSON.stringify(await fontsFor('.mode .mode-name')));
console.log('option:', JSON.stringify(await fontsFor('#total-line')));
await browser.close();
