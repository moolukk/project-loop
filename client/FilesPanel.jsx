import React, {useEffect,useMemo,useRef,useState} from 'react';
import {File, Folder, FolderOpen, Search, CornerUpRight, X} from 'lucide-react';
import {useLocale} from './i18n.jsx';
import {fileTree,indexFolder,readSource} from './file-index.js';
import './files.css';

function SourceLine({text,path,needle}) {
  if(needle && text.toLowerCase().includes(needle.toLowerCase())){
    const at=text.toLowerCase().indexOf(needle.toLowerCase());
    return <>{text.slice(0,at)}<mark>{text.slice(at,at+needle.length)}</mark>{text.slice(at+needle.length)}</>;
  }
  if(text.length>3000 || !/\.(?:[cm]?[jt]sx?|json|py|go|rs|swift|java|c|cpp|h)$/i.test(path))return text || ' ';
  return (text.match(/\/\/.*$|#[^!].*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:export|import|from|function|const|let|return|if|else|async|await|def|class|func|true|false|null|None|struct|fn|pub)\b|\b\d+(?:\.\d+)?\b|\s+|[\p{L}_$][\p{L}\p{N}_$]*|./gu)||[' ']).map((token,i)=>{
    const kind=/^(?:\/\/|#)/.test(token)?'comment':/^["']/.test(token)?'string':/^(?:export|import|from|function|const|let|return|if|else|async|await|def|class|func|true|false|null|None|struct|fn|pub)$/.test(token)?'keyword':/^\d/.test(token)?'number':null;
    return kind?<span key={i} className={'syntax-'+kind}>{token}</span>:token;
  });
}
function Branch({tree,choose,path,prefix=''}) {
  return [...tree].sort(([a,v],[b,w]) => Number(typeof v === 'string') - Number(typeof w === 'string') || a.localeCompare(b)).map(([name,value]) =>
    typeof value === 'string' ? <button type="button" key={name} aria-current={value===path?"page":undefined} title={value} onClick={()=>choose(value,1)}><File size={13}/>{name}</button> :
    <details key={name} open={path?.startsWith(prefix+name+'/') || undefined}><summary><Folder size={13}/>{name}</summary><div><Branch tree={value} choose={choose} path={path} prefix={prefix+name+'/'}/></div></details>);
}
export function FilesPanel({desk,target,share}) {
  const {t}=useLocale();
  const [files,setFiles]=useState(desk.files || new Map());
  const [tabs,setTabs]=useState(desk.tabs || []);
  const [position,setPosition]=useState(target || desk.position || null);
  const [query,setQuery]=useState('');
  const [needle,setNeedle]=useState('');
  const [result,setResult]=useState({});
  const search=useRef(null), code=useRef(null), generation=useRef(0);
  const [mode,setMode]=useState(desk.searchMode || 'name');
  const [scan,setScan]=useState(null);
  function focusSearch(next) {
    setMode(next); setQuery(''); setScan(null); generation.current++;
    search.current?.focus();
  }
  async function searchContents() {
    const token=++generation.current, term=query.trim().toLowerCase();
    if (!term) {setScan(null);return;}
    setScan({busy:true,hits:[]});
    const found=[];
    for(let i=0;i<listing.length && found.length<100;i+=6) {
      if(token!==generation.current)return;
      const batch=listing.slice(i,i+6);
      const sources=await Promise.all(batch.map(name=>readSource(files.get(name)).catch(()=>[])));
      for(let j=0;j<batch.length;j++)for(let k=0;k<sources[j].length && found.length<100;k++) {
        const line=sources[j][k],at=line.toLowerCase().indexOf(term);
        if(at>=0)found.push({name:batch[j],line:k+1,snippet:line.slice(Math.max(0,at-30),at+90)});
      }
    }
    if(token===generation.current)setScan({busy:false,hits:found});
  }
  useEffect(()=>{if(desk.searchMode) {focusSearch(desk.searchMode);desk.searchMode=null;}return ()=>{generation.current++;};},[]);

  const path=position?.path;
  const listing=useMemo(()=>[...files.keys()].sort(),[files]);
  const tree=useMemo(()=>fileTree(listing),[listing]);
  const quick=query.trim().match(/^(.*?)(?::(\d+))?$/);
  const matches=quick?.[1] ? listing.filter(name=>name.toLowerCase().includes(quick[1].toLowerCase())).slice(0,80) : [];
  const lines=result.file === files.get(path) ? result.lines : null;
  const selected=lines ? Math.min(position.line,lines.length) : position?.line;
  function choose(name,line) {
    const next={path:name,line}; desk.position=next; setPosition(next);
    const list=(desk.tabs || []).includes(name) ? desk.tabs : [...(desk.tabs || []),name];
    desk.tabs=list; setTabs(list); setQuery('');setScan(null); generation.current++;
  }
  useEffect(()=>{
    if(target) choose(target.path,target.line);
  },[target]);
  useEffect(()=>{
    const file=files.get(path);
    let active=true;
    setResult({});
    if(file) readSource(file).then(lines=>{if(active) setResult({file,lines});}).catch(error=>{if(active) setResult({file,error:error.message});});
    return ()=>{active=false;};
  },[files,path]);
  useEffect(()=>{
    const node=code.current?.querySelector('[aria-current="location"]');
    if(node) code.current.scrollTop=Math.max(0,node.offsetTop-code.current.clientHeight/3);
  },[lines,selected]);
  useEffect(()=>{
    const listener=e=>{if((e.ctrlKey||e.metaKey)&&(e.key.toLowerCase()==='p'||(e.shiftKey&&e.key.toLowerCase()==='f'))){e.preventDefault();focusSearch(e.shiftKey?'text':'name');}};
    window.addEventListener('keydown',listener);
    return ()=>window.removeEventListener('keydown',listener);
  },[]);
  function loadFolder(event) {
    const list=event.target.files;
    if(!list.length) return;
    generation.current++;setScan(null);
    desk.folder=list[0].webkitRelativePath.split('/')[0];
    const index=indexFolder(list);
    desk.files=index; setFiles(index); setNeedle(''); setQuery('');
    desk.tabs=path ? [path] : []; setTabs(desk.tabs);
    event.target.value='';
  }
  function closeTab(name) {
    const next=tabs.filter(p=>p!==name); desk.tabs=next; setTabs(next);
    if(path===name) {const pos=next.length ? {path:next.at(-1),line:1} : null; desk.position=pos;setPosition(pos);}
  }
  const hits=useMemo(()=>needle && lines ? lines.flatMap((line,i)=>line.toLowerCase().includes(needle.toLowerCase())?[i+1]:[]) : [],[lines,needle]);
  const start = Math.floor(((selected || 1)-1)/250)*250;
  return <section className="file-desk">
    <div className="file-toolbar"><label className="folder-input"><FolderOpen size={15}/>{t('Open folder','打开文件夹')}<input type="file" webkitdirectory="" multiple onChange={loadFolder}/></label>
      <button className="file-mode" aria-pressed={mode==='text'} onClick={()=>focusSearch(mode==='text'?'name':'text')}>{t('Search contents','搜索正文')}</button>
      <label className="file-finder"><Search size={14}/><input ref={search} aria-label={mode==='text'?t('Search project text','查找项目正文'):t('Quick open','快速打开')} placeholder={mode==='text'?t('Search project text, then Enter','输入正文后按回车'):t('Find file or path:line','查找文件或 路径:行号')} value={query} onChange={e=>{setQuery(e.target.value);setScan(null);generation.current++;}} onKeyDown={e=>{if(e.key==='Enter'&&mode==='text') searchContents();else if(e.key==='Enter'&&matches.length) choose(matches[0],Math.max(1,Number(quick[2])||1));if(e.key==='Escape'){setQuery('');setScan(null);generation.current++;}}}/><kbd>{mode==='text'?'↵':'⌘ / Ctrl P'}</kbd></label></div>
    {mode==='text' && query && <button onClick={searchContents}>{t('Find results','查找结果')}</button>}
    {scan && <div className="file-results" role="status">{scan.busy?t('Searching…','正在查找…'):scan.hits.length?scan.hits.map(hit=><button key={hit.name+':'+hit.line} onClick={()=>choose(hit.name,hit.line)}><b>{hit.name}:{hit.line}</b> · {hit.snippet}</button>):t('No matches','没有匹配结果')}{scan.hits.length===100 && t('Showing first 100 matches','显示前 100 条结果')}</div>}
    {mode==='name' && query && <div className="file-results">{matches.length ? matches.map(name=><button key={name} onClick={()=>choose(name,Math.max(1,Number(quick[2])||1))}>{name}</button>) : t('No matching files','没有匹配的文件')}</div>}
    <div className="file-layout"><aside><strong>{desk.folder || t('Project files','项目文件')}</strong><Branch tree={tree} choose={choose} path={path}/></aside>
      <section>{tabs.length>0 && <div className="file-tabs">{tabs.map(name=><span key={name}><button aria-pressed={path===name} title={name} onClick={()=>choose(name,1)}>{name.split('/').at(-1)}</button><button aria-label={t('Close ','关闭 ')+name} onClick={()=>closeTab(name)}><X size={12}/></button></span>)}</div>}
      {path && <header><code>{path}:{selected}</code>{lines && <button onClick={()=>share(path,selected)}><CornerUpRight size={14}/>{t('Reference in room','引用到群会话')}</button>}</header>}
      {lines && position.line>lines.length && <p className="file-empty">{t('The referenced line is beyond the end of this checkout.','引用的行号超出本机文件长度。')}</p>}
      {lines ? <><div className="file-find"><input aria-label={t('Find in file','文件内查找')} placeholder={t('Find in file','文件内查找')} value={needle} onChange={e=>setNeedle(e.target.value)}/>{needle && <button disabled={!hits.length} onClick={()=>choose(path,hits.find(n=>n>selected) || hits[0])}>{t('Next','下一个')} · {hits.length}</button>}</div>
      <div className="source-lines" ref={code}>{lines.slice(start,start+250).map((line,offset)=>{const i=start+offset; return <div key={i} aria-current={selected===i+1?'location':undefined} data-match={hits.includes(i+1)||undefined}><button aria-label={t('Select line ','选中行 ')+(i+1)} onClick={()=>choose(path,i+1)}>{i+1}</button><code><SourceLine text={line} path={path} needle={needle}/></code></div>;})}</div>
      {lines.length>250 && <div className="file-find"><button disabled={!start} onClick={()=>choose(path,start)}>{t('Previous lines','上一页')}</button><span>{start+1}–{Math.min(start+250,lines.length)} / {lines.length}</span><button disabled={start+250>=lines.length} onClick={()=>choose(path,start+251)}>{t('Next lines','下一页')}</button></div>}</> :
      <p className="file-empty">{!files.size ? t('Choose a local project folder. Only references you send are shared.','选择本机项目文件夹。群里只会看到你主动发送的引用。') :
        !path ? t('Open a file from the tree or search by name.','从目录打开文件，或按文件名查找。') :
        !files.has(path) ? t('This path is missing from the selected folder. Check the checkout or open another folder.','当前文件夹里没有这个路径，请核对项目版本或重新选目录。') :
        result.error ? t('Preview supports UTF-8 text files up to 512 KB.','支持预览 512 KB 以内的 UTF-8 文本文件。') : t('Opening…','正在打开…')}</p>}</section></div>
  </section>;
}
