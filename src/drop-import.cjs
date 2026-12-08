const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

// Mirror the supported formats in backend/src/scanner.rs. Sidecars travel with the drop.
const formats=new Map();
for(const ext of 'mp3 flac m4a aac ogg opus wav wma aiff alac'.split(' '))formats.set('.'+ext,'music');
for(const ext of 'mp4 mkv webm avi mov m4v wmv ts mts mpeg mpg'.split(' '))formats.set('.'+ext,'video');

async function inferDestination(sources,folders,items){
  const extensions=new Set();
  async function inspect(file){
    const info=await fs.lstat(file);
    if(info.isDirectory()){
      for(const name of await fs.readdir(file))await inspect(path.join(file,name));
    }else if(info.isFile()){
      const ext=path.extname(file).toLowerCase();
      if(formats.has(ext))extensions.add(ext);
    }
  }
  for(const source of sources)await inspect(source);
  if(!extensions.size||new Set([...extensions].map(ext=>formats.get(ext))).size!==1)return;

  const roots=[...folders].sort((a,b)=>b.length-a.length);
  const matches=new Map();
  for(const item of items){
    if(!item.path||item.kind==='game')continue;
    const ext=path.extname(item.path).toLowerCase();
    if(!formats.has(ext))continue;
    const root=roots.find(folder=>{
      const relative=path.relative(folder,item.path);
      return !path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);
    });
    if(!root)continue;
    for(const key of [ext,formats.get(ext)]){
      if(!matches.has(key))matches.set(key,new Set());
      matches.get(key).add(root);
    }
  }
  let destination;
  for(const ext of extensions){
    const candidates=matches.get(ext)??matches.get(formats.get(ext));
    if(candidates?.size!==1)return;
    const [root]=candidates;
    if(destination&&destination!==root)return;
    destination=root;
  }
  return destination;
}

let moveFile;
async function publishCopy(temporary,destination){
  if(process.platform==='win32'){
    // MoveFileW refuses collisions and works on volumes without hard links.
    moveFile??=require('koffi').load('kernel32.dll')
      .func('int __stdcall MoveFileW(const char16_t *source, const char16_t *destination)');
    if(!moveFile(path.toNamespacedPath(temporary),path.toNamespacedPath(destination)))
      throw new Error('Could not place the copy at '+destination+'. Check for a conflicting file or folder permissions.');
  }else{
    await fs.link(temporary,destination);
    await fs.unlink(temporary);
  }
}

async function planImport(sources,root){
  const files=[],seen=new Set();
  let skipped=0;
  const target=await fs.realpath(root);
  async function visit(source,destination){
    const info=await fs.lstat(source);
    if(info.isSymbolicLink()){skipped++;return;}
    const existing=await fs.lstat(destination).catch(error=>{
      if(error.code!=='ENOENT')throw error;
      return null;
    });
    if(existing?.isSymbolicLink())throw new Error('Cannot import through a link: '+destination);
    if(info.isDirectory()){
      if(existing&&!existing.isDirectory())throw new Error('Expected a folder at '+destination);
      for(const name of await fs.readdir(source)){
        await visit(path.join(source,name),path.join(destination,name));
      }
    }else if(info.isFile()){
      const key=process.platform==='win32'?destination.toLowerCase():destination;
      if(existing||seen.has(key)){skipped++;return;}
      seen.add(key);
      files.push({source,destination,size:info.size,modified:info.mtimeMs});
    }
  }
  for(const source of sources){
    if(!path.isAbsolute(source)||!path.basename(source))throw new Error('Drop individual files or folders.');
    const relative=path.relative(await fs.realpath(source),target);
    if(!relative||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)))
      throw new Error('Choose a destination outside the dropped folder.');
    await visit(source,path.join(root,path.basename(source)));
  }
  return {files,skipped};
}

async function copyImportFile({source,destination,size,modified}){
  const folder=path.dirname(destination);
  await fs.mkdir(folder,{recursive:true});
  // Publish a complete file under its final name without replacing a concurrent copy.
  const temporary=path.join(folder,'.mediation-'+randomUUID()+'.part');
  await fs.copyFile(source,temporary,fs.constants.COPYFILE_EXCL);
  try{
    const current=await fs.stat(source);
    if(current.size!==size||current.mtimeMs!==modified)throw new Error('Source changed during import: '+source);
    await publishCopy(temporary,destination);
  }catch(error){
    await fs.rm(temporary,{force:true});
    throw error;
  }
}

module.exports={inferDestination,planImport,copyImportFile};
