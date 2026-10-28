const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const WINDOWS_APP_ID='mumedia.desktop';
const projectRoot=path.resolve(__dirname,'..');

function shortcutDetails(root=projectRoot){
  return {
    target:path.join(root,'node_modules','electron','dist','electron.exe'),
    args:'"'+root+'" --mumedia-shortcut',
    cwd:root,
    description:'µmedia — music, video, and games',
    icon:path.join(root,'src','assets','mumedia.ico'),
    iconIndex:0,
    appUserModelId:WINDOWS_APP_ID
  };
}
function windowRelaunchDetails(root=projectRoot){
  const shortcut=shortcutDetails(root);
  return {appId:WINDOWS_APP_ID,appIconPath:shortcut.icon,appIconIndex:0,
    relaunchCommand:'"'+shortcut.target+'" '+shortcut.args,relaunchDisplayName:'µmedia'};
}
function prepareShortcutLaunch({argv=process.argv,env=process.env,root=projectRoot,execPath=process.execPath,spawn=spawnSync}={}){
  if(!argv.includes('--mumedia-shortcut'))return {ok:true};
  // Match Start µmedia.cmd without opening a command window.
  env.REEL_DATA_DIR ||= path.join(root,'data');
  if(env.MUMEDIA_BACKEND_PATH)return {ok:true};
  fs.mkdirSync(env.REEL_DATA_DIR,{recursive:true});
  const logPath=path.join(env.REEL_DATA_DIR,'startup.log');
  const log=fs.openSync(logPath,'a');
  try{
    const result=spawn(execPath,[path.join(root,'scripts','ensure-backend.cjs')],{
      cwd:root,env:{...env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,stdio:['ignore',log,log]
    });
    if(result.error||result.status!==0)return {ok:false,message:
      (result.error?.message||'The library backend could not be prepared.')+'\nSee '+logPath};
    return {ok:true};
  }finally{fs.closeSync(log);}
}
module.exports={WINDOWS_APP_ID,shortcutDetails,windowRelaunchDetails,prepareShortcutLaunch};
