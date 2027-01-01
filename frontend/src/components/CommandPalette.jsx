const REQUIRED_SCOPE = Object.freeze({ forex:'trading.forex', binary:'trading.binary', aviator:'gaming.capabilities', gaming:'gaming.capabilities', bookie:'gaming.capabilities' });
export function CommandPalette({ isOpen, onClose, searchQuery, setSearchQuery, filteredCapabilities = [], onExecute, scopes = [], isFounder = false }) {
  if (!isOpen) return null;
  const visible = filteredCapabilities.filter(item => {
    const intent = String(item.intent || item.id || '').toLowerCase();
    const entry = Object.entries(REQUIRED_SCOPE).find(([key]) => intent.includes(key));
    return !entry || isFounder || scopes.includes('trading_and_gaming.all') || scopes.includes(entry[1]);
  });
  return <div className="modal-overlay" onClick={onClose}>
    <div className="modal-box glass-panel" onClick={e => e.stopPropagation()}>
      <input type="text" className="search-input" placeholder="Search server-owned capabilities..." value={searchQuery} onChange={e => setSearchQuery(e.target.value)} autoFocus />
      {visible.map(item => <button key={item.intent || item.id} className="search-result-item" type="button" onClick={() => { onExecute?.(item); onClose(); }}>
        <strong>{item.name || item.intent}</strong> <span>[{item.intent}]</span>
        <small>RBAC {item.rbacLevel} • {item.runtimeBound === false ? 'UNBOUND' : 'READY'}</small>
      </button>)}
      {visible.length === 0 && <div style={{ color:'#8892B0', textAlign:'center', padding:15 }}>No entitled server-owned capabilities found.</div>}
    </div>
  </div>;
}
