// HSV saturation and value multipliers. Keep the original startup color unchanged.
const BORDER_SATURATION=0.62;
const BORDER_BRIGHTNESS=0.58;

function normalizeAccent(color){
  const hex=String(color).replace(/^#/,'');
  if(!/^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex))throw new Error('Invalid Windows accent color');
  return '#'+hex.slice(0,6).toLowerCase();
}

function dimAccentColor(color,saturation=BORDER_SATURATION,brightness=BORDER_BRIGHTNESS){
  const hex=normalizeAccent(color);
  const rgb=[1,3,5].map(index=>parseInt(hex.slice(index,index+2),16));
  const maximum=Math.max(...rgb);
  // Mixing toward the largest channel reduces HSV saturation without changing hue.
  const adjusted=rgb.map(channel=>Math.round((maximum+(channel-maximum)*saturation)*brightness));
  return '#'+adjusted.map(channel=>Math.max(0,Math.min(255,channel)).toString(16).padStart(2,'0')).join('');
}
function readDefaultAccentColor(window,systemPreferences){
  try{
    const border=window.getAccentColor();
    const color=typeof border==='string'?border:systemPreferences.getAccentColor();
    if(color)return normalizeAccent(color);
  }catch{}
  // Some Windows sessions expose the DWM color even when Electron has no preference.
  try{
    const dll=require('koffi').load('dwmapi.dll');
    try{
      const read=dll.func('int32_t __stdcall DwmGetColorizationColor(_Out_ uint32_t *color, _Out_ int32_t *opaque)');
      const color=[0],opaque=[0];
      if(read(color,opaque)===0)return '#'+(color[0]&0xffffff).toString(16).padStart(6,'0');
    }finally{dll.unload();}
  }catch{}
  return null;
}
module.exports={normalizeAccent,dimAccentColor,readDefaultAccentColor,BORDER_SATURATION,BORDER_BRIGHTNESS};

