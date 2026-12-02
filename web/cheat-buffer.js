// The two Buffer calls src/trace.js and src/game.js make (from bytes, to hex; concat), for the page's bundle of
// web/cheat-core.js: scripts/build-web.js injects this in place of Node's Buffer, inside the bundle only.
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
export const Buffer = {
  from: (b) => ({ toString: () => hex(b) }),
  concat: (parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; },
};
