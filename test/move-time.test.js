// `window` and `moveTime` are separate: the challenge window (how long after a claim anyone may challenge,
// and when it may finalize) and the per-move deadline inside a dispute game. Run against both orders
// (a short move inside a long window, the mainnet plan, and a move longer than the window) on a local EVM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ganache from 'ganache';
import solc from 'solc';
import { BrowserProvider, ContractFactory, Contract, parseEther, keccak256, AbiCoder } from 'ethers';
import { load, pack, hexToBytes, bytesToHex } from '../src/tap02.js';
import { traceBeat, buildTree } from '../src/trace.js';
import { revealNodes, span, Bisector, depsOf } from '../src/game.js';
import { Operator, Challenger } from '../src/agents.js';
import { moveTimeOf } from '../src/chain.js';

const vectors = JSON.parse(readFileSync(new URL('../vendor-tap02/vectors.json', import.meta.url)));
const art = (n) => JSON.parse(readFileSync(new URL(`../build/${n}.json`, import.meta.url)));
const ZERO = '0x0000000000000000000000000000000000000000';
const BOND = parseEther('1');
const INPUTS = [1, 1, 1, 1, 0, 0, 0, 1];
const LIE_AT = 2 + 8 + 20; // a NAND deep in the popcount circuit

const provider = new BrowserProvider(ganache.provider({ logging: { quiet: true }, chain: { hardfork: 'shanghai' }, wallet: { totalAccounts: 8, defaultBalance: 100000 } }), undefined, { cacheTimeout: -1 });
const [poster, claimant, challenger, challenger2, runner, treasury, honest] = await Promise.all([0, 1, 2, 3, 4, 5, 6].map((i) => provider.getSigner(i)));
const warp = async (s) => { await provider.send('evm_increaseTime', [s]); await provider.send('evm_mine', []); };
const send = async (p) => (await p).wait();
const events = (oc, rc, name) => rc.logs.map((l) => { try { return oc.interface.parseLog(l); } catch { return null; } }).filter((e) => e?.name === name).map((e) => e.args);
const tsOf = async (rc) => (await provider.getBlock(rc.blockNumber)).timestamp;
const now = async () => (await provider.getBlock('latest')).timestamp;
const reverts = async (p, re) => assert.rejects(send(p), (e) => re.test(`${e?.shortMessage ?? ''} ${e?.message ?? ''} ${e?.reason ?? ''} ${e?.revert?.args ?? ''} ${e?.info?.error?.message ?? ''}`), `expected a revert matching ${re}`);

async function deploy(a, ...args) {
  const ct = await new ContractFactory(a.abi, a.bytecode, poster).deploy(...args);
  await ct.waitForDeployment();
  return ct;
}

const cpu = await deploy(art('MockProcessor'));
const v = vectors.valid.find((x) => x.name === 'popcount8_3151');
const pop = load(hexToBytes(v.netlist), v.nIn, v.nOut);
const popId = Number(await cpu.nextId());
await send(cpu.store(v.netlist, v.nIn, v.nOut, pop.nState, pop.nGates));
const honestTrace = traceBeat(pop, [], INPUTS);
const H = buildTree(honestTrace.leaves);
const lied = honestTrace.leaves.slice();
lied[LIE_AT] ^= 1;
const C = buildTree(lied); // the liar's tree: it differs from the honest one at LIE_AT

// an operator's `lie`: corrupt LIE_AT on its first claim, then pass on the job
const lieOnce = () => { let lied = false; return () => (lied ? null : ((lied = true), LIE_AT)); };

const stack = async (win, move, withRunner = false) => {
  const oc = await deploy(art('Overclock'), BOND, win, move, ZERO, treasury.address, 0, 0, 0, withRunner ? runner.address : ZERO);
  const post = async () => {
    const rc = await send(oc.connect(poster).postJob(await cpu.getAddress(), popId, bytesToHex(pack(INPUTS)), '0x', 1, false, { value: parseEther('0.1') }));
    return events(oc, rc, 'JobPosted')[0].jobId;
  };
  const claim = (jobId, root = C.root, who = claimant) => send(oc.connect(who).claim(jobId, root, bytesToHex(pack(honestTrace.outputs)), '0x', { value: BOND }));
  const challenge = async (jobId, who = challenger) => {
    const rc = await send(oc.connect(who).challenge(jobId, { value: BOND }));
    return { gameId: events(oc, rc, 'Challenged')[0].gameId, rc };
  };
  const deadline = async (gameId) => Number((await oc.games(gameId)).deadline);
  return { oc, post, claim, challenge, deadline, win, move };
};

for (const [label, win, move] of [['moveTime shorter than the window', 1800, 300], ['moveTime longer than the window', 600, 1800]]) {
  test(`${label}: both are readable and the constructor checks moveTime`, async () => {
    const s = await stack(win, move);
    assert.equal(await s.oc.window(), BigInt(win));
    assert.equal(await s.oc.moveTime(), BigInt(move));
    const a = art('Overclock');
    const make = (m) => new ContractFactory(a.abi, a.bytecode, poster).deploy(BOND, win, m, ZERO, treasury.address, 0, 0, 0, ZERO);
    await assert.rejects(make(0), 'a zero move time would leave no time to move');
    await assert.rejects(make(30 * 86400 + 1), 'a move time that could wrap the uint64 deadline');
    const edge = await make(30 * 86400);
    await edge.waitForDeployment();
    assert.equal(await edge.moveTime(), BigInt(30 * 86400));
  });

  test(`${label}: every deadline inside a game is moveTime after the move that set it`, async () => {
    const s = await stack(win, move);
    const jobId = await s.post();
    await s.claim(jobId);
    const { gameId, rc } = await s.challenge(jobId);
    assert.equal(await s.deadline(gameId), (await tsOf(rc)) + move, 'the first move is due moveTime after the challenge, not a window');
    const b = new Bisector(H);
    let level = C.depth, index = 0;
    while (level > 0) {
      const nodes = revealNodes(C, level, index);
      const r1 = await send(s.oc.connect(claimant).reveal16(gameId, nodes));
      assert.equal(await s.deadline(gameId), (await tsOf(r1)) + move, 'reveal16 sets the challenger\'s deadline');
      const which = b.choose(level, index, nodes);
      const r2 = await send(s.oc.connect(challenger).pick16(gameId, which));
      assert.equal(await s.deadline(gameId), (await tsOf(r2)) + move, 'pick16 sets the next deadline (the leaf check\'s too)');
      index = index * 2 ** span(level) + which;
      level -= span(level);
    }
    assert.equal(index, LIE_AT);
    assert.equal((await s.oc.games(gameId)).turn, 2n, 'at the leaf');
    const deps = depsOf(pop, index, 1).map((pos) => ({ pos, bit: honestTrace.leaves[pos], siblings: b.siblings(pos, index) }));
    await send(s.oc.connect(challenger).resolveLeaf(gameId, deps));
    assert.equal((await s.oc.jobs(jobId)).claimant, ZERO, 'the lie was proven');
  });

  test(`${label}: the challenge window and finalize use window, whatever moveTime is`, async () => {
    const s = await stack(win, move);
    const early = await s.post();
    await s.claim(early, H.root);
    await warp(Math.min(win, move) - 30);
    await reverts(s.oc.finalize(early), /window/); // a move's time passing does not open the claim
    await warp(win - Math.min(win, move) + 60); // now past the window
    await send(s.oc.finalize(early));
    assert.equal((await s.oc.jobs(early)).finalized, true);

    const late = await s.post();
    await s.claim(late, H.root);
    await warp(win - 30);
    const { gameId } = await s.challenge(late); // still inside the window: the challenge lands
    assert.ok(gameId >= 0n);
    const closed = await s.post();
    await s.claim(closed, H.root);
    await warp(win + 1);
    await reverts(s.oc.connect(challenger).challenge(closed, { value: BOND }), /window/);
  });

  test(`${label}: a stalling claimant loses after moveTime, not before, and a late move is refused`, async () => {
    const s = await stack(win, move);
    const jobId = await s.post();
    await s.claim(jobId);
    const { gameId } = await s.challenge(jobId);
    await warp(move - 30);
    await reverts(s.oc.timeout(gameId), /not yet/);
    await send(s.oc.connect(claimant).reveal16(gameId, revealNodes(C, C.depth, 0))); // on time: allowed
    const g2 = await (async () => { // a second game, whose claimant never answers
      const j2 = await s.post();
      await s.claim(j2);
      return (await s.challenge(j2, challenger2)).gameId;
    })();
    await warp(move + 30);
    await reverts(s.oc.connect(claimant).reveal16(g2, revealNodes(C, C.depth, 0)), /late/);
    const rc = await send(s.oc.connect(challenger2).timeout(g2));
    const res = events(s.oc, rc, 'Resolved')[0];
    assert.equal(res.winner, challenger2.address);
    assert.equal(res.reason, 'claimant timed out');
  });

  test(`${label}: a stalling challenger (mid-game and at the leaf) loses after moveTime`, async () => {
    const s = await stack(win, move);
    // mid-game: it never picks
    const j1 = await s.post();
    await s.claim(j1);
    const g1 = (await s.challenge(j1)).gameId;
    await send(s.oc.connect(claimant).reveal16(g1, revealNodes(C, C.depth, 0)));
    await warp(move - 30);
    await reverts(s.oc.timeout(g1), /not yet/);
    await warp(60);
    await reverts(s.oc.connect(challenger).pick16(g1, 0), /late/);
    const claimedBefore = (await s.oc.jobs(j1)).claimedAt;
    const rc = await send(s.oc.timeout(g1));
    const res = events(s.oc, rc, 'Resolved')[0];
    assert.equal(res.reason, 'challenger timed out');
    assert.equal(res.winner, claimant.address);
    assert.ok((await s.oc.jobs(j1)).claimedAt > claimedBefore, 'a fresh window for the other watchers');
    assert.equal((await s.oc.jobs(j1)).openGames, 0n);

    // at the leaf: it never sends the proof
    const j2 = await s.post();
    await s.claim(j2);
    const g2 = (await s.challenge(j2)).gameId;
    const b = new Bisector(H);
    let level = C.depth, index = 0;
    while (level > 0) {
      const nodes = revealNodes(C, level, index);
      await send(s.oc.connect(claimant).reveal16(g2, nodes));
      const which = b.choose(level, index, nodes);
      await send(s.oc.connect(challenger).pick16(g2, which));
      index = index * 2 ** span(level) + which;
      level -= span(level);
    }
    await warp(move + 30);
    await reverts(s.oc.connect(challenger).resolveLeaf(g2, []), /late/);
    const rc2 = await send(s.oc.timeout(g2));
    assert.equal(events(s.oc, rc2, 'Resolved')[0].reason, 'challenger timed out');
  });

  test(`${label}: finalize stays blocked while any game is open, past the window and past a move`, async () => {
    const s = await stack(win, move);
    const jobId = await s.post();
    await s.claim(jobId, H.root); // an honest claim, challenged right at the end of its window
    await warp(win - 30);
    const { gameId } = await s.challenge(jobId);
    await send(s.oc.connect(claimant).reveal16(gameId, revealNodes(H, H.depth, 0))); // the honest claimant answers; the challenger then stalls
    await warp(40); // the window is over
    await reverts(s.oc.finalize(jobId), /state/);
    await warp(Math.max(win, move) + 60); // far past every deadline, but nobody has closed the game
    await reverts(s.oc.finalize(jobId), /state/);
    // the challenger (due to move) stalled: closing the game settles for the claimant and opens a fresh window
    const rc = await send(s.oc.timeout(gameId));
    assert.equal(events(s.oc, rc, 'Resolved')[0].reason, 'challenger timed out');
    await reverts(s.oc.finalize(jobId), /window/);
    await warp(win + 1);
    await send(s.oc.finalize(jobId));
    assert.equal((await s.oc.jobs(jobId)).finalized, true);
  });

  test(`${label}: a game's deadline never moves the claim's window, and a late game cannot be finalized around`, async () => {
    const s = await stack(win, move);
    const jobId = await s.post();
    await s.claim(jobId);
    const { gameId } = await s.challenge(jobId);
    const claimedAt = (await s.oc.jobs(jobId)).claimedAt;
    await send(s.oc.connect(claimant).reveal16(gameId, revealNodes(C, C.depth, 0)));
    assert.equal((await s.oc.jobs(jobId)).claimedAt, claimedAt, 'a move does not touch the window');
    // another challenger opens a second game on the same claim; settle the first, the second turns stale
    const g2 = (await s.challenge(jobId, challenger2)).gameId;
    await warp(move + 30);
    await send(s.oc.timeout(gameId)); // the challenger stalled: the claimant wins this game, and the window restarts
    assert.equal((await s.oc.jobs(jobId)).openGames, 1n, 'the second game still holds the claim open');
    await reverts(s.oc.finalize(jobId), /state/);
    await send(s.oc.connect(challenger2).timeout(g2)); // the claimant (due) stalled in g2 too
    assert.equal((await s.oc.jobs(jobId)).claimant, ZERO, 'the claim lost game 2 on timeout');
  });

  test(`${label}: a forced-error claim still waits windows (not moves) to be revealed or finalized`, async () => {
    const s = await stack(win, move, true);
    const jobId = await s.post();
    const salt = keccak256('0x1234');
    const commit = keccak256(AbiCoder.defaultAbiCoder().encode(['uint256', 'bytes32'], [jobId, salt]));
    await send(s.oc.connect(runner).commitForced(jobId, commit));
    await s.claim(jobId, C.root, runner);
    await warp(Math.min(win, move) - 30);
    await reverts(s.oc.connect(runner).revealForced(jobId, salt), /window/);
    await reverts(s.oc.connect(runner).finalize(jobId), /window/);
    await warp(win - Math.min(win, move) + 60);
    await reverts(s.oc.connect(honest).finalize(jobId), /forced/); // anyone else waits a second window
    await send(s.oc.connect(runner).revealForced(jobId, salt));
    assert.equal((await s.oc.jobs(jobId)).claimant, ZERO);
  });
}

// ------------------------------------------------------------------ the agents, with a move shorter and longer than the window

for (const [label, win, move] of [['moveTime shorter than the window', 1800, 300], ['moveTime longer than the window', 600, 1800]]) {
  test(`agents: the watcher beats a lying operator and the honest result finalizes (${label})`, async () => {
    const s = await stack(win, move);
    const jobId = await s.post();
    const log = [];
    const cheat = new Operator({ oc: s.oc, signer: claimant, name: 'cheat', lie: lieOnce() });
    const watch = new Challenger({ oc: s.oc, signer: challenger, name: 'watcher', log: (e) => log.push(e) });
    const op = new Operator({ oc: s.oc, signer: honest, name: 'operator' });
    await cheat.tick();
    for (let i = 0; i < 80 && !log.some((e) => e.fn === 'resolveLeaf'); i++) { await watch.tick(); await cheat.tick(); }
    assert.equal(log.find((e) => e.leaf !== undefined).leaf, LIE_AT);
    assert.equal((await s.oc.games(0)).level, 255n);
    await op.tick();
    await warp(win + 1);
    await op.tick();
    const [outs] = await s.oc.result(jobId);
    assert.equal(outs, bytesToHex(pack(honestTrace.outputs)));
  });

  test(`agents: a liar that stops answering loses to the watcher after moveTime (${label})`, async () => {
    const s = await stack(win, move);
    const jobId = await s.post();
    const log = [];
    const cheat = new Operator({ oc: s.oc, signer: claimant, name: 'cheat', lie: lieOnce() });
    const watch = new Challenger({ oc: s.oc, signer: challenger, name: 'watcher', log: (e) => log.push(e) });
    await cheat.tick();
    await watch.tick(); // challenges
    assert.equal((await s.oc.jobs(jobId)).openGames, 1n);
    await warp(move - 30);
    await watch.tick(); // too early to claim a timeout
    assert.equal((await s.oc.jobs(jobId)).openGames, 1n);
    await warp(60);
    await watch.tick(); // the liar's move is overdue: the watcher closes the game and wins the bond
    assert.equal((await s.oc.jobs(jobId)).claimant, ZERO);
    assert.ok(log.some((e) => e.fn === 'timeout'), 'the watcher claimed the timeout');
  });

  test(`agents: a watcher restarted mid-game takes it over and wins (${label})`, async () => {
    const s = await stack(win, move);
    await s.post();
    const log = [];
    const cheat = new Operator({ oc: s.oc, signer: claimant, name: 'cheat', lie: lieOnce() });
    const first = new Challenger({ oc: s.oc, signer: challenger, name: 'w1', log: (e) => log.push(e) });
    await cheat.tick();
    await first.tick(); // challenge
    await cheat.tick(); // reveal
    await first.tick(); // pick
    await warp(20);
    const second = new Challenger({ oc: s.oc, signer: challenger, name: 'w2', log: (e) => log.push(e) }); // no memory of the game
    for (let i = 0; i < 80 && !log.some((e) => e.fn === 'resolveLeaf'); i++) { await second.tick(); await cheat.tick(); }
    assert.ok(log.some((e) => e.fn === 'resolveLeaf'), 'the restarted watcher finished the dispute');
    assert.equal((await s.oc.games(0)).level, 255n);
  });
}

// ------------------------------------------------------------------ readers of an older contract

test('moveTimeOf reads moveTime(), and falls back to window() on a contract that has none', async () => {
  const s = await stack(1800, 300);
  assert.equal(await moveTimeOf(s.oc), 300);
  // the ABI of a library built before the split: no moveTime() at all
  const oldAbi = art('Overclock').abi.filter((f) => f.name !== 'moveTime');
  assert.equal(await moveTimeOf(new Contract(await s.oc.getAddress(), oldAbi, provider)), 1800);
  // a deployed contract that has window() but whose code has no moveTime(): the call reverts, and a move had a whole window
  const src = { language: 'Solidity', sources: { 'Old.sol': { content: 'pragma solidity ^0.8.28; contract OldOverclock { uint256 public window = 777; }' } }, settings: { outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } };
  const out = JSON.parse(solc.compile(JSON.stringify(src))).contracts['Old.sol'].OldOverclock;
  const old = await deploy({ abi: out.abi, bytecode: '0x' + out.evm.bytecode.object });
  const asNew = new Contract(await old.getAddress(), art('Overclock').abi, provider);
  assert.equal(await moveTimeOf(asNew), 777);
});
