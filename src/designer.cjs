const {BrowserWindow}=require('electron');
const path=require('node:path');
const {attachDeveloperTools}=require('./developer-tools.cjs');
const {attachPlaybackShortcut}=require('./playback-shortcuts.cjs');

function createAnimationDesigner(owner,{icon,onTogglePlayback}={}){
  let window=null,loading=null;
  owner.once('closed',()=>{if(window&&!window.isDestroyed())window.destroy();});
  return {async open(){
    let target=window;
    if(!target||target.isDestroyed()){
      target=new BrowserWindow({
        icon,title:'Animation Designer',width:1100,height:760,minWidth:640,minHeight:420,
        backgroundColor:'#121918',show:false,
        webPreferences:{preload:path.join(__dirname,'designer-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}
      });
      window=target;target.setMenu(null);
      target.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      target.webContents.on('will-navigate',event=>event.preventDefault());
      attachDeveloperTools(target.webContents,()=>true);
      attachPlaybackShortcut(target.webContents,onTogglePlayback);
      target.webContents.on('before-input-event',(event,input)=>{
        if(input.type==='keyDown'&&(input.key==='F5'||(input.control&&!input.alt&&!input.meta&&input.key.toLowerCase()==='r'))){
          event.preventDefault();target.webContents.reloadIgnoringCache();
        }
      });
      target.once('closed',()=>{if(window===target){window=null;loading=null;}});
      loading=target.loadFile(path.join(__dirname,'designer.html')).catch(error=>{
        if(!target.isDestroyed())target.destroy();throw error;
      });
    }
    await loading;
    if(target.isDestroyed())return {open:false};
    if(target.isMinimized())target.restore();
    target.show();target.focus();
    return {open:true};
  }};
}

module.exports={createAnimationDesigner};
