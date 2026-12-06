// Render the YouTube thumbnail (scripts/film/cards/thumb.html) to docs/media/thumbnail.png, 1280x720.
//   node scripts/film/thumbnail.mjs
import { join } from 'node:path';
import { browser, cardUrl, ROOT } from './lib.mjs';

const b = await browser();
const page = await b.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(cardUrl('thumb'));
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(300);
const out = join(ROOT, 'docs/media/thumbnail.png');
await page.screenshot({ path: out });
await b.close();
console.log(out);
