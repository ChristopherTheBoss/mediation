// Run with npm run shortcut; all output stays in this checkout.
const {app,BrowserWindow,shell}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const {shortcutDetails}=require('../src/windows-shortcut.cjs');
const root=path.resolve(__dirname,'..'),assets=path.join(root,'src','assets');
const profile=path.join(root,'data','shortcut-creator');
fs.mkdirSync(profile,{recursive:true});app.setPath('userData',profile);
app.whenReady().then(async()=>{
  let preview;
  try{
    preview=new BrowserWindow({show:false,width:256,height:256,frame:false,transparent:true,
      backgroundColor:'#00000000',skipTaskbar:true,
      webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,backgroundThrottling:false}});
    await preview.loadFile(path.join(assets,'mumedia.svg'));
    await preview.webContents.executeJavaScript('document.fonts.ready.then(()=>true)');
    await new Promise(resolve=>setTimeout(resolve,120));
    const icon=await preview.webContents.capturePage();
    if(icon.isEmpty()||!icon.toBitmap().some((value,index)=>index%4===3&&value>0))throw Error('Icon rendering failed');
    fs.writeFileSync(path.join(assets,'mumedia.png'),icon.toPNG());
    const sizes=[16,32,48,64,256],images=sizes.map(size=>icon.resize({width:size,height:size,quality:'best'}).toPNG());
    const header=Buffer.alloc(6+16*images.length);header.writeUInt16LE(1,2);header.writeUInt16LE(images.length,4);
    let offset=header.length;
    images.forEach((image,index)=>{
      const entry=6+index*16,size=sizes[index];
      header[entry]=size===256?0:size;header[entry+1]=size===256?0:size;
      header.writeUInt16LE(1,entry+4);header.writeUInt16LE(32,entry+6);
      header.writeUInt32LE(image.length,entry+8);header.writeUInt32LE(offset,entry+12);
      offset+=image.length;
    });
    fs.writeFileSync(path.join(assets,'mumedia.ico'),Buffer.concat([header,...images]));
    const file=path.join(root,'µmedia.lnk'),details=shortcutDetails(root);
    if(!shell.writeShortcutLink(file,'create',details))throw Error('Windows could not create the shortcut');
    const saved=shell.readShortcutLink(file);
    for(const key of ['target','args','cwd','icon','appUserModelId']){
      if(saved[key]!==details[key])throw Error('Shortcut verification failed: '+key);
    }
    fs.writeFileSync(path.join(profile,'shortcut-details.json'),JSON.stringify(saved,null,2));
    console.log('Created and verified '+file);
    shell.showItemInFolder(file);
  }catch(error){console.error(error.stack);process.exitCode=1;}
  finally{preview?.destroy();app.exit(process.exitCode||0);}
});
