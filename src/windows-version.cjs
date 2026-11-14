function isWindows11(platform=process.platform){
  if(platform!=='win32')return false;
  try{
    const koffi=require('koffi');
    const versionInfo=koffi.struct({
      size:'uint32_t',major:'uint32_t',minor:'uint32_t',build:'uint32_t',platformId:'uint32_t',
      servicePack:koffi.array('uint16_t',128),
      servicePackMajor:'uint16_t',servicePackMinor:'uint16_t',suiteMask:'uint16_t',
      productType:'uint8_t',reserved:'uint8_t',
    });
    const ntdll=koffi.load('ntdll.dll');
    try{
      const readVersion=ntdll.func('__stdcall','RtlGetVersion','int32_t',[koffi.inout(koffi.pointer(versionInfo))]);
      const info={size:koffi.sizeof(versionInfo)};
      // Product type 1 is a workstation. Windows Server can share the build number.
      return readVersion(info)===0&&info.productType===1&&info.major===10&&info.minor===0&&info.build>=22000;
    }finally{ntdll.unload();}
  }catch{return false;}
}
module.exports={isWindows11};
