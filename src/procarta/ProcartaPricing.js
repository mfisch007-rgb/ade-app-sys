export const PROCARTA_PRICING_VERSION = "2026-12-17.1";
export const PROCARTA_VAT_RATE = 0.075;
export const PROCARTA_PRICING_DEFAULTS = Object.freeze({
 diagnostic:{micro:15000,startup:35000,small:75000,medium:150000,large:350000,enterprise:700000},
 maps:{micro:25000,startup:65000,small:150000,medium:350000,large:800000,enterprise:2000000},
 flawAnalysis:{micro:20000,startup:50000,small:100000,medium:250000,large:600000,enterprise:1500000},
 automation:{micro:30000,startup:85000,small:200000,medium:500000,large:1200000,enterprise:3000000},
 retainerMo:{micro:20000,startup:45000,small:100000,medium:220000,large:500000,enterprise:1200000}
});
export const PROCARTA_SCALE_MAP = Object.freeze({
 "Micro (1–5)":"micro","Startup (6–20)":"startup","Small (21–100)":"small",
 "Medium (101–500)":"medium","Large (501–2,000)":"large","Enterprise (2,000+)":"enterprise"
});
export const PROCARTA_INDUSTRY_MULTIPLIERS = Object.freeze({
 "Technology / Software":1.30,"Finance / Banking / Fintech":1.40,"Healthcare / Pharma":1.35,
 "Government / Public Sector":1.50,"Manufacturing / Industrial":1.25,"Oil & Gas":1.45,
 "Logistics / Supply Chain":1.20,"Legal / Law Firm":1.30,"Insurance":1.30,"Energy / Utilities":1.35
});
const roundNgn = n => Math.round(n / 1000) * 1000;
export function calculateProcartaQuote({service="maps",staffCount,industry,taxable=true,pricing=PROCARTA_PRICING_DEFAULTS,multipliers=PROCARTA_INDUSTRY_MULTIPLIERS}={}) {
 const tier=PROCARTA_SCALE_MAP[String(staffCount||"")];
 if(!tier) { const e=new Error("PROCARTA_BUSINESS_TIER_INVALID"); e.code=e.message; throw e; }
 if(!Object.hasOwn(PROCARTA_INDUSTRY_MULTIPLIERS,industry) || !Number.isFinite(Number(multipliers?.[industry])) || Number(multipliers[industry]) < 1 || Number(multipliers[industry]) > 3) { const e=new Error("PROCARTA_INDUSTRY_INVALID"); e.code=e.message; throw e; }
 if(!Object.hasOwn(PROCARTA_PRICING_DEFAULTS,service)) { const e=new Error("PROCARTA_SERVICE_INVALID"); e.code=e.message; throw e; }
 const baseNgn=Number(pricing?.[service]?.[tier]);
 if(!Number.isSafeInteger(baseNgn)||baseNgn<=0) { const e=new Error("PROCARTA_PRICING_RULE_INVALID"); e.code=e.message; throw e; }
 const multiplier=Number(multipliers[industry]);
 const subtotalNgn=roundNgn(baseNgn*multiplier);
 const vatApplicable=taxable!==false;
 const vatNgn=vatApplicable?Math.round(subtotalNgn*PROCARTA_VAT_RATE):0;
 return Object.freeze({version:PROCARTA_PRICING_VERSION,currency:"NGN",service,tier,industry,baseNgn,multiplier,subtotalNgn,vatApplicable,vatRate:vatApplicable?PROCARTA_VAT_RATE:0,vatNgn,totalNgn:subtotalNgn+vatNgn,taxNote:vatApplicable?"VAT estimated at 7.5%; confirm statutory tax treatment before invoicing.":"VAT not applied; authorised tax treatment must be retained with the invoice."});
}
