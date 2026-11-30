// Signing without a private key: a small approval page on localhost that the user opens once and
// leaves open. It connects their own wallet (OKX Wallet, MetaMask or any injected EIP-1193 wallet)
// and, for every transaction a tool wants to send, asks the wallet to approve it. The key never
// leaves the wallet; the server only ever sees the transaction hash, and checks on-chain that the
// transaction it got is the one it asked for.
//
//   const bridge = new WalletBridge({ provider, chainId, rpcUrl });
//   await bridge.listen(0);          // or mount bridge.handle(req, res) on an existing server
//   bridge.url                       // give this to the user
//   bridge.signer                    // an ethers Signer; sendTransaction waits for approval

import { randomBytes } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer } from 'node:http';
import { AbstractSigner, getAddress, toQuantity, formatEther } from 'ethers';

const SEEN_MS = 15_000; // a page that has not polled for this long counts as closed
const CONNECT_MS = 15 * 60_000; // how long a transaction may wait for the user to connect a wallet
const PICKUP_MS = 15 * 60_000; // how long a request may wait for the page to hand it to the wallet
const APPROVE_MS = 15 * 60_000; // how long the wallet prompt may stay open

// The tool that is sending, so the approval page can say what each transaction is for.
const doing = new AsyncLocalStorage();
export const labelled = (label, fn) => doing.run(label, fn);

const OKB = { name: 'OKB', symbol: 'OKB', decimals: 18 };
export const CHAINS = {
  196: { chainId: '0xc4', chainName: 'X Layer Mainnet', nativeCurrency: OKB, rpcUrls: ['https://rpc.xlayer.tech'], blockExplorerUrls: ['https://www.oklink.com/x-layer'] },
  1952: { chainId: '0x7a0', chainName: 'X Layer Testnet', nativeCurrency: OKB, rpcUrls: ['https://testrpc.xlayer.tech'], blockExplorerUrls: ['https://www.oklink.com/x-layer-testnet'] },
};
export const txLink = (chainId, hash) => (CHAINS[Number(chainId)] ? `${CHAINS[Number(chainId)].blockExplorerUrls[0]}/tx/${hash}` : null);

export class NotConnected extends Error {
  constructor(url) {
    super(`No wallet connected. Ask the user to open ${url} and connect their wallet (OKX Wallet or MetaMask), then try again. Every transaction is approved in their wallet; no private key is needed.`);
    this.url = url;
  }
}

export class WalletBridge {
  constructor({ provider, chainId, rpcUrl, explorer, log = () => {} }) {
    this.provider = provider;
    this.chainId = Number(chainId);
    this.rpcUrl = rpcUrl;
    this.explorer = explorer ?? (CHAINS[this.chainId] ? `${CHAINS[this.chainId].blockExplorerUrls[0]}/tx/` : null);
    this.log = log;
    this.token = randomBytes(16).toString('hex');
    this.base = null; // http://host:port, set by listen() or setBase()
    this.address = null;
    this.walletName = null;
    this.lastSeen = 0;
    this.pending = new Map(); // id -> { id, tx, label, picked, resolve, reject, timer }
    this.nextId = 1;
    this.waiters = new Set();
    this.signer = new BridgeSigner(this, provider);
  }

  get path() { return `/wallet/${this.token}`; }
  get url() { return this.base ? `${this.base}${this.path}` : null; }
  setBase(base) { this.base = base.replace(/\/$/, ''); }
  get connected() { return Boolean(this.address) && Date.now() - this.lastSeen < SEEN_MS; }

  // Links that open the approval page: in any browser with a wallet extension, or straight inside
  // the OKX Wallet or MetaMask phone app (whose built-in browsers provide the wallet).
  links() {
    const url = this.url;
    if (!url) return null;
    return {
      link: url,
      openInOkxWalletApp: `https://www.okx.com/download?deeplink=${encodeURIComponent(`okx://wallet/dapp/url?dappUrl=${encodeURIComponent(url)}`)}`,
      openInMetaMaskApp: `https://metamask.app.link/dapp/${url.replace(/^https?:\/\//, '')}`,
    };
  }

  status() {
    const base = { mode: 'browser wallet', connected: Boolean(this.address), approvalPage: this.url, ...(this.base?.startsWith('https:') ? { phone: this.links() } : {}) };
    return this.address ? { ...base, address: this.address, wallet: this.walletName, pageOpen: this.connected } : base;
  }

  // Resolves once a page reports a connected wallet, or after ms.
  waitConnected(ms) { return this.waitFor(() => this.address, ms); }

  async waitFor(ok, ms) {
    if (ok() || ms <= 0) return Boolean(ok());
    return new Promise((resolve) => {
      const done = () => { if (!ok() && Date.now() < end) return; clearTimeout(t); this.waiters.delete(done); resolve(Boolean(ok())); };
      const end = Date.now() + ms;
      const t = setTimeout(() => { this.waiters.delete(done); resolve(Boolean(ok())); }, ms);
      this.waiters.add(done);
    });
  }

  async listen(port = 0, host = '127.0.0.1') {
    if (this.server) return this.url;
    this.server = createServer((req, res) => { if (!this.handle(req, res)) res.writeHead(404).end(); });
    await new Promise((ok, bad) => { this.server.once('error', bad); this.server.listen(port, host, ok); });
    this.server.unref();
    this.setBase(`http://${host}:${this.server.address().port}`);
    return this.url;
  }

  close() { this.server?.close(); }

  // Queue a transaction for the page and wait for the wallet's answer: a transaction hash.
  // The page need not be open now: it picks the request up whenever it is next opened.
  request(tx, label) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const p = { id, tx, label, picked: false, resolve, reject };
      const expire = (why) => { if (this.pending.delete(id)) reject(new Error(why)); };
      p.timer = setTimeout(() => expire(`Nobody opened ${this.url} to approve the transaction within ${PICKUP_MS / 60_000} minutes, so it was dropped.`), PICKUP_MS);
      p.expire = expire;
      this.pending.set(id, p);
      this.log({ what: 'awaiting approval', id, label });
    });
  }

  // Returns true when the request was for the bridge.
  handle(req, res) {
    const url = new URL(req.url, 'http://x');
    if (!url.pathname.startsWith(this.path)) return false;
    const rest = url.pathname.slice(this.path.length);
    const json = (code, body) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    if (req.method === 'GET' && (rest === '' || rest === '/')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end(page(this));
      return true;
    }
    if (req.method === 'GET' && rest === '/state') {
      this.lastSeen = Date.now();
      json(200, {
        chainId: this.chainId, address: this.address,
        pending: [...this.pending.values()].map(({ id, tx, label, picked, pickedBy }) => ({ id, tx, label, picked, pickedBy })),
      });
      return true;
    }
    if (req.method !== 'POST') { json(405, { error: 'method' }); return true; }
    // The page is same-origin; refuse posts a different site's page could send blindly.
    const origin = req.headers.origin;
    if (origin && origin.replace(/^https?:\/\//, '') !== req.headers.host) { json(403, { error: 'origin' }); return true; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e5) req.destroy(); });
    req.on('end', () => {
      let m;
      try { m = JSON.parse(body || '{}'); } catch { json(400, { error: 'json' }); return; }
      this.lastSeen = Date.now();
      if (rest === '/connect') {
        try { this.address = m.address ? getAddress(m.address) : null; } catch { json(400, { error: 'address' }); return; }
        this.walletName = m.wallet ? String(m.wallet).slice(0, 60) : null;
        this.log({ what: this.address ? 'wallet connected' : 'wallet disconnected', address: this.address });
        for (const w of [...this.waiters]) w();
        json(200, { ok: true });
        return;
      }
      const p = this.pending.get(Number(m.id));
      if (!p) { json(404, { error: 'no such request' }); return; }
      if (rest === '/picked') {
        // a claim: the first page to pick a request is the only one that may send it (off-chain review M-3)
        const by = typeof m.page === 'string' ? m.page.slice(0, 64) : '';
        if (p.picked && p.pickedBy !== by) { json(409, { error: 'picked by another page' }); return; }
        p.picked = true;
        p.pickedBy = by;
        clearTimeout(p.timer);
        p.timer = setTimeout(() => p.expire('The wallet prompt was not answered in time.'), APPROVE_MS);
        json(200, { ok: true });
        return;
      }
      if (rest === '/result') {
        if (p.picked && typeof m.page === 'string' && p.pickedBy !== m.page.slice(0, 64)) { json(409, { error: 'picked by another page' }); return; }
        this.pending.delete(p.id);
        clearTimeout(p.timer);
        if (typeof m.hash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(m.hash)) p.resolve(m.hash);
        else p.reject(new Error(m.error ? `Wallet: ${String(m.error).slice(0, 300)}` : 'The wallet returned no transaction hash.'));
        json(200, { ok: true });
        return;
      }
      json(404, { error: 'unknown' });
    });
    return true;
  }
}

// An ethers Signer whose transactions are approved in the user's wallet through the bridge.
class BridgeSigner extends AbstractSigner {
  constructor(bridge, provider) {
    super(provider);
    this.bridge = bridge;
  }

  connect(provider) { return new BridgeSigner(this.bridge, provider); }

  // Waits for the user to connect a wallet on the approval page, the first time.
  async getAddress() {
    if (!this.bridge.address) await this.bridge.waitFor(() => this.bridge.address, CONNECT_MS);
    if (!this.bridge.address) throw new NotConnected(this.bridge.url);
    return this.bridge.address;
  }

  async sendTransaction(tx) {
    const from = await this.getAddress();
    const pop = await this.populateCall(tx);
    // Estimating first surfaces a revert here, with its reason, instead of in the user's wallet.
    const gas = pop.gasLimit ?? await this.provider.estimateGas(pop);
    const req = {
      from, to: pop.to, data: pop.data ?? '0x', value: toQuantity(pop.value ?? 0n),
      gas: toQuantity((BigInt(gas) * 12n) / 10n), chainId: toQuantity(this.bridge.chainId),
    };
    const label = describe(tx, req);
    // the account's next nonce now: the answer must be a transaction sent after this request (L-4)
    const nonce = await this.provider.getTransactionCount(from, 'pending');
    const hash = await this.bridge.request(req, label);
    const sent = await this.#find(hash);
    // The page could be anything that can reach localhost; only accept the transaction we asked for,
    // on this chain, and not an older identical one.
    const same = sent.from.toLowerCase() === from.toLowerCase()
      && (sent.to ?? '').toLowerCase() === (req.to ?? '').toLowerCase()
      && sent.data.toLowerCase() === req.data.toLowerCase()
      && sent.value === BigInt(req.value)
      && sent.nonce >= nonce
      && (sent.chainId == null || BigInt(sent.chainId) === 0n || BigInt(sent.chainId) === BigInt(this.bridge.chainId));
    if (!same) throw new Error(`Transaction ${hash} is not the one that was requested; ignoring it.`);
    this.bridge.log({ what: 'approved', hash, label });
    return sent;
  }

  // The user already approved: a failed read (a 502 page, a reset, a timeout) is retried, not reported as a
  // failed transaction, which would invite sending it again.
  async #find(hash) {
    let err = null;
    for (let i = 0; i < 120; i++) {
      try {
        const t = await this.provider.getTransaction(hash);
        if (t) return t;
      } catch (e) { err = e; }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(`The wallet reported ${hash} but the network does not know it${err ? ` (last error: ${err.shortMessage ?? err.message})` : ''}. Check it in the wallet before sending it again.`);
  }

  signTransaction() { throw new Error('This wallet signs in the browser; use sendTransaction.'); }
  signMessage() { throw new Error('Message signing is not supported by the approval page.'); }
  signTypedData() { throw new Error('Typed-data signing is not supported by the approval page.'); }
}

// What the approval page shows next to the wallet prompt.
function describe(tx, req) {
  const fn = tx.data && tx.data.length >= 10 ? tx.data.slice(0, 10) : null;
  const what = doing.getStore() ?? (fn ? `contract call ${fn}` : 'transfer');
  return `${what} · ${formatEther(BigInt(req.value))} OKB to ${req.to}`;
}

function page(b) {
  const cfg = {
    base: b.path, chainId: b.chainId, explorer: b.explorer,
    chain: CHAINS[b.chainId] ?? {
      chainId: toQuantity(b.chainId), chainName: `Chain ${b.chainId}`, nativeCurrency: { name: 'ETH', symbol: 'ETH', decimals: 18 },
      rpcUrls: b.rpcUrl && /^https?:/.test(b.rpcUrl) ? [b.rpcUrl] : [],
    },
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Overclock wallet</title><link rel="icon" href="data:,">
<style>
:root{--bg:#f6f5f1;--fg:#16150f;--mute:#6b6a63;--line:#dedcd3;--card:#fff;--acc:#1f7a4d;--bad:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#111110;--fg:#eceae3;--mute:#9a988f;--line:#2a2926;--card:#1a1918;--acc:#5fd39a;--bad:#f2867c}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:560px;margin:0 auto;padding:40px 16px}
h1{font-size:20px;margin:0 0 4px}p{margin:0 0 16px;color:var(--mute)}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin:0 0 12px}
button{font:inherit;padding:9px 14px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--fg);cursor:pointer;margin:0 8px 8px 0;display:inline-flex;gap:8px;align-items:center}
button img{width:20px;height:20px}button:hover{border-color:var(--fg)}
code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all}
.ok{color:var(--acc)}.bad{color:var(--bad)}.mute{color:var(--mute)}
ul{list-style:none;padding:0;margin:0}li{padding:8px 0;border-top:1px solid var(--line);overflow-wrap:anywhere}li:first-child{border-top:0}
</style></head><body><main>
<h1>Overclock wallet</h1>
<p>Claude sends Overclock transactions through this page. Each one opens in your wallet for you to approve or reject. When it is approved, go back to Claude.</p>
<div class="card ok" id="doneMsg" hidden></div>
<div class="card" id="conn"><div id="wallets" class="mute">Looking for wallets…</div></div>
<div class="card"><strong>Requests</strong><ul id="reqs"><li class="mute">Nothing waiting.</li></ul></div>
<div class="card"><strong>History</strong><ul id="hist"><li class="mute">No transactions yet.</li></ul></div>
<script>
const CFG=${JSON.stringify(cfg).replace(/</g, '\\u003c')};
const $=(id)=>document.getElementById(id);
const esc=(s)=>String(s).replace(/[&<>"']/g,(c)=>'&#'+c.charCodeAt(0)+';');
const PAGE=Math.random().toString(36).slice(2)+Date.now().toString(36);
const found=new Map();let wallet=null,name=null,account=null,busy=false,current=null;const done=new Set(),hist=[];
window.addEventListener('eip6963:announceProvider',(e)=>{found.set(e.detail.info.uuid,e.detail);drawWallets();});
window.dispatchEvent(new Event('eip6963:requestProvider'));
setTimeout(async()=>{if(!found.size){
  if(window.okxwallet)found.set('okx',{info:{name:'OKX Wallet',icon:''},provider:window.okxwallet});
  else if(window.ethereum)found.set('injected',{info:{name:'Browser wallet',icon:''},provider:window.ethereum});
}drawWallets();
  // reconnect a wallet that already allowed this page, or ask the only wallet there is
  for(const d of found.values()){try{const [a]=await d.provider.request({method:'eth_accounts'});if(a&&!account){await connect(d);return;}}catch{}}
  if(found.size===1&&!account)connect([...found.values()][0]);
},400);
function drawWallets(){
  if(account){$('conn').innerHTML='<span class="ok">Connected</span> '+esc(name)+' <code>'+esc(account)+'</code><br><button id="dis">Disconnect</button>';$('dis').onclick=disconnect;return;}
  if(!found.size){const u=location.href,okx='https://www.okx.com/download?deeplink='+encodeURIComponent('okx://wallet/dapp/url?dappUrl='+encodeURIComponent(u)),mm='https://metamask.app.link/dapp/'+u.replace(/^https?:\\/\\//,'');
    $('conn').innerHTML='<p>No wallet in this browser. Open this page in your wallet app:</p><a href="'+okx+'"><button>Open in OKX Wallet</button></a><a href="'+mm+'"><button>Open in MetaMask</button></a><p class="mute">On a computer, install the OKX Wallet or MetaMask extension and reload.</p>';return;}
  const el=document.createElement('div');el.id='wallets';el.innerHTML='<p>Connect a wallet:</p>';
  for(const [k,d] of found){const b=document.createElement('button');b.innerHTML=(d.info.icon?'<img alt="" src="'+esc(d.info.icon)+'">':'')+esc(d.info.name);b.onclick=()=>connect(d);el.appendChild(b);}
  $('conn').replaceChildren(el);
}
async function post(p,body){return fetch(CFG.base+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});}
async function ensureChain(){
  const id=await wallet.request({method:'eth_chainId'});
  if(Number(id)===CFG.chainId)return;
  try{await wallet.request({method:'wallet_switchEthereumChain',params:[{chainId:CFG.chain.chainId}]});}
  catch(e){if(e.code===4902||e?.data?.originalError?.code===4902)await wallet.request({method:'wallet_addEthereumChain',params:[CFG.chain]});else throw e;}
}
async function connect(d){
  try{
    wallet=d.provider;name=d.info.name;
    const [a]=await wallet.request({method:'eth_requestAccounts'});
    await ensureChain();account=a;
    wallet.on?.('accountsChanged',(as)=>{account=as[0]||null;post('/connect',{address:account,wallet:name});drawWallets();});
    await post('/connect',{address:a,wallet:name});drawWallets();
  }catch(e){$('conn').insertAdjacentHTML('beforeend','<p class="bad">'+esc(e.message||e)+'</p>');}
}
async function disconnect(){account=null;await post('/connect',{address:null});drawWallets();}
// Report a result, retrying while the server cannot be reached (it may be restarting): until it hears the
// answer, the tool is still waiting.
async function report(body){for(let i=0;i<30;i++){try{const r=await post('/result',body);if(r.ok||r.status===404||r.status===409)return;}catch{}await new Promise((ok)=>setTimeout(ok,1000));}}
async function approve(r){
  busy=true;current=r.id;drawReqs([r]);
  try{
    // claim it first: if another window (or this page before a reload) has it, leave it to that one
    let claim=null;try{claim=await post('/picked',{id:r.id,page:PAGE});}catch{}
    if(!claim||!claim.ok)return;
    let hash=null,error=null;
    try{await ensureChain();hash=await wallet.request({method:'eth_sendTransaction',params:[{from:r.tx.from,to:r.tx.to,data:r.tx.data,value:r.tx.value,gas:r.tx.gas,chainId:r.tx.chainId}]});}
    catch(e){error=e.message||String(e);}
    done.add(r.id);
    // sent or refused in the wallet, never both: a lost report of a sent transaction must not read as a refusal
    hist.unshift(hash?{label:r.label,hash}:{label:r.label,error});
    if(hash){$('doneMsg').hidden=false;$('doneMsg').textContent='Approved. Go back to Claude to see the result.';}
    await report(hash?{id:r.id,page:PAGE,hash}:{id:r.id,page:PAGE,error});
  }finally{busy=false;current=null;drawHist();drawReqs([]);}
}
const elsewhere=(r)=>r.picked&&r.pickedBy!==PAGE;
function drawReqs(open){$('reqs').innerHTML=open.length?open.map((r)=>'<li>'+esc(r.label)+(r.id===current?' <span class="mute">· waiting for you in the wallet</span>':elsewhere(r)?' <span class="mute">· open in another window: approve it there</span>':'')+'</li>').join(''):'<li class="mute">Nothing waiting.</li>';}
function drawHist(){if(!hist.length)return;$('hist').innerHTML=hist.slice(0,20).map((h)=>'<li>'+esc(h.label)+'<br>'+(h.hash?(CFG.explorer?'<a href="'+CFG.explorer+h.hash+'" target="_blank" rel="noopener"><code>'+h.hash+'</code></a>':'<code>'+h.hash+'</code>'):'<span class="bad">'+esc(h.error)+'</span>')+'</li>').join('');}
async function poll(){
  try{const s=await (await fetch(CFG.base+'/state',{cache:'no-store'})).json();
    if(account&&!s.address)await post('/connect',{address:account,wallet:name});
    const open=s.pending.filter((r)=>!done.has(r.id));
    if(!busy)drawReqs(open);
    const mine=open.filter((r)=>!elsewhere(r));
    if(account&&!busy&&mine.length)approve(mine[0]);
  }catch{}
  setTimeout(poll,1000);
}
poll();
</script></main></body></html>`;
}
