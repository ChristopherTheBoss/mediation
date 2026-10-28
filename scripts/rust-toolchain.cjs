const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');

function rustToolchain(){
  const env={...process.env};
  let cargo=env.CARGO||'cargo';
  // This optional workspace-local toolchain keeps the current machine untouched.
  const tooling=path.resolve(root,'../../work');
  const local=path.join(tooling,'rustup','toolchains','stable-x86_64-pc-windows-gnu');
  if(!env.CARGO&&process.platform==='win32'&&fs.existsSync(path.join(local,'bin','cargo.exe'))){
    cargo=path.join(local,'bin','cargo.exe');
    env.RUSTC=path.join(local,'bin','rustc.exe');
    env.RUSTDOC=path.join(local,'bin','rustdoc.exe');
    env.CARGO_HOME=path.join(tooling,'cargo');
    const compiler=path.join(tooling,'tooling','w64devkit','bin');
    env.Path=path.join(local,'bin')+';'+compiler+';'+(env.Path||env.PATH||'');
    delete env.PATH;
    env.CC=path.join(compiler,'gcc.exe');
    env.AR=path.join(compiler,'ar.exe');
    env.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=path.join(local,'lib','rustlib','x86_64-pc-windows-gnu','bin','self-contained','x86_64-w64-mingw32-gcc.exe');
    env.RUSTFLAGS=((env.RUSTFLAGS||'')+' -C link-self-contained=yes').trim();
  }
  return {cargo,env,root};
}
module.exports={rustToolchain};
