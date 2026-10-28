const fs=require('node:fs');
const path=require('node:path');
const {LibraryBackend}=require('../../src/backend.cjs');
function fixture(t){
  const root=fs.mkdtempSync(path.join(__dirname,'../rust-test-')),data=path.join(root,'data'),media=path.join(root,'media');
  fs.mkdirSync(data);fs.mkdirSync(media);const children=[];
  t.after(async()=>{for(const child of children)await child.close().catch(()=>{});fs.rmSync(root,{recursive:true,force:true});});
  return {root,data,media,async open(){const backend=new LibraryBackend(data);children.push(backend);const library=await backend.initialize();return {backend,library};}};
}
module.exports={fixture};
