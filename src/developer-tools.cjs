// Keep F12 as open-or-focus, including when the DevTools frontend has focus.
function attachDeveloperTools(contents,isEnabled){
  let frontend=null,disposed=false;
  function open(){
    if(disposed||contents.isDestroyed())return {open:false};
    contents.openDevTools({mode:'detach',activate:true});
    const tools=contents.devToolsWebContents;
    if(tools&&!tools.isDestroyed())tools.focus();
    return {open:true};
  }
  function input(event,key){
    if(!isEnabled()||key.key!=='F12'||key.control||key.alt||key.meta||key.shift)return;
    // Consume both edges so DevTools cannot interpret F12 as a close toggle.
    event.preventDefault();
    if(key.type==='keyDown'&&!key.isAutoRepeat)open();
  }
  function clearFrontend(){
    frontend?.removeListener('before-input-event',input);
    frontend=null;
  }
  function bindFrontend(){
    const next=contents.devToolsWebContents;
    if(next===frontend)return;
    clearFrontend();
    if(next&&!next.isDestroyed()){
      frontend=next;
      frontend.on('before-input-event',input);
    }
  }
  function dispose(){
    if(disposed)return;
    disposed=true;clearFrontend();
    contents.removeListener('before-input-event',input);
    contents.removeListener('devtools-opened',bindFrontend);
    contents.removeListener('devtools-closed',clearFrontend);
    contents.removeListener('destroyed',dispose);
  }
  contents.on('before-input-event',input);
  contents.on('devtools-opened',bindFrontend);
  contents.on('devtools-closed',clearFrontend);
  contents.once('destroyed',dispose);
  if(contents.isDevToolsOpened())bindFrontend();
  return {open,dispose};
}
module.exports={attachDeveloperTools};
