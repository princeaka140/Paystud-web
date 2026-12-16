import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

test('private inbox handles requests, chat navigation, failed sends, multiline messages and full wallet balances', {
  skip: !process.env.STUDY_BROWSER_EXECUTABLE,
}, async t => {
  const { build } = await import('esbuild');
  const entry = `
    import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import Conversations from './src/pages/Conversations.jsx';
    import ChatPage from './src/pages/ChatPage.jsx';
    import Home from './src/pages/Home.jsx';
    import Wallet from './src/pages/Wallet.jsx';
    const key=value=>({toBase58:()=>value,toString:()=>value});
    const session={user:{id:'me'}};
    const fixture=globalThis.fixture={
      auth:{session:null,walletAddress:'my-wallet',loading:false,error:'',signIn:async()=>{fixture.auth.session=session;fixture.render()}},
      chain:{publicKey:key('my-wallet'),myProfile:{name:'Student'},profiles:{'peer-wallet':{name:'Ada'},'other-wallet':{name:'Ben'}},offers:[{address:key('physics-offer'),topic:'Physics revision',student:{equals:()=>false}}],bookOffers:[],hist:[],tokenBal:'18.862846',escrow:'99999999999.999999',solBal:0.123,refresh:()=>{}},
      inbox:{threads:[{id:'physics-chat',kind:'tutor_session',referenceId:'physics-offer',otherWallet:'peer-wallet',createdAt:'2026-12-01',lastMessage:{body:'Ready for physics?',fromMe:false,createdAt:'2026-12-15T08:30:00Z'}}],requests:[
        {id:'incoming',offerAddress:'incoming-offer',otherWallet:'other-wallet',incoming:true,message:'Please help with calculus',createdAt:'2026-12-15T09:00:00Z'},
        {id:'decline',offerAddress:'decline-offer',otherWallet:'other-wallet',incoming:true,message:'Another request',createdAt:'2026-12-14T09:00:00Z'},
        {id:'outgoing',offerAddress:'outgoing-offer',otherWallet:'peer-wallet',incoming:false,message:'Can we meet tomorrow?',createdAt:'2026-12-13T09:00:00Z'}]},
      messages:[{id:'first',sender_id:'peer',body:'Ready for physics?',created_at:'2026-12-14T08:00:00Z'},{id:'second',sender_id:'me',body:'Yes! Let us start.',created_at:'2026-12-15T08:00:00Z'}],failSend:false,failInbox:false,
    };
    fixture.invoke=async body=>{
      if(body.action==='list'){if(fixture.failInbox)throw Error('Inbox offline');return structuredClone(fixture.inbox)}
      if(body.action==='accept_request'){
        fixture.inbox.requests=fixture.inbox.requests.filter(row=>row.id!==body.requestId);
        return {threadId:'accepted-chat'};
      }
      if(body.action==='decline_request'){fixture.inbox.requests=fixture.inbox.requests.filter(row=>row.id!==body.requestId);return {requestState:'declined'}}
      return {threadId:'physics-chat'};
    };
    const root=createRoot(document.querySelector('#app'));
    function App(){const [route,setRoute]=useState(null);fixture.render=()=>root.render(<App/>);fixture.route=setRoute;
      if(route?.page==='home')return <div className="workspace-main"><Home setTab={()=>{}}/></div>;
      if(route?.page==='wallet')return <div className="workspace-main"><Wallet/></div>;
      return route?<ChatPage {...route} onBack={()=>setRoute(null)} onConversations={()=>setRoute(null)}/>:<div className="workspace-main"><Conversations onOpenChat={setRoute} setTab={()=>{}}/></div>;
    }
    root.render(<App/>);
    const pause=()=>new Promise(resolve=>setTimeout(resolve,30));
    const text=()=>document.querySelector('#app').textContent;
    async function waitFor(predicate){for(let i=0;i<200;i++){if(predicate())return;await pause()}throw Error('Timed out: '+text())}
    const button=label=>[...document.querySelectorAll('button')].find(node=>node.textContent.trim()===label||node.textContent.trim().startsWith(label)||node.querySelector('.conversation-name')?.textContent.trim()===label);
    async function click(label){await waitFor(()=>button(label)&&!button(label).disabled);button(label).click();await pause()}
    function fill(selector,value){const input=document.querySelector(selector);const prototype=input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}
    function noOverflow(){if(document.documentElement.scrollWidth>innerWidth)throw Error('Viewport overflow '+innerWidth+' '+document.documentElement.scrollWidth)}
    function balanceFits(){for(const card of document.querySelectorAll('.stat')){const value=card.querySelector('.stat-value');if(value.scrollWidth>value.clientWidth+1||value.getBoundingClientRect().right>card.getBoundingClientRect().right)throw Error('Balance overflows its card: '+value.textContent)}noOverflow()}
    (async()=>{
      await click('Sign in with wallet');await waitFor(()=>text().includes('Ready for physics?'));
      if(!text().includes('Waiting for acceptance'))throw Error('Outgoing request missing');
      noOverflow();
      fill('[type=search]','physics');await pause();if(text().includes('Please help with calculus'))throw Error('Search did not filter requests');
      if(!text().includes('Physics revision'))throw Error('Search lost active chat');
      fill('[type=search]','absent');await pause();if(!text().includes('No conversations found'))throw Error('Missing search empty state');
      fill('[type=search]','');await pause();
      await click('Requests');if(document.querySelector('[aria-label="Active chats"]'))throw Error('Request filter includes active chats');
      const declineRow=[...document.querySelectorAll('.conversation-request')].find(row=>row.textContent.includes('Another request'));
      [...declineRow.querySelectorAll('button')].find(node=>node.textContent==='Decline').click();
      await waitFor(()=>!text().includes('Another request'));
      await click('Accept request');await waitFor(()=>document.querySelector('.dm-composer'));
      if(!text().includes('Ready for physics?'))throw Error('Accepted chat did not load messages');
      await click('Conversations');await waitFor(()=>text().includes('Conversations'));
      await click('Chats');await click('Ada');await waitFor(()=>document.querySelector('.dm-composer'));
      if(document.querySelectorAll('.dm-date-divider').length!==2)throw Error('Message dates missing');
      const draft='A question\\nwith two lines';fill('[aria-label="Message"]',draft);await pause();
      fixture.failSend=true;await click('Send');await waitFor(()=>text().includes('Send failed'));
      if(document.querySelector('[aria-label="Message"]').value!==draft)throw Error('Failed send lost draft');
      fixture.failSend=false;await click('Send');await waitFor(()=>[...document.querySelectorAll('.dm-message p')].some(node=>node.textContent===draft));
      if(document.querySelector('[aria-label="Message"]').value)throw Error('Successful send did not clear draft');
      if(fixture.messages.filter(row=>row.body===draft).length!==1)throw Error('Duplicate send');
      noOverflow();
      fixture.messages.push({id:'live',sender_id:'peer',body:'Live reply',created_at:'2026-12-15T10:00:00Z'});fixture.liveUpdate();await waitFor(()=>text().includes('Live reply'));
      document.documentElement.dataset.theme='dark';noOverflow();
      fixture.route({page:'home'});await waitFor(()=>text().includes('Available balance'));balanceFits();
      if(!text().includes('18.862846USDC'))throw Error('Balance lost precision');
      fixture.route({page:'wallet'});await waitFor(()=>text().includes('Network fees'));balanceFits();
      fixture.route(null);await waitFor(()=>document.querySelector('.conversation-filters'));
      fixture.failInbox=true;await click('Refresh');await waitFor(()=>text().includes('Inbox offline'));
      fixture.failInbox=false;await click('Try again');await waitFor(()=>!text().includes('Inbox offline'));
      fixture.auth.session=null;fixture.render();await waitFor(()=>text().includes('Open your private inbox'));
      if(text().includes('Ready for physics?'))throw Error('Signed-out inbox exposed old messages');
      fixture.auth.session=session;fixture.render();await waitFor(()=>text().includes('Ready for physics?'));
      await click('Chats');await click('Ada');await waitFor(()=>document.querySelector('.dm-composer'));
      document.documentElement.dataset.theme='light';noOverflow();
      document.querySelector('#result').textContent='passed';
      if(parent!==window)parent.document.querySelector('#result').textContent='passed';
    })().catch(error=>{document.querySelector('#result').textContent=error.stack;if(parent!==window)parent.document.querySelector('#result').textContent=error.stack});
  `;
  const authMock = 'export function useMessagingAuth(){return globalThis.fixture.auth}';
  const mocks = {
    '../TxNotice.jsx': 'export default function TxNotice(){return null}',
    '../SessionReview.jsx': 'export default function SessionReview(){return null}',
    '../solana/tutorMetadata.js': 'export async function updateTutorName(){return "name-receipt"}',
    '../ChainContext.jsx': 'export function useChain(){return globalThis.fixture.chain}',
    '../useMessagingAuth.js': authMock,
    './useMessagingAuth.js': authMock,
    '../privateMessaging.js': 'export function invokeSessionChat(body){return globalThis.fixture.invoke(body)} export function fetchConversations(){return globalThis.fixture.invoke({action:"list"})}',
    './privateMessaging.js': 'export function invokeSessionChat(body){return globalThis.fixture.invoke(body)} export function fetchConversations(){return globalThis.fixture.invoke({action:"list"})}',
    '@solana/wallet-adapter-react': 'export function useWallet(){return {disconnect:()=>{}}}',
    '../solana/config.js': 'export const TOKEN_SYMBOL="USDC", PAYMENT_MINT={};export const short=value=>String(value).slice(0,4)+"…"+String(value).slice(-4);export const addrUrl=value=>"/Paystud-Explorer/address/"+value;export const paystudTxPath=value=>"/Paystud-Explorer/"+value;',
    './solana/config.js': 'export const short=value=>String(value).slice(0,4)+"…"+String(value).slice(-4);',
    '../supabaseClient.js': 'export const supabaseConfigured=true;export const supabase={from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{kind:"study_partner"}})})})})};',
    './supabaseClient.js': `export const supabaseConfigured=true;
      export const supabase={from:()=>{
        const query={select:()=>query,eq:()=>query,order:()=>query,maybeSingle:async()=>({data:{kind:'study_partner'}}),limit:async()=>({data:globalThis.fixture.messages.slice().reverse()}),
          insert:row=>({select:()=>({single:async()=>{if(globalThis.fixture.failSend)return {error:{message:'Send failed'}};const sent={...row,id:'sent-'+globalThis.fixture.messages.length,sender_id:'me',created_at:'2026-12-15T09:30:00Z'};globalThis.fixture.messages.push(sent);return {data:sent}}})})};return query;
      },channel:()=>{const channel={on:(event,filter,handler)=>{globalThis.fixture.liveUpdate=handler;return channel},subscribe:()=>channel};return channel},removeChannel:()=>{}};`,
  };
  const bundle = await build({ stdin: { contents: entry, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, write: false,
    format: 'esm', platform: 'browser', jsx: 'automatic', define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'messaging-fixtures', setup(plugin) {
      plugin.onResolve({ filter: /./ }, args => Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: 'fixture' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: mocks[args.path], loader: 'js' }));
    } }],
  });
  const css = ['src/index.css', 'src/site.css', 'src/workspace.css', 'src/messaging.css'].map(path => readFileSync(path, 'utf8')).join('\n');
  const page = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="app"></div><output id="result"></output><script type="module" src="/app.js"></script>';
  const server = createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': request.url === '/app.js' ? 'application/javascript' : 'text/html' });
    const url = new URL(request.url, 'http://localhost');
    const width = Number(url.searchParams.get('width')) || 1440;
    const height = Number(url.searchParams.get('height')) || 1080;
    const shell = '<!doctype html><style>html,body{margin:0;overflow:hidden}output{display:none}</style><iframe src="/fixture" style="display:block;border:0;width:' + width + 'px;height:' + height + 'px"></iframe><output id="result"></output>';
    response.end(request.url === '/app.js' ? bundle.outputFiles[0].text : url.pathname === '/fixture' ? page : shell);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const temporaryRoot = resolve(tmpdir());
  for (const [label, size] of [['desktop', '1440,1080'], ['mobile', '390,900']]) {
    await t.test(label, async () => {
      const profile = await mkdtemp(join(temporaryRoot, 'paystud-messaging-browser-'));
      t.after(async () => {
        assert.equal(dirname(resolve(profile)), temporaryRoot);
        await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
      });
      const args = ['--headless', '--disable-gpu', '--disable-extensions', '--disable-background-networking', '--no-first-run',
        '--user-data-dir=' + profile, '--window-size=' + size, '--virtual-time-budget=20000', '--dump-dom'];
      if (process.env.MESSAGING_SCREENSHOT_PREFIX) args.push('--screenshot=' + process.env.MESSAGING_SCREENSHOT_PREFIX + '-' + label + '.png');
      const { stdout } = await promisify(execFile)(process.env.STUDY_BROWSER_EXECUTABLE, [...args, 'http://127.0.0.1:' + server.address().port + '/?width=' + size.split(',')[0] + '&height=' + size.split(',')[1]],
        { windowsHide: true, timeout: 60000, maxBuffer: 3 * 1024 * 1024 });
      assert.equal(/<output id="result">([\s\S]*?)<\/output>/.exec(stdout)?.[1], 'passed');
    });
  }
});