// The one table the film is built from: the recorder (record.mjs) takes each shot's slot length, layout, corner label,
// caption times and captions from here, assemble.sh takes the start times (via `node scripts/film/shots.mjs --tsv`), and
// docs/demo-script.md's timed script is generated from it (`node scripts/film/script-md.mjs`). Change a line here, never in
// three places. A shot's length is baked into its recorded mp4: change a length, re-record that shot.
//
// Every number on screen has a source:
//   #4890 verdict, 80 / 10 / 70, 7,027 ............ docs/fabx-findings.md
//   #4890 always answers 0 ........................ its netlist on mainnet is 0x00000001000001: one NAND of the constant-1 wire with itself; run on all 256 inputs, the output is 0
//   1,317 verdicts on mainnet ..................... docs/certificates-on-chain.196.json, and counted live from the registry's Attested events (chain-data.mjs)
//   1,071 of 1,864 (1,000 beats) .................. docs/census.md
//   441M gas, 182K gas, 210M block ................ docs/mainnet-run.md, README
//   testnet: step 777,777 of 1,644,000 ............ docs/testnet-run.md, proof tx 0xf6ae8766…df14c
//   testnet: 54,552 steps → 1 gate ................ the live s06 take (12 generations of the 8×8 board)
//   v1 mainnet: 3 jobs, 3 cheats caught ........... docs/mainnet-run.md, and jobCount() read live
//   v2 0xDC23…22b5, block 77,725,119 .............. deployments/196.json (and read live)

export const TITLE = 'Overclock';

// The five steps of the film; each shot carries its step.
export const STEPS = { 1: 'Hook', 2: 'Problem', 3: 'Payoff', 4: 'Proof', 5: 'Call to action' };

export const SHOTS = [
  {
    id: 's01', step: 1, start: 0, end: 7, layout: 'desktop', label: 'FabX miner #4890 · X Layer mainnet', labelKind: '',
    what: 'Hook card, read in 2 seconds: a miner card stamped VERIFIED ✓. Input 0x00 goes in; it should answer 1; it answers 0 in red and the stamp is struck out by 2.3 s.',
    vo: 'This chip is marked verified. It’s broken. Give it a zero: it should say one. It always says zero.',
    at: [0, 1000, 2000],
    captions: ['Marked **VERIFIED** on X Layer', 'Input 0x00 → should answer **1**', 'It answers !!0!!. Always.'],
  },
  {
    id: 's02', step: 2, start: 7, end: 12, layout: 'desktop', label: 'Checked against FabX’s own reference', labelKind: '',
    what: 'Counter card: 7,027 miner tiles fill the screen; 80 of them turn red.',
    vo: 'And there are eighty “verified” miners like it on X Layer.',
    at: [0, 1500],
    captions: ['**7,027** FabX miners checked', '!!80!! marked verified don’t match FabX’s own reference'],
  },
  {
    id: 's03', step: 2, nav: true, start: 12, end: 19, layout: 'desktop', label: 'Live site · overclock-board.onrender.com', labelKind: '',
    what: 'The Floor (/#floor) on the live site: every machine on X Layer, one cell each. Slow scroll.',
    vo: 'Nobody caught them: the chain can’t run big machines, so you just trust the answer.',
    at: [0, 3800],
    captions: ['**1,071** of 1,864 machines on X Layer can’t run 1,000 beats in one block', 'So you just !!trust!! whoever posts the answer'],
  },
  {
    id: 's04', step: 3, start: 19, end: 28, layout: 'desktop', label: 'X Layer mainnet · Overclock v1 job 0', labelKind: '',
    what: 'Gas card: a bar for "run it directly" (441M) bursting past the block line (210M); a sliver for Overclock (182K).',
    vo: 'Overclock fixes that. Anyone runs the machine off-chain and posts the answer with a bond. An honest answer costs two transactions.',
    at: [0, 4200],
    captions: ['Run it on-chain: **441,000,000** gas. One block holds 210,000,000.', 'Overclock: **182,000** gas. Two transactions.'],
  },
  {
    id: 's05', step: 3, start: 28, end: 50, layout: 'phone', label: 'X Layer testnet · live', labelKind: 'testnet',
    what: 'Phone, live on X Layer testnet: Run a job (/#run), Game of Life, Post (fee 0.0001 test OKB). Tracker: claimed with a bond → 2-minute challenge window (fast-forwarded, real-time clock on screen) → final → the phone re-runs the board: matches.',
    vo: 'Here it is on a phone, on X Layer testnet. I post a Game of Life board, for a ten-thousandth of an OKB. An operator claims the answer and locks a bond. Anyone has two minutes to object. Nobody does. It’s final, and my phone re-checked it.',
    captions: ['Post a job: fee **0.0001** test OKB', 'An operator claims the answer, with a bond', '2-minute window: anyone can object', 'Final. The phone re-ran it: **matches bit for bit**'],
  },
  {
    id: 's06', step: 4, nav: true, start: 50, end: 83, layout: 'desktop', label: 'X Layer testnet · live', labelKind: 'testnet',
    what: 'Desktop, live on X Layer testnet: Catch a cheat. A lying operator claims a board with one wrong cell (red). Click Challenge. The dispute narrows 54,552 steps → 4,096 → 256 → 16 → 1 gate; the contract checks that gate; Caught, the liar’s bond is split.',
    vo: 'But what if the operator lies? Still on testnet, this one gets one cell wrong. My browser re-runs the job, sees the red cell, and challenges. Each round, the liar shows sixteen checkpoints and I pick the wrong one. Fifty-four thousand steps, then four thousand, two hundred fifty-six, sixteen, one gate. The contract checks that one gate. The liar loses its bond, and half of it is mine.',
    captions: ['A lying operator: **one cell** is wrong', 'Challenge: each round, 16 checkpoints, pick the wrong one', '**54,552** steps → 4,096 → 256 → 16 → **1 gate**', 'One gate checked on-chain. **Liar’s bond slashed**: half to me'],
  },
  {
    id: 's07', step: 4, start: 83, end: 93, layout: 'desktop', label: 'Read from X Layer testnet RPC', labelKind: 'card',
    what: 'Chain card, read live from X Layer testnet: the resolveLeaf transaction that proved step 777,777 of 1,644,000 wrong (tx 0xf6ae…df14c), its gas and block.',
    vo: 'And it scales. On testnet, a liar hid one wrong step among one point six million. It was found, and slashed.',
    at: [1800],
    captions: ['One wrong step in **1,644,000**: caught at step **777,777**'],
  },
  {
    id: 's08', step: 4, start: 93, end: 109, layout: 'desktop', label: 'Read from X Layer mainnet RPC', labelKind: 'card',
    what: 'Chain card, read live from X Layer mainnet: Overclock v2 0xDC23…22b5 (deploy block, code), the Certificates registry 0x4286…e276 with its verdict count read from its Attested events, miner #4890’s record, and v1 0xe29F…E710 jobCount 3.',
    vo: 'It’s live on X Layer mainnet: Overclock version two, and a public registry of verdicts, with the source in the repo. Version one already ran three mainnet jobs, and caught a cheat in every one.',
    at: [0, 9400],
    captions: ['Overclock v2 on **X Layer mainnet**', 'v1 on mainnet: **3 jobs, 3 cheats caught**'],
  },
  {
    id: 's09', step: 4, nav: true, start: 109, end: 127, layout: 'desktop', label: 'Live site · X Layer mainnet record', labelKind: '',
    what: 'Live site: Certificates (/#certs), then miner #4890’s page: GC-013, verdict failed, input 0x00 expects 1, got 0, and its on-chain record.',
    vo: 'So, back to that miner. We checked all seven thousand and twenty-seven FabX miners against FabX’s own reference. Every verdict, all thirteen hundred and seventeen, is filed on X Layer mainnet, and anyone can read it in one call.',
    captions: ['Miner #4890: input 0x00 expects **1**, got !!0!!', '**1,317** verdicts filed on X Layer mainnet'],
  },
  {
    id: 's10', step: 5, nav: true, start: 127, end: 135, layout: 'desktop', label: 'Live site · owner lookup', labelKind: '',
    what: 'Owner lookup (/#owner): paste a holder’s wallet; their miners list with verdicts.',
    vo: 'Own a miner? Paste your wallet and see your verdict.',
    captions: ['Own a FabX miner? Paste your wallet.'],
  },
  {
    id: 's11', step: 5, start: 135, end: 150, layout: 'desktop', label: '', labelKind: '',
    what: 'End card: Overclock wordmark, “Don’t trust a big result. Check one gate.”, then the two ways in: the live site, and the MCP server for AI agents; repo and mainnet address underneath.',
    vo: 'Try it at overclock-board dot onrender dot com, or add the Overclock MCP server to your AI and ask: is my miner correct? Overclock. Don’t trust a big result. Check one gate.',
    captions: [],
  },
];

export const LENGTH = SHOTS.at(-1).end;

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}` && process.argv.includes('--tsv')) {
  for (const s of SHOTS) console.log([s.id, s.start, s.end].join('\t'));
}
