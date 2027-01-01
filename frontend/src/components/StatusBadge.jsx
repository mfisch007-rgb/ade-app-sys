const allowed = new Set(['LIVE', 'CONFIGURED', 'SIMULATED/PAPER', 'UNVERIFIED', 'OFF']);
const palette = { LIVE: ['#123b2b','#86efac'], CONFIGURED: ['#18334b','#93c5fd'], 'SIMULATED/PAPER': ['#332b16','#facc15'], UNVERIFIED: ['#263244','#cbd5e1'], OFF: ['#3b1c22','#fca5a5'] };
export function StatusBadge({ status = 'UNVERIFIED' }) {
  const value = allowed.has(status) ? status : 'UNVERIFIED';
  const [background, color] = palette[value];
  return <span role="status" aria-label={value} style={{ display: 'inline-block', padding: '3px 8px', borderRadius: 999, background, color, fontSize: 11, fontWeight: 700 }}>{value}</span>;
}
