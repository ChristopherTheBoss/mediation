// An empty <media-seek> supplies all three visuals. Named light-DOM children
// replace their default appearance; permanent shadow parts keep one styling API.
(()=>{
  if(customElements.get('media-seek'))return;
  const stylesheet=new URL('media-seek.css',document.currentScript?.src||document.baseURI).href;
  const names=['track','progress','playhead'];
  class MediaSeek extends HTMLElement{
    static get observedAttributes(){return ['min','max','step','value','disabled','aria-label'];}
    constructor(){
      super();
      const root=this.attachShadow({mode:'open',delegatesFocus:true});
      const link=document.createElement('link');link.rel='stylesheet';link.href=stylesheet;
      this._input=document.createElement('input');this._input.type='range';
      this._input.min='0';this._input.max='100';this._input.step='any';this._input.value='0';
      this._input.style.opacity='0';this._input.setAttribute('aria-label','Playback position');
      this._input.dir='ltr';
      this._rail=document.createElement('div');this._rail.className='rail';this._rail.setAttribute('aria-hidden','true');
      this._parts=new Map();this._drag=null;this._railWidth=0;this._ownerWindow=null;
      for(const name of names){
        const part=document.createElement('seek-'+name);
        part.setAttribute('part',name);part.setAttribute('data-default','');
        const slot=document.createElement('slot');slot.name=name;part.append(slot);
        slot.addEventListener('slotchange',()=>this._syncDefaults());
        this._parts.set(name,part);this._rail.append(part);
      }
      root.append(link,this._input,this._rail);
      link.addEventListener('load',()=>this._measure());
      for(const type of ['input','change'])this._input.addEventListener(type,event=>{
        event.stopPropagation();this._draw();this._emit(type);
      });
      this._input.addEventListener('blur',()=>this._cancel());
      this.addEventListener('pointerdown',event=>this._pointerDown(event));
      this.addEventListener('pointermove',event=>this._pointerMove(event));
      this.addEventListener('lostpointercapture',event=>{if(this._drag?.id===event.pointerId)this._cancel();});
      this._pointerUp=event=>this._finishPointer(event);
      this._pointerCancel=event=>{if(this._drag?.id===event.pointerId)this._cancel();};
      this._windowBlur=()=>this._cancel();
      this._resize=()=>this._measure();
      this._children=new MutationObserver(()=>this._syncSlots());
    }
    connectedCallback(){
      this._ownerWindow=this.ownerDocument.defaultView;
      this._ownerWindow.addEventListener('pointerup',this._pointerUp);
      this._ownerWindow.addEventListener('pointercancel',this._pointerCancel);
      this._ownerWindow.addEventListener('blur',this._windowBlur);
      this._ownerWindow.addEventListener('resize',this._resize);
      this._children.observe(this,{childList:true});
      if(typeof ResizeObserver==='function'){
        this._observer=new ResizeObserver(this._resize);
        this._observer.observe(this._rail);this._observer.observe(this._parts.get('playhead'));
      }
      // Preserve properties assigned before the custom element was registered.
      for(const name of ['min','max','step','value','disabled'])if(Object.hasOwn(this,name)){
        const value=this[name];delete this[name];this[name]=value;
      }
      this._syncSlots();this._measure();this._draw();
    }
    disconnectedCallback(){
      this._cancel();this._children.disconnect();this._observer?.disconnect();
      this._ownerWindow?.removeEventListener('pointerup',this._pointerUp);
      this._ownerWindow?.removeEventListener('pointercancel',this._pointerCancel);
      this._ownerWindow?.removeEventListener('blur',this._windowBlur);
      this._ownerWindow?.removeEventListener('resize',this._resize);
      this._ownerWindow=null;
    }
    attributeChangedCallback(name,old,value){
      if(old===value)return;
      if(name==='disabled'){this._input.disabled=value!==null;if(value!==null)this._cancel();}
      else if(name==='aria-label')this._input.setAttribute(name,value||'Playback position');
      else if(name==='value')this._input.value=value??'0';
      else{
        this._input[name]=value??({min:'0',max:'100',step:'any'}[name]);
        this._input.value=this._input.value;
      }
      this._draw();
    }
    get value(){return this._input.value;}
    set value(value){this._input.value=String(value);this._draw();}
    get valueAsNumber(){return this._input.valueAsNumber;}
    set valueAsNumber(value){this._input.valueAsNumber=value;this._draw();}
    get min(){return this._input.min;}
    set min(value){this.setAttribute('min',String(value));}
    get max(){return this._input.max;}
    set max(value){this.setAttribute('max',String(value));}
    get step(){return this._input.step;}
    set step(value){this.setAttribute('step',String(value));}
    get disabled(){return this.hasAttribute('disabled');}
    set disabled(value){this.toggleAttribute('disabled',!!value);}
    focus(options){this._input.focus(options);}
    blur(){this._input.blur();}
    cancel(){this._cancel();}
    _emit(type){this.dispatchEvent(new Event(type,{bubbles:true,composed:true}));}
    _emitDrag(phase,event){
      const detail={phase,x:event.clientX,at:event.timeStamp,position:this.valueAsNumber};
      this.dispatchEvent(new CustomEvent('seekdrag',{bubbles:true,composed:true,detail}));
    }
    _syncSlots(){
      for(const child of this.children){
        const name=child.localName.slice(5);
        if(names.includes(name)&&child.localName==='seek-'+name&&child.slot!==name)child.slot=name;
      }
      this._syncDefaults();
    }
    _syncDefaults(){
      for(const part of this._parts.values())part.toggleAttribute('data-default',part.firstElementChild.assignedElements().length===0);
      this._measure();
    }
    _measure(){
      const width=this._parts.get('playhead').offsetWidth;
      if(width>0)this._rail.style.setProperty('--_seek-inset',width/2+'px');
      this._railWidth=this._rail.getBoundingClientRect().width;
      this._draw();
    }
    _draw(){
      const {min,max}=this._bounds(),value=Number(this.value)||0;
      const fraction=max>min?Math.max(0,Math.min(1,(value-min)/(max-min))):0;
      this._rail.style.setProperty('--seek-fraction',String(fraction));
      this._rail.style.setProperty('--seek-position',fraction*100+'%');
      this._rail.style.setProperty('--seek-offset',fraction*this._railWidth+'px');
      const stamp=value=>{
        const seconds=Math.max(0,Math.floor(value));
        return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
      };
      this._input.setAttribute('aria-valuetext',stamp(value)+' of '+stamp(max));
    }
    _bounds(){
      const number=(value,fallback)=>value!==''&&Number.isFinite(Number(value))?Number(value):fallback;
      const min=number(this.min,0);
      return {min,max:Math.max(min,number(this.max,100))};
    }
    _setFromPointer(event){
      const rect=this._rail.getBoundingClientRect();
      if(!(rect.width>0)||!Number.isFinite(event.clientX))return;
      const {min,max}=this._bounds();
      const fraction=Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width));
      const before=this.value;this.value=min+fraction*Math.max(0,max-min);
      if(this.value!==before)this._emit('input');
    }
    _pointerDown(event){
      if(event.defaultPrevented||event.button!==0||event.isPrimary===false||this.disabled||this._drag)return;
      event.preventDefault();this.focus({preventScroll:true});
      this._drag={id:event.pointerId,value:this.value};
      try{this.setPointerCapture(event.pointerId);}catch{} // Detached/synthetic pointers have no capture.
      this._setFromPointer(event);
      this._emitDrag('start',event);
    }
    _pointerMove(event){
      if(!this._drag||this._drag.id!==event.pointerId)return;
      this._setFromPointer(event);
      this._emitDrag('move',event);
    }
    _release(id){try{if(this.hasPointerCapture?.(id))this.releasePointerCapture(id);}catch{}}
    _finishPointer(event){
      if(!this._drag||this._drag.id!==event.pointerId)return;
      this._setFromPointer(event);
      const drag=this._drag;this._drag=null;this._release(drag.id);
      if(this.value!==drag.value)this._emit('change');
      this._emitDrag('finish',event);
    }
    _cancel(){
      if(!this._drag)return;
      const drag=this._drag;this._drag=null;this._release(drag.id);this.value=drag.value;
      this._emit('seekcancel');
    }
  }
  customElements.define('media-seek',MediaSeek);
})();
