const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {createColorProfilePreference}=require('../src/color-profile.cjs');

function fixture(t){
  // Exercise atomic renames in the writable workspace; the shell's virtual temp folder rejects them.
  const root=path.resolve(__dirname),directory=fs.mkdtempSync(path.join(root,'.color-profile-'));
  t.after(()=>{
    if(!path.resolve(directory).startsWith(root+path.sep))throw new Error('Unexpected temporary directory');
    fs.rmSync(directory,{recursive:true,force:true});
  });
  const calls=[],commandLine={appendSwitch:(...args)=>calls.push(['append',...args]),removeSwitch:name=>calls.push(['remove',name])};
  return {directory,calls,commandLine,file:path.join(directory,'display-settings.json')};
}

test('sRGB defaults on and changes persist without changing the active process until the next launch',t=>{
  const f=fixture(t),first=createColorProfilePreference(f.directory,f.commandLine);
  assert.equal(first.enabled,true);assert.equal(first.active,true);
  assert.deepEqual(f.calls,[['append','force-color-profile','srgb']]);
  first.setEnabled(false);
  assert.equal(first.enabled,false);assert.equal(first.active,true);
  assert.equal(f.calls.length,1,'saving a preference does not alter Chromium in the running process');
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file,'utf8')),{forceSrgb:false});
  const second=createColorProfilePreference(f.directory,f.commandLine);
  assert.equal(second.enabled,false);assert.equal(second.active,false);
  assert.deepEqual(f.calls.at(-1),['remove','force-color-profile']);
  second.setEnabled(true);assert.equal(second.active,false);
  const third=createColorProfilePreference(f.directory,f.commandLine);
  assert.equal(third.active,true);assert.deepEqual(f.calls.at(-1),['append','force-color-profile','srgb']);
});

test('invalid values and failed writes preserve the saved and in-memory preference',t=>{
  const f=fixture(t),settings=createColorProfilePreference(f.directory,f.commandLine);
  settings.setEnabled(true);
  assert.throws(()=>settings.setEnabled('false'),/Invalid sRGB setting/);
  // A directory at the temporary file path makes the write fail without changing the saved file.
  const temporary=f.file+'.'+process.pid+'.tmp';fs.mkdirSync(temporary);
  assert.throws(()=>settings.setEnabled(false));
  assert.equal(settings.enabled,true);assert.equal(settings.active,true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.file,'utf8')),{forceSrgb:true});
});

test('a malformed startup preference preserves the existing default and reports the problem',t=>{
  const f=fixture(t);fs.writeFileSync(f.file,'{"forceSrgb":"false"}');
  const warnings=[],warn=console.warn;console.warn=(...args)=>warnings.push(args);
  let settings;try{settings=createColorProfilePreference(f.directory,f.commandLine);}finally{console.warn=warn;}
  assert.equal(settings.enabled,true);assert.equal(settings.active,true);assert.equal(warnings.length,1);
});
