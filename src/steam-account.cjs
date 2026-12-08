const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {once}=require('node:events');

const endpoint='https://steamcommunity.com/openid/login';
const namespace='http://specs.openid.net/auth/2.0';
const identifier=namespace+'/identifier_select';

function createSteamAccount({directory,openExternal,prepareWindow,changed,fetch=globalThis.fetch}){
  const file=path.join(directory,'steam-id.txt');
  let account=null, pending=null, message='';
  try{account=fs.readFileSync(file,'utf8').trim();}catch(error){if(error.code!=='ENOENT')throw error;}
  const status=()=>({account,awaitingApproval:!!pending,message});
  function finish(attempt,text,restore=true){
    if(pending!==attempt)return;
    pending=null;
    clearTimeout(attempt.timer);
    attempt.server.close();
    attempt.release?.(restore);
    message=text;
    changed(status());
  }
  async function receive(attempt,req,res){
    const reply=(code,text)=>{
      res.writeHead(code,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer',Connection:'close'});
      res.end(text);
    };
    const callback=attempt.callback;
    if(!callback||pending!==attempt||req.method!=='GET'||req.headers.host!==callback.host||
        req.url.split('?')[0]!==callback.pathname||attempt.verifying)return reply(404,'No pending Steam sign-in at this address.');
    const params=new URLSearchParams(req.url.split('?').slice(1).join('?'));
    const get=key=>params.get('openid.'+key);
    if(get('mode')==='cancel'){
      reply(200,'Steam sign-in canceled.');
      return finish(attempt,'Sign-in canceled.');
    }
    attempt.verifying=true;
    try{
      const id=/^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(get('claimed_id'))?.[1];
      const signed=(get('signed')||'').split(',');
      if(!id||get('mode')!=='id_res'||get('ns')!==namespace||get('op_endpoint')!==endpoint||
          get('return_to')!==callback.href||get('identity')!==get('claimed_id')||
          !['claimed_id','identity','return_to','op_endpoint','response_nonce','assoc_handle'].every(key=>signed.includes(key)&&get(key)))
        throw new Error('Steam returned an invalid sign-in response.');
      params.set('openid.mode','check_authentication');
      const verification=await fetch(endpoint,{method:'POST',body:params,redirect:'error',signal:AbortSignal.timeout(15000)});
      if(!verification.ok||!/^is_valid:true\r?$/m.test(await verification.text()))
        throw new Error('Steam could not verify this sign-in.');
      if(pending!==attempt)return reply(410,'This sign-in has expired.');
      fs.writeFileSync(file+'.tmp',id+'\n');
      fs.renameSync(file+'.tmp',file);
      account=id;
      reply(200,'Steam connected. You can return to Mediation.');
      finish(attempt,'');
    }catch(error){
      reply(400,'Steam sign-in failed. Return to Mediation to try again.');
      finish(attempt,error.message);
    }
  }
  async function connect(){
    if(pending||account)return status();
    const attempt={};
    pending=attempt;
    message='';
    attempt.server=http.createServer((req,res)=>void receive(attempt,req,res));
    try{
      await once(attempt.server.listen(0,'127.0.0.1'),'listening');
      if(pending!==attempt){attempt.server.close();return status();}
      const origin='http://127.0.0.1:'+attempt.server.address().port;
      attempt.callback=new URL(origin+'/steam/callback/'+randomUUID());
      const url=new URL(endpoint);
      for(const [key,value] of Object.entries({ns:namespace,mode:'checkid_setup',realm:origin+'/',return_to:attempt.callback.href,identity:identifier,claimed_id:identifier}))
        url.searchParams.set('openid.'+key,value);
      attempt.timer=setTimeout(()=>finish(attempt,'Steam sign-in expired.'),5*60*1000);
      attempt.release=prepareWindow();
      changed(status());
      await openExternal(url.href);
    }catch(error){finish(attempt,error.message);throw error;}
    return status();
  }
  return {status,connect,cancel(){if(pending)finish(pending,'Sign-in canceled.');return status();},
    disconnect(){if(pending)finish(pending,'');fs.rmSync(file,{force:true});account=null;message='';changed(status());return status();},
    close(){if(pending)finish(pending,'',false);}};
}
module.exports={createSteamAccount};
