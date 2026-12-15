import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

test('PayStud Explorer searches accounts and receipts, renders transaction tabs and handles unavailable data on desktop and mobile', {
  skip: !process.env.STUDY_BROWSER_EXECUTABLE,
}, async t => {
  const { build } = await import('esbuild');
  const entry = `
    import './src/polyfills.js';
    import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {Keypair, SystemProgram, Transaction} from '@solana/web3.js';
    import bs58 from 'bs58';
    import Explorer from './src/pages/PaystudExplorer.jsx';
    const payer=Keypair.generate().publicKey, recipient=Keypair.generate().publicKey;
    const signature=bs58.encode(new Uint8Array(64).fill(7)), failedSignature=bs58.encode(new Uint8Array(64).fill(8));
    const transaction=new Transaction({feePayer:payer,recentBlockhash:Keypair.generate().publicKey.toString()});
    transaction.add(SystemProgram.transfer({fromPubkey:payer,toPubkey:recipient,lamports:50000}));
    const message=transaction.compileMessage();
    const records=[{signature,err:null,slot:430001234,blockTime:Math.floor(Date.now()/1000)-30,confirmationStatus:'finalized'},
      {signature:failedSignature,err:{InstructionError:[0,'InvalidArgument']},slot:430001233,blockTime:Math.floor(Date.now()/1000)-120,confirmationStatus:'finalized'}];
    let unavailable=false, relatedUnavailable=false;
    globalThis.fixture={chain:{offers:[],bookOffers:[],profiles:{},publicKey:payer},connection:{
      getSignaturesForAddress:async()=>records,
      getTransaction:async sig=>unavailable?null:{slot:430001234,blockTime:records[0].blockTime,version:'legacy',transaction:{signatures:[sig],message},
        meta:{fee:5000,computeUnitsConsumed:150,err:sig===failedSignature?records[1].err:null,preBalances:[1000000000,0,1],postBalances:[999945000,50000,1],
          preTokenBalances:[],postTokenBalances:[],innerInstructions:[],logMessages:['Program 11111111111111111111111111111111 invoke [1]','Program 11111111111111111111111111111111 success']}},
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
      document.documentElement.dataset.theme='dark';await pause();noOverflow();document.documentElement.dataset.theme='light';
      document.querySelector('#result').textContent='passed';
    })().catch(error=>{document.querySelector('#result').textContent=error.stack});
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
  const css = ['src/index.css', 'src/site.css', 'src/pages/PaystudExplorer.css'].map(path => readFileSync(path, 'utf8')).join('\n');
  const page = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div class="public-site explorer-site"><main class="site-main" id="app"></main></div><output id="result"></output><script type="module" src="/app.js"></script>';
  const server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': request.url === '/app.js' ? 'application/javascript' : 'text/html' });
    response.end(request.url === '/app.js' ? bundle.outputFiles[0].text : page);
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
      const { stdout } = await promisify(execFile)(process.env.STUDY_BROWSER_EXECUTABLE, [...args, 'http://127.0.0.1:' + server.address().port],
        { windowsHide: true, timeout: 60000, maxBuffer: 3 * 1024 * 1024 });
      assert.equal(/<output id="result">([\s\S]*?)<\/output>/.exec(stdout)?.[1], 'passed');
    });
  }
});