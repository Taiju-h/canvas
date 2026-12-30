const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');
const {createFixture}=require('./device-library-fixture.cjs');
test('same-account devices see latest server notes and resume failed saves without a network transition',async()=>{
 const f=createFixture(),id='1'.repeat(32),other='2'.repeat(32);
 const original=f.add({id,title:'共有するメモ',revision:1,updated_at:Date.now(),content:f.content('<p>最初の本文</p>')});
 f.add({id:other,title:'別の利用者の秘密',revision:1,updated_at:Date.now(),content:f.content('<p>別利用者</p>')},'f'.repeat(32));
 await new Promise(resolve=>f.server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+f.server.address().port+'/canvas/';
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
 const a=await browser.newContext(),b=await browser.newContext();
 const p=await a.newPage(),q=await b.newPage(),errors=[];
 for(const page of [p,q]){page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(String(error)));}
 const editor=page=>page.locator('.notes-fixed-editor[contenteditable=true]');
 const home=page=>page.getByLabel('メモのホーム',{exact:true});
 const open=async page=>{await page.goto(url);await home(page).getByText('共有するメモ',{exact:true}).click();await home(page).waitFor({state:'hidden'});await editor(page).waitFor();};
 const wait=async(fn,ms=25000)=>{const until=Date.now()+ms;while(Date.now()<until){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error('Expected server state not reached');};
 try{
   await open(p);await open(q);
   assert.match(await editor(q).innerText(),/最初の本文/);
   assert.equal(await q.getByText('別の利用者の秘密',{exact:true}).count(),0);
   f.state.failPutOnce=true;
   await editor(p).fill('A端末からの最新本文');
   await wait(()=>f.state.putFailures===1);
   assert.equal(original.revision,1);
   // No reconnect, reload or online event: idle sync must retry the server error.
   await wait(()=>original.revision===2,26000);
   assert.match(original.content.fixedNote.html,/A端末からの最新本文/);
   // Foreground event refreshes the cached document, rather than reopening old HTML.
   await q.evaluate(()=>{document.activeElement?.blur();window.dispatchEvent(new Event('focus'));});
   await q.waitForFunction(()=>document.querySelector('.notes-fixed-editor')?.textContent?.includes('A端末からの最新本文'));
   // A new record written by another client must appear in the open history window.
   await q.getByRole('button',{name:'ホームへ戻る',exact:true}).click();
   await home(q).waitFor();
   f.add({id:'3'.repeat(32),title:'他端末の新着メモ',revision:1,updated_at:Date.now(),content:f.content('<p>いつでも最新</p>')});
   await q.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await home(q).getByText('他端末の新着メモ',{exact:true}).waitFor();
   // Simulate a recent server save whose response was lost. The stable local
   // ID makes the retry idempotent instead of creating a second note.
   f.state.loseCreateResponseOnce=true;
   await home(q).getByRole('button',{name:'新しいメモ',exact:true}).click();
   await home(q).waitFor({state:'hidden'});await editor(q).waitFor();
   await wait(()=>f.state.postCount===1);
   await q.evaluate(()=>{document.activeElement?.blur();window.dispatchEvent(new Event('focus'));});
   await q.waitForFunction(()=>/^[a-f0-9]{32}$/.test(new URL(location.href).searchParams.get('d')||''),{},{timeout:25000});
   assert.equal(f.state.postCount,1);
   assert.equal(f.documents.size,4);
   // If a different account replaced the browser session, refuse the pending
   // note upload, including when an earlier save had not yet been sent.
   f.state.account='f'.repeat(32);
   await editor(q).fill('本人専用の未同期本文');
   await q.getByRole('button',{name:'保存',exact:true}).click();
   await wait(()=>f.state.accountDenials>0);
   assert.ok([...f.documents.values()].every(n=>!n.content.fixedNote.html.includes('本人専用の未同期本文')));
   assert.match(await editor(q).innerText(),/本人専用の未同期本文/);
   assert.deepEqual(errors,[]);
 }finally{await a.close();await b.close();await browser.close();f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
});
