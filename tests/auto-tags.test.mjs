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
