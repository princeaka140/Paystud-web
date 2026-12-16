import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { Keypair } from '@solana/web3.js';

test('PayStud Explorer searches accounts and receipts, renders transaction tabs and handles unavailable data on desktop and mobile', {
  skip: !process.env.STUDY_BROWSER_EXECUTABLE,
}, async t => {
  const { build } = await import('esbuild');
  const fixturePayer = Keypair.generate().publicKey.toBase58();
  const payload = { kind: 'bounty', actor: fixturePayer, value: { title: 'On-chain physics challenge', description: 'Build an interactive physics experiment.', requirement: 'Include a demo video.', reward: 10000000, maxEntries: 12, entryFee: 0, banner: { name: 'banner.png', type: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+afo0AAAAASUVORK5CYII=' } } };
  const document = { ...payload, id: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
  const entry = `
    import './src/polyfills.js';
    import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {Keypair, SystemProgram, ComputeBudgetProgram, Transaction, TransactionInstruction, PublicKey} from '@solana/web3.js';
    import bs58 from 'bs58';
    import Explorer from './src/pages/PaystudExplorer.jsx';
    import { getProgram } from './src/solana/program.js';
    import { PROGRAM_ID } from './src/solana/config.js';
    import { BN } from '@coral-xyz/anchor';
    const payer=new PublicKey(${JSON.stringify(fixturePayer)}), recipient=Keypair.generate().publicKey;
    const signature=bs58.encode(new Uint8Array(64).fill(7)), failedSignature=bs58.encode(new Uint8Array(64).fill(8));
    const transaction=new Transaction({feePayer:payer,recentBlockhash:Keypair.generate().publicKey.toString()});
    transaction.add(ComputeBudgetProgram.setComputeUnitLimit({units:300000}),ComputeBudgetProgram.setComputeUnitPrice({microLamports:1}),SystemProgram.transfer({fromPubkey:payer,toPubkey:recipient,lamports:50000}));
    const chainDocument=${JSON.stringify(document)};
    transaction.add(new TransactionInstruction({programId:new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'),keys:[{pubkey:payer,isSigner:true,isWritable:false}],data:Buffer.from('paystud:json:1:'+JSON.stringify({v:1,op:'inline',id:chainDocument.id,actor:chainDocument.actor,kind:chainDocument.kind,value:chainDocument.value}))}));
    const message=transaction.compileMessage();
    const coder=getProgram({}).coder.instruction;
    const programTransaction=new Transaction({feePayer:payer,recentBlockhash:recipient.toBase58()});
    programTransaction.add(new TransactionInstruction({programId:PROGRAM_ID,keys:[{pubkey:payer,isSigner:true,isWritable:true}],data:coder.encode('createOffer',{offerId:new BN(12),topic:'Advanced physics and engineering practice',price:new BN(50000),scheduledAt:new BN(1800000000)})}));
    const programMessage=programTransaction.compileMessage();
    const nativeTransaction=new Transaction({feePayer:payer,recentBlockhash:recipient.toBase58()});
    nativeTransaction.add(SystemProgram.transfer({fromPubkey:payer,toPubkey:recipient,lamports:50000}));
    const nativeMessage=nativeTransaction.compileMessage();
    const unknownTransaction=new Transaction({feePayer:payer,recentBlockhash:recipient.toBase58()});
    unknownTransaction.add(new TransactionInstruction({programId:recipient,keys:[{pubkey:payer,isSigner:true,isWritable:true}],data:Buffer.from([255,254,253])}));
    const unknownMessage=unknownTransaction.compileMessage();
    let contentMode='memo';
    const records=[{signature,err:null,slot:430001234,blockTime:Math.floor(Date.now()/1000)-30,confirmationStatus:'finalized'},
      {signature:failedSignature,err:{InstructionError:[0,'InvalidArgument']},slot:430001233,blockTime:Math.floor(Date.now()/1000)-120,confirmationStatus:'finalized'}];
    let unavailable=false, relatedUnavailable=false;
    globalThis.fixture={chain:{offers:[],bookOffers:[],profiles:{},publicKey:payer},connection:{
      getSignaturesForAddress:async()=>records,
      getTransaction:async sig=>unavailable?null:{slot:430001234,blockTime:records[0].blockTime,version:'legacy',transaction:{signatures:[sig],message:contentMode==='program'?programMessage:contentMode==='native'?nativeMessage:contentMode==='unknown'?unknownMessage:message},
        meta:{fee:5000,computeUnitsConsumed:150,err:sig===failedSignature?records[1].err:null,preBalances:[1000000000,0,1],postBalances:[999945000,50000,1],
          preTokenBalances:[],postTokenBalances:[],innerInstructions:contentMode==='program'?[{index:0,instructions:[{...programMessage.instructions[0],data:bs58.encode(coder.encode('markDelivered',{}))}]}]:[],logMessages:['Program 11111111111111111111111111111111 invoke [1]','Program 11111111111111111111111111111111 success']}},
      getAccountInfo:async()=>({lamports:990000000,owner:SystemProgram.programId,data:new Uint8Array(),executable:false}),
      getSignatureStatuses:async()=>({value:[{confirmationStatus:'finalized',err:null}]}),
      getMultipleAccountsInfo:async keys=>{if(relatedUnavailable)throw Error('Related accounts unavailable');return keys.map(()=>null)},
    }};
    function App(){const [route,setRoute]=useState({});const navigate=url=>{history.pushState({},'',url);const match=/\\/address\\/(.+)/.exec(url);setRoute(match?{address:decodeURIComponent(match[1])}:{signature:decodeURIComponent(url.split('/')[2]||'')})};return <Explorer {...route} onNavigate={navigate} onOpenTransaction={signature=>navigate('/Paystud-Explorer/'+signature)} onCloseTransaction={()=>navigate('/Paystud-Explorer')}/>}
    createRoot(document.querySelector('#app')).render(<App/>);
    const pause=()=>new Promise(resolve=>setTimeout(resolve,30));
    const text=()=>document.querySelector('#app').textContent;
    async function waitFor(predicate){for(let i=0;i<200;i++){if(predicate())return;await pause()}throw Error('Timed out: '+text())}
    const button=label=>[...document.querySelectorAll('button')].find(node=>node.textContent.trim()===label||node.textContent.trim().startsWith(label));
    async function click(label){await waitFor(()=>button(label)&&!button(label).disabled);button(label).click();await pause()}
    async function search(value){const input=document.querySelector('#explorer-query');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));await pause();document.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await pause()}
    function noOverflow(){if(document.documentElement.scrollWidth>innerWidth)throw Error('Viewport overflow at '+innerWidth+'px; scroll '+document.documentElement.scrollWidth+'; client '+document.documentElement.clientWidth+'; '+['html','body','.public-site','.site-main','.px-explorer','.px-hero','.px-search','.px-dashboard'].map(selector=>{const element=document.querySelector(selector);return selector+'='+element.getBoundingClientRect().width+' '+getComputedStyle(element).minWidth}).join('; ')+'; '+[...document.querySelectorAll('#app *')].filter(node=>node.getBoundingClientRect().right>innerWidth&&!node.closest('.px-table-wrap')).slice(0,8).map(node=>node.className).join(','))}
    async function back(){document.querySelector('.px-breadcrumb a').click();await waitFor(()=>document.querySelector('.px-dashboard'));await pause()}
    (async()=>{
      await waitFor(()=>document.querySelectorAll('.px-table tbody tr').length===2);noOverflow();
      if([...document.querySelectorAll('a[href]')].some(link=>/explorer.solana|solscan/.test(link.href)))throw Error('External explorer link');
      await click('Failed');await waitFor(()=>document.querySelectorAll('.px-table tbody tr').length===1);
      await click('All activity');await waitFor(()=>document.querySelectorAll('.px-table tbody tr').length===2);
      document.querySelector('.px-hash').click();await waitFor(()=>text().includes('Transaction overview'));noOverflow();
      if(!text().includes(signature)||!text().includes('0.000005 SOL'))throw Error('Missing receipt details');
      const solanaLink=document.querySelector('a[href^="https://explorer.solana.com/tx/"]');if(!solanaLink||!solanaLink.href.endsWith('?cluster=devnet'))throw Error('Solana receipt link missing');
      await waitFor(()=>text().includes('On-chain physics challenge'));if(!text().includes('Build an interactive physics experiment.'))throw Error('Bounty content missing');
      await click('Content');await waitFor(()=>text().includes('Raw JSON payload'));noOverflow();
      if(/System program|Compute budget|Raw instruction/.test(document.querySelector('.px-content-body').textContent))throw Error('Execution instructions appeared alongside the document');
      const content=document.querySelector('details.px-transaction-content');if(!content?.open)throw Error('Content panel should start expanded');
      const image=content.querySelector('.px-content-media img');if(!image||image.getBoundingClientRect().width>280||image.getBoundingClientRect().height>180)throw Error('Content image exceeds preview size');
      content.querySelector('summary').click();await pause();if(content.open)throw Error('Content panel did not collapse');
      content.querySelector('summary').click();await pause();if(!content.open)throw Error('Content panel did not expand');noOverflow();
      await click('Instructions');await waitFor(()=>text().includes('System program'));noOverflow();
      await click('Accounts');await waitFor(()=>text().includes('Before · SOL'));noOverflow();
      await click('Balance changes');await waitFor(()=>text().includes('SOL balance changes'));noOverflow();
      await click('Program logs');await waitFor(()=>document.querySelector('.px-logs'));noOverflow();
      await back();await search(payer.toString());await waitFor(()=>text().includes('Account transactions'));noOverflow();
      if(!location.pathname.includes('/address/'))throw Error('Address route missing');
      await search(signature);await waitFor(()=>text().includes('Transaction overview'));
      await back();await search('invalid data');await waitFor(()=>document.querySelector('[role=alert]'));
      await search(failedSignature);await waitFor(()=>text().includes('Transaction execution failed'));noOverflow();
      await back();unavailable=true;await search(signature);await waitFor(()=>text().includes('Record unavailable'));
      unavailable=false;relatedUnavailable=true;await click('Try again');await waitFor(()=>text().includes('Related offer accounts could not be loaded.'));
      relatedUnavailable=false;await back();await waitFor(()=>document.querySelectorAll('.px-table tbody tr').length===2);
      contentMode='program';await search(signature);await waitFor(()=>text().includes('Advanced physics and engineering practice'));
      await click('Content');await waitFor(()=>document.querySelectorAll('.px-transaction-fields').length===1);
      const payloadText=document.querySelector('.px-content-body').textContent;
      if(!payloadText.includes('Advanced physics and engineering practice')||!payloadText.includes('50000'))throw Error('Transaction fields missing');
      if(/Instruction|System program|Compute budget|Raw instruction|Mark Delivered|Accounts used/.test(payloadText))throw Error('Execution instructions leaked into user content');
      const fields=[...document.querySelectorAll('.px-transaction-fields .px-content-fields > div')];
      if(innerWidth>600&&fields.some(row=>Math.abs(row.querySelector('dt').getBoundingClientRect().left-fields[0].querySelector('dt').getBoundingClientRect().left)>1))throw Error('Field labels are misaligned');noOverflow();
      await click('Instructions');await waitFor(()=>text().includes('Instruction details'));
      if(!text().includes('Mark Delivered')||!text().includes('Raw instruction data'))throw Error('Execution instruction details missing');
      await click('Overview');if(!text().includes('1 outer')||!text().includes('1 inner'))throw Error('Instruction counts regressed');
      contentMode='native';await back();await search(signature);await waitFor(()=>text().includes('No user content was attached'));
      await click('Content');if(document.querySelector('.px-content-body').textContent.includes('System program'))throw Error('System call leaked into content');noOverflow();
      await click('Instructions');await waitFor(()=>text().includes('System program'));
      contentMode='unknown';await back();await search(signature);await waitFor(()=>text().includes('No user content was attached'));
      await click('Content');if(document.querySelector('.px-content-body .px-raw'))throw Error('Raw instructions leaked into content');noOverflow();
      await click('Instructions');const raw=[...document.querySelectorAll('.px-instruction .px-raw')].find(node=>node.textContent.includes(bs58.encode(Buffer.from([255,254,253])))||node.textContent.includes('ff fe fd'));
      if(!raw)throw Error('Unknown instruction bytes missing from instruction details');
      raw.open=true;await pause();noOverflow();
      document.documentElement.dataset.theme='dark';await pause();noOverflow();
      contentMode='memo';await back();await waitFor(()=>document.querySelector('.px-dashboard'));
      document.documentElement.dataset.theme='light';await search(signature);await waitFor(()=>text().includes('On-chain physics challenge'));
      document.querySelector('.px-transaction-content').scrollIntoView({block:'start'});document.querySelector('.px-content-media img')?.scrollIntoView({block:'nearest'});
      document.querySelector('#result').textContent='passed';if(parent!==window)parent.document.querySelector('#result').textContent='passed';
    })().catch(error=>{document.querySelector('#result').textContent=error.stack;if(parent!==window)parent.document.querySelector('#result').textContent=error.stack});
  `;
  const mocks = {
    '@solana/wallet-adapter-react': 'export function useConnection(){return {connection:globalThis.fixture.connection}}',
    '../ChainContext.jsx': 'export function useChain(){return globalThis.fixture.chain}',
  };
  const bundle = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true,
    write: false, format: 'esm', platform: 'browser', jsx: 'automatic', define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
    plugins: [{ name: 'explorer-fixtures', setup(plugin) {
      plugin.onResolve({ filter: /./ }, args => Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: 'fixture' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'js' }));
      plugin.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }));
    } }],
  });
  const css = ['src/index.css', 'src/site.css', 'src/academicBounties.css', 'src/pages/PaystudExplorer.css'].map(path => readFileSync(path, 'utf8')).join('\n');
  const page = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div class="public-site explorer-site"><main class="site-main" id="app"></main></div><output id="result"></output><script>addEventListener("error",event=>document.querySelector("#result").textContent=event.message);addEventListener("unhandledrejection",event=>document.querySelector("#result").textContent=String(event.reason));</script><script type="module" src="/app.js"></script>';
  const server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': request.url === '/app.js' ? 'application/javascript' : 'text/html' });
    const url = new URL(request.url, 'http://localhost');
    const shell = '<!doctype html><style>html,body{margin:0;overflow:hidden}output{display:none}</style><iframe src="/fixture" style="display:block;border:0;width:' + (Number(url.searchParams.get('width')) || 1440) + 'px;height:100vh"></iframe><output id="result"></output>';
    response.end(request.url === '/app.js' ? bundle.outputFiles[0].text : url.pathname === '/fixture' ? page : shell);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const temporaryRoot = resolve(tmpdir());
  for (const [label, size] of [['desktop', '1440,1080'], ['mobile', '390,900']]) {
    await t.test(label, async () => {
      const profile = await mkdtemp(join(temporaryRoot, 'paystud-explorer-browser-'));
      t.after(async () => {
        assert.equal(dirname(resolve(profile)), temporaryRoot);
        await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
      });
      const args = ['--headless', '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--no-first-run',
        '--user-data-dir=' + profile, '--window-size=' + size, '--virtual-time-budget=20000', '--dump-dom'];
      if (process.env.EXPLORER_SCREENSHOT_PREFIX) args.push('--screenshot=' + process.env.EXPLORER_SCREENSHOT_PREFIX + '-' + label + '.png');
      const { stdout } = await promisify(execFile)(process.env.STUDY_BROWSER_EXECUTABLE, [...args, 'http://127.0.0.1:' + server.address().port + '/?width=' + size.split(',')[0]],
        { windowsHide: true, timeout: 60000, maxBuffer: 3 * 1024 * 1024 });
      assert.equal(/<output id="result">([\s\S]*?)<\/output>/.exec(stdout)?.[1], 'passed');
    });
  }
});