import type {NoteIndex} from './notes';
import {allNoteTags,wellFormedBotText} from './auto-tags';

export const BOT_SEARCH_LIMIT=24;
export type BotCandidate={id:string;ref:number;title:string;category:string;tags:string[];excerpt:string;updatedAt:number};
export type BotSource={ref:number;quote:string;reason:string};
export type BotAnswer={answer:string;sources:BotSource[]};
export type BotExchange={question:string;answer:string};
const fold=(v:string)=>v.normalize('NFKC').toLocaleLowerCase();
const ignore=new Set(['メモ','ノート','こと','もの','前','以前','最近','内容','教え','探し','検索','関連','情報','何','どう','ある','ない','です','ます','した','する','the','and','what','about','note','notes','find','show','for','with']);
export function eligibleBotNotes(rows:NoteIndex[]):NoteIndex[]{
  return rows.filter(r=>!r.note?.trashedAt&&!r.note?.aiTagDisabled&&r.note?.importState!=='pending'&&!!(r.title.trim()||r.searchText?.trim()||r.excerpt?.trim()));
}
export function searchVocabulary(rows:NoteIndex[]){
  const counts=new Map<string,number>();
  for(const row of eligibleBotNotes(rows))for(const tag of allNoteTags(row.note))if(tag.length>0&&tag.length<=80)counts.set(tag,(counts.get(tag)||0)+1);
  return [...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,80).map(([tag])=>tag);
}
function words(query:string):string[]{
  // Word segmentation supports Japanese without requiring explicit spaces.
  const clean=fold(query);
  if(typeof Intl.Segmenter==='function'){
    const parts=[...new Intl.Segmenter('ja',{granularity:'word'}).segment(clean)];
    return parts.filter(p=>p.isWordLike).map(p=>p.segment);
  }
  return clean.match(/[\p{L}\p{N}]+/gu)||[];
}
export function botTerms(question:string,expanded:unknown=[]):string[]{
  const seen=new Set<string>(),result:string[]=[];
  const add=(raw:string)=>{
    const t=fold(raw).trim();
    if(t.length<2||t.length>80||ignore.has(t)||!/[\p{L}\p{N}]/u.test(t)||/^[\p{Script=Hiragana}ー]+$/u.test(t)&&t.length<4||seen.has(t))return;
    seen.add(t);result.push(t);
  };
  if(Array.isArray(expanded))for(const v of expanded.slice(0,16))if(typeof v==='string')add(v);
  for(const t of words(question))add(t);
  // Fallback for combined CJK phrases, without letting common stop words dominate.
  if(typeof Intl.Segmenter!=='function')for(const run of fold(question).match(/[\p{Script=Han}\p{Script=Katakana}ー]{3,}/gu)||[])for(let i=0;i<run.length-1;i++)add(run.slice(i,i+2));
  return result.slice(0,28);
}
function snippet(text:string,terms:string[],weights:Map<string,number>):string{
  const clean=wellFormedBotText(text.trim());
  if(clean.length<=900)return clean;
  const normalized=fold(clean),hits=terms.flatMap(t=>{const p=normalized.indexOf(t);return p<0?[]:[{p,w:weights.get(t)||1}];}).sort((a,b)=>b.w-a.w);
  if(!hits.length)return wellFormedBotText(clean.slice(0,900));
  // Select windows around rare matches, including matches far from the beginning.
  const windows:{start:number;end:number}[]=[];
  for(const h of hits){
    if(windows.length>=3)break;
    if(windows.some(w=>h.p>=w.start&&h.p<w.end))continue;
    const start=Math.max(0,h.p-105),end=Math.min(clean.length,start+285);
    windows.push({start,end});
  }
  return wellFormedBotText(windows.sort((a,b)=>a.start-b.start).map(w=>(w.start?'…':'')+clean.slice(w.start,w.end)+(w.end<clean.length?'…':'')).join('\n').slice(0,900));
}
export function rankBotNotes(rows:NoteIndex[],terms:string[],limit=BOT_SEARCH_LIMIT):BotCandidate[]{
  const items=eligibleBotNotes(rows).map(row=>{
    const tags=allNoteTags(row.note).slice(0,24),body=row.searchText||row.excerpt||'';
    return {row,tags,body,title:fold(row.title),category:fold(row.note?.category||''),tagText:fold(tags.join(' ')),text:fold(body)};
  });
  const weights=new Map<string,number>();
  for(const t of terms){
    let count=0;
    for(const r of items)if(r.title.includes(t)||r.category.includes(t)||r.tagText.includes(t)||r.text.includes(t))count++;
    weights.set(t,1+Math.log((items.length+1)/(count+1)));
  }
  return items.map(item=>{
    let score=0;
    for(const term of terms){
      const hit=(item.title.includes(term)?6:0)+(item.tagText.includes(term)?5:0)+(item.category.includes(term)?2:0)+(item.text.includes(term)?2:0);
      score+=hit*(weights.get(term)||1);
    }
    return {item,score};
  }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score||b.item.row.updated_at-a.item.row.updated_at||a.item.row.id.localeCompare(b.item.row.id))
    .slice(0,limit).map(({item},i)=>({id:item.row.id,ref:i+1,title:item.row.title.slice(0,160),category:(item.row.note?.category||'').slice(0,160),tags:item.tags.map(t=>t.slice(0,80)),excerpt:snippet(item.body,terms,weights),updatedAt:item.row.updated_at}));
}
/** Only numbered references and bounded text go to OpenAI; never actual note IDs. */
export function candidatePayload(candidates:BotCandidate[]){
  return candidates.map(({id:_,...rest})=>rest);
}
export function verifiedBotAnswer(value:unknown,candidates:BotCandidate[]):BotAnswer{
  if(!value||typeof value!=='object')throw new Error('BOTの応答を確認できませんでした');
  const data=value as {answer?:unknown;sources?:unknown};
  if(typeof data.answer!=='string'||!Array.isArray(data.sources))throw new Error('BOTの応答形式が不正です');
  const sources:BotSource[]=[],seen=new Set<number>();
  for(const value of data.sources){
    if(!value||typeof value!=='object')continue;
    const {ref,quote,reason}=value as BotSource;
    const candidate=candidates.find(c=>c.ref===ref);
    if(!candidate||seen.has(ref)||typeof quote!=='string'||quote.length<3||quote.length>220||!candidate.excerpt.includes(quote)||typeof reason!=='string')continue;
    seen.add(ref);sources.push({ref,quote,reason:reason.slice(0,200)});if(sources.length===8)break;
  }
  const answer=data.answer.trim().slice(0,2400);
  const citations=[...answer.matchAll(/\[(\d+)\]/g)].map(match=>Number(match[1]));
  const supported=citations.length>0&&citations.every(ref=>seen.has(ref));
  return {answer:!sources.length?'関連するメモを確実に特定できませんでした。固有名詞や時期など、別の言葉で聞いてみてください。':supported?answer:'回答の根拠をすべて確認できなかったため、関連メモの引用を表示します。',sources};
}
