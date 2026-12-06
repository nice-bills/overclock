// The one table the film is built from: the recorder (record.mjs) takes each shot's slot length, layout, corner label and
// captions from here, assemble.sh takes the start times (via `node scripts/film/shots.mjs --tsv`), and docs/demo-script.md's
// timed script is generated from it (`node scripts/film/script-md.mjs`). Change a line here, never in three places.
//
// Every number on screen has a source:
//   #4890 verdict, 80 / 10 / 70, 7,027, 1,317 ... docs/fabx-findings.md, docs/certificates-on-chain.196.json (and read live)
//   1,071 of 1,864 ................................ docs/census.md
//   441M gas, 182K gas, 210M block ................ docs/mainnet-run.md, README
//   testnet: step 777,777 of 1,644,000 ............ docs/testnet-run.md, proof tx 0xf6ae8766…df14c
//   testnet job 9: gate 51,795 of 54,552 .......... resolveLeaf tx 0x93db0b2b…d06ea (read from chain 1952)
//   v1 mainnet: 3 jobs, 3 cheats caught ........... docs/mainnet-run.md, docs/headline-demos.md
//   v2 0xDC23…22b5, block 77,725,119 .............. deployments/196.json (and read live)

export const TITLE = 'Overclock';

export const SHOTS = [
  {
    id: 's01', start: 0, end: 8, layout: 'desktop', label: 'FabX miner #4890 · X Layer mainnet', labelKind: '',
    what: 'Hook card. A miner card stamped VERIFIED ✓ (the familiar format). Input 0x00 goes in; the answer slot types 1, then flips to 0 in red. The stamp cracks.',
    vo: 'This chip is marked verified. Give it a zero, and it should answer one. It answers zero. Every time.',
    captions: ['Marked **VERIFIED**', 'Input 0x00 → should answer **1**', 'It answers !!0!!. Every time.'],
  },
  {
    id: 's02', start: 8, end: 15, layout: 'desktop', label: 'Checked against FabX’s own reference', labelKind: '',
    what: 'Counter card: 7,027 miner tiles fill the screen; 80 of them turn red one by one.',
    vo: 'And it’s not alone. Eighty “verified” miners on X Layer don’t match their own reference. So why did nobody catch them?',
    captions: ['**7,027** FabX miners checked', '!!80!! marked verified don’t match FabX’s own reference'],
  },
  {
    id: 's03', nav: true, start: 15, end: 25, layout: 'desktop', label: 'Live site · overclock-board.onrender.com', labelKind: '',
    what: 'The Floor (/#floor) on the live site: every machine on X Layer, one cell each. Slow scroll.',
    vo: 'Because the chain can’t run them. Most machines on X Layer are too big for one block. So when someone posts an answer, you just trust them.',
    captions: ['**1,071** of 1,864 machines on X Layer can’t run 1,000 steps in one block'],
  },
  {
    id: 's04', start: 25, end: 35, layout: 'desktop', label: 'X Layer mainnet · Overclock v1 job 0', labelKind: '',
    what: 'Gas card: a bar for "run it directly" (441M) bursting past the block line (210M); a sliver for Overclock (182K).',
    vo: 'So we built Overclock. Anyone runs the machine off-chain and posts the answer with a bond. If the answer is honest, that’s two transactions.',
    captions: ['Run it on-chain: **441,000,000** gas. One block holds 210,000,000.', 'Overclock: **182,000** gas. Two transactions.'],
  },
  {
    id: 's05', start: 35, end: 57, layout: 'phone', label: 'X Layer testnet · live', labelKind: 'testnet',
    what: 'Phone, live on X Layer testnet: Run a job (/#run), pick Game of Life, Post (fee 0.0001 test OKB). Tracker: claimed with a bond → 2-minute challenge window (8× with a real-time clock) → final → the phone re-runs the board: matches.',
    vo: 'Here it is on a phone, on X Layer testnet. I pick a Game of Life board and post it, for a ten-thousandth of an OKB. An operator claims the answer and locks a bond. For two minutes, anyone can object. Nobody does. It’s final, and my phone re-checks the board itself.',
    captions: ['Post a job: fee **0.0001** test OKB', 'An operator claims the answer, with a bond', '2-minute window: anyone can object', 'Final. The phone re-ran it: **matches bit for bit**'],
  },
  {
    id: 's06', nav: true, start: 57, end: 90, layout: 'desktop', label: 'X Layer testnet · live', labelKind: 'testnet',
    what: 'Desktop, live on X Layer testnet: Catch a cheat. A lying operator claims a board with one wrong cell (red). Click Challenge. The dispute narrows 54,552 steps → 4,096 → 256 → 16 → 1 gate; the contract checks that gate; Caught, the liar’s bond is split.',
    vo: 'But what if the operator lies? This one gets one cell wrong. My browser re-runs the job, sees the red cell, and challenges. Each round, the liar shows sixteen checkpoints and I pick the wrong one. Fifty-four thousand steps, then four thousand, two hundred fifty-six, sixteen, one gate. The contract checks that one gate. The liar loses its bond, and half of it is mine.',
    captions: ['A lying operator: **one cell** is wrong', 'Challenge: each round, 16 checkpoints, pick the wrong one', '**54,552** steps → 4,096 → 256 → 16 → **1 gate**', 'One gate checked on-chain. **Liar’s bond slashed**: half to me'],
  },
  {
    id: 's07', start: 90, end: 100, layout: 'desktop', label: 'Read from X Layer testnet RPC', labelKind: 'card',
    what: 'Chain card, read live from X Layer testnet: the resolveLeaf transaction that proved step 777,777 of 1,644,000 wrong (tx 0xf6ae…df14c), its gas and block.',
    vo: 'And it scales. On testnet, a liar hid one wrong step among 1.6 million. It was caught at step 777,777, and slashed.',
    captions: ['One wrong step in **1,644,000**: caught at step **777,777**'],
  },
  {
    id: 's08', start: 100, end: 116, layout: 'desktop', label: 'Read from X Layer mainnet RPC', labelKind: 'card',
    what: 'Chain card, read live from X Layer mainnet: Overclock v2 0xDC23…22b5 (deploy block, code), Certificates 0x4286…e276, and v1 0xe29F…E710 jobCount 3. OKLink links on the card.',
    vo: 'It’s live on X Layer mainnet: Overclock version two, and a public registry of verdicts, with the source in the repo. Version one already ran three mainnet jobs, and caught a cheat in every one.',
    captions: ['Overclock v2 on **X Layer mainnet**', 'v1 on mainnet: **3 jobs, 3 cheats caught**'],
  },
  {
    id: 's09', nav: true, start: 116, end: 134, layout: 'desktop', label: 'Live site · X Layer mainnet record', labelKind: '',
    what: 'Live site: Certificates (/#certs), then miner #4890’s page: GC-013, verdict failed, input 0x00 expects 1, got 0, and its on-chain record.',
    vo: 'So, back to that miner. We checked all seven thousand and twenty-seven FabX miners against FabX’s own reference. Every verdict, all thirteen hundred and seventeen, is filed on X Layer mainnet, and anyone can read it in one call.',
    captions: ['Miner #4890: input 0x00 expects **1**, got !!0!!', '**1,317** verdicts filed on X Layer mainnet'],
  },
  {
    id: 's10', nav: true, start: 134, end: 142, layout: 'desktop', label: 'Live site · owner lookup', labelKind: '',
    what: 'Owner lookup (/#owner): paste a holder’s wallet; their miners list with verdicts.',
    vo: 'If you own a miner, paste your wallet and see your verdict.',
    captions: ['Own a FabX miner? Paste your wallet.'],
  },
  {
    id: 's11', start: 142, end: 150, layout: 'desktop', label: '', labelKind: '',
    what: 'End card: Overclock wordmark, “Don’t trust a big result. Check one gate.”, live site, repo, mainnet address, X Layer · TapeOut · FabX.',
    vo: 'Overclock. Don’t trust a big result. Check one gate.',
    captions: [],
  },
];

export const LENGTH = SHOTS.at(-1).end;

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}` && process.argv.includes('--tsv')) {
  for (const s of SHOTS) console.log([s.id, s.start, s.end].join('\t'));
}
