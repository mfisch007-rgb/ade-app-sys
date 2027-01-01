import React,{useEffect,useMemo,useState} from 'react';
import {fetchAccountSession,fetchMyEntitlements} from '../services/api.js';
import FounderMissionControl from './FounderMissionControl.jsx';
import OperationsDashboard from './OperationsDashboard.jsx';
import PartnerPortal from './PartnerPortal.jsx';
import ReadOnlyPortal from './ReadOnlyPortal.jsx';
export function PersonaShell({children,onNavigate}){const [session,setSession]=useState(null),[scopes,setScopes]=useState([]);
useEffect(()=>{let active=true;fetchAccountSession().then(async s=>{if(!active)return;setSession(s);const role=String(s.claims?.persona||s.person?.role||'').toUpperCase();if(['OPERATOR','ANALYST','MARKETER'].includes(role)){try{const e=await fetchMyEntitlements();if(active)setScopes(e.scopes||[])}catch{if(active)setScopes([])}}}).catch(()=>{if(active)setSession(null)});return()=>{active=false}},[]);
const p=session?.person||{},c=session?.claims||{},role=String(c.role||p.role||c.persona||'').toUpperCase(),level=Number(p.level??c.level??0);
const founder=role==='FOUNDER'&&level>=3,legacyAdmin=role==='ADMIN'&&c.pinVerified===true&&!p.id,elevated=founder||legacyAdmin;
const has=s=>elevated||scopes.includes('trading_and_gaming.all')||scopes.includes(s);
const nav=useMemo(()=>[{label:'Overview'},{label:'Forex',scope:'trading.forex'},{label:'Binary',scope:'trading.binary'},{label:'Gaming / Aviator',scope:'gaming.capabilities'},{label:'Connectors'},{label:'Partner sandbox'}].filter(x=>(!x.scope||has(x.scope))&&(!['PARTNER','VIEWER','TRIAL'].includes(role)||!['Connectors'].includes(x.label))),[elevated,scopes.join('|'),role]);
return <main style={{display:'grid',gap:12,color:'#eef5ff'}}><header style={{background:'#0b1b2d',border:'1px solid #243c55',borderRadius:12,padding:14}}><strong>ADE Persona Command Center</strong><div style={{color:'#a8b8ca',fontSize:12}}>{role||'ROLE UNVERIFIED'} · L{level||0} · authenticated server scopes</div><nav style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:10}}>{nav.map(x=><button key={x.label} onClick={()=>onNavigate?.(x.label)}>{x.label}</button>)}</nav></header>
{elevated&&<FounderMissionControl authorized legacyBootstrapAdmin={legacyAdmin}/>}
{!elevated&&['OPERATOR','ANALYST','MARKETER'].includes(role)&&<OperationsDashboard scopes={scopes} canReveal={false}/>}
{role==='PARTNER'&&<PartnerPortal/>}
{['VIEWER','TRIAL'].includes(role)&&<ReadOnlyPortal/>}
{!session&&<p style={{color:'#a8b8ca'}}>Authenticated session unavailable. Privileged panels remain hidden.</p>}
{children}</main>}
