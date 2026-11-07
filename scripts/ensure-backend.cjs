const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const binary=path.join(root,'native','mumedia-library'+(process.platform==='win32'?'.exe':''));
function newest(directory){
  return Math.max(...fs.readdirSync(directory,{withFileTypes:true}).map(entry=>{
    const file=path.join(directory,entry.name);
    return entry.isDirectory()?newest(file):fs.statSync(file).mtimeMs;
  }),0);
}
const sourceTime=Math.max(newest(path.join(root,'backend','src')),fs.statSync(path.join(root,'backend','Cargo.toml')).mtimeMs,fs.statSync(path.join(root,'backend','Cargo.lock')).mtimeMs);
if(!fs.existsSync(binary)||fs.statSync(binary).mtimeMs<sourceTime){
  const result=spawnSync(process.execPath,[path.join(__dirname,'build-backend.cjs')],{stdio:'inherit',windowsHide:true});
  if(result.error)console.error(result.error.message);
  process.exit(result.status??1);
}
