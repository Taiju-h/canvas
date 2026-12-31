import {test} from 'node:test';
import assert from 'node:assert/strict';
import {allNoteTags,automaticTags,buildTagSource,enqueueTag,normalizeTags,fileTagTabs,matchesFileTag,groupColor,fileColor,parseManualTags,editFileTags} from '../src/lib/auto-tags.ts';
const note=(html,meta={})=>({title:'掘削試験',content:{fixedNote:{html},blocks:[{html:'自由配置の内容'}],note:{category:'海外案件',tags:['手動'],...meta}}});
const plain=html=>html.replace(/<[^>]*>/g,'');
test('AI tags use distinct metadata, reuse manual tags without duplicate, and honor exclusions',()=>{
 const meta={tags:['Keller','手動'],aiTagExcluded:['地盤改良']};
 const result=automaticTags(meta,['keller','地盤改良','#硬質粘土','掘削試験','硬質粘土','海外案件']);
 assert.deepEqual(result,['硬質粘土','掘削試験','海外案件']);
 assert.deepEqual(allNoteTags({...meta,aiTags:result}),['Keller','手動','硬質粘土','掘削試験','海外案件']);
 assert.deepEqual(meta.tags,['Keller','手動']);
});
test('note snapshot includes layout text, changes its basis on body edit, and skips private/trashed notes',()=>{
 const source=buildTagSource(note('<p>硬い粘土を掘削</p>'),plain);
 assert.match(source.text,/自由配置の内容/);
 assert.notEqual(source.basis,buildTagSource(note('<p>掘削を延期</p>'),plain).basis);
 assert.equal(buildTagSource(note('本文',{aiTagDisabled:true}),plain),null);
 assert.equal(buildTagSource(note('本文',{trashedAt:'2026-12-30'}),plain),null);
 assert.equal(buildTagSource(note('本文',{importState:'pending'}),plain),null);
});
test('queue keeps only the latest version per note; malformed and excessive result tags are rejected',()=>{
 let queue=enqueueTag([],{id:'a',basis:'1'});
 queue=enqueueTag(queue,{id:'b',basis:'1'});
 queue=enqueueTag(queue,{id:'a',basis:'2'});
 assert.deepEqual(queue,[{id:'b',basis:'1'},{id:'a',basis:'2'}]);
 assert.equal(enqueueTag(queue,{id:'a',basis:'2'}),queue);
 assert.deepEqual(normalizeTags(['#案件','案件','カンマ,入り',42,null,'A'.repeat(81),'地盤']),['案件','地盤']);
 assert.equal(normalizeTags(Array.from({length:20},(_,i)=>'tag'+i)).length,8);
});

test('tag tabs combine equivalent manual and AI tags, exclude trash and count each file once',()=>{
 const rows=[{note:{category:'仕事',tags:['Ｋｅｌｌｅｒ','keller'],aiTags:['地盤改良']}},{note:{category:'仕事',tags:['keller'],aiTags:['地盤改良'],aiTagExcluded:['地盤改良']}},{note:{tags:['keller'],trashedAt:'now'}}];
 assert.equal(fileTagTabs(rows)[0].count,2);
 assert.equal(fileTagTabs(rows).find(t=>t.label==='地盤改良').count,1);
 assert.ok(matchesFileTag(rows[0].note,'KELLER'));
 assert.ok(!matchesFileTag(rows[1].note,'地盤改良'));
 assert.deepEqual(groupColor('仕事 / 開発'),groupColor('仕事'));
 assert.deepEqual(fileColor('Ｋｅｌｌｅｒ'),fileColor('keller'));
});
test('manual edits preserve group and unrelated metadata; removed tags stay excluded from AI',()=>{
 const base={category:'仕事',tags:['旧タグ','残す'],aiTags:['AIタグ','維持'],aiTagExcluded:['除外済'],pinned:true};
 const next=editFileTags(base,{original:base.tags,manual:parseManualTags('新規、残す、 新規'),removedAI:['AIタグ']});
 assert.deepEqual(next.tags,['新規','残す']);
 assert.deepEqual(next.aiTags,['維持']);
 assert.deepEqual(next.aiTagExcluded,['除外済','旧タグ','AIタグ']);
 assert.equal(next.category,base.category);assert.equal(next.pinned,true);
 assert.deepEqual(automaticTags(next,['旧タグ','AIタグ','維持']),['維持']);
 assert.throws(()=>editFileTags(base,{original:['stale'],manual:[],removedAI:[]}),/更新/);
 assert.throws(()=>parseManualTags('長'.repeat(81)),/80/);
 assert.throws(()=>parseManualTags(Array.from({length:51},(_,i)=>'tag'+i).join(',')),/50/);
});

test('bulk job includes already-tagged and never-tagged notes, but excludes private, pending and trash',async()=>{
 const {createBulkTagJob,advanceBulkTagJob,restoreBulkTagJob}=await import('../src/lib/auto-tags.ts');
 const id=n=>n.toString(16).padStart(32,'0');
 const row=(n,note={},revision=1)=>({id:id(n),revision,note});
 const job=createBulkTagJob([row(1,{aiTags:['古いタグ'],aiTagBasis:'same'}),row(2),row(3,{aiTagDisabled:true}),row(4,{trashedAt:'now'}),row(5,{importState:'pending'}),row(2,{},3)]);
 assert.deepEqual(job.remaining,[{id:id(1),revision:1},{id:id(2),revision:3}]);
 const checkpoint=advanceBulkTagJob(job,id(1),true);
 assert.deepEqual(restoreBulkTagJob(JSON.parse(JSON.stringify(checkpoint))),checkpoint);
 assert.equal(advanceBulkTagJob(checkpoint,id(1),true),checkpoint);
 assert.deepEqual(advanceBulkTagJob(checkpoint,id(2),false),{remaining:[],applied:1,skipped:1});
 assert.equal(restoreBulkTagJob({remaining:[{id:'bad',revision:1}],applied:0,skipped:0}),null);
 assert.equal(restoreBulkTagJob({remaining:[],applied:-1,skipped:0}),null);
 assert.ok(!JSON.stringify(job).includes('古いタグ'),'checkpoint contains no note data');
});
test('explicit re-tagging replaces stale AI tags even if the basis is unchanged',async()=>{
 const {retagMetadata}=await import('../src/lib/auto-tags.ts');
 const original={category:'仕事',tags:['手動'],aiTags:['古いAI'],aiTagBasis:'same',aiTagExcluded:['除外'],pinned:true};
 assert.equal(retagMetadata(original,'same',['新しいAI']),original);
 const next=retagMetadata(original,'same',['新しいAI','除外','手動'],true);
 assert.deepEqual(next,{...original,aiTags:['新しいAI']});
 assert.deepEqual(original.aiTags,['古いAI']);
});
test('BOT JSON requests never contain isolated UTF-16 surrogates rejected by PHP JSON decoding',async()=>{
 const {botJSON,wellFormedBotText}=await import('../src/lib/auto-tags.ts');
 const broken='文章\ud83d',valid='🐸';
 const payload=botJSON({text:broken,history:[{answer:valid}],tags:['\udc38']});
 assert.doesNotMatch(payload,/\\ud[89ab][0-9a-f]{2}|\\ud[cdef][0-9a-f]{2}/i);
 assert.deepEqual(JSON.parse(payload),{text:'文章�',history:[{answer:valid}],tags:['�']});
 assert.equal(wellFormedBotText(valid),valid);
});

test('BOT HTTP body uses a single form-encoded, Unicode-safe JSON envelope',async()=>{
 const {botForm}=await import('../src/lib/auto-tags.ts');
 const source={question:'以前の打ち合わせで決めたことを探して',history:[{answer:'日本語🐸 + & = % \\uD800'}],vocabulary:['末尾\ud800'],accountId:'fixture'};
 const request=new Request('https://example.test/canvas/api.php?path=%2Fapi%2Fai%2Fsearch',{method:'POST',body:botForm(source)});
 assert.match(request.headers.get('content-type'),/^application\/x-www-form-urlencoded/);
 const form=await request.formData();
 assert.deepEqual([...form.keys()],['payload']);
 assert.deepEqual(JSON.parse(form.get('payload')),{...source,vocabulary:['末尾�']});
 assert.ok(!request.url.includes('fixture'));
});
