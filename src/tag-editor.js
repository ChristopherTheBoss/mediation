function createTagEditor({dialog,api,onSaved=()=>{},notice=()=>{}}){
  const find=id=>dialog.querySelector('#tag-editor-'+id),form=find('form'),fields=[...dialog.querySelectorAll('[data-tag]')];
  const kindFields=[...dialog.querySelectorAll('[data-tag-kind]')];
  const artwork=createTagArtwork(find('artwork'),api);
  let current=null,details=null,generation=0,busy=false,writing=false,origin=null,destroyed=false;
  function controls(){
    artwork.setBusy(busy);
    find('fields').disabled=busy||!details?.writable;
    find('save').disabled=busy||!details?.writable;
    find('undo').disabled=busy||!details?.writable;
    find('patches').disabled=busy;find('restore').disabled=busy||!details?.writable||!find('patches').value;
    find('folder').disabled=busy;find('close').disabled=writing;
  }
  async function open(item){
    if(writing||destroyed)return;
    origin=dialog.open?origin:dialog.ownerDocument.activeElement;
    current=item;details=null;const token=++generation;busy=true;
    const kind=item.kind==='video'?'video':'music';
    for(const label of kindFields){
      label.hidden=label.dataset.tagKind!==kind;
      label.querySelector('input').disabled=label.hidden;
    }
    find('music-help').hidden=kind!=='music';
    find('artwork').hidden=kind!=='music';
    form.reset();find('path').textContent=item.path;find('error').textContent='';find('status').textContent='Reading file tags…';find('patches').replaceChildren();controls();
    if(!dialog.open)dialog.showModal();
    artwork.setItems([]);if(kind==='music')artwork.setItems([item]);
    try{
      const value=await api.readTags(item.id);
      if(destroyed||token!==generation)return;
      details=value;
      for(const input of fields)input.value=value.tags[input.dataset.tag]??'';
      find('undo').checked=!!value.saveUndoPatch;
      for(const patch of value.undoPatches){
        const option=dialog.ownerDocument.createElement('option');option.value=patch.id;
        option.textContent=new Date(patch.createdAt).toLocaleString()+' · '+patch.originalName+' · '+patch.originalSha256.slice(0,12);find('patches').append(option);
      }
      if(!value.undoPatches.length){const option=dialog.ownerDocument.createElement('option');option.textContent='No matching undo patches';option.value='';find('patches').append(option);}
      const stamp=value.tagging?.stamp;
      find('status').textContent=(stamp?'Engine '+stamp.engineVersion+' · '+new Date(stamp.processedAt).toLocaleString()+' · SHA-256 '+stamp.sha256.slice(0,12)+'. ':'Not yet tracked. ')+(!value.writable?(value.writeUnavailable||'This file cannot be edited (unsupported format or no matching stamp for this read-only file).'):value.managedReadOnly?'Protected by µmedia. It will be re-locked after saving.':'Saving will track and protect this file.');
    }catch(error){if(token===generation)find('error').textContent=error.message;}
    finally{if(token===generation){busy=false;controls();if(details?.writable)fields[0].focus();}}
  }
  function close(){if(writing)return;++generation;current=details=null;artwork.setItems([]);dialog.close();origin?.focus?.({preventScroll:true});}
  find('close').onclick=close;
  dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
  find('patches').onchange=controls;
  find('folder').onclick=async()=>{try{await api.openTagPatches();}catch(error){find('error').textContent=error.message;}};
  form.onsubmit=async event=>{
    event.preventDefault();if(busy||!details?.writable||!form.reportValidity())return;
    const tags={};for(const input of fields)if(!input.disabled)tags[input.dataset.tag]=input.value.trim()===''?null:input.type==='number'?input.valueAsNumber:input.value.trim();
    const id=current.id;writing=busy=true;controls();find('error').textContent='';find('status').textContent=find('undo').checked?'Saving tags and verifying the undo patch…':'Saving tags…';
    try{
      const result=await api.saveTags({id,expectedSha256:details.sha256,tags,saveUndoPatch:find('undo').checked});
      onSaved(result,id);notice(result.edit?.changed===false?'Tags reviewed; version tracked and file protected.':result.edit?.undoPatch?'Tags saved and protected with a verified undo patch.':'Tags saved and file protected.');
      writing=false;close();
    }catch(error){find('error').textContent=error.message;find('status').textContent='';}
    finally{writing=busy=false;controls();}
  };
  find('restore').onclick=async()=>{
    const patchId=find('patches').value;if(busy||!details?.writable||!patchId)return;
    const item=current;writing=busy=true;controls();find('error').textContent='';find('status').textContent='Reconstructing and verifying the original file…';
    try{
      const result=await api.restoreTags({id:item.id,expectedSha256:details.sha256,patchId});onSaved(result,item.id);notice('Original file bytes restored.');
      writing=false;busy=false;await open(item);
    }catch(error){find('error').textContent=error.message;find('status').textContent='';}
    finally{writing=busy=false;controls();}
  };
  return {open,destroy(){destroyed=true;++generation;artwork.destroy();}};
}
