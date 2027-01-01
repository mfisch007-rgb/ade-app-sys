import React from 'react';
import { Panel,Muted,StatusBadge,useResource } from './DashboardPrimitives.jsx';
import { fetchLiveFeeds } from '../services/api.js';
import QueueHealthPanel from './QueueHealthPanel.jsx';
import ConnectorSessionTable from './ConnectorSessionTable.jsx';
import SignalConfidencePanel from './SignalConfidencePanel.jsx';
export default function OperationsDashboard({canReveal=false,scopes=[]}){const {value,error}=useResource(fetchLiveFeeds,[]);const feeds=value?.feeds||{};const has=s=>scopes.includes('trading_and_gaming.all')||scopes.includes(s);return <div style={{display:'grid',gap:12}}><Panel title="Operations overview">{error?<Muted>Provider feed status unavailable.</Muted>:<div style={{display:'flex',gap:10,flexWrap:'wrap'}}>{['forex','binary','aviator'].map(k=><div key={k}><b>{k.toUpperCase()}</b> <StatusBadge status={feeds[k]?.state==='LIVE_DATA_FLOWING'?'LIVE':feeds[k]?.state==='CONFIGURATION_REQUIRED'?'OFF':'UNVERIFIED'}/></div>)}</div>}</Panel><QueueHealthPanel/><ConnectorSessionTable canReveal={canReveal}/>{(has('trading.forex')||has('trading.binary')||has('gaming.capabilities'))&&<SignalConfidencePanel scopes={scopes}/>}</div>}
