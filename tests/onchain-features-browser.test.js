import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

test('on-chain bounty portfolio, media submission, tutor settings, description, and session ratings work on desktop and mobile', {
  skip: !process.env.STUDY_BROWSER_EXECUTABLE,
}, async t => {
  const { build } = await import('esbuild');
  const programMock = `
    export async function confirmComplete(program,offer){offer.status='completed';return 'complete-receipt'}
    export async function leaveRating(program,offer,stars){globalThis.fixture.rating=stars;offer.rated=true;return 'rating-receipt'}
    export async function createOffer(program,draft){globalThis.fixture.sessionDraft=draft;return 'offer-receipt'}
    export async function createProfile(){return 'profile-receipt'}
    export async function cancelOffer(){} export async function markDelivered(){} export async function claimAfterTimeout(){} export async function refund(){}
  `;
  const metadataMock = `export async function updateTutorName(program,name){globalThis.fixture.chain.myProfile.name=name.trim();return 'name-receipt'} export async function readServiceDescription(){return 'Calculus with worked examples and weekly practice.'}`;
  const mocks = {
    '../ChainContext.jsx': 'export function useChain(){return globalThis.fixture.chain} export const nowSec=()=>Math.floor(Date.now()/1000);',
    './ChainContext.jsx': 'export function useChain(){return globalThis.fixture.chain} export const nowSec=()=>Math.floor(Date.now()/1000);',
    '../solana/program.js': programMock, './solana/program.js': programMock,
    '../solana/tutorMetadata.js': metadataMock, './solana/tutorMetadata.js': metadataMock,
    '../SessionChatButton.jsx': 'export function SessionChatButton(){return null}',
    '../TxNotice.jsx': 'export default function TxNotice(){return null}',
    '@solana/wallet-adapter-react': 'export const useWallet=()=>({disconnect(){}});',
    '../solana/academicBounties.js': `
      import {draftPrizePlan,bountyRanking,validateScores} from './shared/bountyRanking.js';
      const fixture=()=>globalThis.fixture;
      export const BOUNTY_ESCROW_NOTICE='Bounty publication requires an escrow program upgrade.';
      export async function bountyWalletBalance(){return 20000000}
      export async function publishBountyScores(program,bounty,rows){const state=fixture().states[bounty.id];const previous=state.scoreboard?.id||null;const id='scores-'+fixture().scoreEvents.length;const record={id,kind:'bounty-scores',actor:bounty.actor,signature:id,slot:fixture().scoreEvents.length+20,blockTime:Math.floor(Date.now()/1000),value:{bountyId:bounty.id,previous,scores:validateScores(rows,state.submissions)}};fixture().scoreEvents.push(record);Object.assign(state,bountyRanking(bounty,state.submissions,fixture().scoreEvents));return id}
      export function bountyDraft(draft){if(!draft.title.trim()||!draft.description.trim()||!draft.requirement.trim())throw Error('Fill in bounty');const plan=draftPrizePlan(draft.prizes,Number(draft.maxEntries));return {...draft,prizes:plan.prizes,reward:plan.total,entryFee:draft.paid?Math.round(Number(draft.entryFee)*1e6):0,maxEntries:Number(draft.maxEntries),deadline:Date.parse(draft.deadline)/1000}}
      export async function estimateBountyWrite(){return {feeLamports:1095000,transactions:219}}
      export async function listBounties(){return [...fixture().bounties]}
      export async function bountyState(connection,bounty){return fixture().states[bounty.id]}
      export async function publishBounty(){fixture().publishApprovals++;throw Error(BOUNTY_ESCROW_NOTICE)}
      export async function joinBounty(program,bounty){const state=fixture().states[bounty.id];state.joins.push({id:'join-'+state.joins.length,actor:fixture().chain.publicKey.toBase58()});state.full=state.joins.length>=bounty.value.maxEntries;return 'join-receipt'}
      export async function payEntry(program,bounty){const state=fixture().states[bounty.id];const join=state.joins.find(row=>row.actor===fixture().chain.publicKey.toBase58());state.paid.set(join.id,{id:'paid'});return 'fee-receipt'}
      export async function submitBounty(program,bounty,draft){fixture().states[bounty.id].submissions.push({id:'submission',slot:10,actor:fixture().chain.publicKey.toBase58(),value:{...draft},signature:'submission-receipt'});return 'submission-receipt'}
    `,
  };
  const entry = `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import AcademicBounties from './src/pages/AcademicBounties.jsx';
    import SessionReview from './src/SessionReview.jsx';
    import ServiceDescription from './src/ServiceDescription.jsx';
    import Wallet from './src/pages/Wallet.jsx';
    import Teach from './src/pages/Teach.jsx';
    import {Buffer} from 'buffer';
    globalThis.Buffer=Buffer;
    const key=value=>({toBase58:()=>value,toString:()=>value,equals:other=>String(other)===value});
    const fixture=globalThis.fixture={publishApprovals:0,scoreEvents:[],bounties:[],states:{},chain:{publicKey:key('sponsor'),myProfile:{name:'Ada Sponsor'},profiles:{sponsor:{name:'Ada Sponsor'},entrant:{name:'Sam Student'}},readProgram:{provider:{connection:{}}},program:{},busy:false,offers:[],hist:[],solBal:1,tokenBal:20,escrow:0,refresh:()=>{}}};
    fixture.chain.act=async(label,amount,operation)=>operation(fixture.chain.program);
    const root=createRoot(document.querySelector('#app'));
    const renderBounties=()=>{root.render(<AcademicBounties key={String(fixture.chain.publicKey)}/>);return new Promise(resolve=>setTimeout(resolve,80))};
    const pause=()=>new Promise(resolve=>setTimeout(resolve,35));
    async function waitFor(check){for(let attempt=0;attempt<150;attempt++){if(check())return;await pause()}throw Error('Timed out. '+document.body.innerText)}
    const text=()=>document.body.innerText;
    const button=label=>[...document.querySelectorAll('button')].find(node=>node.textContent.trim()===label||node.getAttribute('aria-label')===label);
    async function click(label){await waitFor(()=>button(label)&&!button(label).disabled);button(label).click();await pause()}
    function fill(selector,value){const input=document.querySelector(selector);if(!input)throw Error('Missing field '+selector);const prototype=input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:input instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event(input instanceof HTMLSelectElement?'change':'input',{bubbles:true}))}
    async function upload(selector,name,type,bytes){const transfer=new DataTransfer();transfer.items.add(new File([bytes],name,{type}));const input=document.querySelector(selector);input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));await pause()}
    const png=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+afo0AAAAASUVORK5CYII='),letter=>letter.charCodeAt(0));
    function noOverflow(){if(document.documentElement.scrollWidth>innerWidth)throw Error('Viewport overflow '+document.documentElement.scrollWidth+' at '+innerWidth)}
    renderBounties();
    (async()=>{
      await click('Sponsor a bounty');
      if(text().includes('Unlock at 100 students')||document.querySelector('[name=achievement]'))throw Error('Static achievement controls remain');
      fill('[name=title]','Physics experiment challenge');fill('[name=description]','Create a useful interactive physics experiment.');fill('[name=requirement]','Explain your experiment and upload a demo.');fill('[name=maxEntries]','100');await pause();
      await upload('[type=file]','banner.png','image/png',png);
      await waitFor(()=>document.querySelector('img.bounty-banner'));
      await click('Add winner');fill('[aria-label="Winner selection 2"]','range');await pause();fill('[aria-label="First position 2"]','2');fill('[aria-label="Last position 2"]','10');fill('[aria-label="Prize per winner 2"]','5');await pause();
      if(!text().includes('55')||!text().includes('Add 35 USDC'))throw Error('Prize pool and wallet shortfall do not account for every winner');
      if(!button('Fund escrow & publish').disabled||fixture.publishApprovals!==0)throw Error('Unfunded bounty can be published');
      noOverflow();
      const bounty={id:'legacy-bounty',actor:'sponsor',signature:'legacy-receipt',value:{title:'Physics experiment challenge',description:'Create a useful interactive physics experiment.',requirement:'Explain your experiment and upload a demo.',reward:10000000,entryFee:250000,maxEntries:1,deadline:Math.floor(Date.now()/1000)+86400,sponsorName:'Ada Sponsor',banner:{name:'banner.png',type:'image/png',base64:btoa(String.fromCharCode(...png))}}};
      fixture.bounties.push(bounty);fixture.states[bounty.id]={joins:[],paid:new Map(),submissions:[],award:null,closed:false,full:false,scoreboard:null,reviewEndsAt:null,leaderboard:[]};
      fixture.chain.publicKey=key('entrant');fixture.chain.myProfile={name:'Sam Student'};await renderBounties();
      await waitFor(()=>document.querySelector('.bounty-tile'));document.querySelector('.bounty-tile button').click();
      await waitFor(()=>text().includes('What to submit'));
      if(!text().includes('Create a useful interactive physics experiment.')||!document.querySelector('img.bounty-banner'))throw Error('Portfolio missing sponsor content');
      await click('Join bounty');await click('Pay 0.25 USDC entry fee');await click('Submit your work');
      fill('[name=submissionDescription]','My pendulum experiment demonstrates conservation of energy.');await pause();
      await upload('[type=file]','unsafe.zip','application/zip',new TextEncoder().encode('PK archive'));
      await waitFor(()=>text().includes('Archives, documents, scripts, and executables are rejected'));
      await upload('[type=file]','demo.png','image/png',png);await waitFor(()=>document.querySelector('.attachment-previews img'));
      await click('Submit work on-chain');await waitFor(()=>text().includes('My pendulum experiment demonstrates conservation of energy.'));
      if(fixture.states[bounty.id].submissions[0].value.files.length!==1)throw Error('Submission did not store base64 files');
      if(!text().includes('1 / 1 entries'))throw Error('Entry progress missing');noOverflow();
      fixture.chain.publicKey=key('other');await renderBounties();await waitFor(()=>document.querySelector('.bounty-tile'));document.querySelector('.bounty-tile button').click();await waitFor(()=>button('All entries filled'));if(!button('All entries filled').disabled)throw Error('Full bounty remains joinable');
      fixture.chain.publicKey=key('sponsor');fixture.chain.myProfile={name:'Ada Sponsor'};await renderBounties();await waitFor(()=>document.querySelector('.bounty-tile'));document.querySelector('.bounty-tile button').click();await waitFor(()=>text().includes('Creator dashboard'));if(document.querySelector('.bounty-score-form'))throw Error('Scoring opened before the deadline');
      let clock=Date.now();const originalNow=Date.now;Date.now=()=>clock;bounty.value.deadline=Math.floor(clock/1000)-1;await click('Refresh bounties');await waitFor(()=>document.querySelector('[aria-label="Score for entrant"]'));
      fill('[aria-label="Score for entrant"]','87.5');await pause();await click('Publish scores \u00b7 start 20-hour review');await waitFor(()=>text().includes('Creator review window'));const reviewEnd=fixture.states[bounty.id].reviewEndsAt;
      clock+=60000;fill('[aria-label="Score for entrant"]','94');await pause();await click('Update on-chain scores');await waitFor(()=>fixture.states[bounty.id].scoreboard.value.scores[0].score===94);if(fixture.states[bounty.id].reviewEndsAt!==reviewEnd)throw Error('An edit extended the review window');
      document.querySelector('.bounty-disqualify input').click();await pause();fill('[aria-label="Disqualification reason for entrant"]','Copied work');await pause();await click('Update on-chain scores');await waitFor(()=>text().includes('DQ'));if(fixture.states[bounty.id].leaderboard[0].prize!==0)throw Error('Disqualified wallet keeps its prize');
      document.querySelector('.bounty-disqualify input').click();await pause();fill('[aria-label="Score for entrant"]','94');await pause();await click('Update on-chain scores');await waitFor(()=>fixture.states[bounty.id].leaderboard[0].prize===10000000);
      clock=(reviewEnd+1)*1000;await click('Refresh bounties');await waitFor(()=>text().includes('Scoring complete'));if(!document.querySelector('[aria-label="Score for entrant"]').disabled)throw Error('Final scores remain editable');noOverflow();
      Date.now=originalNow;

      root.render(<Wallet/>);await waitFor(()=>text().includes('Tutor name'));fill('[placeholder="Your tutor display name"]','Ada Calculus');await pause();await click('Save name on-chain');if(fixture.chain.myProfile.name!=='Ada Calculus')throw Error('Name update did not use on-chain action');
      root.render(<Teach/>);await waitFor(()=>text().includes('Service description'));fill('[placeholder="e.g. SN1 vs SN2 reactions"]','Calculus');fill('textarea','Calculus with worked examples and weekly practice.');await pause();await click('Post session');if(fixture.sessionDraft.description!=='Calculus with worked examples and weekly practice.')throw Error('Tutor description omitted from offer');
      fixture.chain.publicKey=key('entrant');
      const offer={address:key('session'),tutor:key('sponsor'),student:key('entrant'),status:'delivered',rated:false,price:1000000,scheduledAt:1};
      root.render(<><SessionReview offer={offer}/><ServiceDescription offer={offer}/></>);
      await click('Complete session and rate tutor');await click('5 stars');await click('Submit rating');await waitFor(()=>text().includes('Your rating is saved on-chain. Thank you!'));
      if(fixture.rating!==5)throw Error('Wrong rating recorded');await waitFor(()=>text().includes('Calculus with worked examples and weekly practice.'));noOverflow();
      Date.now=()=>clock;await renderBounties();await waitFor(()=>document.querySelector('.bounty-tile'));document.querySelector('.bounty-tile button').click();await waitFor(()=>document.querySelector('.bounty-leaderboard'));noOverflow();document.querySelector('.bounty-leaderboard').scrollIntoView();
      document.querySelector('#result').textContent='passed';parent.document.querySelector('#result').textContent='passed';
    })().catch(error=>{document.querySelector('#result').textContent=error.stack;parent.document.querySelector('#result').textContent=error.stack});
  `;
  const bundle = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, write: false,
    format: 'esm', platform: 'browser', jsx: 'automatic', define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
    plugins: [{ name: 'onchain-ui-fixtures', setup(plugin) {
      plugin.onResolve({ filter: /./ }, args => Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: 'fixture' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'js', resolveDir: process.cwd() }));
    } }],
  });
  const css = ['src/index.css', 'src/site.css', 'src/workspace.css', 'src/messaging.css', 'src/academicBounties.css'].map(path => readFileSync(path, 'utf8')).join('\n');
  const page = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><main class="workspace-main" id="app"></main><output id="result"></output><script type="module" src="/app.js"></script>';
  const server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': request.url === '/app.js' ? 'application/javascript' : 'text/html' });
    const url = new URL(request.url, 'http://localhost');
    const shell = '<!doctype html><style>html,body{margin:0;overflow:hidden}output{display:none}</style><iframe src="/fixture" style="display:block;border:0;width:' + (Number(url.searchParams.get('width')) || 1440) + 'px;height:100vh"></iframe><output id="result"></output>';
    response.end(request.url === '/app.js' ? bundle.outputFiles[0].text : url.pathname === '/fixture' ? page : shell);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const temporaryRoot = resolve(tmpdir());
  for (const [label, width] of [['desktop', 1440], ['mobile', 390]]) {
    await t.test(label, async () => {
      const profile = await mkdtemp(join(temporaryRoot, 'paystud-onchain-browser-'));
      t.after(async () => { assert.equal(dirname(resolve(profile)), temporaryRoot); await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }); });
      const args = ['--headless', '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--no-first-run', '--user-data-dir=' + profile, '--window-size=' + width + ',1080', '--virtual-time-budget=30000', '--dump-dom'];
      if (process.env.ONCHAIN_SCREENSHOT_PREFIX) args.push('--screenshot=' + process.env.ONCHAIN_SCREENSHOT_PREFIX + '-' + label + '.png');
      const { stdout } = await promisify(execFile)(process.env.STUDY_BROWSER_EXECUTABLE, [...args, 'http://127.0.0.1:' + server.address().port + '/?width=' + width], { windowsHide: true, timeout: 60000, maxBuffer: 3 * 1024 * 1024 });
      assert.equal(/<output id="result">([\s\S]*?)<\/output>/.exec(stdout)?.[1], 'passed');
    });
  }
});
