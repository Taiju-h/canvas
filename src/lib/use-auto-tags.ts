import {useEffect,useRef,useState} from 'react';
import {api,plainText} from './notes';
import {allNoteTags,buildTagSource,enqueueTag,normalizeTags,type TagQueueEntry} from './auto-tags';
import {isIdleFor} from './idle-sync';
import {networkAvailable} from './network';
import type {useNotes} from './use-notes';

export type BotStatus='off'|'idle'|'queued'|'thinking'|'offline'|'error';
const cacheKey=(accountId:string)=>'kn-auto-tag-queue:'+accountId;
const enabledKey=(accountId:string)=>'kn-auto-tag-enabled:'+accountId;
function readQueue(accountId:string):TagQueueEntry[]{
  try{const raw=JSON.parse(localStorage.getItem(cacheKey(accountId))||'[]');return Array.isArray(raw)?raw.filter(q=>q&&typeof q.id==='string'&&typeof q.basis==='string'):[];}catch{return[];}
}
function readEnabled(accountId:string){try{return localStorage.getItem(enabledKey(accountId))==='on';}catch{return false;}}
/** User opt-in is account-scoped and device-local. Queue stores IDs/change detectors, not memo text. */
export function useAutoTags(accountId:string,store:ReturnType<typeof useNotes>,allowed:boolean){
  const [enabled,setEnabledState]=useState(()=>allowed&&readEnabled(accountId));
  const [status,setStatus]=useState<BotStatus>(()=>enabled?(readQueue(accountId).length?'queued':'idle'):'off');
  const [count,setCount]=useState(()=>readQueue(accountId).length);
  const [message,setMessage]=useState('');
  const queue=useRef(readQueue(accountId)),latest=useRef(store);latest.current=store;
  const active=useRef(enabled&&allowed);active.current=enabled&&allowed;
  const live=useRef(true),running=useRef(false),controller=useRef<AbortController|null>(null),retryAt=useRef(0),lastRequest=useRef(0);
  const previous=useRef<{id:string;basis:string}|null>(null);
  function replaceQueue(next:TagQueueEntry[]){
    queue.current=next;try{localStorage.setItem(cacheKey(accountId),JSON.stringify(next));}catch{/* the current session still retains the queue */}
    if(live.current)setCount(next.length);
  }
  function enqueue(id:string,basis:string){
    const next=enqueueTag(queue.current,{id,basis});if(next!==queue.current)replaceQueue(next);
    if(live.current&&active.current&&!running.current)setStatus(networkAvailable()?'queued':'offline');
  }
  function enable(value:boolean){
    if(!allowed)return;
    if(value&&!window.confirm('ChatGPT BOTを有効にしますか？\n入力したメモの文章・タイトル・分類・既存タグ名をOpenAI APIへ送信して自動タグを作成します。画像や添付ファイルは送信しません。API利用料がかかる場合があります。いつでも停止できます。'))return;
    active.current=value;setEnabledState(value);setStatus(value?'idle':'off');setMessage('');
    try{localStorage.setItem(enabledKey(accountId),value?'on':'off');}catch{}
    controller.current?.abort();
    if(!value){replaceQueue([]);return;}
    retryAt.current=0;const record=latest.current.record,source=record&&buildTagSource(record,plainText);
    if(record&&source&&record.content.note?.aiTagBasis!==source.basis)enqueue(record.id,source.basis);
  }
  function credentialsChanged(){
    controller.current?.abort();retryAt.current=0;lastRequest.current=0;setMessage('');
    if(active.current)setStatus(queue.current.length?'queued':'idle');
  }
  function refresh(){
    if(!active.current)return;
    const record=latest.current.record,source=record&&buildTagSource(record,plainText);
    if(record&&source&&record.content.note?.aiTagBasis!==source.basis){retryAt.current=0;enqueue(record.id,source.basis);}
  }
  useEffect(()=>{
    if(!enabled||!allowed)return;
    const record=store.record,source=record&&buildTagSource(record,plainText);
    if(!record||!source){previous.current=null;return;}
    const before=previous.current;previous.current={id:record.id,basis:source.basis};
    const promoted=before&&before.id!==record.id&&store.resolveId(before.id)===record.id;
    if(promoted&&queue.current.some(q=>q.id===before!.id)){
      replaceQueue(queue.current.map(q=>q.id===before!.id?{...q,id:record.id}:q));
    }
    if(record.content.note?.aiTagBasis===source.basis)return;
    // Analyze notes being edited, not a bulk sweep of the existing library.
    if(record.dirty||before?.id===record.id&&before.basis!==source.basis)enqueue(record.id,source.basis);
  },[enabled,allowed,store.record?.id,store.record?.title,store.record?.content]);
  useEffect(()=>{
    live.current=true;
    const tick=async()=>{
      if(!active.current||!queue.current.length||running.current)return;
      if(!networkAvailable()){setStatus('offline');return;}
      if(Date.now()<retryAt.current||Date.now()-lastRequest.current<30000||!isIdleFor(12000))return;
      const entry=queue.current[0];running.current=true;
      let request:AbortController|null=null;
      try{
        const record=await latest.current.readForAutoTags(entry.id);
        if(!active.current||!live.current)return;
        const source=record&&buildTagSource(record,plainText);
        if(!record||!source||record.content.note?.aiTagBasis===source.basis){
          replaceQueue(queue.current.filter(q=>q.id!==entry.id||q.basis!==entry.basis));setStatus(queue.current.length?'queued':'idle');return;
        }
        // A newer edit may have been queued while local storage was read.
        if(queue.current.find(q=>q.id===entry.id)?.basis!==entry.basis)return;
        if(!isIdleFor(12000))return;
        request=new AbortController();controller.current=request;
        setStatus('thinking');setMessage('');lastRequest.current=Date.now();
        const vocabulary=normalizeTags(latest.current.list.filter(row=>!row.note?.trashedAt).flatMap(row=>allNoteTags(row.note)),80);
        const response=await api('/api/ai/tags',{method:'POST',signal:request.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({title:source.title,text:source.text,category:source.category,manualTags:normalizeTags(record.content.note?.tags,50),vocabulary})});
        const result=await response.json() as {tags?:unknown};
        if(!Array.isArray(result.tags))throw new Error('AIタグの形式が不正です');
        if(!active.current||!live.current||request.signal.aborted)return;
        const applied=await latest.current.applyAutoTags(record.id,source.basis,result.tags,()=>active.current&&live.current&&!request?.signal.aborted);
        if(applied)replaceQueue(queue.current.filter(q=>q.id!==entry.id||q.basis!==entry.basis));
        else{
          const newer=await latest.current.readForAutoTags(record.id);
          const nextSource=newer&&buildTagSource(newer,plainText);
          if(nextSource&&nextSource.basis!==source.basis)enqueue(newer!.id,nextSource.basis);
          replaceQueue(queue.current.filter(q=>q.id!==entry.id||q.basis!==entry.basis));
        }
        if(active.current)setStatus(queue.current.length?'queued':'idle');
      }catch(error){
        if(!active.current||!live.current||request?.signal.aborted)return;
        const statusCode=(error as {status?:number})?.status;retryAt.current=[401,403,503].includes(statusCode||0)?Infinity:Date.now()+5*60000;setStatus('error');setMessage(error instanceof Error?error.message:'AI接続を確認してください');
      }finally{running.current=false;if(controller.current===request)controller.current=null;}
    };
    const timer=setInterval(()=>void tick(),2000);
    const online=()=>{if(active.current&&queue.current.length&&networkAvailable()){retryAt.current=0;setStatus('queued');}};
    addEventListener('online',online);addEventListener('kaerunote-session-online',online);
    return()=>{live.current=false;controller.current?.abort();clearInterval(timer);removeEventListener('online',online);removeEventListener('kaerunote-session-online',online);};
  },[accountId]);
  return{enabled:enabled&&allowed,status:enabled&&allowed?status:'off' as BotStatus,count,message,enable,refresh,credentialsChanged};
}
