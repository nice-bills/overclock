// The one table the film is built from: the recorder (record.mjs) takes each shot's slot length, layout, corner label,
// caption times and captions from here, assemble.sh takes the start times (via `node scripts/film/shots.mjs --tsv`), and
// docs/demo-script.md's timed script is generated from it (`node scripts/film/script-md.mjs`). Change a line here, never in
// three places. A shot's length is baked into its recorded mp4: change a length, re-record that shot.
// Shots play in table order. Ids are names, not positions: s12 and s13 (the front page, the agent payoff) come near the end, and the live
// testnet takes s05 and s06 keep their ids and their lengths (22 s and 33 s) so they never need re-shooting for a re-cut.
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
//   s14 different / next .......................... README (ZK: setup per circuit, no stateful machines), docs/submission.md adoption path (16 processors, MCP directories, overclock-js)
//   s12/s13 front page ............................ web/overclock.html as built from this branch (FILM_FRONT, default a local
//                                                    server): the MCP hero is not on the live site until it is deployed

export const TITLE = 'Overclock';

// The five steps of the film; each shot carries its step.
// Tuan Le's five steps of a video people can't stop watching (x.com/tuanle/status/2127094045239566601):
// Stop (familiar shape, broken prediction), Stay (open a question, don't lead with the product), Feel (about the viewer,
// words you can picture), Finish (pay off everything set up, every beat joined by "but" or "therefore"), Send (easy to retell).
export const STEPS = { 1: 'Stop', 2: 'Stay', 3: 'Feel', 4: 'Finish', 5: 'Send' };

export const SHOTS = [
  {
    id: 's01', step: 1, start: 0, end: 6, layout: 'desktop', label: 'FabX miner #4890 · X Layer mainnet', labelKind: '',
    what: 'Hook card: a miner card stamped VERIFIED ✓. Input 0x00 goes in; it should answer 1; it answers 0 in red and the stamp is struck out by 2.3 s.',
    vo: 'Stamped verified. Feed it a zero: it should say one. It says zero.',
    at: [0, 1000, 2000],
    captions: ['Marked **VERIFIED** on X Layer', 'Input 0x00 → should answer **1**', 'It answers !!0!!. Always.'],
  },
  {
    id: 's02', step: 2, start: 6, end: 11, layout: 'desktop', label: 'Checked against FabX’s own reference', labelKind: '',
    what: 'Counter card: 7,027 miner tiles fill the screen; 80 of them turn red.',
    vo: 'And it’s not alone. Eighty “verified” chips on X Layer are wrong.',
    at: [0, 1500],
    captions: ['**7,027** FabX miners checked', '!!80!! marked verified don’t match FabX’s own reference'],
  },
  {
    id: 's03', step: 2, nav: true, start: 11, end: 16, layout: 'desktop', label: 'Live site · overclock-board.onrender.com', labelKind: '',
    what: 'The Floor (/#floor) on the live site: every machine on X Layer, one cell each. Slow scroll.',
    vo: 'But nobody caught them. The chain can’t run machines this big.',
    at: [0, 2600],
    captions: ['**1,071** of 1,864 machines on X Layer can’t run 1,000 beats in one block', 'So you just !!trust!! whoever posts the answer'],
  },
  {
    id: 's04', step: 3, start: 16, end: 25, layout: 'desktop', label: 'X Layer mainnet · Overclock v1 job 0', labelKind: '',
    what: 'Gas card: a bar for "run it directly" (441M) bursting past the block line (210M); a sliver for Overclock (182K).',
    vo: 'So you trust whoever posts the answer. Therefore, Overclock: anyone runs it off-chain, and posts the answer with a bond.',
    at: [0, 4200],
    captions: ['Run it on-chain: **441,000,000** gas. One block holds 210,000,000.', 'Overclock: **182,000** gas. Two transactions.'],
  },
  {
    id: 's05', step: 3, start: 25, end: 47, layout: 'phone', label: 'X Layer testnet · live', labelKind: 'testnet',
    what: 'Phone, live on X Layer testnet: Run a job (/#run), Game of Life, Post (fee 0.0001 test OKB). Tracker: claimed with a bond → 2-minute challenge window (fast-forwarded, real-time clock on screen) → final → the phone re-runs the board: matches.',
    vo: 'Picture it on your phone, on X Layer testnet. You post a Game of Life board, for a ten-thousandth of an OKB. Someone claims the answer and locks a bond. Anyone has two minutes to object. Nobody does, so it’s final, and your phone re-checked it.',
    captions: ['Post a job: fee **0.0001** test OKB', 'An operator claims the answer, with a bond', '2-minute window: anyone can object', 'Final. The phone re-ran it: **matches bit for bit**'],
  },
  {
    id: 's06', step: 4, nav: true, start: 47, end: 80, layout: 'desktop', label: 'X Layer testnet · live', labelKind: 'testnet',
    what: 'Desktop, live on X Layer testnet: Catch a cheat. A lying operator claims a board with one wrong cell (red). Click Challenge. The dispute narrows 54,552 steps → 4,096 → 256 → 16 → 1 gate; the contract checks that gate; Caught, the liar’s bond is split.',
    vo: 'But what if the operator lies? Still on testnet, this one gets one cell wrong. My browser re-runs the job, sees the red cell, and challenges. Each round, the liar shows sixteen checkpoints and I pick the wrong one. Fifty-four thousand steps, then four thousand, two hundred fifty-six, sixteen, one gate. The contract checks that one gate. The liar loses its bond, and half of it is mine.',
    captions: ['A lying operator: **one cell** is wrong', 'Challenge: each round, 16 checkpoints, pick the wrong one', '**54,552** steps → 4,096 → 256 → 16 → **1 gate**', 'One gate checked on-chain. **Liar’s bond slashed**: half to me'],
  },
  {
    id: 's07', step: 4, start: 80, end: 90, layout: 'desktop', label: 'Read from X Layer testnet RPC', labelKind: 'card',
    what: 'Chain card, read live from X Layer testnet: the resolveLeaf transaction that proved step 777,777 of 1,644,000 wrong (tx 0xf6ae…df14c), its gas and block.',
    vo: 'Therefore it scales. On testnet, a liar hid one wrong step in one point six million. Caught, and slashed.',
    at: [1800],
    captions: ['One wrong step in **1,644,000**: caught at step **777,777**'],
  },
  {
    id: 's08', step: 4, start: 90, end: 103, layout: 'desktop', label: 'Read from X Layer mainnet RPC', labelKind: 'card',
    what: 'Chain card, read live from X Layer mainnet: Overclock v2 0xDC23…22b5 (deploy block, code), the Certificates registry 0x4286…e276 with its verdict count read from its Attested events, miner #4890’s record, and v1 0xe29F…E710 jobCount 3.',
    vo: 'It’s live on X Layer mainnet: Overclock version two, and a public registry of verdicts. Version one already ran three mainnet jobs, and caught a cheat in every one.',
    at: [0, 8400],
    captions: ['Overclock v2 on **X Layer mainnet**', 'v1 on mainnet: **3 jobs, 3 cheats caught**'],
  },
  {
    id: 's09', step: 4, nav: true, start: 103, end: 118, layout: 'desktop', label: 'Live site · X Layer mainnet record', labelKind: '',
    what: 'Live site: Certificates (/#certs), then miner #4890’s page: GC-013, verdict failed, input 0x00 expects 1, got 0, and its on-chain record.',
    vo: 'Remember the chip from the start? There’s its verdict. We checked all seven thousand and twenty-seven FabX miners, and filed every verdict on X Layer mainnet.',
    captions: ['Miner #4890: input 0x00 expects **1**, got !!0!!', '**1,317** verdicts filed on X Layer mainnet'],
  },
  {
    id: 's14', step: 4, start: 118, end: 138, layout: 'desktop', label: '', labelKind: '',
    what: 'Card, two pages. “How it’s different”: trust whoever posts it (80 wrong chips stayed verified), a few test vectors (misses the rest), zero-knowledge proofs (a setup per circuit, no machines with memory today), Overclock (any circuit the day it’s taped out, stateful too; the chain checks one gate). Then “What’s next”: AI agents (MCP directories, Claude Code plugin marketplace), TapeOut machines that outgrew a block (AlephTape, LoteGate, Covenant and 13 more), apps on X Layer (overclock-js on npm).',
    vo: 'But how is this different? Trusting the poster let eighty slip. Test vectors check only some inputs. Zero-knowledge needs a setup per circuit. Overclock checks any circuit, from day one. Next: agent directories, TapeOut machines too big for a block, and our library on npm.',
    captions: [],
  },
  {
    id: 's10', step: 5, nav: true, start: 138, end: 146, layout: 'desktop', label: 'Live site · owner lookup', labelKind: '',
    what: 'Owner lookup (/#owner): paste a holder’s wallet; their miners list with verdicts.',
    vo: 'Own a miner? Paste your wallet. Know someone who does? Send them this.',
    captions: ['Own a FabX miner? Paste your wallet.'],
  },
  {
    id: 's12', step: 5, nav: true, start: 146, end: 152, layout: 'desktop', label: 'Overclock front page', labelKind: '',
    what: 'The front page hero, readable from the first frame: “Your AI agent can now run any circuit on X Layer.”, the Works with row (Claude, Claude Code, Cursor, ChatGPT · Codex) and the Connect your agent card. The cursor glides along the agent logos.',
    vo: 'And now your AI agent can do all of this for you.',
    at: [0, 3000],
    captions: ['Works with **Claude**, **Claude Code**, **Cursor**, **ChatGPT · Codex**', 'Even circuits **too big for one block**'],
  },
  {
    id: 's13', step: 5, nav: true, start: 152, end: 159, layout: 'desktop', label: 'Overclock front page', labelKind: '',
    what: 'The Connect your agent card: click the Claude Code tab (the line to paste becomes `claude mcp add … /mcp`), then Copy: the button flashes Copied.',
    vo: 'Claude, Cursor, Codex: pick yours, copy one link, done.',
    at: [0, 3600],
    captions: ['Pick your agent. **Copy one URL.**', 'Now it posts jobs, catches cheats and **checks chips**'],
  },
  {
    id: 's11', step: 5, start: 159, end: 170, layout: 'desktop', label: '', labelKind: '',
    what: 'End card: Overclock wordmark, “Don’t trust a big result. Check one gate.”, then “Connect your agent”: the MCP URL (and the free testnet one), with overclock-board.onrender.com for what to paste in each agent; repo and mainnet address underneath.',
    vo: 'Overclock. Don’t trust a big result. Check one gate. Connect your agent at overclock-board dot onrender dot com.',
    captions: [],
  },
];

export const LENGTH = SHOTS.at(-1).end;

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}` && process.argv.includes('--tsv')) {
  for (const s of SHOTS) console.log([s.id, s.start, s.end].join('\t'));
}
