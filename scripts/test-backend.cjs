const {spawnSync}=require('node:child_process');
const path=require('node:path');
const {rustToolchain}=require('./rust-toolchain.cjs');
const {cargo,env,root}=rustToolchain();
const result=spawnSync(cargo,['test','--locked','--manifest-path',path.join(root,'backend','Cargo.toml')],{cwd:root,env,stdio:'inherit',windowsHide:true});
if(result.error)console.error(result.error.message);
process.exit(result.status??1);
