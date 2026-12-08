function createDatabasePanel(section,api){
  const list=section.querySelector('[data-db-list]');
  const refreshButton=section.querySelector('[data-db-refresh]');
  const statusText=section.querySelector('[data-db-status]');
  const help=section.querySelector('[data-db-help]');
  const jobText=section.querySelector('[data-db-job]');
  const actions=section.querySelectorAll('[data-db-action]');
  const rows=new Map();
  let active=false,revision=0,timer,checking=false,submitting=false,job=null;
  let databases=[];
  const visible=()=>active&&!document.hidden;

  function makeRow(db){
    const row=document.createElement('li');
    const heading=document.createElement('div'),name=document.createElement('span'),badge=document.createElement('span');
    heading.className='database-name';
    badge.className='database-status';
    heading.append(name,badge);
    const location=document.createElement('small'),detail=document.createElement('small');
    const info=document.createElement('div');
    info.append(heading,location,detail);
    const button=document.createElement('button');
    button.type='button';button.className='settings-secondary';
    const server=db.kind==='PostgreSQL';
    button.textContent=server?'Start server':'Check integrity';
    button.setAttribute('aria-label',button.textContent+' · '+db.name);
    button.onclick=()=>run(db.id,server?'start':'check');
    row.append(info,button);list.append(row);
    const elements={row,name,badge,location,detail,button};
    rows.set(db.id,elements);
    return elements;
  }
  function render(){
    const busy=submitting||job?.phase==='running';
    const states=new Map();
    for(const db of databases){
      states.set(db.id,db.state);
      const {name,badge,location,detail,button}=rows.get(db.id)??makeRow(db);
      const server=db.kind==='PostgreSQL';
      name.textContent=db.name;
      badge.dataset.state=db.state;
      badge.textContent=({online:'Online',offline:'Offline',error:'Error',missing:server?'Unavailable':'Not created'})[db.state];
      location.textContent=db.kind+' · '+db.location;
      detail.textContent=db.state==='error'||db.state==='offline'||(server&&db.state==='missing')?db.detail:'';
      button.hidden=server&&db.state!=='offline';
      button.disabled=busy||(server?db.state!=='offline':db.state!=='online');
    }
    const matching=states.get('primary')==='online',library=states.get('library')==='online';
    const catalog=states.get('catalog'),canCreate=catalog==='missing';
    for(const button of actions){
      const action=button.dataset.dbAction;
      button.disabled=busy||!matching||(catalog!=='online'&&!(action==='match'&&canCreate))||
        ((action==='match'||action==='editions')&&!library);
    }
    help.textContent=!databases.length?'':!matching?'Catalog updates require the MusicBrainz server used for matching.':
      canCreate?'Match imported scrobbles to create the catalog.':'';
    jobText.textContent=job?job.label+' · '+job.message:'';
    jobText.dataset.phase=job?.phase??'';
    refreshButton.disabled=checking||!api.databaseStatus;
  }
  async function refresh(){
    if(!visible()||!api.databaseStatus)return;
    clearTimeout(timer);
    const request=++revision;
    checking=true;statusText.textContent=databases.length?'':'Checking databases…';refreshButton.disabled=true;
    try{
      const snapshot=await api.databaseStatus();
      if(request!==revision)return;
      databases=snapshot.databases;job=snapshot.job;
      statusText.textContent='';
    }catch(error){
      if(request!==revision)return;
      databases=[];rows.clear();list.replaceChildren();
      statusText.textContent='Could not check databases. '+error.message;
    }finally{
      if(request===revision){
        checking=false;render();
        if(visible())timer=setTimeout(refresh,30000);
      }
    }
  }
  async function run(id,action){
    if(submitting||job?.phase==='running')return;
    submitting=true;render();
    try{job=await api.runDatabaseScript(id,action);}
    catch(error){if(job?.phase!=='error')job={phase:'error',label:'Database operation',message:error.message};}
    finally{submitting=false;render();void refresh();}
  }
  function syncVisibility(){
    clearTimeout(timer);revision++;checking=false;
    if(visible())void refresh();
  }
  refreshButton.onclick=refresh;
  for(const button of actions)button.onclick=()=>run('catalog',button.dataset.dbAction);
  if(api.databaseStatus)api.subscribe('database-job',next=>{
    job=next;
    if(!visible())return;
    render();
    if(next.phase!=='running'&&!submitting)void refresh();
  });
  document.addEventListener('visibilitychange',syncVisibility);
  return {setActive(value){
    if(value===active)return;
    active=value;
    if(value&&!api.databaseStatus)statusText.textContent='Restart Mediation to load database controls.';
    syncVisibility();
  }};
}
