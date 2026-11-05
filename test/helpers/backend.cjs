const fs=require('node:fs');
const path=require('node:path');
const {LibraryBackend}=require('../../src/backend.cjs');
function fixture(t){
  const root=fs.mkdtempSync(path.join(__dirname,'../rust-test-')),data=path.join(root,'data'),media=path.join(root,'media');
  fs.mkdirSync(data);fs.mkdirSync(media);const children=[];
  t.after(async()=>{for(const child of children)await child.close().catch(()=>{});if(path.dirname(root)!==path.resolve(__dirname,'..')||!path.basename(root).startsWith('rust-test-'))throw new Error('Unexpected test cleanup path');fs.rmSync(root,{recursive:true,force:true});});
  return {root,data,media,async open(options={}){const backend=new LibraryBackend(data,options);children.push(backend);const library=await backend.initialize();return {backend,library};}};
}
module.exports={fixture};
