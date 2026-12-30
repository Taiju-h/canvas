import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const server=await createServer({server:{middlewareMode:true},optimizeDeps:{noDiscovery:true,include:[]}});
const {defaultFileBrowse,readFileBrowse,browseMode,browseFolder,browseCategory,browseTag,matchesFileBrowse,fileBrowserOptions,folderOptions,remapFileBrowse}=await server.ssrLoadModule('/src/lib/file-browser.ts');
const {default:FileBrowserTabs}=await server.ssrLoadModule('/src/components/file-browser-tabs.tsx');
after(()=>server.close());
const item=(category,tags=[],extra={})=>({id:category,title:category,note:{category,tags,...extra},revision:1,updated_at:1});
const rows=[item('仕事',['重要']),item('仕事 / 開発',['調査']),item('仕事 / 開発 / 設計',['重要']),item('私用',['重要']),item('',[]),item('ゴミ箱',['重要'],{trashedAt:'now'}),item('途中',['重要'],{importState:'pending'})];
const paths=['仕事','仕事 / 開発','仕事 / 開発 / 設計','私用','空フォルダ'];
const selectIds=state=>rows.filter(row=>!row.note.trashedAt&&row.note.importState!=='pending'&&matchesFileBrowse(row,state)).map(r=>r.id);
test('switching tabs is exclusive, preserves each prior choice and reload restores the active tab',()=>{
 let state=browseFolder(defaultFileBrowse(),'仕事 / 開発');
 assert.deepEqual(selectIds(state),['仕事 / 開発','仕事 / 開発 / 設計']);
 state=browseCategory(state,'私用');assert.deepEqual(selectIds(state),['私用']);
 state=browseTag(state,'重要');assert.deepEqual(selectIds(state),['仕事','仕事 / 開発 / 設計','私用']);
 const restored=readFileBrowse(JSON.stringify(state));
 assert.deepEqual(restored,state);
 assert.deepEqual(selectIds(browseMode(restored,'folder')),['仕事 / 開発','仕事 / 開発 / 設計']);
 assert.deepEqual(selectIds(browseMode(restored,'category')),['私用']);
 assert.deepEqual(selectIds(browseMode(restored,'tag')),['仕事','仕事 / 開発 / 設計','私用']);
 assert.deepEqual(selectIds(browseCategory(restored,'')),['']);
 assert.deepEqual(selectIds(browseFolder(restored,'')),['']);
 assert.deepEqual(readFileBrowse('bad'),defaultFileBrowse());
});
test('folder navigation preserves hierarchy and supports empty folders, while category counts are exact',()=>{
 const opts=fileBrowserOptions(paths,rows);
 assert.deepEqual(opts.paths,paths.sort((a,b)=>a.localeCompare(b,'ja')));
 assert.equal(opts.direct.get('仕事 / 開発'),1);
 assert.equal(opts.subtree.get('仕事 / 開発'),2);
 assert.ok(!opts.paths.includes('ゴミ箱'));
 assert.ok(!opts.paths.includes('途中'));
 assert.ok(folderOptions(opts.paths,null).choices.includes('空フォルダ'));
 assert.deepEqual(folderOptions(opts.paths,'仕事').choices,['仕事 / 開発']);
 assert.deepEqual(folderOptions(opts.paths,'仕事 / 開発').trail,['仕事','仕事 / 開発']);
 assert.deepEqual(folderOptions(opts.paths,'仕事 / 開発 / 設計').choices,['仕事 / 開発 / 設計']);
 assert.equal(matchesFileBrowse(rows[2],browseFolder(defaultFileBrowse(),'仕事 / 開発'),false),false);
});
test('renaming a folder remaps remembered category paths without changing tags',()=>{
 const state={mode:'tag',folder:'仕事 / 開発',category:'仕事 / 開発 / 設計',tag:'重要'};
 assert.deepEqual(remapFileBrowse(state,'仕事 / 開発','資料','move'),{...state,folder:'資料',category:'資料 / 設計'});
 assert.deepEqual(remapFileBrowse(state,'仕事 / 開発','','delete'),{...state,folder:null,category:null});
});
test('rendered navigation exposes exactly one active filter strip and no select menus',()=>{
 const state={mode:'folder',folder:'仕事 / 開発',category:'私用',tag:'重要'};
 for(const [mode,label] of [['folder','フォルダで絞り込み'],['category','カテゴリで絞り込み'],['tag','タグで絞り込み'],['all',null]]){
   const html=renderToStaticMarkup(React.createElement(FileBrowserTabs,{state:browseMode(state,mode),onChange:()=>{},paths,rows,scope:'fixture'}));
   assert.doesNotMatch(html,/<select/);
   for(const name of ['フォルダで絞り込み','カテゴリで絞り込み','タグで絞り込み']){
     assert.equal(html.includes('aria-label="'+name+'"'),name===label);
   }
   assert.equal((html.match(/aria-selected="true"/g)||[]).length,1);
 }
});
