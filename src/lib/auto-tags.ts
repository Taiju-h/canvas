import type {NoteIndex,NoteMeta,NoteRecord} from './notes';

/** AI metadata is separate from user-maintained classification. */
export function wellFormedBotText(value:string){return value.replace(/[\uD800-\uDFFF]/gu,'�');}
export function botJSON(value:unknown){return JSON.stringify(value,(_key,item)=>typeof item==='string'?wellFormedBotText(item):item);}
/** PHP parses the form before the session lock is released; the JSON envelope
 * stays lossless and private in the POST body (not in the URL or headers). */
export function botForm(value:unknown){return new URLSearchParams({payload:botJSON(value)});}
export function tagKey(value:string){return value.normalize('NFKC').trim().toLocaleLowerCase();}
export function normalizeTags(values:unknown,limit=8):string[]{
  if(!Array.isArray(values))return[];
  const output:string[]=[],seen=new Set<string>();
  for(const value of values){
    if(typeof value!=='string')continue;
    const tag=value.normalize('NFKC').replace(/^#+/u,'').replace(/\s+/gu,' ').trim();
    if(!tag||tag.length>80||/[\r\n,、]/u.test(tag))continue;
    const key=tagKey(tag);if(seen.has(key))continue;
    seen.add(key);output.push(tag);if(output.length>=limit)break;
  }
  return output;
}
export function allNoteTags(meta?:Pick<NoteMeta,'tags'|'aiTags'|'aiTagExcluded'>):string[]{
  const manual=Array.isArray(meta?.tags)?meta.tags.filter(t=>typeof t==='string'):[],seen=new Set(manual.map(tagKey)),excluded=new Set(normalizeTags(meta?.aiTagExcluded,100).map(tagKey));
  const automatic=normalizeTags(meta?.aiTags).filter(tag=>!seen.has(tagKey(tag))&&!excluded.has(tagKey(tag)));
  return [...manual,...automatic];
}
export function automaticTags(meta:NoteMeta|undefined,values:unknown):string[]{
  const manual=new Set(normalizeTags(meta?.tags,50).map(tagKey)),excluded=new Set(normalizeTags(meta?.aiTagExcluded,100).map(tagKey));
  return normalizeTags(values).filter(tag=>!manual.has(tagKey(tag))&&!excluded.has(tagKey(tag)));
}
export function retagMetadata(meta:NoteMeta,basis:string,tags:unknown,force=false):NoteMeta{
  return !force&&meta.aiTagBasis===basis?meta:{...meta,aiTags:automaticTags(meta,tags),aiTagBasis:basis};
}
export type AutoTagSource={title:string;text:string;category:string;basis:string};
/** A deterministic change detector; not a security hash or credential. */
export function tagBasis(title:string,text:string,category:string){
  const value=JSON.stringify([title,text,category]);let a=2166136261,b=5381;
  for(let i=0;i<value.length;i++){const c=value.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b,33)^c;}
  return 'v1:'+value.length+':'+(a>>>0).toString(16)+':'+(b>>>0).toString(16);
}
export function buildTagSource(record:Pick<NoteRecord,'title'|'content'>,plainText:(html:string)=>string):AutoTagSource|null{
  const doc=record.content;
  if(doc.note?.trashedAt||doc.note?.importState==='pending'||doc.note?.aiTagDisabled)return null;
  const text=[doc.fixedNote?.html||'',...(doc.blocks||[]).map(b=>b.html)].map(plainText).filter(Boolean).join('\n').trim();
  const title=record.title.trim(),category=doc.note?.category||'';
  // Blank/new notes and extremely short fragments do not use a paid API call.
  if(text.replace(/\s/gu,'').length<3)return null;
  const limited=wellFormedBotText(text.slice(0,16000));
  // Basis uses all text: editing beyond the API window still invalidates an old result.
  return{title:wellFormedBotText(title.slice(0,160)),text:limited,category:wellFormedBotText(category.slice(0,200)),basis:tagBasis(title,text,category)};
}
export type TagQueueEntry={id:string;basis:string};
export function enqueueTag(queue:TagQueueEntry[],entry:TagQueueEntry):TagQueueEntry[]{
  const existing=queue.find(q=>q.id===entry.id);
  if(existing?.basis===entry.basis)return queue;
  return [...queue.filter(q=>q.id!==entry.id),entry];
}

/** File filters use the same normalized keys for manual and generated tags. */
export function fileTagTabs(rows:{note?:NoteMeta}[]){
  const map=new Map<string,{key:string;label:string;count:number}>();
  for(const row of rows){
    if(row.note?.trashedAt||row.note?.importState==='pending')continue;
    const seen=new Set<string>();
    for(const label of allNoteTags(row.note)){
      const key=tagKey(label);if(!key||seen.has(key))continue;seen.add(key);
      const existing=map.get(key);if(existing)existing.count++;
      else map.set(key,{key,label,count:1});
    }
  }
  return [...map.values()].sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label,'ja'));
}
export function matchesFileTag(meta:NoteMeta|undefined,key:string){
  return !key||allNoteTags(meta).some(tag=>tagKey(tag)===tagKey(key));
}
/** Stable colors across devices; no metadata migration or local-only preferences. */
const fileColors=[
  ['#dceee2','#23623e','#4b9966'],['#dceafb','#254f83','#588ac8'],
  ['#f9e9cd','#804c13','#cb913e'],['#f4deed','#823e6e','#be73a8'],
  ['#e6e0fa','#5c4490','#8d75c9'],['#d8efee','#205f62','#479d9d'],
  ['#f8dfd8','#923f2f','#d17b65'],['#e8ebcd','#59641e','#93a044'],
  ['#e1e8f0','#40566f','#7990ae'],['#fae1e3','#8a3a47','#cf7182'],
  ['#dfedd3','#43632e','#83a85a'],['#eee1d5','#75543a','#b58b6b']
] as const;
export function fileColor(value:string){
  if(!value.trim())return {background:'#ebe8e2',foreground:'#655e53',accent:'#a79c8b'};
  let hash=0;for(const char of tagKey(value))hash=(Math.imul(hash,31)+char.codePointAt(0)!)>>>0;
  const [background,foreground,accent]=fileColors[hash%fileColors.length];
  return {background,foreground,accent};
}
export function groupColor(category:string){
  const root=tagKey(category.split('/')[0]);
  if(!root)return fileColor('');
  let hash=2166136261;for(const char of root)hash=Math.imul(hash^char.codePointAt(0)!,16777619)>>>0;
  const hue=hash%360;
  return {background:`hsl(${hue} 55% 88%)`,foreground:`hsl(${hue} 55% 27%)`,accent:`hsl(${hue} 49% 47%)`};
}

export type FileTagEdit={original:string[];manual:string[];removedAI:string[]};
export function parseManualTags(value:string){
  const raw=value.split(/[,、\n]/u).map(t=>t.trim()).filter(Boolean);
  if(raw.some(tag=>tag.normalize('NFKC').length>80))throw new Error('タグは1つにつき80文字以内です。');
  const tags=normalizeTags(raw,51);
  if(tags.length>50)throw new Error('タグは50個までです。');
  return tags;
}
export function editFileTags(meta:NoteMeta,edit:FileTagEdit):NoteMeta{
  if(JSON.stringify(meta.tags||[])!==JSON.stringify(edit.original))throw new Error('別の操作でタグが更新されました。閉じて開き直してください。');
  const tags=normalizeTags(edit.manual,50);
  if(edit.manual.length>50||tags.length!==edit.manual.length)throw new Error('タグの形式を確認してください。');
  const keys=new Set(tags.map(tagKey)),removed=new Set(edit.removedAI.map(tagKey));
  // Removing manual tags also excludes future AI suggestions of the same tag.
  const excluded=normalizeTags([...(meta.aiTagExcluded||[]),...(meta.tags||[]).filter(tag=>!keys.has(tagKey(tag))),...edit.removedAI],200)
    .filter(tag=>!keys.has(tagKey(tag))).slice(-100);
  const aiTags=(meta.aiTags||[]).filter(tag=>!keys.has(tagKey(tag))&&!removed.has(tagKey(tag))&&!excluded.some(e=>tagKey(e)===tagKey(tag)));
  return {...meta,tags,aiTags,aiTagExcluded:excluded,organizationLog:[...(meta.organizationLog||[]).slice(-99),{at:new Date().toISOString(),category:meta.category,tags}]};
}

/** Explicit library-wide re-tagging. Only IDs/revisions and counters are persisted. */
export type BulkTagEntry={id:string;revision:number};
export type BulkTagJob={remaining:BulkTagEntry[];applied:number;skipped:number};
export function createBulkTagJob(rows:Pick<NoteIndex,'id'|'revision'|'note'>[]):BulkTagJob{
  const eligible=new Map<string,BulkTagEntry>();
  for(const row of rows){
    if(row.note?.trashedAt||row.note?.importState==='pending'||row.note?.aiTagDisabled)continue;
    const previous=eligible.get(row.id);
    if(!previous||previous.revision<row.revision)eligible.set(row.id,{id:row.id,revision:row.revision});
  }
  return {remaining:[...eligible.values()],applied:0,skipped:0};
}
export function advanceBulkTagJob(job:BulkTagJob,id:string,applied:boolean):BulkTagJob{
  if(!job.remaining.some(row=>row.id===id))return job;
  return {remaining:job.remaining.filter(row=>row.id!==id),applied:job.applied+Number(applied),skipped:job.skipped+Number(!applied)};
}
export function restoreBulkTagJob(value:unknown):BulkTagJob|null{
  if(!value||typeof value!=='object')return null;
  const job=value as BulkTagJob;
  if(!Array.isArray(job.remaining)||!Number.isSafeInteger(job.applied)||job.applied<0||!Number.isSafeInteger(job.skipped)||job.skipped<0||
    !job.remaining.every(row=>row&&/^(?:local-)?[a-f0-9]{32}$/i.test(row.id)&&Number.isSafeInteger(row.revision)&&row.revision>=0))return null;
  return {remaining:job.remaining,applied:job.applied,skipped:job.skipped};
}
