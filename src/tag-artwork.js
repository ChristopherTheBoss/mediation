function createTagArtwork(section,api){
  const doc=section.ownerDocument,heading=doc.createElement('h3'),analyze=doc.createElement('button'),status=doc.createElement('p'),images=doc.createElement('div');
  heading.textContent='Embedded album art';analyze.type='button';analyze.textContent='Analyze';status.setAttribute('role','status');images.className='tag-artwork-images';section.append(heading,analyze,status,images);
  let selection=[],key='',generation=0,pending=false,busy=false,destroyed=false;
  const bytes=value=>value<1024?value+' B':value<1024**2?(value/1024).toLocaleString(undefined,{maximumFractionDigits:2})+' KiB':(value/1024**2).toLocaleString(undefined,{maximumFractionDigits:2})+' MiB';
  function cancel(){generation++;if(pending)api.cancelEmbeddedArtwork?.().catch(()=>{});pending=false;}
  function controls(){analyze.hidden=selection.length<2;analyze.disabled=busy||pending||!api.analyzeEmbeddedArtwork;}
  async function load(){
    if(busy||pending||!selection.length||!api.analyzeEmbeddedArtwork)return;
    const token=++generation;pending=true;controls();images.replaceChildren();status.textContent='Analyzing embedded artwork…';
    try{
      const result=await api.analyzeEmbeddedArtwork(selection.map(item=>item.id));if(destroyed||token!==generation)return;
      const missing=result.trackCount-result.tracksWithArt;
      status.textContent=result.status==='empty'?'No embedded artwork found.':result.status==='different'?'The embedded artworks differ. Display behavior for dissimilar artwork is to be determined.':result.status==='identical'?`${result.imageCount} identical embedded artwork copies across ${result.tracksWithArt} tracks.`:`${result.imageCount} embedded image${result.imageCount===1?'':'s'}.`;
      if(missing&&result.imageCount)status.textContent+=` ${missing} selected track${missing===1?' has':'s have'} no embedded artwork.`;
      for(const art of result.images){const figure=doc.createElement('figure'),image=doc.createElement('img'),caption=doc.createElement('figcaption');image.src=art.url;image.alt='Embedded album artwork';caption.textContent=`${art.width} × ${art.height} · ${bytes(art.bytes)}`+(result.status==='identical'?` (${bytes(result.totalBytes)} combined)`:'');figure.append(image,caption);images.append(figure);}
    }catch(error){if(token===generation)status.textContent='Artwork analysis failed: '+error.message;}
    finally{if(token===generation){pending=false;controls();}}
  }
  analyze.onclick=load;
  return {setItems(items){
    const next=JSON.stringify(items.map(item=>[item.id,item.modified,item.bytes]));if(next===key)return;
    cancel();selection=[...items];key=next;images.replaceChildren();status.textContent=!items.length?'Select tracks to inspect their embedded artwork.':!api.analyzeEmbeddedArtwork?'Restart the app to enable embedded artwork inspection.':items.length>1?'Analyze compares the original embedded image bytes in the selected tracks.':'Loading embedded artwork…';controls();if(items.length===1&&!busy)load();
  },setBusy(value){const was=busy;busy=value;controls();if(was&&!busy&&selection.length===1&&!pending&&!images.children.length)load();},destroy(){destroyed=true;cancel();}};
}
