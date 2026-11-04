const designerEditors=['html','css','js'].map(id=>document.getElementById(id));
const designerPreview=document.getElementById('preview');
const DESIGNER_PREVIEW_DELAY_MS=150;
let designerPreviewTimer;
const toggleDesignerPlayback=()=>window.designerPlayback.toggle().catch(error=>console.error('Playback shortcut:',error));
const releaseDesignerSpace=bindPlaybackSpace(document,toggleDesignerPlayback);
function previewPlaybackShortcut(event){
  if(event.source===designerPreview.contentWindow&&event.data?.type==='designer:playback-space')toggleDesignerPlayback();
}
window.addEventListener('message',previewPlaybackShortcut);

function buildDesignerDocument(html,css,js){
  // DOMParser accepts either a body fragment or a complete HTML document.
  const preview=new DOMParser().parseFromString(html,'text/html');
  if(!preview.head.querySelector('meta[charset]')){
    const charset=preview.createElement('meta');charset.setAttribute('charset','UTF-8');preview.head.prepend(charset);
  }
  if(!preview.head.querySelector('meta[name="viewport"]')){
    const viewport=preview.createElement('meta');viewport.name='viewport';viewport.content='width=device-width,initial-scale=1';preview.head.append(viewport);
  }
  // Escape raw-text closing tags so strings in the CSS/JS cannot truncate their elements.
  const style=preview.createElement('style');style.textContent=css.replace(/<\/style/gi,'<\\/style');preview.head.append(style);
  const shortcut='(()=>{\n'+isPlaybackInput.toString()+'\n'+bindPlaybackSpace.toString()+
    '\nbindPlaybackSpace(document,()=>parent.postMessage({type:"designer:playback-space"},"*"));\n})();\n';
  const script=preview.createElement('script');script.textContent=(shortcut+js).replace(/<\/script/gi,'<\\/script');preview.body.append(script);
  return '<!doctype html>\n'+preview.documentElement.outerHTML;
}

function updateDesignerPreview(){
  const contents=designerEditors.map(editor=>editor.innerText??editor.textContent);
  designerPreview.srcdoc=buildDesignerDocument(...contents);
}

for(const editor of designerEditors)editor.addEventListener('input',()=>{
  clearTimeout(designerPreviewTimer);
  designerPreviewTimer=setTimeout(updateDesignerPreview,DESIGNER_PREVIEW_DELAY_MS);
});
window.addEventListener('pagehide',()=>{
  clearTimeout(designerPreviewTimer);releaseDesignerSpace();window.removeEventListener('message',previewPlaybackShortcut);
},{once:true});
updateDesignerPreview();
