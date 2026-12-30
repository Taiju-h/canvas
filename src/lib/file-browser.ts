import type {NoteIndex} from './notes';
import {categoryPath,categoryParts,categoryPaths,inCategory} from './note-organization';
import {matchesFileTag} from './auto-tags';

export type FileBrowseMode='all'|'folder'|'category'|'tag';
/** null means all folders/categories; the empty path means unclassified. */
export type FileBrowseState={mode:FileBrowseMode;folder:string|null;category:string|null;tag:string};
export const defaultFileBrowse=():FileBrowseState=>({mode:'all',folder:null,category:null,tag:''});
export function readFileBrowse(raw:string|null):FileBrowseState{
  try{
    const value=JSON.parse(raw||'null');if(!value||!['all','folder','category','tag'].includes(value.mode))return defaultFileBrowse();
    return {mode:value.mode,folder:typeof value.folder==='string'?categoryPath(value.folder):null,category:typeof value.category==='string'?categoryPath(value.category):null,tag:typeof value.tag==='string'?value.tag:''};
  }catch{return defaultFileBrowse();}
}
export function browseMode(state:FileBrowseState,mode:FileBrowseMode):FileBrowseState{return {...state,mode};}
export function browseFolder(state:FileBrowseState,folder:string|null):FileBrowseState{return {...state,mode:'folder',folder};}
export function browseCategory(state:FileBrowseState,category:string|null):FileBrowseState{return {...state,mode:'category',category};}
export function browseTag(state:FileBrowseState,tag:string):FileBrowseState{return {...state,mode:'tag',tag};}
export function browsePath(state:FileBrowseState):string|null{return state.mode==='folder'?state.folder:state.mode==='category'?state.category:null;}
export function matchesFileBrowse(row:NoteIndex,state:FileBrowseState,includeChildren=true){
  if(state.mode==='tag')return matchesFileTag(row.note,state.tag);
  const selected=browsePath(state),path=categoryPath(row.note?.category||'');
  if(selected===null)return true;
  if(selected==='')return path==='';
  return state.mode==='folder'&&includeChildren?inCategory(path,selected):path===selected;
}
export function browseLabel(state:FileBrowseState){
  if(state.mode==='tag')return state.tag?'#'+state.tag:'すべてのタグ';
  const selected=browsePath(state);
  return selected===null?state.mode==='folder'?'すべてのフォルダ':state.mode==='category'?'すべてのカテゴリ':'すべてのメモ':selected||'未分類';
}
export function fileBrowserOptions(paths:string[],rows:NoteIndex[]){
  const active=rows.filter(row=>!row.note?.trashedAt&&row.note?.importState!=='pending');
  const direct=new Map<string,number>(),subtree=new Map<string,number>();
  for(const row of active){
    const path=categoryPath(row.note?.category||'');
    direct.set(path,(direct.get(path)||0)+1);
    for(const parent of (path?categoryPaths([path]):['']))subtree.set(parent,(subtree.get(parent)||0)+1);
  }
  const all=categoryPaths([...paths,...direct.keys()]);
  return {paths:all,direct,subtree,total:active.length};
}
export function folderOptions(paths:string[],selected:string|null){
  const trail=selected?categoryParts(selected).map((_,i,all)=>all.slice(0,i+1).join(' / ')):[];
  const children=(parent:string)=>paths.filter(path=>categoryParts(path).slice(0,-1).join(' / ')===parent);
  // A leaf shows its siblings for quick navigation; a branch shows its children.
  const childPaths=selected?children(selected):[];
  const parent=childPaths.length?selected!:trail.slice(0,-1).at(-1)||'';
  return {trail,choices:selected===null||selected===''?children(''):children(parent),atRoot:!parent};
}
export function remapFileBrowse(state:FileBrowseState,source:string,target:string,kind:'create'|'move'|'tag'|'delete',remove?:boolean):FileBrowseState{
  const remap=(value:string|null)=>value&&kind!=='create'&&inCategory(value,source)
    ?kind==='move'?target+categoryPath(value).slice(categoryPath(source).length)
      :kind==='delete'?(target||null):kind==='tag'&&remove?null:value
    :value;
  return {...state,folder:remap(state.folder),category:remap(state.category)};
}
