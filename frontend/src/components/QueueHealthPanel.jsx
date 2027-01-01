import React from 'react';
import { fetchQueueStatus } from '../services/api.js';
import { Panel, Muted, useResource } from './DashboardPrimitives.jsx';
export default function QueueHealthPanel(){const {value,error}=useResource(fetchQueueStatus,[]);const q=value?.queue;return <Panel title="Queue / DLQ health">{error?<Muted>Queue status unavailable ({error.status||'request failed'}). No counts inferred.</Muted>:q?<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:12}}>{JSON.stringify(q,null,2)}</pre>:<Muted>Loading authenticated tenant queue status…</Muted>}</Panel>}
