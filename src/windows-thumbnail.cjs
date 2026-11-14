const fs=require('node:fs');
const koffi=require('koffi');

const ole=koffi.load('ole32.dll'),shell=koffi.load('shell32.dll'),gdi=koffi.load('gdi32.dll');
const initialize=ole.func('int32_t __stdcall CoInitializeEx(void *reserved, uint32_t flags)');
const uninitialize=ole.func('void __stdcall CoUninitialize()');
const shellItem=shell.func('int32_t __stdcall SHCreateItemFromParsingName(const char16_t *path, void *context, const void *iid, _Out_ void **item)');
const deleteBitmap=gdi.func('bool __stdcall DeleteObject(void *bitmap)');
const createDC=gdi.func('void * __stdcall CreateCompatibleDC(void *dc)');
const deleteDC=gdi.func('bool __stdcall DeleteDC(void *dc)');
const bitmapInfo=koffi.struct('MediationThumbnailBitmap',{
  type:'int32_t',width:'int32_t',height:'int32_t',stride:'int32_t',planes:'uint16_t',bitsPerPixel:'uint16_t',bits:'void *',
});
const getObject=gdi.func('int __stdcall GetObjectW(void *bitmap, int size, _Out_ MediationThumbnailBitmap *info)');
const getBits=gdi.func('int __stdcall GetDIBits(void *dc, void *bitmap, uint32_t first, uint32_t count, void *pixels, void *header, uint32_t usage)');
const size=koffi.struct('MediationThumbnailSize',{cx:'int32_t',cy:'int32_t'});
const getImage=koffi.proto('int32_t __stdcall ThumbnailGetImage(void *item, MediationThumbnailSize size, uint32_t flags, _Out_ void **bitmap)');
const release=koffi.proto('uint32_t __stdcall ThumbnailRelease(void *item)');
const imageFactoryIID=Buffer.from('798bc1bc16ba2f4480c48a59c30c463b','hex');
const thumbnailOnly=0x08,cacheOnly=0x10;
const requestedSize={cx:256,cy:256};

function pixelsFromBitmap(bitmap){
  const info={};
  if(!getObject(bitmap,koffi.sizeof(bitmapInfo),info))return null;
  const {width,height}=info;
  if(width<1||height<1||width>512||height>512)return null;
  const dc=createDC(null);
  if(!dc)return null;
  try{
    const pixels=Buffer.alloc(width*height*4);
    const header=Buffer.alloc(40); // BITMAPINFOHEADER, top-down 32-bit BI_RGB.
    header.writeUInt32LE(header.length,0);
    header.writeInt32LE(width,4);
    header.writeInt32LE(-height,8);
    header.writeUInt16LE(1,12);
    header.writeUInt16LE(32,14);
    if(getBits(dc,bitmap,0,height,pixels,header,0)!==height)return null;
    // BI_RGB provides BGR pixels with an unused fourth byte.
    for(let offset=3;offset<pixels.length;offset+=4)pixels[offset]=255;
    return {width,height,pixels};
  }finally{deleteDC(dc);}
}

function extract(file){
  if(!fs.statSync(file).isFile()||initialize(null,2)<0)return null; // COINIT_APARTMENTTHREADED
  try{
    const item=[null];
    if(shellItem(file,null,imageFactoryIID,item)<0||!item[0])return null;
    const vtable=koffi.decode(item[0],'void *');
    const methods=koffi.decode(vtable,'void *',4); // IUnknown, then IShellItemImageFactory::GetImage.
    try{
      const bitmap=[null];
      let result=koffi.call(methods[3],getImage,item[0],requestedSize,thumbnailOnly|cacheOnly,bitmap);
      if(result<0)result=koffi.call(methods[3],getImage,item[0],requestedSize,thumbnailOnly,bitmap);
      if(result<0||!bitmap[0])return null;
      try{return pixelsFromBitmap(bitmap[0]);}
      finally{deleteBitmap(bitmap[0]);}
    }finally{koffi.call(methods[2],release,item[0]);}
  }finally{uninitialize();}
}

if(require.main===module){
  process.on('message',file=>{
    let image=null;
    try{image=extract(file);}catch{}
    if(process.connected)process.send(image&&{...image,pixels:image.pixels.toString('base64')});
  });
}
module.exports={extract};
