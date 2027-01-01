import React,{useEffect,useState} from 'react';
import {fetchAccountSession} from '../services/api.js';
import QueueHealthPanel from './QueueHealthPanel.jsx';
import AccountableOfficersPanel from './AccountableOfficersPanel.jsx';
import ApprovalQueue from './ApprovalQueue.jsx';
import AuditTimeline from './AuditTimeline.jsx';
import ConnectorSessionTable from './ConnectorSessionTable.jsx';
import {Panel,Muted} from './DashboardPrimitives.jsx';
import {StatusBadge} from './StatusBadge.jsx';
export default function FounderMissionControl({authorized:authorizedOverride,legacyBootstrapAdmin=false}){const [session,setSession]=useState(null);useEffect(()=>{fetchAccountSession().then(setSession).catch(()=>setSession(null))},[]);const p=session?.person||{},c=session?.claims||{};const founder=String(c.role||p.role||c.persona||'').toUpperCase()==='FOUNDER'&&Number(p.level??c.level)>=3;const authorized=authorizedOverride??(founder||legacyBootstrapAdmin);const actorId=p.id||p.username||null;return <main style={{display:'grid',gap:12,color:'#eef5ff'}}><Panel title="ADE guardrails"><b>CUSTOMER:</b> <StatusBadge status="OFF"/>　<b>PAYSTACK LIVE:</b> <StatusBadge status="OFF"/>　<b>Migration 002: BLOCKED</b></Panel><QueueHealthPanel/><ConnectorSessionTable canReveal={authorized}/><AccountableOfficersPanel authorized={authorized} canManageOfficers={founder}/><ApprovalQueue authorized={authorized} actorId={actorId}/><AuditTimeline/>{!session&&<Muted>Session identity unavailable; controls remain hidden until the authenticated session is verified.</Muted>}</main>}
