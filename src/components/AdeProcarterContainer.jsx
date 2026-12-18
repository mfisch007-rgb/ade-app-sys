'use client';

import { useState, useEffect, useRef, useCallback, useReducer, memo, useMemo } from "react";

/* ─── BRAND & DESIGN SYSTEM ──────────────────────────────────── */
const BRAND = {
  bg: "#010C1C", surface: "#051422", elev: "#0A1E35", border: "#1A3558",
  gold: "#FFD700", goldD: "#9A7300", goldL: "#FFE87C",
  coral: "#E53935", coralD: "#880E0E", coralL: "#FF6B6B",
  blue: "#1565C0", blueD: "#0D3880", blueL: "#42A5F5",
  sub: "#6899C4", text: "#E0F0FF",
  success: "#00C853", warn: "#FF9800", err: "#F44336",
  green: "#00BFA5", purple: "#9C27B0", teal: "#00ACC1"
};

const hexToRgba = (hex, alpha) => {
  const [x, y, z] = [0, 2, 4].map(i => parseInt((hex || "#888888").slice(i + 1, i + 3), 16));
  return `rgba(${x}, ${y}, ${z}, ${alpha})`;
};

/* ─── CURRENCY ENGINE ────────────────────────────────────────── */
// Foreign-currency conversion is intentionally disabled until ADE has a
// live, timestamped, auditable FX source. All binding quotes remain NGN.
const CURRENCIES = {
  NGN: { code: "NGN", symbol: "₦", name: "Nigerian Naira", rate: 1 },
};

let activeCurrency = CURRENCIES.NGN;
const setGlobalCurrency = (code) => { activeCurrency = CURRENCIES[code] || CURRENCIES.NGN; };
const fmt = (n, forceCode) => {
  const c = CURRENCIES[forceCode] || activeCurrency;
  const v = n * c.rate;
  return v >= 1000 ? `${c.symbol}${Number(v.toFixed(v > 999 ? 0 : 2)).toLocaleString("en")}` : `${c.symbol}${Number(v.toFixed(2))}`;
};

/* ─── BPMN NODE SCHEMATICS ───────────────────────────────────── */
const NODE_COLORS = {
  start: { bg: "#1B5E20", bd: "#4CAF50" },
  end: { bg: "#880E4F", bd: "#E91E63" },
  process: { bg: "#0D3A80", bd: "#1E88E5" },
  decision: { bg: "#BF360C", bd: "#FF7043" },
  document: { bg: "#004D40", bd: "#00ACC1" },
  subprocess: { bg: "#311B92", bd: "#9575CD" },
  data: { bg: "#1A237E", bd: "#5C6BC0" },
  event: { bg: "#1B5E20", bd: "#66BB6A" }
};

/* ─── SYSTEM NOTIFICATIONS ───────────────────────────────────── */
const NOTIFY_CONFIG = { webhookUrl: "", telegramBot: "", telegramChatId: "", whatsappApiUrl: "" };
async function fireNotification(event, payload) {
  if (!NOTIFY_CONFIG.webhookUrl || typeof window === "undefined") return;
  try {
    await fetch(NOTIFY_CONFIG.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, timestamp: new Date().toISOString(), source: "ADE-PROCARTA-v4", ref: getPartnerRef(), ...payload }),
      keepalive: true,
    });
  } catch {}
}

const getPartnerRef = () => typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("ref") || null : null;

/* ─── STATE MANAGEMENT ──────────────────────────────────────── */
const EMPTY_FORM = {
  companyName: "", regNo: "", industry: "", country: "", address: "", website: "", companyEmail: "", phone: "",
  founded: "", companyType: "", description: "", services: "", clientBase: "", geography: "", revenueStage: "",
  uvp: "", departments: "", hierarchy: "", staffCount: "", reporting: "", commTools: "", software: "",
  processes: "", processRegister: "", processMetrics: "", painPoints: "", automationGoals: "", techGaps: "", timeline: "", package: "professional",
  manualWork: "", processDelays: "", operationalRisks: "",
  operatingUnits: "", sitesLocations: "", shiftsHours: "", operatingCalendar: "", dailyVolume: "", peakVolume: "",
  serviceTargets: "", exceptionHandling: "", controlPoints: "", systemOwners: "", customerChannels: "",
  publicAnalysisConsent: false, recordRetentionConsent: false, serviceContactConsent: false, connectedSystemsConsent: false,
  officers: [{ name: "", role: "", email: "", phone: "", department: "", office: "", authorityBasis: "" }]
};

function formReducer(state, action) {
  switch (action.type) {
    case "SET": return { ...state, [action.key]: action.value };
    case "SET_O": {
      const o = [...state.officers];
      o[action.idx] = { ...o[action.idx], [action.field]: action.value };
      return { ...state, officers: o };
    }
    case "ADD_O": return { ...state, officers: [...state.officers, { name: "", role: "", email: "", phone: "", department: "", office: "", authorityBasis: "" }] };
    case "REM_O": return { ...state, officers: state.officers.filter((_, i) => i !== action.idx) };
    case "RESET": return EMPTY_FORM;
    default: return state;
  }
}

/* ─── GLOBAL STYLES ─────────────────────────────────────────── */
const GLOBAL_STYLES = `
@keyframes fadeUp{from{opacity:0;transform:translateY(22px)}to{opacity:1;transform:translateY(0)}}
@keyframes rot{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
@keyframes rotr{from{transform:rotate(360deg)}to{transform:rotate(0deg)}}
@keyframes pulse{0%,100%{opacity:0.55;transform:scale(1)}50%{opacity:1;transform:scale(1.03)}}
@keyframes shimmer{0%,100%{opacity:0.4}50%{opacity:1}}
@keyframes blink{0%,100%{opacity:1}50%{opacity:0.1}}
@keyframes flowLine{0%{stroke-dashoffset:0}100%{stroke-dashoffset:-48}}
@keyframes nodePulse{0%,100%{r:4;opacity:0.6}50%{r:6.5;opacity:1}}
@keyframes slideIn{from{opacity:0;transform:translateX(18px)}to{opacity:1;transform:translateX(0)}}
@keyframes scanH{0%{transform:translateX(-100%)}100%{transform:translateX(100vw)}}
*{box-sizing:border-box;margin:0;padding:0}
::-webkit-scrollbar{width:5px;height:5px}
::-webkit-scrollbar-track{background:#051422}
::-webkit-scrollbar-thumb{background:rgba(255,215,0,0.3);border-radius:3px}
.inp{width:100%;padding:10px 13px;background:rgba(21,101,192,0.05);border:1px solid rgba(21,101,192,0.3);border-radius:6px;color:#E0F0FF;font-size:13px;font-family:Rajdhani,sans-serif;font-weight:500;outline:none;transition:border-color 0.2s,box-shadow 0.2s}
.inp:focus{border-color:#FFD700!important;box-shadow:0 0 0 2px rgba(255,215,0,0.12)!important}
.inp::placeholder{color:rgba(104,153,196,0.4)}
select.inp option{background:#0A1E35;color:#E0F0FF}
.btn-g{padding:13px 32px;background:linear-gradient(135deg,rgba(255,215,0,0.16),rgba(229,57,53,0.07));border:2px solid #FFD700;border-radius:7px;color:#FFD700;font-family:Cinzel,serif;font-weight:700;letter-spacing:0.18em;cursor:pointer;transition:all 0.25s;box-shadow:0 0 24px rgba(255,215,0,0.18)}
.btn-g:hover{box-shadow:0 0 45px rgba(255,215,0,0.4);transform:translateY(-1px)}
.btn-g:disabled{opacity:0.3;cursor:not-allowed;transform:none}
.btn-o{background:transparent;border:1px solid rgba(104,153,196,0.32);border-radius:5px;color:#6899C4;font-family:Cinzel,serif;letter-spacing:0.1em;cursor:pointer;transition:all 0.2s}
.btn-o:hover{border-color:#FFD700;color:#FFD700}
.mcard{transition:transform 0.22s ease,box-shadow 0.22s ease}
.mcard:hover{transform:translateY(-3px)}
`;

/* ─── BRAND LOGO ────────────────────────────────────────────── */
function CrownLogo({ size = 64, onClick, tapCount = 0 }) {
  const g = `cg${size}`;
  return (
    <svg width={size} height={size * 0.88} viewBox="0 0 100 88" onClick={onClick} style={{ cursor: onClick ? "pointer" : "default", flexShrink: 0 }}>
      <defs>
        <linearGradient id={g} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={BRAND.goldL} /><stop offset="55%" stopColor={BRAND.gold} /><stop offset="100%" stopColor={BRAND.goldD} />
        </linearGradient>
        <filter id={`gf${size}`}><feGaussianBlur stdDeviation="1.5" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
      </defs>
      <polygon points="10,60 10,20 28,38 50,4 72,38 90,20 90,60" fill={`url(#${g})`} stroke={BRAND.goldD} strokeWidth="1.5" />
      <rect x="8" y="60" width="84" height="20" rx="5" fill={`url(#${g})`} stroke={BRAND.goldD} strokeWidth="1.5" />
      <polygon points="13,58 13,24 29,40 50,8 71,40 87,24 87,58" fill="none" stroke={hexToRgba("#ffffff", 0.18)} strokeWidth="1" />
      <circle cx="50" cy="5" r="7" fill={BRAND.coral} stroke={BRAND.coralD} strokeWidth="1.5" filter={`url(#gf${size})`} />
      <circle cx="50" cy="5" r="3.8" fill={BRAND.coralL} opacity="0.7" />
      <ellipse cx="47.5" cy="2.5" rx="2" ry="1.3" fill="white" opacity="0.55" />
      {[[28, 38], [72, 38]].map(([cx, cy], i) => (
        <g key={i}><circle cx={cx} cy={cy} r="5" fill={BRAND.coral} stroke={BRAND.coralD} strokeWidth="1" filter={`url(#gf${size})`} /><circle cx={cx} cy={cy} r="2.5" fill={BRAND.coralL} opacity="0.6" /></g>
      ))}
      {[17, 27, 37, 50, 63, 73, 83].map((x, i) => (
        <g key={i}><circle cx={x} cy="70" r="5.5" fill={BRAND.coral} stroke={BRAND.coralD} strokeWidth="0.8" /><circle cx={x - 1.3} cy="68.2" r="1.9" fill="white" opacity="0.3" /></g>
      ))}
      <polygon points="50,46 57,57 50,67 43,57" fill={BRAND.goldL} stroke={BRAND.goldD} strokeWidth="1" />
      {tapCount > 0 && tapCount < 5 && <text x="50" y="86" textAnchor="middle" fontSize="6" fill={hexToRgba(BRAND.gold, 0.5)} fontFamily="Share Tech Mono">{tapCount}/5</text>}
    </svg>
  );
}

/* ─── ANIMATED BPMN ENGINE ("Living System") ────────────────── */
const AnimatedSwimLaneMap = memo(function AnimatedSwimLaneMap({ mapData, width, isPreview = false, onHover, hoveredId, animate = true }) {
  if (!mapData) return null;
  const { lanes = [], nodes = [], connections = [], id: mid = "m" } = mapData;
  const HW = isPreview ? 55 : 80, LH = isPreview ? 70 : 126, TP = isPreview ? 8 : 26, BP = isPreview ? 8 : 16;
  const H = TP + lanes.length * LH + BP, W = width, UW = W - HW - (isPreview ? 8 : 16);
  const laneIdx = {}; lanes.forEach((l, i) => { laneIdx[l.id] = i; });
  const nPos = {};
  nodes.forEach(n => {
    const li = laneIdx[n.lane_id];
    if (li === undefined) return;
    nPos[n.id] = { x: HW + (n.x ?? 0.1) * UW, y: TP + li * LH + LH / 2 };
  });

  const nSz = (type, sz) => {
    const bw = isPreview ? 48 : 102, bh = isPreview ? 23 : 42;
    const m = sz === "large" ? 1.3 : sz === "small" ? 0.78 : 1;
    if (type === "start" || type === "end") return { w: (isPreview ? 19 : 34) * m, h: (isPreview ? 19 : 34) * m };
    if (type === "decision") return { w: bw * 1.12 * m, h: bh * 1.32 * m };
    return { w: bw * m, h: bh * m };
  };

  const paths = useMemo(() => connections.map((conn, ci) => {
    const sp = nPos[conn.from], tp = nPos[conn.to];
    if (!sp || !tp) return null;
    const srcN = nodes.find(n => n.id === conn.from);
    const lc = lanes.find(l => l.id === srcN?.lane_id)?.color || "#5599AA";
    const isNo = conn.type === "reject" || ["no", "failed", "rejected"].includes((conn.label || "").toLowerCase());
    const dx = tp.x - sp.x, dy = tp.y - sp.y;
    const d = Math.abs(dy) < 8
      ? `M${sp.x} ${sp.y} C${(sp.x + tp.x) / 2} ${sp.y},${(sp.x + tp.x) / 2} ${tp.y},${tp.x} ${tp.y}`
      : `M${sp.x} ${sp.y} C${sp.x + dx * 0.45} ${sp.y},${tp.x - dx * 0.35} ${tp.y},${tp.x} ${tp.y}`;
    return { id: conn.id || ci, d, cc: isNo ? BRAND.coral : lc, sw: isPreview ? 1.2 : (conn.weight === "thick" ? 2.8 : conn.weight === "thin" ? 1 : 1.8), isNo, sl: srcN?.lane_id, label: conn.label, sp, tp, dx };
  }).filter(Boolean), [connections, nPos, nodes, lanes, isPreview]);

  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: "block" }}>
      <defs>
        {lanes.map(l => (
          <marker key={l.id} id={`a${mid}${l.id}`} markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
            <polygon points="0 0,8 3,0 6" fill={l.color} fillOpacity="0.9" />
          </marker>
        ))}
        <marker id={`rej${mid}`} markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto">
          <polygon points="0 0,8 3,0 6" fill={BRAND.coral} fillOpacity="0.9" />
        </marker>
        <filter id={`gl${mid}`}><feGaussianBlur stdDeviation="3" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
        {nodes.map(n => {
          const nc = NODE_COLORS[n.type] || NODE_COLORS.process;
          return (
            <linearGradient key={n.id} id={`ng${mid}${n.id}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={nc.bg} stopOpacity="0.99" />
              <stop offset="100%" stopColor={nc.bg} stopOpacity="0.65" />
            </linearGradient>
          );
        })}
      </defs>

      <rect width={W} height={H} fill={isPreview ? "#031020" : "#010C1C"} />

      {lanes.map((lane, i) => {
        const y = TP + i * LH;
        return (
          <g key={lane.id}>
            <rect x={0} y={y} width={W} height={LH} fill={hexToRgba(lane.color, i % 2 === 0 ? 0.055 : 0.022)} />
            <rect x={0} y={y} width={HW} height={LH} fill={hexToRgba(lane.color, 0.19)} />
            <line x1={HW} y1={y} x2={HW} y2={y + LH} stroke={hexToRgba(lane.color, 0.38)} strokeWidth={1} />
            <text x={HW / 2} y={y + LH / 2} textAnchor="middle" fill={lane.color}
              fontSize={isPreview ? 7 : 10.5} fontFamily="Rajdhani" fontWeight="700"
              transform={`rotate(-90,${HW / 2},${y + LH / 2})`}>
              {(lane.icon || "") + " " + (lane.name || "").toUpperCase().slice(0, isPreview ? 9 : 22)}
            </text>
            {i < lanes.length - 1 && <line x1={HW} y1={y + LH} x2={W} y2={y + LH} stroke={hexToRgba(lane.color, 0.16)} strokeWidth={1} strokeDasharray="7 4" />}
          </g>
        );
      })}

      {paths.map(p => (
        <g key={p.id}>
          <path d={p.d} fill="none" stroke={hexToRgba(p.cc, p.isNo ? 0.65 : 0.45)} strokeWidth={p.sw}
            strokeDasharray={p.isNo ? "7,4" : "none"} markerEnd={`url(#${p.isNo ? `rej${mid}` : `a${mid}${p.sl || ""}`})`} />
          {animate && !isPreview && <path d={p.d} fill="none" stroke={hexToRgba(p.cc, 0.7)} strokeWidth={p.sw * 0.7}
            strokeDasharray="12 36" strokeDashoffset="0" style={{ animation: `flowLine ${1.8 + (p.id % 3) * 0.4}s linear infinite` }} />}
          {!isPreview && p.label && Math.abs(p.dx) > 55 && (
            <text x={(p.sp.x + p.tp.x) / 2} y={(p.sp.y + p.tp.y) / 2 - 7} textAnchor="middle"
              fill={p.isNo ? BRAND.coralL : hexToRgba(BRAND.sub, 0.9)} fontSize={8.5} fontFamily="Share Tech Mono"
              paintOrder="stroke" stroke={hexToRgba(BRAND.bg, 0.85)} strokeWidth="3">{p.label}</text>
          )}
        </g>
      ))}

      {nodes.map(node => {
        const pos = nPos[node.id];
        if (!pos) return null;
        const nc = NODE_COLORS[node.type] || NODE_COLORS.process;
        const sz = nSz(node.type, node.size);
        const hw = sz.w / 2, hh = sz.h / 2;
        const isH = hoveredId === node.id, isCrit = node.is_critical;
        const { x, y } = pos;
        const fill = `url(#ng${mid}${node.id})`;
        const stroke = isH ? nc.bd : isCrit ? nc.bd : hexToRgba(nc.bd, 0.72);
        const sw = isCrit ? 2.5 : isH ? 2 : 1.5;

        const Shape = () => {
          switch (node.type) {
            case "start": return <circle cx={x} cy={y} r={hw} fill={fill} stroke={stroke} strokeWidth={sw} />;
            case "end": return <g><circle cx={x} cy={y} r={hw} fill={fill} stroke={stroke} strokeWidth={sw} /><circle cx={x} cy={y} r={hw * 0.55} fill={nc.bd} opacity="0.6" /></g>;
            case "decision": return <polygon points={`${x},${y - hh} ${x + hw},${y} ${x},${y + hh} ${x - hw},${y}`} fill={fill} stroke={stroke} strokeWidth={sw} />;
            default: return <rect x={x - hw} y={y - hh} width={sz.w} height={sz.h} rx={3.5} fill={fill} stroke={stroke} strokeWidth={sw} />;
          }
        };

        return (
          <g key={node.id} onMouseEnter={() => onHover && onHover(node)} onMouseLeave={() => onHover && onHover(null)}
            style={{ cursor: "pointer" }} filter={(isCrit || isH) && !isPreview ? `url(#gl${mid})` : undefined}>
            <Shape />
            {isCrit && animate && !isPreview && <circle cx={x} cy={y} r={Math.max(hw, hh) * 0.8} fill="none"
              stroke={hexToRgba(nc.bd, 0.4)} strokeWidth="1.5" style={{ animation: `nodePulse 2s ease-in-out infinite` }} />}
            <text x={x} y={y + (node.sublabel && !isPreview ? -3 : 4)} textAnchor="middle" fill="white"
              fontSize={isPreview ? 7 : node.size === "large" ? 12 : 10} fontFamily="Rajdhani" fontWeight="600" style={{ pointerEvents: "none" }}>
              {isPreview ? node.label?.slice(0, 11) : node.label}
            </text>
            {!isPreview && node.sublabel && (
              <text x={x} y={y + 13} textAnchor="middle" fill={hexToRgba(nc.bd, 0.85)} fontSize={7.5}
                fontFamily="Share Tech Mono" style={{ pointerEvents: "none" }}>{node.sublabel?.slice(0, 22)}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
});

/* ─── RETINA SIGNATURE PAD ────────────────────────────────────── */
function SignaturePad({ label, role, department, office, onSave, saved }) {
  const canRef = useRef(null);
  const drawing = useRef(false);
  const last = useRef(null);
  const [typedName, setTypedName] = useState("");
  const [declared, setDeclared] = useState(false);
  const [padError, setPadError] = useState("");

  const getXY = (e) => {
    const c = canRef.current;
    if (!c) return { x: 0, y: 0 };
    const rect = c.getBoundingClientRect();
    const src = e.touches ? e.touches[0] : e;
    return { x: (src.clientX - rect.left) * (c.width / rect.width), y: (src.clientY - rect.top) * (c.height / rect.height) };
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const c = canRef.current; if (!c || saved) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const dw = c.offsetWidth || 300, dh = 100;
    c.width = dw * dpr; c.height = dh * dpr;
    const ctx = c.getContext("2d"); ctx.scale(dpr, dpr);
    c.style.width = dw + "px"; c.style.height = dh + "px";
  }, [saved]);

  const down = (e) => { e.preventDefault(); last.current = getXY(e); drawing.current = true; };
  const move = (e) => {
    e.preventDefault(); if (!drawing.current) return;
    const pos = getXY(e); const ctx = canRef.current.getContext("2d");
    const dpr = typeof window !== "undefined" ? (window.devicePixelRatio || 1) : 1;
    ctx.beginPath(); ctx.moveTo(last.current.x / dpr, last.current.y / dpr); ctx.lineTo(pos.x / dpr, pos.y / dpr);
    ctx.strokeStyle = "#0A1E3A"; ctx.lineWidth = 2; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke();
    last.current = pos;
  };
  const up = () => { drawing.current = false; };
  const clear = () => { const c = canRef.current; if (c) { const ctx = c.getContext("2d"); ctx.clearRect(0, 0, c.width, c.height); } };
  const confirm = () => {
    const c = canRef.current; if (!c) return;
    const norm = value => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
    if (norm(typedName) !== norm(label)) { setPadError("Type the signatory's full name exactly as shown above."); return; }
    if (!declared) { setPadError("Confirm the signing declaration before recording this signature."); return; }
    const ctx = c.getContext("2d");
    const imgData = ctx.getImageData(0, 0, c.width, c.height);
    const hasData = imgData.data.some((v, i) => i % 4 === 3 && v > 0);
    if (!hasData) return;
    onSave(c.toDataURL("image/png"), { typedName: typedName.trim(), declaration: true, clientSignedAt: new Date().toISOString() });
    setPadError("");
  };

  if (saved) return (
    <div style={{ border: `1.5px solid ${BRAND.success}`, borderRadius: 8, overflow: "hidden", background: hexToRgba(BRAND.success, 0.05) }}>
      <div style={{ padding: "6px 12px", display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ color: BRAND.success, fontSize: 16 }}>✓</span>
        <div><div style={{ fontSize: 10, color: BRAND.success, fontFamily: "Cinzel", letterSpacing: "0.1em" }}>{label?.toUpperCase()}</div><div style={{ fontSize: 11, color: hexToRgba(BRAND.sub, 0.7), fontFamily: "Rajdhani" }}>{role} · {department || "Department not stated"} · {office || "Office not stated"}</div></div>
        <button onClick={() => onSave(null)} style={{ marginLeft: "auto", background: "transparent", border: `1px solid ${hexToRgba(BRAND.sub, 0.25)}`, borderRadius: 4, color: BRAND.sub, fontSize: 9, cursor: "pointer", padding: "3px 8px", fontFamily: "Cinzel" }}>RE-SIGN</button>
      </div>
      <img src={saved} alt="sig" style={{ display: "block", width: "100%", height: 55, objectFit: "contain", background: "#f5f0e8", padding: "0 10px" }} />
    </div>
  );

  return (
    <div style={{ border: `1px solid ${hexToRgba(BRAND.gold, 0.3)}`, borderRadius: 8, overflow: "hidden" }}>
      <div style={{ padding: "6px 12px", background: hexToRgba(BRAND.blue, 0.12), display: "flex", justifyContent: "space-between" }}>
        <span style={{ fontSize: 9.5, color: BRAND.blueL, fontFamily: "Cinzel", fontWeight: 700, letterSpacing: "0.1em" }}>{label?.toUpperCase()}</span>
        <span style={{ fontSize: 11, color: hexToRgba(BRAND.sub, 0.7), fontFamily: "Rajdhani" }}>{role} · {department || "Department not stated"} · {office || "Office not stated"}</span>
      </div>
      <div style={{ position: "relative", background: "#f7f4ec" }}>
        <canvas ref={canRef} style={{ display: "block", width: "100%", touchAction: "none", cursor: "crosshair" }}
          onMouseDown={down} onMouseMove={move} onMouseUp={up} onMouseLeave={up}
          onTouchStart={down} onTouchMove={move} onTouchEnd={up} />
      </div>
      <div style={{ display: "grid", gap: 6, padding: "8px 10px", background: hexToRgba(BRAND.blue, 0.06) }}>
        <label style={{display:"block",padding:"9px 12px",background:hexToRgba(BRAND.blue,.06),color:BRAND.sub,fontSize:10}}>TYPE FULL NAME TO CONFIRM
          <input className="inp" value={typedName} onChange={e=>setTypedName(e.target.value)} placeholder={label} style={{marginTop:5}} />
        </label>
        <label style={{display:"flex",gap:8,alignItems:"flex-start",padding:"8px 12px",color:BRAND.text,fontSize:10,lineHeight:1.5}}>
          <input type="checkbox" checked={declared} onChange={e=>setDeclared(e.target.checked)} style={{accentColor:BRAND.gold}} />
          I confirm this is my signature and intend to sign in the stated organisational capacity.
        </label>
        {padError && <div role="alert" style={{color:BRAND.coralL,fontSize:10,padding:"0 12px"}}>{padError}</div>}
      </div>
      <div style={{ display: "flex", gap: 8, padding: "6px 10px", background: hexToRgba(BRAND.blue, 0.06) }}>
        <button onClick={clear} style={{ flex: 1, padding: "6px", background: "transparent", border: `1px solid ${hexToRgba(BRAND.sub, 0.25)}`, borderRadius: 4, color: BRAND.sub, fontSize: 9.5, cursor: "pointer", fontFamily: "Cinzel" }}>↺ CLEAR</button>
        <button onClick={confirm} style={{ flex: 2, padding: "6px", background: hexToRgba(BRAND.success, 0.1), border: `1px solid ${hexToRgba(BRAND.success, 0.35)}`, borderRadius: 4, color: BRAND.success, fontSize: 9.5, fontWeight: 700, cursor: "pointer", fontFamily: "Cinzel" }}>✓ CONFIRM SIGNATURE</button>
      </div>
    </div>
  );
}

/* ─── PAYMENT MODAL SYSTEM ──────────────────────────────────── */
// Canonical billing surface: delegates to ADE's single PaymentService via
// POST /api/v1/payments/start. Never fabricates confirmation — the modal only
// reports what the server (PaymentService.availability/startPayment) returns.
// CLAIMED_UNVERIFIED until a configured provider verifies.
function PaymentModal({ amount, companyName, email, quoteReference, onClose }) {
  const [tab] = useState("card");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [notice, setNotice] = useState("");

  const simulate = async () => {
    setLoading(true);
    setNotice("");
    const cleanEmail = String(email || "").trim();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      setLoading(false);
      setNotice("A valid company email is required by the payment provider. No charge was attempted.");
      return;
    }
    if (!quoteReference) {
      setLoading(false);
      setNotice("No server-issued checkout quote is bound to this case. Amount cannot be set by the client.");
      return;
    }
    // amountKobo is retained for display only; the authoritative amount is
    // bound to the server-issued quote and never accepted from the client.
    const amountKobo = Math.round(Number(amount || 0) * 100);
    try {
      const r = await fetch("/api/v1/payments/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          quoteReference,
          email: cleanEmail,
          callbackUrl: typeof window !== "undefined" ? window.location.href : null,
          metadata: {
            company: companyName,
            quoteTotalNgn: Number(amount || 0),
            currency: "NGN",
            amountKobo: amountKobo, // display hint only; server rejects client amount overrides
            source: "PROCARTA_V4_ONBOARDING",
            product: "PROCARTA_MAPS",
            partnerRef: getPartnerRef()
          }
        }),
      });
      const j = await r.json().catch(() => null);
      const payment = j?.payment || null;
      if (r.ok && payment?.reference) {
        setLoading(false); setDone(true);
        setNotice(`${payment.note || "Payment request prepared; provider was not contacted."} Reference ${payment.reference}; entitlement grants only after a verified provider webhook.`);
        await fireNotification("PAYMENT_REQUEST_PREPARED", { company: companyName, amountKobo, reference: payment.reference, state: "CLAIMED_UNVERIFIED" });
        return;
      }
      setLoading(false);
      setNotice(`Billing: ${(j?.error || j?.message || `HTTP ${r.status}`)} — no charge made. Claim remains CLAIMED_UNVERIFIED until a configured provider verifies.`);
    } catch {
      setLoading(false);
      setNotice("Billing service unreachable — no charge made. Claim remains CLAIMED_UNVERIFIED.");
    }
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: hexToRgba("#000", 0.75), display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, fontFamily: "Rajdhani,sans-serif", padding: 16 }}>
      <div style={{ width: "100%", maxWidth: 540, background: BRAND.surface, border: `2px solid ${hexToRgba(BRAND.gold, 0.35)}`, borderRadius: 14, overflow: "hidden" }}>
        <div style={{ padding: "16px 20px", background: hexToRgba(BRAND.gold, 0.07), borderBottom: `1px solid ${hexToRgba(BRAND.gold, 0.2)}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div><div style={{ fontFamily: "Cinzel", fontSize: 13, color: BRAND.gold, fontWeight: 700 }}>PAYMENT REQUEST (NOT CONTACTED)</div>
          <div style={{ fontSize: 11, color: hexToRgba(BRAND.sub, 0.7) }}>{companyName} · <strong style={{ color: BRAND.gold }}>{fmt(amount)}</strong></div></div>
          <button onClick={onClose} style={{ background: "transparent", border: `1px solid ${hexToRgba(BRAND.sub, 0.3)}`, borderRadius: 4, color: BRAND.sub, padding: "5px 11px", cursor: "pointer", fontFamily: "Cinzel", fontSize: 10 }}>✕ CLOSE</button>
        </div>
        {done ? (
          <div style={{ padding: "40px 20px", textAlign: "center" }}>
            <div style={{ fontSize: 48, marginBottom: 14 }}>✅</div>
            <div style={{ fontFamily: "Cinzel", fontSize: 16, color: BRAND.success }}>PAYMENT REQUEST PREPARED (NOT CONTACTED)</div>
            <div style={{ fontSize: 12, color: BRAND.sub, fontFamily: "Rajdhani" }}>{notice || "Provider checkout was not opened. Entitlement grants only after a signed, amount-matched webhook."}</div>
          </div>
        ) : (
          <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ fontSize: 12, color: BRAND.sub }}>Selected Payment Provider: <strong style={{ color: BRAND.gold }}>{tab.toUpperCase()}</strong></div>
            {notice && <div style={{ fontSize: 11, color: BRAND.warn, fontFamily: "Rajdhani" }}>{notice}</div>}
            <button className="btn-g" onClick={simulate} disabled={loading}>{loading ? "PREPARING CANONICAL PAYMENT REQUEST..." : `PREPARE PAYMENT REQUEST FOR ${fmt(amount)} →`}</button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ─── AI SIMULATION ENGINE (GENERATES FULL ADE MAPS) ─────────── */
// EVIDENCE-INFORMED WORKFLOW MAPS — nodes are derived from the client's
// submitted process, pain points, systems and goals. They are not measured
// BPMN or verified root-cause findings. The separate case-journey map is
// loaded from the canonical server topology endpoint when a case is created.
function splitFormItems(value, limit = 6) {
  return String(value || "").split(/\r?\n|;|→|->|,|\bthen\b/i).map(s => s.trim()).filter(Boolean).filter((s, i, a) => a.findIndex(x => x.toLowerCase() === s.toLowerCase()) === i).slice(0, limit);
}
function mapLabel(value, limit = 22) {
  const s = String(value || "").replace(/\s+/g, " ").trim();
  return s.length > limit ? s.slice(0, limit - 1) + "…" : (s || "NOT SUPPLIED");
}
function parseProcartaProcessRegister(raw, includeBlank = false) {
  const keys=["step","department","owner","trigger","input","output","system","sla","cycleTime","waitTime","status","exception","control","kpi"];
  return String(raw||"").split(/\r?\n/).map(line=>line.trim()).filter(line=>line&&!/^step\s*\|/i.test(line)).slice(0,18).map((line,index)=>{
    const cells=line.split("|").map(v=>v.trim()),row=Object.fromEntries(keys.map((key,i)=>[key,cells[i]||""]));
    row.index=index+1;row.department=row.department||"Department not assigned";row.owner=row.owner||"Owner not assigned";row.status=row.status||"Not measured";return row;
  }).filter(row=>includeBlank||row.step);
}
function serializeProcartaProcessRegister(rows) {
  const keys=["step","department","owner","trigger","input","output","system","sla","cycleTime","waitTime","status","exception","control","kpi"];
  const header=["Step","Department","Accountable role","Trigger","Input","Output","System","SLA","Cycle time","Wait time","Status","Exception","Control / approval","KPI"];
  const lines=(Array.isArray(rows)?rows:[]).slice(0,18).map(row=>keys.map(key=>String(row?.[key]??"").replace(/\|/g,"/").replace(/\r?\n/g," ")).join(" | "));
  return lines.length?[header.join(" | "),...lines].join("\n"):"";
}
function parseProcartaMetrics(raw) {
  return String(raw||"").split(/\r?\n/).map(line=>line.trim()).filter(line=>line&&!/^metric\s*\|/i.test(line)).slice(0,12).map((line,index)=>{
    const [metric="",value="",unit="",period="",source=""]=line.split("|").map(v=>v.trim());return{id:"metric-"+index,metric,value,unit,period,source:source||"Source not stated"};
  }).filter(row=>row.metric&&row.value);
}
function generateEvidenceMaps(fd, serverResult = null, caseTopology = null) {
  const procarta = serverResult?.procarta || null;
  const assessment = procarta?.assessment || null;
  const findings = Array.isArray(procarta?.findings) ? procarta.findings : [];
  const actions = Array.isArray(procarta?.recommendedNextActions) ? procarta.recommendedNextActions : [];
  const areaSignals = Array.isArray(assessment?.areas) ? assessment.areas : [];
  const evidence = Array.isArray(assessment?.evidence) ? assessment.evidence : [];
  const processRows = parseProcartaProcessRegister(fd.processRegister);
  const metricRows = parseProcartaMetrics(fd.processMetrics);
  const processSteps = processRows.length ? processRows.map(row=>row.step) : splitFormItems(fd.processes,18);
  const painItems = splitFormItems(fd.painPoints, 3);
  const manualItems = splitFormItems(fd.manualWork, 2);
  const delayItems = splitFormItems(fd.processDelays, 2);
  const riskItems = splitFormItems(fd.operationalRisks, 2);
  const painSignals = [...painItems, ...delayItems, ...riskItems].slice(0, 3);
  const systems = [...splitFormItems(fd.software, 3), ...splitFormItems(fd.commTools, 2)].slice(0, 5);
  const hasSystems = systems.length > 0 || (Array.isArray(procarta?.structure?.systems) && procarta.structure.systems.length > 0);
  const goals = splitFormItems(fd.automationGoals, 3);
  const steps = processSteps.length ? processSteps : ["Process steps not supplied"];
  const painSignalsForMap = painSignals.length ? painSignals : ["No pain-point detail supplied"];
  const tools = systems.length ? systems : (Array.isArray(procarta?.structure?.systems) && procarta.structure.systems.length ? procarta.structure.systems : ["Systems not listed"]);
  const outcomes = goals.length ? goals : ["Target outcome not supplied"];
  const hasProcess = processSteps.length > 0;
  const departmentCount = new Set(processRows.map(row=>row.department)).size;
  const hasPain = painSignals.length > 0;
  const decision = procarta?.decision?.decision || "NOT RETURNED";
  const confidence = assessment?.signalConfidence != null ? Math.round(Number(assessment.signalConfidence) * 100) + "%" : (procarta?.confidence != null ? Math.round(Number(procarta.confidence) * 100) + "%" : "NOT RETURNED");
  const findingText = findings.length ? findings.map(f => (f.title || f.id || "Finding") + ": " + (f.description || "")).join(" | ") : "No canonical finding list was returned.";
  const actionText = actions.length ? actions.map(a => (a.action || "ACTION") + (a.reason ? ": " + a.reason : "")).join(" | ") : (assessment?.recommendedNextStep || "Human discovery is required before a change is proposed.");
  const officerText = (fd.officers || []).filter(o => o.name || o.role).map(o => [o.name, o.role].filter(Boolean).join(" — ")).join("; ") || "No authorised officer details supplied.";
  const signatureStatus = serverResult?.signatureImagesTransmitted ? "CLIENT SUBMITTED — UNVERIFIED" : "NOT RECEIVED / NOT VERIFIED";
  const reportSections = [
    { title: "BUSINESS PROFILE", content: [fd.companyName, fd.industry, fd.staffCount, fd.country, fd.companyType].filter(Boolean).join(" · ") || "Business profile incomplete." },
    { title: "PROCESS STEPS SUBMITTED", content: hasProcess ? processSteps.join(" → ") : "No ordered process steps supplied. Discovery is required." },
    { title: "CROSS-FUNCTIONAL REGISTER", content: processRows.length ? processRows.map(r=>[r.index+". "+r.step,r.department,r.owner,r.sla,r.system,r.status,r.exception,r.control,r.kpi].filter(Boolean).join(" · ")).join(" | ") : "No structured process register supplied; high-level discovery draft only." },
    { title: "OPERATING MODEL", content: [fd.operatingUnits,fd.sitesLocations,fd.shiftsHours,fd.operatingCalendar,fd.dailyVolume,fd.peakVolume].filter(Boolean).join(" · ") || "Operating footprint and workload not supplied." },
    { title: "SERVICE LEVELS & CONTROLS", content: [fd.serviceTargets,fd.exceptionHandling,fd.controlPoints,fd.systemOwners].filter(Boolean).join(" · ") || "Service targets, exceptions and controls not supplied." },
    { title: "CLIENT-REPORTED PERFORMANCE", content: metricRows.length ? metricRows.map(m=>[m.metric,m.value,m.unit,m.period,m.source].filter(Boolean).join(" · ")).join(" | ") : "No performance baseline supplied; no efficiency score or savings is inferred." },
    { title: "REPORTED BOTTLENECKS", content: hasPain ? painItems.join("; ") : "No explicit bottleneck detail supplied. No bottleneck is asserted." },
    { title: "MANUAL WORK / DELAYS / RISKS", content: [manualItems.join("; "), delayItems.join("; "), riskItems.join("; ")].filter(Boolean).join(" | ") || "No separate manual-work, delay or risk details supplied." },
    { title: "SYSTEMS & DEPARTMENTS", content: [tools.join("; "), fd.departments, fd.hierarchy, fd.reporting].filter(Boolean).join(" | ") || "Systems and departments not supplied." },
    { title: "DETERMINISTIC ASSESSMENT", content: assessment ? [assessment.observation, assessment.bottleneck, assessment.digestionDelay, assessment.wasteReasoning, assessment.risk, assessment.improvement, assessment.rootCauseNote].filter(Boolean).join(" ") : "Canonical deterministic assessment was not returned by the server." },
    { title: "AREA SIGNALS & EVIDENCE", content: (areaSignals.map(a => a.area + " (" + a.score + ")").join("; ") || "No ranked area signals returned.") + " | " + (evidence.join(" ") || "No evidence items returned.") },
    { title: "CANONICAL FINDINGS", content: findingText },
    { title: "RECOMMENDED NEXT ACTIONS", content: actionText },
    { title: "AUTHORISATION RECORD", content: "Signatories: " + officerText + ". Signature evidence: " + signatureStatus + ". Public analysis consent: " + (fd.publicAnalysisConsent ? "affirmed by client" : "not affirmed") + ". System integration review: " + (fd.connectedSystemsConsent ? "requested for later review only" : "not authorised") + "." },
    { title: "EVIDENCE BOUNDARY", content: "These maps are deterministic, evidence-informed projections from submitted information. They are not measured BPMN, a verified root-cause finding, a compliance certification or proof of savings. No external system was connected and no workflow was executed by this intake." }
  ];
  const departments=processRows.length?[...new Set(processRows.map(r=>r.department))].slice(0,18):["PROCESS SEQUENCE — DEPARTMENT DISCOVERY REQUIRED"];
  const laneColors=["#42A5F5","#00ACC1","#8E7CFF","#00BFA5","#FFB74D","#EC6AA8","#7CB342","#90A4AE"];
  const processLane=departments.map((name,i)=>({id:"department-"+i,name:name.toUpperCase(),color:laneColors[i%laneColors.length],icon:"▦"}));
  const laneByDepartment=Object.fromEntries(departments.map((name,i)=>[name,"department-"+i]));
  const flowNodes=[{id:"start",label:"PROCESS TRIGGER",type:"start",lane_id:processLane[0].id,x:.035,sublabel:mapLabel(fd.customerChannels||"Trigger to validate",22)}];
  const processNodeIds=[];
  steps.forEach((step,i)=>{const row=processRows[i]||{},id="process-"+i,status=String(row.status||"NOT MEASURED").toUpperCase(),stalled=/BLOCK|STALL|STAGNANT|WAIT|OVERDUE|REWORK|HOLD|PENDING|IDLE|BACKLOG|QUEUED/.test(status);
    processNodeIds.push(id);
    flowNodes.push({id,label:mapLabel(step,20),type:/REWORK/.test(status)?"subprocess":stalled?"decision":"process",lane_id:laneByDepartment[row.department]||processLane[0].id,
      x:steps.length === 1 ? 0.52 : 0.09+i*.82/Math.max(1,steps.length-1),sublabel:mapLabel(processRows.length?[row.owner,row.sla?"SLA "+row.sla:"",status].filter(Boolean).join(" · "):"HIGH-LEVEL CLIENT INPUT",22),is_critical:stalled||Boolean(row.exception)});
  });
  flowNodes.push({id:"end",label:"OUTPUT / SERVICE",type:"end",lane_id:processLane[processLane.length-1].id,x:.965,sublabel:"CLIENT OUTPUT — VALIDATE"});
  const flowConnections=[];
  if(processNodeIds.length){flowConnections.push({from:"start",to:processNodeIds[0],label:"trigger / intake"});
    processNodeIds.forEach((id,i)=>{const row=processRows[i],next=processRows[i+1],handoff=row&&next&&row.department!==next.department;
      flowConnections.push({from:id,to:processNodeIds[i+1]||"end",label:row?.exception?"reported exception":handoff?"cross-team handoff":i===processNodeIds.length-1?"output":"sequence",type:row?.exception?"reject":undefined,weight:row?.exception||handoff?"thick":"thin"});});
  }else flowConnections.push({from:"start",to:"end",label:"discovery required"});
  const mapOne={id:1,name:"Current-State Cross-Functional Process",variant:"operational",evidenceGrade:processRows.length?"STRUCTURED CLIENT-SUBMITTED REGISTER":"HIGH-LEVEL DISCOVERY DRAFT",
    tagline:processRows.length?processRows.length+" submitted steps across "+departmentCount+" departments. Owners, SLAs, exceptions and statuses remain client-reported until validated.":"High-level sequence only. Add the structured register to map department lanes, accountability, hand-offs, SLAs and exceptions.",
    recommended:true,lanes:processLane,nodes:flowNodes,connections:flowConnections,report_sections:reportSections
  };
  const signalLanes = [
    { id: "input", name: "SUBMITTED INPUT", color: "#42A5F5", icon: "✎" },
    { id: "evidence", name: "EVIDENCE SIGNALS", color: "#00ACC1", icon: "▦" },
    { id: "decision", name: "DECISION GATE", color: "#FF9800", icon: "◇" },
    { id: "action", name: "NEXT ACTION", color: "#00BFA5", icon: "→" }
  ];
  const signalNodes = [
    { id: "signal-input", label: hasPain ? "REPORTED BOTTLENECK" : "INPUT GAP", type: "document", lane_id: "input", x: 0.5, sublabel: mapLabel(painSignals[0], 22), is_critical: hasPain },
    { id: "signal-evidence", label: evidence.length ? "EVIDENCE RECEIVED" : "EVIDENCE GAP", type: "data", lane_id: "evidence", x: 0.5, sublabel: mapLabel(evidence[0] || "No evidence returned", 22) },
    { id: "signal-decision", label: "DECISION: " + mapLabel(decision, 10), type: "decision", lane_id: "decision", x: 0.5, sublabel: "SIGNAL CONFIDENCE " + confidence },
    { id: "signal-action", label: "RECOMMENDED ACTION", type: "subprocess", lane_id: "action", x: 0.5, sublabel: mapLabel(actions[0]?.action || assessment?.recommendedNextStep || "Human discovery", 22) }
  ];
  const signalConnections = [
    { from: "signal-input", to: "signal-evidence", label: "compare" },
    { from: "signal-evidence", to: "signal-decision", label: "evaluate" },
    { from: "signal-decision", to: "signal-action", label: "route" }
  ];
  const mapTwo = {
    id: 2, name: "Bottleneck & Evidence Analysis", variant: "diagnostic",
    tagline: "Reported symptoms → returned evidence → decision state → next action.",
    recommended: false, lanes: signalLanes, nodes: signalNodes, connections: signalConnections, report_sections: reportSections
  };
  const governanceLanes = [
    { id: "business", name: "BUSINESS CONTEXT", color: "#42A5F5", icon: "▣" },
    { id: "people", name: "AUTHORISED PEOPLE", color: "#FFD700", icon: "♙" },
    { id: "systems", name: "SYSTEMS & DATA", color: "#00ACC1", icon: "▦" },
    { id: "control", name: "CONTROL & APPROVAL", color: "#E53935", icon: "◇" }
  ];
  const governanceNodes = [
    { id: "business-context", label: mapLabel(fd.companyName || "BUSINESS NOT NAMED", 20), type: "start", lane_id: "business", x: 0.5, sublabel: mapLabel(fd.industry || "INDUSTRY NOT SET", 22) },
    { id: "officers", label: "AUTHORISED SIGNATORIES", type: "process", lane_id: "people", x: 0.5, sublabel: mapLabel(officerText, 22) },
    { id: "systems-context", label: "SYSTEMS INVENTORY", type: "data", lane_id: "systems", x: 0.5, sublabel: mapLabel(tools.join(", "), 22) },
    { id: "public-consent", label: fd.publicAnalysisConsent ? "PUBLIC ANALYSIS YES" : "CONSENT NOT GIVEN", type: "decision", lane_id: "control", x: 0.3, is_critical: !fd.publicAnalysisConsent, sublabel: "CLIENT ASSERTION" },
    { id: "integration-consent", label: fd.connectedSystemsConsent ? "INTEGRATION REVIEW" : "NO CONNECTION AUTHORISED", type: "event", lane_id: "control", x: 0.76, sublabel: "NO SYSTEM ACCESS AT INTAKE" }
  ];
  const governanceConnections = [
    { from: "business-context", to: "officers", label: "authority" },
    { from: "officers", to: "systems-context", label: "scope" },
    { from: "systems-context", to: "public-consent", label: "review" },
    { from: "public-consent", to: "integration-consent", label: "separate consent" }
  ];
  const mapThree = {
    id: 3, name: "Automation & Governance Readiness", variant: "strategic",
    tagline: "Business, signatories, systems and authorisation — no automation is executed by intake.",
    recommended: false, lanes: governanceLanes, nodes: governanceNodes, connections: governanceConnections, report_sections: reportSections
  };
  const maps=[mapOne,mapTwo,mapThree];
  const correctionLanes=[
    {id:"issue",name:"REPORTED / STAGNANT WORK",color:"#E53935",icon:"!"},
    {id:"evidence",name:"EVIDENCE VALIDATION",color:"#42A5F5",icon:"▦"},
    {id:"action",name:"CORRECTION PROPOSAL",color:"#8E7CFF",icon:"↗"},
    {id:"control",name:"APPROVAL & RE-MEASURE",color:"#00BFA5",icon:"◎"}
  ];
  const correctionNodes=[
    {id:"correction-issue",label:hasPain?"REPORTED FRICTION":"NO ISSUE REPORTED",type:"decision",lane_id:"issue",x:.5,is_critical:hasPain,sublabel:mapLabel(painSignalsForMap.join(" · "),22)},
    {id:"correction-evidence",label:evidence.length?"EVIDENCE RETURNED":"EVIDENCE REQUIRED",type:"data",lane_id:"evidence",x:.5,sublabel:mapLabel(evidence[0]||"Validate against operating records",22)},
    {id:"correction-action",label:actions.length?"SERVER RECOMMENDATION":"HUMAN DISCOVERY",type:"subprocess",lane_id:"action",x:.5,sublabel:mapLabel(actions[0]?.action||"No correction proposed before discovery",22)},
    {id:"correction-control",label:"APPROVAL / RE-MEASURE",type:"event",lane_id:"control",x:.5,sublabel:mapLabel(metricRows[0]?.metric||"Baseline required",22)}
  ];
  maps.push({id:4,name:"Correction & Continuous Improvement Route",variant:"correction",evidenceGrade:actions.length?"SERVER RECOMMENDATIONS RETURNED":"DISCOVERY REQUIRED",
    tagline:"A governed proposal path: reported issue → evidence check → recommended action → approval and re-measurement. No change is executed by this onboarding.",
    lanes:correctionLanes,nodes:correctionNodes,connections:[
      {from:"correction-issue",to:"correction-evidence",label:"verify against records",type:"reject"},
      {from:"correction-evidence",to:"correction-action",label:"assess / propose"},
      {from:"correction-action",to:"correction-control",label:"human approval required"}
    ],report_sections:reportSections});
  if(metricRows.length){
    const lanes=[{id:"baseline",name:"CLIENT-REPORTED BASELINE",color:"#42A5F5",icon:"▦"},{id:"evidence",name:"EVIDENCE / PERIOD",color:"#00ACC1",icon:"◎"}],nodes=[];
    metricRows.slice(0,8).forEach((m,i)=>{const x=metricRows.length === 1 ? 0.5 : 0.08+i*.84/Math.max(1,Math.min(metricRows.length,8)-1);
      nodes.push({id:m.id,label:mapLabel(m.metric,18),type:"data",lane_id:"baseline",x,sublabel:mapLabel(m.value+" "+m.unit,22)});
      nodes.push({id:m.id+"-evidence",label:"SOURCE / PERIOD",type:"document",lane_id:"evidence",x,sublabel:mapLabel([m.period,m.source].filter(Boolean).join(" · "),22)});});
    maps.push({id:5,name:"Performance & Service-Level Evidence",variant:"performance",evidenceGrade:"CLIENT-REPORTED — NOT INDEPENDENTLY MEASURED",tagline:"Submitted values only. No performance score or savings is inferred from missing baselines.",lanes,nodes,connections:metricRows.slice(0,8).map(m=>({from:m.id,to:m.id+"-evidence",label:"reported evidence"})),report_sections:reportSections});
  }
  if (caseTopology && Array.isArray(caseTopology.nodes) && caseTopology.nodes.length) {
    const stageIds = {};
    const caseNodes = caseTopology.nodes.map((node, i) => {
      const id = "case-stage-" + i;
      stageIds[node.stage] = id;
      return { id, label: mapLabel(node.stage, 18), type: caseTopology.terminal && i === caseTopology.nodes.length - 1 ? "end" : i === 0 ? "start" : node.state === "ACTIVE" ? "decision" : node.state === "COMPLETE" ? "process" : "event", lane_id: "case", x: caseTopology.nodes.length === 1 ? 0.5 : 0.08 + i * 0.84 / (caseTopology.nodes.length - 1), is_critical: node.state === "ACTIVE", sublabel: mapLabel(node.state, 22) };
    });
    const caseConnections = (caseTopology.edges || []).map(edge => ({ from: stageIds[edge.from], to: stageIds[edge.to], label: "case flow" })).filter(edge => edge.from && edge.to);
    maps.push({
      id: 6, name: "Canonical ADE Case Journey", variant: "case",
      tagline: "Server-derived case lifecycle status; this is not the client's business workflow.",
      recommended: false, lanes: [{ id: "case", name: "CASE LIFECYCLE", color: "#42A5F5", icon: "●" }],
      nodes: caseNodes, connections: caseConnections,
      report_sections: [...reportSections, { title: "SERVER CASE STATE", content: "Current stage: " + (caseTopology.currentStage || "NOT RETURNED") + " · Status: " + (caseTopology.caseStatus || "NOT RETURNED") + " · Terminal: " + Boolean(caseTopology.terminal) }]
    });
  }
  return maps;
}

/* ─── UI COMPONENTS & HELPERS ───────────────────────────────── */
function FormField({ label, children, req, hint, col = "1/-1" }) {
  return (
    <div style={{ gridColumn: col }}>
      <div style={{ marginBottom: 5, display: "flex", alignItems: "baseline", gap: 7 }}>
        <span style={{ fontSize: 8.5, fontFamily: "Cinzel", color: hexToRgba(BRAND.sub, 0.8), letterSpacing: "0.12em" }}>{label}{req && <span style={{ color: BRAND.gold, marginLeft: 2 }}>✶</span>}</span>
        {hint && <span style={{ fontSize: 9.5, color: hexToRgba(BRAND.sub, 0.4), fontFamily: "Share Tech Mono" }}>{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function SectionHeader({ content }) {
  return (
    <div style={{ fontFamily: "Cinzel", fontSize: 14, fontWeight: 700, color: BRAND.gold, letterSpacing: "0.12em", paddingBottom: 11, borderBottom: `1px solid ${hexToRgba(BRAND.gold, 0.18)}`, marginBottom: 6, gridColumn: "1/-1" }}>
      {content}
    </div>
  );
}

function TopBar({ L, C, R }) {
  return (
    <div style={{ padding: "12px 22px", background: BRAND.surface, borderBottom: `1px solid ${hexToRgba(BRAND.gold, 0.16)}`, display: "flex", alignItems: "center", gap: 14, flexShrink: 0 }}>
      {L}{C && <div style={{ flex: 1 }}>{C}</div>}{R && <div style={{ marginLeft: "auto" }}>{R}</div>}
    </div>
  );
}

/* ─── MAIN APPLICATION COMPONENT ────────────────────────────── */
export default function ADEProcarta() {
  const [screen, setScreen] = useState("splash"); 
  const [formData, dispatchForm] = useReducer(formReducer, EMPTY_FORM);
  const processRegisterRows = parseProcartaProcessRegister(formData.processRegister, true);
  const updateProcessRegisterRow = (index, field, value) => {
    const rows = processRegisterRows.map(row => ({ ...row }));
    if (!rows[index]) return;
    rows[index] = { ...rows[index], [field]: value };
    dispatchForm({ type: "SET", key: "processRegister", value: serializeProcartaProcessRegister(rows) });
  };
  const addProcessRegisterRow = () => {
    if (processRegisterRows.length >= 18) return;
    const blank = { step:"", department:"", owner:"", trigger:"", input:"", output:"", system:"", sla:"", cycleTime:"", waitTime:"", status:"Not measured", exception:"", control:"", kpi:"" };
    dispatchForm({ type:"SET", key:"processRegister", value:serializeProcartaProcessRegister([...processRegisterRows, blank]) });
  };
  const removeProcessRegisterRow = index => {
    dispatchForm({ type:"SET", key:"processRegister", value:serializeProcartaProcessRegister(processRegisterRows.filter((_,i)=>i!==index)) });
  };
  const [signatures, setSignatures] = useState([]);
  const [activeQuote, setActiveQuote] = useState(null);
  const [mapsData, setMapsData] = useState([]);
  const [analysisText, setAnalysisText] = useState("");
  const [selectedMap, setSelectedMap] = useState(null);
  const [showPayment, setShowPayment] = useState(false);
  const [tapCount, setTapCount] = useState(0);
  // Canonical case continuity: exact CASE-2026-* id returned by the server
  // (POST /api/v1/procarta/assessment). Non-authoritative UI hint only; the
  // server CaseManager remains the authority. Stored under the existing
  // ade_pending_case key consumed by workspace retrieval.
  const [caseId, setCaseId] = useState(null);
  // Server-issued, expiring checkout quote reference bound to the case,
  // tenant, quote version, amount and currency. The client references the
  // server-issued quote; it never sets amount or tenant.
  const [pendingQuoteReference, setPendingQuoteReference] = useState(null);
  const [formError, setFormError] = useState("");
  const [projectionNotice, setProjectionNotice] = useState("");
  const [paymentAvailable, setPaymentAvailable] = useState(false);
  // Crown unlock state: display-only. Any privileged action behind the crown
  // MUST re-verify server-side L3/Founder RBAC per tap — this state never
  // grants access on its own.
  const [crownStatus, setCrownStatus] = useState(null);
  const [consentError, setConsentError] = useState("");

  // Safe client-side dynamic fonts injection
  useEffect(() => {
    if (typeof document !== "undefined" && !document.getElementById("ade-fonts")) {
      const link = document.createElement("link");
      link.id = "ade-fonts";
      link.rel = "stylesheet";
      link.href = "https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600;700;900&family=Rajdhani:wght@300;400;500;600;700&family=Share+Tech+Mono&display=swap";
      document.head.appendChild(link);
    }
  }, []);

  // Payment button is server-gated; DISABLED/customer-OFF removes it entirely.
  useEffect(() => {
    if (screen !== "maps") return undefined;
    let canceled = false;
    fetch("/api/v1/payments/availability?upgrade=1", { credentials: "include" })
      .then(r => r.json())
      .then(j => { if (!canceled) setPaymentAvailable(Boolean(j?.showPayment)); })
      .catch(() => { if (!canceled) setPaymentAvailable(false); });
    return () => { canceled = true; };
  }, [screen]);

  // Crown 5-tap trigger: counts to 5, then delegates EVERYTHING to the
  // server. The client never unlocks capability — it only asks the canonical
  // L2/L3-gated diagnostics endpoint whether the current session carries
  // Founder authority (cookies ade_token/ade_elevated verified by
  // HttpSecurityBoundary -> IdentityOnboarding.verifySession server-side).
  const handleTapLogo = async () => {
    const next = tapCount + 1;
    if (next < 5) { setTapCount(next); return; }
    setTapCount(0);
    setCrownStatus({ state: "VERIFYING", message: "Verifying Founder authority with server…" });
    try {
      const r = await fetch("/api/v1/system/diagnostics", { credentials: "include" });
      if (r.status === 200) {
        setCrownStatus({ state: "VERIFIED", message: "SERVER-VERIFIED: session holds L2+ authority. Privileged actions still re-check L3/Founder RBAC per request." });
      } else if (r.status === 401 || r.status === 403) {
        setCrownStatus({ state: "DENIED", message: "Server denied elevation (401/403). Sign in with Founder credentials — no client unlock granted." });
      } else {
        setCrownStatus({ state: "UNKNOWN", message: `Server responded ${r.status} — no elevation granted.` });
      }
    } catch {
      setCrownStatus({ state: "OFFLINE", message: "Server unreachable — no elevation granted." });
    }
  };
  const handleFormNext = async () => {
    const email = String(formData.companyEmail || "").trim();
    const validEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
    const officers = formData.officers.filter(o => o.name.trim() || o.role.trim() || o.email.trim() || o.phone.trim());
    const validOfficers = officers.length > 0 && officers.every(o => {
      const officerEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(o.email || "").trim());
      const officerPhone = String(o.phone || "").replace(/\D/g, "").length >= 7;
      return Boolean(o.name.trim() && o.role.trim() && o.department.trim() && o.authorityBasis.trim() && (officerEmail || officerPhone));
    });
    if (!formData.companyName.trim() || !formData.industry.trim() || !formData.staffCount.trim() || !formData.processes.trim() || !validEmail || !validOfficers) {
      setFormError("Complete organisation identity, staff scale, process summary, company email and each signatory's name, role, department, authority basis and contact method.");
      return;
    }
    if (officers.length !== formData.officers.length) dispatchForm({ type: "SET", key: "officers", value: officers });
    setFormError("");
    try {
      const params = new URLSearchParams({
        service: "maps",
        staffCount: formData.staffCount,
        industry: formData.industry,
        taxable: "true"
      });
      const response = await fetch("/api/v1/procarta/quote?" + params.toString(), { credentials: "include" });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.success || !result?.quote) {
        throw new Error(result?.error || "SERVER_QUOTE_UNAVAILABLE");
      }
      setActiveQuote(result.quote);
      setScreen("quote");
    } catch (error) {
      setFormError("ADE could not obtain an authoritative server quote. No price has been accepted. " + String(error?.message || error).slice(0, 100));
    }
  };
  const handleQuoteConfirm = () => { if (!activeQuote?.version || !activeQuote?.totalNgn) return; setScreen("sigs"); };
  const handleSigsComplete=()=>{const valid=signatures.length>0&&signatures.every((s,i)=>s.sig&&s.declared&&s.typedName&&s.typedName.trim().replace(/\s+/g," ").toLowerCase()===String(formData.officers[i]?.name||"").trim().replace(/\s+/g," ").toLowerCase());if(!valid){setConsentError("Each signatory must draw a signature, type their full name exactly and affirm the declaration.");return;}setConsentError("");setScreen("consent");};
  
  const handleConsentComplete = async () => {
    if (!formData.publicAnalysisConsent || !formData.recordRetentionConsent || !formData.serviceContactConsent) {
      setConsentError("Please affirm the required assessment processing, case-record retention and service-contact permissions.");
      return;
    }
    if (!signatures.length || !signatures.every((s,i)=>s.sig&&s.declared&&s.typedName&&s.typedName.trim().replace(/\s+/g," ").toLowerCase()===String(formData.officers[i]?.name||"").trim().replace(/\s+/g," ").toLowerCase())) {
      setConsentError("Every signatory must complete the signature, typed-name match and declaration.");
      return;
    }
    setConsentError("");
    setScreen("processing");
    await fireNotification("ENGAGEMENT_SUBMITTED", { company: formData.companyName, total: activeQuote?.total });
    let serverResult = null;
    let serverCaseId = null;
    let caseTopology = null;
    let procartaMode = "NOT_EXECUTED";
    let procartaWarning = "";
    try {
      const systems = [...splitFormItems(formData.software, 5), ...splitFormItems(formData.commTools, 5)].slice(0, 20);
      const r = await fetch("/api/v1/procarta/assessment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          organization: formData.companyName, companyName: formData.companyName,
          regNo: formData.regNo, industry: formData.industry, businessType: formData.industry,
          country: formData.country, address: formData.address, website: formData.website,
          companyEmail: formData.companyEmail, email: formData.companyEmail, phone: formData.phone,
          founded: formData.founded, companyType: formData.companyType, description: formData.description,
          services: formData.services, clientBase: formData.clientBase, geography: formData.geography,
          revenueStage: formData.revenueStage, uvp: formData.uvp, departments: formData.departments,
          hierarchy: formData.hierarchy, staffCount: formData.staffCount, reporting: formData.reporting,
          commTools: formData.commTools, software: formData.software, systems,
          processes: formData.processes, processRegister: formData.processRegister, processMetrics: formData.processMetrics,
          operatingUnits: formData.operatingUnits, sitesLocations: formData.sitesLocations, shiftsHours: formData.shiftsHours,
          operatingCalendar: formData.operatingCalendar, dailyVolume: formData.dailyVolume, peakVolume: formData.peakVolume,
          serviceTargets: formData.serviceTargets, exceptionHandling: formData.exceptionHandling, controlPoints: formData.controlPoints,
          systemOwners: formData.systemOwners, customerChannels: formData.customerChannels, painPoints: formData.painPoints,
          manualWork: formData.manualWork, processDelays: formData.processDelays,
          operationalRisks: formData.operationalRisks, automationGoals: formData.automationGoals,
          techGaps: formData.techGaps, timeline: formData.timeline,
          useCase: formData.automationGoals,
          contactName: formData.officers[0]?.name || null,
          contactPhone: formData.officers[0]?.phone || formData.phone || null,
          officers: formData.officers.map((o, i) => ({
            name: o.name, role: o.role, email: o.email, phone: o.phone, department: o.department, office: o.office, authorityBasis: o.authorityBasis,
            signatureDataUrl: signatures[i]?.sig || null, signatureTypedName: signatures[i]?.typedName || null,
            signatureDeclaration: Boolean(signatures[i]?.declared), signatureClientSignedAt: signatures[i]?.clientSignedAt || null
          })),
          authorization: { publicAnalysis: true, connectedSystems: Boolean(formData.connectedSystemsConsent) },
          quoteTotal: activeQuote?.totalNgn || null, quoteCurrency: "NGN", quoteVersion: activeQuote?.version || null,
          signatureConfirmed: signatures.length>0&&signatures.every((s,i)=>Boolean(s.sig&&s.declared&&s.typedName&&s.typedName.trim().replace(/\s+/g," ").toLowerCase()===String(formData.officers[i]?.name||"").trim().replace(/\s+/g," ").toLowerCase())),
          consent: { accepted: true, at: new Date().toISOString(), termsVersion: "PROCARTA-ONBOARDING-V6", noticeVersion: "ADE-PRIVACY-NOTICE-V1",
            purposes: { businessAssessment: Boolean(formData.publicAnalysisConsent), caseRecordRetention: Boolean(formData.recordRetentionConsent), serviceRelatedContact: Boolean(formData.serviceContactConsent), connectedSystemsReview: Boolean(formData.connectedSystemsConsent) } }
        })
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.success) throw new Error(j?.error || j?.message || ("HTTP " + r.status));
      serverResult = j;
      serverCaseId = j.caseId || null;
      procartaMode = j.procarta?.executionMode || "NOT_EXECUTED";
      procartaWarning = j.procartaError?.code || "";
      if (serverCaseId) {
        setCaseId(serverCaseId);
        try { window.localStorage.setItem("ade_pending_case", serverCaseId); } catch {}
        try {
          // Bind a server-issued, expiring checkout quote to the case: the
          // client references this quote; it never sets amount or tenant.
          const qr = await fetch("/api/v1/procarta/quote/issue", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({
              caseId: serverCaseId,
              service: formData.services || "maps",
              staffCount: formData.staffCount || null,
              industry: formData.industry || null,
              taxable: true
            })
          });
          const qj = await qr.json().catch(() => null);
          if (qr.ok && qj?.success && qj?.quote?.quoteReference) {
            setPendingQuoteReference(qj.quote.quoteReference);
          }
        } catch {}
        try {
          const tr = await fetch("/api/v1/procarta/topology?caseId=" + encodeURIComponent(serverCaseId), { credentials: "include" });
          const tj = await tr.json().catch(() => null);
          if (tr.ok && tj?.success && tj?.topology) caseTopology = tj.topology;
        } catch {}
      }
      setProjectionNotice(
        (serverCaseId ? "Case " + serverCaseId + " recorded. " : "Assessment accepted; no case ID was returned. ") + "PROCARTA: " + procartaMode +
        " · decision: " + (j.procarta?.decision?.decision || "NOT RETURNED") +
        " · signature evidence: " + (j.signatureEvidenceStatus || "NOT RETURNED") +
        (procartaWarning ? " · warning: " + procartaWarning : "") +
        ". Business maps are evidence-informed projections from submitted information; the case journey map is server-derived. Root cause and measured impact remain unconfirmed."
      );
    } catch (error) {
      setProjectionNotice("Server assessment not confirmed (" + String(error?.message || error).slice(0, 180) + "). Maps below use submitted information only; no server case, signature persistence or provider connection is claimed.");
    }
    const maps = generateEvidenceMaps(formData, serverResult, caseTopology);
    setMapsData(maps);
    const a = serverResult?.procarta?.assessment;
    const findingSummary = (serverResult?.procarta?.findings || []).map(f => f.title || f.id).filter(Boolean).join(" · ");
    setAnalysisText(
      "Business assessment for " + formData.companyName +
      (serverCaseId ? " · Case " + serverCaseId : "") +
      (a?.observation ? " · " + a.observation : " · Submitted workflow information has been structured for discovery.") +
      (findingSummary ? " · Server findings: " + findingSummary : "") +
      " · No root cause, savings or measured efficiency outcome is asserted."
    );
    setScreen("maps");
  };
  useEffect(()=>{setSignatures(previous=>formData.officers.map((o,i)=>{const old=previous[i],same=old&&old.name===o.name&&old.role===o.role&&old.department===o.department&&old.authorityBasis===o.authorityBasis;return same?{...old}:{name:o.name,role:o.role,department:o.department,authorityBasis:o.authorityBasis,sig:null,typedName:"",declared:false,clientSignedAt:null};}));},[formData.officers]);

  return (
    <div style={{ minHeight: "100vh", background: BRAND.bg, color: BRAND.text }}>
      <style>{GLOBAL_STYLES}</style>
      {!["splash","processing"].includes(screen) && (
        <div style={{display:"flex",justifyContent:"center",gap:5,padding:"10px 12px",background:BRAND.surface,borderBottom:"1px solid "+BRAND.border,flexWrap:"wrap"}}>
          {[["form","01 · ORGANISATION"],["quote","02 · SCOPE & FEE"],["sigs","03 · SIGNATORIES"],["consent","04 · AUTHORISATION"],["maps","05 · INTELLIGENCE"]].map(([id,label])=>{
            const order=["form","quote","sigs","consent","maps","detail"],active=order.indexOf(screen)>=order.indexOf(id);
            return <span key={id} style={{padding:"5px 8px",borderRadius:18,fontSize:9,color:active?BRAND.gold:BRAND.sub,border:"1px solid "+(active?hexToRgba(BRAND.gold,.45):BRAND.border),background:active?hexToRgba(BRAND.gold,.06):"transparent"}}>{label}</span>;
          })}
        </div>
      )}

      {screen === "splash" && (
        <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 20, textAlign: "center" }}>
          <CrownLogo size={92} onClick={handleTapLogo} tapCount={tapCount} />
          <h1 style={{ fontFamily: "Cinzel", fontSize: 38, color: BRAND.gold, marginTop: 16 }}>ADE-PROCARTA v4.0</h1>
          <p style={{ fontFamily: "Rajdhani", fontSize: 14, color: BRAND.sub, letterSpacing: "0.15em", marginBottom: 24 }}>AUTOMATED BUSINESS PROCESS INTELLIGENCE ENGINE</p>
          {crownStatus && <p style={{ fontFamily: "Share Tech Mono", fontSize: 11, color: crownStatus.state === "VERIFIED" ? BRAND.success : BRAND.warn, maxWidth: 520 }}>{crownStatus.message}</p>}
          <button className="btn-g" onClick={() => setScreen("form")}>BEGIN CLIENT ONBOARDING →</button>
        </div>
      )}

      {screen === "form" && (
        <div style={{ maxWidth: 980, margin: "0 auto", padding: 24 }}>
          <TopBar L={<CrownLogo size={32} />} C={<div style={{ fontFamily: "Cinzel", color: BRAND.gold }}>CLIENT ONBOARDING & BUSINESS DIAGNOSTIC</div>} />
          <p style={{ color: BRAND.sub, fontSize: 12, lineHeight: 1.6, marginTop: 16 }}>Start with the required company and process details. Open the optional sections to provide more context for a deeper diagnostic, workflow map and implementation proposal. Do not enter passwords, bank credentials or other secrets.</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(250px,1fr))", gap: 16, marginTop: 20 }}>
            <SectionHeader content="Company Identity — Required" />
            <FormField label="COMPANY NAME" req><input className="inp" value={formData.companyName} onChange={e => dispatchForm({ type: "SET", key: "companyName", value: e.target.value })} /></FormField>
            <FormField label="INDUSTRY" req><input className="inp" value={formData.industry} onChange={e => dispatchForm({ type: "SET", key: "industry", value: e.target.value })} /></FormField>
            <FormField label="COMPANY EMAIL" req><input className="inp" type="email" value={formData.companyEmail} onChange={e => { dispatchForm({ type: "SET", key: "companyEmail", value: e.target.value }); if (formError) setFormError(""); }} /></FormField>
            <FormField label="STAFF SCALE" req><input className="inp" value={formData.staffCount} placeholder="e.g. Small (21–100)" onChange={e => dispatchForm({ type: "SET", key: "staffCount", value: e.target.value })} /></FormField>
            <FormField label="PRIMARY PROCESSES" req col="1/-1"><textarea className="inp" style={{ minHeight: 100 }} value={formData.processes} placeholder="Describe the real process in order, one step per line — for example: receive request; verify details; approve; fulfil; close." onChange={e => dispatchForm({ type: "SET", key: "processes", value: e.target.value })} /></FormField>
          </div>
          <details style={{ marginTop: 14, padding: 14, border: "1px solid " + hexToRgba(BRAND.gold, 0.22), borderRadius: 10, background: hexToRgba(BRAND.blue, 0.05) }}>
            <summary style={{ cursor: "pointer", color: BRAND.gold, fontFamily: "Cinzel", fontSize: 11, fontWeight: 700 }}>ORGANISATION, LOCATION & COMMERCIAL CONTEXT — OPTIONAL</summary>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 14, marginTop: 14 }}>
              <FormField label="REGISTRATION NUMBER"><input className="inp" value={formData.regNo} onChange={e => dispatchForm({ type: "SET", key: "regNo", value: e.target.value })} /></FormField>
              <FormField label="COUNTRY"><input className="inp" value={formData.country} onChange={e => dispatchForm({ type: "SET", key: "country", value: e.target.value })} /></FormField>
              <FormField label="BUSINESS ADDRESS"><input className="inp" value={formData.address} onChange={e => dispatchForm({ type: "SET", key: "address", value: e.target.value })} /></FormField>
              <FormField label="WEBSITE"><input className="inp" type="url" value={formData.website} onChange={e => dispatchForm({ type: "SET", key: "website", value: e.target.value })} /></FormField>
              <FormField label="BUSINESS PHONE"><input className="inp" type="tel" value={formData.phone} onChange={e => dispatchForm({ type: "SET", key: "phone", value: e.target.value })} /></FormField>
              <FormField label="YEAR ESTABLISHED"><input className="inp" value={formData.founded} onChange={e => dispatchForm({ type: "SET", key: "founded", value: e.target.value })} /></FormField>
              <FormField label="COMPANY TYPE"><input className="inp" value={formData.companyType} placeholder="e.g. Limited company, partnership, NGO" onChange={e => dispatchForm({ type: "SET", key: "companyType", value: e.target.value })} /></FormField>
              <FormField label="REVENUE / GROWTH STAGE"><input className="inp" value={formData.revenueStage} onChange={e => dispatchForm({ type: "SET", key: "revenueStage", value: e.target.value })} /></FormField>
              <FormField label="BUSINESS DESCRIPTION" col="1/-1"><textarea className="inp" style={{ minHeight: 70 }} value={formData.description} onChange={e => dispatchForm({ type: "SET", key: "description", value: e.target.value })} /></FormField>
              <FormField label="PRODUCTS / SERVICES"><textarea className="inp" style={{ minHeight: 70 }} value={formData.services} onChange={e => dispatchForm({ type: "SET", key: "services", value: e.target.value })} /></FormField>
              <FormField label="CUSTOMER / CLIENT BASE"><textarea className="inp" style={{ minHeight: 70 }} value={formData.clientBase} onChange={e => dispatchForm({ type: "SET", key: "clientBase", value: e.target.value })} /></FormField>
              <FormField label="GEOGRAPHIC COVERAGE"><input className="inp" value={formData.geography} onChange={e => dispatchForm({ type: "SET", key: "geography", value: e.target.value })} /></FormField>
              <FormField label="UNIQUE VALUE PROPOSITION"><textarea className="inp" style={{ minHeight: 70 }} value={formData.uvp} onChange={e => dispatchForm({ type: "SET", key: "uvp", value: e.target.value })} /></FormField>
            </div>
          </details>
          <details style={{ marginTop: 12, padding: 14, border: "1px solid " + hexToRgba(BRAND.blueL, 0.22), borderRadius: 10, background: hexToRgba(BRAND.blue, 0.04) }}>
            <summary style={{ cursor: "pointer", color: BRAND.blueL, fontFamily: "Cinzel", fontSize: 11, fontWeight: 700 }}>PEOPLE, DEPARTMENTS, SYSTEMS & REPORTING — OPTIONAL</summary>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 14, marginTop: 14 }}>
              <FormField label="DEPARTMENTS / TEAMS"><textarea className="inp" style={{ minHeight: 65 }} value={formData.departments} onChange={e => dispatchForm({ type: "SET", key: "departments", value: e.target.value })} /></FormField>
              <FormField label="ORGANISATION / APPROVAL HIERARCHY"><textarea className="inp" style={{ minHeight: 65 }} value={formData.hierarchy} onChange={e => dispatchForm({ type: "SET", key: "hierarchy", value: e.target.value })} /></FormField>
              <FormField label="REPORTING & HAND-OFFS"><textarea className="inp" style={{ minHeight: 65 }} value={formData.reporting} onChange={e => dispatchForm({ type: "SET", key: "reporting", value: e.target.value })} /></FormField>
              <FormField label="COMMUNICATION TOOLS"><input className="inp" value={formData.commTools} placeholder="e.g. Email, WhatsApp, phone, Teams" onChange={e => dispatchForm({ type: "SET", key: "commTools", value: e.target.value })} /></FormField>
              <FormField label="SOFTWARE / BUSINESS SYSTEMS"><textarea className="inp" style={{ minHeight: 65 }} value={formData.software} placeholder="e.g. ERP, accounting, CRM, spreadsheets" onChange={e => dispatchForm({ type: "SET", key: "software", value: e.target.value })} /></FormField>
            </div>
          </details>
          <details style={{ marginTop: 12, padding: 14, border: "1px solid " + hexToRgba(BRAND.coral, 0.25), borderRadius: 10, background: hexToRgba(BRAND.coral, 0.04) }}>
            <summary style={{ cursor: "pointer", color: BRAND.coralL, fontFamily: "Cinzel", fontSize: 11, fontWeight: 700 }}>DEEP DIAGNOSTIC — BOTTLENECKS, MANUAL WORK, RISKS & AUTOMATION</summary>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 14, marginTop: 14 }}>
              <FormField label="REPORTED BOTTLENECKS / PAIN POINTS"><textarea className="inp" style={{ minHeight: 80 }} value={formData.painPoints} onChange={e => dispatchForm({ type: "SET", key: "painPoints", value: e.target.value })} /></FormField>
              <FormField label="MANUAL / DUPLICATED WORK"><textarea className="inp" style={{ minHeight: 80 }} value={formData.manualWork} onChange={e => dispatchForm({ type: "SET", key: "manualWork", value: e.target.value })} /></FormField>
              <FormField label="PROCESS DELAYS / WAIT TIMES"><textarea className="inp" style={{ minHeight: 80 }} value={formData.processDelays} onChange={e => dispatchForm({ type: "SET", key: "processDelays", value: e.target.value })} /></FormField>
              <FormField label="OPERATIONAL / CONTROL RISKS"><textarea className="inp" style={{ minHeight: 80 }} value={formData.operationalRisks} onChange={e => dispatchForm({ type: "SET", key: "operationalRisks", value: e.target.value })} /></FormField>
              <FormField label="AUTOMATION GOALS"><textarea className="inp" style={{ minHeight: 80 }} value={formData.automationGoals} onChange={e => dispatchForm({ type: "SET", key: "automationGoals", value: e.target.value })} /></FormField>
              <FormField label="TECHNOLOGY / INTEGRATION GAPS"><textarea className="inp" style={{ minHeight: 80 }} value={formData.techGaps} onChange={e => dispatchForm({ type: "SET", key: "techGaps", value: e.target.value })} /></FormField>
              <FormField label="TARGET IMPLEMENTATION TIMELINE"><input className="inp" value={formData.timeline} placeholder="e.g. 30 days, next quarter" onChange={e => dispatchForm({ type: "SET", key: "timeline", value: e.target.value })} /></FormField>
            </div>
          </details>
          <details style={{marginTop:12,padding:14,border:"1px solid "+hexToRgba(BRAND.teal,.3),borderRadius:10,background:hexToRgba(BRAND.teal,.045)}}>
            <summary style={{cursor:"pointer",color:BRAND.teal,fontFamily:"Cinzel",fontSize:11,fontWeight:700}}>OPERATING FOOTPRINT, SITES, SHIFTS & WORKLOAD</summary>
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(230px,1fr))",gap:14,marginTop:14}}>
              <FormField label="BUSINESS UNITS / DIVISIONS"><textarea className="inp" value={formData.operatingUnits} onChange={e=>dispatchForm({type:"SET",key:"operatingUnits",value:e.target.value})} placeholder="Procurement, Production, Finance, Distribution..." /></FormField>
              <FormField label="SITES / BRANCHES / PLANTS"><textarea className="inp" value={formData.sitesLocations} onChange={e=>dispatchForm({type:"SET",key:"sitesLocations",value:e.target.value})} /></FormField>
              <FormField label="SHIFTS / WORKING HOURS"><textarea className="inp" value={formData.shiftsHours} onChange={e=>dispatchForm({type:"SET",key:"shiftsHours",value:e.target.value})} /></FormField>
              <FormField label="OPERATING CALENDAR"><input className="inp" value={formData.operatingCalendar} onChange={e=>dispatchForm({type:"SET",key:"operatingCalendar",value:e.target.value})} /></FormField>
              <FormField label="NORMAL DAILY WORK VOLUME"><input className="inp" value={formData.dailyVolume} onChange={e=>dispatchForm({type:"SET",key:"dailyVolume",value:e.target.value})} placeholder="Value + unit + period" /></FormField>
              <FormField label="PEAK / SEASONAL WORK VOLUME"><input className="inp" value={formData.peakVolume} onChange={e=>dispatchForm({type:"SET",key:"peakVolume",value:e.target.value})} /></FormField>
              <FormField label="CUSTOMER / SUPPLIER CHANNELS"><textarea className="inp" value={formData.customerChannels} onChange={e=>dispatchForm({type:"SET",key:"customerChannels",value:e.target.value})} placeholder="Walk-in, email, WhatsApp, portal..." /></FormField>
            </div>
          </details>
          <details style={{marginTop:12,padding:14,border:"1px solid "+hexToRgba(BRAND.blueL,.3),borderRadius:10,background:hexToRgba(BRAND.blue,.045)}}>
            <summary style={{cursor:"pointer",color:BRAND.blueL,fontFamily:"Cinzel",fontSize:11,fontWeight:700}}>CROSS-FUNCTIONAL PROCESS REGISTER & PERFORMANCE BASELINE</summary>
            <p style={{color:BRAND.sub,fontSize:11,lineHeight:1.6,marginTop:12}}>Enter one actual process step per line. Use real department and accountable-role names. Leave unknown values blank rather than estimating.</p>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap",marginTop:14}}>
              <div><div style={{fontSize:11,color:BRAND.text,fontWeight:700}}>PROCESS STEP BUILDER</div><div style={{fontSize:10,color:BRAND.sub}}>Add up to 18 steps. Each step can belong to a different department swimlane.</div></div>
              <button type="button" className="btn-o" disabled={processRegisterRows.length>=18} onClick={addProcessRegisterRow} style={{padding:"8px 12px"}}>+ ADD PROCESS STEP ({processRegisterRows.length}/18)</button>
            </div>
            <div style={{display:"grid",gap:12,marginTop:12}}>
              {processRegisterRows.map((row,index)=>(
                <section key={index} style={{padding:13,borderRadius:11,border:"1px solid "+hexToRgba(BRAND.blueL,.28),background:"linear-gradient(145deg,"+BRAND.surface+","+hexToRgba(BRAND.blue,.08)+")"}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,marginBottom:10}}>
                    <div style={{color:BRAND.gold,fontFamily:"Cinzel",fontSize:10,fontWeight:700}}>PROCESS STEP {String(index+1).padStart(2,"0")} · {row.step||"NEW STEP"}</div>
                    <button type="button" className="btn-o" onClick={()=>removeProcessRegisterRow(index)} style={{padding:"5px 8px",fontSize:9}}>REMOVE</button>
                  </div>
                  <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(190px,1fr))",gap:10}}>
                    <label style={{fontSize:9,color:BRAND.sub}}>PROCESS STEP NAME<input className="inp" value={row.step} onChange={e=>updateProcessRegisterRow(index,"step",e.target.value)} placeholder="e.g. Receive customer order" style={{marginTop:5}} /></label>
                    <label style={{fontSize:9,color:BRAND.sub}}>DEPARTMENT / LANE<input className="inp" value={row.department==="Department not assigned"?"":row.department} onChange={e=>updateProcessRegisterRow(index,"department",e.target.value)} placeholder="e.g. Sales, Finance, Production" style={{marginTop:5}} /></label>
                    <label style={{fontSize:9,color:BRAND.sub}}>ACCOUNTABLE ROLE<input className="inp" value={row.owner==="Owner not assigned"?"":row.owner} onChange={e=>updateProcessRegisterRow(index,"owner",e.target.value)} placeholder="Role responsible for this step" style={{marginTop:5}} /></label>
                    <label style={{fontSize:9,color:BRAND.sub}}>SYSTEM / TOOL<input className="inp" value={row.system} onChange={e=>updateProcessRegisterRow(index,"system",e.target.value)} placeholder="ERP, spreadsheet, email, machine..." style={{marginTop:5}} /></label>
                    <label style={{fontSize:9,color:BRAND.sub}}>SERVICE LEVEL / SLA<input className="inp" value={row.sla} onChange={e=>updateProcessRegisterRow(index,"sla",e.target.value)} placeholder="Target duration or threshold" style={{marginTop:5}} /></label>
                    <label style={{fontSize:9,color:BRAND.sub}}>CURRENT REPORTED STATUS<select className="inp" value={row.status} onChange={e=>updateProcessRegisterRow(index,"status",e.target.value)} style={{marginTop:5}}>{["Not measured","Active","Waiting","Blocked","Stagnant","Rework","Complete"].map(v=><option key={v} value={v}>{v}</option>)}</select></label>
                    <label style={{fontSize:9,color:BRAND.sub}}>REPORTED EXCEPTION / BOTTLENECK<input className="inp" value={row.exception} onChange={e=>updateProcessRegisterRow(index,"exception",e.target.value)} placeholder="What gets stuck, rejected or repeated?" style={{marginTop:5}} /></label>
                  </div>
                  <details style={{marginTop:10,borderTop:"1px solid "+BRAND.border,paddingTop:9}}>
                    <summary style={{fontSize:9,color:BRAND.blueL,cursor:"pointer"}}>ADVANCED STEP DETAIL — trigger, inputs, outputs, timing, controls and KPI</summary>
                    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(190px,1fr))",gap:10,marginTop:10}}>
                      {[
                        ["trigger","TRIGGER / START CONDITION"],["input","INPUT / SOURCE RECORD"],["output","OUTPUT / DELIVERABLE"],
                        ["cycleTime","OBSERVED CYCLE TIME"],["waitTime","OBSERVED WAIT TIME"],["control","APPROVAL / CONTROL POINT"],["kpi","KPI / MEASUREMENT"]
                      ].map(([field,label])=><label key={field} style={{fontSize:9,color:BRAND.sub}}>{label}<input className="inp" value={row[field]||""} onChange={e=>updateProcessRegisterRow(index,field,e.target.value)} style={{marginTop:5}} /></label>)}
                    </div>
                  </details>
                </section>
              ))}
              {!processRegisterRows.length&&<div style={{padding:18,border:"1px dashed "+BRAND.border,borderRadius:10,color:BRAND.sub,fontSize:11,textAlign:"center"}}>No process steps added yet. Select “Add process step” to build your organisation's real workflow.</div>}
            </div>
            <details style={{marginTop:12}}>
              <summary style={{cursor:"pointer",color:BRAND.sub,fontSize:10}}>BULK IMPORT / ADVANCED REGISTER (PIPE-DELIMITED)</summary>
              <textarea className="inp" style={{minHeight:120,marginTop:8,fontFamily:"Share Tech Mono",fontSize:10}} value={formData.processRegister} onChange={e=>dispatchForm({type:"SET",key:"processRegister",value:e.target.value})} placeholder={"Step | Department | Accountable role | Trigger | Input | Output | System | SLA | Cycle time | Wait time | Status | Exception | Control / approval | KPI"} />
            </details>
            <p style={{color:BRAND.sub,fontSize:10,marginTop:7}}>Use actual process owners and evidence. Status and wait-time values are reported by the organisation until confirmed from live operational records.</p>
            <FormField label="PERFORMANCE / SERVICE METRICS" hint="Metric | Value | Unit | Period | Evidence source" col="1/-1">
              <textarea className="inp" style={{minHeight:100,marginTop:8,fontFamily:"Share Tech Mono",fontSize:11}} value={formData.processMetrics} onChange={e=>dispatchForm({type:"SET",key:"processMetrics",value:e.target.value})} placeholder={"Metric | Value | Unit | Period | Evidence source\nAverage order cycle | 3.5 | days | Last 30 days | ERP export"} />
            </FormField>
          </details>
          <details style={{marginTop:12,padding:14,border:"1px solid "+hexToRgba(BRAND.coral,.3),borderRadius:10,background:hexToRgba(BRAND.coral,.04)}}>
            <summary style={{cursor:"pointer",color:BRAND.coralL,fontFamily:"Cinzel",fontSize:11,fontWeight:700}}>SERVICE LEVELS, EXCEPTIONS, CONTROLS & SYSTEM OWNERSHIP</summary>
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(230px,1fr))",gap:14,marginTop:14}}>
              <FormField label="SERVICE TARGETS / SLAs"><textarea className="inp" value={formData.serviceTargets} onChange={e=>dispatchForm({type:"SET",key:"serviceTargets",value:e.target.value})} /></FormField>
              <FormField label="EXCEPTION / FAILURE HANDLING"><textarea className="inp" value={formData.exceptionHandling} onChange={e=>dispatchForm({type:"SET",key:"exceptionHandling",value:e.target.value})} /></FormField>
              <FormField label="APPROVALS / CONTROL POINTS"><textarea className="inp" value={formData.controlPoints} onChange={e=>dispatchForm({type:"SET",key:"controlPoints",value:e.target.value})} /></FormField>
              <FormField label="SYSTEM / DATA OWNERS"><textarea className="inp" value={formData.systemOwners} onChange={e=>dispatchForm({type:"SET",key:"systemOwners",value:e.target.value})} /></FormField>
            </div>
          </details>
          <div style={{ marginTop: 16, padding: 14, border: "1px solid " + BRAND.border, borderRadius: 10, background: BRAND.surface }}>
            <SectionHeader content="Authorised Company Signatories" />
            <p style={{ color: BRAND.sub, fontSize: 11, lineHeight: 1.5, marginBottom: 12 }}>Add each person authorised to approve this assessment or engagement. A signatory must provide a full name, role and at least one contact method before signing.</p>
            {formData.officers.map((o, i) => (
              <div key={i} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(210px,1fr))", gap: 12, padding: 12, border: "1px solid " + BRAND.border, borderRadius: 8, marginBottom: 10 }}>
                <FormField label={"SIGNATORY " + (i + 1) + " — FULL NAME"} req><input className="inp" value={o.name} onChange={e => dispatchForm({ type: "SET_O", idx: i, field: "name", value: e.target.value })} /></FormField>
                <FormField label="POSITION / AUTHORITY" req><input className="inp" value={o.role} onChange={e => dispatchForm({ type: "SET_O", idx: i, field: "role", value: e.target.value })} /></FormField>
                <FormField label="SIGNATORY EMAIL"><input className="inp" type="email" value={o.email} onChange={e => dispatchForm({ type: "SET_O", idx: i, field: "email", value: e.target.value })} /></FormField>
                <FormField label="DEPARTMENT / BUSINESS UNIT" req><input className="inp" value={o.department} onChange={e=>dispatchForm({type:"SET_O",idx:i,field:"department",value:e.target.value})} /></FormField>
                <FormField label="OFFICE / SITE"><input className="inp" value={o.office} onChange={e=>dispatchForm({type:"SET_O",idx:i,field:"office",value:e.target.value})} /></FormField>
                <FormField label="BASIS OF AUTHORITY" req><input className="inp" value={o.authorityBasis} onChange={e=>dispatchForm({type:"SET_O",idx:i,field:"authorityBasis",value:e.target.value})} placeholder="Director, owner, board resolution, delegated authority" /></FormField>
                <FormField label="SIGNATORY PHONE"><input className="inp" type="tel" value={o.phone} onChange={e => dispatchForm({ type: "SET_O", idx: i, field: "phone", value: e.target.value })} /></FormField>
                {formData.officers.length > 1 && <button className="btn-o" style={{ gridColumn: "1/-1", padding: 8 }} onClick={() => dispatchForm({ type: "REM_O", idx: i })}>REMOVE SIGNATORY</button>}
              </div>
            ))}
            <button className="btn-o" style={{ padding: "8px 12px" }} disabled={formData.officers.length>=8} onClick={()=>dispatchForm({type:"ADD_O"})}>+ ADD AUTHORISED SIGNATORY (MAX 8)</button>
          </div>
          {formError && <div style={{ color: BRAND.err, fontSize: 12, marginTop: 16 }}>{formError}</div>}
          <button className="btn-g" style={{ width: "100%", marginTop: 24 }} onClick={handleFormNext}>PROCEED TO QUOTE & SIGNATURES →</button>
        </div>
      )}
      {screen === "quote" && (
        <div style={{ maxWidth: 700, margin: "0 auto", padding: 24 }}>
          <TopBar L={<CrownLogo size={32} />} C={<div style={{ fontFamily: "Cinzel", color: BRAND.gold }}>SERVICE QUOTATION</div>} R={<button className="btn-o" style={{padding:"6px 10px"}} onClick={()=>setScreen("form")}>EDIT INTAKE</button>} />
          <div style={{ padding: 20, background: BRAND.surface, border: `1px solid ${BRAND.border}`, borderRadius: 8, marginTop: 20 }}>
            <h3 style={{ fontFamily: "Cinzel", color: BRAND.gold }}>ESTIMATED ENGAGEMENT FEE</h3>
            {activeQuote ? (
              <div style={{ fontFamily: "Rajdhani", color: BRAND.text, margin: "12px 0" }}>
                <div>Base fee: {fmt(activeQuote.baseNgn, "NGN")}</div>
                <div>Industry multiplier: ×{Number(activeQuote.multiplier).toFixed(2)}</div>
                <div>Service subtotal: {fmt(activeQuote.subtotalNgn, "NGN")}</div>
                <div>Estimated tax: {fmt(activeQuote.vatNgn ?? activeQuote.taxNgn ?? 0, "NGN")}</div>
                <p style={{ fontSize: 28, fontFamily: "Cinzel", color: BRAND.goldL, margin: "12px 0" }}>{fmt(activeQuote.totalNgn, "NGN")}</p>
                <small style={{ color: BRAND.sub }}>{activeQuote.taxNote} Quote version {activeQuote.version} · NGN only.</small>
              </div>
            ) : <p style={{ color: BRAND.warn }}>Server quote is not available. Return and retry; no quote can be accepted.</p>}
            <button className="btn-g" style={{ width: "100%" }} disabled={!activeQuote} onClick={handleQuoteConfirm}>ACCEPT QUOTE & PROCEED →</button>
          </div>
        </div>
      )}

      {screen === "sigs" && (
        <div style={{ maxWidth: 650, margin: "0 auto", padding: 24 }}>
          <TopBar L={<CrownLogo size={32} />} C={<div style={{ fontFamily: "Cinzel", color: BRAND.gold }}>DIGITAL SIGNATURES</div>} R={<button className="btn-o" style={{padding:"6px 10px"}} onClick={()=>setScreen("quote")}>BACK TO QUOTE</button>} />
          <p style={{ color: BRAND.sub, fontSize: 11, lineHeight: 1.55, marginTop: 16 }}>Each listed authorised officer must sign. The captured PNG is submitted with your consent and retained on the canonical case record if server storage succeeds; it is client-submitted evidence, not independent identity verification.</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 16, marginTop: 20 }}>
            {signatures.map((s, i) => (
              <SignaturePad key={i} label={s.name || `Officer ${i + 1}`} role={s.role || "Authorised Signatory"} department={formData.officers[i]?.department} office={formData.officers[i]?.office} saved={s.sig} onSave={(sig,proof={})=>setSignatures(previous=>previous.map((item,index)=>index===i?{...item,sig,typedName:proof.typedName||"",declared:Boolean(proof.declaration),clientSignedAt:proof.clientSignedAt||null}:item))} />
            ))}
            <button className="btn-g" onClick={handleSigsComplete} disabled={!signatures.every(s => s.sig)}>CONFIRM SIGNATURES →</button>
          </div>
        </div>
      )}

      {screen === "consent" && (
        <div style={{ maxWidth: 760, margin: "0 auto", padding: 24 }}>
          <TopBar L={<CrownLogo size={32} />} C={<div style={{ fontFamily: "Cinzel", color: BRAND.gold }}>TERMS, AUTHORISATION & CONSENT</div>} R={<button className="btn-o" style={{padding:"6px 10px"}} onClick={()=>setScreen("sigs")}>BACK TO SIGNATURES</button>} />
          <div style={{ padding: 20, background: BRAND.surface, border: "1px solid " + BRAND.border, borderRadius: 8, marginTop: 20, fontSize: 12, lineHeight: 1.7 }}>
            <div style={{padding:14,borderRadius:10,border:"1px solid "+BRAND.border,background:hexToRgba(BRAND.blue,.05),marginBottom:16}}>
              <div style={{color:BRAND.gold,fontFamily:"Cinzel",fontSize:12,marginBottom:7}}>ORGANISATION DECLARATION</div>
              <p>You confirm that you have authority to submit this information. Signatory roles and authority basis remain client assertions until independently checked.</p>
              <p style={{color:BRAND.warn,marginTop:8}}>The server timestamps and hashes received signature images. These are client-submitted assertions—not independent identity verification, a qualified trust-service signature, a witnessed signature or proof of corporate authority.</p>
            </div>
            <div style={{display:"grid",gap:12}}>
              <label style={{display:"flex",gap:10,padding:12,border:"1px solid "+BRAND.border,borderRadius:8}}><input type="checkbox" checked={formData.publicAnalysisConsent} onChange={e=>dispatchForm({type:"SET",key:"publicAnalysisConsent",value:e.target.checked})} style={{marginTop:3,accentColor:BRAND.gold}}/><span><strong>Business assessment processing — required</strong><br/>I authorise ADE to process the information supplied for this PROCARTA assessment and generate its case analysis.</span></label>
              <label style={{display:"flex",gap:10,padding:12,border:"1px solid "+BRAND.border,borderRadius:8}}><input type="checkbox" checked={formData.recordRetentionConsent} onChange={e=>dispatchForm({type:"SET",key:"recordRetentionConsent",value:e.target.checked})} style={{marginTop:3,accentColor:BRAND.gold}}/><span><strong>Case-record retention — required for this service</strong><br/>I understand ADE retains assessment and signature receipt evidence for service administration and audit under applicable retention controls.</span></label>
              <label style={{display:"flex",gap:10,padding:12,border:"1px solid "+BRAND.border,borderRadius:8}}><input type="checkbox" checked={formData.serviceContactConsent} onChange={e=>dispatchForm({type:"SET",key:"serviceContactConsent",value:e.target.checked})} style={{marginTop:3,accentColor:BRAND.gold}}/><span><strong>Service-related contact — required</strong><br/>I authorise ADE to contact named organisational contacts about this assessment, clarification, quotation and service delivery. This is not marketing consent.</span></label>
              <label style={{display:"flex",gap:10,padding:12,border:"1px dashed "+BRAND.border,borderRadius:8}}><input type="checkbox" checked={formData.connectedSystemsConsent} onChange={e=>dispatchForm({type:"SET",key:"connectedSystemsConsent",value:e.target.checked})} style={{marginTop:3,accentColor:BRAND.gold}}/><span><strong>Future systems review — optional</strong><br/>This does not authorise login, credential collection, data access, integration, automation or external-system changes.</span></label>
            </div>
            {consentError && <div style={{ color: BRAND.err, fontSize: 12, marginBottom: 12 }}>{consentError}</div>}
            <button className="btn-g" style={{ width: "100%" }} onClick={handleConsentComplete}>SUBMIT AUTHORISED ASSESSMENT & GENERATE WORKFLOW MAPS →</button>
          </div>
        </div>
      )}
      {screen === "processing" && (
        <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
          <CrownLogo size={80} />
          <p style={{ fontFamily: "Cinzel", color: BRAND.gold, marginTop: 20 }}>SUBMITTING ASSESSMENT & BUILDING EVIDENCE MAPS...</p>
        </div>
      )}

      {screen === "maps" && (
        <div style={{ maxWidth: 1100, margin: "0 auto", padding: 24 }}>
          <TopBar L={<CrownLogo size={32} />} C={<div style={{ fontFamily: "Cinzel", color: BRAND.gold }}>PROCARTA PROCESS INTELLIGENCE WORKSPACE</div>} R={paymentAvailable ? <button className="btn-g" style={{ padding: "6px 16px" }} onClick={() => setShowPayment(true)}>PAYMENT OPTIONS</button> : null} />
          <p style={{ margin: "16px 0", color: BRAND.sub, fontFamily: "Rajdhani" }}>{analysisText}</p>
          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(145px,1fr))",gap:10,marginBottom:16}}>
            {[["PROCESS STEPS",parseProcartaProcessRegister(formData.processRegister).length],["DEPARTMENTS",new Set(parseProcartaProcessRegister(formData.processRegister).map(r=>r.department)).size],["REPORTED EXCEPTIONS",parseProcartaProcessRegister(formData.processRegister).filter(r=>r.exception).length],["PERFORMANCE METRICS",parseProcartaMetrics(formData.processMetrics).length]].map(([label,value])=><div key={label} style={{padding:12,borderRadius:10,border:"1px solid "+BRAND.border,background:"linear-gradient(145deg,"+hexToRgba(BRAND.blue,.17)+","+hexToRgba(BRAND.purple,.1)+")"}}><div style={{fontSize:9,color:BRAND.sub}}>{label}</div><div style={{fontSize:25,color:BRAND.text,fontFamily:"Rajdhani",fontWeight:700}}>{value}</div></div>)}
          </div>
          <div style={{overflowX:"auto",border:"1px solid "+BRAND.border,borderRadius:10,marginBottom:18}}><table style={{width:"100%",minWidth:650,borderCollapse:"collapse",fontSize:10}}>
            <thead><tr>{["STEP","DEPARTMENT","ACCOUNTABLE ROLE","SLA","SYSTEM","STATUS","EXCEPTION"].map(v=><th key={v} style={{textAlign:"left",padding:9,color:BRAND.blueL,borderBottom:"1px solid "+BRAND.border}}>{v}</th>)}</tr></thead>
            <tbody>{parseProcartaProcessRegister(formData.processRegister).map(r=><tr key={r.index}>{[r.step,r.department,r.owner,r.sla||"—",r.system||"—",r.status,r.exception||"—"].map((v,i)=><td key={i} style={{padding:9,color:i===5&&/BLOCK|WAIT|STALL|STAGNANT|OVERDUE|REWORK|IDLE|BACKLOG/i.test(v)?BRAND.coralL:BRAND.text,borderBottom:"1px solid "+BRAND.border}}>{v}</td>)}</tr>)}
            {!parseProcartaProcessRegister(formData.processRegister).length&&<tr><td colSpan={7} style={{padding:12,color:BRAND.sub}}>No structured register supplied; this remains a high-level discovery draft.</td></tr>}</tbody>
          </table></div>
          {(caseId || projectionNotice) && (
            <div style={{ margin: "0 0 16px 0", padding: 12, background: hexToRgba(BRAND.blue, 0.08), border: `1px solid ${hexToRgba(BRAND.blue, 0.3)}`, borderRadius: 8, fontFamily: "Share Tech Mono", fontSize: 11, color: BRAND.text }}>
              {caseId && <div>CASE ID: <strong style={{ color: BRAND.gold }}>{caseId}</strong> (canonical — retrieve via GET /api/v1/cases/{caseId})</div>}
              {projectionNotice && <div style={{ marginTop: 6, color: BRAND.sub }}>{projectionNotice}</div>}
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,420px),1fr))", gap: 20 }}>
            {mapsData.map(map => (
              <div key={map.id} style={{ minWidth: 0, background: BRAND.surface, border: `1px solid ${BRAND.border}`, borderRadius: 8, padding: 16, cursor: "pointer" }} onClick={() => { setSelectedMap(map); setScreen("detail"); }}>
                <div style={{maxWidth:"100%",overflowX:"auto"}}><AnimatedSwimLaneMap mapData={map} width={Math.max(480,Math.min(1200,180+map.nodes.length*58))} isPreview={true}/></div>
                <span style={{fontSize:9,color:BRAND.blueL,border:"1px solid "+hexToRgba(BRAND.blueL,.4),padding:"4px 7px",borderRadius:18}}>{map.evidenceGrade||"EVIDENCE-INFORMED"} · {map.nodes.length} ELEMENTS</span>
                <h4 style={{fontFamily:"Cinzel",color:BRAND.gold,marginTop:10}}>{map.name}</h4><p style={{fontSize:11,color:BRAND.sub,lineHeight:1.55}}>{map.tagline}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {screen === "detail" && selectedMap && (
        <div style={{ padding: 24 }}>
          <TopBar L={<button className="btn-o" style={{ padding: "4px 12px" }} onClick={() => setScreen("maps")}>← GALLERY</button>} C={<div style={{ fontFamily: "Cinzel", color: BRAND.gold }}>{selectedMap.name}</div>} />
          <div style={{ marginTop: 20, display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: 20 }}>
            <div style={{ flex: "1 1 560px", minWidth: 0, maxWidth: "100%", overflowX: "auto", background: BRAND.surface, border: `1px solid ${BRAND.border}`, borderRadius: 8, padding: 16 }}>
              <AnimatedSwimLaneMap mapData={selectedMap} width={Math.max(1000,Math.min(2400,220+selectedMap.nodes.length*118))} isPreview={false} />
            </div>
            <div style={{ flex: "1 1 280px", width: "min(100%,360px)", minWidth: 0, background: BRAND.surface, border: `1px solid ${BRAND.border}`, borderRadius: 8, padding: 16 }}>
              <h4 style={{ fontFamily: "Cinzel", color: BRAND.gold, marginBottom: 12 }}>EXECUTIVE REPORT</h4>
              {selectedMap.report_sections?.map((sec, i) => (
                <div key={i} style={{ marginBottom: 12 }}>
                  <div style={{ fontSize: 10, fontFamily: "Cinzel", color: BRAND.blueL }}>{sec.title}</div>
                  <div style={{ fontSize: 11, color: BRAND.sub, marginTop: 4 }}>{sec.content}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showPayment && (
        <PaymentModal amount={activeQuote?.totalNgn} companyName={formData.companyName} email={formData.companyEmail} quoteReference={pendingQuoteReference} onClose={() => setShowPayment(false)} />
      )}
    </div>
  );
}
