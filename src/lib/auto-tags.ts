import type {NoteMeta,NoteRecord} from './notes';

/** AI metadata is separate from user-maintained classification. */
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
  const limited=text.slice(0,16000);
  // Basis uses all text: editing beyond the API window still invalidates an old result.
  return{title:title.slice(0,160),text:limited,category:category.slice(0,200),basis:tagBasis(title,text,category)};
}
export type TagQueueEntry={id:string;basis:string};
export function enqueueTag(queue:TagQueueEntry[],entry:TagQueueEntry):TagQueueEntry[]{
  const existing=queue.find(q=>q.id===entry.id);
  if(existing?.basis===entry.basis)return queue;
  return [...queue.filter(q=>q.id!==entry.id),entry];
}
