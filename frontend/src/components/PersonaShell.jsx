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
    {!elevated&&['OPERATOR','ANALYST','MARKETER'].includes(persona)&&<OperationsDashboard canReveal={false} scopes={scopes}/>}
    {persona==='PARTNER'&&<PartnerPortal/>}
    {['VIEWER','TRIAL'].includes(persona)&&<ReadOnlyPortal/>}
    {children}
  </main>;
}
