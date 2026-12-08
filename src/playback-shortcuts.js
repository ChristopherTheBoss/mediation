function isPlaybackInput(element){
  if(!element?.closest)return false;
  return element.isContentEditable||!!element.closest(
    'input, textarea, select, code, [contenteditable]:not([contenteditable="false" i]), [role="textbox"], [role="searchbox"], [role="combobox"]'
  );
}

function seekArrowMilliseconds(event){
  if(event.altKey||event.metaKey||(event.ctrlKey&&event.shiftKey))return 0;
  const direction=event.key==='ArrowLeft'?-1:event.key==='ArrowRight'?1:0;
  return direction*(event.ctrlKey?100:event.shiftKey?5000:1000);
}

function bindButtonFocusNavigation(doc){
  const root=doc.documentElement;
  function pointer(){root.dataset.focusNavigation='pointer';}
  function keyboard(event){
    if(event.key==='Tab'&&!event.isComposing&&!event.ctrlKey&&!event.altKey&&!event.metaKey)root.dataset.focusNavigation='keyboard';
  }
  pointer();
  doc.addEventListener('pointerdown',pointer,true);doc.addEventListener('keydown',keyboard,true);
  return ()=>{
    doc.removeEventListener('pointerdown',pointer,true);doc.removeEventListener('keydown',keyboard,true);
    root.removeAttribute('data-focus-navigation');
  };
}

function bindPlaybackSpace(doc,toggle){
  let handled=false;
  const isSpace=event=>event.code==='Space'||event.key===' ';
  function reservesSpace(element){
    // The waveform keeps its native slider focused for arrow-key seeking.
    if(element?.matches?.('input[type="range"]')&&element.getRootNode().host?.localName==='media-seek')return false;
    return isPlaybackInput(element);
  }
  function keydown(event){
    if(!isSpace(event)||event.defaultPrevented||event.isComposing||event.ctrlKey||event.altKey||event.metaKey||event.shiftKey)return;
    let focused=doc.activeElement;
    while(focused?.shadowRoot?.activeElement)focused=focused.shadowRoot.activeElement;
    if(reservesSpace(focused)||event.composedPath().some(reservesSpace))return;
    // Own both key edges so a focused button cannot also activate on keyup.
    event.preventDefault();handled=true;
    if(!event.repeat)toggle();
  }
  function keyup(event){if(isSpace(event)&&handled){event.preventDefault();handled=false;}}
  function blur(){handled=false;}
  doc.addEventListener('keydown',keydown);
  doc.addEventListener('keyup',keyup);
  doc.defaultView.addEventListener('blur',blur);
  return ()=>{
    doc.removeEventListener('keydown',keydown);doc.removeEventListener('keyup',keyup);
    doc.defaultView.removeEventListener('blur',blur);
  };
}
