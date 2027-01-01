import React, { useEffect, useMemo, useState } from 'react';
import { fetchAccountSession, fetchConnectorSessions, fetchMyEntitlements, fetchQueueStatus, grantEntitlementScope, revokeEntitlementScope, revealConnectorSessions, verifyPin, ALLOWED_SCOPES } from '../services/api.js';
import { StatusBadge } from './StatusBadge.jsx';
import FounderMissionControl from './FounderMissionControl.jsx';
import OperationsDashboard from './OperationsDashboard.jsx';
import PartnerPortal from './PartnerPortal.jsx';
import ReadOnlyPortal from './ReadOnlyPortal.jsx';

const panel = { background:'#0b1b2d', border:'1px solid #243c55', borderRadius:12, padding:14, minWidth:0 };
const button = { background:'#173653', color:'#eef5ff', border:'1px solid #355a7a', borderRadius:7, padding:'8px 11px', cursor:'pointer' };
const muted = { color:'#a8b8ca', fontSize:12 };
export function PersonaShell({ children, capabilities = [], onNavigate }) {
  const [session,setSession]=useState(null),[entitlements,setEntitlements]=useState(null),[queue,setQueue]=useState(null),[connectors,setConnectors]=useState(null);
  const [notice,setNotice]=useState(''),[userId,setUserId]=useState(''),[scope,setScope]=useState(ALLOWED_SCOPES[0]),[revealed,setRevealed]=useState(null);
  useEffect(()=>{let active=true;Promise.allSettled([fetchAccountSession(),fetchMyEntitlements(),fetchQueueStatus(),fetchConnectorSessions()]).then(r=>{if(!active)return;if(r[0].status==='fulfilled')setSession(r[0].value);if(r[1].status==='fulfilled')setEntitlements(r[1].value);if(r[2].status==='fulfilled')setQueue(r[2].value);if(r[3].status==='fulfilled')setConnectors(r[3].value);});return()=>{active=false;};},[]);
  const person=session?.person||{},claims=session?.claims||{},persona=String(claims.persona||person.persona||person.role||'').toUpperCase(),level=Number(person.level??claims.level??0);
  const founder=persona==='FOUNDER'&&level>=3, admin=persona==='ADMIN'&&claims.pinVerified===true&&(!person.id||Number.isFinite(Number(claims.credentialVersion))), elevated=founder||admin;
  const scopes=entitlements?.scopes||entitlements?.entitlement?.scopes||[];
  const has=key=>elevated||scopes.includes('trading_and_gaming.all')||scopes.includes(key);
  const navigation=useMemo(()=>[{label:'Overview'},{label:'Forex',scope:'trading.forex'},{label:'Binary',scope:'trading.binary'},{label:'Gaming / Aviator',scope:'gaming.capabilities'},{label:'Connectors'},{label:'Partner sandbox'}].filter(x=>!x.scope||has(x.scope)),[elevated,scopes.join('|')]);
  const change=async grant=>{try{if(!userId.trim())throw new Error('Enter account/person ID.');const pin=window.prompt('Founder/Admin PIN required for entitlement changes');if(!pin)return;await verifyPin(pin);if(grant)await grantEntitlementScope(userId.trim(),scope);else await revokeEntitlementScope(userId.trim(),scope);setNotice((grant?'Granted ':'Revoked ')+scope+' for '+userId.trim());}catch(e){setNotice(e.message||'Entitlement update failed');}};
  const reveal=async()=>{try{const pin=window.prompt('Founder/Admin PIN required to reveal Pocket Option session values');if(!pin)return;await verifyPin(pin);const result=await revealConnectorSessions();setRevealed(result.reveal);setNotice('Reveal completed; server audit event submitted.');}catch(e){setNotice(e.message||'Reveal denied');}};
  const card=(title,body)=><section style={panel}><h3 style={{marginTop:0}}>{title}</h3>{body}</section>;
  return <main style={{display:'grid',gap:12,color:'#eef5ff'}}>
    <header style={panel}><strong>ADE Persona Command Center</strong><div style={muted}>{persona||'ROLE UNVERIFIED'} · L{level||0} · navigation filtered from server scopes</div><nav style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:10}}>{navigation.map(x=><button key={x.label} style={button} onClick={()=>onNavigate?.(x.label)}>{x.label}</button>)}</nav></header>
    {notice&&<p role="status" style={muted}>{notice}</p>}
    {elevated&&<FounderMissionControl authorized={elevated} legacyBootstrapAdmin={admin&&!founder}/>}
    {!elevated&&['OPERATOR','ANALYST','MARKETER'].includes(persona)&&<OperationsDashboard canReveal={false}/>}
    {persona==='PARTNER'&&<PartnerPortal/>}
    {['VIEWER','TRIAL'].includes(persona)&&<ReadOnlyPortal/>}
    {elevated&&false&&<div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,280px),1fr))',gap:12}}>
      {card('Guardrails',<p>CUSTOMER: <StatusBadge status="OFF"/> PAYSTACK LIVE: <StatusBadge status="OFF"/> <strong>Migration 002: BLOCKED</strong></p>)}
      {card('Queue / DLQ',queue?<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:12}}>{JSON.stringify(queue,null,2)}</pre>:<p style={muted}>Queue status unavailable; no counts inferred.</p>)}
      {card('Entitlements',<><input aria-label="Account/person ID" placeholder="Account/person ID" value={userId} onChange={e=>setUserId(e.target.value)}/><select aria-label="Scope" value={scope} onChange={e=>setScope(e.target.value)}>{ALLOWED_SCOPES.map(x=><option key={x}>{x}</option>)}</select><button style={button} onClick={()=>change(true)}>Grant</button> <button style={button} onClick={()=>change(false)}>Revoke</button></>)}
      {card('Accountable Officers & Approvals',<p style={muted}>Continue in the existing Workforce / PROCARTA view. Keep submitter and approver distinct; this shell does not create a second officer or approval registry.</p>)}
      {card('Connector sessions',<><p style={muted}>Redacted metadata only; null expiry and lastVerified remain null when adapters do not provide them.</p><button style={button} onClick={reveal}>PIN-gated reveal</button>{revealed&&<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(revealed,null,2)}</pre>}</>)}
    </div>}
    {!elevated&&persona==='OPERATOR'&&card('Connector & SSID sessions',connectors?.connectors?<table style={{width:'100%',fontSize:12}}><thead><tr><th>Provider</th><th>Demo</th><th>Live</th><th>Expiry / last verified</th></tr></thead><tbody>{connectors.connectors.map(x=><tr key={x.provider}><td>{x.provider}</td><td>{x.demo?.ssidPresent?'Present · redacted':'Not exposed / absent'}</td><td>{x.live?.ssidPresent?'Present · redacted':'Not exposed / absent'}</td><td>{String(x.demo?.expiresAt??null)} / {String(x.demo?.lastVerified??null)}</td></tr>)}</tbody></table>:<p style={muted}>Metadata unavailable or access denied.</p>)}
    {['PARTNER','VIEWER','TRIAL'].includes(persona)&&card('Tenant-scoped read / sandbox',<p style={muted}>Only tenant-authorized read and sandbox content is rendered. Connector sessions and internal secrets are not requested for this persona.</p>)}
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,250px),1fr))',gap:12}}>{has('trading.forex')&&card('Forex',<StatusBadge status="UNVERIFIED"/>)}{has('trading.binary')&&card('Binary',<StatusBadge status="UNVERIFIED"/>)}{has('gaming.capabilities')&&card('Aviator',<><StatusBadge status="SIMULATED/PAPER"/><p style={muted}>Analytics and operator-configured dual-stake rules only: 10:1 ratio, profit target and stop-loss. No guaranteed next-crash prediction.</p></>)}{has('gaming.capabilities')&&card('Bookies',<StatusBadge status="UNVERIFIED"/>)}{capabilities.filter(x=>!x.scope||has(x.scope)).map(x=>card(x.title||x.name,<><p>{x.description}</p><StatusBadge status={x.status||'UNVERIFIED'}/>{x.children}</>))}</div>
    {children}
  </main>;
}
