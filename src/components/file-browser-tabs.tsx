import {Children,useEffect,useId,useRef,type ReactNode} from 'react';
import {Folder,Tags,Tag,ChevronRight,Plus,Settings2,LayoutGrid} from 'lucide-react';
import type {NoteIndex} from '@/lib/notes';
import {categoryParts} from '@/lib/note-organization';
import {fileColor,fileTagTabs,groupColor,tagKey} from '@/lib/auto-tags';
import {browseMode,browseFolder,browseCategory,browseTag,fileBrowserOptions,folderOptions,type FileBrowseState,type FileBrowseMode} from '@/lib/file-browser';

const scrollKey=(scope:string,row:string)=>'kn-file-filter-scroll-v1:'+scope+':'+row;
// The strip is native horizontal scroll (touch/trackpad), with wheel support for
// a desktop mouse. Remember scroll separately for each mode and folder level.
function Strip({scope,row,label,children,role='group'}:{scope:string;row:string;label:string;children:ReactNode;role?:'group'|'tablist'}){
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const el=ref.current;if(!el)return;
    const restore=()=>{
      try{
        const saved=localStorage.getItem(scrollKey(scope,row));
        if(saved!==null){el.scrollLeft=Number(saved)||0;return;}
      }catch{}
      const selected=el.querySelector<HTMLElement>('[aria-pressed=true],[aria-selected=true]');
      if(selected)el.scrollLeft+=Math.max(0,selected.getBoundingClientRect().left-el.getBoundingClientRect().left-(el.clientWidth-selected.offsetWidth)/2);
    };
    restore();
    // If the account's index arrives after the saved strip is mounted, restore
    // once its buttons have measurable widths.
    if(!el.scrollWidth||el.scrollWidth<=el.clientWidth){const frame=requestAnimationFrame(restore);return()=>cancelAnimationFrame(frame);}
  },[scope,row,Children.count(children)]);
  useEffect(()=>{
    const el=ref.current;if(!el)return;
    const wheel=(e:WheelEvent)=>{if(Math.abs(e.deltaX)>=Math.abs(e.deltaY)||el.scrollWidth<=el.clientWidth)return;const before=el.scrollLeft;el.scrollLeft+=e.deltaY;if(el.scrollLeft!==before)e.preventDefault();};
    el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);
  },[]);
  return <div ref={ref} className="kn-file-filter-strip" role={role} aria-label={label}
    onScroll={e=>{try{localStorage.setItem(scrollKey(scope,row),String(e.currentTarget.scrollLeft));}catch{}}}>{children}</div>;

}
const modes:{id:FileBrowseMode;label:string;icon:typeof Folder}[]=[{id:'all',label:'すべて',icon:LayoutGrid},{id:'folder',label:'フォルダ',icon:Folder},{id:'category',label:'カテゴリ',icon:Tags},{id:'tag',label:'タグ',icon:Tag}];

export default function FileBrowserTabs({state,onChange,paths,rows,scope,includeChildren=true,disabled=false,onCreateFolder,onManageFolders,onOpenTree}:{state:FileBrowseState;onChange:(value:FileBrowseState)=>void;paths:string[];rows:NoteIndex[];scope:string;includeChildren?:boolean;disabled?:boolean;onCreateFolder?:()=>void;onManageFolders?:()=>void;onOpenTree?:()=>void}){
  const panelId=useId();
  const options=fileBrowserOptions(paths,rows);
  const folder=folderOptions(options.paths,state.folder);
  const tags=state.mode==='tag'?fileTagTabs(rows):[];
  function folderButton(path:string|null,caption:string,count?:number,crumb=false){
    const c=groupColor(path||'');return <button key={path===null?'all':'path:'+path} type="button" aria-pressed={state.folder===path} title={path||caption} disabled={disabled}
      style={crumb?undefined:{background:c.background,color:c.foreground}} onClick={()=>onChange(browseFolder(state,path))}>{crumb?null:<Folder size={13}/>}<span>{caption}</span>{count!==undefined&&<small>{count}</small>}</button>;
  }
  function categoryButton(path:string|null,caption:string,count:number){
    const c=groupColor(path||'');return <button key={path===null?'all':'path:'+path} type="button" aria-pressed={state.category===path} disabled={disabled}
      title={path||caption} style={{background:c.background,color:c.foreground}} onClick={()=>onChange(browseCategory(state,path))}><span>{caption}</span><small>{count}</small></button>;
  }
  return <nav className="kn-file-filters" aria-label="ファイルの絞り込み">
    <Strip scope={scope} row="modes" label="表示の切り替え" role="tablist">
      {modes.map(({id,label,icon:Icon},i)=><button key={id} id={panelId+'-'+id} type="button" role="tab" aria-selected={state.mode===id} aria-controls={panelId} tabIndex={state.mode===id?0:-1} disabled={disabled}
        onClick={()=>onChange(browseMode(state,id))}
        onKeyDown={e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const index=e.key==='Home'?0:e.key==='End'?modes.length-1:(i+(e.key==='ArrowRight'?1:modes.length-1))%modes.length;onChange(browseMode(state,modes[index].id));document.getElementById(panelId+'-'+modes[index].id)?.focus();}}><Icon size={15}/>{label}</button>)}
    </Strip>
    <div id={panelId} role="tabpanel" aria-labelledby={panelId+'-'+state.mode} hidden={state.mode==='all'} className="kn-file-filter-panel">
      {state.mode==='folder'&&<>
        {!!folder.trail.length&&<Strip key={'folder-trail:'+folder.trail.join('/')} scope={scope} row={'folder-trail:'+folder.trail.join('/')} label="フォルダの階層">
          {folderButton(null,'全体',undefined,true)}{folder.trail.map(path=>folderButton(path,categoryParts(path).at(-1)!,undefined,true))}
        </Strip>}
        <Strip key={'folders:'+folder.trail.join('/')} scope={scope} row={'folders:'+folder.trail.join('/')} label="フォルダで絞り込み">
          {!folder.trail.length&&folderButton(null,'すべてのフォルダ',options.total)}
          {folder.atRoot&&folderButton('','未分類',options.direct.get('')||0)}
          {folder.choices.map(path=>folderButton(path,categoryParts(path).at(-1)!,(includeChildren?options.subtree:options.direct).get(path)||0))}
        </Strip>
        {(onCreateFolder||onManageFolders||onOpenTree)&&<div className="kn-file-filter-actions">{onCreateFolder&&<button type="button" disabled={disabled} onClick={onCreateFolder} aria-label="カテゴリを追加"><Plus size={14}/>追加</button>}{onManageFolders&&<button type="button" disabled={disabled} onClick={onManageFolders} aria-label="カテゴリを管理"><Settings2 size={14}/>管理</button>}{onOpenTree&&<button type="button" disabled={disabled} onClick={onOpenTree} aria-label="カテゴリを選ぶ" className="notes-category-open"><Folder size={13}/>階層表示<ChevronRight size={13}/></button>}</div>}
      </>}
      {state.mode==='category'&&<Strip key="categories" scope={scope} row="categories" label="カテゴリで絞り込み">
        {categoryButton(null,'すべてのカテゴリ',options.total)}
        {categoryButton('','未分類',options.direct.get('')||0)}
        {options.paths.map(path=>categoryButton(path,path,options.direct.get(path)||0))}
        {state.category!==null&&!!state.category&&!options.paths.includes(state.category)&&categoryButton(state.category,state.category,0)}
      </Strip>}
      {state.mode==='tag'&&<Strip key="tags" scope={scope} row="tags" label="タグで絞り込み">
        <button type="button" aria-pressed={!state.tag} disabled={disabled} onClick={()=>onChange(browseTag(state,''))}>すべてのタグ</button>
        {tags.map(t=>{const c=fileColor(t.key);return <button type="button" key={t.key} aria-pressed={tagKey(state.tag)===t.key} disabled={disabled} style={{background:c.background,color:c.foreground}} onClick={()=>onChange(browseTag(state,t.label))} title={'#'+t.label+' '+t.count+'件'}><span>#{t.label}</span><small>{t.count}</small></button>;})}
        {!!state.tag&&!tags.some(t=>t.key===tagKey(state.tag))&&<button type="button" aria-pressed disabled={disabled} onClick={()=>onChange(browseTag(state,''))}>#{state.tag} ×</button>}
      </Strip>}
    </div>
  </nav>;
}
