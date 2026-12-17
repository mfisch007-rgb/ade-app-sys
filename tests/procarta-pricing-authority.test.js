import test from "node:test";
import assert from "node:assert/strict";
import {calculateProcartaQuote,quoteAcceptanceMatches,PROCARTA_PRICING_DEFAULTS,PROCARTA_INDUSTRY_MULTIPLIERS} from "../src/procarta/ProcartaPricing.js";
test("preserves historical service tiers",()=>{assert.equal(PROCARTA_PRICING_DEFAULTS.maps.enterprise,2000000);assert.equal(PROCARTA_PRICING_DEFAULTS.retainerMo.micro,20000);});
test("calculates authoritative NGN quote with industry multiplier and VAT",()=>{const q=calculateProcartaQuote({service:"maps",staffCount:"Small (21–100)",industry:"Technology / Software"});assert.equal(q.baseNgn,150000);assert.equal(q.subtotalNgn,195000);assert.equal(q.vatNgn,14625);assert.equal(q.totalNgn,209625);});
test("does not apply VAT when explicitly non-taxable",()=>{const q=calculateProcartaQuote({service:"diagnostic",staffCount:"Micro (1–5)",industry:"Legal / Law Firm",taxable:false});assert.equal(q.vatNgn,0);assert.equal(q.totalNgn,q.subtotalNgn);});
test("rejects unknown tier, industry and service",()=>{for(const x of [{service:"maps",staffCount:"unknown",industry:"Insurance"},{service:"maps",staffCount:"Small (21–100)",industry:"unknown"},{service:"unknown",staffCount:"Small (21–100)",industry:"Insurance"}])assert.throws(()=>calculateProcartaQuote(x),/PROCARTA_/);});
test("all historic multipliers are bounded",()=>{assert.equal(Object.keys(PROCARTA_INDUSTRY_MULTIPLIERS).length,10);for(const m of Object.values(PROCARTA_INDUSTRY_MULTIPLIERS))assert.ok(m>=1&&m<=2);});

test("quote acceptance is bound to the exact server pricing version and total",()=>{const q=calculateProcartaQuote({service:"maps",staffCount:"Small (21–100)",industry:"Technology / Software",pricingVersion:"FOUNDER_RULESET_7"});assert.equal(quoteAcceptanceMatches(q,q.totalNgn,"FOUNDER_RULESET_7"),true);assert.equal(quoteAcceptanceMatches(q,q.totalNgn,"STALE_VERSION"),false);assert.equal(quoteAcceptanceMatches(q,q.totalNgn-1000,"FOUNDER_RULESET_7"),false);});
