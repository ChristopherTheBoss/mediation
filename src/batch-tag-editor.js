// Group only the files offered to this batch; directory actions never scan or add files.
function createBatchFolderTree(candidates){
  const order=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
  const root={key:'',path:'',name:'All folders',children:new Map(),files:[],selectedCount:0};
  const nodes=new Map([['',root]]),ancestors=new Map();
  for(const item of [...candidates].sort((a,b)=>order.compare(a.path||'',b.path||''))){
    let path=String(item.path||'').replace(/\\/g,'/');
    if(path.startsWith('//?/UNC/'))path='//'+path.slice(8);
    else if(path.startsWith('//?/'))path=path.slice(4);
    const drive=path.match(/^([a-z]:)\//i),share=path.match(/^(\/\/[^/]+\/[^/]+)(?:\/|$)/);
    const windows=!!(drive||share);
    const base=drive?drive[1]+'/':share?share[1]:path.startsWith('/')?'/':'';
    const parts=path.slice(base.length).split('/').filter(Boolean);parts.pop();
    let parent=root,location=base;const lineage=[root];root.files.push(item);
    for(const [index,name] of [base||'Other files',...parts].entries()){
      if(index)location+=(location.endsWith('/')||!location?'':'/')+name;
      const key=(windows?'windows:':'local:')+(windows?location.toLowerCase():location);
      let node=nodes.get(key);
      if(!node){node={key,path:windows?location.replace(/\//g,'\\'):location,name,children:new Map(),files:[],selectedCount:0};nodes.set(key,node);parent.children.set(key,node);}
      node.files.push(item);lineage.push(node);parent=node;
    }
    ancestors.set(item.id,lineage);
  }
  // Omit redundant leading ancestors, but keep their full path in the root label.
  const roots=[...root.children.values()].map(node=>{
    while(node.children.size===1){const child=[...node.children.values()][0];if(child.files.length!==node.files.length)break;node=child;}
    return node;
  });
  return {root,roots,nodes,ancestors,order};
}

// Partial batch edits: Keep never copies another track's value into this file.
function createBatchTagEditor({dialog,api,onSaved=()=>{},notice=()=>{}}){
  const doc=dialog.ownerDocument,find=id=>dialog.querySelector('#batch-tags-'+id),form=find('form');
  const artwork=createTagArtwork(find('artwork'),api);
  const pendingStates=new Set(['untracked','outdated','changed','unprotected']);
  const labels={untracked:'Untracked',outdated:'Older engine',changed:'File changed',unprotected:'Needs read-only protection',current:'Current',unavailable:'Unavailable',newer:'Newer engine'};
  const definitions=[...doc.querySelectorAll('#tag-editor [data-tag]')];
  const fields=definitions.map(original=>{
    const label=doc.createElement('label'),name=original.dataset.tag;
    const title=doc.createElement('span');title.textContent=original.parentElement.firstChild.textContent;
    const mode=doc.createElement('select');mode.setAttribute('aria-label',title.textContent+' action');
    for(const [value,text] of [['keep','Keep each file’s value'],['set','Set for selected files'],['clear','Clear for selected files']]){const option=doc.createElement('option');option.value=value;option.textContent=text;mode.append(option);}
    const input=original.cloneNode();input.removeAttribute('data-tag');input.setAttribute('aria-label',title.textContent);input.disabled=true;
    mode.onchange=()=>{input.setCustomValidity('');input.disabled=mode.value!=='set';input.required=mode.value==='set';};
    input.oninput=()=>input.setCustomValidity('');
    label.append(title,mode,input);find('fields').append(label);return {name,mode,input};
  });
  let items=[],selected=new Set(),outcomes=new Map(),busy=false,stop=false,page=0,destroyed=false,origin=null,pending=[],timer=null;
  let folders=null,activeFolder='',collapsed=new Set(),folderControls=[];
  const acknowledged=new Set(),pageSize=100;
  let automaticReview=false;
  let importing=false,previewOpen=false;
  const reviewedDropIds=new Set();
  const key=item=>item.id+':'+item.tagging?.status+':'+item.tagging?.engineVersion+':'+item.modified;
  const scope=()=>folders?.nodes.get(activeFolder)||folders?.root;
  function selectFile(id,checked){
    if(checked===selected.has(id))return;
    checked?selected.add(id):selected.delete(id);
    for(const folder of folders.ancestors.get(id)||[])folder.selectedCount+=checked?1:-1;
  }
  function replaceSelection(files){
    selected=new Set();for(const folder of folders.nodes.values())folder.selectedCount=0;
    for(const item of files)selectFile(item.id,true);
  }
  function resetEdits(){
    for(const field of fields){field.mode.value='keep';field.input.disabled=true;field.input.required=false;field.input.setCustomValidity('');field.input.value='';field.input.placeholder='';}
    refreshCommon();
  }
  function changeTargets(files,checked){
    const addsFiles=checked&&files.some(item=>!selected.has(item.id));
    for(const item of files)selectFile(item.id,checked);
    if(addsFiles||!selected.size)resetEdits();else refreshCommon();
  }
  function replaceTargets(files){
    const changed=files.length!==selected.size||files.some(item=>!selected.has(item.id));
    replaceSelection(files);if(changed)resetEdits();else refreshCommon();
  }
  function syncItems(latest){
    if(!Array.isArray(latest))return;
    const byId=new Map(latest.map(item=>[item.id,item]));
    for(const item of items){const next=byId.get(item.id);if(next)Object.assign(item,next,{tags:{...next.tags}});}
  }
  function syncFolders(){
    for(const {node,check,count,buttons} of folderControls){
      check.checked=node.selectedCount===node.files.length;check.indeterminate=node.selectedCount>0&&!check.checked;check.disabled=busy;
      count.textContent=node.selectedCount+'/'+node.files.length;count.title=node.selectedCount+' selected of '+node.files.length+' files';
      for(const button of buttons)button.disabled=busy;
    }
    find('all-folders').disabled=busy;find('only-folder').disabled=busy;
  }
  function controls(){
    artwork.setBusy(busy||previewOpen);
    const count=selected.size;find('count').textContent=count+' of '+items.length+' files selected';
    find('save').disabled=busy||previewOpen||!count;find('close').disabled=busy;find('stop').hidden=!busy;find('stop').disabled=stop;
    find('all').disabled=busy;find('all').checked=count===items.length&&count>0;find('all').indeterminate=count>0&&count<items.length;
    find('undo').disabled=busy;find('fields').disabled=busy;
    find('previous').disabled=busy||page===0;find('next').disabled=busy||(page+1)*pageSize>=(scope()?.files.length||0);syncFolders();
  }
  function refreshCommon(){
    const chosen=items.filter(item=>selected.has(item.id));
    artwork.setItems(previewOpen?[]:chosen);
    for(const field of fields){if(field.mode.value!=='keep')continue;
      const first=chosen[0]?.tags?.[field.name]??'',same=chosen.every(item=>(item.tags?.[field.name]??'')===first);
      field.input.value=same?first:'';field.input.placeholder=same?'':'Mixed values';
    }
  }
  function browse(node){
    if(busy)return;if(node.key!==activeFolder)resetEdits();activeFolder=node.key;page=0;if(node.key)collapsed.delete(node.key);renderFolders();render();find('files').scrollTop=0;
    (node.key?folderControls.find(entry=>entry.node===node)?.buttons.at(-1):find('all-folders'))?.focus({preventScroll:true});
  }
  function renderFolders(){
    folderControls=[];const tree=doc.createElement('ul');tree.className='batch-folder-tree';
    function append(node,parent,top=false){
      const entry=doc.createElement('li'),row=doc.createElement('div');row.className='batch-folder-row';row.dataset.folderPath=node.path;
      const buttons=[];
      if(node.children.size){
        const expand=doc.createElement('button');expand.type='button';expand.className='batch-folder-expand';expand.textContent=collapsed.has(node.key)?'▸':'▾';
        expand.setAttribute('aria-label',(collapsed.has(node.key)?'Expand ':'Collapse ')+node.path);expand.setAttribute('aria-expanded',String(!collapsed.has(node.key)));
        expand.onclick=()=>{if(busy)return;collapsed.has(node.key)?collapsed.delete(node.key):collapsed.add(node.key);renderFolders();controls();folderControls.find(entry=>entry.node===node)?.buttons[0]?.focus({preventScroll:true});};row.append(expand);buttons.push(expand);
      }else{const spacer=doc.createElement('span');spacer.setAttribute('aria-hidden','true');row.append(spacer);}
      const check=doc.createElement('input');check.type='checkbox';check.setAttribute('aria-label','Select '+node.path+' and subfolders');
      check.onchange=()=>{changeTargets(node.files,check.checked);render();};
      const name=doc.createElement('button');name.type='button';name.className='batch-folder-name';name.textContent=top?node.path||node.name:node.name;name.title=node.path;
      if(activeFolder===node.key)name.setAttribute('aria-current','location');name.onclick=()=>browse(node);buttons.push(name);
      const count=doc.createElement('small');row.append(check,name,count);entry.append(row);parent.append(entry);folderControls.push({node,check,count,buttons});
      if(node.children.size&&!collapsed.has(node.key)){const children=doc.createElement('ul');for(const child of [...node.children.values()].sort((a,b)=>folders.order.compare(a.name,b.name)))append(child,children);entry.append(children);}
    }
    for(const node of folders.roots)append(node,tree,true);
    find('folders').replaceChildren(tree);find('all-folders').setAttribute('aria-current',activeFolder?'false':'location');syncFolders();
  }
  function render(){
    const visible=scope()?.files||[],rows=visible.slice(page*pageSize,(page+1)*pageSize).map(item=>{
      const row=doc.createElement('label');row.className='batch-tag-file';row.dataset.mediaId=item.id;
      const check=doc.createElement('input');check.type='checkbox';check.checked=selected.has(item.id);check.disabled=busy;
      check.onchange=()=>{changeTargets([item],check.checked);controls();};
      const description=doc.createElement('span'),title=doc.createElement('strong'),path=doc.createElement('small');
      title.textContent=item.title;path.textContent=item.path;description.append(title,path);
      const status=doc.createElement('small');status.textContent=outcomes.get(item.id)||(labels[item.tagging?.status]||'Not tracked')+(item.tagging?.stamp?.engineVersion?' · '+item.tagging.stamp.engineVersion:'');status.className=outcomes.get(item.id)?.startsWith('Error:')?'batch-tag-error':'';
      row.append(check,description,status);return row;
    });
    find('files').replaceChildren(...rows);find('page').textContent=visible.length?`${page*pageSize+1}–${Math.min(visible.length,(page+1)*pageSize)} of ${visible.length}`:'No files';
    find('folder-path').textContent=activeFolder?scope().path:'All folders';find('folder-count').textContent=visible.length+' files, including subfolders';find('only-folder').hidden=!activeFolder;controls();
  }
  function open(candidates,{saveUndoPatch=false,automatic=false}={}){
    if(busy||destroyed||dialog.open)return;
    automaticReview=automatic;
    items=candidates.filter(item=>item.kind==='music').map(item=>({...item,tags:{...item.tags}}));if(!items.length){notice('No music files need tag review.');return;}
    folders=createBatchFolderTree(items);items=folders.root.files;activeFolder='';collapsed=new Set([...folders.nodes.keys()].filter(key=>key&&!folders.roots.some(node=>node.key===key)));folderControls=[];
    for(const item of items)acknowledged.add(key(item));
    origin=doc.activeElement;replaceSelection(items);outcomes=new Map();page=0;stop=false;
    form.reset();resetEdits();
    find('undo').checked=saveUndoPatch;find('error').textContent='';find('status').textContent=automatic?'These files are untracked, changed, unprotected, or were processed by an older engine. Review them before saving.':'';
    refreshCommon();renderFolders();render();dialog.showModal();
  }
  function close(){if(busy)return;previewOpen=false;artwork.setItems([]);dialog.close();origin?.focus?.({preventScroll:true});}
  find('close').onclick=close;dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  find('all').onchange=()=>{replaceTargets(find('all').checked?items:[]);render();};
  find('all-folders').onclick=()=>browse(folders.root);
  find('only-folder').onclick=()=>{replaceTargets(scope().files);render();};
  find('previous').onclick=()=>{page--;render();};find('next').onclick=()=>{page++;render();};
  find('stop').onclick=()=>{stop=true;controls();};
  form.onsubmit=async event=>{
    event.preventDefault();if(busy||previewOpen||!selected.size||!form.reportValidity())return;
    for(const field of fields){if(field.mode.value==='set'&&!field.input.value.trim()){field.input.setCustomValidity('Enter a value, or choose Clear.');field.input.reportValidity();return;}}
    const changes={};for(const field of fields){if(field.mode.value==='keep')continue;changes[field.name]=field.mode.value==='clear'?null:field.input.type==='number'?field.input.valueAsNumber:field.input.value.trim();}
    const jobs=items.filter(item=>selected.has(item.id)),undo=find('undo').checked;let saved=0,failed=0;stop=false;busy=true;find('error').textContent='';render();
    for(const item of jobs){
      if(stop||destroyed)break;
      find('status').textContent=`Processing ${saved+failed+1} of ${jobs.length}: ${item.title}`;
      try{
        const details=await api.readTags(item.id);
        if(!details.writable)throw new Error('Unsupported format or independently read-only file');
        if(stop||destroyed)break;
        const result=await api.saveTags({id:item.id,expectedSha256:details.sha256,tags:{...details.tags,...changes},saveUndoPatch:undo});
        item.tags={...details.tags,...changes};syncItems(result.items);
        onSaved(result,item.id);saved++;selectFile(item.id,false);outcomes.set(item.id,'Saved · read-only');
      }catch(error){failed++;outcomes.set(item.id,'Error: '+error.message);}
      render();
    }
    busy=false;if(selected.size)refreshCommon();else resetEdits();find('status').textContent=`${saved} processed, ${failed} failed${stop?' · stopped before the remaining files':''}.`;
    if(failed)find('error').textContent='Failed files remain selected. Check each error before retrying.';
    notice(`${saved} files processed${failed?', '+failed+' failed':''}.`);render();
    mergeArrivals();
  };
  function mergeArrivals(){
    if(!automaticReview||!dialog.open||busy||destroyed)return;
    const known=new Set(items.map(item=>item.id));
    const added=[];
    for(const item of pending){
      if(acknowledged.has(key(item)))continue;
      acknowledged.add(key(item));
      if(!known.has(item.id))added.push({...item,tags:{...item.tags}});
    }
    if(!added.length)return;
    // Never extend an in-progress edit to files the user hasn't reviewed.
    const selectNew=selected.size===items.length&&!outcomes.size&&fields.every(field=>field.mode.value==='keep');
    if(selectNew)for(const item of added)selected.add(item.id);
    folders=createBatchFolderTree([...items,...added]);
    items=folders.root.files;
    replaceSelection(items.filter(item=>selected.has(item.id)));
    if(!folders.nodes.has(activeFolder))activeFolder='';
    find('status').textContent=added.length+' more files arrived.'+(selectNew?'':' They are unchecked to preserve your edits.');
    renderFolders();render();
  }
  function schedule(delay=300){
    if(destroyed||timer!==null)return;
    timer=setTimeout(()=>{timer=null;if(destroyed||importing||busy||dialog.open||doc.querySelector('dialog[open]')||doc.activeElement?.matches('input,textarea,[contenteditable="true"]'))return;
      const unseen=pending.filter(item=>!acknowledged.has(key(item)));if(unseen.length)open(unseen,{saveUndoPatch:defaultUndo,automatic:true});
    },delay);
  }
  let defaultUndo=false;
  const retry=()=>schedule();doc.addEventListener('close',retry,true);doc.addEventListener('focusout',retry);
  function consider(candidates,{saveUndoPatch=false,watched=false}={}){
    pending=candidates.filter(item=>item.kind==='music'&&pendingStates.has(item.tagging?.status));
    defaultUndo=saveUndoPatch;
    if(dialog.open){
      syncItems(candidates);
      mergeArrivals();
      if(!busy)refreshCommon();
    }
    if(watched){clearTimeout(timer);timer=null;}
    schedule(watched?1200:300);
  }
  function importProgress({review,message,finished,failed},latest){
    importing=!finished;
    if(review?.length&&!dialog.open){
      for(const item of review)reviewedDropIds.add(item.id);
      previewOpen=true;
      open(review,{saveUndoPatch:defaultUndo});
    }
    if(finished){
      // Closing the preview dismisses this batch even if indexing finishes later.
      if(!failed)for(const item of latest){
        if(reviewedDropIds.has(item.id))acknowledged.add(key(item));
      }
      reviewedDropIds.clear();
    }
    if(previewOpen){
      find('status').textContent=message;
      if(!finished)return;
      if(failed){close();notice(message);}
      else{
        previewOpen=false;
        syncItems(latest);
        refreshCommon();render();
      }
    }else if(finished||!review)notice(message);
    if(finished)schedule();
  }
  return {open,consider,importProgress,pending:candidates=>candidates.filter(item=>pendingStates.has(item.tagging?.status)),destroy(){destroyed=true;stop=true;clearTimeout(timer);artwork.destroy();doc.removeEventListener('close',retry,true);doc.removeEventListener('focusout',retry);}};
}
