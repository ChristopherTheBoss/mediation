function createCoverPalettePreview({panel,load,key=item=>item.id}){
  const status=panel.querySelector('[data-palette-status]'),source=panel.querySelector('[data-palette-source]');
  const artwork=panel.querySelector('[data-palette-cover]'),details=panel.querySelector('[data-palette-details]');
  const lists=Object.fromEntries(['default','light','dark'].map(theme=>[theme,panel.querySelector('[data-palette-'+theme+']')]));
  let current=null,generation=0,disposed=false,promise=Promise.resolve(),original=null;
  const themes=['default','light','dark'];
  // Console edits are a temporary renderer preview, never changes to extraction/cache data.
  const tweaks={columns:['lightness','chroma','hue','populationFraction'],default:[],light:[],dark:[],apply:applyTweaks,reset:resetTweaks};
  function validOklch(components){
    return Array.isArray(components)&&components.length===3&&components.every(Number.isFinite)&&components[0]>=0&&components[0]<=1.0001&&components[1]>=0&&components[2]>=0&&components[2]<360;
  }
  function roundRow(row){
    const rounded=row.map((value,index)=>value==null?null:Number(value.toFixed(index===2?2:4)));
    if(rounded[2]===360)rounded[2]=0;
    return rounded;
  }
  function rows(swatches){return swatches.map(swatch=>roundRow([swatch.oklch?.[0]??null,swatch.oklch?.[1]??null,swatch.oklch?.[2]??null,swatch.ratio]));}
  function resetTweaks(){
    for(const theme of themes){
      const swatches=original?.[theme]??[];
      tweaks[theme]=rows(swatches);
      if(original)showSwatches(lists[theme],swatches);
    }
    return tweaks;
  }
  function applyTweaks(){
    if(disposed||!original)throw new Error('No current cover palette to tweak.');
    // Validate every row before changing any of the three previews.
    const previews=Object.fromEntries(themes.map(theme=>{
      const swatches=original[theme]??[],values=tweaks[theme];
      if(!Array.isArray(values)||values.length!==swatches.length)throw new Error(theme+' must keep one row per swatch.');
      return [theme,swatches.map((swatch,index)=>{
        const row=values[index];
        if(!validOklch(swatch.oklch))throw new Error('Restart the application for OKLCH output before editing this swatch.');
        if(!Array.isArray(row)||row.length!==4||!row.every(Number.isFinite)||row[0]<0||row[0]>1.0001||row[1]<0||row[2]<0||row[2]>360||row[3]<0||row[3]>1)throw new Error(theme+'['+index+'] must contain [lightness, chroma, hue, populationFraction]: lightness and population from 0 to 1, chroma nonnegative, hue from 0 to 360 degrees.');
        const [l,c,h,ratio]=roundRow(row),[originalL,originalC,originalH]=rows([swatch])[0];
        return {...swatch,ratio,oklch:[l,c,h],tweaked:l!==originalL||c!==originalC||h!==originalH};
      })];
    }));
    for(const theme of themes){tweaks[theme]=rows(previews[theme]);showSwatches(lists[theme],previews[theme]);}
    return tweaks;
  }
  function clear(){original=null;resetTweaks();for(const list of Object.values(lists))list.replaceChildren();artwork.removeAttribute('src');artwork.hidden=true;details.textContent='';}
  function showSwatches(list,swatches,emptyText='No colors selected by this preset.'){
    list.replaceChildren();
    for(const swatch of swatches){
      const components=swatch.oklch;
      const valid=validOklch(components);
      // Round only the CSS presentation; keep the extracted values in the cache.
      const css=valid?'oklch('+components[0].toFixed(4)+' '+components[1].toFixed(4)+' '+components[2].toFixed(2)+'deg)':null;
      if(!css&&!/^#[a-f0-9]{6}$/i.test(swatch.hex))continue;
      const item=document.createElement('li'),color=document.createElement('span'),value=document.createElement('code');
      color.className='palette-color';color.style.backgroundColor=css||swatch.hex;color.setAttribute('aria-hidden','true');
      value.textContent=css||swatch.hex;item.title=(css||'Restart the application for OKLCH output')+(swatch.tweaked?' · Temporary OKLCH preview':' · Hex '+swatch.hex+' · RGB '+swatch.rgb.join(', ')+' · L* '+swatch.lab[0].toFixed(2))+' · '+(swatch.ratio*100).toFixed(1)+'% of sampled pixels';
      item.append(color,value);list.append(item);
    }
    if(!list.children.length){const empty=document.createElement('li');empty.className='palette-empty';empty.textContent=emptyText;list.append(empty);}
  }
  function update(item,{force=false}={}){
    if(disposed)return Promise.resolve();
    const next=item?.kind==='music'?key(item):null;
    source.textContent=next?[item.tags?.album||item.folder||item.title,item.tags?.albumArtist||item.tags?.artist].filter(Boolean).join(' · '):'Current album cover';
    if(!force&&next===current)return promise;
    current=next;const token=++generation;clear();
    if(!next){panel.dataset.paletteState='idle';status.textContent='Play a song to preview its cover palettes.';return promise=Promise.resolve();}
    if(!load){panel.dataset.paletteState='error';status.textContent='Restart the application to enable cover palettes.';return promise=Promise.resolve();}
    panel.dataset.paletteState='loading';status.textContent='Extracting default, light and dark palettes…';
    promise=Promise.resolve().then(()=>load(item.id)).then(value=>{
      if(disposed||token!==generation)return;
      if(!value){panel.dataset.paletteState='missing';status.textContent='No album cover is available for this song.';return;}
      original=value;for(const theme of themes)tweaks[theme]=rows(value[theme]??[]);
      showSwatches(lists.default,value.default??[],value.default===undefined?'Restart the application to generate the default palette.':undefined);
      showSwatches(lists.light,value.light);showSwatches(lists.dark,value.dark);
      artwork.src=value.cover;artwork.hidden=false;panel.dataset.paletteState='ready';
      status.textContent=value.cached?'Cached album palettes.':'Album palettes extracted.';
      if([...(value.default??[]),...value.light,...value.dark].some(swatch=>!Array.isArray(swatch.oklch)))status.textContent+=' Restart the application for OKLCH output.';
      details.textContent=value.width+' × '+value.height+' cover · '+value.sampleWidth+' × '+value.sampleHeight+' sample · '+value.elapsedMs+' ms extraction · '+value.colorProfile;
      details.textContent+=value.sampleWidth===value.width&&value.sampleHeight===value.height?' · Full image':' · Whole cover, resized';
      if(value.algorithm)details.textContent+=' · '+value.algorithm;
      if(value.defaultNote)details.textContent+=' · Default selection: '+value.defaultNote;
      if(value.lightNote)details.textContent+=' · Light selection: '+value.lightNote;
      if(value.darkNote)details.textContent+=' · Dark selection: '+value.darkNote;
      panel.dispatchEvent(new CustomEvent('cover-palette-change',{bubbles:true,detail:value}));
    }).catch(error=>{
      if(disposed||token!==generation)return;
      clear();panel.dataset.paletteState='error';status.textContent='Could not generate palettes: '+error.message;
    });
    return promise;
  }
  panel.dataset.paletteState='idle';status.textContent='Play a song to preview its cover palettes.';
  return {update,tweaks,invalidate(){current=null;generation++;clear();},destroy(){disposed=true;generation++;original=null;resetTweaks();}};
}
