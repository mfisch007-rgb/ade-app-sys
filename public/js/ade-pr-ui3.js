const API='/api/v1';
window.addEventListener('ade-admin-sse-event',event=>{const host=document.getElementById('mission-sse-live');if(!host)return;const d=event.detail||{},row=document.createElement('div');row.className='row';row.textContent=String(d.meta?.timestamp||d.timestamp||new Date().toISOString())+' · '+String(d.type||d.topic||'EVENT');host.prepend(row);while(host.children.length>30)host.lastChild.remove();});
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const badge=s=>{const ok=['LIVE','CONFIGURED','SIMULATED/PAPER','UNVERIFIED','OFF'];const v=ok.includes(s)?s:'UNVERIFIED';return '<span class="pill '+(v==='LIVE'?'good':v==='OFF'?'bad':v==='SIMULATED/PAPER'?'warn':'muted')+'">'+v+'</span>'};
async function api(path,token,options={}){const headers={Accept:'application/json',...(options.body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})};const r=await fetch(API+path,{credentials:'same-origin',cache:'no-store',...options,headers});const j=await r.json().catch(()=>({}));if(!r.ok){const e=new Error(j.error||'API_REQUEST_FAILED');e.status=r.status;throw e}return j}
const card=(title,body)=>'<section class="card wide"><h3>'+esc(title)+'</h3>'+body+'</section>';
const text=v=>'<span class="muted">'+esc(v)+'</span>';
async function pin(token){
 const value=window.prompt('Enter your authorization PIN');if(!value)return false;
 const session=await api('/account/session',token);
 const persona=String(session?.claims?.persona||session?.identity?.persona||'').toUpperCase();
 const path=persona==='WORKFORCE'?'/account/pin':persona==='ADMIN'?'/auth/pin':null;
 if(!path)throw Error('PIN_STEP_UP_NOT_AVAILABLE_FOR_THIS_SESSION');
 const elevated=await api(path,token,{method:'POST',body:JSON.stringify({pin:value})});
 if(!elevated?.token)throw Error('ELEVATED_SESSION_TOKEN_MISSING');
 auth.token=elevated.token;
 try{sessionStorage.setItem('ade_admin_token',elevated.token)}catch{}
 if(elevated.identity){auth.role=String(elevated.identity.role||elevated.identity.persona||auth.role).toUpperCase();auth.level=Number(elevated.identity.level||auth.level);auth.pinVerified=elevated.identity.pinVerified===true||elevated.identity.metadata?.pinVerified===true}
 return true;
}
async function renderMission(auth={}){
 const root=document.getElementById('app');if(!root)return;
 if(!auth.token){root.innerHTML=card('Mission Control','<p class="muted">Sign in to view your authorized workspace.</p>');return}
 const role=String(auth.role||'').toUpperCase(),level=Number(auth.level||0),founder=role==='FOUNDER'&&level>=3,legacy=role==='ADMIN'&&auth.isLegacy===true,elevated=founder||legacy;
 root.innerHTML=card('ADE Mission Control','<p class="muted">Loading server-authorized workspace…</p>');
 const settled=await Promise.allSettled([api('/account/session',auth.token),api('/queue/status',auth.token),api('/engagement/live-feeds',auth.token),api('/trading/entitlements/me',auth.token)]);
 const session=settled[0].status==='fulfilled'?settled[0].value:null,queue=settled[1].status==='fulfilled'?settled[1].value.queue:null,feeds=settled[2].status==='fulfilled'?settled[2].value.feeds||{}:{},ent=settled[3].status==='fulfilled'?settled[3].value:{};
 const scopes=ent.scopes||[],has=s=>elevated||scopes.includes('trading_and_gaming.all')||scopes.includes(s);
 let html='';
 if(elevated){
  html+=card('Guardrails','<div class="row"><b>CUSTOMER:</b> '+badge('OFF')+' <b>PAYSTACK LIVE:</b> '+badge('OFF')+' <b>Migration 002: BLOCKED</b></div>');
  html+=card('Queue / DLQ telemetry',queue?'<pre>'+esc(JSON.stringify(queue,null,2))+'</pre>':'<p class="muted">Queue telemetry unavailable; no counts inferred.</p>');
  window.ADE_ADMIN_SSE?.connect?.();
  const [wf,off,docs,audit,connectors,entitlements]=await Promise.allSettled([api('/workforce',auth.token),api('/workforce/accountable-officers',auth.token),api('/procarta/documents',auth.token),api('/audit?limit=100',auth.token),api('/connectors/sessions',auth.token),api('/admin/trading/entitlements',auth.token)]);
  const persons=wf.status==='fulfilled'?wf.value.persons||[]:[],o=off.status==='fulfilled'?off.value:null,documents=docs.status==='fulfilled'?docs.value.documents||[]:[],entries=audit.status==='fulfilled'?audit.value.entries||[]:[],conns=connectors.status==='fulfilled'?connectors.value.connectors||[]:[],grants=entitlements.status==='fulfilled'?entitlements.value.entitlements||[]:[];
  html+=card('Accountable Officers & Approvals',o?'<p class="muted">Canonical registry · bootstrap IDs protected · PROCARTA approval requires a different approver from submitter.</p><div class="row"><input id="officer-person" placeholder="Active workforce person ID"><button onclick="window.ADE_PR_UI3.officer(true)">Grant officer</button><button onclick="window.ADE_PR_UI3.officer(false)">Revoke officer</button></div><div>'+persons.filter(p=>p.status==='ACTIVE').map(p=>'<div class="row">'+text(p.fullName||p.username||p.id)+' '+((o.effectiveIds||[]).includes(p.id)?badge('CONFIGURED'):badge('UNVERIFIED'))+'</div>').join('')+'</div>':'<p class="muted">AccountableOfficerRegistry unavailable or server denied access.</p>');
  const stream=window.ADE_ADMIN_SSE?.events?.()||[];
  const actorIds=[session?.person?.id,session?.person?.username].filter(Boolean).map(String);
  const pending=documents.filter(d=>String(d.status||'').toUpperCase().includes('SUBMITTED')||String(d.status||'').toUpperCase().includes('PENDING'));
  html+=card('Approval queue',pending.length?pending.map(d=>{const self=actorIds.includes(String(d.submittedBy||''));return '<div class="row">'+text((d.title||d.id)+' · submitter '+(d.submittedBy||'unknown'))+(self?badge('OFF'):'')+'<button '+(self?'disabled':'')+' onclick="window.ADE_PR_UI3.approve('+JSON.stringify(String(d.id))+')">'+(self?'Self-approval blocked':'Approve')+'</button></div>'}).join(''):'<p class="muted">No pending tenant-scoped PROCARTA documents returned.</p>');
  html+=card('Trading / Gaming entitlement scopes','<div class="row"><input id="scope-user" placeholder="Account/person ID"><select id="scope-value"><option>trading.binary</option><option>trading.forex</option><option>gaming.capabilities</option><option>trading_and_gaming.all</option></select><button onclick="window.ADE_PR_UI3.scope(true)">Grant scope</button><button onclick="window.ADE_PR_UI3.scope(false)">Revoke scope</button></div><pre>'+esc(JSON.stringify(grants.map(x=>({userId:x.userId,scopes:x.scopes||[]})),null,2))+'</pre>');
  html+=card('Redacted connector inventory',conns.length?'<table><tr><th>Provider</th><th>Demo</th><th>Live</th><th>Expiry / verified</th></tr>'+conns.map(x=>'<tr><td>'+esc(x.provider)+'</td><td>'+esc(x.demo?.ssidPresent?'Present · redacted':'Absent / not exposed')+'</td><td>'+esc(x.live?.ssidPresent?'Present · redacted':'Absent / not exposed')+'</td><td>'+esc(String(x.demo?.expiresAt??null)+' / '+String(x.demo?.lastVerified??null))+'</td></tr>').join('')+'</table><button onclick="window.ADE_PR_UI3.reveal()">PIN-gated reveal</button><pre id="session-reveal"></pre>':'<p class="muted">Connector metadata unavailable.</p>');
  html+=card('Audit timeline',(entries.length?entries.map(e=>'<div class="row">'+text(e.timestamp||'timestamp unavailable')+' '+badge(String(e.payload?.type||e.type||e.topic||'UNVERIFIED'))+'</div>').join(''):'<p class="muted">No persisted audit entries returned.</p>')+(stream.length?'<hr><b>Existing canonical SSE stream</b>'+stream.map(e=>'<div class="row">'+text(e.at)+' '+badge(e.label)+'</div>').join(''):'<div class="muted">No events in the existing SSE buffer.</div>')+'<div id="mission-sse-live"></div>');
  window.ADE_PR_UI3=Object.assign(window.ADE_PR_UI3||{}, {officer:async grant=>{try{if(!await pin(auth.token))return;const id=document.getElementById('officer-person')?.value.trim();if(!id)throw Error('Person ID required');await api('/workforce/accountable-officers/'+(grant?'grant':'revoke'),auth.token,{method:'POST',body:JSON.stringify({personId:id})});await renderMission(auth)}catch(e){alert(e.message)}},approve:async id=>{try{if(!await pin(auth.token))return;await api('/procarta/documents/'+encodeURIComponent(id)+'/approve',auth.token,{method:'POST',body:'{}'});await renderMission(auth)}catch(e){alert(e.message+' · Server enforces accountable-officer and no-self-approval rules.')}},scope:async grant=>{try{if(!await pin(auth.token))return;const id=document.getElementById('scope-user')?.value.trim(),s=document.getElementById('scope-value')?.value;if(!id)throw Error('Account/person ID required');await api('/admin/trading/entitlements/'+encodeURIComponent(id)+'/scopes/'+encodeURIComponent(s),auth.token,{method:grant?'POST':'DELETE',body:grant?'{}':undefined});await renderMission(auth)}catch(e){alert(e.message)}},reveal:async()=>{try{if(!await pin(auth.token))return;const r=await api('/connectors/sessions/reveal',auth.token,{method:'POST',body:'{}'});document.getElementById('session-reveal').textContent=JSON.stringify(r.reveal,null,2)}catch(e){alert(e.message)}}});
 }else if(['OPERATOR','ANALYST','MARKETER'].includes(role)){
  const c=await api('/connectors/sessions',auth.token).catch(()=>null);
  html+=card('Operations dashboard',Object.entries(feeds).map(([k,v])=>'<div class="row">'+esc(k.toUpperCase())+' '+badge(v?.state==='LIVE_DATA_FLOWING'?'LIVE':v?.state==='CONFIGURATION_REQUIRED'?'OFF':'UNVERIFIED')+' '+text(v?.note||'No provider note')+'</div>').join('')||'<p class="muted">Feed status unavailable.</p>');
  html+=card('Queue / DLQ telemetry',queue?'<pre>'+esc(JSON.stringify(queue,null,2))+'</pre>':'<p class="muted">Unavailable; no counts inferred.</p>');
  html+=card('Connector / SSID inventory',c?'<table><tr><th>Provider</th><th>Demo</th><th>Live</th><th>Expiry / verified</th></tr>'+c.connectors.map(x=>'<tr><td>'+esc(x.provider)+'</td><td>'+esc(x.demo?.ssidPresent?'Present · redacted':'Absent / not exposed')+'</td><td>'+esc(x.live?.ssidPresent?'Present · redacted':'Absent / not exposed')+'</td><td>'+esc(String(x.demo?.expiresAt??null)+' / '+String(x.demo?.lastVerified??null))+'</td></tr>').join('')+'</table>':'<p class="muted">Metadata unavailable.</p>');
  if(has('trading.forex'))html+=card('Forex',badge(feeds.forex?.state==='LIVE_DATA_FLOWING'?'LIVE':feeds.forex?.state==='CONFIGURATION_REQUIRED'?'OFF':'UNVERIFIED'));
  if(has('trading.binary'))html+=card('Binary',badge(feeds.binary?.state==='LIVE_DATA_FLOWING'?'LIVE':'SIMULATED/PAPER'));
  if(has('gaming.capabilities'))html+=card('Aviator analytics',badge('SIMULATED/PAPER')+'<p class="muted">Non-predictive analytics only. Operator-configured dual-stake rules (ratio, profit target, max-loss and round cap) are not persisted or executable here. No guaranteed next-crash prediction. No live execution adapter exists.</p>');
  const bookies=(c?.connectors||[]).filter(x=>/Bet|book/i.test(x.provider));
  html+=bookies.map(x=>card(esc(x.provider),badge('UNVERIFIED')+'<p class="muted">Session details are not exposed by this adapter.</p>')).join('');
 }else if(['PARTNER','VIEWER','TRIAL'].includes(role)){
  const [org,overview,docs]=await Promise.allSettled([api('/commercial/organizations',auth.token),api('/commercial/overview',auth.token),api('/procarta/documents',auth.token)]);
  html+=card(role+' · tenant-scoped read / sandbox', '<p class="muted">Read-only content from authenticated tenant APIs. No internal secrets, connector sessions or trading/gaming menus.</p>');
  html+=card('Partner organizations',org.status==='fulfilled'?(org.value.organizations||[]).map(x=>'<div>'+esc(x.name)+' · '+esc(x.type)+'</div>').join(''):'<p class="muted">No tenant organization data available.</p>');
  html+=card('Partner access',overview.status==='fulfilled'?esc(String(overview.value.overview?.partnerAccess?.enabled?'Enabled':'Not enabled by backend')):'<p class="muted">Unavailable.</p>');
  html+=card('PROCARTA documents',docs.status==='fulfilled'?(docs.value.documents||[]).map(x=>'<div>'+esc(x.title||x.id)+' · '+esc(x.status)+'</div>').join(''):'<p class="muted">No tenant documents available.</p>');
 }else html+=card('Workspace','<p class="muted">Role not recognized by the server. No privileged navigation is shown.</p>');
 root.innerHTML=html||card('Mission Control','<p class="muted">No authorized panels available.</p>');
}
window.ADE_PR_UI3=window.ADE_PR_UI3||{};
window.ADE_PR_UI3.renderMission=renderMission;
window.addEventListener('ade-admin-mission-ready',e=>renderMission(e.detail||{}));
if(location.hash==='#mission')setTimeout(()=>{const ctx=window.ADE_PR_UI3_CONTEXT;if(ctx)renderMission(ctx())},0);
function renderPublicEntry(){const el=document.getElementById('ade-pr-ui3-public');if(!el)return;const token=sessionStorage.getItem('ade_admin_token');if(!token)return;api('/account/session',token).then(s=>{const role=String(s.claims?.role||s.person?.role||'').toUpperCase();el.hidden=false;el.innerHTML='<h2>ADE Workspace</h2><p>Authenticated persona: '+esc(role)+'. Open your server-authorized workspace.</p><a class="btn primary" href="/admin/#mission">Open workspace</a>';}).catch(()=>{el.hidden=true})}
renderPublicEntry();
