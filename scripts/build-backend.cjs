const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const {rustToolchain}=require('./rust-toolchain.cjs');
const {cargo,env,root}=rustToolchain();
const result=spawnSync(cargo,['build','--release','--locked','--manifest-path',path.join(root,'backend','Cargo.toml')],{cwd:root,env,stdio:'inherit',windowsHide:true});
if(result.error){console.error('Install Rust and its C/C++ build tools, then run npm run build:backend.\n'+result.error.message);process.exit(1);}
if(result.status!==0)process.exit(result.status||1);
const name='mumedia-library'+(process.platform==='win32'?'.exe':'');
fs.mkdirSync(path.join(root,'native'),{recursive:true});
fs.copyFileSync(path.join(root,'backend','target','release',name),path.join(root,'native',name));
console.log('Built native/'+name);
