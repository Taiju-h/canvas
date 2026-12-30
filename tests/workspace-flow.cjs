const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');
(async()=>{
 const ids=['1'.repeat(32),'2'.repeat(32),'3'.repeat(32)];let counter=10,available=true,workspaceRevision=1;const trace=[];
 let categories=['仕事 / 開発 / KaeruNote','仕事 / 開発 / KaeruNote / 子','空カテゴリ'];
 const blank=(category,html)=>({version:1,items:[],layers:[{id:'drawing',name:'描画 1',visible:true,locked:false}],grid:'none',snap:false,blocks:[],paintStrokes:[],attachments:[],fixedNote:{html,visible:true,locked:false},note:{category,tags:[]}});
 const images=new Map(),files=new Map();
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64');
 const documents=new Map(ids.map((id,i)=>[id,{id,title:['既存ノートA','既存ノートB','子カテゴリのノート'][i],revision:3,updated_at:100-i,content:blank(i===2?categories[1]:categories[0],'<p>元の本文'+i+'</p>')} ]));
 const oldImported=documents.get(ids[1]).content;delete oldImported.fixedNote;
 oldImported.note={...oldImported.note,sourceId:'old-jex-fixture',sourceMarkdown:'取り込み前の古い本文',importState:'complete',tags:['元のタグ']};
 oldImported.blocks=[{id:'old-jex-body',x:80,y:80,w:660,h:240,html:'<p>元の本文1</p><p><strong>取り込み後に編集した本文</strong></p><ruby>字<rt>じ</rt></ruby><img src="data:image/png;base64,'+png.toString('base64')+'">'}];
 oldImported.attachments=[{id:'old-original',name:'原本.pdf',mime:'application/pdf',size:12}];
 const json=(res,data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const chunks=[];if(req.method==='POST'||req.method==='PUT')for await(const chunk of req)chunks.push(chunk);const bytes=Buffer.concat(chunks),body=bytes.toString();
  const payload=body.startsWith('{')?JSON.parse(body):{};
  if(url.pathname==='/__fixture/control'){
   if('available' in payload)available=payload.available;
   if(payload.moveRemote){const r=documents.get(ids[0]);r.content.note.category='他端末';r.revision++;categories.push('他端末');workspaceRevision++;}
   return json(res,{categories,documents:[...documents.values()]});
  }
  if(url.pathname==='/canvas/api.php'){
   if(!available)return json(res,{error:'テスト用の通信停止'},503);
   const api=url.searchParams.get('path');if(api==='/api/note-workspace'||api==='/api/notes-index')trace.push({at:Date.now(),method:req.method,api,workspaceRevision,payload,categories:[...categories],notes:[...documents.values()].map(n=>({id:n.id,category:n.content.note.category,revision:n.revision}))});
   if(api==='/api/session')return json(res,{authenticated:true,accountId:'workspace-fixture',csrfToken:'fixture'});
   if(api==='/api/notes-index')return json(res,{documents:[...documents.values()].map(({content,...n})=>({...n,note:content.note,excerpt:content.fixedNote?.html||content.blocks?.map(b=>b.html).join(' ')||'',searchText:content.fixedNote?.html||content.blocks?.map(b=>b.html).join(' ')||''})),hasMore:false,nextOffset:documents.size});
   if(api==='/api/note-workspace'){
    if(req.method==='POST'){
     if(payload.revision!==workspaceRevision)return json(res,{error:'分類更新の競合'},409);
     for(const u of payload.updates||[])if(documents.get(u.id)?.revision!==u.revision)return json(res,{error:'ノート更新の競合'},409);
     const changed=[];for(const u of payload.updates||[]){const r=documents.get(u.id);r.content.note={...r.content.note,category:u.category,tags:u.tags};r.revision++;r.updated_at=Date.now();changed.push({id:r.id,revision:r.revision,updated_at:r.updated_at,note:r.content.note});}
     categories=payload.categories;workspaceRevision++;return json(res,{categories,revision:workspaceRevision,changed});
    }return json(res,{categories,revision:workspaceRevision});
   }
   if(api==='/api/documents'&&req.method==='POST'){const id=(counter++).toString(16).padStart(32,'0');documents.set(id,{id,title:payload.title,content:payload.content,revision:1,updated_at:Date.now()});return json(res,{id,revision:1});}
   const fileMatch=/^\/api\/documents\/([a-f0-9]{32})\/files\/([a-z0-9-]+)$/.exec(api||'');
   if(fileMatch){const key=fileMatch[1]+'/'+fileMatch[2];if(req.method==='POST'){const offset=Number(/name="offset"\r\n\r\n(\d+)/.exec(body)?.[1]||0),start=bytes.indexOf(Buffer.from('\r\n\r\n'))+4,end=bytes.indexOf(Buffer.from('\r\n--'),start),data=bytes.subarray(start,end);files.set(key,Buffer.concat([offset?files.get(key)||Buffer.alloc(0):Buffer.alloc(0),data]));return json(res,{nextOffset:offset+data.length});}res.writeHead(200,{'Content-Type':'application/pdf'});res.end(files.get(key)||Buffer.alloc(0));return;}
   const imageMatch=/^\/api\/documents\/([a-f0-9]{32})\/images(?:\/([a-f0-9]{32}))?$/.exec(api||'');
   if(imageMatch){if(req.method==='POST'){const id=(counter++).toString(16).padStart(32,'0');const start=bytes.indexOf(Buffer.from('\r\n\r\n'))+4,end=bytes.indexOf(Buffer.from('\r\n--'),start);images.set(id,end>start?bytes.subarray(start,end):png);return json(res,{imageId:id});}res.writeHead(200,{'Content-Type':'image/png'});res.end(images.get(imageMatch[2])||png);return;}
   const match=/^\/api\/documents\/([a-f0-9]{32})$/.exec(api||'');
   if(match){const r=documents.get(match[1]);if(!r)return json(res,{error:'not found'},404);if(req.method==='PUT'){if(payload.revision!==r.revision)return json(res,{error:'revision conflict'},409);r.content=payload.content;r.title=payload.title;r.revision++;r.updated_at=Date.now();return json(res,{id:r.id,revision:r.revision});}return json(res,r);}
   return json(res,{configured:false,documents:[]});
  }
  if(url.pathname==='/canvas/build-version.json'&&url.searchParams.has('check'))return json(res,{commit:'2222222',commitTime:9999999999,buildId:'remote-fixture'});
  const relative=url.pathname.startsWith('/canvas/')?url.pathname.slice(8):url.pathname.slice(1);
  const file=path.resolve('public/canvas',relative||'index.html');
  if(!file.startsWith(path.resolve('public/canvas')+'/')){res.writeHead(403);res.end();return;}
  try{const data=fs.readFileSync(file);res.writeHead(200,{'Content-Type':(file.endsWith('.js')||file.endsWith('.mjs'))?'application/javascript':file.endsWith('.css')?'text/css':file.endsWith('.json')?'application/json':file.endsWith('.svg')?'image/svg+xml':file.endsWith('.wasm')?'application/wasm':'text/html','Cache-Control':'no-cache'});res.end(data);}catch{res.writeHead(404);res.end();}
 });await new Promise(resolve=>server.listen(5187,'127.0.0.1',resolve));
 let browser,lastPage;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:1280,height:950}});const page=await context.newPage();lastPage=page;page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.addInitScript(()=>{localStorage.setItem('kn-category-browsing:workspace-fixture','open');localStorage.setItem('kn-sidebar-autoclose','on');window.fixtureClipboard='';Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{if(window.failFixtureClipboard)throw new Error('fixture permission denied');window.fixtureClipboard=text;},readText:async()=>window.fixtureClipboard}});}); // Retired preference must not restore the overlay.
  await page.goto('http://127.0.0.1:5187/canvas/');await page.getByLabel('メモのタイトル',{exact:true}).waitFor();await page.waitForFunction(()=>document.querySelector('[aria-label="メモのタイトル"]').value==='既存ノートA');
  assert.equal(await page.locator('.notes-category-browser').count(),0,'startup keeps the chooser within the sidebar');
  const inlineList=await page.locator('.notes-list').boundingBox(),inlineSidebar=await page.locator('.notes-sidebar').boundingBox();
  assert.ok(inlineList.x>=inlineSidebar.x&&inlineList.x+inlineList.width<=inlineSidebar.x+inlineSidebar.width+1,'normal Note list fits within the left menu');
  const initialNoteId=new URL(page.url()).searchParams.get('d'),initialBody=await page.locator('.notes-fixed-editor').innerHTML();
  const sidebarToggle=page.locator('.notes-sidebar-toggle'),sidebarToggleBounds=await sidebarToggle.boundingBox();
  await page.locator('.notes-sidebar').getByRole('tab',{name:'フォルダ',exact:true}).click();
  await page.getByRole('group',{name:'フォルダで絞り込み'}).getByTitle('仕事',{exact:true}).click();
  assert.equal(await page.locator('.notes-category-browser').count(),0,'filtering by a horizontal tab does not cover the editor');
  await page.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).click();
  await page.getByRole('region',{name:'選択フォルダのNote一覧'}).waitFor();
  assert.ok((await page.locator('.notes-category-browser').boundingBox()).width>inlineSidebar.width,'explicit hierarchy view expands its sheets to the right');
  assert.equal(new URL(page.url()).searchParams.get('d'),initialNoteId,'choosing a folder leaves the editing Note open');
  assert.equal(await page.locator('.notes-fixed-editor').innerHTML(),initialBody);
  await page.getByTitle('最上位のカテゴリを表示',{exact:true}).click();
  await page.getByRole('button',{name:'カテゴリ選択を閉じる',exact:true}).click();
  const sidebarResize=page.getByRole('separator',{name:'ファイルメニューの幅',exact:true});
  const initialEditorWidth=(await page.locator('.notes-editor').boundingBox()).width;
  let resizeBounds=await sidebarResize.boundingBox();
  await page.mouse.move(resizeBounds.x+resizeBounds.width/2,resizeBounds.y+100);await page.mouse.down();await page.mouse.move(resizeBounds.x+resizeBounds.width/2+130,resizeBounds.y+100,{steps:8});await page.mouse.up();
  assert.equal(Math.round((await page.locator('.notes-sidebar').boundingBox()).width),Math.round(inlineSidebar.width+130));
  assert.equal(Math.round((await page.locator('.notes-editor').boundingBox()).width),Math.round(initialEditorWidth-130),'file menu width changes the available editor width');
  assert.deepEqual(await sidebarToggle.boundingBox(),sidebarToggleBounds,'resizing the sidebar leaves its toggle in the same place');
  assert.equal(new URL(page.url()).searchParams.get('d'),initialNoteId);assert.equal(await page.locator('.notes-fixed-editor').innerHTML(),initialBody,'resizing preserves the open Note body');
  await page.reload();await page.waitForFunction(()=>document.querySelector('[aria-label="メモのタイトル"]')?.value==='既存ノートA');await page.locator('.notes-fixed-editor').waitFor();
  assert.equal(Math.round((await page.locator('.notes-sidebar').boundingBox()).width),Math.round(inlineSidebar.width+130),'file menu width survives reload');
  await sidebarResize.focus();await page.keyboard.press('ArrowLeft');assert.equal(Number(await sidebarResize.getAttribute('aria-valuenow')),Math.round(inlineSidebar.width+114));
  await page.keyboard.press('Home');assert.equal(await sidebarResize.getAttribute('aria-valuenow'),await sidebarResize.getAttribute('aria-valuemin'));
  await page.keyboard.press('End');assert.equal(await sidebarResize.getAttribute('aria-valuenow'),await sidebarResize.getAttribute('aria-valuemax'));
  await sidebarResize.dblclick({position:{x:6,y:100}});assert.equal(Math.round((await page.locator('.notes-sidebar').boundingBox()).width),Math.round(inlineSidebar.width),'double click restores the default width');
  await page.screenshot({path:'/tmp/kaeru-workspace-compact-sidebar.png'});
  await page.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).click();await page.locator('.notes-category-browser').waitFor();
  const rootBrowser=await page.locator('.notes-category-browser').boundingBox();
  assert.ok(rootBrowser.width<=inlineSidebar.width,'the first folder view stays inside the sidebar');
  await sidebarResize.focus();await page.keyboard.press('ArrowRight');await page.waitForFunction(()=>Math.abs(document.querySelector('.notes-category-browser').getBoundingClientRect().width-document.querySelector('.notes-category-tree').getBoundingClientRect().width)<2);
  assert.ok((await page.locator('.notes-category-browser').boundingBox()).width>rootBrowser.width,'open folder chooser follows the resized sidebar anchor');
  await page.keyboard.press('Enter');
  assert.equal(await page.getByRole('region',{name:'選択フォルダのNote一覧'}).count(),0,'files appear only after choosing a folder');
  await page.getByTitle('ノートレイヤー',{exact:true}).click();
  assert.equal(await page.locator('.notes-category-browser').count(),0,'the Note tool itself folds the category chooser');
  assert.equal(await page.locator('.notes-sidebar').count(),1,'the Note tool keeps the manual Note list');
  assert.equal(new URL(page.url()).searchParams.get('d'),initialNoteId,'returning to the Note tool keeps the selected document');
  await page.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).click();
  await page.getByRole('button',{name:'カテゴリ選択を閉じる',exact:true}).click();
  assert.equal(await page.locator('.notes-category-browser').count(),0,'manual close releases the borrowed workspace without selecting a Note');
  assert.equal(await page.locator('.notes-sidebar').count(),1);
  await page.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).click();await page.keyboard.press('Escape');
  assert.equal(await page.locator('.notes-category-browser').count(),0,'Escape folds the chooser');
  await page.waitForFunction(()=>document.activeElement?.classList.contains('notes-category-open'));
  assert.ok(await page.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).evaluate(n=>n===document.activeElement),'Escape restores focus to the chooser trigger');
  await page.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).click();await page.getByLabel('メモのタイトル',{exact:true}).click();
  assert.equal(await page.locator('.notes-category-browser').count(),1,'working outside the chooser must not suddenly close it');
  assert.equal(new URL(page.url()).searchParams.get('d'),initialNoteId);assert.equal(await page.locator('.notes-fixed-editor').innerHTML(),initialBody);
  // Manual is the default even when this device saved the old automatic ON setting.
  const widths=[];
  for(const path of ['仕事','仕事 / 開発','仕事 / 開発 / KaeruNote']){
    const row=page.locator('[data-category-path='+JSON.stringify(path)+']');await row.scrollIntoViewIfNeeded();const bounds=await row.boundingBox();await page.mouse.move(bounds.x+8,bounds.y+bounds.height/2);await page.waitForTimeout(240);await row.click({position:{x:8,y:bounds.height/2}});await page.mouse.move(1250,20);
    widths.push((await page.locator('.notes-category-browser').boundingBox()).width);
  }
  assert.ok(widths[0]>rootBrowser.width&&widths[1]>widths[0]&&widths[2]>widths[1],'each selected folder grows the overlapping sheets to the right');
  await page.getByRole('region',{name:'選択フォルダのNote一覧'}).locator('.notes-list-item').filter({hasText:'既存ノートB'}).click();
  await page.waitForFunction(()=>document.querySelector('[aria-label="メモのタイトル"]').value==='既存ノートB');
  await page.locator('.notes-category-browser').waitFor({state:'detached'});
  assert.equal(await page.locator('.notes-sidebar').count(),1,'opening a Note folds only the chooser when sidebar auto-close is off');
  assert.ok((await page.locator('.notes-fixed-editor').innerHTML()).includes('取り込み後に編集した本文'),'old JEX body loads into the Note layer using the edited HTML');
  assert.equal(await page.locator('.note-content').count(),0,'the old body is not displayed again in a movable text box');
  assert.equal(await page.locator('.notes-fixed-editor ruby').count(),1);assert.equal(await page.locator('.notes-fixed-editor img').count(),1);
  const folderTrail=page.getByRole('group',{name:'フォルダの階層'});
  assert.equal(await folderTrail.getByTitle('仕事 / 開発 / KaeruNote',{exact:true}).getAttribute('aria-pressed'),'true','the directory breadcrumb remains accessible after choosing a Note');
  await page.screenshot({path:'/tmp/kaeru-workspace-legacy-note-inline.png'});
  await folderTrail.getByTitle('仕事 / 開発',{exact:true}).click();
  assert.equal(await page.locator('.notes-category-browser').count(),0,'horizontal parent tab keeps the editor visible');
  assert.equal(await page.getByLabel('メモのタイトル',{exact:true}).inputValue(),'既存ノートB','parent-folder navigation does not change the editing Note');
  const inlineNotes=page.getByRole('region',{name:'左メニューのNote一覧'});
  await inlineNotes.locator('.notes-list-item').filter({hasText:'既存ノートA'}).click();await page.waitForFunction(()=>document.querySelector('[aria-label="メモのタイトル"]').value==='既存ノートA');
  await inlineNotes.locator('.notes-list-item').filter({hasText:'既存ノートB'}).click();await page.waitForFunction(()=>document.querySelector('[aria-label="メモのタイトル"]').value==='既存ノートB');
  assert.equal(await page.locator('.notes-category-browser').count(),0,'the inline list switches Notes without expanding over the workspace');
  await page.waitForFunction(()=>document.activeElement?.classList.contains('notes-fixed-editor'));
  await page.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).click();
  await page.getByRole('region',{name:'選択フォルダのNote一覧'}).locator('.notes-list-item').filter({hasText:'既存ノートB'}).click();
  await page.locator('.notes-category-browser').waitFor({state:'detached'});
  assert.equal(await page.locator('.notes-sidebar').count(),1,'reselecting the active Note also folds only the chooser');
  assert.equal(await page.getByLabel('メモのタイトル',{exact:true}).inputValue(),'既存ノートB');
  assert.equal(documents.get(ids[1]).content.fixedNote,undefined,'reading and switching old Notes does not rewrite the server body before an actual edit');
  await page.getByLabel('メモメニュー',{exact:true}).click();
  const togglePoint={x:sidebarToggleBounds.x+sidebarToggleBounds.width/2,y:sidebarToggleBounds.y+sidebarToggleBounds.height/2};
  await page.mouse.click(togglePoint.x,togglePoint.y);assert.equal(await page.locator('.notes-sidebar').count(),0);
  assert.equal(await sidebarToggle.getAttribute('aria-label'),'メモ一覧を開く');assert.equal(await sidebarToggle.getAttribute('aria-expanded'),'false');
  assert.deepEqual(await sidebarToggle.boundingBox(),sidebarToggleBounds,'closing keeps the reopen target at the same coordinates');
  await page.mouse.click(togglePoint.x,togglePoint.y);assert.equal(await page.locator('.notes-sidebar').count(),1);
  assert.equal(await sidebarToggle.getAttribute('aria-label'),'メモ一覧を閉じる');assert.equal(await sidebarToggle.getAttribute('aria-expanded'),'true');
  assert.deepEqual(await sidebarToggle.boundingBox(),sidebarToggleBounds,'the same stationary click closes and reopens the list');
  assert.equal(await page.locator('.notes-sidebar-menu').count(),0,'reopening the sidebar does not restore a stale popup');assert.equal(await page.locator('.notes-category-browser').count(),0);
  const popup=page.getByRole('menu',{name:'作業メニュー',exact:true}),editor=page.locator('.notes-fixed-editor');
  const selectText=async()=>editor.evaluate(el=>{el.focus();const range=document.createRange();range.selectNodeContents(el);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);});
  const rightText=async()=>{await selectText();await editor.click({button:'right',position:{x:35,y:35}});await popup.waitFor();};
  await editor.fill('右クリックの文字選択');await rightText();
  await popup.getByRole('menuitem',{name:'コピー',exact:true}).click();await page.waitForFunction(()=>window.fixtureClipboard==='右クリックの文字選択');
  await page.evaluate(()=>window.failFixtureClipboard=true);await rightText();await popup.getByRole('menuitem',{name:'切り取り',exact:true}).click();
  await page.getByText(/クリップボードを利用できません/).waitFor();assert.equal(await editor.innerText(),'右クリックの文字選択','rejected clipboard cut must preserve local text');
  await page.evaluate(()=>window.failFixtureClipboard=false);await page.getByLabel('通知を閉じる',{exact:true}).click();
  await rightText();await popup.getByRole('menuitem',{name:'太字',exact:true}).click();assert.ok(await editor.locator('b,strong').count(),'formatting applies to the selection saved before menu focus');
  await page.evaluate(()=>window.fixtureClipboard='ポップアップから貼り付け');await rightText();await popup.getByRole('menuitem',{name:'貼り付け',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.notes-fixed-editor').textContent==='ポップアップから貼り付け');
  await rightText();await popup.getByRole('menuitem',{name:'切り取り',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.notes-fixed-editor').textContent);
  assert.equal(await page.evaluate(()=>window.fixtureClipboard),'ポップアップから貼り付け');
  await editor.click({button:'right',position:{x:35,y:35}});await popup.getByRole('menuitem',{name:'貼り付け',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.notes-fixed-editor').textContent==='ポップアップから貼り付け');
  await editor.click({button:'right',position:{x:35,y:35}});await popup.getByRole('menuitem',{name:'Noteの詳細を表示',exact:true}).click();assert.equal(await page.getByRole('region',{name:'ノート詳細ツール'}).count(),1);
  await editor.click({button:'right',position:{x:35,y:35}});await popup.getByRole('menuitem',{name:'Noteの詳細を閉じる',exact:true}).click();
  await editor.click({button:'right',position:{x:35,y:35}});await popup.getByRole('menuitem',{name:'左メニューを隠す',exact:true}).click();assert.equal(await page.locator('.notes-sidebar').count(),0);
  await editor.click({button:'right',position:{x:35,y:35}});await popup.getByRole('menuitem',{name:'カテゴリ・Noteを選ぶ',exact:true}).click();assert.equal(await page.locator('.notes-category-browser').count(),1);
  const prevented=await page.locator('.notes-header input').evaluate(el=>{const event=new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:450,clientY:28,button:2});el.dispatchEvent(event);return event.defaultPrevented;});assert.ok(prevented,'native browser context menu is replaced');
  await popup.waitFor();await page.keyboard.press('End');assert.ok(await popup.getByRole('menuitem').last().evaluate(n=>n===document.activeElement));await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');assert.ok(await popup.getByRole('menuitem').nth(1).evaluate(n=>n===document.activeElement));
  await page.keyboard.press('Escape');assert.equal(await popup.count(),0);assert.equal(await page.locator('.notes-category-browser').count(),1,'dismissing the context popup does not dismiss navigation');
  await page.getByRole('button',{name:'カテゴリ選択を閉じる',exact:true}).click();
  await page.getByTitle('キャンバスレイヤー',{exact:true}).click();
  const strokesBefore=await page.locator('.notes-ink [data-stroke]').count();
  const stageBounds=await page.locator('.notes-stage-center').boundingBox();await page.mouse.click(stageBounds.x+100,stageBounds.y+150,{button:'right'});await popup.waitFor();
  assert.equal(await page.locator('.notes-ink [data-stroke]').count(),strokesBefore,'right-click in pen mode must not draw a stroke');
  await popup.getByRole('menuitem',{name:'Canvasの詳細を表示',exact:true}).click();assert.equal(await page.getByRole('region',{name:'Canvas詳細ツール'}).count(),1);
  await page.mouse.click(1274,943,{button:'right'});await popup.waitFor();const popupBounds=await popup.boundingBox();
  assert.ok(popupBounds.x>=0&&popupBounds.y>=0&&popupBounds.x+popupBounds.width<=1280&&popupBounds.y+popupBounds.height<=950,'context popup stays within the viewport near bottom/right edges');
  await page.screenshot({path:'/tmp/kaeru-workspace-context-menu.png'});await page.keyboard.press('Escape');
  await page.getByLabel('Canvasの詳細',{exact:true}).click();assert.equal(await page.getByRole('region',{name:'Canvas詳細ツール'}).count(),0); // Leave the later detail-opening test at its original starting state.
  await page.getByTitle('ノートレイヤー',{exact:true}).click();await page.locator('.notes-list-item').filter({hasText:'既存ノートA'}).click();await page.waitForFunction(()=>document.querySelector('[aria-label="メモのタイトル"]').value==='既存ノートA');
  // Automatic closing is still available only after an explicit opt-in.
  await page.getByLabel('環境設定と書き出し',{exact:true}).click();
  await page.getByLabel('Noteを開く・新規作成したら左のメニューを自動で閉じる',{exact:true}).check();
  await page.getByLabel('環境設定と書き出し',{exact:true}).click();
  const pick=async category=>{if(!await page.locator('.notes-category-browser').count()){await page.locator('.notes-sidebar').getByRole('tab',{name:'フォルダ',exact:true}).click();await page.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).click();}const row=page.locator('[data-category-path='+JSON.stringify(category)+']');if(!await row.count())await page.locator('.notes-category-breadcrumb button[title='+JSON.stringify(category)+']').click();else {await row.scrollIntoViewIfNeeded();const b=await row.boundingBox();await page.mouse.move(b.x+8,b.y+b.height/2);await page.waitForTimeout(240);await row.click();}await page.mouse.move(900,40);};
  for(const category of ['仕事','仕事 / 開発','仕事 / 開発 / KaeruNote']){await pick(category);assert.equal(await page.locator('.notes-sidebar').count(),1,'category must not close sidebar');}
  const chooser=page.locator('.notes-category-browser'),filePane=page.getByRole('region',{name:'選択フォルダのNote一覧'});
  const folders=await page.locator('.notes-category-cascade-stage').boundingBox(),files=await filePane.boundingBox();
  assert.ok(files.x>folders.x&&files.x<folders.x+folders.width&&files.width>=400,'Note sheet overlaps folders while leaving readable files');
  await pick('仕事 / 開発 / KaeruNote / 子');await filePane.getByRole('heading',{name:'子',exact:true}).waitFor();
  assert.equal(await filePane.locator('.notes-list-item').count(),1);assert.ok(await filePane.innerText().then(t=>t.includes('子カテゴリのノート')));
  const createBounds=await filePane.getByRole('button',{name:'＋ このカテゴリに新規ノート',exact:true}).boundingBox(),chooserBounds=await chooser.boundingBox();
  assert.ok(createBounds.x>=files.x&&createBounds.x+createBounds.width<=chooserBounds.x+chooserBounds.width&&createBounds.y+createBounds.height<=chooserBounds.y+chooserBounds.height,'new Note is visible in the same chooser');
  await page.screenshot({path:'/tmp/kaeru-workspace-folder-picker.png'});
  const parentPane=await page.locator('.notes-category-multi-pane').nth(1).boundingBox();
  await page.mouse.move(parentPane.x+5,parentPane.y+65);await page.waitForTimeout(240);
  assert.equal(await filePane.locator('.notes-list-item').count(),1,'parent preview preserves the selected folder files');
  const raisedParent=await page.locator('.notes-category-multi-pane').nth(1).boundingBox();
  assert.ok(raisedParent.x+raisedParent.width>files.x+files.width*.7,'second folder sheet reaches across the third sheet and files');
  assert.ok(raisedParent.width>folders.width*.65,'raised parent has room for readable folder names');
  assert.ok(await page.locator('.notes-category-multi-pane').nth(1).evaluate(n=>getComputedStyle(n).backgroundColor==='rgb(250, 246, 237)'),'folder uses the warm app palette');
  await page.screenshot({path:'/tmp/kaeru-workspace-folder-parent.png'});
  const fileEdge=await filePane.boundingBox();
  await page.mouse.move(fileEdge.x+fileEdge.width-12,fileEdge.y+65);await page.waitForTimeout(240);
  assert.ok(await page.locator('.notes-category-files-layer').evaluate(n=>n.classList.contains('is-front')),'right edge restores the files');
  assert.equal(await filePane.locator('.notes-list-item').count(),1);
  await page.screenshot({path:'/tmp/kaeru-workspace-folder-files-restored.png'});
  await filePane.locator('.notes-list-item').filter({hasText:'子カテゴリのノート'}).click();
  await page.waitForFunction(()=>document.querySelector('[aria-label="メモのタイトル"]').value==='子カテゴリのノート'&&!document.querySelector('.notes-sidebar'));
  await page.getByLabel('メモ一覧を開く',{exact:true}).click();
  assert.equal(await page.locator('.notes-category-browser').count(),0,'opening the left menu again does not expand the chooser');
  await page.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).click();
  const reopenedParent=await page.locator('.notes-category-multi-pane').nth(1).boundingBox();await page.mouse.move(reopenedParent.x+5,reopenedParent.y+65);await page.waitForTimeout(240);
  await pick('仕事 / 開発 / KaeruNote');
  await filePane.locator('.notes-list-item').filter({hasText:'既存ノートA'}).click();await page.waitForFunction(()=>document.querySelector('[aria-label="メモのタイトル"]').value==='既存ノートA'&&!document.querySelector('.notes-sidebar'));
  await page.getByLabel('メモ一覧を開く',{exact:true}).click();
  assert.equal(await page.locator('.notes-list-item').count(),3);
  await page.getByLabel('子カテゴリを含める',{exact:true}).uncheck();assert.equal(await page.locator('.notes-list-item').count(),2);
  await page.locator('.notes-fixed-editor').fill('切り替え前の日本語本文');
  await page.locator('.notes-list-item').filter({hasText:'既存ノートB'}).click();await page.waitForFunction(()=>!document.querySelector('.notes-sidebar'));
  await page.getByLabel('メモ一覧を開く',{exact:true}).click();await page.locator('.notes-list-item').filter({hasText:'既存ノートA'}).click();await page.waitForFunction(()=>document.querySelector('.notes-fixed-editor').textContent.includes('切り替え前'));
  await page.getByLabel('ノートの詳細',{exact:true}).click();assert.equal(await page.getByRole('region',{name:'ノート詳細ツール'}).count(),1);
  assert.equal(await page.locator('.notes-toolbar .notes-advanced-format').count(),0,'advanced tools are outside basic ribbon');
  await page.locator('.notes-fixed-editor').fill('書式選択を維持');await page.locator('.notes-fixed-editor').evaluate(el=>{el.focus();const r=document.createRange();r.selectNodeContents(el);const selection=getSelection();selection.removeAllRanges();selection.addRange(r);});
  await page.getByLabel('ノートの詳細',{exact:true}).click();await page.getByLabel('ノートの詳細',{exact:true}).click();assert.equal(await page.evaluate(()=>getSelection().toString()),'書式選択を維持');
  await page.getByTitle('上付き',{exact:true}).click();assert.ok(await page.locator('.notes-fixed-editor sup,.notes-fixed-editor [style*="super"]').count(),await page.locator('.notes-fixed-editor').innerHTML());
  const fontBefore=await page.locator('.notes-fixed-editor').evaluate(el=>getComputedStyle(el).fontSize);
  await page.locator('.notes-scroll').evaluate(el=>el.scrollTop=120);
  const noteTop=await page.locator('.notes-fixed-editor').boundingBox(),canvasTop=await page.locator('.notes-plane').boundingBox();
  assert.ok(Math.abs(noteTop.y-canvasTop.y)<1,'Note and Canvas share vertical scrolling');
  await page.getByTitle('キャンバスレイヤー',{exact:true}).click();await page.getByLabel('Canvasの詳細',{exact:true}).click();assert.equal(await page.getByRole('region',{name:'Canvas詳細ツール'}).count(),1);
  await page.getByLabel('グリッド種類').selectOption('square');await page.getByLabel('グリッド間隔').fill('40');assert.ok((await page.locator('.notes-plane').getAttribute('style')).includes('40px 40px'));
  await page.getByLabel('レイヤー不透明度').fill('60');
  await page.getByRole('button',{name:'プロパティ',exact:true}).click();await page.getByLabel('レイヤー名',{exact:true}).fill('描画プロパティ検証');await page.getByLabel('プロパティの不透明度',{exact:true}).fill('45');
  assert.equal(await page.getByLabel('プロパティの不透明度').inputValue(),'45');
  const imageChooser=page.waitForEvent('filechooser');await page.getByRole('button',{name:'画像読み込み',exact:true}).click();await(await imageChooser).setFiles({name:'fixture.png',mimeType:'image/png',buffer:png});
  await page.getByRole('button',{name:'画像読み込み',exact:true}).waitFor({state:'visible'});await page.waitForTimeout(1000);
  await page.getByLabel('レイヤープロパティを閉じる',{exact:true}).click();
  // Canvas zoom changes only the plane; Note typography and viewport width stay fixed.
  await page.getByLabel('ズーム倍率',{exact:true}).selectOption('200');assert.equal(await page.locator('.notes-fixed-editor').evaluate(el=>getComputedStyle(el).fontSize),fontBefore);
  await page.getByLabel('ズーム倍率',{exact:true}).selectOption('100');

  await page.getByLabel('メモ一覧を開く',{exact:true}).click();await page.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).click();await page.getByTitle('最上位のカテゴリを表示',{exact:true}).click();await pick('空カテゴリ');assert.equal(await page.locator('.notes-list-item').count(),0);
  await page.getByRole('region',{name:'選択フォルダのNote一覧'}).getByText('このフォルダにはNoteがありません。',{exact:true}).waitFor();
  await page.screenshot({path:'/tmp/kaeru-workspace-empty-folder.png'});
  await page.waitForFunction(()=>navigator.serviceWorker.controller);await context.setOffline(true);await page.getByRole('button',{name:'＋ このカテゴリに新規ノート',exact:true}).click();await page.waitForFunction(()=>document.activeElement?.classList.contains('notes-fixed-editor'));
  await page.locator('.notes-fixed-editor').fill('オフライン新規本文');await page.waitForTimeout(900);
  assert.equal(await page.locator('.notes-sidebar').count(),0);
  const cached=await page.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.open('canvas-offline-v1',2);r.onsuccess=()=>{const tx=r.result.transaction('documents');const q=tx.objectStore('documents').getAll();q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);};}));
  assert.ok(cached.some(n=>n.content.note.category==='空カテゴリ'&&n.content.fixedNote.html.includes('オフライン新規本文')));
  // An offline restart uses the service worker's cached shell and IndexedDB draft.
  await page.waitForFunction(()=>navigator.serviceWorker.controller);await page.reload();await page.waitForFunction(()=>document.querySelector('.notes-fixed-editor')?.textContent.includes('オフライン新規本文'));
  assert.equal(await page.locator('.notes-category-browser').count(),0,'restarting a selected Note does not reopen a chooser over the editor');
  assert.equal(await page.getByLabel('ノートの詳細').getAttribute('aria-expanded'),'true');
  await page.getByRole('button',{name:'プロパティ',exact:true}).click();
  const textChooser=page.waitForEvent('filechooser');await page.getByRole('button',{name:'テキスト読み込み（TXT／MD）',exact:true}).click();await(await textChooser).setFiles({name:'日本語.txt',mimeType:'text/plain',buffer:Buffer.from('読み込んだ日本語テキスト\n次の行')});
  await page.waitForFunction(()=>document.querySelector('.notes-fixed-editor').textContent.includes('読み込んだ日本語テキスト'));
  const txtDownload=page.waitForEvent('download');await page.getByRole('button',{name:'TXT',exact:true}).click();const textFile=await(await txtDownload).path();assert.ok(fs.readFileSync(textFile,'utf8').includes('読み込んだ日本語テキスト'));
  await page.getByLabel('レイヤープロパティを閉じる',{exact:true}).click();await page.getByTitle('キャンバスレイヤー',{exact:true}).click();await page.getByRole('button',{name:'プロパティ',exact:true}).click();
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 6 0 R] /Count 2 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>','<< /Length 40 >>\nstream\nBT /F1 12 Tf 10 50 Td (PDF fixture) Tj ET\nendstream','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>'];
  let pdf='%PDF-1.4\n';const offsets=[0];objects.forEach((o,i)=>{offsets.push(Buffer.byteLength(pdf));pdf+=(i+1)+' 0 obj\n'+o+'\nendobj\n';});const xref=Buffer.byteLength(pdf);pdf+='xref\n0 7\n0000000000 65535 f \n'+offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF';
  const pdfChooser=page.waitForEvent('filechooser');await page.getByRole('button',{name:'PDF読み込み',exact:true}).click();await(await pdfChooser).setFiles({name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from(pdf)});
  await page.getByText('PDF 2ページと原本を読み込みました',{exact:true}).waitFor({timeout:20000});
  await page.waitForFunction(()=>document.querySelectorAll('.notes-ink image').length===2);
  const pdfBoxes=await page.locator('.notes-ink image').evaluateAll(images=>images.map(image=>({y:Number(image.getAttribute('y')),h:Number(image.getAttribute('height'))})).sort((a,b)=>a.y-b.y));assert.equal(pdfBoxes.length,2);assert.ok(pdfBoxes[1].y>=pdfBoxes[0].y+pdfBoxes[0].h,'portrait PDF pages must not overlap');
  await page.getByRole('button',{name:'配置JSON',exact:true}).click();
  await page.getByLabel('レイヤープロパティを閉じる',{exact:true}).click();

  // Opening a cached server note from an offline local draft is not ID promotion.
  if(!await page.locator('.notes-sidebar').count())await page.getByLabel('メモ一覧を開く',{exact:true}).click();await page.getByRole('button',{name:/^すべてのメモ/}).click();
  await page.locator('.notes-list-item').filter({hasText:'既存ノートA'}).click();await page.waitForFunction(()=>document.querySelector('[aria-label="メモのタイトル"]').value==='既存ノートA'&&document.querySelector('.notes-fixed-editor')?.getAttribute('contenteditable')==='true');assert.equal(await page.locator('.notes-fixed-editor').getAttribute('contenteditable'),'true');
  await page.getByLabel('メモ一覧を開く',{exact:true}).click();await page.locator('.notes-list-item').filter({hasText:'オフライン新規本文'}).click();await page.waitForFunction(()=>document.querySelector('.notes-fixed-editor').textContent.includes('オフライン新規本文'));await page.locator('.notes-sidebar').waitFor({state:'detached'});
  // No network is needed to switch cached notes or create categories.
  if(!await page.locator('.notes-sidebar').count())await page.getByLabel('メモ一覧を開く',{exact:true}).click();await page.getByRole('button',{name:'カテゴリを管理',exact:true}).click();
  await page.getByLabel('カテゴリの操作').selectOption('move');await page.getByLabel('対象カテゴリ',{exact:true}).selectOption('仕事 / 開発 / KaeruNote');await page.getByLabel('新しいカテゴリ名',{exact:true}).fill('復旧テスト');await page.getByRole('button',{name:'カテゴリを保存',exact:true}).click();
  await page.getByRole('dialog',{name:'カテゴリの管理',exact:true}).waitFor({state:'hidden'});
  const pending=await page.evaluate(()=>JSON.parse(localStorage.getItem('kaerunote-workspace-offline-v2:workspace-fixture')));assert.equal(pending.pending.length,1);assert.ok(pending.baseNotes.length);console.log('Before competing metadata',JSON.stringify(pending));
  // Competing remote metadata becomes a persistent choice, never a reload instruction.
  const remoteNote=documents.get(ids[0]);remoteNote.content.note.category='他端末';remoteNote.revision++;categories.push('他端末');workspaceRevision++;await context.setOffline(false);await page.reload();
  // Reconnect/reload may land on the 12s synchronization timer; allow one full interval.
  await page.getByRole('button',{name:'端末の分類操作を採用',exact:true}).waitFor({timeout:25000});assert.ok(await page.locator('.kn-conflict-diffs').innerText().then(t=>t.includes('他端末')));
  await page.getByRole('button',{name:'端末の分類操作を採用',exact:true}).click();await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kaerunote-workspace-offline-v2:workspace-fixture')).pending.length===0);
  await page.waitForTimeout(900);const result=await page.evaluate(()=>fetch('/__fixture/control',{method:'POST',body:'{}'}).then(r=>r.json()));
  const recovered=result.documents.find(n=>n.id===ids[1]);assert.ok(recovered.content.fixedNote,'edited old Note is saved in the Note layer');assert.ok(recovered.content.legacyNoteBody.block.html.includes('取り込み後に編集した本文'),'original block survives editing and metadata synchronization');assert.equal(recovered.content.attachments[0].id,'old-original');assert.ok(recovered.content.note.tags.includes('元のタグ'));
  assert.ok(result.documents.some(n=>n.content.fixedNote.html.includes('書式選択を維持')&&n.content.note.category.includes('復旧テスト')));
  if(!await page.locator('.notes-category-browser').count()){await page.locator('.notes-sidebar').getByRole('tab',{name:'フォルダ',exact:true}).click();await page.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).click();}
  await page.getByTitle('最上位のカテゴリを表示',{exact:true}).click();await page.getByRole('button',{name:'カテゴリを追加',exact:true}).click();await page.getByLabel('新しいカテゴリ名',{exact:true}).fill('削除検証');await page.getByRole('button',{name:'カテゴリを保存',exact:true}).click();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kaerunote-workspace-offline-v2:workspace-fixture')).pending.length===0);
  await page.getByRole('button',{name:'選択カテゴリを削除',exact:true}).click();await page.getByRole('button',{name:'カテゴリを削除（ノートは保持）',exact:true}).click();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('kaerunote-workspace-offline-v2:workspace-fixture')).pending.length===0);assert.equal(documents.size,result.documents.length);
  await page.screenshot({path:'/tmp/kaeru-workspace-desktop.png'});
  // Mobile Note selection always folds the chooser; sidebar auto-close OFF keeps the left menu.
  const touchFolder=result.documents.find(n=>n.id===ids[1]).content.note.category.split(' / ')[0];
  const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});const mp=await mobile.newPage();lastPage=mp;mp.setDefaultTimeout(12000);
  await mp.addInitScript(()=>{localStorage.setItem('kn-sidebar-autoclose','off');localStorage.setItem('kn-note-details','open');});
  await mp.goto('http://127.0.0.1:5187/canvas/');
  const mobileToggle=mp.locator('.notes-sidebar-toggle'),mobileToggleBounds=await mobileToggle.boundingBox();
  const mobileTogglePoint={x:mobileToggleBounds.x+mobileToggleBounds.width/2,y:mobileToggleBounds.y+mobileToggleBounds.height/2};
  for(const open of [true,false,true]){
   await mp.touchscreen.tap(mobileTogglePoint.x,mobileTogglePoint.y);
   await mp.waitForFunction(open=>document.querySelector('.notes-sidebar-toggle')?.getAttribute('aria-expanded')===String(open),open);
   assert.equal(await mobileToggle.getAttribute('aria-expanded'),String(open));assert.equal(await mp.locator('.notes-sidebar').count(),Number(open));
   assert.deepEqual(await mobileToggle.boundingBox(),mobileToggleBounds,'touch opens and closes from the same point');
  }
  await mp.locator('.notes-list-item').first().click();assert.equal(await mp.locator('.notes-sidebar').count(),1);
  const mobileUpdate=mp.getByRole('button',{name:'更新あり',exact:true});await mobileUpdate.waitFor();
  for(const width of [390,360]){
   await mp.setViewportSize({width,height:844});
   for(const target of [mobileToggle,mobileUpdate,mp.getByRole('button',{name:'全画面にする',exact:true})]){
    const b=await target.boundingBox();assert.ok(b.x>=0&&b.x+b.width<=width&&b.y+b.height<=46,'update and fullscreen stay within the header on narrow screens');
    assert.ok(await target.evaluate(n=>{const r=n.getBoundingClientRect();return n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),'system-safe header targets are not covered by another element');
   }
  }
  await mp.setViewportSize({width:390,height:844});
  await mp.locator('.notes-sidebar').getByRole('tab',{name:'フォルダ',exact:true}).tap();
  assert.equal(await mp.locator('.notes-category-cascade-stage').count(),0,'opening an inline Note does not expand the chooser');
  await mp.getByRole('group',{name:'フォルダで絞り込み'}).getByTitle(touchFolder,{exact:true}).tap();
  await mp.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).tap();
  await mp.locator('.notes-category-cascade-stage').waitFor();
  await mp.getByRole('region',{name:'選択フォルダのNote一覧'}).waitFor();
  await mp.getByRole('region',{name:'選択フォルダのNote一覧'}).locator('.notes-list-item').first().tap();
  await mp.locator('.notes-category-browser').waitFor({state:'detached'});
  assert.equal(await mp.locator('.notes-sidebar').count(),1,'touch selection folds the chooser without hiding the manual sidebar');
  await mp.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).tap();
  await mp.getByRole('button',{name:'カテゴリ選択を閉じる',exact:true}).tap();
  assert.equal(await mp.locator('.notes-category-browser').count(),0);assert.equal(await mp.locator('.notes-sidebar').count(),1,'manual close preserves the pinned sidebar');
  await mp.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).tap();
  const mobileCreate=await mp.getByRole('button',{name:'＋ このカテゴリに新規ノート',exact:true}).boundingBox(),mobileChooser=await mp.locator('.notes-category-browser').boundingBox();
  assert.ok(mobileCreate.x>=0&&mobileCreate.x+mobileCreate.width<=390&&mobileCreate.y+mobileCreate.height<=mobileChooser.y+mobileChooser.height,'touch users can reach new Note within the chooser');
  await mp.screenshot({path:'/tmp/kaeru-workspace-mobile-picker.png'});
  const categoryBounds=await mp.locator('.notes-category-cascade-stage').boundingBox();assert.ok(categoryBounds.x+categoryBounds.width<=390-15,'category browser fits the mobile viewport');
  const mobilePreviousId=new URL(mp.url()).searchParams.get('d');await mp.getByRole('button',{name:'＋ このカテゴリに新規ノート',exact:true}).click();await mp.waitForFunction(id=>new URL(location.href).searchParams.get('d')!==id,mobilePreviousId);assert.equal(await mp.locator('.notes-sidebar').count(),1);
  await mp.locator('.notes-category-browser').waitFor({state:'detached'});
  await mp.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).waitFor();
  assert.equal(await mp.locator('.notes-category-cascade-stage').count(),0,'manual close returns the borrowed workspace');
  await mp.getByLabel('メモ一覧を閉じる',{exact:true}).tap();await mp.getByLabel('ノートの詳細',{exact:true}).waitFor();
  const bounds=await mp.getByLabel('ノートの詳細',{exact:true}).boundingBox();assert.ok(bounds.x>=0&&bounds.x+bounds.width<=391,'detail button within mobile width');const ribbon=await mp.locator('.notes-basic-ribbon').boundingBox();assert.ok(bounds.y>=ribbon.y&&bounds.y+bounds.height<=ribbon.y+ribbon.height,'detail stays visible outside the scrolling basic controls');
  await mp.screenshot({path:'/tmp/kaeru-workspace-mobile.png'});
  // A blank sheet edge raises the Note list; an exposed Note row opens directly.
  const tablet=await browser.newContext({viewport:{width:1100,height:900},hasTouch:true});const tp=await tablet.newPage();lastPage=tp;
  await tp.goto('http://127.0.0.1:5187/canvas/');await tp.getByLabel('メモのタイトル',{exact:true}).waitFor();
  await tp.waitForFunction(()=>!!document.querySelector('[aria-label="メモのタイトル"]').value); // The initial Note is created asynchronously.
  await tp.waitForFunction(()=>/^[0-9a-f]{32}$/.test(new URL(location.href).searchParams.get('d')||''));
  const tabletDocumentCount=documents.size,tabletNoteId=new URL(tp.url()).searchParams.get('d');
  const touchResize=tp.getByRole('separator',{name:'ファイルメニューの幅',exact:true}),touchResizeBounds=await touchResize.boundingBox(),touchWidth=Number(await touchResize.getAttribute('aria-valuenow'));
  const resizeTouch=await tablet.newCDPSession(tp),resizeX=touchResizeBounds.x+touchResizeBounds.width/2,resizeY=touchResizeBounds.y+100;
  await resizeTouch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:resizeX,y:resizeY,id:1}]});
  await resizeTouch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:resizeX+90,y:resizeY,id:1}]});
  await resizeTouch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.equal(Number(await touchResize.getAttribute('aria-valuenow')),touchWidth+90,'touch drag resizes the file menu');
  assert.equal(await tp.locator('.notes-sidebar.is-resizing').count(),0,'releasing touch ends resizing');
  await tp.setViewportSize({width:390,height:900});await tp.waitForFunction(()=>document.querySelector('.notes-sidebar').getBoundingClientRect().width<=366);
  assert.equal(new URL(tp.url()).searchParams.get('d'),tabletNoteId,'viewport clamping preserves the selected Note');
  await tp.setViewportSize({width:1100,height:900});await touchResize.press('Enter');
  assert.equal(await tp.locator('.notes-category-browser').count(),0);
  await tp.locator('.notes-sidebar').getByRole('tab',{name:'フォルダ',exact:true}).tap();
  await tp.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).tap();
  await tp.locator('[data-category-path='+JSON.stringify(touchFolder)+']').tap();
  const tabletFolders=await tp.locator('.notes-category-cascade-stage').boundingBox();
  const tabletTitle=await tp.getByLabel('メモのタイトル',{exact:true}).inputValue();
  await tp.touchscreen.tap(tabletFolders.x+10,tabletFolders.y+65);
  assert.ok(await tp.locator('.notes-category-multi-pane').first().evaluate(n=>n.classList.contains('is-focused')),'tap raises the folder sheet');
  assert.equal(await tp.locator('.notes-category-files-layer.is-front').count(),0);
  const tabletFiles=await tp.getByRole('region',{name:'選択フォルダのNote一覧'}).boundingBox();
  await tp.touchscreen.tap(tabletFiles.x+tabletFiles.width-12,tabletFiles.y+65);
  assert.equal(await tp.locator('.notes-category-files-layer.is-front').count(),1,'tap on the right edge restores the files');
  assert.equal(await tp.getByLabel('メモのタイトル',{exact:true}).inputValue(),tabletTitle,'bringing files forward does not open or create a Note');
  assert.equal(documents.size,tabletDocumentCount,'restoring the file sheet does not create a document');
  assert.equal(new URL(tp.url()).searchParams.get('d'),tabletNoteId,'restoring files keeps the current Note');
  await tp.screenshot({path:'/tmp/kaeru-workspace-tablet-picker.png'});
  await tp.getByRole('button',{name:'＋ このカテゴリに新規ノート',exact:true}).tap();
  await tp.waitForFunction(id=>new URL(location.href).searchParams.get('d')!==id,tabletNoteId);
  await tp.locator('.notes-category-browser').waitFor({state:'detached'});
  await tp.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).tap();
  const reopenedFolders=await tp.locator('.notes-category-cascade-stage').boundingBox();
  await tp.touchscreen.tap(reopenedFolders.x+10,reopenedFolders.y+65);
  assert.equal(await tp.locator('.notes-category-files-layer.is-front').count(),0);
  const exposedNote=tp.getByRole('region',{name:'選択フォルダのNote一覧'}).locator('.notes-list-item').first();
  const exposedBounds=await exposedNote.boundingBox(),exposedTitle=await exposedNote.locator('strong').innerText();
  const exposedPoint={x:exposedBounds.x+exposedBounds.width-12,y:exposedBounds.y+exposedBounds.height/2};
  assert.ok(await exposedNote.evaluate((n,p)=>n.contains(document.elementFromPoint(p.x,p.y)),exposedPoint),'a Note row remains reachable at the exposed sheet edge');
  await tp.touchscreen.tap(exposedPoint.x,exposedPoint.y);
  await tp.locator('.notes-category-browser').waitFor({state:'detached'});
  assert.equal(await tp.getByLabel('メモのタイトル',{exact:true}).inputValue(),exposedTitle.trim(),'one touch opens the exposed Note and folds the categories');
  assert.equal(await tp.locator('.notes-sidebar').count(),1,'Note selection retains the manual left list');
  await tp.getByRole('button',{name:'カテゴリを選ぶ',exact:true}).tap();
  await tp.getByTitle('ノートレイヤー',{exact:true}).tap();
  assert.equal(await tp.locator('.notes-category-browser').count(),0,'tapping the Note tool also closes the category chooser on touch devices');
  await tp.getByLabel('メモ一覧を閉じる',{exact:true}).tap();assert.equal(await tp.locator('.notes-sidebar').count(),0);
  await tablet.close();
  const drawingContext=await browser.newContext({viewport:{width:1280,height:950}}),dp=await drawingContext.newPage();lastPage=dp;dp.setDefaultTimeout(12000);
  await dp.goto('http://127.0.0.1:5187/canvas/');await dp.waitForFunction(()=>!!document.querySelector('[aria-label="メモのタイトル"]')?.value);
  const previousDrawingId=new URL(dp.url()).searchParams.get('d');await dp.getByRole('button',{name:'新しいメモ',exact:true}).click();
  await dp.waitForFunction(id=>new URL(location.href).searchParams.get('d')!==id,previousDrawingId);
  await dp.locator('.notes-fixed-editor').fill('描画ツールを切り替えても残す本文');
  const drawingToolbar=dp.getByRole('toolbar',{name:'編集オプション',exact:true});
  await dp.getByTitle('キャンバスレイヤー',{exact:true}).click();
  assert.equal(await drawingToolbar.getByRole('group',{name:'枠と図形',exact:true}).count(),0,'Canvas has no Layout shapes');
  for(const name of ['筆','鉛筆','Gペン','エアブラシ'])assert.ok(await drawingToolbar.getByRole('button',{name,exact:true}).isVisible(),'Canvas exposes '+name);
  await dp.getByTitle('レイアウトレイヤー',{exact:true}).click();
  for(const name of ['枠（四角形）','丸（楕円）','三角形','矢印','テキストボックス','画像'])assert.ok(await drawingToolbar.getByRole('button',{name,exact:true}).isVisible(),'Layout exposes '+name);
  assert.equal(await dp.getByRole('region',{name:'Canvas詳細ツール'}).count(),0,'frames are available without opening details');
  const drawFromToolbar=async(name,offset=0)=>{
    if(name==='直線')await drawingToolbar.getByLabel('図形プリセット',{exact:true}).selectOption('line');else await drawingToolbar.getByRole('button',{name,exact:true}).click();const box=await dp.locator('.notes-plane').boundingBox();
    await dp.mouse.move(box.x+90+offset,box.y+90);await dp.mouse.down();await dp.mouse.move(box.x+210+offset,box.y+170,{steps:6});await dp.mouse.up();
  };
  await drawFromToolbar('枠（四角形）');await dp.locator('.notes-ink [data-stroke] rect').waitFor();
  const firstLayoutId=await dp.locator('.notes-ink [data-stroke]').first().getAttribute('data-layer-id');
  assert.equal(await drawingToolbar.getByRole('button',{name:'枠（四角形）',exact:true}).getAttribute('aria-pressed'),'true');
  await drawFromToolbar('丸（楕円）',20);await dp.locator('.notes-ink [data-stroke] ellipse').waitFor();
  await drawFromToolbar('直線',40);assert.equal(await dp.locator('.notes-ink [data-stroke]').count(),3);
  await drawingToolbar.getByRole('button',{name:'白矢印',exact:true}).click();assert.ok(await dp.locator('.notes-plane.tool-vertex').count());
  await drawingToolbar.getByRole('button',{name:'黒矢印',exact:true}).click();assert.ok(await dp.locator('.notes-plane.tool-select').count());
  await dp.getByTitle('レイアウトレイヤーを追加',{exact:true}).click();await drawFromToolbar('枠（四角形）',60);
  assert.equal(await dp.locator('.notes-ink [data-stroke]').count(),4);
  assert.notEqual(await dp.locator('.notes-ink [data-stroke]').last().getAttribute('data-layer-id'),firstLayoutId,'upper toolbar draws on the selected second layer');
  const drawingSidebar=dp.getByRole('separator',{name:'ファイルメニューの幅',exact:true});await drawingSidebar.focus();await dp.keyboard.press('ArrowRight');
  await dp.screenshot({path:'/tmp/kaeru-workspace-drawing-tools.png'});
  await dp.getByTitle('ノートレイヤー',{exact:true}).click();assert.equal(await drawingToolbar.getByRole('group',{name:'枠と図形',exact:true}).count(),0,'returning to Note restores its text toolbar');
  assert.equal(await dp.locator('.notes-fixed-editor').innerText(),'描画ツールを切り替えても残す本文');
  await drawingContext.close();
  const bridgeContext=await browser.newContext({viewport:{width:1100,height:850}});const bp=await bridgeContext.newPage();lastPage=bp;
  await bp.addInitScript(()=>{window.updateCalls={download:0,activate:0};window.fullscreenCalls=[];window.nativeFullscreen=true;window.CanvasApp={applyWebUpdate:()=>{window.updateCalls.download++;dispatchEvent(new CustomEvent('canvas-update-ready'));},activateWebUpdate:()=>window.updateCalls.activate++,confirmWebUpdate:()=>{},isFullscreen:()=>window.nativeFullscreen,setFullscreen:enabled=>{window.fullscreenCalls.push(enabled);window.nativeFullscreen=enabled;dispatchEvent(new CustomEvent('canvas-fullscreen-change'));}};});
  await bp.goto('http://127.0.0.1:5187/canvas/');await bp.locator('.notes-fixed-editor').waitFor();await bp.getByTitle('新しいKaeruNoteがあります',{exact:true}).waitFor();
  await bp.getByRole('button',{name:'全画面を解除',exact:true}).click();await bp.getByRole('button',{name:'全画面にする',exact:true}).click();
  assert.deepEqual(await bp.evaluate(()=>window.fullscreenCalls),[false,true],'fullscreen controls invoke the Android shell and reflect its state');
  assert.equal(await bp.locator('.notes-header .canvas-update-status').count(),1,'the update action is in the header');
  await bp.locator('.notes-fixed-editor').fill('更新前に端末へ保存する本文');
  await bp.locator('.notes-fixed-editor').dispatchEvent('compositionstart');await bp.getByTitle('新しいKaeruNoteがあります',{exact:true}).click();
  assert.equal(await bp.evaluate(()=>window.updateCalls.download),0,'update must wait for Japanese composition');
  await bp.locator('.notes-fixed-editor').dispatchEvent('compositionend');await bp.getByTitle('新しいKaeruNoteがあります',{exact:true}).click();
  await bp.waitForFunction(()=>window.updateCalls.activate===1);
  const savedBeforeUpdate=await bp.evaluate(()=>new Promise(resolve=>{const q=indexedDB.open('canvas-offline-v1',2);q.onsuccess=()=>{const r=q.result.transaction('documents').objectStore('documents').getAll();r.onsuccess=()=>resolve(r.result.some(n=>n.content.fixedNote.html.includes('更新前に端末へ保存する本文')));};}));assert.ok(savedBeforeUpdate);
  assert.ok(await bp.locator('.notes-app').getAttribute('inert')!==null);await bp.evaluate(()=>dispatchEvent(new CustomEvent('canvas-update-failed',{detail:'取得失敗テスト'})));assert.equal(await bp.locator('.notes-app').getAttribute('inert'),null);
  await bp.getByRole('alert').filter({hasText:'取得失敗テスト'}).waitFor();assert.ok(await bp.getByRole('button',{name:'更新あり',exact:true}).isEnabled(),'failed update leaves the button available for retry');
  assert.deepEqual(errors,[]);console.log('Workspace desktop, touch, offline restart, draft preservation, category conflict and details checks passed');
 }catch(error){console.error(error);if(lastPage&&!lastPage.isClosed()){await lastPage.screenshot({path:'/tmp/kaeru-workspace-failure.png'});console.error(await lastPage.locator('.notes-warning').allTextContents());console.error('Workspace snapshot',await lastPage.evaluate(()=>JSON.parse(localStorage.getItem('kaerunote-workspace-offline-v2:workspace-fixture')||'null')));console.error('Request trace',JSON.stringify(trace.slice(-20)));}console.error(error);throw error;}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(()=>process.exit(1));
