import React from 'react';
import QueueHealthPanel from './QueueHealthPanel.jsx';
import AccountableOfficersPanel from './AccountableOfficersPanel.jsx';
import ApprovalQueue from './ApprovalQueue.jsx';
import AuditTimeline from './AuditTimeline.jsx';
import { Panel } from './DashboardPrimitives.jsx';
import { StatusBadge } from './StatusBadge.jsx';
export default function FounderMissionControl(){return <main style={{display:'grid',gap:12,color:'#eef5ff'}}><Panel title="ADE guardrails"><b>CUSTOMER:</b> <StatusBadge status="OFF"/>　<b>PAYSTACK LIVE:</b> <StatusBadge status="OFF"/>　<b>Migration 002: BLOCKED</b></Panel><QueueHealthPanel/><AccountableOfficersPanel/><ApprovalQueue/><AuditTimeline/></main>}
