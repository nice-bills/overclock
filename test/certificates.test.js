// contracts/Certificates.sol: the open registry of circuit verdicts, and src/certificates-onchain.js, which turns
// docs/certificates/*.json into records. Runs on a local ganache with the TapeOut stand-in (test/helpers/circuits-stack.js).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Contract, ContractFactory, Wallet, Interface, keccak256, parseEther } from 'ethers';
import { artifact } from '../src/chain.js';
import {
  CERTIFICATES_ABI, NONE, FLAG_EVERY_INPUT, FLAG_NETLIST_CHECKED, attestationOf, describeRecord, readRecord, certificatesInterface,
} from '../src/certificates-onchain.js';
import { startStack } from './helpers/circuits-stack.js';

const CERT = (id) => readFileSync(new URL(`../docs/certificates/0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6-${id}.json`, import.meta.url));
const ZERO = '0x0000000000000000000000000000000000000000';

describe('Certificates registry', () => {
  let s, guarded, open, alice, bob, ids;
  const deploy = async (check) => {
    const a = artifact('Certificates');
    const c = await new ContractFactory(a.abi, a.bytecode, s.owner).deploy(check);
    await c.waitForDeployment();
    return c;
  };
  // the real certificate of FabX miner #2346 (fails official vector 17 at cycle 4), pointed at the stand-in's copy of the same netlist
  const attestation = (id = 2346, over = {}) => {
    const a = attestationOf(CERT(id), { uri: `https://example.test/${id}.json` });
    return { ...a, processor: s.processor, circuitId: BigInt(s.ids.design), ...over };
  };

  before(async () => {
    s = await startStack();
    guarded = await deploy(true);
    open = await deploy(false);
    alice = guarded.connect(s.owner);
    bob = guarded.connect(new Wallet(s.keys[1], s.provider));
    ids = s.ids;
  });
  after(() => s.close());

  test('the compiled contract matches the ABI the library uses, and takes no money', () => {
    const compiled = new Interface(artifact('Certificates').abi);
    for (const f of certificatesInterface.fragments) {
      if (f.type === 'constructor') continue;
      const found = f.type === 'error' ? compiled.getError(f.name) : f.type === 'event' ? compiled.getEvent(f.name) : compiled.getFunction(f.name);
      assert.ok(found, `${f.name} is in the compiled ABI`);
      assert.equal(found.format(), f.format(), f.name);
    }
    assert.equal(compiled.getFunction('attest').format(), certificatesInterface.getFunction('attest').format());
    assert.equal(compiled.getFunction('latest').format(), certificatesInterface.getFunction('latest').format());
    assert.equal(compiled.getEvent('Attested').format(), certificatesInterface.getEvent('Attested').format());
    const abi = artifact('Certificates').abi;
    assert.ok(!abi.some((x) => x.stateMutability === 'payable' || x.type === 'receive' || x.type === 'fallback'), 'nothing payable, no receive, no fallback');
    assert.ok(!abi.some((x) => /owner|upgrade|admin|withdraw|set[A-Z]/.test(x.name ?? '')), 'no owner, no upgrade, no setters');
  });

  test('a record for the circuit TapeOut holds is stored, readable, and emitted with its uri and failing input', async () => {
    const a = attestation();
    assert.equal(a.failVector, 17);
    assert.equal(a.failCycle, 4);
    const tx = await alice.attest(a);
    const rc = await tx.wait();
    const rec = await alice.latest(s.owner.address, s.processor, ids.design);
    assert.equal(rec.netlistHash, a.netlistHash);
    assert.equal(rec.verdict, 2n);
    assert.equal(Number(rec.flags) & FLAG_NETLIST_CHECKED, FLAG_NETLIST_CHECKED);
    assert.equal(Number(rec.flags) & FLAG_EVERY_INPUT, 0);
    const d = describeRecord(s.owner.address, s.processor, ids.design, rec);
    assert.deepEqual({ v: d.verdict, c: d.challenge, f: d.firstFailure, o: d.official, n: d.netlistCheckedOnChain, k: d.checked },
      { v: 'failed', c: 94, f: { vector: 17, cycle: 4 }, o: { passed: 221, total: 256 }, n: true, k: 'sampled sequences' });
    assert.deepEqual(d.job, { overclock: a.overclock, chainId: 31337, jobId: 7 }, 'this certificate was settled as a job on a local chain');
    const log = rc.logs.map((l) => certificatesInterface.parseLog(l)).find((l) => l?.name === 'Attested');
    assert.equal(log.args.uri, a.uri);
    assert.equal(log.args.failInput, '0x0302000200');
    assert.equal(log.args.attester, s.owner.address);
    assert.deepEqual(await readRecord(s.provider, await guarded.getAddress(), s.owner.address, s.processor, ids.design), d);
    console.log(`  gas for one guarded record: ${rc.gasUsed}`);
  });

  test('records are keyed by attester: another attester sees nothing, then files their own', async () => {
    assert.equal((await bob.latest(bob.runner.address, s.processor, ids.design)).verdict, 0n);
    assert.equal(await readRecord(s.provider, await guarded.getAddress(), bob.runner.address, s.processor, ids.design), null);
    await (await bob.attest(attestation(2346, { uri: 'bob' }))).wait();
    assert.equal((await bob.latest(bob.runner.address, s.processor, ids.design)).verdict, 2n);
    assert.equal((await alice.latest(s.owner.address, s.processor, ids.design)).verdict, 2n);
  });

  test('filing again replaces the latest record and the events keep the history', async () => {
    const before = await alice.queryFilter(alice.filters.Attested(s.owner.address, s.processor, ids.design));
    await (await alice.attest(attestation(2346, { uri: 'second', failCycle: 5 }))).wait();
    assert.equal((await alice.latest(s.owner.address, s.processor, ids.design)).failCycle, 5n);
    const after = await alice.queryFilter(alice.filters.Attested(s.owner.address, s.processor, ids.design));
    assert.equal(after.length, before.length + 1);
  });

  test('the netlist guard: a record must carry the netlist the processor holds', async () => {
    const bad = attestation(2346, { netlistHash: keccak256('0x01') });
    await assert.rejects(alice.attest.staticCall(bad), (e) => e.revert?.name === 'NetlistMismatch' && e.revert.args[3] === bad.netlistHash);
    // a different circuit's netlist
    const other = attestation(2346, { circuitId: BigInt(ids.ref) });
    await assert.rejects(alice.attest.staticCall(other), (e) => e.revert?.name === 'NetlistMismatch');
    // a circuit that does not exist, and an address that is no processor at all
    await assert.rejects(alice.attest.staticCall(attestation(2346, { circuitId: 9999n })), (e) => e.revert?.name === 'NoNetlist');
    await assert.rejects(alice.attest.staticCall(attestation(2346, { processor: bob.runner.address })), (e) => e.revert?.name === 'NoNetlist');
  });

  test('a registry deployed without the guard stores records unchecked, and each record says so', async () => {
    assert.equal(await open.checkNetlist(), false);
    assert.equal(await guarded.checkNetlist(), true);
    const stranger = '0x87bfca3494aa228ff589ab9b642143a5e8c8f9a6';
    const a = { ...attestationOf(CERT(2346)), processor: stranger };
    await (await open.connect(s.owner).attest(a)).wait();
    const rec = await open.latest(s.owner.address, stranger, 2346);
    assert.equal(Number(rec.flags) & FLAG_NETLIST_CHECKED, 0, 'FLAG_NETLIST_CHECKED is clear');
    assert.equal(describeRecord(s.owner.address, stranger, 2346, rec).netlistCheckedOnChain, false);
    // the guarded registry refuses the same record: no code at that address here
    await assert.rejects(alice.attest.staticCall(a), (e) => e.revert?.name === 'NoNetlist');
  });

  test('sanity checks: a verdict, counts and a job must make sense', async () => {
    const reject = (over, name) => assert.rejects(open.attest.staticCall(attestation(2346, over)), (e) => e.revert?.name === name, name);
    await reject({ verdict: 0 }, 'BadVerdict');
    await reject({ verdict: 4 }, 'BadVerdict');
    await reject({ passed: 300, total: 256 }, 'BadCounts');
    await reject({ verdict: 1, failVector: 3 }, 'BadCounts');
    await reject({ overclock: ZERO, jobId: 5n }, 'BadJob');
    await reject({ overclock: s.overclock, jobChainId: 0n, jobId: 1n }, 'BadJob');
    await open.attest.staticCall(attestation(2346, { overclock: s.overclock, jobChainId: 1952n, jobId: 7n }));
  });

  test('attestMany files a batch in one transaction; each record costs well under 150k gas', async () => {
    const batch = [ids.design, ids.good, ids.zeroDesign, ids.ref].map((id) => attestation(2346, { circuitId: BigInt(id), netlistHash: undefined }));
    // each circuit's own netlist hash, as the processor holds it
    const proc = new Contract(s.processor, ['function netlist(uint256) view returns (bytes)'], s.provider);
    for (const a of batch) a.netlistHash = keccak256(await proc.netlist(a.circuitId));
    const rc = await (await alice.attestMany(batch)).wait();
    assert.equal(rc.logs.filter((l) => l.topics[0] === certificatesInterface.getEvent('Attested').topicHash).length, 4);
    for (const a of batch) assert.equal((await alice.latest(s.owner.address, s.processor, a.circuitId)).netlistHash, a.netlistHash);
    const per = Number(rc.gasUsed) / batch.length;
    console.log(`  gas per record in a batch of 4 (guard on): ${Math.round(per)}`);
    assert.ok(per < 150_000, `${per} gas per record`);
    // one bad record reverts the whole batch
    await assert.rejects(alice.attestMany.staticCall([batch[0], { ...batch[1], netlistHash: keccak256('0x02') }]));
  });

  test('overclock-js readCertificate reads the record, trying the attesters in the order given', async () => {
    const { connect } = await import('../packages/overclock-js/src/index.js');
    const registry = await guarded.getAddress();
    const stranger = Wallet.createRandom().address;
    const app = connect({ provider: s.provider, overclock: s.overclock, certificates: { registry, attesters: [stranger, s.owner.address] } });
    const rec = await app.readCertificate(s.processor, ids.design);
    assert.equal(rec.attester, s.owner.address, 'the first attester with a record');
    assert.equal(rec.verdict, 'failed');
    assert.deepEqual(rec.firstFailure, { vector: 17, cycle: 4 });
    assert.equal(rec.netlistCheckedOnChain, true);
    assert.equal(await app.readCertificate(s.processor, 9999), null, 'nothing filed');
    assert.equal((await app.readCertificate(s.processor, ids.design, { attester: bob.runner.address })).attester, bob.runner.address);
    await assert.rejects(connect({ provider: s.provider, overclock: s.overclock }).readCertificate(s.processor, ids.design), /connect\(\{ certificates \}\)/);
    await assert.rejects(connect({ provider: s.provider, overclock: s.overclock, certificates: registry }).readCertificate(s.processor, ids.design), /name whom you trust/);
  });

  test('ether sent to the registry is refused', async () => {
    await assert.rejects(s.owner.sendTransaction({ to: await guarded.getAddress(), value: parseEther('0.001') }));
    await assert.rejects(s.owner.sendTransaction({ to: await guarded.getAddress(), value: 0n, data: '0x12345678' }));
  });
});

describe('certificate files → attestations', () => {
  const files = readdirSync(new URL('../docs/certificates/', import.meta.url)).filter((f) => f.endsWith('.json'));
  const atts = files.map((f) => ({ f, c: JSON.parse(readFileSync(new URL(`../docs/certificates/${f}`, import.meta.url))), a: attestationOf(readFileSync(new URL(`../docs/certificates/${f}`, import.meta.url))) }));

  test('every one of the 1,317 certificates becomes a well-formed attestation that ABI-encodes', () => {
    assert.equal(files.length, 1317);
    for (const { c, a } of atts) {
      assert.equal(a.netlistHash, c.design.netlistHash);
      assert.match(a.certHash, /^0x[0-9a-f]{64}$/);
      assert.ok(a.passed <= a.total && a.total < 65536);
      assert.ok(a.failCycle < 65536);
      if (a.verdict === 1) assert.equal(a.failVector, NONE);
      assert.equal(a.overclock === ZERO, !c.job);
    }
    const iface = certificatesInterface;
    iface.encodeFunctionData('attestMany', [atts.slice(0, 50).map((x) => x.a)]);
  });

  test('the verdict counts and the "every input" flag match docs/fabx-findings.md', () => {
    const n = (v, f = () => true) => atts.filter((x) => x.a.verdict === v && f(x.a)).length;
    assert.deepEqual([n(1), n(2), n(3)], [1204, 71, 42]);
    assert.equal(n(1, (a) => a.everyInput), 570, '567 groups checked on every input settled as a job + 3 on every input sequence');
  });

  test('failures carry their first failing vector and cycle', () => {
    const by = (id) => atts.find((x) => x.c.design.id === id).a;
    assert.deepEqual([by(4890).failVector, by(4890).failCycle], [0, 0]);
    assert.deepEqual([by(2346).failVector, by(2346).failCycle], [17, 4]);
    assert.deepEqual([by(1613).failVector, by(1613).failCycle], [NONE, 8], 'a failure found by a sweep has no vector index');
    assert.equal(by(2346).failInput, '0x0302000200');
  });

  test('a certificate settled as a job names the job and its chain', () => {
    const x = atts.find((y) => y.c.job);
    assert.equal(x.a.jobChainId, BigInt(x.c.job.chainId));
    assert.equal(x.a.jobId, BigInt(x.c.job.jobId));
    assert.equal(x.a.overclock.toLowerCase(), x.c.job.overclock.toLowerCase());
  });
});
