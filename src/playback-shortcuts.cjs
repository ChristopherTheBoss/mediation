// Register only on application-owned tool windows, with no access from subframes.
function attachPlaybackShortcut(contents,toggle){
  contents.ipc.handle('player:shortcut',event=>{
    if(event.senderFrame!==contents.mainFrame)throw new Error('Untrusted playback shortcut');
    toggle();return {handled:true};
  });
}
module.exports={attachPlaybackShortcut};
