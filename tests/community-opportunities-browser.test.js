import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

test('students can donate, request and hand off books, then sponsor and pay an achievement bounty on mobile', {
  skip: !process.env.STUDY_BROWSER_EXECUTABLE,
}, async t => {
  const { build } = await import('esbuild');
  const mocks = {
    '../ChainContext.jsx': 'export function useChain(){return globalThis.fixture.chain} export function nowSec(){return globalThis.fixture?.now || Math.floor(Date.now()/1000)}',
    '../useMessagingAuth.js': 'export function useMessagingAuth(){return globalThis.fixture.auth}',
    '../TxNotice.jsx': 'export default function TxNotice(){return null}',
    '../solana/bookLoop.js': `
      export async function giveBook(program,draft,name){
        const fixture=globalThis.fixture;const listing=fixture.bookListing(draft);
        const book=fixture.offer('listed-'+fixture.chain.bookOffers.length,fixture.chain.publicKey.toBase58(),draft.title,listing.price*1000000,listing.scheduledAt);
        book.book=draft;fixture.chain.bookOffers=[...fixture.chain.bookOffers,book];return 'listing-signature';
      }
      export async function readBookDetails(connection,offer){return offer.book}
    `,
    '../solana/program.js': `
      function update(offer,status){offer.status=status;globalThis.fixture.chain.bookOffers=[...globalThis.fixture.chain.bookOffers];return 'signature'}
      export async function bookSession(program,offer){offer.student=globalThis.fixture.chain.publicKey;return update(offer,'booked')}
      export async function cancelOffer(program,offer){globalThis.fixture.chain.bookOffers=globalThis.fixture.chain.bookOffers.filter(row=>row!==offer);return 'signature'}
      export async function markDelivered(program,offer){offer.deliveredAt=globalThis.fixture.now;return update(offer,'delivered')}
      export async function confirmComplete(program,offer){return update(offer,'completed')}
      export async function refund(program,offer){return update(offer,'refunded')}
      export async function claimAfterTimeout(program,offer){return update(offer,'completed')}
    `,
    '../api.js': 'export async function approveStudyPayment(){return "signed-payment"}',
    '../communityOpportunities.js': `
      const fixture = () => globalThis.fixture;
      export async function listBounties({view}){return fixture().bounties.filter(bounty=>view==='mine'?bounty.sponsor_wallet==='donor':bounty.status==='open')}
      export async function listBountyClaims({bountyId}){return bountyId?[fixture().award]:fixture().applications}
      export async function bountyRequest(session,wallet,action,fields){
        const data=fixture();
        if(action==='create'){
          const bounty={...fields,id:'sponsored',sponsor_wallet:'donor',sponsor_name:'Sponsor',status:'open',symbol:'USDC',decimals:6,mint:data.mint,amount_micros:1000000};
          data.bounties.push(bounty);data.award={id:'achievement',bounty_id:bounty.id,bounty,claimant_wallet:'recipient',claimant_name:'Graduate',evidence:'First class honours from my university',status:'pending'};
        }
        if(action==='apply'){const bounty=data.bounties.find(row=>row.id===fields.bountyId);data.applications.push({id:'application',bounty_id:bounty.id,bounty,claimant_wallet:'donor',claimant_name:'Student',evidence:fields.evidence,status:'pending'})}
        if(action==='review'){data.award.status='approved';data.award.bounty.status='awarded'}
        if(action==='prepare_payment')return {blockhash:'blockhash',order:{wallet:'donor',treasury:'recipient',quote:{amountMicros:1000000,mint:data.mint,decimals:6,network:'devnet'}}};
        if(action==='submit_payment'){data.award.status='paying';data.award.signature='test-payout';return {claim:data.award,message:'Reward submitted'}}
        if(action==='check_payment'){data.award.status='paid';return {claim:data.award}}
        return {};
      }
    `,
  };
  const entry = `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import BookLoop from './src/pages/BookLoop.jsx';
    import AcademicBounties from './src/pages/AcademicBounties.jsx';
    import {bookListing} from './shared/bookLoop.js';
    const mint='4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
    const key=value=>({toBase58:()=>value,toString:()=>value});
    const offer=(address,giver,title,price,scheduledAt)=>({address:key(address),tutor:key(giver),student:key('none'),mint:{equals:()=>true},topic:'BookLoop:'+title,price,scheduledAt,deliveredAt:0,status:'open',book:{title,subject:'Physics',author:'',condition:'Good',campus:'Lagos',notes:''}});
    globalThis.fixture={mint,bookListing,offer,now:Math.floor(Date.now()/1000),chain:{publicKey:key('donor'),myProfile:{name:'Student'},offers:[],profiles:{},bookOffers:[offer('biology','other','Biology basics',50000,Math.floor(Date.now()/1000)+3600)],readProgram:{provider:{connection:{}}},refresh:async()=>{},busy:false,loading:false},
      auth:{session:{access_token:'test'},signIn:async()=>({access_token:'test'}),wallet:{}},
      applications:[],
      bounties:[{id:'teaching',title:'Teach a hundred',achievement:'taught_100',requirement:'Teach 100 different students',description:'A teaching milestone',amount_micros:1000000,symbol:'USDC',status:'open',sponsor_wallet:'other',sponsor_name:'Sponsor'},
        {id:'honours',title:'First class graduate',achievement:'first_class',requirement:'Verify your degree',description:'Graduate reward',amount_micros:1000000,symbol:'USDC',status:'open',sponsor_wallet:'other',sponsor_name:'Sponsor'}]};
    const root=createRoot(document.querySelector('#app'));
    const renderBooks=()=>root.render(<BookLoop onOpenChat={chat=>globalThis.fixture.chat=chat}/>);
    globalThis.fixture.chain.act=async(label,amount,action)=>{const signature=await action({});renderBooks();return signature};
    const pause=()=>new Promise(resolve=>setTimeout(resolve,40));
    async function waitFor(predicate){for(let attempt=0;attempt<150;attempt++){if(predicate())return;await pause()}throw Error('UI condition timed out: '+document.querySelector('#app').textContent)}
    const button=label=>[...document.querySelectorAll('button')].find(node=>node.textContent.trim()===label);
    const click=async label=>{await waitFor(()=>button(label)&&!button(label).disabled);button(label).click();await pause()};
    function fill(selector,value){const input=document.querySelector(selector);if(!input)throw Error('Missing field '+selector);const prototype=input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:input instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event(input instanceof HTMLSelectElement?'change':'input',{bubbles:true}))}
    const text=()=>document.querySelector('#app').textContent;
    (async()=>{
      renderBooks();
      await click('List a book');fill('[name=title]','Physics for students');fill('[name=subject]','Physics');fill('[name=campus]','Lagos');await click('Publish book listing');
      await waitFor(()=>text().includes('Physics for students'));
      if(globalThis.fixture.chain.bookOffers.find(row=>row.topic==='BookLoop:Physics for students').price!==50000)throw Error('Wrong minimum contribution');
      await click('List a book');fill('[name=title]','Priced chemistry');fill('[name=campus]','Lagos');fill('[name=pricing]','custom');await pause();fill('[name=price]','1.75');await click('Publish book listing');
      await waitFor(()=>text().includes('Priced chemistry'));
      if(globalThis.fixture.chain.bookOffers.find(row=>row.topic==='BookLoop:Priced chemistry').price!==1750000)throw Error('Wrong custom price');
      await click('Find books');await click('Reserve for 0.05 USDC');await waitFor(()=>text().includes('Biology basics'));await click('Pickup chat');
      if(globalThis.fixture.chat.sessionOfferAddress!=='biology')throw Error('Pickup chat did not use the on-chain offer');
      await click('Confirm receipt · release 0.05 USDC');await waitFor(()=>text().includes('Completed'));
      globalThis.fixture.chain.publicKey=key('reader');renderBooks();await click('Find books');await click('Reserve for 0.05 USDC');
      globalThis.fixture.chain.publicKey=key('donor');renderBooks();await click('My listings');
      await waitFor(()=>button('Mark book handed over'));if(!button('Mark book handed over').disabled)throw Error('Handoff allowed before pickup time');
      globalThis.fixture.now=globalThis.fixture.chain.bookOffers.find(row=>row.topic==='BookLoop:Physics for students').scheduledAt+1;
      await click('Mark book handed over');await waitFor(()=>text().includes('Handed over'));
      globalThis.fixture.chain.publicKey=key('reader');renderBooks();await click('My reservations');await click('Confirm receipt · release 0.05 USDC');await waitFor(()=>text().includes('Completed'));
      globalThis.fixture.chain.publicKey=key('donor');renderBooks();await click('My listings');await click('Withdraw listing');await waitFor(()=>!text().includes('Priced chemistry'));
      root.render(<AcademicBounties/>);await waitFor(()=>button('Unlock at 100 students'));if(!button('Unlock at 100 students').disabled)throw Error('Teaching bounty was unlocked early');
      await click('Submit achievement');fill('textarea','My first class achievement');await click('Submit achievement');await waitFor(()=>text().includes('My first class achievement'));
      await click('Sponsor a bounty');fill('[name=title]','Graduate award');fill('[name=reward]','1');fill('[name=achievement]','first_class');fill('[name=description]','An award for graduation');await click('Publish bounty');
      await click('Review applications');await click('Verify and unlock reward');await click('Pay 1 USDC reward');await click('Check payout');await waitFor(()=>text().includes('View confirmed reward'));
      if(document.documentElement.scrollWidth>innerWidth)throw Error('Mobile layout overflows');
      document.querySelector('#result').textContent='passed';
    })().catch(error=>{document.querySelector('#result').textContent=error.stack});
  `;
  const bundle = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true,
    write: false, format: 'esm', platform: 'browser', jsx: 'automatic', define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
    plugins: [{ name: 'community-fixtures', setup(plugin) {
      plugin.onResolve({ filter: /\.\.?\// }, arguments_ => Object.hasOwn(mocks, arguments_.path) ? { path: arguments_.path, namespace: 'fixture' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, arguments_ => ({ contents: mocks[arguments_.path], loader: 'js' }));
    } }],
  });
  const css = ['src/index.css', 'src/workspace.css'].map(path => readFileSync(path, 'utf8')).join('\n');
  const page = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><main class="workspace-main" id="app"></main><output id="result"></output><script type="module" src="/app.js"></script>';
  const server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': request.url === '/app.js' ? 'application/javascript' : 'text/html' });
    response.end(request.url === '/app.js' ? bundle.outputFiles[0].text : page);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const temporaryRoot = resolve(tmpdir());
  const profile = await mkdtemp(join(temporaryRoot, 'paystud-community-browser-'));
  t.after(async () => {
    assert.equal(dirname(resolve(profile)), temporaryRoot);
    await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
  });
  const { stdout } = await promisify(execFile)(process.env.STUDY_BROWSER_EXECUTABLE, ['--headless', '--disable-gpu', '--disable-extensions',
    '--disable-background-networking', '--no-first-run', '--user-data-dir=' + profile, '--window-size=390,900',
    '--virtual-time-budget=20000', '--dump-dom', 'http://127.0.0.1:' + server.address().port],
    { windowsHide: true, timeout: 60000, maxBuffer: 2 * 1024 * 1024 });
  assert.equal(/<output id="result">([\s\S]*?)<\/output>/.exec(stdout)?.[1], 'passed');
});
