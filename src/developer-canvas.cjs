
const {app,BrowserWindow,ipcMain,screen}=require('electron');
const path=require('node:path');
const {attachPlaybackShortcut}=require('./playback-shortcuts.cjs');
function createDeveloperCanvas(owner,{onTogglePlayback}={}){
  let window=null,loading=null;
  function close(){if(window&&!window.isDestroyed())window.close();}
  ipcMain.handle('developer:close',event=>{
    if(!window || event.sender!==window.webContents || event.senderFrame!==window.webContents.mainFrame)throw new Error('Untrusted canvas request');
    close();
  });
  owner.once('closed',()=>{if(window&&!window.isDestroyed())window.destroy();});
  return {
    async open(){
      if(window&&!window.isDestroyed()){
        await loading;
        window.setBounds(screen.getDisplayMatching(owner.getBounds()).bounds);window.show();window.focus();
        return {open:true};
      }
      // Screen-sized borderless mode preserves Windows transparency without maximizing.
      const display=screen.getDisplayMatching(owner.getBounds());
      const target=new BrowserWindow({
        ...display.bounds,title:'µmedia · Developer canvas',
        frame:false,transparent:true,backgroundColor:'#00000000',
        fullscreenable:false,maximizable:false,resizable:false,movable:false,hasShadow:false,show:false,
        alwaysOnTop:true,skipTaskbar:false,
        webPreferences:{preload:path.join(__dirname,'canvas-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}
      });
      window=target;
      target.setMenu(null);
      target.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      target.webContents.on('will-navigate',event=>event.preventDefault());
      attachPlaybackShortcut(target.webContents,onTogglePlayback);
      target.webContents.on('before-input-event',(event,input)=>{
        if(input.type==='keyDown'&&input.key==='Escape'){event.preventDefault();target.close();}
      });
      target.on('closed',()=>{
        if(window===target){window=null;loading=null;}
        if(!owner.isDestroyed()&&!app.isQuitting){owner.show();owner.focus();}
      });
      loading=target.loadFile(path.join(__dirname,'canvas.html')).then(()=>{
        if(!target.isDestroyed()){target.setBounds(display.bounds);target.show();target.focus();}
      }).catch(error=>{if(!target.isDestroyed())target.destroy();throw error;});
      await loading;
      return {open:true};
    },
    close
  };
}
module.exports={createDeveloperCanvas};
