import {useEffect,useRef,useState} from 'react';
import {ArrowUp,BookOpen,Settings2,Sparkles,X} from 'lucide-react';
import type {NoteIndex} from '@/lib/notes';
import {botTerms,candidatePayload,eligibleBotNotes,rankBotNotes,searchVocabulary,verifiedBotAnswer,type BotCandidate,type BotAnswer} from '@/lib/bot-search';
import {requestBotSearch} from '@/lib/bot-credentials';

type Turn={question:string;result:BotAnswer;candidates:BotCandidate[];count:number};
export default function BotSearchDialog({open,accountId,rows,ready,onClose,onOpenNote,onSettings}:{open:boolean;accountId:string;rows:NoteIndex[];ready:boolean;onClose:()=>void;onOpenNote:(id:string)=>void;onSettings:()=>void}){
  const [question,setQuestion]=useState(''),[turns,setTurns]=useState<Turn[]>([]),[phase,setPhase]=useState(''),[error,setError]=useState('');
  const controller=useRef<AbortController|null>(null),consent=useRef(false),liveRows=useRef(rows),scroll=useRef<HTMLDivElement>(null);
  liveRows.current=rows;
  useEffect(()=>{if(!open){controller.current?.abort();controller.current=null;setPhase('');}},[open]);
  useEffect(()=>()=>controller.current?.abort(),[]);
  useEffect(()=>{if(open&&scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight;},[turns,phase,error,open]);
  async function submit(){
    const text=question.trim();if(!text||controller.current||!ready)return;
    if(!eligibleBotNotes(liveRows.current).length){setError('検索できるメモがまだありません。メモを作成してください。');return;}
    if(!consent.current){
      if(!window.confirm('BOTに質問しますか？\n質問・直近の会話・タグ名と関連メモの本文抜粋をOpenAI APIへ送信します。画像・添付ファイル本体は送りません。「AIに送信しない」メモは除外します。API利用料がかかる場合があります。'))return;
      consent.current=true;
    }
    const request=new AbortController();controller.current=request;setError('');setPhase('検索語を考えています…');
    const allowedIds=new Set(eligibleBotNotes(liveRows.current).map(row=>row.id));
    const history=turns.filter(t=>t.result.sources.every(source=>t.candidates.some(c=>c.ref===source.ref&&allowedIds.has(c.id)))).slice(-2).map(t=>({question:t.question,answer:(t.result.answer+'\n参照メモ：'+t.result.sources.map(source=>{const c=t.candidates.find(c=>c.ref===source.ref);return c?c.title+'：'+source.quote:'';}).join(' / ')).slice(0,1000)}));
    try{
      const expanded=await requestBotSearch(accountId,{phase:'expand',question:text,history,vocabulary:searchVocabulary(liveRows.current)},request.signal);
      if(request.signal.aborted)return;
      const terms=botTerms(text,expanded.terms);
      const eligible=eligibleBotNotes(liveRows.current);
      const candidates=rankBotNotes(eligible,terms);
      let result:BotAnswer;
      if(!candidates.length)result={answer:'読み込まれているメモから検索候補が見つかりませんでした。別の言葉や固有名詞で聞いてみてください。',sources:[]};
      else{
        setPhase('関連メモを読んでいます…');
        const value=await requestBotSearch(accountId,{phase:'answer',question:text,history,candidates:candidatePayload(candidates)},request.signal);
        if(request.signal.aborted)return;
        result=verifiedBotAnswer(value,candidates);
      }
      if(request.signal.aborted)return;
      setTurns(old=>[...old,{question:text,result,candidates,count:eligible.length}].slice(-8));setQuestion('');
    }catch(e){if(!request.signal.aborted)setError(e instanceof Error?e.message:'BOTに接続できませんでした');}
    finally{if(controller.current===request){controller.current=null;setPhase('');}}
  }
  function close(){controller.current?.abort();controller.current=null;setPhase('');onClose();}
  if(!open)return null;
  return <div className="notes-modal kn-bot-modal kn-bot-search-modal">
    <section role="dialog" aria-modal="true" aria-labelledby="kn-bot-search-title">
      <header className="notes-settings-title"><h2 id="kn-bot-search-title"><Sparkles size={20}/> BOTに聞く</h2><div><button aria-label="BOTのAPIキー・設定" title="APIキー・設定" onClick={()=>{close();onSettings();}}><Settings2 size={20}/></button><button aria-label="BOT検索を閉じる" onClick={close}><X size={20}/></button></div></header>
      <div className="kn-bot-conversation" ref={scroll}>
        {!turns.length&&<div className="kn-bot-start"><p>以前メモしたことを、覚えている言葉で聞いてください。</p><button className="kn-bot-example" onClick={()=>setQuestion('以前の打ち合わせで決めたことを探して')}>以前の打ち合わせで決めたことを探して</button></div>}
        {turns.map((turn,i)=><article className="kn-bot-turn" key={i}>
          <div className="kn-bot-question">{turn.question}</div>
          <div className="kn-bot-answer"><p>{turn.result.answer}</p>
            {turn.result.sources.map(source=>{
              const candidate=turn.candidates.find(c=>c.ref===source.ref);if(!candidate)return null;
              const current=eligibleBotNotes(rows).find(r=>r.id===candidate.id);
              if(!current)return null;
              return <button key={source.ref} className="kn-bot-source" onClick={()=>{close();onOpenNote(candidate.id);}}><strong><BookOpen size={16}/> [{source.ref}] {current.title||candidate.title}</strong><span>{source.quote}</span><small>{source.reason}</small></button>;
            })}
            <small className="kn-bot-scope">{turn.count}件の読み込み済みメモから候補 {turn.candidates.length}件を検索</small>
          </div>
        </article>)}
        {phase&&<p className="kn-bot-status" role="status"><Sparkles size={16}/>{phase}</p>}
        {error&&<p className="kn-home-error" role="alert">{error}</p>}
      </div>
      <div className="kn-bot-search-controls">
        {turns.length>0&&<button className="kn-bot-clear" disabled={!!phase} onClick={()=>{setTurns([]);setError('');}}>新しい会話</button>}
        <form onSubmit={e=>{e.preventDefault();void submit();}}>
          <textarea aria-label="BOTへの質問" placeholder="思い出したいメモについて質問" rows={2} maxLength={600} value={question} onChange={e=>setQuestion(e.target.value)} disabled={!!phase} onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();void submit();}}}/>
          <button className="notes-primary" type="submit" aria-label="BOTに質問する" disabled={!question.trim()||!!phase||!ready}><ArrowUp size={20}/></button>
        </form>
        <small>{ready?'関連候補の抜粋のみAPIへ送信・会話は端末に保存しません':'メモを読み込み中…'}</small>
      </div>
    </section>
  </div>;
}
