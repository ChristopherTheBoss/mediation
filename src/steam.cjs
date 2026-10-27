const fs = require('node:fs/promises');
const path = require('node:path');
const {execFile} = require('node:child_process');

// Steam's text KeyValues format: quoted/bare tokens, nested objects, and // comments.
function parseKeyValues(text) {
  let offset=0;
  function skip() {
    while(offset<text.length) {
      if(/\s|\uFEFF/.test(text[offset])){offset++;continue;}
      if(text.slice(offset,offset+2)==='//'){
        while(offset<text.length && text[offset]!=='\n')offset++;
        continue;
      }
      break;
    }
  }
  function token() {
    skip();
    if(offset>=text.length)return null;
    const char=text[offset++];
    if(char==='{' || char==='}')return char;
    if(char==='"'){
      let value='';
      while(offset<text.length) {
        const next=text[offset++];
        if(next==='"')return {value};
        if(next==='\\' && ['\\','"'].includes(text[offset]))value+=text[offset++];
        else value+=next;
      }
      throw new Error('Unterminated quoted value');
    }
    let value=char;
    while(offset<text.length && !/[\s{}]/.test(text[offset]))value+=text[offset++];
    return {value};
  }
  function object(nested=false,depth=0) {
    if(depth>64)throw new Error('KeyValues nesting is too deep');
    const result=Object.create(null);
    for(;;){
      const key=token();
      if(key===null){if(nested)throw new Error('Missing closing brace');return result;}
      if(key==='}'){if(!nested)throw new Error('Unexpected closing brace');return result;}
      if(typeof key!=='object')throw new Error('Expected a key');
      const value=token();
      if(value==='{')result[key.value]=object(true,depth+1);
      else if(value && typeof value==='object')result[key.value]=value.value;
      else throw new Error('Missing value for '+key.value);
    }
  }
  return object();
}
function field(object,key) {
  if(!object || typeof object!=='object')return undefined;
  const match=Object.keys(object).find(value=>value.toLowerCase()===key.toLowerCase());
  return match===undefined?undefined:object[match];
}
function appId(value) {
  if(typeof value!=='string' || !/^\d+$/.test(value) || Number(value)<=0 || Number(value)>4294967295)return null;
  return String(Number(value));
}
const pathKey=value=>path.resolve(value).toLowerCase();
async function readText(file) {
  const stat=await fs.stat(file);
  if(stat.size>16*1024*1024)throw new Error('Steam metadata file is too large');
  return fs.readFile(file,'utf8');
}
async function findSteamLibraryFile() {
  let registry='';
  if(process.platform==='win32'){
    registry=await new Promise(resolve=>execFile('reg.exe',['query','HKCU\\Software\\Valve\\Steam','/v','SteamPath'],{windowsHide:true,timeout:3000},(error,stdout)=>{
      resolve(error?'':stdout.match(/SteamPath\s+REG_\w+\s+(.+)/i)?.[1]?.trim()||'');
    }));
  }
  const roots=[registry,process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'],'Steam'),process.env.ProgramFiles && path.join(process.env.ProgramFiles,'Steam'),'C:\\Program Files (x86)\\Steam'].filter(Boolean);
  for(const root of [...new Set(roots)]){
    const file=path.join(root,'steamapps','libraryfolders.vdf');
    try{await fs.access(file);return file;}catch{}
  }
  return null;
}
async function scanSteam(file) {
  const document=parseKeyValues(await readText(file));
  const entries=field(document,'libraryfolders');
  if(!entries || typeof entries!=='object')throw new Error('This is not a Steam libraryfolders.vdf file.');
  // Older versions used numeric keys with a path string instead of an object.
  const roots=[path.dirname(path.dirname(file))];
  for(const [key,value] of Object.entries(entries)){
    if(!/^\d+$/.test(key))continue;
    const root=typeof value==='string'?value:field(value,'path');
    if(typeof root==='string' && root.trim())roots.push(path.resolve(root));
  }
  const libraries=[...new Map(roots.map(root=>[pathKey(root),root])).values()];
  const games=new Map(),warnings=[],unreadable=[];
  for(const library of libraries) {
    const steamapps=path.join(library,'steamapps');
    let files;
    try{files=await fs.readdir(steamapps,{withFileTypes:true});}
    catch(error){warnings.push(steamapps+': '+(error.code||error.message));unreadable.push(steamapps);continue;}
    for(const entry of files) {
      const match=/^appmanifest_(\d+)\.acf$/i.exec(entry.name);
      if(!match || !entry.isFile())continue;
      const manifest=path.join(steamapps,entry.name);
      try {
        const state=field(parseKeyValues(await readText(manifest)),'AppState');
        const id=appId(field(state,'appid')),title=field(state,'name'),directory=field(state,'installdir');
        if(!id || id!==appId(match[1]) || typeof title!=='string' || !title.trim() || typeof directory!=='string' || !directory.trim())throw new Error('Invalid Steam app manifest');
        const common=path.join(steamapps,'common'),installPath=path.resolve(common,directory);
        const relative=path.relative(common,installPath);
        if(!relative || relative==='..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative))throw new Error('Invalid game installation directory');
        const flags=Number(field(state,'StateFlags'))||0;
        let exists=false;
        try{exists=(await fs.stat(installPath)).isDirectory();}catch{}
        const game={
          id:'steam:'+id,appid:id,title:title.trim(),path:installPath,library,manifest,
          kind:'game',folder:'Steam',format:'STEAM',
          bytes:Math.max(0,Number(field(state,'SizeOnDisk'))||0),
          modified:Math.max(0,Number(field(state,'LastUpdated'))||0)*1000,
          buildid:String(field(state,'buildid')||''),stateFlags:flags,
          installed:!!(flags&4)&&exists
        };
        const previous=games.get(game.id);
        if(!previous || (game.installed&&!previous.installed) || (game.installed===previous.installed&&game.modified>previous.modified))games.set(game.id,game);
      }catch(error){warnings.push(manifest+': '+error.message);unreadable.push(manifest);}
    }
  }
  return {games:[...games.values()].sort((a,b)=>a.title.localeCompare(b.title)),libraries,warnings,unreadable};
}
module.exports={parseKeyValues,scanSteam,findSteamLibraryFile,appId};
