// Count each X post in docs/launch-thread.md the way X does (a link counts 23, <VIDEO> is a link, emoji count 2) and
// write the table between the lengths:start / lengths:end markers. Fails if a post is over 280.
//   node scripts/film/post-lengths.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.mjs';

const f = join(ROOT, 'docs/launch-thread.md');
const md = readFileSync(f, 'utf8');
const xlen = (t) => {
  const s = t.replace(/<VIDEO>/g, 'https://youtu.be/xxxxxxxxxxx').replace(/https?:\/\/\S+/g, 'x'.repeat(23));
  let n = 0;
  for (const ch of s) n += ch.codePointAt(0) > 0x2fff ? 2 : 1;
  return n;
};
const posts = [];
const single = md.match(/## One standalone post\s+```\n([\s\S]*?)```/);
posts.push(['Standalone', single[1].trim()]);
for (const m of md.matchAll(/\*\*(\d) · ([^*]+)\*\*\n```\n([\s\S]*?)```/g)) posts.push([`Thread ${m[1]} (${m[2].trim()})`, m[3].trim()]);
const rows = posts.map(([k, t]) => `| ${k} | ${xlen(t)} |${xlen(t) > 280 ? ' **over 280** |' : ' ok |'}`);
const block = ['| Post | Characters as X counts them | Fits 280 |', '|---|---|---|', ...rows].join('\n');
writeFileSync(f, md.replace(/<!-- lengths:start[\s\S]*?<!-- lengths:end -->/, `<!-- lengths:start (node scripts/film/post-lengths.mjs) -->\n${block}\n<!-- lengths:end -->`));
console.log(block);
if (posts.some(([, t]) => xlen(t) > 280)) process.exit(1);
