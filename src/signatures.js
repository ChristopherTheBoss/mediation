// Signature assets are listed here because the renderer cannot enumerate local folders.
// Keep this list in sync with src/assets/signatures; original SVGs stay unmodified.
const BRAND_SIGNATURE_FILES=[
  "makecalligraphy-com__agustina.svg",
  "makecalligraphy-com__alishanty-signature.svg",
  "makecalligraphy-com__amalfi-coast.svg",
  "makecalligraphy-com__amostely.svg",
  "makecalligraphy-com__amsterdam-four.svg",
  "makecalligraphy-com__amsterdam-handwriting.svg",
  "makecalligraphy-com__anisther.svg",
  "makecalligraphy-com__april-june.svg",
  "makecalligraphy-com__arista-signature.svg",
  "makecalligraphy-com__asmelina-harley.svg",
  "makecalligraphy-com__august-july.svg",
  "makecalligraphy-com__aurantiaca.svg",
  "makecalligraphy-com__authentic.svg",
  "makecalligraphy-com__autography.svg",
  "makecalligraphy-com__bacalisties.svg",
  "makecalligraphy-com__ballondior.svg",
  "makecalligraphy-com__blastine.svg",
  "makecalligraphy-com__de-orleans.svg",
  "makecalligraphy-com__dellyani.svg",
  "makecalligraphy-com__hathama.svg",
  "makecalligraphy-com__holimount.svg",
  "makecalligraphy-com__laga.svg",
  "makecalligraphy-com__manhattan.svg",
  "makecalligraphy-com__marthinoul.svg",
  "makecalligraphy-com__prestige.svg",
  "makecalligraphy-com__quentin.svg",
  "makecalligraphy-com__quintaras.svg",
  "makecalligraphy-com__rahella.svg",
  "makecalligraphy-com__renattha-signate.svg",
  "makecalligraphy-com__retro.svg",
  "makecalligraphy-com__rosellinda-alyamore.svg",
  "makecalligraphy-com__santeria-signature.svg",
  "makecalligraphy-com__signatrue.svg",
  "makecalligraphy-com__smooth-stone.svg",
  "makecalligraphy-com__solami-signature.svg",
  "makecalligraphy-com__southampton.svg",
  "makecalligraphy-com__spirited-notes.svg",
  "makecalligraphy-com__stockholm.svg",
  "makecalligraphy-com__strongela-delmonte.svg",
  "makecalligraphy-com__swag-signature.svg",
  "makecalligraphy-com__the-boston.svg",
  "makecalligraphy-com__word-signature.svg",
  "makecalligraphy-com__yustine (1).svg"
];

// Keep rejected originals in the asset folder, but out of the branding rotation.
const BRAND_SIGNATURE_EXCLUDED=new Set(['makecalligraphy-com__solami-signature.svg']); // Illegible at interface size.
const SIGNATURE_ENTRANCE={duration:400,easing:'ease-out',blur:5};

function showThemeSignature(file, maskImage) {
  const name = document.getElementById('theme-signature-name');
  const preview = document.getElementById('theme-signature-preview');
  const buttons = document.querySelectorAll('#theme-signature-reactions [data-reaction]');
  name.textContent = file.replace(/^makecalligraphy-com__|\.svg$/g, '').replaceAll('-', ' ')
    .replace(/\b[a-z]/g, letter => letter.toUpperCase());
  preview.style.maskImage = maskImage;
  preview.hidden = false;

  const key = 'mumedia.signatureReaction.' + file;
  let reaction = null;
  try { reaction = localStorage.getItem(key); } catch {}
  function showReaction() {
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.reaction === reaction));
    }
  }
  for (const button of buttons) {
    button.disabled = false;
    button.addEventListener('click', () => {
      const next = button.dataset.reaction;
      reaction = reaction === next ? null : next;
      try {
        if (reaction) localStorage.setItem(key, reaction);
        else localStorage.removeItem(key);
      } catch {}
      showReaction();
    });
  }
  showReaction();
}

async function loadSignatureBranding(){
  const targets=[...document.querySelectorAll('[data-signature-brand]')];
  const colorKey='mumedia.signatureColor';
  const motions=new Map(),reveals=new Set(),reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
  function stopMotions(){for(const motion of motions.values())motion.cancel();motions.clear();}
  function stopReveals(){for(const motion of reveals)motion.cancel();reveals.clear();}
  let signatureLoaded=true,signatureMask=null;
  function setSignatureLoaded(loaded){
    signatureLoaded=loaded;stopMotions();stopReveals();
    for(const target of targets){
      if(!loaded||!signatureMask){
        target.removeAttribute('data-signature-ready');target.style.removeProperty('mask-image');continue;
      }
      target.style.maskImage=signatureMask;target.dataset.signatureReady='true';
      const fill=target.querySelector('.signature-ink');
      if(fill?.animate&&!reduced?.matches){
        const timing={duration:SIGNATURE_ENTRANCE.duration,easing:SIGNATURE_ENTRANCE.easing};
        const pair=[fill.animate([{height:'2px'},{height:'100%'}],timing)];
        const frame=target.closest('.signature-frame');
        if(frame?.animate)pair.push(frame.animate([{filter:`blur(${SIGNATURE_ENTRANCE.blur}px)`},{filter:'blur(0px)'}],timing));
        const start=document.timeline?.currentTime;
        for(const reveal of pair){
          if(start!==undefined&&start!==null)reveal.startTime=start;
          reveals.add(reveal);reveal.onfinish=()=>reveals.delete(reveal);
        }
      }
    }
    window.dispatchEvent(new Event('signature-loading-change'));
  }
  window.signatureBranding={toggleLoaded(){setSignatureLoaded(!signatureLoaded);return signatureLoaded;},get loaded(){return signatureLoaded;}};
  function motionPreferenceChanged(){if(reduced.matches){stopMotions();stopReveals();}}
  reduced?.addEventListener('change',motionPreferenceChanged);
  window.addEventListener('pagehide',()=>{stopMotions();stopReveals();reduced?.removeEventListener('change',motionPreferenceChanged);},{once:true});
  let color='normal';try{if(localStorage.getItem(colorKey)==='rainbow')color='rainbow';}catch{}
  function applyColor(animate=false){
    const inks=targets.map(target=>target.querySelector('.signature-spectrum'));
    const before=animate?inks.map(ink=>Number(getComputedStyle(ink).opacity)):[];
    stopMotions();
    document.documentElement.dataset.signatureColor=color;
    for(const target of targets)target.setAttribute('aria-pressed',String(color==='rainbow'));
    if(!animate||reduced?.matches)return;
    inks.forEach((ink,index)=>{
      if(!ink.animate)return;
      const motion=ink.animate([{opacity:before[index]},{opacity:color==='rainbow'?1:0}],{duration:400,easing:'ease-out'});
      motions.set(ink,motion);
      motion.onfinish=()=>{if(motions.get(ink)===motion)motions.delete(ink);};
    });
  }
  applyColor();
  for(const target of targets)target.addEventListener('click',()=>{
    color=color==='normal'?'rainbow':'normal';
    try{localStorage.setItem(colorKey,color);}catch{}
    applyColor(true);
  });
  const available=BRAND_SIGNATURE_FILES.filter(file=>!BRAND_SIGNATURE_EXCLUDED.has(file));
  if(!targets.length||!available.length)return;
  let previous;try{previous=sessionStorage.getItem('mumedia.previousSignature');}catch{}
  const choices=available.filter(file=>file!==previous);
  const pool=choices.length?choices:available;
  const file=pool[Math.floor(Math.random()*pool.length)];
  try{
    const response=await fetch('assets/signatures/'+encodeURIComponent(file));
    if(!response.ok)throw new Error('Signature could not be loaded');
    const source=new DOMParser().parseFromString(await response.text(),'image/svg+xml');
    if(source.querySelector('parsererror')||source.documentElement.localName!=='svg')throw new Error('Invalid signature');
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('class','brand-signature');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');
    svg.setAttribute('viewBox',source.documentElement.getAttribute('viewBox')||'0 0 236 123');
    // Import only outlined lettering: omit the white rect and all active content.
    for(const original of source.querySelectorAll('path')){
      const path=document.createElementNS(svg.namespaceURI,'path');
      for(const attribute of ['d','transform','fill-rule','clip-rule'])if(original.hasAttribute(attribute))path.setAttribute(attribute,original.getAttribute(attribute));
      path.setAttribute('fill','white');
      path.setAttribute('fill-opacity','.5');
      path.setAttribute('stroke','white');
      path.setAttribute('stroke-width','0.5');
      path.setAttribute('stroke-linejoin','round');
      svg.append(path);
    }
    if(!svg.children.length)throw new Error('Signature has no outlined lettering');
    const copies=targets.map(target=>{const copy=svg.cloneNode(true);copy.style.visibility='hidden';target.append(copy);return copy;});
    requestAnimationFrame(()=>{
      // Crop the generous source canvas to the actual lettering, including swashes.
      const bounds=copies[0].getBBox?.();
      if(bounds?.width>0&&bounds?.height>0){
        const pad=Math.max(bounds.width,bounds.height)*.025;
        for(const copy of copies)copy.setAttribute('viewBox',[bounds.x-pad,bounds.y-pad,bounds.width+pad*2,bounds.height+pad*2].join(' '));
      }
      // Reuse the cropped, backdrop-free lettering as an alpha mask. A data
      // image stays local and works within the existing image content policy.
      const maskSvg=copies[0].cloneNode(true);maskSvg.removeAttribute('style');maskSvg.removeAttribute('class');
      const [, , width,height]=maskSvg.getAttribute('viewBox').trim().split(/[\s,]+/).map(Number);
      maskSvg.setAttribute('width',width);maskSvg.setAttribute('height',height);
      signatureMask='url("data:image/svg+xml,'+encodeURIComponent(new XMLSerializer().serializeToString(maskSvg))+'")';
      for(const copy of copies)copy.remove();
      setSignatureLoaded(signatureLoaded);
      showThemeSignature(file,signatureMask);
    });
    try{sessionStorage.setItem('mumedia.previousSignature',file);}catch{}
  }catch(error){
    document.getElementById('theme-signature-name').textContent='Signature unavailable';
    console.warn('Signature branding:',error.message);
  }
}
loadSignatureBranding();
