const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {WINDOWS_APP_ID,shortcutDetails,windowRelaunchDetails,prepareShortcutLaunch}=require('../src/windows-shortcut.cjs');
function temporary(t){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'mumedia-shortcut-'));
 t.after(()=>{
  const resolved=path.resolve(directory),parent=path.resolve(os.tmpdir())+path.sep;
  if(!resolved.startsWith(parent))throw Error('Unexpected temporary directory');
  fs.rmSync(resolved,{recursive:true,force:true});
 });
 return directory;
}
test('shortcut uses the app executable, quoted checkout, matching identity, and a multi-size icon',()=>{
 const root=path.resolve(__dirname,'..'),shortcut=shortcutDetails(root),window=windowRelaunchDetails(root);
 assert.ok(fs.existsSync(shortcut.target));assert.ok(fs.existsSync(shortcut.icon));
 assert.equal(shortcut.args,'"'+root+'" --mumedia-shortcut');
 assert.equal(shortcut.cwd,root);assert.equal(shortcut.appUserModelId,WINDOWS_APP_ID);
 assert.equal(window.appId,shortcut.appUserModelId);
 assert.equal(window.relaunchCommand,'"'+shortcut.target+'" '+shortcut.args);
 assert.equal(window.appIconPath,shortcut.icon);
 assert.ok(!shortcut.args.includes('--no-sandbox'));
 const icon=fs.readFileSync(shortcut.icon);
 assert.equal(icon.readUInt16LE(2),1);assert.equal(icon.readUInt16LE(4),5);
 for(let index=0;index<5;index++){
  const entry=6+16*index,offset=icon.readUInt32LE(entry+12),length=icon.readUInt32LE(entry+8);
  assert.ok(offset+length<=icon.length);
  assert.equal(icon.subarray(offset,offset+8).toString('hex'),'89504e470d0a1a0a');
 }
});
test('normal startup preserves its environment and leaves npm startup checks alone',()=>{
 const env={};
 assert.deepEqual(prepareShortcutLaunch({argv:['electron','.'],env,spawn(){throw Error('unexpected build');}}),{ok:true});
 assert.deepEqual(env,{});
});
test('shortcut startup selects local data and runs backend preparation without a console',t=>{
 const root=temporary(t);
 for(const custom of [false,true]){
  const env=custom?{REEL_DATA_DIR:path.join(root,'custom')}:{};
  const result=prepareShortcutLaunch({argv:['electron',root,'--mumedia-shortcut'],root,env,execPath:'electron.exe',
   spawn(executable,args,options){
    assert.equal(executable,'electron.exe');assert.deepEqual(args,[path.join(root,'scripts','ensure-backend.cjs')]);
    assert.equal(options.cwd,root);assert.equal(options.env.ELECTRON_RUN_AS_NODE,'1');assert.equal(options.windowsHide,true);
    assert.equal(options.env.REEL_DATA_DIR,env.REEL_DATA_DIR);
    fs.writeSync(options.stdio[1],'prepared\n');
    return {status:0};
   }});
  assert.deepEqual(result,{ok:true});
  assert.equal(env.REEL_DATA_DIR,path.join(root,custom?'custom':'data'));
  assert.equal(env.ELECTRON_RUN_AS_NODE,undefined);
  assert.equal(fs.readFileSync(path.join(env.REEL_DATA_DIR,'startup.log'),'utf8'),'prepared\n');
 }
});
test('backend preparation failures point to a log and explicit backend overrides are respected',t=>{
 const root=temporary(t),argv=['electron','--mumedia-shortcut'];
 const result=prepareShortcutLaunch({argv,root,env:{},spawn:()=>({status:1})});
 assert.equal(result.ok,false);assert.ok(result.message.includes(path.join(root,'data','startup.log')));
 const env={MUMEDIA_BACKEND_PATH:path.join(root,'custom-backend.exe')};
 assert.deepEqual(prepareShortcutLaunch({argv,root,env,spawn(){throw Error('unexpected build');}}),{ok:true});
 assert.equal(env.REEL_DATA_DIR,path.join(root,'data'));
});
