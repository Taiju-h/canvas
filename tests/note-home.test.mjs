import {test} from 'node:test';
import assert from 'node:assert/strict';
import {homeSections,reminderTime} from '../src/lib/note-home.ts';
const item=(i,note={})=>({id:String(i),title:'メモ'+i,revision:1,updated_at:i,excerpt:'文章',note:{category:'',tags:[],...note}});
test('all pins are separate; most recent 50 unpinned notes; older notes remain searchable',()=>{
  const rows=Array.from({length:70},(_,i)=>item(i,i===2||i===69?{pinned:true}:{}));
  rows.push(item(71,{trashedAt:'2026-12-30'}),item(72,{importState:'pending'}));
  const {all,pinned,recent}=homeSections(rows);
  assert.deepEqual(pinned.map(r=>r.id),['69','2']);
  assert.equal(recent.length,50);
  assert.equal(recent[0].id,'68');
  assert.equal(recent.at(-1).id,'19');
  assert.equal(all.length,70);
  assert.ok(all.some(r=>r.id==='0'));
  assert.ok(!recent.some(r=>r.note.pinned));
});
test('reminders are sorted by deadline; completed, deleted and malformed dates are excluded',()=>{
  const first=item(1,{due:'2026-12-30T10:00:00+09:00'});
  const second=item(2,{due:'2026-12-30T13:00:00+09:00'});
  assert.equal(reminderTime(first),Date.parse('2026-12-30T01:00:00Z'));
  assert.deepEqual(homeSections([second,first,item(3,{completed:true,due:first.note.due}),item(4,{due:'invalid'}),item(5,{trashedAt:'2026-12-29',due:first.note.due})]).reminders,[first,second]);
});
