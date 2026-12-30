const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),{randomBytes}=require('node:crypto');
const {chromium}=require(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES?process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES+'/playwright':'playwright');
const {content}=require('./device-library-fixture.cjs');
test('explicit pairing reuses one owner without hiding or deleting the other device originals',async()=>{
 const owner='a'.repeat(32),other='b'.repeat(32),docs=new Map(),credentials=new Map([['android',owner],['pc',other]]),invites=new Map();
 const add=(actor,title,html)=>{const id=randomBytes(16).toString('hex');const row={id,title,content:content(html),revision:1,updated_at:Date.now(),ownerId:actor};docs.set(id,row);return row;};
 const android=add(owner,'Androidのメモ','<p>Androidの原本</p>'),pc=add(other,'PCのメモ','<p>PCの原本</p>');
 const server=http.createServer(async(req,res)=>{
   const url=new URL(req.url,'http://localhost'),json=(value,status=200,headers={})=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store',...headers});res.end(JSON.stringify(value));};
   if(url.pathname==='/canvas/api.php'){
     const token=/fixture_device=([^;]+)/.exec(req.headers.cookie||'')?.[1],actor=credentials.get(token),api=url.searchParams.get('path'),parts=[];
     for await(const part of req)parts.push(part);const raw=Buffer.concat(parts).toString(),body=raw&&req.headers['content-type']?.includes('json')?JSON.parse(raw):{};
     const session={authenticated:!!actor,accountId:actor,csrfToken:'fixture',linkedDevice:!!token&&token.length===32};
     if(api==='/api/session')return json(session);
     if(api==='/api/device-links'){
       if(req.method==='GET')return json({devices:[]});
       assert.equal(req.headers['x-csrf-token'],'fixture');
       if(body.action==='invite'){
         if(!actor||actor!==body.accountId)return json({error:'different account'},403);
         const code=randomBytes(16).toString('hex');invites.set(code,actor);return json({code:code.match(/.{8}/g).join('-'),expiresInMinutes:15});
       }
       if(body.action==='redeem'||body.action==='createWorkspace'){
         let target;if(body.action==='createWorkspace'){if(actor)return json({error:'already connected'},409);target=randomBytes(16).toString('hex');}
         else{const key=body.code.replace(/-/g,'').toLowerCase();target=invites.get(key);if(!target)return json({error:'bad code'},400);invites.delete(key);}
         const key=randomBytes(16).toString('hex');credentials.set(key,target);
         return json({authenticated:true,accountId:target,linkedDevice:true,deviceId:key,csrfToken:'fixture'},200,{'Set-Cookie':'fixture_device='+key+'; Path=/canvas/; Max-Age=3600; HttpOnly'});
       }
       return json({error:'unknown'},400);
     }
     if(api==='/api/ai')return json({configured:false});
     if(!actor)return json({error:'not connected'},401);
     if(req.headers['x-kaeru-account']&&req.headers['x-kaeru-account']!==actor)return json({error:'different account'},403);
     if(api==='/api/notes-index')return json({documents:[...docs.values()].filter(d=>d.ownerId===actor).map(d=>({id:d.id,title:d.title,revision:d.revision,updated_at:d.updated_at,note:d.content.note,excerpt:d.content.fixedNote?.html?.replace(/<[^>]+>/g,'')||'',searchText:d.content.fixedNote?.html?.replace(/<[^>]+>/g,'')||''})),hasMore:false});
     if(api==='/api/note-workspace')return json({categories:[],revision:1});
     if(api==='/api/documents'&&req.method==='POST'){
       const id=body.clientId||randomBytes(16).toString('hex'),row={id,title:body.title,content:body.content,revision:1,updated_at:Date.now(),ownerId:actor};docs.set(id,row);return json(row,201);
     }
     if(api.startsWith('/api/documents/')){
       const row=docs.get(api.split('/').at(-1));if(!row||row.ownerId!==actor)return json({error:'not owner'},403);
       if(req.method==='PUT'){if(row.revision!==body.revision)return json({error:'conflict'},409);Object.assign(row,{title:body.title,content:body.content,revision:row.revision+1,updated_at:Date.now()});}
       return json(row);
     }
     return json({configured:false,documents:[]});
   }
   const root=path.resolve('public/canvas'),file=url.pathname==='/sw.js'?path.resolve('public/sw.js'):path.resolve(root,url.pathname.replace(/^\/(?:canvas\/)?/,'')||'index.html');
   if(file!==path.resolve('public/sw.js')&&!file.startsWith(root+'/')){res.writeHead(403);res.end();return;}
   try{res.writeHead(200,{'Content-Type':{'.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml'}[path.extname(file)]||'text/html'});res.end(fs.readFileSync(file));}catch{res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/canvas/';
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
 const a=await browser.newContext({viewport:{width:1280,height:800}}),b=await browser.newContext({viewport:{width:1280,height:800}}),local=await browser.newContext({viewport:{width:1280,height:800}});
 const p=await a.newPage(),q=await b.newPage(),r=await local.newPage();const errors=[];
 for(const page of [p,q,r]){page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));}
 const openNote=async(page,title)=>{await page.goto(url);const home=page.getByLabel('メモのホーム',{exact:true});await home.getByText(title,{exact:true}).click();await page.locator('.notes-fixed-editor[contenteditable=true]').waitFor();await home.waitFor({state:'hidden'});};
 const linkDialog=async page=>{await page.getByRole('button',{name:'環境設定と書き出し',exact:true}).click();await page.getByRole('button',{name:'端末連携（Android・PC・iPad）',exact:true}).click();return page.getByRole('dialog',{name:'端末連携'});};
 const recovery=page=>page.getByRole('dialog',{name:'端末のメモをDBへ保存'});
 try{
   await a.addCookies([{name:'fixture_device',value:'android',url}]);await b.addCookies([{name:'fixture_device',value:'pc',url}]);
   await openNote(p,android.title);await openNote(q,pc.title);
   const first=await linkDialog(p);await first.getByRole('button',{name:'連携コードを発行'}).click();await first.getByLabel(/連携コード（15分/).waitFor();const code=await first.getByLabel(/連携コード（15分/).inputValue();
   const second=await linkDialog(q);await second.getByLabel('連携コード',{exact:true}).fill(code);await second.getByRole('button',{name:'この保存先に接続'}).click();
   await second.waitFor({state:'hidden'});await recovery(q).waitFor();await recovery(q).locator('.kn-recovery-pages li').filter({hasText:'PCのメモ'}).waitFor();
   assert.equal(docs.get(pc.id).ownerId,other);
   await recovery(q).getByRole('button',{name:/1件・0フォルダをDBへ保存/}).click();await recovery(q).getByText('DBへの保存が完了しました。',{exact:false}).waitFor();
   assert.ok([...docs.values()].some(d=>d.ownerId===owner&&d.title===pc.title&&d.content.fixedNote.html.includes('PCの原本')));
   assert.equal(docs.get(pc.id).ownerId,other);
   await recovery(q).getByRole('button',{name:'保存したメモを開く'}).click();await q.locator('.notes-fixed-editor').waitFor();
   await q.waitForFunction(()=>JSON.parse(localStorage.getItem('canvasSessionCache')).accountId==='a'.repeat(32));
   await first.getByRole('button',{name:'端末連携を閉じる'}).click();await p.getByRole('button',{name:'ホームへ戻る',exact:true}).click();await p.evaluate(()=>window.dispatchEvent(new Event('focus')));await p.getByLabel('メモのホーム',{exact:true}).getByText(pc.title,{exact:true}).waitFor();
   // A first-launch local-only notebook can explicitly begin server storage.
   await r.goto(url);await r.getByLabel('メモのホーム',{exact:true}).getByRole('button',{name:'新しいメモ'}).click();
   await r.locator('.notes-fixed-editor[contenteditable=true]').fill('端末だけのメモ');
   await r.getByRole('button',{name:'保存',exact:true}).click();
   await r.getByRole('button',{name:'端末連携',exact:true}).click();const localDialog=r.getByRole('dialog',{name:'端末連携'});
   await localDialog.getByRole('button',{name:'サーバー保存を開始'}).click();
   await recovery(r).waitFor();await recovery(r).locator('.kn-recovery-pages li').filter({hasText:'端末だけのメモ'}).waitFor();
   await recovery(r).getByRole('button',{name:/1件・0フォルダをDBへ保存/}).click();
   await recovery(r).getByText('DBへの保存が完了しました。',{exact:false}).waitFor();
   assert.ok([...docs.values()].some(d=>d.title==='端末だけのメモ'&&d.ownerId!==owner&&d.ownerId!==other));
   assert.deepEqual(errors,[]);
 }catch(error){console.error('PC dialog:',await q.locator('body').innerText().catch(()=>''));console.error('Local dialog:',await r.locator('body').innerText().catch(()=>''));throw error;}finally{await a.close();await b.close();await local.close();await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
