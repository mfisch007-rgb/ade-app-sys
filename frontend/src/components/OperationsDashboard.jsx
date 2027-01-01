import React from 'react';
import { Panel,Muted,StatusBadge,useResource } from './DashboardPrimitives.jsx';
import { fetchLiveFeeds } from '../services/api.js';
import QueueHealthPanel from './QueueHealthPanel.jsx';
import ConnectorSessionTable from './ConnectorSessionTable.jsx';
export default function OperationsDashboard({canReveal=false}){const {value,error}=useResource(fetchLiveFeeds,[]);const feeds=value?.feeds||{};return <div style={{display:'grid',gap:12}}><Panel title="Operations overview">{error?<Muted>Provider feed status unavailable.</Muted>:<div style={{display:'flex',gap:10,flexWrap:'wrap'}}>{['forex','binary','aviator','soccer'].map(k=><div key={k}><b>{k.toUpperCase()}</b> <StatusBadge status={feeds[k]?.state==='LIVE_DATA_FLOWING'?'LIVE':feeds[k]?.state==='CONFIGURATION_REQUIRED'?'OFF':'UNVERIFIED'}/></div>)}</div>}</Panel><QueueHealthPanel/><ConnectorSessionTable canReveal={canReveal}/></div>}
