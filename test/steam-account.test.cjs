const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createSteamAccount}=require('../src/steam-account.cjs');

test('Steam verifies the loopback assertion before saving the account and returning focus',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'steam-account-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  let approval,restorations=0,valid=false;
  const options={directory,openExternal:url=>{approval=new URL(url);},changed(){},
    prepareWindow:()=>()=>restorations++,
    fetch:async(url,{body})=>{
      assert.equal(url,'https://steamcommunity.com/openid/login');
      assert.equal(body.get('openid.mode'),'check_authentication');
      return new Response('is_valid:'+valid+'\n');
    }};
  const steam=createSteamAccount(options);
  t.after(()=>steam.close());
  const id='76561198000000000';
  for(valid of [false,true]){
    await steam.connect();
    const callback=new URL(approval.searchParams.get('openid.return_to'));
    const fields={op_endpoint:approval.origin+approval.pathname,claimed_id:'https://steamcommunity.com/openid/id/'+id,
      identity:'https://steamcommunity.com/openid/id/'+id,return_to:callback.href,response_nonce:'test',assoc_handle:'test'};
    for(const [k,v] of Object.entries({...fields,mode:'id_res',ns:approval.searchParams.get('openid.ns'),signed:Object.keys(fields).join(',')}))
      callback.searchParams.set('openid.'+k,v);
    assert.equal((await fetch(callback)).status,valid?200:400);
    assert.equal(steam.status().account,valid?id:null);
  }
  assert.equal(restorations,2);
  assert.equal(createSteamAccount(options).status().account,id);
  steam.disconnect();
  assert.equal(createSteamAccount(options).status().account,null);
});
