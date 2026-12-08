function waveformSourceKey(item){
  return item?.kind==='music'?JSON.stringify([item.id,item.path,item.bytes,item.modified]):null;
}

function bindWaveformWarp(seek){
  const map=seek.ownerDocument.querySelector('#waveform-warp feDisplacementMap');
  if(!map?.scale)return ()=>{};
  const animation=map.querySelector('animate');
  // SVG displacement looks up a source pixel for each output pixel. Place each
  // stop at the compressed height and encode the offset back to its source.
  const stops=[];
  for(let i=-16;i<=16;i++){
    const source=i/16;
    const cubic=source**3;
    const offset=(1+source-.25*cubic)/2;
    const green=Math.round(255*(1+cubic)/2);
    stops.push('<stop offset="'+offset+'" stop-color="rgb(128,'+green+',0)"/>');
  }
  const field='<svg xmlns="http://www.w3.org/2000/svg" width="1" height="256" viewBox="0 0 1 256" preserveAspectRatio="none">'+
    '<linearGradient id="offset" x2="0" y2="1">'+stops.join('')+'</linearGradient>'+
    '<rect width="1" height="256" fill="url(#offset)"/></svg>';
  map.parentNode.querySelector('feImage').setAttribute('href','data:image/svg+xml,'+encodeURIComponent(field));
  const rest=map.scale.baseVal;
  const reduced=seek.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)');
  let hovered=seek.matches(':hover');
  function sync(instant){
    const target=hovered?0:rest;
    const current=map.scale.animVal;
    map.scale.baseVal=target;
    if(instant||reduced.matches||current===target){
      animation.endElement();
      return;
    }
    animation.setAttribute('from',current);
    animation.setAttribute('to',target);
    animation.setAttribute('dur',250*Math.abs(current-target)/rest+'ms');
    animation.beginElement();
  }
  const hover=event=>{hovered=event.type==='mouseenter';sync(false);},preference=()=>sync(true);
  // Sample the current strength only when hover changes. SVG animates the frames.
  seek.addEventListener('mouseenter',hover);seek.addEventListener('mouseleave',hover);
  reduced.addEventListener('change',preference);
  map.scale.baseVal=hovered?0:rest;
  return ()=>{
    seek.removeEventListener('mouseenter',hover);seek.removeEventListener('mouseleave',hover);
    reduced.removeEventListener('change',preference);
    animation.endElement();map.scale.baseVal=rest;
  };
}

// SVG geometry is static; media-seek's live position clips the played copy.
function createWaveformSeek({seek,load}){
  const namespace='http://www.w3.org/2000/svg',cache=new Map();
  const releaseWarp=bindWaveformWarp(seek);
  let key=null,generation=0,destroyed=false,parts=[];
  function clear(){
    for(const part of parts)part.remove();
    parts=[];
    seek.style.removeProperty('--waveform-mask');
  }
  function parse(source){
    const document=new DOMParser().parseFromString(source,'image/svg+xml'),root=document.documentElement;
    const viewBox=root.getAttribute('viewBox');
    if(root.localName!=='svg'||document.querySelector('parsererror')||!/^0 0 [1-9]\d* [1-9]\d*$/.test(viewBox||''))throw new Error('Invalid waveform SVG');
    const svg=seek.ownerDocument.createElementNS(namespace,'svg');
    svg.setAttribute('viewBox',viewBox);svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');
    // Copy only generated numeric path geometry; never insert arbitrary SVG markup.
    if(!root.children.length)throw new Error('Empty waveform SVG');
    for(const node of root.children){
      const d=node.getAttribute('d');
      if(node.localName!=='path'||!d||!/^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\s-]+$/.test(d))throw new Error('Unexpected waveform geometry');
      const path=seek.ownerDocument.createElementNS(namespace,'path');path.setAttribute('d',d);path.setAttribute('fill','currentColor');svg.append(path);
    }
    return svg;
  }
  async function getWaveform(item){
    const source=waveformSourceKey(item);
    if(!source||!load||destroyed)return null;
    let request=cache.get(source);
    if(!request){
      request=(async()=>{
        const result=await load(item.id);
        return result?{svg:parse(result.svg),duration:result.duration}:null;
      })();
      cache.set(source,request);
      const forget=()=>{if(cache.get(source)===request)cache.delete(source);};
      void request.then(result=>{if(!result)forget();},forget);
      if(cache.size>8)cache.delete(cache.keys().next().value);
    }
    const result=await request;
    return result&&!destroyed?{svg:result.svg.cloneNode(true),duration:result.duration}:null;
  }
  async function update(item){
    const next=load?waveformSourceKey(item):null;
    if(destroyed||next===key)return;
    key=next;const token=++generation;clear();delete seek.dataset.waveformState;
    if(!next)return;
    seek.dataset.waveformState='loading';
    try{
      const result=await getWaveform(item);
      if(destroyed||token!==generation)return;
      if(!result){seek.dataset.waveformState='unavailable';return;}
      const {svg}=result;
      const track=seek.ownerDocument.createElement('seek-track'),progress=seek.ownerDocument.createElement('seek-progress');
      // Both layers use the same full-track silhouette. Playback clips the painted progress layer.
      const mask=encodeURIComponent(new XMLSerializer().serializeToString(svg));
      seek.style.setProperty('--waveform-mask','url("data:image/svg+xml,'+mask+'")');
      track.className=progress.className='waveform';
      // Blur this layer after its child is masked, independently of the track background.
      const shape=seek.ownerDocument.createElement('span');
      shape.className='waveform-shape';
      const warp=seek.ownerDocument.createElement('span');
      warp.className='waveform-warp';
      shape.append(warp);
      track.append(shape);
      progress.append(shape.cloneNode(true));
      parts=[track,progress];seek.append(...parts);seek.dataset.waveformState='ready';
    }catch(error){
      if(destroyed||token!==generation)return;
      seek.dataset.waveformState='unavailable';console.warn('Waveform unavailable:',error);
    }
  }
  return {update,getWaveform,destroy(){destroyed=true;++generation;releaseWarp();clear();cache.clear();delete seek.dataset.waveformState;}};
}

let scrubToken=0;
function createScrubPreview(send){
  let session=null;

  function dispatch(phase,current,rate){
    void send({phase,id:current.id,token:current.token,position:current.position,rate});
  }

  function end(phase,position){
    if(!session)return false;
    const current=session;
    session=null;
    clearTimeout(current.stop);
    if(!current.active)return false;
    if(position!==undefined)current.position=position;
    dispatch(phase,current);
    return true;
  }

  return {
    get active(){return !!session?.active;},
    begin(id,position,at){
      end('cancel');
      session={id,token:++scrubToken,position,at,sentAt:-Infinity,active:false,stop:null};
    },
    move(position,at){
      if(!session)return;
      const current=session;
      const rate=(position-current.position)*1000/Math.max(16,at-current.at);
      current.position=position;
      current.at=at;
      if(at-current.sentAt>=40){
        dispatch(current.active?'move':'start',current,rate);
        current.sentAt=at;
        current.active=true;
      }
      clearTimeout(current.stop);
      current.stop=setTimeout(()=>{
        dispatch('move',current,0);
        current.sentAt=-Infinity;
      },100);
    },
    finish:position=>end('finish',position),
    cancel:()=>end('cancel'),
  };
}

function createLyricsWaveform({panel,zoom,load,formatTime,seek,scrub,preview}){
  const plot=panel.querySelector('.lyrics-waveform-plot');
  const graphic=panel.querySelector('#lyrics-waveform-graphic');
  const status=panel.querySelector('#lyrics-waveform-status');
  const playhead=panel.querySelector('#lyrics-waveform-playhead');
  const labels=panel.querySelectorAll('figcaption span');
  const halfWindow=15;
  let key=null,generation=0,position=0,geometry=null,range=null,zoomed=false;
  let drag=null,suppressClick=false;
  const scrubPreview=createScrubPreview(scrub);

  function viewport(){
    if(drag?.active)return {start:drag.target-drag.span/2,span:drag.span};
    return zoomed?{start:range.start/1000,span:(range.end-range.start)/1000}:
      {start:position-halfWindow,span:2*halfWindow};
  }

  function draw(){
    const hasRange=Number.isFinite(range?.start)&&Number.isFinite(range?.end)&&range.end>range.start;
    zoom.disabled=!geometry||!hasRange;
    if(zoom.disabled)zoomed=false;
    const pressed=String(zoomed);
    if(zoom.getAttribute('aria-pressed')!==pressed){
      zoom.setAttribute('aria-pressed',pressed);
      zoom.title=zoomed?'Zoom out':'Zoom in';
    }
    let captions=['−15s','Playhead','+15s'];
    if(zoomed){
      const {start,span}=viewport();
      captions=[formatTime(Math.max(0,Math.round(start*1000))),drag?.active?'Playhead':'Selected line',
        formatTime(Math.round((start+span)*1000))];
    }
    labels.forEach((label,index)=>{if(label.textContent!==captions[index])label.textContent=captions[index];});
    if(!geometry){playhead.hidden=true;return;}
    const {svg,scale,height,highlight}=geometry;
    const {start,span}=viewport();
    const viewBox=[start*scale,0,span*scale,height].join(' ');
    if(svg.getAttribute('viewBox')!==viewBox)svg.setAttribute('viewBox',viewBox);
    const progress=zoomed&&!drag?.active?(position*1000-range.start)/(range.end-range.start):0.5;
    playhead.hidden=progress<0||progress>1;
    if(!playhead.hidden)playhead.style.left=`${progress*100}%`;
    highlight.setAttribute('visibility',hasRange?'visible':'hidden');
    if(hasRange){
      highlight.setAttribute('x',range.start*scale/1000);
      highlight.setAttribute('width',(range.end-range.start)*scale/1000);
    }
  }

  zoom.onclick=()=>{
    if(zoom.disabled)return;
    endDrag(false);
    zoomed=!zoomed;
    draw();
  };

  plot.onclick=event=>{
    if(suppressClick){suppressClick=false;return;}
    if(!geometry||event.button!==0)return;
    const {left,width}=graphic.getBoundingClientRect();
    if(width<=0)return;
    const fraction=Math.max(0,Math.min(1,(event.clientX-left)/width));
    const {start,span}=viewport();
    seek(Math.round((start+span*fraction)*1000));
  };

  function dragTarget(session,x){
    return Math.max(0,Math.min(geometry.duration,session.origin+(session.x-x)*session.secondsPerPixel));
  }

  function endDrag(commit,x){
    if(!drag)return;
    const session=drag;
    drag=null;
    if(plot.hasPointerCapture?.(session.pointerId))plot.releasePointerCapture(session.pointerId);
    if(!session.active){scrubPreview.cancel();return;}
    delete plot.dataset.dragging;
    if(commit){
      position=dragTarget(session,x);
      scrubPreview.finish(position);
    }else scrubPreview.cancel();
    preview(position);
    draw();
  }

  plot.addEventListener('pointerdown',event=>{
    if(drag||!geometry||event.button!==0||event.isPrimary===false)return;
    suppressClick=false;
    const {width}=graphic.getBoundingClientRect();
    if(width<=0)return;
    const {start,span}=viewport();
    const origin=start+span/2;
    drag={pointerId:event.pointerId,x:event.clientX,origin,span,secondsPerPixel:span/width,target:origin,active:false};
    scrubPreview.begin(geometry.id,origin,event.timeStamp);
    try{plot.setPointerCapture(event.pointerId);}catch{} // Synthetic pointers may not have capture.
  });

  plot.addEventListener('pointermove',event=>{
    if(!drag||event.pointerId!==drag.pointerId)return;
    const starting=!drag.active;
    if(starting&&Math.abs(event.clientX-drag.x)<4)return;
    const target=dragTarget(drag,event.clientX);
    drag.target=target;
    drag.active=true;
    suppressClick=true;
    plot.dataset.dragging='true';
    scrubPreview.move(target,event.timeStamp);
    preview(target);
    draw();
  });
  plot.addEventListener('pointerup',event=>{
    if(drag?.pointerId===event.pointerId)endDrag(true,event.clientX);
  });
  function cancelPointer(event){if(drag?.pointerId===event.pointerId)endDrag(false);}
  plot.addEventListener('pointercancel',cancelPointer);
  plot.addEventListener('lostpointercapture',cancelPointer);
  window.addEventListener('blur',()=>endDrag(false));
  window.addEventListener('pagehide',()=>endDrag(false),{once:true});

  return {
    cancelScrub:()=>endDrag(false),
    scrubPosition:()=>drag?.active?drag.target:null,
    async update(item,seconds=0,selection=null){
      position=seconds;
      range=selection;
      const next=waveformSourceKey(item);
      if(next===key){draw();return;}
      endDrag(false);
      key=next;
      const token=++generation;
      panel.hidden=!next;
      zoom.hidden=!next;
      geometry=null;
      graphic.replaceChildren();
      delete panel.dataset.waveformState;
      status.hidden=false;
      draw();
      if(!next)return;
      status.textContent='Loading waveform…';
      try{
        const result=await load(item);
        if(token!==generation)return;
        if(!result||!Number.isFinite(result.duration)||result.duration<=0){
          status.textContent='Waveform unavailable.';
          return;
        }
        const {svg,duration}=result;
        const [,,width,height]=svg.getAttribute('viewBox').split(' ').map(Number);
        const highlight=svg.ownerDocument.createElementNS(svg.namespaceURI,'rect');
        highlight.classList.add('lyrics-waveform-range');
        highlight.setAttribute('height',height);
        svg.prepend(highlight);
        geometry={id:item.id,svg,scale:width/duration,height,highlight,duration};
        draw();
        graphic.append(svg);
        status.hidden=true;
        panel.dataset.waveformState='ready';
      }catch{
        if(token===generation)status.textContent='Waveform unavailable.';
      }
    },
  };
}
