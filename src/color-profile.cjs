const fs=require('node:fs');
const path=require('node:path');

// Chromium reads this switch before app readiness, before the Rust settings load.
function createColorProfilePreference(directory,commandLine){
  const file=path.join(directory,'display-settings.json');
  let enabled=true;
  try{
    const saved=JSON.parse(fs.readFileSync(file,'utf8'));
    if(typeof saved.forceSrgb!=='boolean')throw new Error('forceSrgb must be a boolean');
    enabled=saved.forceSrgb;
  }catch(error){
    if(error.code!=='ENOENT')console.warn('Display settings: using default sRGB override.',error.message);
  }
  const active=enabled;
  if(active)commandLine.appendSwitch('force-color-profile','srgb');
  else commandLine.removeSwitch('force-color-profile');
  return {
    get enabled(){return enabled;},
    active,
    setEnabled(value){
      if(typeof value!=='boolean')throw new Error('Invalid sRGB setting');
      fs.mkdirSync(directory,{recursive:true});
      const temporary=file+'.'+process.pid+'.tmp';
      try{
        fs.writeFileSync(temporary,JSON.stringify({forceSrgb:value},null,2)+'\n','utf8');
        fs.renameSync(temporary,file);
      }finally{fs.rmSync(temporary,{force:true});}
      enabled=value;
    }
  };
}

module.exports={createColorProfilePreference};
