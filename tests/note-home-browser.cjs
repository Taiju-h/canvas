const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');
test('home, text-only editing, reminder and local-first restart',async()=>{
  const accountId='home-fixture';
  const makeRecord=(i)=>{
    const id=i.toString(16).padStart(32,'0');
    return {id,title:'メモ '+i,revision:1,updated_at:1000+i,content:{version:1,grid:'none',snap:false,items:[],layers:[{id:'ink',name:'描画',visible:true,locked:false,studioKind:'canvas'},{id:'layout',name:'レイアウト',visible:true,locked:false,studioKind:'layout'}],blocks:[{id:'block-'+i,layerId:'layout',x:150,y:220,w:350,h:140,html:'<p>自由配置の文章 '+i+'</p>'}],fixedNote:{html:'<p>本文 '+i+'</p>',visible:true,locked:false},note:{category:'漫画',tags:['アイデア'],pinned:i===1},attachments:[]}};
  };
  const docs=new Map(Array.from({length:56},(_,i)=>{const d=makeRecord(i+1);return[d.id,d];}));
  let sessionRequests=0,writes=0,tagCalls=0,lastTagRequest=null,personalKey=false,keyWrites=0,keyTests=0,testFails=true,sessionToken="fixture",remoteAccount=accountId,anonymousSession=false;
  const fakeKey="sk-fixture-"+"x".repeat(30);
  const older=docs.get((2).toString(16).padStart(32,'0'));
  older.content.fixedNote.html='<p>本文 2 Kellerの地盤改良試験を実施した。</p>';
  older.content.note.aiTags=['地盤改良'];
  const hidden=docs.get((3).toString(16).padStart(32,'0'));
  hidden.content.note.aiTagDisabled=true;hidden.content.note.tags=['SECRET-TAG'];
  hidden.content.fixedNote.html='<p>本文 3 Keller SECRET-TEXT</p>';
  const editTarget=docs.get((56).toString(16).padStart(32,'0'));editTarget.content.note.category='仕事 / 開発';editTarget.content.note.aiTags=['不要タグ'];
  docs.get((4).toString(16).padStart(32,'0')).content.note.tags=['アイデア',...Array.from({length:8},(_,i)=>'横スクロール確認タグ'+i)];
  let searches=0;
  const readBotRequest=async req=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const raw=Buffer.concat(chunks).toString();
    assert.match(req.headers['content-type']||'',/^application\/x-www-form-urlencoded/);
    return JSON.parse(new URLSearchParams(raw).get('payload'));
  };
  const server=http.createServer(async(req,res)=>{
    const url=new URL(req.url,'http://localhost');
    const json=(body,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body))};
    if(url.pathname==='/canvas/api.php'){
      const api=url.searchParams.get('path');
      if(api==='/api/session'){sessionRequests++;return json(anonymousSession?{authenticated:false,csrfToken:sessionToken}:{authenticated:true,accountId:remoteAccount,csrfToken:sessionToken});}
      if(api==='/api/ai')return json({configured:personalKey,personal:personalKey,server:false});
      if(api==='/api/ai/credentials'){
        const data=await readBotRequest(req);
        assert.equal(req.headers['x-csrf-token'],sessionToken);assert.equal(data.accountId,accountId);
        if(data.action==='save'){if(data.key!==fakeKey)return json({error:'APIキーを確認してください'},502);personalKey=true;keyWrites++;}
        else if(data.action==='delete'){personalKey=false;}
        else if(data.action==='test'){assert.ok(personalKey);assert.ok(!('key' in data));assert.equal(data.probe,'KaeruNote 日本語🐸');keyTests++;return testFails?json({error:'OpenAI APIの利用残高を確認してください（HTTP 429）'},502):json({connected:true,transport:true});}
        return json({configured:personalKey,personal:personalKey,server:false});
      }
      if(api==='/api/ai/search'){
        const data=await readBotRequest(req);
        assert.equal(req.headers['x-csrf-token'],sessionToken);assert.equal(data.accountId,accountId);
        assert.ok(!JSON.stringify(data).includes('SECRET-TAG'));assert.ok(!JSON.stringify(data).includes('SECRET-TEXT'));
        if(data.phase==='expand'){searches++;return json({terms:['Keller','地盤改良']});}
        assert.equal(data.phase,'answer');assert.ok(data.candidates.length<=24);
        assert.ok(data.candidates.every(c=>!('id' in c)));
        const candidate=data.candidates.find(c=>c.title==='メモ 2');assert.ok(candidate,'old note outside recent 50 should be retrieved');
        return json({answer:'地盤改良試験を実施した記録 ['+candidate.ref+']',sources:[{ref:candidate.ref,quote:'Kellerの地盤改良試験を実施した。',reason:'過去の試験記録'},{ref:99,quote:'fabricated',reason:'ignored'}]});
      }
      if(api==='/api/ai/tags'){lastTagRequest=await readBotRequest(req);tagCalls++;return json({tags:['海外案件','地盤改良','アイデア']});}
      if(api==='/api/note-workspace')return json({categories:['漫画'],revision:1});
      if(api==='/api/notes-index')return json({documents:[...docs.values()].map(d=>({id:d.id,title:d.title,revision:d.revision,updated_at:d.updated_at,note:d.content.note,excerpt:d.content.fixedNote.html.replace(/<[^>]*>/g,'')+'\n'+d.content.blocks[0]?.html.replace(/<[^>]*>/g,''),searchText:d.content.fixedNote.html+' '+d.content.blocks[0]?.html})),hasMore:false});
      if(api==='/api/documents'&&req.method==='POST'){const chunks=[];for await(const c of req)chunks.push(c);const data=JSON.parse(Buffer.concat(chunks).toString());const id='a'.repeat(32);docs.set(id,{...data,id,revision:1,updated_at:Date.now()});return json({id,revision:1,updated_at:Date.now()});}
      const match=/^\/api\/documents\/([a-f0-9]{32})$/.exec(api||'');
      if(match){const d=docs.get(match[1]);if(!d)return json({error:'not found'},404);if(req.method==='PUT'){const chunks=[];for await(const c of req)chunks.push(c);const data=JSON.parse(Buffer.concat(chunks).toString());const next={...d,...data,revision:d.revision+1,updated_at:Date.now()};docs.set(d.id,next);writes++;return json({id:d.id,revision:next.revision,updated_at:next.updated_at});}return json(d);}
      return json({});
    }
    const root=path.resolve(__dirname,'../public/canvas');
    const file=url.pathname==='/sw.js'?path.resolve(__dirname,'../public/sw.js'):path.resolve(root,decodeURIComponent(url.pathname).replace(/^\/(?:canvas\/)?/,'')||'index.html');
    if(!file.startsWith(path.resolve(__dirname,'../public')+'/')){res.writeHead(403);return res.end();}
    const mime={'.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
    try{const bytes=fs.readFileSync(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'text/html'});res.end(bytes);}catch{res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;try{browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});}catch(error){server.close();throw error;}
  const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(String(e)));page.setDefaultTimeout(12000);
  try{
    const url='http://127.0.0.1:'+server.address().port+'/canvas/';
    await page.goto(url);
    const home=page.getByLabel('メモのホーム',{exact:true});
    await home.locator('.kn-home-row').last().waitFor();
    assert.equal(await home.locator('.kn-home-row').count(),51);
    assert.equal(await home.locator('.kn-home-pin.is-pinned').count(),1);
    assert.equal(await page.locator('.notes-header-compact').isVisible(),true,'normal editor stays visible behind the startup windows');
    assert.equal(await page.locator('.kn-simple-modes').isVisible(),true);
    assert.equal(await page.locator('#visitor-nickname').count(),0);
    assert.equal(await page.getByLabel('固定ノート本文',{exact:true}).count(),0,'startup must not create an empty memo');
    const createBox=await home.locator('.kn-startup-create').boundingBox(),historyBox=await home.locator('.kn-startup-history').boundingBox();
    assert.ok(createBox.x+createBox.width<=historyBox.x+1,'new and history panes are side by side');
    const floatStyles=await page.evaluate(()=>{const style=selector=>getComputedStyle(document.querySelector(selector));return {newColor:style('.kn-startup-create .kn-home-fab').color,newBg:style('.kn-startup-create .kn-home-fab').backgroundImage,historyBg:style('.kn-startup-history').backgroundColor,headerBg:style('.kn-startup-history .kn-home-header').backgroundColor,editorBg:style('.kn-empty-editor').backgroundColor,shadow:style('.kn-startup-history').boxShadow};});
    assert.notEqual(floatStyles.historyBg,floatStyles.editorBg);assert.notEqual(floatStyles.headerBg,floatStyles.historyBg);assert.notEqual(floatStyles.shadow,'none');assert.notEqual(floatStyles.newBg,'none');
    // The recent card grid has at least two visible columns on a phone and four on a tablet.
    const colCount=()=>home.locator('.kn-file-grid').last().evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
    assert.ok(await colCount()>=2,'phone card grid');
    await page.setViewportSize({width:1280,height:800});assert.ok(await colCount()>=4,'tablet card grid');
    await page.setViewportSize({width:390,height:844});
    const mode=name=>home.getByRole('tab',{name,exact:true});
    const strip=name=>home.getByRole('group',{name,exact:true});
    const folder=()=>strip('フォルダで絞り込み'),categories=()=>strip('カテゴリで絞り込み'),tags=()=>strip('タグで絞り込み');
    await mode('フォルダ').click();await folder().getByTitle('仕事',{exact:true}).click();
    assert.equal(await home.locator('.kn-home-row').count(),1);
    await folder().getByTitle('仕事 / 開発',{exact:true}).click();
    assert.equal(await home.locator('.kn-home-row').count(),1);
    await mode('カテゴリ').click();assert.equal(await folder().count(),0);
    await categories().getByTitle('漫画',{exact:true}).click();assert.equal(await home.locator('.kn-home-row').count(),55);
    await mode('タグ').click();assert.equal(await categories().count(),0);
    assert.equal(await tags().evaluate(el=>el.scrollWidth>el.clientWidth),true,'long tag list is horizontally scrollable');
    await tags().evaluate(el=>el.scrollLeft=el.scrollWidth);await page.waitForTimeout(100);
    const scroll=await tags().evaluate(el=>el.scrollLeft);assert.ok(scroll>0);
    await mode('フォルダ').click();assert.equal(await tags().count(),0);
    assert.equal(await strip('フォルダの階層').getByTitle('仕事 / 開発',{exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await home.locator('.kn-home-row').count(),1);
    await mode('カテゴリ').click();assert.equal(await categories().getByTitle('漫画',{exact:true}).getAttribute('aria-pressed'),'true');
    await mode('タグ').click();assert.ok(await tags().evaluate(el=>el.scrollLeft>0));
    await tags().getByRole('button',{name:/#不要タグ/}).click();assert.equal(await home.locator('.kn-home-row').count(),1);
    await home.getByRole('button',{name:'メモ 56のタグを編集',exact:true}).click();
    const tagDialog=page.getByRole('dialog',{name:'タグを編集',exact:true});
    await tagDialog.getByLabel('手動タグ').fill('アイデア、設計');
    await tagDialog.getByRole('button',{name:/#不要タグ/}).click();
    await tagDialog.getByRole('button',{name:'保存',exact:true}).click();
    await tagDialog.waitFor({state:'hidden'});
    await tags().getByRole('button',{name:/#設計/}).click();
    assert.equal(await home.locator('.kn-home-row').count(),1);
    assert.match(await home.locator('.kn-home-row').innerText(),/#設計/);
    assert.doesNotMatch(await home.locator('.kn-home-row').innerText(),/#不要タグ/);
    for(let i=0;i<50&&!docs.get(editTarget.id).content.note.tags.includes('設計');i++)await new Promise(r=>setTimeout(r,100));
    assert.deepEqual(docs.get(editTarget.id).content.note.tags,['アイデア','設計']);
    assert.ok(docs.get(editTarget.id).content.note.aiTagExcluded.includes('不要タグ'));
    assert.deepEqual(docs.get(editTarget.id).content.fixedNote,editTarget.content.fixedNote);
    assert.deepEqual(docs.get(editTarget.id).content.blocks,editTarget.content.blocks);
    await page.reload();await home.waitFor();
    await tags().getByRole('button',{name:/#設計/}).waitFor();
    assert.equal(await mode('タグ').getAttribute('aria-selected'),'true');
    assert.equal(await tags().getByRole('button',{name:/#設計/}).getAttribute('aria-pressed'),'true');
    await mode('フォルダ').click();assert.equal(await strip('フォルダの階層').getByTitle('仕事 / 開発',{exact:true}).getAttribute('aria-pressed'),'true');
    await mode('すべて').click();
    await page.mouse.click(3,810);
    await home.waitFor({state:'hidden'});
    assert.equal(await page.locator('.kn-empty-new').isVisible(),true);
    await page.getByRole('button',{name:'ホームへ戻る',exact:true}).click();
    await home.waitFor();

    const search=home.getByRole('searchbox');await search.fill('自由配置の文章 2');
    await home.locator('.kn-home-open').filter({hasText:'メモ 2'}).first().waitFor();
    await search.fill('本文 3');
    await home.locator('.kn-home-open').filter({hasText:'メモ 3'}).last().waitFor();
    await search.fill('');await home.locator('.kn-home-open').filter({has:page.getByText('メモ 1',{exact:true})}).click();
    const body=page.getByLabel('固定ノート本文',{exact:true});
    await body.waitFor();assert.match(await body.innerText(),/本文 1/);
    // Landscape tablet: the left navigation and right dock must leave room for the page.
    await page.setViewportSize({width:1280,height:800});
    await page.getByRole('button',{name:'メモ一覧を開く',exact:true}).click();
    const menuButton=page.getByRole('button',{name:'メモメニュー',exact:true});
    const sidebar=page.locator('.notes-sidebar');
    await sidebar.getByRole('tab',{name:'フォルダ',exact:true}).click();
    assert.equal(await sidebar.getByRole('group',{name:'フォルダの階層'}).getByTitle('仕事 / 開発',{exact:true}).getAttribute('aria-pressed'),'true');
    await sidebar.getByRole('tab',{name:'タグ',exact:true}).click();
    assert.equal(await sidebar.getByRole('group',{name:'フォルダで絞り込み'}).count(),0);
    assert.equal(await sidebar.getByRole('group',{name:'タグで絞り込み'}).getByRole('button',{name:/#設計/}).getAttribute('aria-pressed'),'true');
    await sidebar.getByRole('tab',{name:'すべて',exact:true}).click();
    assert.equal(await sidebar.locator('.notes-search').count(),0);
    assert.equal(await sidebar.locator('.notes-organize-open,.kn-reference-sidebar-open').count(),0);
    await menuButton.click();
    const menu=page.getByRole('menu');
    for(const name of ['メモを検索','BOT検索','ページ・フォルダを整理','資料：画像・YouTube・リンク','端末のメモをDBへ保存','Joplinから取り込む','メモの整理・設定'])await menu.getByRole('menuitem',{name,exact:true}).waitFor();
    await menu.getByRole('menuitem',{name:'メモを検索',exact:true}).click();
    const sidebarSearch=sidebar.getByRole('textbox',{name:'メモを検索',exact:true});
    await sidebarSearch.fill('自由配置の文章 2');
    await sidebar.locator('.notes-list-item').filter({hasText:'メモ 2'}).first().waitFor();
    await sidebar.getByRole('button',{name:'検索を閉じる',exact:true}).click();
    assert.equal(await sidebar.locator('.notes-search').count(),0);
    await page.getByRole('button',{name:'全メモを横断検索',exact:true}).click();
    await sidebarSearch.waitFor();
    await sidebar.getByRole('button',{name:'検索を閉じる',exact:true}).click();
    await page.locator('.kn-simple-modes').getByRole('button',{name:'レイヤー一覧を開閉',exact:true}).click();
    const dock=page.locator('.notes-editor-dock');await dock.waitFor();
    const metrics=await page.evaluate(()=>{
      const d=document.querySelector('.notes-editor-dock'),panel=d.querySelector('.notes-layer-panel'),r=d.getBoundingClientRect();
      const ribbon=document.querySelector('.notes-basic-ribbon'),toolbar=ribbon.querySelector('.notes-toolbar'),groups=[...toolbar.querySelectorAll(':scope>.notes-tool-group')];
      return {dockWidth:r.width,dockScrollWidth:panel.scrollWidth,dockClientWidth:panel.clientWidth,
        ribbonHeight:ribbon.getBoundingClientRect().height,modeHeight:document.querySelector('.kn-simple-modes').getBoundingClientRect().height,
        groupRows:groups.map(g=>g.getBoundingClientRect().top),editorWidth:document.querySelector('.notes-editor-main').getBoundingClientRect().width,
        overflowing:[...d.querySelectorAll('button,select')].filter(e=>{const b=e.getBoundingClientRect();return b.width&& (b.left<r.left-1||b.right>r.right+1)}).map(e=>e.textContent)};
    });
    console.log('Compact tablet metrics:',metrics);
    assert.ok(Math.abs(metrics.dockWidth-202)<=1,JSON.stringify(metrics));
    assert.ok(metrics.dockScrollWidth<=metrics.dockClientWidth+2,JSON.stringify(metrics));
    assert.deepEqual(metrics.overflowing,[]);
    assert.equal(metrics.groupRows[0],metrics.groupRows[1]);assert.ok(metrics.groupRows[2]>metrics.groupRows[1]);
    assert.ok(metrics.ribbonHeight+metrics.modeHeight<=125,JSON.stringify(metrics));
    assert.ok(metrics.editorWidth>740,JSON.stringify(metrics));
    await page.getByRole('button',{name:'ノートの詳細',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'ノートの詳細',exact:true}).getAttribute('aria-expanded'),'true');
    await page.getByRole('button',{name:'ノートの詳細',exact:true}).click();
    await page.screenshot({path:'/tmp/kaeru-compact-tablet.png'});
    await page.setViewportSize({width:800,height:800});
    const narrow=await dock.evaluate(d=>{const r=d.getBoundingClientRect(),p=d.querySelector('.notes-layer-panel');return {width:r.width,left:r.left,right:r.right,client:p.clientWidth,scroll:p.scrollWidth};});
    assert.ok(Math.abs(narrow.width-224)<=1&&narrow.left>=0&&narrow.right<=801,JSON.stringify(narrow));
    assert.ok(narrow.scroll<=narrow.client+2,JSON.stringify(narrow));
    await page.setViewportSize({width:1280,height:800});
    await page.locator('.kn-simple-modes').getByRole('button',{name:'レイヤー一覧を開閉',exact:true}).click();
    await page.getByRole('button',{name:'メモ一覧を閉じる',exact:true}).click();
    await page.setViewportSize({width:390,height:844});
    const text=page.locator('.kn-simple-text-parts .note-content');await text.fill('配置を変えずに修正');
    await page.getByRole('button',{name:'自由レイアウト',exact:true}).click();
    const block=page.locator('[data-note-block="block-1"]');
    assert.match(await block.getAttribute('style'),/left: 150px/);
    assert.match(await block.getAttribute('style'),/top: 220px/);
    assert.match(await block.innerText(),/配置を変えずに修正/);
    await page.getByRole('button',{name:'テキスト',exact:true}).click();
    await page.getByRole('button',{name:'リマインダーを設定',exact:true}).click();
    await page.locator('input[type=datetime-local]').fill('2030-12-30T09:00');
    await page.getByRole('button',{name:'設定',exact:true}).click();
    await page.getByRole('button',{name:'ホームへ戻る',exact:true}).click();
    await home.waitFor();
    await home.getByRole('button',{name:'リマインダー',exact:true}).click();
    assert.equal(await home.locator('.kn-home-row').count(),1);
    await page.waitForFunction(()=>!!document.querySelector('.kn-home-row'));
    const before=sessionRequests;
    await page.reload();await home.waitFor();
    await body.waitFor();assert.match(await body.innerText(),/本文 1/,'the last note must already be open behind the startup picker');
    await page.locator('.kn-simple-text-parts .note-content').waitFor();assert.match(await page.locator('.kn-simple-text-parts .note-content').innerText(),/配置を変えずに修正/);
    await page.screenshot({path:'/tmp/kaeru-floating-startup-phone.png'});
    await page.setViewportSize({width:1280,height:800});await page.screenshot({path:'/tmp/kaeru-floating-startup-tablet.png'});await page.setViewportSize({width:390,height:844});
    await home.locator('.kn-home-open').filter({hasText:'メモ 1'}).first().waitFor();
    assert.equal(sessionRequests,before,'cached start must not await a session request');
    await home.locator('.kn-home-open').filter({hasText:'メモ 1'}).first().click();
    assert.match(await page.locator('.kn-simple-text-parts .note-content').innerText(),/配置を変えずに修正/);
    // Session reconnection must not reset the active editor or lose the pending memo.
    await page.waitForFunction(()=>!document.querySelector('.kn-local-status'),{},{timeout:25000});
    assert.ok(sessionRequests>before,'idle connection should eventually run');
    assert.match(await page.locator('.kn-simple-text-parts .note-content').innerText(),/配置を変えずに修正/);
    await page.waitForFunction(()=>!!document.querySelector('.notes-fixed-editor'));
    assert.equal(tagCalls,0,'API may not be called before account-local opt-in');
    await page.getByRole('button',{name:'ホームへ戻る',exact:true}).click();
    // Open BOT immediately after cached startup, before the ordinary idle connection.
    await page.reload();await home.waitFor();
    const sessionBeforeBot=sessionRequests;sessionToken='fresh-fixture';
    await home.getByRole('button',{name:'ChatGPT BOT',exact:true}).click();
    const botDialog=page.getByRole('dialog',{name:'ChatGPT BOT'});
    await botDialog.getByText('APIキー未登録',{exact:true}).waitFor();
    assert.ok(sessionRequests>sessionBeforeBot,'explicit BOT settings must connect without waiting for idle sync');
    assert.equal(await botDialog.getByRole('button',{name:'自動タグを有効にする'}).isDisabled(),true);
    const keyInput=botDialog.getByLabel('OpenAI APIキー');
    assert.equal(await keyInput.getAttribute('type'),'password');
    await keyInput.fill('sk-fixture-invalid');
    await botDialog.getByRole('button',{name:'APIキーを保存'}).click();
    await botDialog.getByRole('alert').waitFor();
    assert.equal(keyWrites,0);assert.equal(await keyInput.inputValue(),'sk-fixture-invalid','failed save must preserve input');
    await keyInput.fill(fakeKey);
    await botDialog.getByRole('button',{name:'APIキーを保存'}).click();
    await botDialog.getByText('APIキー登録済み',{exact:true}).waitFor();
    assert.equal(keyWrites,1);assert.equal(await keyInput.inputValue(),'');
    assert.equal(keyTests,0,'saving the key must not depend on provider connectivity');
    assert.ok(!(await page.evaluate(()=>JSON.stringify(localStorage))).includes(fakeKey));
    await botDialog.getByRole('button',{name:'接続テスト',exact:true}).click();
    await botDialog.getByRole('alert').filter({hasText:'保存済みのキーはそのまま'}).waitFor();
    assert.equal(keyTests,1);assert.equal(personalKey,true);
    await botDialog.getByRole('button',{name:'BOT設定を閉じる'}).click();
    await home.getByRole('button',{name:'ChatGPT BOT',exact:true}).click();
    await botDialog.getByText('APIキー登録済み',{exact:true}).waitFor();
    assert.equal(await keyInput.inputValue(),'');
    testFails=false;
    await botDialog.getByRole('button',{name:'接続テスト',exact:true}).click();
    await botDialog.getByText('OpenAI APIに接続できました。',{exact:true}).waitFor();
    assert.equal(keyTests,2);
    // Refuse a key write if the active server account has changed.
    await keyInput.fill(fakeKey);
    remoteAccount='other-account';
    await botDialog.getByRole('button',{name:'APIキーを保存'}).click();
    await botDialog.getByRole('alert').filter({hasText:'現在の利用者とサーバーの登録情報が一致しません'}).waitFor();
    assert.equal(keyWrites,1);assert.equal(await keyInput.inputValue(),fakeKey);
    remoteAccount=accountId;
    await keyInput.fill('');
    page.once('dialog',dialog=>dialog.accept());
    await botDialog.getByRole('button',{name:'自動タグを有効にする'}).click();
    await botDialog.getByRole('button',{name:'BOT設定を閉じる'}).click();
    await home.locator('.kn-home-open').filter({has:page.getByText('メモ 1',{exact:true})}).click();
    await home.waitFor({state:'hidden'});
    await page.locator('.notes-fixed-editor[contenteditable=true]').waitFor();
    await body.fill('Kellerで硬い粘土の掘削試験を行う');
    await page.getByRole('button',{name:'ホームへ戻る',exact:true}).click();
    assert.equal(tagCalls,0,'do not send a request immediately after typing');
    await home.getByRole('searchbox').fill('海外案件');
    await home.locator('.kn-home-open').filter({has:page.getByText('メモ 1',{exact:true})}).waitFor({timeout:25000});
    assert.equal(tagCalls,1);assert.match(lastTagRequest.text,/Kellerで硬い粘土/);
    assert.match(lastTagRequest.text,/配置を変えずに修正/);
    assert.ok(lastTagRequest.manualTags.includes('アイデア'));
    assert.ok(!('attachments' in lastTagRequest),'only typed text and tag names are sent');
    await home.locator('.kn-home-open').filter({has:page.getByText('メモ 1',{exact:true})}).click();
    await page.getByRole('button',{name:'AIタグ 海外案件 を削除',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'AIタグ 海外案件 を削除',exact:true}).count(),0);
    assert.ok(await page.getByLabel('メモのタグ',{exact:true}).getByText('#アイデア',{exact:true}).count());
    await page.getByRole('button',{name:'ホームへ戻る',exact:true}).click();
    await home.getByRole('button',{name:'BOTに聞く',exact:true}).click();
    const searchDialog=page.getByRole('dialog',{name:'BOTに聞く'});
    await searchDialog.getByLabel('BOTへの質問').fill('以前の掘削の件、何をした？');
    assert.equal(searches,0,'BOT must not send until explicit consent');
    page.once('dialog',dialog=>dialog.accept());
    await searchDialog.getByLabel('BOTに質問する').click();
    await searchDialog.getByText(/地盤改良試験を実施した記録/).waitFor();
    assert.equal(searches,1);assert.equal(await searchDialog.locator('.kn-bot-source').count(),1);
    await searchDialog.getByLabel('BOTへの質問').fill('その会社は？');
    await searchDialog.getByLabel('BOTに質問する').click();
    await searchDialog.locator('.kn-bot-source').last().waitFor();
    await page.waitForFunction(()=>document.querySelectorAll('.kn-bot-turn').length===2);
    assert.equal(searches,2);
    await searchDialog.locator('.kn-bot-source').last().click();
    await page.waitForFunction(()=>document.querySelector('.notes-fixed-editor')?.textContent?.includes('Kellerの地盤改良試験'));assert.match(await body.innerText(),/Kellerの地盤改良試験/);
    await page.getByRole('button',{name:'ホームへ戻る',exact:true}).click();
    await home.getByRole('button',{name:'ChatGPT BOT',exact:true}).click();
    await botDialog.getByText('APIキー登録済み',{exact:true}).waitFor();
    assert.equal(await keyInput.inputValue(),'');
    page.once('dialog',dialog=>dialog.accept());
    await botDialog.getByRole('button',{name:'登録したAPIキーを削除'}).click();
    await botDialog.getByText('APIキー未登録',{exact:true}).waitFor();
    assert.equal(await botDialog.getByRole('button',{name:'自動タグを有効にする'}).isDisabled(),true);
    await botDialog.getByRole('button',{name:'BOT設定を閉じる'}).click();
    await home.getByRole('button',{name:'新しいメモ',exact:true}).click();
    await page.waitForFunction(()=>{const el=document.querySelector('.kn-simple-text-parts .notes-fixed-editor');return !!el&&el.getBoundingClientRect().height>400;});
    await body.fill('新しい漫画のアイデア');
    assert.equal(await page.getByRole('textbox',{name:'メモのタイトル'}).inputValue(),'新しい漫画のアイデア');
    // A first-time public/local launch must never ask the user to choose a name.
    anonymousSession=true;
    const fresh=await browser.newContext({viewport:{width:1280,height:800},hasTouch:true,isMobile:true});
    try{
      const first=await fresh.newPage();await first.goto(url);
      const chooser=first.getByLabel('メモのホーム',{exact:true});await chooser.waitFor();
      assert.equal(await first.locator('#visitor-nickname').count(),0);
      assert.equal(await first.locator('.notes-header-compact').isVisible(),true);
      assert.match(await first.locator('.kn-local-status').innerText(),/この端末に保存/);
      await first.screenshot({path:'/tmp/kaeru-startup-fresh.png'});
      await chooser.getByRole('button',{name:'新しいメモ',exact:true}).click();
      await chooser.waitFor({state:'hidden'});
      await first.getByLabel('固定ノート本文',{exact:true}).fill('初回は名前なし');
      await first.getByRole('button',{name:'保存',exact:true}).click();
      await first.waitForFunction(()=>document.querySelector('.notes-save-status')?.textContent?.includes('端末に保存'));
      await first.reload();
      await first.getByLabel('固定ノート本文',{exact:true}).waitFor();
      assert.match(await first.getByLabel('固定ノート本文',{exact:true}).innerText(),/初回は名前なし/);
    }finally{await fresh.close();anonymousSession=false;}
    assert.deepEqual(errors,[]);
    console.log('PASS: note home, text-only coordinates, reminder, cached start, idle BOT opt-in, semantic search, manual tags and AI tag removal',writes);
  }finally{await ctx.close();await browser.close();server.close();}
});
