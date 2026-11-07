// SVG geometry is static; media-seek's live position clips the played copy.
function createWaveformSeek({seek,load}){
  const namespace='http://www.w3.org/2000/svg',cache=new Map();
  let key=null,generation=0,destroyed=false,parts=[];
  function clear(){for(const part of parts)part.remove();parts=[];}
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
  async function update(item){
    const next=item?.kind==='music'&&load?JSON.stringify([item.id,item.path,item.bytes,item.modified]):null;
    if(destroyed||next===key)return;
    key=next;const token=++generation;clear();delete seek.dataset.waveformState;
    if(!next)return;
    seek.dataset.waveformState='loading';
    try{
      let result=cache.get(next);
      if(!result){result=await load(item.id);if(result){cache.set(next,result);if(cache.size>8)cache.delete(cache.keys().next().value);}}
      if(destroyed||token!==generation)return;
      if(!result){seek.dataset.waveformState='unavailable';return;}
      const svg=parse(result.svg);
      const track=seek.ownerDocument.createElement('seek-track'),progress=seek.ownerDocument.createElement('seek-progress');
      track.className=progress.className='waveform';track.append(svg);progress.append(svg.cloneNode(true));
      parts=[track,progress];seek.append(...parts);seek.dataset.waveformState='ready';
    }catch(error){
      if(destroyed||token!==generation)return;
      seek.dataset.waveformState='unavailable';console.warn('Waveform unavailable:',error);
    }
  }
  return {update,destroy(){destroyed=true;++generation;clear();cache.clear();delete seek.dataset.waveformState;}};
}
