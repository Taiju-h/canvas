import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
const server=await createServer({server:{middlewareMode:true,hmr:false},optimizeDeps:{noDiscovery:true,include:[]}});
const {botTerms,rankBotNotes,searchVocabulary,eligibleBotNotes,candidatePayload,verifiedBotAnswer}=await server.ssrLoadModule('/src/lib/bot-search.ts');
after(()=>server.close());
const note=(id,title,text,meta={},updated_at=1)=>({id,title,searchText:text,updated_at,revision:1,note:{category:'',tags:[],...meta}});
test('expanded search terms rank old notes with matching tags and late text rather than newest notes',()=>{
  const old=note('old','現場記録','無関係な前置き。'.repeat(150)+'Kellerの硬質粘土を試験した。',{aiTags:['地盤改良']},1);
  const newer=Array.from({length:80},(_,i)=>note('n'+i,'最近の記録','日常メモ',{},100+i));
  const terms=botTerms('以前の掘削について教えて',['Keller','硬質粘土','地盤改良']);
  const results=rankBotNotes([...newer,old],terms);
  assert.equal(results[0].id,'old');assert.match(results[0].excerpt,/Kellerの硬質粘土/);
  assert.ok(results[0].excerpt.length<=900);
  assert.ok(!('id' in candidatePayload(results)[0]));
});
test('private, imported-pending and trashed notes never enter search vocabulary or candidate payload',()=>{
  const rows=[note('secret','Keller','秘密の本文',{aiTagDisabled:true,tags:['秘密タグ']}),note('trash','Keller','廃棄',{trashedAt:'2025-01-01'}),note('pending','Keller','途中',{importState:'pending'}),note('ok','Keller','粘土',{tags:['公開タグ']})];
  assert.deepEqual(eligibleBotNotes(rows).map(n=>n.id),['ok']);
  assert.deepEqual(searchVocabulary(rows),['公開タグ']);
  assert.deepEqual(rankBotNotes(rows,botTerms('Keller')).map(n=>n.id),['ok']);
  assert.equal(rankBotNotes(rows,botTerms('全く無関係')).length,0);
});
test('bounded results reject invented note references and modified quotations',()=>{
  const rows=Array.from({length:50},(_,i)=>note('id'+i,'Keller','粘土の掘削試験を行った。',{},i));
  const candidates=rankBotNotes(rows,botTerms('Keller'));
  assert.equal(candidates.length,24);
  const bad=verifiedBotAnswer({answer:'捏造',sources:[{ref:99,quote:'粘土の掘削試験',reason:'wrong'},{ref:1,quote:'存在しない引用',reason:'wrong'}]},candidates);
  assert.equal(bad.sources.length,0);assert.notEqual(bad.answer,'捏造');
  const answer=verifiedBotAnswer({answer:'試験を行った [1]',sources:[{ref:1,quote:'粘土の掘削試験',reason:'実施した内容'}]},candidates);
  assert.equal(answer.sources.length,1);assert.match(answer.answer,/試験を行った/);
});
