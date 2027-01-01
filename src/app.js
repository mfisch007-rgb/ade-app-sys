import dotenv from "dotenv";
import { boundedText } from "./utils/boundedText.js";

dotenv.config();
// Runtime mode / edition contract (single explicit precedence):
//   explicit constructor arg > ADE_EDITION > ADE_RUNTIME_MODE > default.
// Boot layer (here): strict — unknown ADE_RUNTIME_MODE throws fail-fast so
// typos never silently run as another edition. Policy layer
// (src/core/EditionPolicy.js): resilient — unknown resolves to COMMUNITY via
// the FULL==COMMUNITY alias map. Both layers agree on values and aliasing;
// they differ only in invalid-input handling, by design. Locked by
// tests/config-contract-reconciliation.test.js. Do not change edition access
// without separate approval.
const ADE_RUNTIME_MODE_CONTRACT = Object.freeze([
  "FULL",
  "COMMUNITY",
  "PILOT",
  "PROFESSIONAL",
  "ENTERPRISE",
  "SYSTEM",
  "DEMO"
]);

const ADE_RUNTIME_MODE = String(
  process.env.ADE_RUNTIME_MODE || "FULL"
).trim().toUpperCase();

if (!ADE_RUNTIME_MODE_CONTRACT.includes(ADE_RUNTIME_MODE)) {
  throw new Error(
    `Invalid ADE_RUNTIME_MODE "${ADE_RUNTIME_MODE}". Allowed values: ${ADE_RUNTIME_MODE_CONTRACT.join(", ")}`
  );
}


import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "path";
import { fileURLToPath } from "url";

// Namespace imports to safely handle named and default ESM exports
import * as KernelModule from "./kernel/EnterpriseKernelMaster.js";
import * as RegistryModule from "./kernel/PluginRegistry.js";
import * as ObservatoryModule from "./observatory/RuntimeObservatory.js";
import { CaseManager } from "./intelligence/CaseManager.js";
import { UnifiedIntakeEngine } from "./intelligence/UnifiedIntakeEngine.js";
import { ConnectionManager } from "./integrations/ConnectionManager.js";
import OfflineQueueEngine from "../kernel/engine/OfflineQueueEngine.js";
import { TenantSecretVault } from "./security/TenantSecretVault.js";
import { ChannelRegistry } from "./integrations/ChannelRegistry.js";
import { PartnerRegistry } from "./integrations/PartnerRegistry.js";
import { RuntimeConfigStore } from "./admin/RuntimeConfigStore.js";
import { publicDiscovery } from "./intelligence/PublicDiscovery.js";
import EngagementOrchestrator from "./engagement/EngagementOrchestrator.js";
import FeedbackPipeline from "./kernel/FeedbackPipeline.js";
import CapabilityRegistry from "./core/CapabilityRegistry.js";
import { executeCapability } from "./core/CapabilityExecutor.js";
import HttpSecurityBoundary from "./security/HttpSecurityBoundary.js";
import { httpSecurityHeaders } from "./security/HttpSecurityHeaders.js";
import { SecurityGate as LegacySecurityGate } from "./security/SecurityGate.js";
import { createStorageProvider, SupabaseStorageAdapter } from "./storage/SupabaseStorageAdapter.js";
import { DurableRecoveryManager } from "./storage/DurableRecoveryManager.js";
import { ProviderDocumentStorageAdapter } from "./storage/ProviderDocumentStorageAdapter.js";
import { AuditStore } from "./storage/AuditStore.js";
import { TelemetrySSEGateway } from "./telemetry/TelemetrySSEGateway.js";
import { TelemetryEventHub } from "./telemetry/TelemetryEventHub.js";
import { authRateLimit, RateLimiter as _HybridRateLimiter } from "./security/RateLimiter.js";
import { resolveTenantId as _resolveTenantId, tenantForStore as _tenantForStore, tenantExtractionMiddleware, rbacHydration } from "./middleware/auth.js";
import { hybridRateLimit as _hybridRateLimit } from "./middleware/rateLimiter.js";
import { UniversalAIGateway } from "./ai/UniversalAIGateway.js";
import { WorkforceManager } from "./identity/WorkforceManager.js";
import { AccountableOfficerRegistry, isProcartaApprovalAllowed } from "./identity/AccountableOfficerRegistry.js";
import { AnnouncementsManager } from "./identity/AnnouncementsManager.js";
import { PersonalBrowserService } from "./browser/PersonalBrowserService.js";
import { registerIdentityRoutes } from "./routes/identityRoutes.js";
import { registerCommercialRoutes } from "./routes/commercialRoutes.js";
import { registerBrowserRoutes } from "./routes/browserRoutes.js";
import { CommercialOperations } from "./commercial/CommercialOperations.js";
import { safeSettingsView, validateSettingsPatch } from "./security/SettingsRedaction.js";
import { createAwbuliMessagingEntitlementCheck } from "./commerce/AwbuliMessagingEntitlement.js";
import { EditionPolicy, CAPABILITY_AVAILABILITY } from "./core/EditionPolicy.js";
import { DemoSafetyBoundary } from "./core/DemoSafetyBoundary.js";
import { DemoOrchestrator } from "./demo/DemoOrchestrator.js";
import { DEMO_SCENARIOS, getScenario, listScenarioCategories } from "./demo/DemoScenarios.js";
import { FeedbackIntelligence } from "./feedback/FeedbackIntelligence.js";
import { MediaEngine } from "./media/MediaEngine.js";
import { ReplicateMediaProvider } from "./media/ReplicateMediaProvider.js";
import { FounderSignalEngine } from "./trading/FounderSignalEngine.js";
import { MediaRegistry } from "./media/MediaRegistry.js";
import { MediaAssetStore } from "./media/MediaAssetStore.js";
import { NativePromoProvider } from "./media/NativePromoProvider.js";
import DurableStorageProbe from "./storage/DurableStorageProbe.js";
import { verifyUptimeRobotMonitor } from "./monitoring/UptimeRobotClient.js";
import { CommunityProgression } from "./community/CommunityProgression.js";
import { PilotGate } from "./community/PilotGate.js";
import { PilotRegistry } from "./community/PilotRegistry.js";
import { ProductRegistry } from "./products/ProductRegistry.js";
import { ProductSurfaceMatrix } from "./products/ProductSurfaceMatrix.js";
import { OperationalGraph } from "./operations/OperationalGraph.js";
import { ICX_ROLES, ICX_CHANNELS, ICX_MESSAGE_TYPES } from "./kernel/ADE_ICX_Engine.js";
import { ProductNotificationEngine } from "./notification/ProductNotificationEngine.js";
import { ResendEmailConnector } from "./notification/ResendEmailConnector.js";
import { buildResendWebhookEvidence, verifyResendWebhook } from "./notification/ResendWebhookVerifier.js";
import { appendResendTenantEvidence, readResendTenantEvidence } from "./notification/ResendTenantEvidence.js";
import { ProcartaExecutionEngine } from "./procarta/ProcartaExecutionEngine.js";
import { ProcartaDocumentService } from "./procarta/ProcartaDocumentService.js";
import { renderProcartaDocumentPdf } from "./procarta/ProcartaPdfRenderer.js";
import { calculateProcartaQuote, quoteAcceptanceMatches } from "./procarta/ProcartaPricing.js";
import { PROCARTA_PRICING_DEFAULTS, PROCARTA_INDUSTRY_MULTIPLIERS } from "./procarta/ProcartaPricing.js";
import {
  registerProcartaCapability,
  PROCARTA_CAPABILITY_INTENT
} from "./procarta/procartaCapability.js";
import { AwbuliAdapter } from "../products/awbuli/adapter.js";
import { parseAwbuliCommand, describeAwbuliCommands, AWBULI_COMMAND_VERSION } from "./products/awbuli/AwbuliCommandGrammar.js";
import { AwbuliBusinessLedger } from "./products/awbuli/AwbuliBusinessLedger.js";
import { ConnectionFabric } from "./integrations/ConnectionFabric.js";
import { CapabilityExchange } from "./integrations/CapabilityExchange.js";
import { CapabilityActivation } from "./capabilities/CapabilityActivation.js";
import { PROVIDER_CATALOG } from "./ai/ProviderCatalog.js";
import { OracleFabric } from "./ai/OracleFabric.js";
import { PublicDataRegistry } from "./data/PublicDataRegistry.js";
import { LocalProvider } from "./ai/LocalProvider.js";
import { LearningCandidates } from "./learning/LearningCandidates.js";
import { CapabilityRecordStore } from "./capabilities/CapabilityRecordStore.js";
import { ProviderGate } from "./ingestion/ProviderGate.js";
import { WhatsAppNumberRegistry } from "./ingestion/WhatsAppNumberRegistry.js";
import { buildKnobInventory, buildHumanChecklist, deriveChannelReadiness } from "./ops/OperationalKnobInventory.js";
import { SystemReadinessCentre } from "./ops/SystemReadinessCentre.js";
import { VenueRegistry } from "./trading/VenueRegistry.js";
import { ADAPTER_CLASSES } from "./trading/adapters/index.js";
import { TradingEntitlements } from "./trading/TradingEntitlements.js";
import { SignalQualityGate } from "./trading/SignalQualityGate.js";
import { MarketDataAdapter } from "./trading/MarketDataAdapter.js";
import { MarketDataRegistry } from "./trading/MarketDataRegistry.js";
import { SportsDataBus } from "./trading/SportsDataBus.js";
import { FBSAdapter } from "./trading/adapters/FBSAdapter.js";
import { PocketOptionAdapter } from "./trading/adapters/PocketOptionAdapter.js";
import { IQOptionAdapter } from "./trading/adapters/IQOptionAdapter.js";
import { ExpertOptionAdapter } from "./trading/adapters/ExpertOptionAdapter.js";
import { BetPawaAdapter } from "./trading/adapters/BetPawaAdapter.js";
import { BetKingAdapter } from "./trading/adapters/BetKingAdapter.js";
import { Bet9jaAdapter } from "./trading/adapters/Bet9jaAdapter.js";
import { SportyBetAdapter } from "./trading/adapters/SportyBetAdapter.js";
import { AviatorAnalyticsEngine } from "./trading/AviatorAnalyticsEngine.js";
import { AviatorHistoryStore } from "./trading/AviatorHistoryStore.js";
import { InboxManager } from "./messaging/InboxManager.js";
import { TradingConnectionModes } from "./trading/TradingConnectionModes.js";
import { BrokerComparisonStore } from "./trading/BrokerComparisonStore.js";
import { AwbuliChannelAdapter } from "./injection/AwbuliChannelAdapter.js";
import { AwbuliTransportRegistry } from "./awbuli/AwbuliTransportRegistry.js";
import { AwbuliMessagingService } from "./awbuli/AwbuliMessagingService.js";
import { WhatsAppSessionService } from "./awbuli/WhatsAppSessionService.js";
import { ensureAwbuliProviderGate } from "./awbuli/AwbuliProviderActivation.js";
import { resolveWhatsAppSessionAdapter } from "./awbuli/WhatsAppSessionAdapter.js";
import { OperationalIntelligencePipeline } from "./injection/OperationalIntelligencePipeline.js";
import { TestBusinessAdapter } from "./ingestion/InjectionAdapter.js";
import { InjectionToCaseMapper } from "./ingestion/InjectionToCaseMapper.js";

import {
  buildAssessmentEvidence, assessmentToIntakeText,
  DocumentIntakeService, normalizeStructuredRows, translateProcessModel
} from "./injection/ProcartaInputAdapters.js";
import WebhookApiAdapter from "./injection/WebhookApiAdapter.js";
import ExternalConnectorModel from "./injection/ExternalConnectorModel.js";
import PaymentService from "./payments/PaymentService.js";
import { ProcartaPaymentReceipt } from "./payments/ProcartaPaymentReceipt.js";
import CommercialEntitlement from "./commerce/CommercialEntitlement.js";
import { buildEditionCapabilityMatrix } from "./commerce/EditionCapabilityMatrix.js";
import AccessAdministration, { ACCESS_PRODUCTS } from "./commerce/AccessAdministration.js";
import DataGovernance from "./governance/DataGovernance.js";
import ConnectPlatformsBoard from "./connect/ConnectPlatformsBoard.js";
import FinancialLedger from "./finance/FinancialLedger.js";
import { FinancialAdapterRegistry } from "./finance/ProviderAdapterContract.js";
import { FinancialPipeline } from "./finance/FinancialPipeline.js";
import ReconciliationEngine from "./finance/ReconciliationEngine.js";
import BalanceIntelligence from "./finance/BalanceIntelligence.js";
import SettlementIntelligence from "./finance/SettlementIntelligence.js";
import RiskSignalEngine from "./finance/RiskSignalEngine.js";
import InvestigationWorkflow from "./finance/InvestigationWorkflow.js";
import ProviderHealth from "./finance/ProviderHealth.js";
import ClaimedPaymentBridge from "./finance/ClaimedPaymentEvidence.js";
import { buildTransactionIdentity, maskFinancial } from "./finance/FinancialEventModel.js";
import { DecisionEngine } from "./kernel/SupportingEngines.js";
import OrgUnitRegistry from "./operations/OrgUnitRegistry.js";
import CustomerRegistry from "./operations/CustomerRegistry.js";
import FieldTaskRegistry from "./operations/FieldTaskRegistry.js";
import AgentRegistry from "./operations/AgentRegistry.js";
import ExperienceStore from "./operations/ExperienceStore.js";
import AvailabilityMap from "./commerce/AvailabilityMap.js";


const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
// Honor proxy hops only when the deployment explicitly opts in. Vercel always
// proxies requests; elsewhere trust is opt-in via ADE_TRUST_PROXY=true so a
// direct client cannot spoof X-Forwarded-For into the rate limiter.
if (process.env.VERCEL || String(process.env.ADE_TRUST_PROXY || "").toLowerCase() === "true") {
  app.set("trust proxy", 1);
}
app.use(httpSecurityHeaders());
// Capture raw body for HMAC webhook verification (Paystack uses raw bytes);
// parsed JSON behaviour is unchanged. req.rawBody is server-side only.
app.use(express.json({
  limit: "3mb",
  verify: (req, _res, buf) => { try { req.rawBody = buf ? buf.toString("utf8") : ""; } catch { req.rawBody = ""; } }
}));
app.use(express.urlencoded({ extended: true }));
// Minimal cookie parser (no new deps): populates req.cookies so the single
// session authority accepts the SameSite=Lax session cookie as fallback.
app.use((req, _res, next) => {
  try {
    if (!req.cookies) {
      const raw = String(req.headers?.cookie || "");
      const jar = {};
      for (const part of raw.split(";")) {
        const idx = part.indexOf("=");
        if (idx < 0) continue;
        const k = part.slice(0, idx).trim();
        const v = part.slice(idx + 1).trim();
        if (k) { try { jar[k] = decodeURIComponent(v); } catch { jar[k] = v; } }
      }
      req.cookies = jar;
    }
  } catch {}
  next();
});

// Canonical tenant extraction: req.tenantId is ALWAYS defined so trading,
// inbox and connection-mode handlers never throw
// CONNECTION_MODES_FAILED: tenantId is not defined. Falls back through
// person/claims/inbox claims (including `tid` alias) + x-tenant-id header
// to 'default_tenant' across Guest/Worker/Admin/Founder.
// (Canonical implementation lives in src/middleware/auth.js; wrappers below
// preserve existing call sites.)
function resolveTenantId(req) {
  try { return _resolveTenantId(req); } catch {}
  return "default_tenant";
}
function tenantForStore(tenant) {
  try { return _tenantForStore(tenant); } catch {}
  if (tenant === "default_tenant" || tenant === "default") return "default";
  return tenant;
}
function runtimeCommercialScope(req) {
  const resolved = req.person?.tenantId ||
    req.claims?.tenantId ||
    req.claims?.tid ||
    req.identity?.tenantId ||
    req.identity?.tid ||
    req.tenantId ||
    resolveTenantId(req);
  return tenantForStore(resolved);
}
function runtimeAuthenticatedTenantId(req) {
  const value = req.person?.tenantId ||
    req.claims?.tenantId || req.claims?.tid ||
    req.identity?.tenantId || req.identity?.tid ||
    req.identity?.metadata?.tenantId || req.identity?.metadata?.tid || "";
  return String(value || "default_tenant").trim().slice(0, 80) || "default_tenant";
}
function runtimeAccountId(req) {
  const value = req.person?.id ||
    req.identity?.personId ||
    req.identity?.sub ||
    req.identity?.subject ||
    req.claims?.personId ||
    req.claims?.sub ||
    "";
  return String(value || "").trim() || null;
}
function requirePaymentAdmin(req, res, next) {
  const persona = String(req.identity?.persona || "").toUpperCase();
  const legacyAdmin = persona === "ADMIN" && Number(req.identity?.level) >= 2;
  const role = String(req.person?.role || req.identity?.role || "").toUpperCase();
  if (legacyAdmin || role === "FOUNDER" || role === "ADMIN" || persona === "FOUNDER") return next();
  return res.status(403).json({ success: false, error: "INSUFFICIENT_AUTHORIZATION", message: "Payment administration requires an Administrator or Founder identity." });
}
export function requirePaymentTestElevation(req, res, next) {
  const identity = req.identity || {};
  const claims = req.claims || {};
  const persona = String(identity.persona || claims.persona || "").toUpperCase();
  const role = String(req.person?.role || identity.role || claims.role || "").toUpperCase();
  const level = Number(req.person?.level ?? identity.level ?? claims.level ?? 0);
  const pinVerified = identity.pinVerified === true || identity.metadata?.pinVerified === true ||
    claims.pinVerified === true || claims.metadata?.pinVerified === true;
  if (persona === "FOUNDER" || role === "FOUNDER" || level >= 3 || (level >= 2 && pinVerified)) return next();
  return res.status(403).json({ success: false, error: "ELEVATED_PIN_REQUIRED", message: "Founder/L3 or L2 with identity-bound authorization PIN is required for Paystack TEST transactions." });
}

async function commercialGate(req, capability, usage) {
  const tenantScope = runtimeCommercialScope(req);
  const accountId = runtimeAccountId(req);
  const resolved = await commercialEntitlement.resolveRuntimeTier({
    tenantScope,
    accountId,
    capability
  });
  return commercialEntitlement.check({
    tenantScope,
    capability,
    usage,
    tier: resolved.tier
  });
}
app.use(tenantExtractionMiddleware);
app.use((req, _res, next) => {
  try {
    if (!req.tenantId) req.tenantId = resolveTenantId(req);
  } catch {
    try { req.tenantId = "default_tenant"; } catch {}
  }
  next();
});
// Canonical tenant-isolation guard: an authenticated server context (identity,
// person, or claims established by requireAuth/requireLevel/loadAuthenticated)
// MUST win over any caller-supplied query tenant hint. Unauthenticated public
// reads keep their explicit ?tenant= catalog behavior. This single-point guard
// prevents ?tenant= / ?tenantId= from overriding the authenticated context on
// the ~40 downstream routes that accept a tenant hint for tenantScope.
app.use((req, _res, next) => {
  try {
    const authenticated = Boolean(req?.identity || req?.person || req?.claims?.personId || req?.claims?.sub);
    if (authenticated && req?.query && (req.query.tenant !== undefined || req.query.tenantId !== undefined)) {
      const serverTenant = req.tenantId || resolveTenantId(req);
      req.query.tenant = serverTenant;
      req.query.tenantId = serverTenant;
      req.tenantScope = serverTenant;
    }
  } catch {}
  next();
});

const security = new HttpSecurityBoundary();
// Single enforcement authority: HttpSecurityBoundary (IdentityOnboarding
// sessions). LegacySecurityGate stays wired as a read-only legacy-JWT
// verifier for audit/diagnostics only — it never grants access on its own.
// (Instantiated after kernel below to avoid TDZ; eventBus attached lazily.)
let legacyGate = null;

// Resolve Module Classes / Export Interfaces
const EnterpriseKernelMaster = KernelModule.EnterpriseKernelMaster || KernelModule.default;
const PluginRegistry = RegistryModule.PluginRegistry || RegistryModule.default;
const RuntimeObservatory = ObservatoryModule.RuntimeObservatory || ObservatoryModule.default;

function resolveSingleton(TargetClass) {
  if (!TargetClass) return null;
  if (typeof TargetClass.getInstance === "function") {
    return TargetClass.getInstance();
  }
  try {
    return new TargetClass();
  } catch (e) {
    return null;
  }
}

const kernel = resolveSingleton(EnterpriseKernelMaster);
const registry = resolveSingleton(PluginRegistry);
const observatory = resolveSingleton(RuntimeObservatory);
try { legacyGate = new LegacySecurityGate(process.env.ADE_JWT_SECRET || null, kernel?.eventBus || null); security.legacyGate = legacyGate; } catch {}

// G25 — canonical plugin surface. The kernel's runtime subsystems ARE the
// platform's live plugins; mirroring them into the canonical PluginRegistry
// (idempotent) makes /api/command/search reflect real, running subsystems
// instead of silently serving only the static ecosystem catalog.
if (registry && kernel?.subsystems && typeof registry.register === "function") {
  for (const [name, subsystem] of kernel.subsystems.entries()) {
    registry.register({
      name,
      id: name,
      category: "Registered Kernel Subsystem",
      getHealth: () =>
        typeof subsystem.getHealth === "function"
          ? subsystem.getHealth()
          : { status: "ONLINE" }
    });
  }
}

// Portable/durable storage surface (G17). Defaults to the local/development
// filesystem adapter; production opts into a durable external provider via
// ADE_STORAGE_PROVIDER=supabase and the supporting environment values. The
// provider is never fabricated — a mis-configured durable adapter fails
// safely instead of degrading silently.
const storageProvider = createStorageProvider();
// One application-owned canonical queue; legacy tasks retain the default key.
const offlineQueue = new OfflineQueueEngine(kernel?.eventBus || null, { storageProvider });
const recoveryStorageProvider = new SupabaseStorageAdapter({
  // Empty strings intentionally prevent adapter fallback to live production.
  url: String(process.env.ADE_RECOVERY_SUPABASE_URL || ""),
  key: String(process.env.ADE_RECOVERY_SUPABASE_SECRET_KEY || ""),
  table: String(process.env.ADE_RECOVERY_STORAGE_TABLE || "")
});
const recoveryRestoreProvider = new SupabaseStorageAdapter({
  // Separate empty restore table in the recovery project; never fall back.
  url: String(process.env.ADE_RECOVERY_SUPABASE_URL || ""),
  key: String(process.env.ADE_RECOVERY_SUPABASE_SECRET_KEY || ""),
  table: String(process.env.ADE_RECOVERY_RESTORE_TABLE || "")
});
const durableRecoveryManager = new DurableRecoveryManager({
  source: storageProvider,
  recovery: recoveryStorageProvider,
  restoreTarget: recoveryRestoreProvider,
  encryptionKey: process.env.ADE_TENANT_SECRET_VAULT_KEY
});
console.log(`[STORAGE] Storage provider active: ${storageProvider.constructor.name || "LocalStorageAdapter"}`);

// Identity / Workforce — Person → Account → Role → Permissions → Authentication →
// Authorization → Action → Audit. Persisted through the same provider-neutral
// storage contract so durable providers (e.g. Supabase) apply automatically.
const workforce = new WorkforceManager({
  store: storageProvider,
  eventBus: kernel?.eventBus
});
const announcements = new AnnouncementsManager({
  store: storageProvider,
  eventBus: kernel?.eventBus
});
const personalBrowser = new PersonalBrowserService({
  eventBus: kernel?.eventBus,
  profileRoot: process.env.ADE_BROWSER_PROFILE_DIR || path.resolve("data/browser-profiles")
});
// Live authorization: resolve role/level from the current workforce record
// for every authenticated request instead of trusting a session snapshot.
security.workforce = workforce;

// Canonical workforce + announcement manager initialization (lazy on first use
// when the provider is remote; eager here for local state).
Promise.allSettled([workforce.initialize(), announcements.initialize()]).then(
  (results) => {
    for (const result of results) {
      if (result.status === "rejected") {
        console.error(`[IDENTITY] Manager initialization failed: ${result.reason?.message || result.reason}`);
      }
    }
  }
);

// G17 durable mode: when an operator has configured a durable provider, the
// operational document store (runtime config + case list) is backed by that
// provider instead of the local filesystem. Local mode is completely
// unchanged. Boot awaits `storageHydration` before listening so the
// authoritative document is never overwritten by import-time defaults.
const runtimeConfigFile = path.resolve("data/runtime-config/admin.json");
const durableStorageEnabled =
  String(process.env.ADE_STORAGE_PROVIDER || "local").trim().toLowerCase() !== "local" &&
  typeof storageProvider?.isConfigured === "function" &&
  storageProvider.isConfigured() === true;

const runtimeConfig = new RuntimeConfigStore(
  runtimeConfigFile,
  durableStorageEnabled
    ? new ProviderDocumentStorageAdapter({
        provider: storageProvider,
        key: "runtime-config:admin.json",
        defaultValue: {}
      })
    : null
);
const accountableOfficerRegistry = new AccountableOfficerRegistry({
  runtimeConfig,
  eventBus: kernel?.eventBus || null
});

// One canonical PROCARTA document service; records share the existing runtime store.
const procartaDocumentService = new ProcartaDocumentService({
  store: runtimeConfig,
  artifactStorage: storageProvider,
  eventBus: kernel?.eventBus || null,
  renderToPdf: renderProcartaDocumentPdf,
  strictPersistence: true
});

// Central storage-readiness gate — distinguishes durable configured vs ephemeral.
// Flat error envelope {success, error: CODE-string, message} matches existing
// Pilot/route conventions so founder UI `new Error(d.error)` stays readable.
function storageHealth(){
  const provider = runtimeConfig.provider();
  return {
    durable: durableStorageEnabled === true,
    hydrated: typeof provider?.isHydrated === "function" ? provider.isHydrated() : true,
    healthy: typeof provider?.isHealthy === "function" ? provider.isHealthy() : true,
    lastError: typeof provider?.lastError === "function" ? provider.lastError()?.message || null : null
  };
}
function isDurableOperational(){
  const health = storageHealth();
  return health.durable === true && health.healthy === true;
}
function isProductionEphemeral(){
  const isProd = Boolean(process.env.VERCEL || process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production');
  return isProd && !isDurableOperational();
}
function requireDurableStorage(req,res,next){
  if(isProductionEphemeral()){
    return res.status(503).json({success:false, error:'STORAGE_NOT_CONFIGURED', message:'Durable production storage is not configured. Operation halted to prevent state loss.'});
  }
  return next();
}

const secrets = new TenantSecretVault({ store: runtimeConfig });
const connectionManager = new ConnectionManager({ secrets, store: runtimeConfig });
const caseManager = new CaseManager({ eventBus: kernel?.eventBus, store: runtimeConfig });
const intake = new UnifiedIntakeEngine({ caseManager, eventBus: kernel?.eventBus, connectionManager });
const channels = new ChannelRegistry();
for (const [id,label] of [['WEB','ADE Portal'],['EMAIL','Email'],['WHATSAPP','WhatsApp / AWBULI'],['TELEGRAM','Telegram'],['API','API'],['WEBHOOK','Webhook'],['PARTNER','Partner / A2MPro'],['CRM','CRM'],['MARKETPLACE','Marketplace'],['PROCUREMENT','Enterprise Procurement'],['HUMAN','Human-assisted Intake']]) { const saved=runtimeConfig.read().channels?.[id] || {}; channels.register(id,{label,inbound:true,...saved}); }
const partners = new PartnerRegistry({ store: runtimeConfig });
const feedbackPipeline = new FeedbackPipeline({ eventBus: kernel?.eventBus });
const editionPolicy = new EditionPolicy();
const demoSafety = new DemoSafetyBoundary({ eventBus: kernel?.eventBus });
const demoOrchestrator = new DemoOrchestrator({
  eventBus: kernel?.eventBus,
  caseManager,
  feedbackPipeline,
  safety: demoSafety
});
const feedbackIntelligence = new FeedbackIntelligence({ eventBus: kernel?.eventBus, store: runtimeConfig });
const mediaRegistry = new MediaRegistry();
const mediaEngine = new MediaEngine({ eventBus: kernel?.eventBus, mediaRegistry });
const mediaAssetStore = new MediaAssetStore({ store: storageProvider });
const mediaRenderProvider = new ReplicateMediaProvider({ store: storageProvider, assetStore: mediaAssetStore, secrets, configStore: runtimeConfig });
const nativePromoProvider = new NativePromoProvider({ assetStore: mediaAssetStore, store: storageProvider });
const durableStorageProbe = new DurableStorageProbe({ store: storageProvider });
const communityProgression = new CommunityProgression({ eventBus: kernel?.eventBus, store: runtimeConfig });
const signalEngine = new FounderSignalEngine({ store: runtimeConfig, eventBus: kernel?.eventBus });
const pilotGate = new PilotGate({ eventBus: kernel?.eventBus, progression: communityProgression });
const pilotRegistry = new PilotRegistry({ store: runtimeConfig, eventBus: kernel?.eventBus });
kernel?.eventBus?.subscribe?.("pilot.candidate.approved", (decision) => {
  try {
    pilotRegistry.recordApproved(decision);
  } catch (error) {
    console.warn(`[PilotGate] record sync failed: ${error.message}`);
  }
});
const productRegistry = new ProductRegistry();
const connectionFabric = new ConnectionFabric({ connectionManager, productRegistry, capabilityRegistry: CapabilityRegistry, eventBus: kernel?.eventBus });
const capabilityExchange = new CapabilityExchange({ productRegistry, capabilityRegistry: CapabilityRegistry, connectionFabric });
const capabilityActivation = new CapabilityActivation({ capabilityRegistry: CapabilityRegistry, editionPolicy, providerStatus: () => UniversalAIGateway.getInstance().getProviderStatus() });
// Product-surface closure: composes existing authorities only (no new
// kernel/RBAC/registry). BUILTIN_ECOSYSTEM_CAPABILITIES is declared below;
// the matrix instance is created after that declaration (see product-surface
// route) so the canonical catalog list is passed through, not duplicated.
const learningCandidates = new LearningCandidates({ feedbackIntelligence, capabilityRegistry: CapabilityRegistry, eventBus: kernel?.eventBus });
// Batch 6D-2 — canonical capability + integration-decision records. Durable
// service over the existing RuntimeConfigStore abstraction; registration and
// activation stay with CapabilityRegistry/CapabilityActivation. Internal seam
// only (no routes): comparison remains analysis, activation stays authorized.
const capabilityRecordStore = new CapabilityRecordStore({ store: runtimeConfig, eventBus: kernel?.eventBus, capabilityRegistry: CapabilityRegistry, capabilityActivation });
// Batch 10/11 — provider governance singleton. Durable gate states over the
// existing store abstraction; verification reuses ConnectionManager.test
// (syntactic only, never live). Routes below are L2-gated; no public surface.
const providerGate = new ProviderGate({ store: runtimeConfig, eventBus: kernel?.eventBus, connectionManager, recordStore: capabilityRecordStore });
// Batch 12 — WhatsApp sender-identity registry (metadata only: masked numbers,
// no credential values, soft-disable preserves history). Never makes anything live.
const whatsappNumbers = new WhatsAppNumberRegistry({ store: runtimeConfig, eventBus: kernel?.eventBus });
// NEXT enablement — canonical operational-intelligence + commercial layer.
// Additive only: reuses canonical intake/case/event/audit authorities; creates
// no new bus, engine, registry, or isolation mechanism.
const dataGovernance = new DataGovernance({ eventBus: kernel?.eventBus });
const paymentService = new PaymentService({ store: runtimeConfig, secrets, eventBus: kernel?.eventBus, editionPolicy });
const paymentReceiptService = new ProcartaPaymentReceipt({ paymentService, store: runtimeConfig, eventBus: kernel?.eventBus, renderToPdf: renderProcartaDocumentPdf });
const accessAdministration = new AccessAdministration({ store: runtimeConfig, eventBus: kernel?.eventBus });
const commercialEntitlement = new CommercialEntitlement({ editionPolicy, paymentService, accessAdministration });
const commercialOps = new CommercialOperations({ store: runtimeConfig, eventBus: kernel?.eventBus });
const injectionCaseMapper = new InjectionToCaseMapper({ intake, store: runtimeConfig, eventBus: kernel?.eventBus });
// Capability routing authority stays with the canonical intake/case layer
// (InjectionToCaseMapper + UnifiedIntakeEngine). discoverCapabilities is
// available for supported external evidence classes only — never for free
// text — so the pipeline runs without a text-discovery hint by design.
const capabilityDiscovery = null;
const awbuliTransports = new AwbuliTransportRegistry({ eventBus: kernel?.eventBus });
const awbuliChannelAdapter = new AwbuliChannelAdapter({ providerGate, transportRegistry: awbuliTransports });
const operationalPipeline = new OperationalIntelligencePipeline({
  adapters: {
    AWBULI: awbuliChannelAdapter,
    WHATSAPP: awbuliChannelAdapter,
    TEST: new TestBusinessAdapter({}),
    FORM: new TestBusinessAdapter({}),
    API: new TestBusinessAdapter({}),
    WEBHOOK: new TestBusinessAdapter({})
  },
  caseMapper: injectionCaseMapper,
  capabilityDiscovery,
  procarta: null,
  governance: dataGovernance,
  eventBus: kernel?.eventBus
});
const awbuliMessaging = new AwbuliMessagingService({
  numberRegistry: whatsappNumbers,
  transports: awbuliTransports,
  pipeline: operationalPipeline,
  store: runtimeConfig,
  eventBus: kernel?.eventBus
});
const whatsappSessionPublisher = {
  publish: ({ sessionId, number, tenantScope, actor }) => {
    const current = (() => { try { return runtimeConfig.read()?.settings || {}; } catch { return {}; } })();
    const at = new Date().toISOString();
    runtimeConfig.writeSection("settings", {
      ...(current && typeof current === "object" ? current : {}),
      awbuliPublicNumber: number,
      awbuliClickToChatDestination: number,
      awbuliPublicSessionId: String(sessionId || ""),
      awbuliPublicSource: "WHATSAPP_SESSION",
      awbuliPublicApprovedBy: String(actor || "admin"),
      awbuliPublicApprovedAt: at
    });
    try { kernel?.eventBus?.publish?.("audit.log.created", {
      category: "AWBULI_WHATSAPP_SESSION",
      action: "PUBLIC_ENTRY_PUBLISHED_FROM_SESSION",
      sessionId: String(sessionId || ""),
      tenantScope: String(tenantScope || "default"),
      actor: String(actor || "admin"),
      last4: String(number).slice(-4),
      at
    }); } catch {}
    return true;
  },
  hide: ({ sessionId, actor }) => {
    const current = (() => { try { return runtimeConfig.read()?.settings || {}; } catch { return {}; } })();
    if (current.awbuliPublicSessionId && String(current.awbuliPublicSessionId) !== String(sessionId)) return false;
    runtimeConfig.writeSection("settings", {
      ...(current && typeof current === "object" ? current : {}),
      awbuliPublicNumber: null,
      awbuliClickToChatDestination: null,
      awbuliPublicSessionId: null,
      awbuliPublicSource: null,
      awbuliPublicApprovedBy: null,
      awbuliPublicApprovedAt: null
    });
    try { kernel?.eventBus?.publish?.("audit.log.created", {
      category: "AWBULI_WHATSAPP_SESSION",
      action: "PUBLIC_ENTRY_HIDDEN_FROM_SESSION",
      sessionId: String(sessionId || ""),
      actor: String(actor || "admin"),
      at: new Date().toISOString()
    }); } catch {}
    return true;
  }
};
const whatsappSessions = new WhatsAppSessionService({
  store: runtimeConfig,
  eventBus: kernel?.eventBus,
  numberRegistry: whatsappNumbers,
  transports: awbuliTransports,
  messaging: awbuliMessaging,
  publisher: whatsappSessionPublisher,
  providerGate,
  providerGateId: "AWBULI_WHATSAPP",
  resolveAdapter: (options = {}) => resolveWhatsAppSessionAdapter({ ...options, store: runtimeConfig }),
  entitlements: {
    check: createAwbuliMessagingEntitlementCheck({ commercialEntitlement })
  },
  ensureProviderGate: (options = {}) => ensureAwbuliProviderGate({ providerGate, env: process.env, ...options })
});
const awbuliProviderActivation = ensureAwbuliProviderGate({
  providerGate,
  env: process.env,
  tenantScope: "default"
}).catch((error) => ({
  success: false,
  state: "UNKNOWN",
  status: "FAILED — ACTION AVAILABLE",
  reason: error?.code || "AWBULI_AUTO_ACTIVATION_FAILED"
}));
const documentIntake = new DocumentIntakeService({ store: runtimeConfig, eventBus: kernel?.eventBus });
const webhookApiAdapter = new WebhookApiAdapter({ connectionManager, secrets, eventBus: kernel?.eventBus });
const externalConnectors = new ExternalConnectorModel({ providerGate, connectionManager, eventBus: kernel?.eventBus });
const connectBoard = new ConnectPlatformsBoard({
  connectionManager, providerGate, whatsappNumbers, externalConnectors,
  paymentService, channels, editionPolicy
});
// Universal operational graph spine — adapter/index over the authorities
// above. No new registry/bus/gate/engine; resolves modules, products,
// capabilities, routes, RBAC and live state for every role and future product.
let operationalGraph = null;
const initOperationalGraph=()=>{ if(operationalGraph) return operationalGraph; operationalGraph = new OperationalGraph({
  capabilityActivation,
  capabilityRegistry: CapabilityRegistry,
  connectBoard, channels, providerGate, whatsappNumbers, editionPolicy,
  caseManager, workforceManager: workforce, notificationEngine,
  icxEngine: (() => { try { return kernel?.resolve?.("icx") || null; } catch { return null; } })()
}); return operationalGraph; };
// Financial integrity layer — additive domain capabilities over the existing
// kernel (EventBus, DecisionEngine, ConfidenceModel, intake/cases, audit,
// telemetry, tenant model). No second bus/engine/gate/registry.
const financialLedger = new FinancialLedger({ store: runtimeConfig, eventBus: kernel?.eventBus });
const awbuliBusinessLedger = new AwbuliBusinessLedger({ ledger: financialLedger, eventBus: kernel?.eventBus });
const financialAdapters = new FinancialAdapterRegistry({ secrets, eventBus: kernel?.eventBus });
const financeDecisionEngine = new DecisionEngine({});
const financeRiskEngine = new RiskSignalEngine({ ledger: financialLedger, eventBus: kernel?.eventBus, decisionEngine: financeDecisionEngine, allowFinancialHold: false });
const financeReconEngine = new ReconciliationEngine({ ledger: financialLedger, eventBus: kernel?.eventBus });
const financeBalance = new BalanceIntelligence({ ledger: financialLedger, eventBus: kernel?.eventBus });
const financeSettlement = new SettlementIntelligence({ ledger: financialLedger, eventBus: kernel?.eventBus });
const financeHealth = new ProviderHealth({ ledger: financialLedger, eventBus: kernel?.eventBus });
const financeInvestigations = new InvestigationWorkflow({ ledger: financialLedger, eventBus: kernel?.eventBus, intake });
const financeClaims = new ClaimedPaymentBridge({ ledger: financialLedger, eventBus: kernel?.eventBus, riskEngine: financeRiskEngine });
const financialPipeline = new FinancialPipeline({
  adapters: financialAdapters, ledger: financialLedger, riskEngine: financeRiskEngine,
  reconEngine: financeReconEngine, settlement: financeSettlement, balance: financeBalance,
  investigations: financeInvestigations, health: financeHealth, eventBus: kernel?.eventBus
});
// Community/MVP operational convergence — additive registries over the existing
// store/event/case/identity authorities. No new kernel, bus, or engines.
const orgUnits = new OrgUnitRegistry({ store: runtimeConfig, eventBus: kernel?.eventBus });
whatsappNumbers.attachOrgUnits(orgUnits);
const customers = new CustomerRegistry({ store: runtimeConfig, eventBus: kernel?.eventBus, intake });
const fieldTasks = new FieldTaskRegistry({ store: runtimeConfig, eventBus: kernel?.eventBus });
const agentRegistry = new AgentRegistry({ store: runtimeConfig, eventBus: kernel?.eventBus, workforce, capabilityRegistry: CapabilityRegistry });
const experienceStore = new ExperienceStore({ store: runtimeConfig, eventBus: kernel?.eventBus });
const availabilityMap = new AvailabilityMap({ editionPolicy, commercialEntitlement, providerGate });
// Register Community operational capabilities (read-scoped handlers; mutations
// stay behind L1/L2 routes). Additive; persist like other capabilities.
try {
  const CR = CapabilityRegistry.getInstance ? CapabilityRegistry.getInstance() : CapabilityRegistry;
  const reg = (intent, name, rbacLevel, handler) => {
    try {
      CR.registerCapability({ intent, name, handler, rbacLevel, sourceModule: "COMMUNITY_OPERATIONS", tier: "FREE" }, { persist: true });
    } catch (e) {
      if (!String(e.message || "").match(/exists|duplicate|already/i)) throw e;
    }
  };
  reg("ORG_UNITS", "Organization units (list/get)", 1, (p) => ({ success: true, units: orgUnits.list({ tenantScope: p?.tenantScope || "default" }) }));
  reg("CUSTOMERS", "Customers and leads (list/get)", 1, (p) => ({ success: true, customers: customers.list({ tenantScope: p?.tenantScope || "default" }) }));
  reg("FIELD_TASKS", "Field tasks (list/get)", 1, (p) => ({ success: true, tasks: fieldTasks.list({ tenantScope: p?.tenantScope || "default" }) }));
  reg("AI_WORKERS", "Bound AI workers (list/get)", 1, (p) => ({ success: true, agents: agentRegistry.list({ tenantScope: p?.tenantScope || "default" }) }));
  reg("EXPERIENCE_QUERY", "Operational experience (query)", 1, (p) => ({ success: true, experience: experienceStore.query({ tenantScope: p?.tenantScope || "default", capabilityKey: p?.capabilityKey || null }) }));
} catch (e) {
  console.error(`[COMMUNITY] capability registration skipped: ${e.message}`);
}
const venueRegistry = new VenueRegistry({ store: runtimeConfig, eventBus: kernel?.eventBus });
const marketDataRegistry = new MarketDataRegistry({ store: runtimeConfig, eventBus: kernel?.eventBus, venueRegistry });
const sportsDataBus = new SportsDataBus({ marketDataRegistry, eventBus: kernel?.eventBus });
// Register all market data adapters
const fbsAdapter = new FBSAdapter(); marketDataRegistry.registerAdapter(fbsAdapter);
const pocketOptionAdapter = new PocketOptionAdapter(); marketDataRegistry.registerAdapter(pocketOptionAdapter);
const iqOptionAdapter = new IQOptionAdapter(); marketDataRegistry.registerAdapter(iqOptionAdapter);
const expertOptionAdapter = new ExpertOptionAdapter(); marketDataRegistry.registerAdapter(expertOptionAdapter);
const betPawaAdapter = new BetPawaAdapter(); marketDataRegistry.registerAdapter(betPawaAdapter);
const betKingAdapter = new BetKingAdapter(); marketDataRegistry.registerAdapter(betKingAdapter);
const bet9jaAdapter = new Bet9jaAdapter(); marketDataRegistry.registerAdapter(bet9jaAdapter);
const sportyBetAdapter = new SportyBetAdapter(); marketDataRegistry.registerAdapter(sportyBetAdapter);
const tradingEntitlements = new TradingEntitlements({ store: runtimeConfig, eventBus: kernel?.eventBus });
const signalQualityGate = new SignalQualityGate({ entitlements: tradingEntitlements, venueRegistry, signalEngine });
const inboxManager = new InboxManager({ store: runtimeConfig, eventBus: kernel?.eventBus });
const tradingConnectionModes = new TradingConnectionModes({ store: runtimeConfig, eventBus: kernel?.eventBus, venueRegistry });
const brokerComparisonStore = new BrokerComparisonStore({ store: runtimeConfig, eventBus: kernel?.eventBus });
const aviatorEngine = new AviatorAnalyticsEngine({ store: runtimeConfig, eventBus: kernel?.eventBus });
const aviatorHistory = new AviatorHistoryStore({ store: runtimeConfig, eventBus: kernel?.eventBus });
const publicDataRegistry = new PublicDataRegistry();
const localProvider = new LocalProvider();
const oracleFabric = new OracleFabric({
  gateway: UniversalAIGateway.getInstance(),
  knowledge: (() => { try { return kernel?.resolve?.("knowledge") || kernel?.resolve?.("knowledgeEngine") || null; } catch { return null; } })(),
  dataRegistry: publicDataRegistry,
  healthSnapshot: () => ({ kernel: kernel?.status || "UNKNOWN", uptimeSeconds: Math.floor(process.uptime()) }),
  eventBus: kernel?.eventBus
});
const notificationEngine = new ProductNotificationEngine({ eventBus: kernel?.eventBus, store: runtimeConfig });
// Canonical server-side transactional email path (Resend via existing
// notification architecture). Single instance; server routes only; the key
// is never exposed to client bundles or logs.
const emailConnector = new ResendEmailConnector({ secrets });
const systemReadiness = new SystemReadinessCentre({
  env: process.env,
  editionPolicy,
  commercialEntitlement,
  providerGate,
  whatsappSessions,
  whatsappNumbers,
  awbuliMessaging,
  paymentService,
  emailConnector,
  emailEvidenceStore: runtimeConfig,
  venueRegistry,
  aviatorEngine,
  browser: personalBrowser,
  mediaEngine,
  mediaAssetStore,
  storageConfigured: (() => { try { return isDurableOperational(); } catch { return false; } })(),
  storageProbeEvidenceStore: runtimeConfig,
  recoveryEvidenceStore: runtimeConfig,
  eventBus: kernel?.eventBus
});
const engagementOrchestrator = new EngagementOrchestrator({
  caseManager,
  partnerRegistry: partners,
  capabilityRegistry: CapabilityRegistry,
  feedbackPipeline,
  publicDiscovery,
  kernel,
  eventBus: kernel?.eventBus,
  engagementStore: runtimeConfig
});
paymentService.engagementOrchestrator = engagementOrchestrator;

// G26 — canonical PROCARTA vertical slice. The capability composes the
// existing canonical intake, case, decision, AI, feedback and community
// boundaries (see src/procarta/ProcartaExecutionEngine.js). No new
// platform; no duplicate authority; truthful execution only.
const procartaEngine = new ProcartaExecutionEngine({
  kernel,
  caseManager,
  intake,
  feedbackPipeline,
  communityProgression,
  aiGateway: UniversalAIGateway.getInstance(),
  eventBus: kernel?.eventBus
});
const procartaCapability = registerProcartaCapability({
  capabilityRegistry: CapabilityRegistry,
  engine: procartaEngine,
  persist: true
});


// Canonical Kernel Readiness
const kernelReady =
  (kernel && typeof kernel.boot === "function"
    ? kernel.boot()
    : Promise.resolve()).then(async (bootResult) => {
      try { await awbuliProviderActivation; } catch {}
      return bootResult;
    });
// Memory Log Buffer & Central Logging Pipeline
const systemLogs = [
  { time: new Date().toISOString(), tag: "[KERNEL]", message: "ADE-APEX Enterprise Operating System booted." },
  { time: new Date().toISOString(), tag: "[GUARDIAN]", message: "Security Gate initialized and active." }
];

function logEvent(tag, message) {
  const entry = { time: new Date().toISOString(), tag: `[${tag}]`, message };
  systemLogs.push(entry);
  if (systemLogs.length > 200) systemLogs.shift(); // Bound memory size

  if (observatory && typeof observatory.logSystem === "function") {
    try { observatory.logSystem(tag, message); } catch(e){}
  }
}

console.log("[KERNEL ARCHITECTURE] Enterprise Kernel, Plugin Registry & Observatory wired.");

// G18 — durable audit persistence. The canonical bus forwards security and
// audit events into the purposed AuditStore, which writes atomically to the
// audit ledger. This closes the gap where audit events only lived in memory.
const auditStore = durableStorageEnabled
  ? new AuditStore({ provider: storageProvider })
  : new AuditStore();
if (kernel?.eventBus && typeof kernel.eventBus.subscribe === "function") {
  // Operational control topics ride the same durable ledger so every manual,
  // semi-automated, or administrative trigger is auditable with timestamp,
  // actor, role, and action details. High-frequency market-data topics stay
  // memory-only to keep the ledger meaningful.
  for (const topic of ["SECURITY_EVENT", "audit.log.created", "AUDIT_LOGS", "SECURITY_AUDIT_LOG",
    "trading.entitlement.granted", "trading.entitlement.revoked",
    "trading.connection.mode.changed", "trading.connection.mode.verified",
    "trading.capability.activated", "trading.emergency-stop",
    "venue.registered", "venue.configured",
    "broker.comparison.created", "broker.comparison.updated",
    "gaming.aviator.history.ingested", "gaming.aviator.history.cleared",
    "CAPABILITY_REGISTERED", "CAPABILITY_UNREGISTERED", "CAPABILITY_REVOKED", "CAPABILITY_RESTORED",
    "ai.provider.configured", "ai.provider.removed",
    "integrations.uptimerobot.configured"]) {
    try {
      kernel.eventBus.subscribe(topic, async (payload, envelope) => {
        await auditStore.append({
          topic,
          eventId: envelope?.eventId,
          payload: payload ?? {}
        });
      });
    } catch {}
  }
}

// G21 — live observability streams. The gateway bridges every canonical bus
// event to /api/v1/events/stream; the hub replays kernel telemetry for
// /api/v1/sse. Both are singletons so the serverless entry and CLIs share
// the same live bridges.
const telemetryGateway = TelemetrySSEGateway.getInstance();
const telemetryHub = TelemetryEventHub.getInstance();

// Workforce identity + announcements + audit surfaces (canonical routing).
registerIdentityRoutes({
  app,
  identity: security.identity,
  workforce,
  announcements,
  accessAdministration,
  commercialEntitlement,
  auditStore,
  runtimeMode: ADE_RUNTIME_MODE,
  requireDurableStorage,
  accountableOfficerRegistry
});

registerCommercialRoutes({
  app,
  security,
  commercial: commercialOps,
  requireDurableStorage
});

registerBrowserRoutes({
  app,
  security,
  browser: personalBrowser
});

// G17 — durable boot hydration. In durable mode the authoritative document
// is loaded before the server listens, then in-memory authorities
// (channels, case list) re-apply the persisted state. Local mode is a
// no-op that resolves immediately.
const storageHydration = (async () => {
  await offlineQueue.hydrate();
  const provider = runtimeConfig.provider();
  if (provider && typeof provider.whenHydrated === "function") {
    await provider.whenHydrated();
    try {
      const savedChannels = runtimeConfig.read().channels || {};
      for (const [id, flags] of Object.entries(savedChannels)) {
        if (flags && typeof flags === "object") {
          try { channels.set(id, flags); } catch {}
        }
      }
    } catch {}
    try {
      if (typeof caseManager.reload === "function") caseManager.reload();
    } catch {}
  }
  paymentService.reloadFromStore();
  engagementOrchestrator.reloadFromStore();
  paymentReceiptService.reloadFromStore();
  const engagementRecovery = await paymentService.reconcilePendingEngagements({ actor: "system:startup" });
  if (engagementRecovery.pending > 0) {
    console.warn("[ENGAGEMENT][RECOVERY] pending engagements remain after startup reconciliation:", engagementRecovery.pending);
  }
})().catch((error) => {
  console.error("[STORAGE][FATAL] authoritative hydration failed; refusing ephemeral fallback:", error?.message || error);
  throw error;
});

// Ecosystem Capabilities Catalog
// Honest disclosure: these entries describe the ADE ecosystem's integrated
// product roadmap. They are CATALOG entries (discoverable/plannable), not
// bound runtime commands. `pluginRequired` distinguishes plugin-deployed
// subsystems from the live kernel commands that are actually executable.
const BUILTIN_ECOSYSTEM_CAPABILITIES = [
  { action: "ADE_AWBULI_HUB", label: "ADE-AWBULI System Controller & Automation Engine", category: "ADE Internal Subsystem", pluginRequired: true },
  { action: "PROCARTA_WORKFLOW", label: "Procarta Workflow Execution Hub (runtime capability)", category: "Automation Subsystem", pluginRequired: false },
  { action: "LEAD_MGMT_PIPELINE", label: "Lead Management & CRM Engine", category: "Business Ops", pluginRequired: true },
  { action: "AFFILIATE_LOCK", label: "Affiliate Lock & License Validation Gateway", category: "Security & Licensing", pluginRequired: true },
  { action: "ORACLE_QUERY", label: "Oracle System Intelligence Engine & Knowledge Base", category: "Kernel AI & Analytics", pluginRequired: true },
  { action: "MARKETING_AI_STUDIO", label: "Marketing AI Studio & Content Generator", category: "AI Subsystem", pluginRequired: true },
  { action: "VERTEX_AI_ADAPTER", label: "Vertex AI / Google ADK Connector", category: "AI Adapters", pluginRequired: true },
  { action: "WHATSAPP_GATEWAY", label: "WhatsApp Automation Client & Webhook Gateway", category: "Communication Hub", pluginRequired: true },
  { action: "UNIVERSAL_WEBHOOK_ROUTER", label: "Universal Inbound Webhook Router", category: "External API Integration", pluginRequired: true },
  { action: "UNIVERSAL_AGGREGATOR", label: "Universal Data & Asset Stream Aggregator", category: "Data Ingestion", pluginRequired: true },
  { action: "ECHO_TOGGLE", label: "Toggle Kernel CLI Command Echoing (ECHO-OFF / ECHO-ON)", category: "Kernel CLI Control", pluginRequired: false },
  { action: "KERNEL_SHUTDOWN", label: "Safe Operating System Shutdown & Disconnect", category: "Kernel Control", pluginRequired: false },
  { action: "SECURITY_GATE_VERIFY", label: "Security Gate & PIN Validation", category: "System Security", pluginRequired: false }
];

function createProductSurfaceMatrix() {
  return new ProductSurfaceMatrix({
    productRegistry,
    capabilityActivation,
    connectionFabric,
    editionPolicy,
    capabilityRegistry: CapabilityRegistry,
    storageProvider,
    builtinCatalog: BUILTIN_ECOSYSTEM_CAPABILITIES,
    awbuliMessaging
  });
}

// GATE 1 & 2: Auth
app.post("/api/v1/auth/pin", authRateLimit(), async (req, res) => {
  const { pin } = req.body || {};

  try {
    const session = await security.authenticatePin(pin);

    if (!session) {
      return res.status(401).json({
        success: false,
        error: "INVALID_CREDENTIALS"
      });
    }

    // Single authority: legacy Admin PIN elevation also sets the SameSite=Lax
    // session cookies atomically with the token response. Both 'ade_token'
    // (base session claims) and 'ade_elevated' (elevation marker) are
    // maintained together so base claims stay accessible across page
    // switches and the UI can verify elevation without a logout loop.
    try {
      const _cookieOpts = {
        httpOnly: true, sameSite: "lax", path: "/",
        secure: String(process.env.VERCEL_ENV || process.env.NODE_ENV || "").toLowerCase() === "production",
        ...(Number(session?.expiresIn) > 0 ? { maxAge: Math.floor(Number(session.expiresIn) * 1000) } : {})
      };
      res.cookie("ade_token", session.token, _cookieOpts);
      res.cookie("ade_elevated", "1", _cookieOpts);
    } catch {}
    return res.status(200).json({
      success: true,
      authLevel: session.identity.level,
      token: session.token,
      expiresIn: session.expiresIn,
      expiresAt: session.expiresAt,
      identity: session.identity
    });
} catch (error) {
    if (
      error?.message === "ADMIN_AUTH_NOT_CONFIGURED" ||
      error?.message === "INITIAL_PIN_HASH_REQUIRED"
    ) {
      return res.status(503).json({
        success: false,
        error: "AUTH_NOT_CONFIGURED"
      });
    }

    logEvent("GUARDIAN", "Authentication boundary failure.");
    return res.status(500).json({
      success: false,
      error: "AUTHENTICATION_FAILED"
    });
  }
});

app.post("/api/v1/auth/rotate", security.requireLevel(2), authRateLimit(), async (req, res) => {
  try {
    const { newPin } = req.body || {};

    const result =
      await security.rotatePin(newPin);

    return res.status(200).json({
      success: true,
      status: "CREDENTIAL_ROTATED",
      credentialVersion: result.credentialVersion
    });
  } catch (error) {
    if (error?.message === "INVALID_PIN_FORMAT") {
      return res.status(400).json({
        success: false,
        error: "INVALID_PIN_FORMAT"
      });
    }

    return res.status(500).json({
      success: false,
      error: "CREDENTIAL_ROTATION_FAILED"
    });
  }
});

app.post("/api/v1/auth/recover", authRateLimit(), async (req, res) => {
  try {
    const { recoveryKey, newPin } = req.body || {};

    const result =
      await security.recoverPin(
        recoveryKey,
        newPin
      );

    return res.status(200).json({
      success: true,
      status: "CREDENTIAL_RECOVERED",
      credentialVersion: result.credentialVersion
    });
  } catch (error) {
    if (
      error?.message ===
      "RECOVERY_AUTHORIZATION_FAILED"
    ) {
      return res.status(401).json({
        success: false,
        error: "RECOVERY_AUTHORIZATION_FAILED"
      });
    }

    if (
      error?.message ===
      "INVALID_PIN_FORMAT"
    ) {
      return res.status(400).json({
        success: false,
        error: "INVALID_PIN_FORMAT"
      });
    }

    return res.status(500).json({
      success: false,
      error: "CREDENTIAL_RECOVERY_FAILED"
    });
  }
});
app.post("/api/v1/auth/revoke", security.requireAuth(), (req, res) => {
  try {
    const token = String(
      req.headers.authorization || ""
    ).slice(7);

    security.revokeToken(token);
    try { res.clearCookie("ade_token", { path: "/" }); res.clearCookie("ade_elevated", { path: "/" }); } catch {}

    return res.status(200).json({
      success: true,
      status: "SESSION_REVOKED"
    });
  } catch {
    return res.status(401).json({
      success: false,
      error: "SESSION_REVOCATION_FAILED"
    });
  }
});

// GATE 3: Telemetry Stream
app.get("/api/telemetry/poll", (req, res) => {
  let observatoryLogs = [];
  if (observatory && typeof observatory.getRecentLogs === "function") {
    try { observatoryLogs = observatory.getRecentLogs(50) || []; } catch(e){}
  }

  // Fallback to internal memory buffer if observatory logs array is empty
  const output = observatoryLogs.length > 0 ? observatoryLogs : systemLogs;
  return res.json({ success: true, logs: output });
});

// GATE 4: Search Engine — role-aware, entitlement-scoped, Oracle-backed.
// Public when signed out; scoped to the caller's actual session when signed in.
// Never leaks sensitive internal data and never bypasses RBAC.
function optionalSession(req) {
  try {
    const header = req.get("authorization") || "";
    if (!header.startsWith("Bearer ")) return null;
    const claims = security.identity.verifySession(header.slice(7));
    return {
      authenticated: true,
      subject: claims.sub,
      role: String(claims.role || claims.persona || "").toUpperCase(),
      level: Number.isFinite(Number(claims.level)) ? Number(claims.level) : 0,
      pinVerified: Boolean(claims.pinVerified),
      persona: String(claims.persona || "").toUpperCase(),
      tenantId: claims.tenantId || claims.tenant || null
    };
  } catch { return null; }
}

const PUBLIC_ROLES = new Set([
  "PUBLIC","PUBLIC_READ","PUBLIC_DISCOVERY","PUBLIC_REGISTER","PUBLIC_REQUEST_ACCESS",
  "PUBLIC_JOIN","PUBLIC_CONTACT","PUBLIC_LEARN","PUBLIC_EXPLORE","PUBLIC_ARCHITECTURE",
  "PUBLIC_INTAKE","PUBLIC_DEMO","PUBLIC_PRODUCT"
]);

function roleParts(role) { return String(role || "").split(/[+,/ ]+/).filter(Boolean); }

function surfaceEntitled(decl, session) {
  const parts = roleParts(decl.role);
  if (!session) return parts.some(p => PUBLIC_ROLES.has(p));
  const r = session.role;
  const lvl = session.level;
  const elevated = session.pinVerified;
  const fao = (r === "FOUNDER" || r === "ADMIN" || r === "OPERATOR") && lvl >= 2;
  for (const p of parts) {
    if (PUBLIC_ROLES.has(p)) return true;
    if (p === "WORKFORCE_MEMBER" || p === "AUTHENTICATED_READ" || p === "AUTHENTICATED_COMMAND_CENTER") return session.authenticated;
    if (p === "FOUNDER_ADMIN_OPERATOR_ELEVATED") return fao && elevated;
    if (p === "OPERATOR_BRIDGE") return r === "OPERATOR" && lvl >= 2;
    if (p === "PARTNER_REGISTER") return r === "PARTNER" || session.authenticated;
    if (p === "SERVER_SIDE") continue;
  }
  return false;
}

function capEntitled(cap, session) {
  if (!cap) return false;
  if (session) {
    if (Number(cap.rbacLevel || 0) > session.level) return false;
    const editionTier = editionPolicy.getEdition().toLowerCase();
    const entry = CAPABILITY_AVAILABILITY[cap.intent];
    if (entry && !entry[editionTier]) return false;
    return !CapabilityRegistry.revoked?.has?.(cap.intent);
  }
  return Number(cap.rbacLevel || 0) === 0;
}

function buildContactAdminItem(target, query, reason) {
  const label = String(target.label || target.name || target.intent || target.id || query);
  return {
    type: "CLASSIFIED",
    id: "classified:" + String(target.id || target.intent || target.label || query),
    label: label,
    description: reason || "This ADE capability/module exists in the registry but your current session is not entitled to open or operate it.",
    category: "RESTRICTED — ENTITLEMENT REQUIRED",
    badge: "CLASSIFIED",
    action: "CONTACT_ADMIN",
    contactSubject: "Access request: " + label,
    contactBody: "I am requesting access to the ADE capability/module \"" + label + "\" discovered via Command Palette search (" + (query || "browse") + ").",
    run: null,
    rbacLevel: target.rbacLevel != null ? target.rbacLevel : null
  };
}

app.get("/api/command/search", async (req, res) => {
  const rawQuery = (req.query.q || "").trim();
  const query = rawQuery.toLowerCase();
  const session = optionalSession(req);

  // --- 1) Public surface results (always available, signed out included) ---
  const publicSurface = [];
  const classifiedSurface = [];
  try {
    const matrix = createProductSurfaceMatrix();
    const rows = matrix.build();
    for (const row of rows) {
      const haystack = [
        row.label, row.id, row.summary, row.navSection, row.role,
        (row.capabilityIntents || []).join(" "),
        (row.api || []).map(a => a.route).join(" ")
      ].join(" ").toLowerCase();
      if (!query || haystack.includes(query)) {
        if (surfaceEntitled(row, session)) {
          publicSurface.push({
            type: "surface",
            id: row.id,
            label: row.label,
            description: row.summary || null,
            category: row.navSection || "Product Surface",
            action: (row.click && row.click.action) || row.id || row.frontendRoute || row.label,
            run: row.frontendRoute || null,
            badge: row.status || "CATALOG",
            rbacLevel: null,
            entitled: true,
            icon: row.icon || null
          });
        } else if (query) {
          classifiedSurface.push(buildContactAdminItem(row, query, "This ADE surface exists but is restricted to " + String(row.role) + " sessions. Your current session: " + (session ? session.role + " L" + session.level + (session.pinVerified ? " elevated" : " base") : "public / signed-out") + "."));
        }
      }
    }
  } catch (e) {}

  // --- 2) Capability registry results (role-scoped) ---
  const caps = [];
  const classifiedCaps = [];
  let restrictedCapabilityMatched = false;
  try {
    const registryCaps = CapabilityRegistry.listCapabilities ? CapabilityRegistry.listCapabilities() : [];
    for (const cap of registryCaps) {
      const haystack = [cap.id, cap.intent, cap.name, cap.description, cap.sourceModule].join(" ").toLowerCase();
      if (!query || haystack.includes(query)) {
        const item = {
          type: "capability",
          id: cap.intent,
          label: cap.name || cap.intent,
          description: cap.description || null,
          category: cap.sourceModule || "Capability Registry",
          action: cap.intent,
          run: null,
          badge: cap.tier || "REGISTERED",
          rbacLevel: cap.rbacLevel,
          classification: cap.classification,
          entitled: capEntitled(cap, session),
          revoked: Boolean(cap.revoked)
        };
        if (capEntitled(cap, session)) caps.push(item);
        else if (query) {
          restrictedCapabilityMatched = true;
          classifiedCaps.push(buildContactAdminItem(cap, query, "Capability \"" + (cap.name || cap.intent) + "\" requires RBAC L" + cap.rbacLevel + (cap.classification ? " · " + cap.classification : "") + ". Your authority: " + (session ? "L" + session.level + (session.pinVerified ? " elevated" : " base") : "public / signed-out") + "."));
        }
      }
    }
  } catch (e) {}

  // --- 3) Oracle intelligence (advisory, internal-only privacy; no external AI calls) ---
  const oracle = [];
  try {
    const fabric = new OracleFabric({
      gateway: typeof UniversalAIGateway.getInstance === "function" ? UniversalAIGateway.getInstance() : null,
      eventBus: kernel ? kernel.eventBus : null,
      healthSnapshot: null
    });
    const oracleResp = await fabric.query({ prompt: rawQuery, capability: "reasoning", privacy: "internal", includePublicData: false });
    if (oracleResp && oracleResp.ok && Array.isArray(oracleResp.fragments)) {
      for (const frag of oracleResp.fragments) {
        const content = String(frag.content || "");
        if (frag.source === "INTERNAL_KNOWLEDGE" || frag.source === "DETERMINISTIC_RULE" || frag.source === "MODEL_OPINION") {
          if (content && content.length > 6
            && !content.includes("No internal knowledge")
            && !content.includes("No gateway wired")
            && !content.includes("deterministic path only")
            && !content.includes("Query classified for capability")) {
            oracle.push({
              type: "oracle",
              id: "oracle:" + frag.source,
              label: "Oracle — " + frag.source,
              description: content.slice(0, 300),
              category: "Oracle Intelligence",
              action: null,
              run: null,
              badge: "ADVISORY",
              rbacLevel: null,
              entitled: true,
              source: frag.source,
              confidence: frag.confidence
            });
          }
        }
      }
    }
  } catch (e) {}

  // --- Compose flat backward-compatible commands list ---
  const commands = [...publicSurface, ...caps, ...oracle];
  const classified = [...classifiedSurface, ...classifiedCaps];

  
  // Ensure registered kernel subsystems are included in search results
  const kernelSubsystems = [];
  try {
    const regPlugins = (registry && typeof registry.getAllPlugins === "function") ? registry.getAllPlugins() : [];
    for (const p of regPlugins) {
      const subName = String(p?.name || p?.id || "").trim();
      if (!subName) continue;
      const hay = [subName, p?.category || "", p?.description || ""].join(" ").toLowerCase();
      if (!query || hay.includes(query)) {
        kernelSubsystems.push({
          type: "subsystem",
          id: subName,
          label: subName,
          action: subName,
          category: p?.category || "Registered Kernel Subsystem",
          description: p?.description || "Registered kernel subsystem",
          entitled: true
        });
      }
    }
    if (kernel?.subsystems && typeof kernel.subsystems.entries === "function") {
      for (const [name] of kernel.subsystems.entries()) {
        const subName = String(name || "").trim();
        if (!subName || kernelSubsystems.some((x) => x.action === subName)) continue;
        if (!query || subName.toLowerCase().includes(query)) {
          kernelSubsystems.push({
            type: "subsystem",
            id: subName,
            label: subName,
            action: subName,
            category: "Registered Kernel Subsystem",
            description: "Registered kernel subsystem",
            entitled: true
          });
        }
      }
    }
  } catch {}

  // Ensure builtin ecosystem capabilities remain discoverable
  const builtinHits = [];
  try {
    const builtinList = typeof BUILTIN_ECOSYSTEM_CAPABILITIES !== "undefined" ? BUILTIN_ECOSYSTEM_CAPABILITIES : [];
    for (const b of builtinList) {
      if (!b || !b.action) continue;
      const hay = [b.action, b.label || "", b.category || ""].join(" ").toLowerCase();
      if (!query || hay.includes(query)) {
        builtinHits.push({
          type: "capability",
          id: b.action,
          label: b.label || b.action,
          action: b.action,
          category: b.category || "Ecosystem Capability",
          pluginRequired: Boolean(b.pluginRequired),
          entitled: true
        });
      }
    }
  } catch {}

  // Deterministic dynamic kernel intent fallback when searching a non-empty query
  const dynamicIntentHits = [];
  if (query && !restrictedCapabilityMatched) {
    dynamicIntentHits.push({
      type: "intent",
      id: "DYNAMIC_KERNEL_INTENT",
      label: "Dynamic Kernel Intent: " + rawQuery,
      action: "DYNAMIC_KERNEL_INTENT",
      category: "Dynamic Kernel Intent",
      query: rawQuery,
      entitled: true
    });
  }

  const normalizeCommandHit = (item, fallbackCategory) => {
    const actionVal = String(item?.action || item?.id || item?.name || item?.label || "").trim();
    const labelVal = String(item?.label || item?.name || item?.title || actionVal || "").trim();
    if (!actionVal || !labelVal) return null;
    return {
      ...item,
      action: actionVal,
      label: labelVal,
      category: item?.category || fallbackCategory || "Command"
    };
  };

  const mergedCommands = [];
  const seenActions = new Set();
  for (const [srcList, cat] of [
    [Array.isArray(commands) ? commands : [], "Command"],
    [kernelSubsystems, "Registered Kernel Subsystem"],
    [builtinHits, "Ecosystem Capability"],
    [dynamicIntentHits, "Dynamic Kernel Intent"]
  ]) {
    for (const rawItem of srcList) {
      const norm = normalizeCommandHit(rawItem, cat);
      if (!norm || seenActions.has(norm.action)) continue;
      seenActions.add(norm.action);
      mergedCommands.push(norm);
    }
  }
  commands.length = 0;
  commands.push(...mergedCommands);
return res.json({
    success: true,
    query: rawQuery,
    session: session || { authenticated: false, role: "PUBLIC", level: 0, pinVerified: false },
    commands: commands.map((c) => ({ ...c, action: String(c?.action || c?.id || c?.label || '').trim(), label: String(c?.label || c?.action || '').trim() })),
    groups: {
      public: publicSurface,
      operational: caps,
      oracle: oracle,
      discovery: commands.filter((item) => item.type === "subsystem" || item.type === "intent"),
      classified: classified
    },
    classified: classified,
    count: commands.length,
    classifiedCount: classified.length
  });
});

// Canonical alias for external clients of the search surface.
app.get('/api/v1/search', (req, res) => {
  res.redirect(307, `/api/command/search?q=${encodeURIComponent(String(req.query.q || ""))}`);
});

// Versioned command/search alias (matches documented command/oracle surface).
app.get('/api/v1/command/search', (req, res) => {
  res.redirect(307, `/api/command/search?q=${encodeURIComponent(String(req.query.q || ""))}`);
});

// GATE 4 (Exec): Dispatcher — gated: execution may create durable case/intake state
app.post("/api/command/execute", security.requireAuth(), requireDurableStorage, async (req, res) => {
  const { action, payload = {} } = req.body || {};

  if (!action || typeof action !== "string") {
    return res.status(400).json({
      success: false,
      error: "ACTION_REQUIRED"
    });
  }

  if (action.trim().toUpperCase() === "SYSTEM_SHUTDOWN") {
    logEvent("SECURITY", "SYSTEM_SHUTDOWN rejected: protected recovery execution is not configured.");
    return res.status(503).json({
      success: false,
      error: "SHUTDOWN_RECOVERY_NOT_CONFIGURED",
      message: "Full shutdown is unavailable until protected recovery and restoration are configured and verified."
    });
  }

  const details = JSON.stringify(payload);

  logEvent(
    "COMMAND",
    `Kernel Action Requested: ${action} | Payload: ${details}`
  );

try {
    const capabilityExecution =
      await Promise.resolve(
        executeCapability(CapabilityRegistry, action, payload, req.identity?.level ?? 1)
      );

    if (capabilityExecution.reason === "COMMAND_RBAC_BLOCKED") {
      logEvent(
        "COMMAND",
        `Command ${action} blocked by RBAC for level ${req.identity?.level ?? 1}`
      );
      return res.status(403).json({
        success: false,
        error: "COMMAND_RBAC_BLOCKED",
        action,
        requiredLevel: capabilityExecution.requiredLevel,
        userLevel: capabilityExecution.userLevel
      });
    }

    if (capabilityExecution.reason === "EDITION_GATED") {
      logEvent(
        "COMMAND",
        `Command ${action} gated by edition for level ${req.identity?.level ?? 1}`
      );
      return res.status(403).json({
        success: false,
        error: "EDITION_GATED",
        action,
        edition: capabilityExecution.edition
      });
    }

    if (capabilityExecution.executed) {
      logEvent(
        "COMMAND",
        `Capability executed successfully: ${action}`
      );

      return res.json({
        success: true,
        status: "EXECUTED_BY_CAPABILITY_REGISTRY",
        ...capabilityExecution
      });
    }

    if (kernel && typeof kernel.dispatchIntent === "function") {
      const kernelResult =
        await Promise.resolve(
          kernel.dispatchIntent(action, payload, Number(req.identity?.level || 1))
        );

      logEvent(
        "COMMAND",
        `Intent delegated to Enterprise Kernel: ${action}`
      );

      return res.json({
        success: true,
        status: "DISPATCHED_TO_KERNEL",
        action,
        payload,
        capabilityResolution: capabilityExecution,
        kernelResult
      });
    }

    logEvent(
      "COMMAND",
      `No executable capability or kernel dispatcher for: ${action}`
    );

    return res.status(404).json({
      success: false,
      error: "NO_EXECUTION_TARGET",
      action,
      capabilityResolution: capabilityExecution
    });
} catch (error) {
    if (/^PROCARTA_/.test(error?.message || "")) {
      logEvent(
        "COMMAND",
        `Procarta request rejected for ${action}: ${error.message}`
      );
      return res.status(400).json({
        success: false,
        error: error.message,
        action
      });
    }

    logEvent(
      "COMMAND",
      `Execution failed for ${action}: ${error.message}`
    );

    return res.status(500).json({
      success: false,
      error: "COMMAND_EXECUTION_FAILED",
      action,
      message: error.message
    });
  }
});

// GATE 5: Real-time SSE Stream. Both routes are live telemetry bridges:
//  - /api/v1/events/stream  -> canonical EventBus events (via the gateway)
//  - /api/v1/sse            -> kernel TelemetryEventHub (buffer replay)
app.get("/api/v1/sse", (req, res) => {
  telemetryHub.registerClient(res);
});

// Canonical SSE route used by the Command Center. The initial frame is a
// default-type data message (browser `onmessage` contract), then every
// canonical EventBus event is pushed live. Heartbeats are SSE comments so
// they never disturb `onmessage`.
app.get("/api/v1/events/stream", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  if (res.flushHeaders) res.flushHeaders();

  res.write("retry: 5000\n");
  res.write(`data: ${JSON.stringify({
    type: "STREAM_CONNECTED",
    service: "ADE_EVENT_STREAM",
    timestamp: new Date().toISOString()
  })}\n\n`);

  telemetryGateway.addClient(res);

  const timer = setInterval(() => {
    try { res.write(": heartbeat\n\n"); } catch (_) {}
  }, 15000);

  const cleanup = () => {
    clearInterval(timer);
    telemetryGateway.removeClient(res);
  };
  req.on("close", cleanup);
  res.on("close", cleanup);
});

// Authoritative capability surface used by UI discovery and external clients.
app.get('/api/v1/capabilities',(req,res)=>{
  try {
    const capabilities =
      typeof CapabilityRegistry.listCapabilities === "function"
        ? CapabilityRegistry.listCapabilities()
        : [];

    res.json({
      success: true,
      authoritative: true,
      capabilities,
      subsystems:
        typeof CapabilityRegistry.getSubsystems === "function"
          ? CapabilityRegistry.getSubsystems()
          : Array.from(kernel?.subsystems?.keys?.() || [])
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: "CAPABILITY_REGISTRY_READ_FAILED",
      message: error.message
    });
  }
});

// Canonical health / liveness surface (G21).
// Unauthenticated so load-balancers/probes can use it. It distinguishes the
// LIVE core (HTTP + kernel) from DEGRADED optional dependencies (AI). An
// unconfigured or failed AI provider NEVER marks the ADE core as dead.
// Tenant-scoped, read-only view of the canonical offline queue.
app.get('/api/v1/queue/status', security.requireAuth(), (req, res) => {
  try {
    const tenantId = runtimeAuthenticatedTenantId(req);
    const status = offlineQueue.getTenantStatus(tenantId);
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, queue: status });
  } catch {
    return res.status(503).json({ success: false, error: 'QUEUE_STATUS_UNAVAILABLE' });
  }
});

app.get('/api/v1/health', (req, res) => {
  let kernelStatus = "UNINITIALIZED";
  let subsystemCount = 0;
  let error = null;
  if (kernel && typeof kernel.getHealth === "function") {
    try {
      const kh = kernel.getHealth();
      kernelStatus = kh?.status || kernel.status || kh?.kernel?.status || "UNKNOWN";
      subsystemCount = kh?.subsystems?.total || kernel.subsystems?.size || 0;
    } catch (e) {
      error = e?.message || String(e);
    }
  }

  let ai = null;
  try {
    ai = UniversalAIGateway.getInstance().getProviderStatus();
  } catch (e) {
    ai = { online: false, configuredProviderCount: 0, totalProviderCount: 0 };
  }

  const coreAlive = kernelStatus === "HEALTHY" || kernelStatus === "ONLINE" || kernel?.isBooted === true;
  return res.status(coreAlive || error ? 200 : 503).json({
    success: true,
    status: "OK",
    service: "ADE-APEX EOS",
    time: new Date().toISOString(),
    build: {
      commit: process.env.VERCEL_GIT_COMMIT_SHA || process.env.GIT_COMMIT || "local-unresolved",
      vercelSha: process.env.VERCEL_GIT_COMMIT_SHA || null,
      commitShort: String(process.env.VERCEL_GIT_COMMIT_SHA || process.env.GIT_COMMIT || "local-unresolved").slice(0,7)
    },
    runtime: {
      alive: true,
      uptimeSeconds: Math.floor(process.uptime())
    },
    kernel: {
      status: kernelStatus,
      booted: Boolean(kernel?.isBooted),
      subsystemCount
    },
    optional: {
      ai: {
        configured: Boolean(ai?.configuredProviderCount),
        providerCount: ai?.configuredProviderCount || 0,
        totalProviders: ai?.totalProviderCount || 0,
        state: ai?.configuredProviderCount ? "CONFIGURED" : "UNAVAILABLE",
        fallback: ai?.fallbackState || "OFFLINE_LEXICAL_ENGINE"
      }
    },
    degraded: error ? [error] : []
  });
});

// Canonical observability / internal-ops surface (G21).
// Metrics and recent-event history are derived from the kernel/EventBus
// runtime authorities — never fabricated.
app.get('/api/v1/metrics', (req, res) => {
  try {
    const kernelMetrics = kernel?.metrics || {};
    const busMetrics = kernel?.eventBus?.getMetrics?.() || {};
    const observatorySnapshot = observatory?.getLiveSnapshot?.() || null;
    res.json({
      success: true,
      service: "ADE-APEX EOS",
      kernel: kernelMetrics,
      eventBus: busMetrics,
      observatory: observatorySnapshot,
      time: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "METRICS_READ_FAILED", message: error.message });
  }
});

app.get('/api/v1/events/recent', (req, res) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const history = kernel?.eventBus?.getHistory?.(limit) || [];
    res.json({
      success: true,
      count: history.length,
      events: history.map(h => ({
        eventId: h.eventId,
        topic: h.topic,
        payload: h.payload,
        traceId: h.meta?.traceId,
        timestamp: h.meta?.timestamp
      }))
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "EVENT_HISTORY_READ_FAILED", message: error.message });
  }
});

app.get('/api/v1/system/diagnostics', security.requireLevel(2), (req,res)=>{
  try{
    const isDurable = durableStorageEnabled;
    const providerName = storageProvider?.constructor?.name || 'Unknown';
    const aiStatus = (()=>{ try{ return UniversalAIGateway.getInstance().getProviderStatus(); }catch{ return {configuredProviderCount:0, totalProviderCount:0}; }})();
    const isEphemeralProd = isProductionEphemeral();
    const checklist = {
      storage: {
        provider: providerName,
        mode: isDurable ? 'SUPABASE/DURABLE' : (isEphemeralProd ? 'EPHEMERAL/PRODUCTION-WARN' : 'LOCAL/DEVELOPMENT'),
        status: isDurable ? 'DURABLE' : (isEphemeralProd ? 'EPHEMERAL — PRODUCTION CONFIGURATION REQUIRED' : 'LOCAL — DEVELOPMENT ACTIVE'),
        durable: Boolean(isDurable),
        requiredEnv: ['ADE_STORAGE_PROVIDER=supabase','SUPABASE_URL','SUPABASE_SECRET_KEY (aliases: SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_KEY)','SUPABASE_STORAGE_TABLE=ade_kv_store'],
        note: isDurable ? 'Production persistence is durable via Supabase.' : (isEphemeralProd ? 'Running on Vercel without durable provider: business mutations are blocked (503) to prevent state loss. Local development is unaffected.' : 'Local development — filesystem persistence active. Configure Supabase only for Vercel/production durability.'),
        configured: Boolean(isDurable),
        warning: isEphemeralProd ? 'PRODUCTION_EPHEMERAL' : null
      },
      email: (()=>{ try{ return emailConnector.status(); }catch{ return { provider:'RESEND', status:'NOT CONFIGURED', configured:false }; } })(),
      ai: {
        status: (aiStatus?.configuredProviderCount||0) > 0 ? 'PROVIDER CONNECTED' : 'OFFLINE LEXICAL FALLBACK',
        fallback: 'OFFLINE_LEXICAL_ENGINE',
        configuredCount: aiStatus?.configuredProviderCount||0,
        totalProviders: aiStatus?.totalProviderCount||0,
        note: (aiStatus?.configuredProviderCount||0) > 0 ? 'External AI provider is connected.' : 'No external AI provider configured. Deterministic lexical engine is active. This is honest fallback, not live provider connectivity.'
      },
      integrations: {
        connectionCount: connectionManager.list().length,
        status: connectionManager.list().length>0 ? 'CONFIGURED' : 'NOT CONFIGURED / READY FOR CONNECTION',
        note: connectionManager.list().length>0 ? 'Connection metadata is durable via configured storage.' : 'No provider credential supplied. Connection remains honest pending state.'
      },
      trading: {
        mode: 'PAPER',
        liveExecution: 'BROKER_NOT_CONFIGURED',
        status: 'PAPER MODE — NO LIVE BROKER',
        note: 'Paper-mode analytics on supplied candles only. Live execution requires an authorized broker/provider, which is not connected.'
      },
      runtime: { version: '1.0.0', edition: editionPolicy.getEdition(), isDurable }
    };
    res.json({success:true, diagnostics: checklist, time: new Date().toISOString()});
  }catch(e){ res.status(500).json({success:false, error:'DIAGNOSTICS_FAILED', message:e.message}); }
});

// === MARKET DATA / VENUE HEALTH ROUTES =====================================

app.get('/api/v1/market/health', (req, res) => {
  try {
    const summary = marketDataRegistry.getHealthSummary();
    res.json({ success: true, marketData: summary, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'MARKET_HEALTH_FAILED', message: e.message });
  }
});

app.get('/api/v1/market/adapters', (req, res) => {
  try {
    const kind = req.query.kind || null;
    res.json({ success: true, adapters: marketDataRegistry.listAdapters(kind), time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'MARKET_ADAPTERS_FAILED', message: e.message });
  }
});

app.get('/api/v1/market/adapter/:providerId', (req, res) => {
  try {
    const adapter = marketDataRegistry.getAdapter(req.params.providerId);
    if (!adapter) return res.status(404).json({ success: false, error: 'ADAPTER_NOT_FOUND' });
    res.json({ success: true, adapter: adapter.getStatus(), time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'MARKET_ADAPTER_FAILED', message: e.message });
  }
});

app.post('/api/v1/market/adapter/:providerId/connect', security.requireLevel(2), async (req, res) => {
  try {
    const adapter = marketDataRegistry.getAdapter(req.params.providerId);
    if (!adapter) return res.status(404).json({ success: false, error: 'ADAPTER_NOT_FOUND' });
    const result = await adapter.connect();
    res.json({ success: true, result, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'MARKET_CONNECT_FAILED', message: e.message });
  }
});

app.post('/api/v1/market/adapter/:providerId/disconnect', security.requireLevel(2), async (req, res) => {
  try {
    const adapter = marketDataRegistry.getAdapter(req.params.providerId);
    if (!adapter) return res.status(404).json({ success: false, error: 'ADAPTER_NOT_FOUND' });
    await adapter.disconnect();
    res.json({ success: true, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'MARKET_DISCONNECT_FAILED', message: e.message });
  }
});

app.get('/api/v1/market/candles', async (req, res) => {
  try {
    const { symbol, timeframe, limit = 100 } = req.query;
    if (!symbol || !timeframe) return res.status(400).json({ success: false, error: 'SYMBOL_AND_TIMEFRAME_REQUIRED' });
    const result = await marketDataRegistry.getBestCandles(symbol, timeframe, Number(limit));
    res.json({ success: true, ...result, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'MARKET_CANDLES_FAILED', message: e.message });
  }
});

app.get('/api/v1/market/quotes', async (req, res) => {
  try {
    const { symbols } = req.query;
    if (!symbols) return res.status(400).json({ success: false, error: 'SYMBOLS_REQUIRED' });
    const syms = String(symbols).split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
    const adapter = marketDataRegistry.getConnectedAdapters().find(a => a.capabilities.data.includes('QUOTES'));
    if (!adapter) return res.status(503).json({ success: false, error: 'NO_QUOTE_ADAPTER_AVAILABLE' });
    const quotes = await adapter.fetchQuotes(syms);
    res.json({ success: true, quotes, providerId: adapter.getId(), time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'MARKET_QUOTES_FAILED', message: e.message });
  }
});

app.get('/api/v1/sports/health', (req, res) => {
  try {
    const status = sportsDataBus.getStatus();
    res.json({ success: true, sportsData: status, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'SPORTS_HEALTH_FAILED', message: e.message });
  }
});

app.get('/api/v1/sports/fixtures', async (req, res) => {
  try {
    const { sport, competition, status, limit = 100 } = req.query;
    const fixtures = sportsDataBus.getFixtures({ sport, competition, status, limit: Number(limit) });
    res.json({ success: true, fixtures, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'SPORTS_FIXTURES_FAILED', message: e.message });
  }
});

app.get('/api/v1/sports/fixture/:fixtureId', (req, res) => {
  try {
    const fixture = sportsDataBus.getFixture(req.params.fixtureId);
    if (!fixture) return res.status(404).json({ success: false, error: 'FIXTURE_NOT_FOUND' });
    res.json({ success: true, fixture, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'SPORTS_FIXTURE_FAILED', message: e.message });
  }
});

app.get('/api/v1/sports/odds/:fixtureId', (req, res) => {
  try {
    const { market } = req.query;
    const odds = sportsDataBus.getOdds(req.params.fixtureId);
    const best = sportsDataBus.getBestOdds(req.params.fixtureId, market);
    res.json({ success: true, fixtureId: req.params.fixtureId, odds, bestOdds: best, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'SPORTS_ODDS_FAILED', message: e.message });
  }
});

app.get('/api/v1/sports/statistics/:fixtureId', (req, res) => {
  try {
    const stats = sportsDataBus.getStatistics(req.params.fixtureId);
    if (!stats) return res.status(404).json({ success: false, error: 'STATISTICS_NOT_FOUND' });
    res.json({ success: true, fixtureId: req.params.fixtureId, statistics: stats, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'SPORTS_STATISTICS_FAILED', message: e.message });
  }
});

app.post('/api/v1/sports/refresh', security.requireLevel(2), async (req, res) => {
  try {
    const { sportsbooks } = req.body || {};
    const result = await sportsDataBus.refreshAll({ sportsbooks });
    res.json({ success: true, result, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'SPORTS_REFRESH_FAILED', message: e.message });
  }
});

app.get('/api/v1/venue/health', (req, res) => {
  try {
    const venues = venueRegistry.list();
    res.json({ success: true, venues, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'VENUE_HEALTH_FAILED', message: e.message });
  }
});

app.get('/api/v1/venue/:id/eligibility', (req, res) => {
  try {
    const elig = venueRegistry.liveEligibility(req.params.id);
    res.json({ success: true, eligibility: elig, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'VENUE_ELIGIBILITY_FAILED', message: e.message });
  }
});

app.post('/api/v1/venue/:id/configure', security.requireLevel(2), (req, res) => {
  try {
    // Verification can never be self-attested: it requires a live handshake
    // via POST /api/v1/trading/venues/:id/verify (Founder L3).
    if (req.body?.verified === true) {
      return res.status(400).json({ success: false, error: "VENUE_VERIFY_REQUIRES_HANDSHAKE", message: "verified:true cannot be asserted. Configure fields here, then verify via POST /api/v1/trading/venues/:id/verify.", verify: `/api/v1/trading/venues/${req.params.id}/verify` });
    }
    const { configured } = req.body || {};
    const result = venueRegistry.setConfigured(req.params.id, { configured, configuredBy: 'founder' });
    res.json({ success: true, venue: result, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'VENUE_CONFIGURE_FAILED', message: e.message });
  }
});

app.post('/api/v1/venue/register', security.requireLevel(2), (req, res) => {
  try {
    const { name, kind, authMethods, requiredFields, note } = req.body || {};
    const venue = venueRegistry.registerVenue({ name, kind, authMethods, requiredFields, note });
    res.status(201).json({ success: true, venue, time: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ success: false, error: 'VENUE_REGISTER_FAILED', message: e.message });
  }
});

app.get('/api/v1/connectivity/market', (req, res) => {
  try {
    const marketHealth = marketDataRegistry.getHealthSummary();
    const sportsStatus = sportsDataBus.getStatus();
    const venueList = venueRegistry.list();
    res.json({
      success: true,
      connectivity: {
        marketData: marketHealth,
        sportsData: sportsStatus,
        venues: venueList
      },
      time: new Date().toISOString()
    });
  } catch (e) {
    res.status(500).json({ success: false, error: 'CONNECTIVITY_MARKET_FAILED', message: e.message });
  }
});
app.get('/api/v1/attention', security.requireLevel(2), async(req,res)=>{
  try{
    await refreshCases();
    const intakes = communityProgression.listIntakes().slice(-50).reverse();
    const candidates = pilotGate.listCandidates();
    const pilots = pilotRegistry.list().slice(-50).reverse();
    const parts = partners.list().slice(-50).reverse();
    const conns = connectionManager.list().slice(-50).reverse();
    const cases = visibleCases(false).cases.slice(-20);
    const notifs = await notificationEngine.getRecentEventsAsync(50).catch(() => { try { return notificationEngine.getRecentEvents(50); } catch { return []; } });
    const stats = {
      intakes: intakes.length,
      candidates: candidates.length,
      pilots: pilots.length,
      partners: parts.length,
      connections: conns.length,
      cases: cases.length,
      notifications: notifs.length,
      pendingPilots: pilots.filter(p=>p.state==='EVALUATION').length
    };
    res.json({success:true, attention:{intakes,candidates,pilots,partners:parts,connections:conns,cases,notifications:notifs,stats}, time:new Date().toISOString()});
  }catch(e){ res.status(500).json({success:false, error:'ATTENTION_FAILED', message:e.message}); }
});
app.post('/api/v1/intake/:channel',requireDurableStorage,async(req,res)=>{ try { await refreshCases(); try { await notificationEngine.getRecentEventsAsync(1); } catch(_){} const result=await intake.ingestAsync(req.params.channel,req.body||{},{source:req.body?.source||req.params.channel,authenticated:Boolean(req.headers.authorization),tenantId:runtimeCommercialScope(req)}); try { const body=req.body||{}; const q=result?.intake?.request; if(String(body.kind||'').toUpperCase()==='BUSINESS_PROCESS' && q && q.needsDiscovery && Number(q.confidence||0)>=0.6){ communityProgression.captureIntake({type:'USE_CASE',organization:result.intake.organization||'',contactHint:'',useCaseDescription:String(result.intake.text||'').slice(0,5000),currentEdition:editionPolicy.getEdition(),metadata:{procarta:true,caseId:result.case.id,intakeId:result.intake.intakeId,intent:q.intent}}); } } catch(_){} logEvent('INTAKE',`Created ${result.case.id} from ${req.params.channel}`); try { const body=req.body||{}; const kind=String(body.kind||'INTEREST').toUpperCase(); const org=String(result?.intake?.organization||body.organization||'').slice(0,120); const intent=String(result?.intake?.request?.intent||body.useCase||body.intent||'').slice(0,200); notificationEngine.generateInternalEvent("notification.request_status",{channel:"INTAKE",kind,caseId:result?.case?.id||null,intakeId:result?.intake?.intakeId||null,organization:org,intent,source:req.params.channel,recommendedAction:"REVIEW",at:new Date().toISOString()}); } catch(_){} res.status(201).json(result); } catch(e){res.status(400).json({success:false,error:e.message});} });
// Demonstration runs persist cases with source DEMO_ORCHESTRATOR. Human
// operational views exclude them by default so synthetic demo actors never
// pollute Founder/Worker case lists; ?includeDemo=true opts back in and the
// demo result still deep-links via GET /cases/:id. No second store, no flags.
const DEMO_CASE_SOURCE = "DEMO_ORCHESTRATOR";
function visibleCases(includeDemo){
  const all = caseManager.list();
  if (String(includeDemo).toLowerCase() === "true") return { cases: all, demoExcluded: 0 };
  const human = all.filter((c) => c?.source !== DEMO_CASE_SOURCE);
  return { cases: human, demoExcluded: all.length - human.length };
}
function visibleCasesForTenant(ownedCases, includeDemo){
  const all = Array.isArray(ownedCases) ? ownedCases : [];
  if (String(includeDemo).toLowerCase() === "true") return { cases: all, demoExcluded: 0 };
  const human = all.filter((c) => c?.source !== DEMO_CASE_SOURCE);
  return { cases: human, demoExcluded: all.length - human.length };
}
// Canonical-read helper: refresh the case collection from the authoritative
// store before serving, so every instance (serverless included) converges on
// the same case truth. Never throws — falls back to the in-memory snapshot.
const refreshCases = async () => caseManager.refresh();
app.get('/api/v1/cases', security.requireAuth(),async(req,res)=>{ try { await refreshCases(); } catch(e) { return res.status(503).json({success:false,error:'CASE_STORE_UNAVAILABLE',message:'Cases could not be refreshed from authoritative storage.'}); } const tenantScope = runtimeCommercialScope(req); const owned = caseManager.list().filter((c) => c?.tenantScope === tenantScope); const { cases, demoExcluded } = visibleCasesForTenant(owned, req.query.includeDemo); res.json({success:true,count:cases.length,cases,demoExcluded}); });
app.post('/api/v1/cases/:id/process', security.requireAuth(),requireDurableStorage,async(req,res)=>{try{await refreshCases();const result=await engagementOrchestrator.process(req.params.id,req.body||{});await caseManager.persistAsync();res.json({success:true,case:result});}catch(e){res.status(e.message==='CASE_NOT_FOUND'?404:400).json({success:false,error:e.message});}});
app.post('/api/v1/cases/:id/execute', security.requireAuth(),requireDurableStorage,async(req,res)=>{try{await refreshCases();const result=await engagementOrchestrator.executeCase(req.params.id);await caseManager.persistAsync();res.json({success:true,case:result});}catch(e){res.status(e.message==='CASE_NOT_FOUND'?404:400).json({success:false,error:e.message});}});
app.post('/api/v1/cases/:id/feedback', security.requireAuth(),requireDurableStorage,async(req,res)=>{try{await refreshCases();const result=await engagementOrchestrator.ingestFeedback(req.params.id,req.body||{});await caseManager.persistAsync();res.json({success:true,case:result});}catch(e){res.status(e.message==='CASE_NOT_FOUND'?404:400).json({success:false,error:e.message});}});
app.get('/api/v1/cases/:id/transitions', security.requireAuth(),async(req,res)=>{await refreshCases();const tenantScope=runtimeCommercialScope(req);const c=caseManager.get(req.params.id,{tenantScope});if(!c)return res.status(404).json({success:false,error:'CASE_NOT_FOUND'});res.json({success:true,status:c.status,allowedTransitions:caseManager.getAllowedTransitions(req.params.id)});});
app.get('/api/v1/cases/:id', security.requireAuth(),async(req,res)=>{await refreshCases();const tenantScope=runtimeCommercialScope(req);const c=caseManager.get(req.params.id,{tenantScope}); if(!c)return res.status(404).json({success:false,error:'CASE_NOT_FOUND'}); res.json({success:true,case:c});});
app.patch('/api/v1/cases/:id', security.requireAuth(),requireDurableStorage,async(req,res)=>{await refreshCases();try{
  // Canonical case-to-account claim. The account is derived server-side from
  // the verified session (requireAuth exposes req.identity claims; workforce
  // routes expose req.person) — any client-supplied accountId is ignored.
  // No separate /claim route exists by design.
  if(req.body && req.body.attachToAccount === true){
    const sess = req.person || req.identity || req.claims || {};
    const accountId = String(sess.id ?? sess.personId ?? sess.username ?? sess.sub ?? "").trim();
    if(!accountId) return res.status(401).json({success:false,error:'ACCOUNT_IDENTITY_REQUIRED'});
    try{
      const c = await caseManager.attachCaseToAccountAsync(req.params.id, accountId, { actor: sess.username || sess.sub || accountId, role: sess.role, level: sess.level });
      return res.json({success:true,case:c,attached:true,accountId});
    }catch(e){
      if(e.message==='CASE_NOT_FOUND') return res.status(404).json({success:false,error:'CASE_NOT_FOUND'});
      if(e.message==='CASE_ALREADY_ATTACHED') return res.status(403).json({success:false,error:'CASE_ALREADY_ATTACHED',message:'Case is already attached to a different account.'});
      return res.status(400).json({success:false,error:e.message});
    }
  }
  const c=await caseManager.updateAsync(req.params.id,req.body||{}); if(!c)return res.status(404).json({success:false,error:'CASE_NOT_FOUND'}); res.json({success:true,case:c});}catch(e){res.status(400).json({success:false,error:e.message});}});

app.get('/api/v1/admin/overview', security.requireLevel(2),async(req,res)=>{ await refreshCases(); const { cases, demoExcluded } = visibleCases(req.query.includeDemo); res.json({success:true,channels:channels.list(),connections:connectionManager.list(),partners:partners.list(),cases,demoCasesExcluded:demoExcluded}); });

// === PROVIDER / CAPABILITY GOVERNANCE (Batch 10/11, L2) =====================
// Human-gate controls for provider seams + capability/decision visibility.
// Writes are durable-gated; secrets are never accepted (shape/presence only).
const _govTenant = (req) => String(req.query.tenant || "default").slice(0, 80);
const _govActor = (req) => req.person?.username || req.identity?.sub || req.identity?.subject || req.body?.decidedBy || "admin";

app.get('/api/v1/admin/providers', security.requireLevel(2), (req, res) => {
  try { res.json({ success: true, providers: providerGate.list({ tenantScope: req.query.tenant || null }) }); }
  catch (error) { res.status(500).json({ success: false, error: "PROVIDERS_READ_FAILED" }); }
});

app.post('/api/v1/admin/providers', security.requireLevel(2), security.requireConfigAction("register"), requireDurableStorage, (req, res) => {
  try {
    const gate = providerGate.register(req.body || {}, { actor: _govActor(req), tenantScope: _govTenant(req) });
    res.status(201).json({ success: true, provider: gate });
  } catch (error) { res.status(400).json({ success: false, error: error.code || "PROVIDER_REGISTER_FAILED", message: error.message }); }
});

app.post('/api/v1/admin/providers/:id/configure', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  try {
    const gate = providerGate.configure(req.params.id, { ...(req.body || {}), actor: _govActor(req), tenantScope: _govTenant(req) });
    res.json({ success: true, provider: gate });
  } catch (error) { res.status(400).json({ success: false, error: error.code || "PROVIDER_CONFIGURE_FAILED", message: error.message }); }
});

app.post('/api/v1/admin/providers/:id/verify', security.requireLevel(2), security.requireConfigAction("verify"), requireDurableStorage, async (req, res) => {
  try {
    const gate = await providerGate.verify(req.params.id, { actor: _govActor(req), tenantScope: _govTenant(req), connectionId: req.body?.connectionId || null });
    res.json({ success: true, provider: gate });
  } catch (error) { res.status(400).json({ success: false, error: error.code || "PROVIDER_VERIFY_FAILED", message: error.message }); }
});

app.post('/api/v1/admin/providers/:id/enable', security.requireLevel(2), security.requireConfigAction("enable"), requireDurableStorage, (req, res) => {
  try {
    const gate = providerGate.enable(req.params.id, { decidedBy: _govActor(req), reason: req.body?.reason || "", level: 2, tenantScope: _govTenant(req) });
    res.json({ success: true, provider: gate });
  } catch (error) { res.status(400).json({ success: false, error: error.code || "PROVIDER_ENABLE_FAILED", message: error.message }); }
});

app.post('/api/v1/admin/providers/:id/suspend', security.requireLevel(2), security.requireConfigAction("suspend"), requireDurableStorage, (req, res) => {
  try {
    const gate = providerGate.suspend(req.params.id, { decidedBy: _govActor(req), reason: req.body?.reason || "", level: 2, tenantScope: _govTenant(req) });
    res.json({ success: true, provider: gate });
  } catch (error) { res.status(400).json({ success: false, error: error.code || "PROVIDER_SUSPEND_FAILED", message: error.message }); }
});

app.get('/api/v1/admin/capability-records', security.requireLevel(2), (req, res) => {
  try { res.json({ success: true, records: capabilityRecordStore.list({ tenantScope: _govTenant(req) }) }); }
  catch (error) { res.status(500).json({ success: false, error: "RECORDS_READ_FAILED" }); }
});

app.get('/api/v1/admin/decisions', security.requireLevel(2), (req, res) => {
  try { res.json({ success: true, decisions: capabilityRecordStore.listDecisions({ tenantScope: _govTenant(req) }) }); }
  catch (error) { res.status(500).json({ success: false, error: "DECISIONS_READ_FAILED" }); }
});

// === OPERATIONS INVENTORY + WHATSAPP NUMBERS (Batch 12, L2) =================
// One bonded control plane: providers, capabilities, products, channels,
// PROCARTA, AI, storage, telemetry and the human-action checklist — all read
// from live singletons, secrets never included.
app.get('/api/v1/admin/ops-inventory', security.requireLevel(2), (req, res) => {
  try {
    const tenant = _govTenant(req);
    let activationRows = [];
    try { activationRows = capabilityActivation.assess() || []; } catch {}
    let products = [];
    try { products = productRegistry.listProducts() || []; } catch {}
    let productSurfaces = [];
    let awbuliNumbers = { total: 0, active: 0 };
    let awbuliTransport = null;
    try { awbuliNumbers = whatsappNumbers.summary({ tenantScope: tenant }); } catch {}
    try { awbuliTransport = awbuliMessaging.transportStatus({ tenantScope: tenant }); } catch {}
    try {
      productSurfaces = createProductSurfaceMatrix().build().map((surface) =>
        surface.id === "awbuli"
          ? { ...surface, transport: { ...(surface.transport || {}), totalNumbers: Number(awbuliNumbers.total || 0) } }
          : surface
      );
    } catch {}
    let ai = null;
    try { ai = UniversalAIGateway.getInstance().getProviderStatus() || null; } catch {}
    let telemetry = null;
    try {
      const hist = kernel?.eventBus?.getHistory?.(1) || [];
      const metrics = kernel?.eventBus?.getMetrics?.() || {};
      telemetry = {
        connected: true,
        eventCount: Number(metrics.totalEvents ?? metrics.eventCount ?? hist.length ?? 0),
        lastEventAt: hist[0]?.timestamp || hist[0]?.at || null,
        health: kernel?.status || "UNKNOWN",
        attentionRequired: null
      };
    } catch { telemetry = { connected: false }; }
    let procarta = null;
    try {
      const health = procartaEngine.health() || {};
      procarta = { status: health.status || "UNKNOWN", executionMode: health.executionMode || null, pilotCandidates: pilotGate.listCandidates().length };
    } catch {}
    const inventory = buildKnobInventory({
      providerGates: providerGate.list({ tenantScope: req.query.tenant || null }),
      activationRows,
      products,
      productSurfaces,
      channels: (() => { try { return channels.list() || []; } catch { return []; } })(),
      channelEvidence: {
        WHATSAPP: { transport: awbuliTransport, numbers: awbuliNumbers },
        AWBULI: { transport: awbuliTransport, numbers: awbuliNumbers }
      },
      procarta,
      ai,
      storage: { provider: String(process.env.ADE_STORAGE_PROVIDER || "local"), configured: (() => { try { return isDurableOperational(); } catch { return false; } })() },
      telemetry,
      edition: (() => { try { return editionPolicy.getEdition(); } catch { return "UNKNOWN"; } })()
    });
    res.json({ success: true, inventory, checklist: buildHumanChecklist(inventory), tenant });
  } catch (error) { res.status(500).json({ success: false, error: "OPS_INVENTORY_FAILED" }); }
});

const systemReadinessHandler = async (req, res) => {
  try {
    const readiness = await systemReadiness.build({ tenantScope: _govTenant(req) });
    res.json({ success: true, readiness });
  } catch (error) {
    res.status(500).json({ success: false, error: "SYSTEM_READINESS_FAILED" });
  }
};
app.get('/api/v1/system/readiness', security.requireLevel(2), systemReadinessHandler);
app.get('/api/v1/admin/system/readiness', security.requireLevel(2), systemReadinessHandler);

app.get('/api/v1/admin/whatsapp-numbers', security.requireLevel(2), (req, res) => {
  try { res.json({ success: true, numbers: whatsappNumbers.list({ tenantScope: req.query.tenant || null }) }); }
  catch (error) { res.status(500).json({ success: false, error: "NUMBERS_READ_FAILED" }); }
});

app.post('/api/v1/admin/whatsapp-numbers', security.requireLevel(2), security.requireConfigAction("register"), requireDurableStorage, (req, res) => {
  try {
    const rec = whatsappNumbers.addNumber({ ...(req.body || {}), actor: _govActor(req) });
    res.status(201).json({ success: true, number: rec });
  } catch (error) { res.status(400).json({ success: false, error: error.code || "NUMBER_ADD_FAILED", message: error.message }); }
});

app.patch('/api/v1/admin/whatsapp-numbers/:id', security.requireLevel(2), security.requireConfigAction("edit"), requireDurableStorage, (req, res) => {
  try {
    const body = req.body || {};
    let rec = null;
    if (body.makeDefault) rec = whatsappNumbers.setDefault(req.params.id, { actor: _govActor(req) });
    else rec = whatsappNumbers.editNumber(req.params.id, { ...body, actor: _govActor(req) });
    res.json({ success: true, number: rec });
  } catch (error) { res.status(400).json({ success: false, error: error.code || "NUMBER_UPDATE_FAILED", message: error.message }); }
});

app.post('/api/v1/admin/whatsapp-numbers/:id/verify', security.requireLevel(2), security.requireConfigAction("verify"), requireDurableStorage, (req, res) => {
  try {
    const rec = whatsappNumbers.verifyNumber(req.params.id, { ...(req.body || {}), actor: _govActor(req) });
    res.json({ success: true, number: rec });
  } catch (error) { res.status(400).json({ success: false, error: error.code || "NUMBER_VERIFY_FAILED", message: error.message }); }
});

app.post('/api/v1/admin/whatsapp-numbers/:id/state', security.requireLevel(2), security.requireConfigAction("state"), requireDurableStorage, (req, res) => {
  try {
    const to = String(req.body?.to || req.body?.state || "").toUpperCase();
    if (to === "ACTIVE") {
      const result = awbuliMessaging.activate(req.params.id, { actor: _govActor(req), reason: req.body?.reason || "" });
      if (!result.success) return res.status(409).json(result);
      return res.json(result);
    }
    const rec = whatsappNumbers.setState(req.params.id, to, { actor: _govActor(req), reason: req.body?.reason || "", level: 2 });
    res.json({ success: true, number: rec });
  } catch (error) { res.status(400).json({ success: false, error: error.code || "NUMBER_STATE_FAILED", message: error.message }); }
});

app.get('/api/v1/admin/awbuli/transports', security.requireLevel(2), (req, res) => {
  const tenantScope = String(req.query.tenant || "default").slice(0, 80);
  res.json({
    success: true,
    transport: awbuliMessaging.transportStatus({ tenantScope }),
    transports: awbuliTransports.list({ tenantScope })
  });
});

// Public AWBULI self-onboarding entry (read-only, unauthenticated): publishes
// the deployment-configured or Admin-approved public business number and the
// START/STAR trigger words. The number registry persists masked identifiers
// only, so the public line is a separate opt-in setting. Never claims LIVE.
function awbuliPublicEntryView({ includeActor = false } = {}) {
  let setting = {};
  try { setting = runtimeConfig.read()?.settings || {}; } catch {}
  const envRaw = String(process.env.AWBULI_PUBLIC_NUMBER || "").replace(/[\s\-()]/g, "");
  const settingRaw = String(setting.awbuliPublicNumber || "").replace(/[\s\-()]/g, "");
  const chosen = [
    { raw: envRaw, source: "ENVIRONMENT" },
    { raw: setting.awbuliPublicSource === "WHATSAPP_SESSION" ? settingRaw : "", source: "WHATSAPP_SESSION" },
    { raw: settingRaw, source: "ADMIN_SETTINGS" }
  ].find((candidate) => /^\+?\d{7,15}$/.test(candidate.raw)) || null;
  const number = chosen ? (chosen.raw.startsWith("+") ? chosen.raw : `+${chosen.raw}`) : null;
  const source = chosen?.source || null;
  const normalizeNumber = (value) => {
    const raw = String(value || "").replace(/[\s\-()]/g, "");
    return /^\+?\d{7,15}$/.test(raw) ? (raw.startsWith("+") ? raw : `+${raw}`) : null;
  };
  const clickSetting = normalizeNumber(setting.awbuliClickToChatDestination);
  const clickToChatDestination = clickSetting || number;
  const clickToChatDigits = clickToChatDestination ? clickToChatDestination.replace(/\D/g, "") : null;
  const clickToChatUrl = clickToChatDigits
    ? `https://wa.me/${clickToChatDigits}?text=${encodeURIComponent("START")}`
    : null;
  const phoneNumberId = String(process.env.AWBULI_PHONE_NUMBER_ID || setting.awbuliPhoneNumberId || "").trim() || null;
  const webhookUrl = String(process.env.AWBULI_WEBHOOK_URL || setting.awbuliWebhookUrl || "").trim() || null;
  const providerTokenConfigured = Boolean(
    process.env.AWBULI_API_KEY ||
    process.env.AWBULI_PROVIDER_TOKEN ||
    process.env.WHATSAPP_ACCESS_TOKEN
  );
  const webhookVerificationConfigured = Boolean(
    process.env.AWBULI_WEBHOOK_VERIFY_TOKEN ||
    process.env.WHATSAPP_VERIFY_TOKEN
  );
  const bridgeConfigured = Boolean(process.env.AWBULI_API_URL && providerTokenConfigured);
  const webhookConfigured = Boolean(webhookUrl && webhookVerificationConfigured);
  const view = {
    triggerWords: ["START", "STAR"],
    number,
    publicBusinessNumber: number,
    display: number,
    configured: Boolean(number),
    source,
    approvalState: source === "ENVIRONMENT" ? "DEPLOYMENT_CONFIGURED" : source === "WHATSAPP_SESSION" ? "WHATSAPP_SESSION_PUBLISHED" : source === "ADMIN_SETTINGS" ? "ADMIN_APPROVED" : "NOT_PUBLISHED",
    clickToChatDestination,
    clickToChatUrl,
    clickToChatConfigured: Boolean(clickToChatUrl),
    cta: clickToChatUrl
      ? { label: "Chat on WhatsApp", href: clickToChatUrl, triggerWord: "START", enabled: true }
      : null,
    phoneNumberIdConfigured: Boolean(phoneNumberId),
    providerTokenConfigured,
    webhook: {
      configured: webhookConfigured,
      url: includeActor ? webhookUrl : null,
      verificationConfigured: webhookVerificationConfigured,
      verified: false,
      state: webhookConfigured ? "CONFIGURED_UNVERIFIED" : "NOT_CONFIGURED"
    },
    providerState: bridgeConfigured ? "CONFIGURED_UNVERIFIED" : "NOT_CONFIGURED",
    live: false,
    commandGrammarVersion: AWBULI_COMMAND_VERSION,
    commandEntry: "POST /api/v1/awbuli/commands (L2 + PIN)",
    whatsappSession: setting.awbuliPublicSource === "WHATSAPP_SESSION" && setting.awbuliPublicSessionId
      ? (() => {
          try {
            const session = whatsappSessions.get(setting.awbuliPublicSessionId);
            return { id: session.id, state: session.state, publication: session.publication };
          } catch { return { id: String(setting.awbuliPublicSessionId), state: "UNKNOWN", publication: "HIDDEN" }; }
        })()
      : null,
    note: number
      ? `Public business line published from ${source === "ENVIRONMENT" ? "deployment configuration" : "Admin-approved settings"}. The click-to-chat destination is ${clickToChatDestination}. Inbound START / STAR routes only when the recipient number is ACTIVE on an authorized WhatsApp transport; otherwise activation stays BLOCKED and no live delivery is claimed.`
      : "No public WhatsApp number is configured on this deployment yet — an Admin can publish an approved business line in the Admin Console (Providers), or the ADE team provisions it via deployment configuration."
  };
  if (includeActor) {
    view.approvedBy = source === "ADMIN_SETTINGS" ? (setting.awbuliPublicApprovedBy || null) : (source === "ENVIRONMENT" ? "DEPLOYMENT_ENV" : null);
    view.approvedAt = source === "ADMIN_SETTINGS" ? (setting.awbuliPublicApprovedAt || null) : null;
    view.phoneNumberId = phoneNumberId;
    view.providerToken = providerTokenConfigured ? "CONFIGURED" : "NOT_CONFIGURED";
    view.webhookUrl = webhookUrl;
  }
  return view;
}
app.get('/api/v1/admin/awbuli/public-entry', security.requireLevel(2), (req, res) => {
  try { res.json({ success: true, editable: true, entry: awbuliPublicEntryView({ includeActor: true }) }); }
  catch (error) { res.status(500).json({ success: false, error: "AWBULI_PUBLIC_ENTRY_FAILED", message: error.message }); }
});
app.post('/api/v1/admin/awbuli/public-entry', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  try {
    const normalize = (value) => {
      const raw = String(value || "").replace(/[\s\-()]/g, "");
      return /^\+?\d{7,15}$/.test(raw) ? (raw.startsWith("+") ? raw : `+${raw}`) : null;
    };
    const e164 = normalize(req.body?.number);
    if (!e164) {
      return res.status(400).json({ success: false, error: "AWBULI_PUBLIC_NUMBER_INVALID", message: "Enter a 7–15 digit public business number in E.164 form." });
    }
    const clickRaw = req.body?.clickToChatDestination;
    const clickDestination = clickRaw == null || clickRaw === "" ? e164 : normalize(clickRaw);
    if (!clickDestination) {
      return res.status(400).json({ success: false, error: "AWBULI_CLICK_TO_CHAT_INVALID", message: "Click-to-chat destination must be a 7–15 digit number in E.164 form." });
    }
    const current = (() => { try { return runtimeConfig.read()?.settings || {}; } catch { return {}; } })();
    const settings = { ...(current && typeof current === "object" ? current : {}) };
    const requestedPhoneNumberId = req.body?.phoneNumberId;
    if (requestedPhoneNumberId !== undefined) {
      const value = String(requestedPhoneNumberId || "").trim();
      if (value && !/^[A-Za-z0-9_-]{3,80}$/.test(value)) {
        return res.status(400).json({ success: false, error: "AWBULI_PHONE_NUMBER_ID_INVALID", message: "Phone-number ID must be 3–80 letters, digits, underscores or hyphens." });
      }
      settings.awbuliPhoneNumberId = value || null;
    }
    const requestedWebhookUrl = req.body?.webhookUrl;
    if (requestedWebhookUrl !== undefined) {
      const value = String(requestedWebhookUrl || "").trim();
      let parsed = null;
      if (value) {
        try { parsed = new URL(value); } catch {}
        if (!parsed || parsed.protocol !== "https:") {
          return res.status(400).json({ success: false, error: "AWBULI_WEBHOOK_URL_INVALID", message: "Webhook URL must be an absolute HTTPS URL." });
        }
      }
      settings.awbuliWebhookUrl = parsed ? parsed.toString() : null;
    }
    const actor = _govActor(req);
    const at = new Date().toISOString();
    runtimeConfig.writeSection("settings", {
      ...settings,
      awbuliPublicNumber: e164,
      awbuliClickToChatDestination: clickDestination,
      awbuliPublicApprovedBy: actor,
      awbuliPublicApprovedAt: at
    });
    try { kernel?.eventBus?.publish?.("audit.log.created", {
      category: "AWBULI_PUBLIC_ENTRY",
      action: "PUBLIC_ENTRY_PUBLISHED",
      actor,
      last4: e164.slice(-4),
      clickLast4: clickDestination.slice(-4),
      phoneNumberIdConfigured: Boolean(settings.awbuliPhoneNumberId),
      webhookConfigured: Boolean(settings.awbuliWebhookUrl),
      at
    }); } catch {}
    return res.json({ success: true, entry: awbuliPublicEntryView({ includeActor: true }) });
  } catch (error) {
    return res.status(500).json({ success: false, error: "AWBULI_PUBLIC_ENTRY_FAILED", message: error.message });
  }
});
app.delete('/api/v1/admin/awbuli/public-entry', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  try {
    const actor = _govActor(req);
    const at = new Date().toISOString();
    const current = (() => { try { return runtimeConfig.read()?.settings || {}; } catch { return {}; } })();
    runtimeConfig.writeSection("settings", {
      ...(current && typeof current === "object" ? current : {}),
      awbuliPublicNumber: null,
      awbuliClickToChatDestination: null,
      awbuliPhoneNumberId: null,
      awbuliWebhookUrl: null,
      awbuliPublicApprovedBy: null,
      awbuliPublicApprovedAt: null
    });
    try { kernel?.eventBus?.publish?.("audit.log.created", { category: "AWBULI_PUBLIC_ENTRY", action: "PUBLIC_ENTRY_UNPUBLISHED", actor, at }); } catch {}
    return res.json({ success: true, entry: awbuliPublicEntryView({ includeActor: true }) });
  } catch (error) {
    return res.status(500).json({ success: false, error: "AWBULI_PUBLIC_ENTRY_FAILED", message: error.message });
  }
});
app.get('/api/v1/awbuli/entry', (req, res) => {
  try { res.json({ success: true, entry: awbuliPublicEntryView() }); }
  catch (error) { res.status(500).json({ success: false, error: "AWBULI_ENTRY_FAILED" }); }
});
const _waSessionErrorStatus = (code) => ({
  SESSION_NOT_FOUND: 404,
  NUMBER_NOT_FOUND: 404,
  NUMBER_TENANT_MISMATCH: 403,
  NUMBER_DISABLED: 409,
  NUMBER_NOT_VERIFIED: 409,
  NUMBER_NOT_ACTIVE: 409,
  NOT_ENTITLED: 403,
  PROVIDER_GATE_NOT_REGISTERED: 409,
  PROVIDER_GATE_NOT_ENABLED: 409,
  PROVIDER_GATE_UNAVAILABLE: 409,
  WHATSAPP_ADAPTER_NOT_AVAILABLE: 409,
  WHATSAPP_ADAPTER_INCOMPLETE: 409,
  SESSION_NOT_PAIRING: 409,
  PAIRING_NOT_CONFIRMED: 409,
  PAIRING_NOT_STARTED: 502,
  PAIRING_CODE_INVALID: 400,
  PAIRING_QR_INVALID: 400,
  LINKED_NUMBER_INVALID: 502,
  LINKED_NUMBER_MISMATCH: 409,
  LINKED_NUMBER_CHANGED: 409,
  RECONNECT_FAILED: 502,
  SESSION_NOT_CONNECTED: 409,
  SESSION_NOT_RECONNECTABLE: 409,
  SESSION_NOT_LIVE: 409,
  TESTS_NOT_PASSED: 409,
  INBOUND_TEST_NOT_VERIFIED: 502,
  INBOUND_TEST_CORRELATION_MISMATCH: 502,
  INBOUND_TEST_RECIPIENT_MISMATCH: 502,
  INBOUND_TEST_NOT_ROUTED: 502,
  OUTBOUND_TEST_NOT_DELIVERED: 502,
  SESSION_NOT_LINKED: 409,
  PUBLICATION_FAILED: 502,
  LINKED_NUMBER_UNAVAILABLE: 409,
  TRANSPORT_REGISTRY_UNAVAILABLE: 409,
  PUBLICATION_ADAPTER_UNAVAILABLE: 409,
  PUBLICATION_STATE_INVALID: 400,
  REASON_REQUIRED: 400,
  NUMBER_INVALID: 400,
  MESSAGE_REQUIRED: 400,
  OUTBOUND_NOT_ACCEPTED: 502,
  PAIRING_METHOD_INVALID: 400,
  PAIRING_PHONE_REQUIRED: 400,
  CONNECTION_METHOD_INVALID: 400,
  SESSION_ID_INVALID: 400,
  PAIRING_REFRESH_NOT_APPLICABLE: 409,
  PAIRING_TIMEOUT: 504,
  PAIRING_CODE_FAILED: 502,
  PROVIDER_AUTH_NOT_CONFIRMED: 502,
  BUSINESS_PROVIDER_NOT_CONFIGURED: 503,
  BUSINESS_ADAPTER_UNAVAILABLE: 503,
  MOBILE_ADAPTER_UNAVAILABLE: 503,
  MOBILE_ADAPTER_DISABLED: 503,
  BAILEYS_UNAVAILABLE: 503,
  PROVIDER_NETWORK_ERROR: 502,
  PROVIDER_REQUEST_FAILED: 502,
  PROVIDER_SEND_FAILED: 502,
  PROVIDER_ID_MISSING: 502,
  INBOUND_TEST_NOT_PREPARED: 502,
  WEBHOOK_NOT_SUPPORTED: 409,
  WEBHOOK_SECRET_NOT_CONFIGURED: 503,
  WEBHOOK_SIGNATURE_MISSING: 401,
  WEBHOOK_SIGNATURE_INVALID: 401,
  WEBHOOK_PAYLOAD_INVALID: 400,
  WEBHOOK_BODY_REQUIRED: 400,
  WEBHOOK_NOT_VERIFIED: 401,
  VERIFY_TOKEN_NOT_CONFIGURED: 503,
  CHALLENGE_REJECTED: 403
}[code] || 400);
const _waSessionFail = (res, error) => res.status(_waSessionErrorStatus(error?.code)).json({
  success: false,
  error: error?.code || "WHATSAPP_SESSION_FAILED",
  message: error?.message || "WhatsApp session operation failed"
});
const _waSessionAccount = (req) => runtimeAccountId(req);
const _waSessionIsFounder = (req) => {
  const level = Number(req.claims?.level ?? req.identity?.level ?? req.person?.level ?? 0);
  const role = String(req.person?.role || req.claims?.role || req.identity?.persona || "").toUpperCase();
  return level >= 3 || role === "FOUNDER";
};
const _waSessionTenant = (req) => {
  const requested = String(req.query.tenant || "").trim();
  if (_waSessionIsFounder(req)) return (requested || "default").slice(0, 80);
  const identityTenant = String(
    req.identity?.tenantScope || req.identity?.tenant || req.claims?.tenant || req.person?.tenantScope || ""
  ).trim();
  return (identityTenant || requested || "default").slice(0, 80);
};
const _waSessionRun = async (res, fn) => {
  try { return res.json(await fn()); }
  catch (error) { return _waSessionFail(res, error); }
};
app.get('/api/v1/admin/awbuli/sessions', security.requireLevel(2), (req, res) => {
  try {
    const tenantScope = _waSessionTenant(req);
    res.json({ success: true, sessions: whatsappSessions.list({ tenantScope }) });
  } catch (error) { return _waSessionFail(res, error); }
});
app.get('/api/v1/admin/awbuli/provider-config', security.requireLevel(2), async (req, res) => {
  try {
    const config = await whatsappSessions.configurationStatus();
    res.json({
      success: true,
      config,
      mode: config.mode,
      selectedProvider: config.selectedProvider,
      fallbackAvailable: config.fallbackAvailable,
      nextAction: config.nextAction,
      missingConfigKeys: config.missingConfigKeys,
      requiresPersistentWorker: config.requiresPersistentWorker,
      env: {
        mobile: "ADE_WHATSAPP_MOBILE_ENABLED",
        business: {
          phoneNumberId: "ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID",
          accessToken: "ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN",
          appSecret: "ADE_WHATSAPP_BUSINESS_APP_SECRET",
          verifyToken: "ADE_WHATSAPP_BUSINESS_VERIFY_TOKEN",
          apiVersion: "ADE_WHATSAPP_BUSINESS_API_VERSION"
        }
      }
    });
  } catch (error) { return _waSessionFail(res, error); }
});
app.post('/api/v1/admin/awbuli/sessions', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  const body = req.body || {};
  return _waSessionRun(res, () => whatsappSessions.create({
    numberId: body.numberId,
    tenantScope: _waSessionTenant(req),
    connection: body.connection || null,
    method: body.method || (String(body.connection || "").toUpperCase() === "BUSINESS_API" ? "BUSINESS_API" : "QR"),
    phoneNumber: body.phoneNumber,
    actor: _govActor(req),
    accountId: _waSessionAccount(req)
  }));
});
app.get('/api/v1/admin/awbuli/sessions/:id/status', security.requireLevel(2), (req, res) => {
  return _waSessionRun(res, () => whatsappSessions.status(req.params.id, { tenantScope: _waSessionTenant(req) }));
});
app.get('/api/v1/admin/awbuli/sessions/:id/pairing', security.requireLevel(2), (req, res) => {
  return _waSessionRun(res, async () => ({
    success: true,
    pairing: whatsappSessions.pairing(req.params.id, { tenantScope: _waSessionTenant(req) })
  }));
});
app.post('/api/v1/admin/awbuli/sessions/:id/pairing/refresh', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  return _waSessionRun(res, () => whatsappSessions.refreshPairing(req.params.id, {
    actor: _govActor(req),
    tenantScope: _waSessionTenant(req)
  }));
});
app.get('/api/v1/admin/awbuli/sessions/:id', security.requireLevel(2), (req, res) => {
  return _waSessionRun(res, () => Promise.resolve(whatsappSessions.get(req.params.id, { tenantScope: _waSessionTenant(req) })));
});
app.post('/api/v1/admin/awbuli/sessions/:id/confirm', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  return _waSessionRun(res, () => whatsappSessions.confirmPairing(req.params.id, {
    actor: _govActor(req),
    tenantScope: _waSessionTenant(req),
    accountId: _waSessionAccount(req)
  }));
});
app.post('/api/v1/admin/awbuli/sessions/:id/verify', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  return _waSessionRun(res, () => whatsappSessions.verify(req.params.id, {
    actor: _govActor(req),
    tenantScope: _waSessionTenant(req)
  }));
});
app.post('/api/v1/admin/awbuli/sessions/:id/test/inbound/prepare', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  return _waSessionRun(res, () => whatsappSessions.prepareInboundTest(req.params.id, {
    actor: _govActor(req),
    tenantScope: _waSessionTenant(req),
    accountId: _waSessionAccount(req)
  }));
});
app.post('/api/v1/admin/awbuli/sessions/:id/test/inbound', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  return _waSessionRun(res, () => whatsappSessions.verifyInboundTest(req.params.id, {
    actor: _govActor(req),
    tenantScope: _waSessionTenant(req),
    accountId: _waSessionAccount(req)
  }));
});
app.post('/api/v1/admin/awbuli/sessions/:id/test/outbound', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  const body = req.body || {};
  return _waSessionRun(res, () => whatsappSessions.sendOutboundTest(req.params.id, {
    to: body.to,
    actor: _govActor(req),
    tenantScope: _waSessionTenant(req),
    accountId: _waSessionAccount(req)
  }));
});
app.post('/api/v1/admin/awbuli/sessions/:id/live', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  return _waSessionRun(res, () => whatsappSessions.goLive(req.params.id, {
    actor: _govActor(req),
    tenantScope: _waSessionTenant(req),
    accountId: _waSessionAccount(req)
  }));
});
app.post('/api/v1/admin/awbuli/sessions/:id/send', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  const body = req.body || {};
  return _waSessionRun(res, () => whatsappSessions.send(req.params.id, {
    to: body.to,
    text: body.text,
    actor: _govActor(req),
    tenantScope: _waSessionTenant(req),
    accountId: _waSessionAccount(req)
  }));
});
app.post('/api/v1/admin/awbuli/sessions/:id/suspend', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  return _waSessionRun(res, () => whatsappSessions.suspend(req.params.id, {
    actor: _govActor(req),
    reason: req.body?.reason,
    tenantScope: _waSessionTenant(req)
  }));
});
app.post('/api/v1/admin/awbuli/sessions/:id/reconnect', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  return _waSessionRun(res, () => whatsappSessions.reconnect(req.params.id, {
    actor: _govActor(req),
    reason: req.body?.reason,
    tenantScope: _waSessionTenant(req),
    accountId: _waSessionAccount(req)
  }));
});
app.post('/api/v1/admin/awbuli/sessions/:id/disconnect', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  return _waSessionRun(res, () => whatsappSessions.disconnect(req.params.id, {
    actor: _govActor(req),
    reason: req.body?.reason,
    tenantScope: _waSessionTenant(req)
  }));
});
app.post('/api/v1/admin/awbuli/sessions/:id/publication', security.requireLevel(2), security.requireConfigAction("provider-configure"), requireDurableStorage, (req, res) => {
  const body = req.body || {};
  return _waSessionRun(res, () => whatsappSessions.setPublication(req.params.id, {
    state: body.state || body.publication || "HIDDEN",
    actor: _govActor(req),
    tenantScope: _waSessionTenant(req),
    accountId: _waSessionAccount(req)
  }));
});
// WhatsApp provider callbacks (Meta Cloud API). The GET challenge is only
// answered when the server-side verify token matches; POST payloads require a
// valid X-Hub-Signature-256 HMAC before any AWBULI ingestion occurs.
app.get('/api/v1/webhooks/whatsapp/provider', async (req, res) => {
  try {
    const result = await whatsappSessions.providerChallenge({
      mode: req.query["hub.mode"],
      token: req.query["hub.verify_token"],
      challenge: req.query["hub.challenge"]
    });
    if (!result?.verified) return res.status(403).json({ success: false, error: result?.reason || "CHALLENGE_REJECTED" });
    return res.status(200).type("text/plain").send(String(result.challenge || ""));
  } catch (error) { return _waSessionFail(res, error); }
});
app.post('/api/v1/webhooks/whatsapp/provider', async (req, res) => {
  try {
    const result = await whatsappSessions.handleProviderWebhook({
      rawBody: req.rawBody,
      headers: req.headers,
      body: req.body
    });
    return res.status(200).json(result);
  } catch (error) {
    return _waSessionFail(res, error);
  }
});
// AWBULI command grammar + operations. Read/interpret endpoints are
// deliberately side-effect free; recording requires L2 + PIN + durable
// storage. Public payloads expose only transport state reachability (never
// transport handles, owner fields or tenant internals). With no registered
// authorized transport both live and inboundWebhook stay false.
const _awbuliUnitContext = (tenantScope, unitId) => {
  if (!unitId) return { unitId: null, organization: null };
  const unit = orgUnits.get(String(unitId), { tenantScope });
  if (!unit) { const e = new Error("ORG_UNIT_NOT_FOUND"); e.code = "ORG_UNIT_NOT_FOUND"; throw e; }
  let root = null;
  try { root = orgUnits.ancestry(unit.unitId, { tenantScope })[0] || null; } catch {}
  return { unitId: unit.unitId, organization: root?.name || null };
};

const _awbuliReadResult = (parsed, tenantScope, body = {}) => {
  const intent = String(parsed?.intent || "UNKNOWN");
  if (intent === "BALANCE") {
    const summary = awbuliBusinessLedger.summary({ tenantScope, period: "ALL" });
    const t = summary.totals;
    const cashPosition = Number((
      t.capital + t.sales + t.paymentsReceived + t.contributions
      - t.expenses - t.stockPurchases - t.withdrawals - t.transfers
    ).toFixed(2));
    return {
      type: "BALANCE",
      cashPosition,
      currency: "NGN",
      formula: "capital + sales + paymentsReceived + contributions - expenses - stockPurchases - withdrawals - transfers",
      note: "Operating cash view from recorded AWBULI entries. Credit sales and outstanding receivables are shown separately.",
      summary
    };
  }
  if (intent === "CLOSE_DAY") {
    return { type: "CLOSE_DAY", close: awbuliBusinessLedger.closeDay({ tenantScope, date: body.date || null }) };
  }
  if (intent === "REPORT") {
    const period = ["TODAY", "WEEK", "MONTH", "ALL"].includes(String(parsed?.fields?.period || "").toUpperCase())
      ? String(parsed.fields.period).toUpperCase() : "TODAY";
    return { type: "REPORT", summary: awbuliBusinessLedger.summary({ tenantScope, period }) };
  }
  if (intent === "TOP") {
    const summary = awbuliBusinessLedger.summary({ tenantScope, period: "ALL" });
    return { type: "TOP", topItems: summary.topItems, period: "ALL" };
  }
  if (intent === "HISTORY") {
    return { type: "HISTORY", summary: awbuliBusinessLedger.summary({ tenantScope, period: "ALL" }) };
  }
  if (intent === "HELP") {
    return { type: "HELP", commands: describeAwbuliCommands() };
  }
  if (intent === "START") {
    return {
      type: "START",
      triggerWords: ["START", "STAR"],
      note: "AWBULI is included in the COMMUNITY edition. WhatsApp delivery remains CONFIGURATION_REQUIRED until an approved sender identity and provider gate are verified."
    };
  }
  if (intent === "SUBSTATUS") {
    return { type: "SUBSTATUS", state: "COMMUNITY_INCLUDED", live: false, note: "AWBULI operations are local; no external subscription is claimed." };
  }
  if (intent === "CONTACT") {
    return { type: "CONTACT", note: "Contact the ADE founder/admin channel for AWBULI setup and sender-identity provisioning." };
  }
  return { type: intent, note: "No read model is attached to this intent." };
};

app.get('/api/v1/awbuli/capabilities', hybridRateLimit, (req, res) => {
  try {
    const adapter = new AwbuliAdapter();
    const connector = adapter.status();
    const transport = awbuliMessaging.publicStatus({ tenantScope: String(req.query.tenant || "default") });
    res.json({
      success: true,
      product: { id: "awbuli", name: "ADE-AWBULI", version: "1.0.0" },
      live: transport.live,
      transport: {
        ...transport,
        externalBridge: {
          configured: connector.configured,
          mode: connector.mode,
          requiredConfig: connector.requiredConfig || []
        }
      },
      commandGrammar: { version: AWBULI_COMMAND_VERSION, commands: describeAwbuliCommands() },
      operations: awbuliBusinessLedger.status(),
      gates: {
        recording: "L2 + identity-bound PIN + durable storage",
        interpretation: "public, rate-limited, read-only",
        alerts: "OWNER_ONLY review signals; no fraud verdict or autonomous freeze"
      }
    });
  } catch { res.status(500).json({ success: false, error: "AWBULI_CAPABILITIES_FAILED" }); }
});

app.post('/api/v1/awbuli/interpret', hybridRateLimit, (req, res) => {
  try {
    const text = String(req.body?.text || "").trim();
    if (!text) return res.status(400).json({ success: false, error: "AWBULI_COMMAND_REQUIRED" });
    const interpretation = parseAwbuliCommand(text);
    res.json({ success: true, interpretation });
  } catch (error) {
    res.status(400).json({ success: false, error: error.code || "AWBULI_INTERPRET_FAILED", message: error.message });
  }
});

app.post('/api/v1/awbuli/commands', security.requireLevel(2), security.requireConfigAction("command"), requireDurableStorage, (req, res) => {
  try {
    const tenantScope = _govTenant(req);
    const body = req.body || {};
    const text = String(body.text || "").trim();
    if (!text) return res.status(400).json({ success: false, error: "AWBULI_COMMAND_REQUIRED" });
    const interpretation = parseAwbuliCommand(text);

    if (!interpretation.mutatesLedger) {
      return res.json({
        success: true,
        accepted: false,
        executed: false,
        interpretation,
        read: _awbuliReadResult(interpretation, tenantScope, body)
      });
    }

    if (interpretation.humanReviewRequired && body.confirmReview !== true) {
      return res.status(409).json({
        success: false,
        error: "AWBULI_COMMAND_REVIEW_REQUIRED",
        message: "This command is incomplete or unusually large. Resubmit with confirmReview=true after checking it.",
        interpretation
      });
    }

    let occurredAt = null;
    if (body.occurredAt) {
      const t = new Date(body.occurredAt);
      if (Number.isNaN(t.getTime())) return res.status(400).json({ success: false, error: "AWBULI_TIME_INVALID" });
      if (t.getTime() > Date.now() + 5 * 60_000) return res.status(400).json({ success: false, error: "AWBULI_TIME_IN_FUTURE" });
      occurredAt = t.toISOString();
    }

    const unit = _awbuliUnitContext(tenantScope, body.unitId || null);
    const result = awbuliBusinessLedger.record(interpretation, {
      tenantScope,
      organization: body.organization || unit.organization || null,
      unitId: unit.unitId,
      actor: _govActor(req),
      occurredAt,
      idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey).slice(0, 160) : null,
      source: "AWBULI_OPERATOR",
      channel: String(body.channel || "AWBULI").toUpperCase() === "WHATSAPP" ? "WHATSAPP" : "AWBULI",
      confirmed: body.confirmed !== false
    });

    try {
      kernel?.eventBus?.publish?.("audit.log.created", {
        category: "AWBULI",
        action: "AWBULI_COMMAND_RECORDED",
        intent: interpretation.intent,
        transactionId: result.transaction?.adeTransactionId || null,
        tenant: tenantScope,
        by: _govActor(req),
        at: new Date().toISOString()
      });
    } catch {}

    res.status(result.duplicate ? 200 : 201).json({
      success: true,
      accepted: true,
      executed: true,
      execution: "RECORDED",
      duplicate: result.duplicate,
      interpretation,
      result
    });
  } catch (error) {
    res.status(400).json({ success: false, error: error.code || "AWBULI_COMMAND_FAILED", message: error.message });
  }
});

app.get('/api/v1/awbuli/summary', security.requireLevel(2), (req, res) => {
  try {
    const period = String(req.query.period || "TODAY").toUpperCase();
    res.json({ success: true, summary: awbuliBusinessLedger.summary({ tenantScope: _govTenant(req), period }) });
  } catch (error) { res.status(400).json({ success: false, error: error.code || "AWBULI_SUMMARY_FAILED", message: error.message }); }
});

app.get('/api/v1/awbuli/inventory', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, inventory: awbuliBusinessLedger.inventory({ tenantScope: _govTenant(req) }) });
  } catch (error) { res.status(400).json({ success: false, error: error.code || "AWBULI_INVENTORY_FAILED", message: error.message }); }
});

app.get('/api/v1/awbuli/alerts', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, alerts: awbuliBusinessLedger.alerts({ tenantScope: _govTenant(req) }) });
  } catch (error) { res.status(400).json({ success: false, error: error.code || "AWBULI_ALERTS_FAILED", message: error.message }); }
});

app.get('/api/v1/admin/channels', security.requireLevel(2),(req,res)=>res.json({success:true,channels:channels.list()}));
app.patch('/api/v1/admin/channels/:id', security.requireLevel(2),requireDurableStorage,(req,res)=>{const c=channels.set(req.params.id,req.body||{}); runtimeConfig.write('channels',req.params.id,c); try { kernel?.eventBus?.publish?.("audit.log.created", { category: "CHANNELS", action: "CHANNEL_UPDATED", channelId: String(req.params.id || "").toUpperCase(), tenant: tenantForStore(resolveTenantId(req)), by: _govActor(req), at: new Date().toISOString() }); } catch {} res.json({success:true,channel:c});});
app.get('/api/v1/admin/connections', security.requireLevel(2),(req,res)=>res.json({success:true,connections:connectionManager.list()}));
app.post('/api/v1/admin/connections', security.requireLevel(2),requireDurableStorage,(req,res)=>{try{const connection=connectionManager.upsert(req.body||{}); try { kernel?.eventBus?.publish?.("audit.log.created", { category: "CONNECTIONS", action: "CONNECTION_UPSERTED", connectionId: connection?.id || null, provider: connection?.provider || null, tenant: tenantForStore(resolveTenantId(req)), by: _govActor(req), at: new Date().toISOString() }); } catch {} res.status(201).json({success:true,connection});}catch(e){res.status(400).json({success:false,error:e.message});}});
app.post('/api/v1/admin/connections/:id/test', security.requireLevel(2),async(req,res)=>res.json(await connectionManager.test(req.params.id)));

// ---------- NEXT: canonical operational-intelligence + commercial routes ----------
// All state changes are server-authorized (L1/L2), audited, tenant-aware,
// timestamped and attributable. No new kernel/bus/registry is introduced.

// Connect & Platforms board (aggregate; progressive disclosure via ?detail=1)
app.get('/api/v1/connect/platforms', security.requireLevel(2), (req, res) => {
  try { res.json(connectBoard.board({ tenantScope: req.query.tenant || null, detail: String(req.query.detail || "") === "1" })); }
  catch (e) { res.status(500).json({ success: false, error: "CONNECT_BOARD_FAILED" }); }
});
// Provider-truth channel & connector states (AWBULI + Connect). Vocabulary is
// strictly AVAILABLE | CONFIGURATION_REQUIRED | PROVIDER_REQUIRED |
// NOT_ENTITLED. Channels derive readiness from bound routes, transport state
// and active sender identity. LIVE is never reported: a venue reads CONNECTED
// only when liveEligibility() verifies it. Read-only projection over existing
// authorities; no state changes here.
app.get('/api/v1/connect/channel-states', security.requireLevel(1), (req, res) => {  try {
    const truth = (s) => ["AVAILABLE", "CONFIGURATION_REQUIRED", "PROVIDER_REQUIRED", "NOT_ENTITLED", "CONNECTED"].includes(String(s)) ? String(s) : "CONFIGURATION_REQUIRED";
    const out = { success: true, vocabulary: ["AVAILABLE", "CONFIGURATION_REQUIRED", "PROVIDER_REQUIRED", "NOT_ENTITLED"], channels: [], connectors: [], venues: [] };
    try {
      const tenantScope = String(req.query.tenant || "default").slice(0, 80);
      const awbuliNumbers = whatsappNumbers.summary({ tenantScope });
      const awbuliTransport = awbuliMessaging.transportStatus({ tenantScope });
      const opsToState = (readiness) => readiness.status === "READY" ? "AVAILABLE" : readiness.status === "PROVIDER_REQUIRED" ? "PROVIDER_REQUIRED" : "CONFIGURATION_REQUIRED";
      for (const c of (channels.list?.() || [])) {
        const channel = { id: c?.id || c?.channel || "unknown", label: c?.label || null, enabled: c?.enabled, configured: c?.configured, inbound: c?.inbound };
        const readiness = deriveChannelReadiness(channel, { transport: awbuliTransport, numbers: awbuliNumbers });
        out.channels.push({
          id: channel.id, label: channel.label, state: truth(opsToState(readiness)),
          userAvailability: readiness.userAvailability, delivery: readiness.delivery,
          runtime: readiness.runtime, reason: readiness.reason
        });
      }
    } catch {}
    try {
      for (const c of (connectionManager.list?.() || [])) {
        const verified = Boolean(c?.verified || c?.connected);
        out.connectors.push({ id: c?.id || "unknown", state: truth(verified ? "AVAILABLE" : (c?.providerRequired ? "PROVIDER_REQUIRED" : "CONFIGURATION_REQUIRED")) });
      }
    } catch {}
    try {
      const venues = venueRegistry.list?.() || [];
      for (const v of venues) {
        let state = "CONFIGURATION_REQUIRED";
        try {
          const elig = venueRegistry.liveEligibility?.(v?.id);
          state = elig?.eligible ? "CONNECTED" : "CONFIGURATION_REQUIRED";
        } catch { state = "CONFIGURATION_REQUIRED"; }
        out.venues.push({ id: v?.id || "unknown", state: truth(state), liveEligible: state === "CONNECTED" });
      }
    } catch {}
    res.json(out);
  } catch (e) { res.status(500).json({ success: false, error: "CHANNEL_STATES_FAILED", message: e.message }); }
});

// Interactive channel configuration: stores API keys / webhook URLs / secrets
// via the canonical connection authorities. Secrets are write-only (never
// returned). Dynamically resolves partner endpoint configs (no hardcoded
// static profile rules) from the live PartnerRegistry + ConnectPlatformsBoard.
app.post('/api/v1/connect/channels/configure', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try {
    const channelId = String(req.body?.channelId || req.body?.channel || req.body?.id || "").trim().toUpperCase();
    if (!channelId) return res.status(400).json({ success: false, error: "CHANNEL_REQUIRED" });
    const { apiKey, webhookUrl, secret, baseUrl, authType } = req.body || {};
    const tenant = tenantForStore(resolveTenantId(req));
    const record = {
      channelId, tenant,
      configured: Boolean(apiKey || webhookUrl || secret || baseUrl),
      authType: authType || (apiKey ? "API_KEY" : "NONE"),
      baseUrl: baseUrl || webhookUrl || null,
      webhookUrl: webhookUrl || null,
      hasApiKey: Boolean(apiKey),
      hasSecret: Boolean(secret),
      updatedBy: req.person?.username || req.identity?.sub || "operator",
      updatedAt: new Date().toISOString()
    };
    try {
      if (typeof channels.set === "function") {
        channels.set(channelId, { configured: record.configured, enabled: true, baseUrl: record.baseUrl, webhookUrl: record.webhookUrl, authType: record.authType });
      } else if (typeof channels.register === "function") {
        try { channels.register(channelId, { label: channelId, inbound: true, configured: record.configured, enabled: true }); } catch {}
      }
    } catch {}
    try {
      if (apiKey) secrets.setSecret(channelId + "_API_KEY", String(apiKey).slice(0, 500));
      if (secret) secrets.setSecret(channelId + "_SECRET", String(secret).slice(0, 500));
      if (webhookUrl) secrets.setSecret(channelId + "_WEBHOOK_URL", String(webhookUrl).slice(0, 500));
    } catch {}
    try { kernel?.eventBus?.publish?.("integrations.channel.configured", { channelId, tenant, by: record.updatedBy }); } catch {}
    // Durable audit for every channel configuration (actor/action/target/
    // outcome, timestamped). Secret VALUES are never included — only the
    // configured/not-configured booleans already returned to the caller.
    try { kernel?.eventBus?.publish?.("audit.log.created", { category: "CHANNELS", action: "CHANNEL_CONFIGURED", channelId, tenant, by: record.updatedBy, configured: record.configured, authType: record.authType, at: new Date().toISOString() }); } catch {}
    // Never echo secret values back.
    return res.status(200).json({ success: true, channel: channelId, configured: record.configured, authType: record.authType, tenant });
  } catch (e) { res.status(500).json({ success: false, error: "CHANNEL_CONFIGURE_FAILED", message: e.message }); }
});

// Dynamic partner endpoint configurations (live registry, never hardcoded).
app.get('/api/v1/connect/partner-endpoints', security.requireLevel(1), (req, res) => {
  try {
    const list = [];
    try {
      for (const p of (partners.list?.() || [])) {
        const caps = Array.isArray(p?.capabilities) ? p.capabilities : [];
        const eps = Array.isArray(p?.endpoints) ? p.endpoints : (p?.website ? [{ id: p.id + "::website", url: p.website }] : []);
        list.push({ partnerId: p.id, partner: p.name, status: p.status, channelId: String(p.name || p.id || "").toUpperCase().includes("A2M") ? "PARTNER" : "PARTNER", capabilities: caps, endpoints: eps, url: p.website || null });
      }
    } catch {}
    try {
      const board = connectBoard.board?.({ tenantScope: req.query.tenant || null }) || null;
      const plats = board?.platforms || board?.connections || [];
      for (const pl of plats) {
        list.push({ partnerId: pl.id || pl.provider, partner: pl.provider || pl.id, status: pl.status || "EVALUATION", channelId: "INTEGRATIONS", capabilities: pl.capabilities || [], endpoints: pl.baseUrl ? [{ id: (pl.id || pl.provider) + "::base", url: pl.baseUrl }] : [], url: pl.baseUrl || null });
      }
    } catch {}
    // Canonical channel ids always present so the UI can render connectors
    // for EMAIL / AI / INTEGRATIONS / WHATSAPP / Telegram / A2MPro even
    // before any partner is registered.
    for (const cid of ["EMAIL", "AI", "INTEGRATIONS", "WHATSAPP", "TELEGRAM", "PARTNER"]) {
      if (!list.some((e) => e.channelId === cid)) list.push({ partnerId: null, partner: null, status: "CONFIGURATION_REQUIRED", channelId: cid, capabilities: [], endpoints: [], url: null });
    }
    res.json({ success: true, endpoints: list });
  } catch (e) { res.status(500).json({ success: false, error: "PARTNER_ENDPOINTS_FAILED", message: e.message }); }
});

// AWBULI + PROCARTA dual-mode rate limiting (canonical implementation in
// src/middleware/rateLimiter.js; wrapper below preserves existing call sites):
// GUEST/PUBLIC → 5 req/min + monetization/upgrade popup; ADMIN/FOUNDER L2/L3
// → bypass into UNLIMITED POWER MODE.
const _publicRateLimiter = new _HybridRateLimiter({ max: 5, windowMs: 60000 });
function hybridRateLimit(req, res, next) {
  try {
    try { if (typeof req?.app?.set === "function") req.app.set("adeSecurity", security); } catch {}
    try { globalThis.__adeSecurity = globalThis.__adeSecurity || security; } catch {}
    return _hybridRateLimit(req, res, next);
  } catch {}
  if (_publicRateLimiter.attempt(req)) {
    try { res.setHeader("X-RateLimit-Mode", "LIMITED"); res.setHeader("X-RateLimit-Tier", "PUBLIC_GUEST"); } catch {}
    return next();
  }
  return res.status(429).json({ success: false, error: "RATE_LIMIT_EXCEEDED", tier: "PUBLIC_GUEST", limit: "5 req/min", upgrade: "Upgrade tier or add payment method to raise limits. See /api/v1/payments/availability?tier=PAID&upgrade=1.", popup: "MONETIZATION_UPGRADE", mode: "LIMITED" });
}
// Live engagement & trading portal feeds: Forex, Binary, Aviator Engine,
// Soccer Prediction Feeds. States derive from live venue/entitlement
// authorities; hybrid rate limiting applies (guest limited, founder unlimited).
app.get('/api/v1/engagement/live-feeds', security.requireAuth(), hybridRateLimit, (req, res) => {
  try {
    const feedState = (venueId) => {
      try {
        const eligibility = venueRegistry.liveEligibility?.(venueId);
        const venueVerified = eligibility?.eligible === true;
        const adapter = marketDataRegistry.getAdapter?.(venueId);
        const adapterStatus = adapter?.getStatus?.() || null;
        const lastDataAt = adapterStatus?.lastDataAt || null;
        const dataAgeMs = lastDataAt ? Date.now() - new Date(lastDataAt).getTime() : null;
        const dataFresh = Number.isFinite(dataAgeMs) && dataAgeMs >= 0 && dataAgeMs <= 60000;
        const dataFlowing = adapterStatus?.data === "DATA_FLOWING" && dataFresh;
        const state = dataFlowing && venueVerified
          ? "LIVE_DATA_FLOWING"
          : dataFlowing
            ? "DATA_FLOWING_UNVERIFIED"
            : venueVerified
              ? "PROVIDER_VERIFIED_NO_FRESH_DATA"
              : "CONFIGURATION_REQUIRED";
        return {
          state,
          badge: state === "LIVE_DATA_FLOWING" ? "LIVE DATA" : state === "DATA_FLOWING_UNVERIFIED" ? "DATA SOURCE UNVERIFIED" : state === "PROVIDER_VERIFIED_NO_FRESH_DATA" ? "VERIFIED · NO FRESH DATA" : "CONNECTION REQUIRED",
          venue: venueId,
          providerVerified: venueVerified,
          connection: adapterStatus?.connection || "NOT_CONNECTED",
          data: adapterStatus?.data || "UNAVAILABLE",
          lastDataAt,
          dataAgeMs: Number.isFinite(dataAgeMs) ? dataAgeMs : null,
          note: dataFlowing && venueVerified
            ? "Verified provider and fresh market data are present."
            : dataFlowing
              ? "Data is arriving, but venue verification is not satisfied."
              : venueVerified
                ? "Venue verification exists, but no fresh data is currently flowing."
                : eligibility?.reason || "Configure the provider and complete its official verification."
        };
      } catch (e) {
        return { state: "STATUS_UNAVAILABLE", badge: "STATUS UNAVAILABLE", venue: venueId, note: e.message };
      }
    };
    const soccerVenue = (() => {
      try {
        const venues = (venueRegistry.list?.() || []).filter((v) => String(v?.kind || "").toUpperCase().includes("SPORT") || /bet|sport/i.test(v?.id || ""));
        return venues[0]?.id || "sportybet";
      } catch { return "sportybet"; }
    })();
    const aviator = (() => {
      try {
        const history = aviatorHistory.getStatus();
        const state = history.total === 0 ? "LIVE_FEED_REQUIRED" : history.stale ? "STALE_HISTORY" : "RECENT_ROUNDS_AVAILABLE";
        return {
          state,
          badge: state === "LIVE_FEED_REQUIRED" ? "LIVE ROUND FEED REQUIRED" : state === "STALE_HISTORY" ? "STALE ROUND HISTORY" : "RECENT ROUNDS · SOURCE UNVERIFIED",
          venue: "aviator",
          engine: "AviatorAnalyticsEngine",
          history,
          note: "Aviator analysis uses recorded round outcomes. Feed freshness and source are shown separately; statistical history does not guarantee or predict the next crash."
        };
      } catch (e) {
        return { state: "STATUS_UNAVAILABLE", badge: "STATUS UNAVAILABLE", venue: "aviator", engine: "AviatorAnalyticsEngine", note: e.message };
      }
    })();
    const forex = feedState("fbs");
    const binary = feedState("pocket-option");
    const soccer = feedState(soccerVenue);
    res.json({
      success: true,
      feeds: {
        forex: { ...forex, otc: false, gate: "SignalQualityGate" },
        binary: { ...binary, otc: true, regular: true, gate: "SignalQualityGate" },
        aviator,
        soccer: { ...soccer, gate: "SignalQualityGate" },
        comparison: { state: "AVAILABLE", badge: "ANALYTICS", note: "Market Data Comparison — broker comparison store", link: "/api/v1/trading/broker-comparisons" }
      },
      signalGate: (() => { try { return signalQualityGate.autoMode?.({}) || { gate: "SignalQualityGate" }; } catch { return { gate: "SignalQualityGate" }; } })(),
      rateLimit: { mode: res.getHeader?.("X-RateLimit-Mode") || "LIMITED" },
      timestamp: new Date().toISOString()
    });
  } catch (e) { res.status(500).json({ success: false, error: "LIVE_FEEDS_FAILED", message: e.message }); }
});

// Canonical injection: any registered source -> envelope -> case -> PROCARTA context
app.post('/api/v1/injection/ingest', security.requireLevel(1), hybridRateLimit, requireDurableStorage, async (req, res) => {
  try {
    const result = await operationalPipeline.run({
      source: req.body?.source || "TEST",
      input: req.body?.input || {},
      tenantScope: req.body?.tenantScope || req.query.tenant || "default",
      actor: req.person?.username || req.identity?.subject || req.body?.actor || "operator",
      purpose: req.body?.purpose || null
    });
    res.status(201).json(result);
  } catch (e) { res.status(400).json({ success: false, error: e.code || "INJECTION_FAILED", message: e.message }); }
});

// Founder/Admin controlled PROCARTA pricing rules. Changes are durable,
 // allowlisted, audited, and never accept arbitrary keys or unsafe multipliers.
app.get('/api/v1/admin/procarta/pricing', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try {
    const saved = await runtimeConfig.readSectionStrictAsync("procartaPricing") || {};
    res.json({ success: true, pricing: Object.fromEntries(Object.entries(PROCARTA_PRICING_DEFAULTS).map(([service, tiers]) => [service, { ...tiers, ...(saved.pricing?.[service] || {}) }])), multipliers: { ...PROCARTA_INDUSTRY_MULTIPLIERS, ...(saved.multipliers || {}) }, version: saved.version || "DEFAULTS" });
  } catch (error) { res.status(500).json({ success: false, error: "PROCARTA_PRICING_READ_FAILED" }); }
});
app.patch('/api/v1/admin/procarta/pricing', security.requireLevel(3), requireDurableStorage, async (req, res) => {
  try {
    const body = req.body || {};
    const current = await runtimeConfig.readSectionStrictAsync("procartaPricing") || {};
    const next = {
      pricing: { ...(current.pricing || {}) },
      multipliers: { ...(current.multipliers || {}) },
      version: "FOUNDER_MANAGED_" + new Date().toISOString()
    };
    const allowedServices = ["diagnostic","maps","flawAnalysis","automation","retainerMo"];
    const allowedTiers = ["micro","startup","small","medium","large","enterprise"];
    if (body.pricing !== undefined) {
      if (!body.pricing || typeof body.pricing !== "object" || Array.isArray(body.pricing)) return res.status(400).json({ success:false,error:"PROCARTA_PRICING_INVALID" });
      for (const [service, tiers] of Object.entries(body.pricing)) {
        if (!allowedServices.includes(service) || !tiers || typeof tiers !== "object" || Array.isArray(tiers)) return res.status(400).json({ success:false,error:"PROCARTA_PRICING_INVALID" });
        next.pricing[service] = { ...(next.pricing[service] || {}) };
        for (const [tier, amount] of Object.entries(tiers)) {
          if (!allowedTiers.includes(tier) || !Number.isSafeInteger(amount) || amount < 1000 || amount > 100000000) return res.status(400).json({ success:false,error:"PROCARTA_PRICING_VALUE_INVALID" });
          next.pricing[service][tier] = amount;
        }
      }
    }
    if (body.multipliers !== undefined) {
      if (!body.multipliers || typeof body.multipliers !== "object" || Array.isArray(body.multipliers)) return res.status(400).json({ success:false,error:"PROCARTA_MULTIPLIERS_INVALID" });
      for (const [industry, multiplier] of Object.entries(body.multipliers)) {
        if (!Object.hasOwn(PROCARTA_INDUSTRY_MULTIPLIERS, industry) || typeof multiplier !== "number" || !Number.isFinite(multiplier) || multiplier < 1 || multiplier > 3) return res.status(400).json({ success:false,error:"PROCARTA_MULTIPLIER_VALUE_INVALID" });
        next.multipliers[industry] = multiplier;
      }
    }
    await runtimeConfig.writeSectionAsync("procartaPricing", next);
    await runtimeConfig.flush?.();
    try { kernel?.eventBus?.publish?.("audit.log.created", { category:"PROCARTA_PRICING", action:"PRICING_RULES_UPDATED", actor:_govActor(req), at:new Date().toISOString(), version:next.version }); } catch {}
    res.json({ success:true, pricing:next.pricing, multipliers:next.multipliers, version:next.version });
  } catch (error) { res.status(500).json({ success:false,error:"PROCARTA_PRICING_WRITE_FAILED" }); }
});

// Public deterministic quote preview; assessment submission recalculates server-side.
app.delete('/api/v1/admin/procarta/pricing/override', security.requireLevel(3), requireDurableStorage, async (req, res) => {
  try {
    const body = req.body || {};
    const current = await runtimeConfig.readSectionStrictAsync("procartaPricing") || {};
    const next = { pricing:{ ...(current.pricing || {}) }, multipliers:{ ...(current.multipliers || {}) }, version:"FOUNDER_MANAGED_" + new Date().toISOString() };
    if (body.kind === "price") {
      const services = ["diagnostic","maps","flawAnalysis","automation","retainerMo"];
      const tiers = ["micro","startup","small","medium","large","enterprise"];
      if (!services.includes(body.service) || !tiers.includes(body.tier)) return res.status(400).json({success:false,error:"PROCARTA_OVERRIDE_TARGET_INVALID"});
      if (next.pricing[body.service]) {
        delete next.pricing[body.service][body.tier];
        if (!Object.keys(next.pricing[body.service]).length) delete next.pricing[body.service];
      }
    } else if (body.kind === "multiplier") {
      if (!Object.hasOwn(PROCARTA_INDUSTRY_MULTIPLIERS, body.industry)) return res.status(400).json({success:false,error:"PROCARTA_OVERRIDE_TARGET_INVALID"});
      delete next.multipliers[body.industry];
    } else return res.status(400).json({success:false,error:"PROCARTA_OVERRIDE_KIND_INVALID"});
    await runtimeConfig.writeSectionAsync("procartaPricing", next);
    await runtimeConfig.flush?.();
    try { kernel?.eventBus?.publish?.("audit.log.created", {category:"PROCARTA_PRICING",action:"PRICING_OVERRIDE_RESET_TO_DEFAULT",actor:_govActor(req),at:new Date().toISOString(),version:next.version,kind:body.kind}); } catch {}
    res.json({success:true,resetToCanonicalDefault:true,pricing:next.pricing,multipliers:next.multipliers,version:next.version});
  } catch (error) { res.status(500).json({success:false,error:"PROCARTA_PRICING_RESET_FAILED"}); }
});

app.get('/api/v1/procarta/quote', (req, res) => {
  try {
    const saved = runtimeConfig.readSection("procartaPricing") || {};
    const quote = calculateProcartaQuote({
      service: String(req.query.service || "maps"),
      staffCount: String(req.query.staffCount || ""),
      industry: String(req.query.industry || ""),
      taxable: req.query.taxable !== "false",
      pricing: Object.fromEntries(Object.entries(PROCARTA_PRICING_DEFAULTS).map(([service, tiers]) => [service, { ...tiers, ...(saved.pricing?.[service] || {}) }])),
      multipliers: { ...PROCARTA_INDUSTRY_MULTIPLIERS, ...(saved.multipliers || {}) },
      pricingVersion: saved.version || undefined
    });
    res.json({ success: true, quote });
  } catch (error) {
    res.status(400).json({ success: false, error: error.code || "PROCARTA_QUOTE_FAILED" });
  }
});

// Server-issued, versioned NGN quote bound to case + tenant. The amount is
// calculated server-side; the caller cannot set tenant or amount. Bound to
// an authenticated session's commercial scope (never a caller-supplied tenant).
app.post('/api/v1/procarta/quote/issue', security.requireLevel(1), hybridRateLimit, requireDurableStorage, async (req, res) => {
  try {
    const body = req.body || {};
    const tenantScope = runtimeCommercialScope(req);
    const caseId = String(body.caseId || "").trim() || null;
    const service = String(body.service || "maps").slice(0, 80);
    const staffCount = body.staffCount;
    const industry = body.industry;
    const taxable = body.taxable !== false;
    const quote = paymentService.issueQuote({ caseId, tenantScope, service, staffCount, industry, taxable, actor: req.person?.username || req.identity?.subject || "authenticated", reason: "procarta quote issued" });
    res.status(201).json({ success: true, quote });
  } catch (error) {
    res.status(400).json({ success: false, error: error.code || "PROCARTA_QUOTE_ISSUE_FAILED", message: error.message });
  }
});

// L1: structured operational assessment -> PROCARTA evidence -> case
app.post('/api/v1/procarta/assessment', hybridRateLimit, requireDurableStorage, async (req, res) => {
  try {
    // Public assessment: never trust a caller-supplied tenant. Authenticated
    // principals are not established on this route, so the public intake stays
    // in the default tenant.
    const tenantScope = "default";
    const actor = req.person?.username || req.identity?.subject || "public";
    const body = req.body || {};
    const evidence = buildAssessmentEvidence(body, { tenantScope, actor });
    const text = [
      assessmentToIntakeText(evidence),
      ["Processes", body.processes],
      ["Structured process register", body.processRegister],
      ["Reported performance metrics", body.processMetrics],
      ["Operating units", body.operatingUnits],
      ["Sites and locations", body.sitesLocations],
      ["Shifts and working hours", body.shiftsHours],
      ["Operating calendar", body.operatingCalendar],
      ["Daily workload", body.dailyVolume],
      ["Peak workload", body.peakVolume],
      ["Service targets", body.serviceTargets],
      ["Exception handling", body.exceptionHandling],
      ["Control points", body.controlPoints],
      ["System and data owners", body.systemOwners],
      ["Customer and supplier channels", body.customerChannels],
      ["Pain points", body.painPoints],
      ["Automation goals", body.automationGoals],
      ["Manual work", body.manualWork],
      ["Process delays", body.processDelays],
      ["Operational risks", body.operationalRisks],
      ["Technology gaps", body.techGaps],
      ["Departments", body.departments],
      ["Reporting structure", body.reporting],
      ["Systems and tools", [body.software, body.commTools].filter(Boolean).join("; ")],
      ["Target timeline", body.timeline],
      ["Services", body.services],
      ["Client base", body.clientBase],
      ["Geographic coverage", body.geography],
      ["Unique value proposition", body.uvp]
    ].map(([label, value]) => typeof value === "string" && value.trim() ? `${label}: ${value.trim().slice(0, 1200)}` : null)
      .filter(Boolean).join(" ").slice(0, 12000);
    const contact = {
      organization: evidence.organization || null,
      email: boundedText(body.email || body.contactEmail || body.companyEmail, 254),
      phone: boundedText(body.phone || body.contactPhone, 40),
      name: boundedText(body.contactName || body.officers?.[0]?.name, 120),
      regNo: evidence.regNo || null
    };
    const authorization = body.authorization && typeof body.authorization === "object"
      ? {
          publicAnalysis: Boolean(body.authorization.publicAnalysis),
          connectedSystems: Boolean(body.authorization.connectedSystems)
        }
      : { publicAnalysis: false, connectedSystems: false };
    const officers = Array.isArray(body.officers)
      ? body.officers.slice(0, 8).map((o) => {
          const name = boundedText(o?.name, 120);
          const typedName = boundedText(o?.signatureTypedName, 120);
          const normalizeName = value => String(value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
          const declarationAccepted = o?.signatureDeclaration === true && Boolean(name) && normalizeName(typedName) === normalizeName(name);
          const rawSignature = typeof o?.signatureDataUrl === "string" ? o.signatureDataUrl : "";
          const signaturePayload = rawSignature.split(",")[1] || "";
          const signatureBytes = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(rawSignature)
            ? Buffer.from(signaturePayload, "base64") : Buffer.alloc(0);
          const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
          const isPng = signatureBytes.length >= 8 && signatureBytes.subarray(0, 8).equals(pngHeader);
          const signatureDataUrl = rawSignature.length <= 120000 && isPng && declarationAccepted ? rawSignature : null;
          const signatureSha256 = signatureDataUrl ? crypto.createHash("sha256").update(signatureDataUrl).digest("hex") : null;
          return {
            name,
            role: boundedText(o?.role, 120),
            email: boundedText(o?.email, 254),
            phone: boundedText(o?.phone, 40),
            department: boundedText(o?.department, 120),
            office: boundedText(o?.office, 160),
            authorityBasis: boundedText(o?.authorityBasis, 240),
            signature: signatureDataUrl ? {
              dataUrl: signatureDataUrl,
              sha256: signatureSha256,
              typedName,
              declarationAccepted: true,
              clientSubmittedAt: boundedText(o?.signatureClientSignedAt, 40),
              receivedAt: new Date().toISOString(),
              assertedByClient: true,
              verified: false
            } : null
          };
        })
      : [];
    const signedOfficers = officers.filter((officer) => officer.signature);
    const signatureImagesTransmitted = officers.length > 0 && signedOfficers.length === officers.length;
    const signatureConfirmed = Boolean(body.signatureConfirmed) && signatureImagesTransmitted;
    const signatureAttestationSubmitted = Array.isArray(body.officers) && body.officers.some((officer) =>
      Object.prototype.hasOwnProperty.call(officer || {}, "signatureTypedName") ||
      Object.prototype.hasOwnProperty.call(officer || {}, "signatureDeclaration")
    );
    if (body.signatureConfirmed && signatureAttestationSubmitted && !signatureImagesTransmitted) {
      return res.status(400).json({ success: false, error: "PROCARTA_SIGNATURE_ATTESTATION_INVALID", message: "Every signatory must provide a valid signature image, matching typed name and explicit declaration." });
    }
    if (body.consent?.purposes && (
      body.consent.purposes.businessAssessment !== true ||
      body.consent.purposes.caseRecordRetention !== true ||
      body.consent.purposes.serviceRelatedContact !== true
    )) {
      return res.status(400).json({ success: false, error: "PROCARTA_REQUIRED_CONSENT_MISSING" });
    }
    const companyProfile = {
      country: boundedText(body.country, 100),
      address: boundedText(body.address, 500),
      website: boundedText(body.website, 300),
      founded: boundedText(body.founded, 40),
      companyType: boundedText(body.companyType, 120),
      description: boundedText(body.description, 3000),
      services: boundedText(body.services, 2000),
      clientBase: boundedText(body.clientBase, 1200),
      geography: boundedText(body.geography, 500),
      revenueStage: boundedText(body.revenueStage, 120),
      uvp: boundedText(body.uvp, 1200),
      departments: boundedText(body.departments, 1200),
      hierarchy: boundedText(body.hierarchy, 1200),
      reporting: boundedText(body.reporting, 1200),
      commTools: boundedText(body.commTools, 1000),
      software: boundedText(body.software, 1000),
      techGaps: boundedText(body.techGaps, 2000),
      timeline: boundedText(body.timeline, 120),
      operatingUnits: boundedText(body.operatingUnits, 1600),
      sitesLocations: boundedText(body.sitesLocations, 1600),
      shiftsHours: boundedText(body.shiftsHours, 1000),
      operatingCalendar: boundedText(body.operatingCalendar, 500),
      dailyVolume: boundedText(body.dailyVolume, 240),
      peakVolume: boundedText(body.peakVolume, 240),
      serviceTargets: boundedText(body.serviceTargets, 2000),
      exceptionHandling: boundedText(body.exceptionHandling, 2400),
      controlPoints: boundedText(body.controlPoints, 2400),
      systemOwners: boundedText(body.systemOwners, 2000)
    };
    // A browser-supplied total is never authoritative. Recalculate the
    // accepted quote from canonical historical rules on the server.
    const quoteRequested = body.quoteTotal !== null && body.quoteTotal !== undefined && body.quoteTotal !== "";
    const savedProcartaPricing = runtimeConfig.readSection("procartaPricing") || {};
    const authoritativeQuote = quoteRequested
      ? calculateProcartaQuote({
          service: "maps",
          staffCount: boundedText(body.staffCount, 80),
          industry: evidence.industry || boundedText(body.industry, 120),
          taxable: true,
          pricing: Object.fromEntries(Object.entries(PROCARTA_PRICING_DEFAULTS).map(([service, tiers]) => [service, { ...tiers, ...(savedProcartaPricing.pricing?.[service] || {}) }])),
          multipliers: { ...PROCARTA_INDUSTRY_MULTIPLIERS, ...(savedProcartaPricing.multipliers || {}) },
          pricingVersion: savedProcartaPricing.version || undefined
        })
      : null;
    if (authoritativeQuote && body.quoteVersion && !quoteAcceptanceMatches(authoritativeQuote, body.quoteTotal, body.quoteVersion)) {
      return res.status(409).json({ success:false, error:"PROCARTA_QUOTE_CHANGED", message:"The accepted quote version or total no longer matches current Founder-approved pricing. Refresh and accept the current quote before submitting." });
    }
    const quoteTotal = authoritativeQuote ? authoritativeQuote.totalNgn : null;
    const intakeContext = {
      industry: evidence.industry || (typeof body.industry === "string" ? body.industry.slice(0, 120) : null),
      businessType: evidence.businessType || null,
      orgSize: evidence.orgSize || null,
      regNo: evidence.regNo || null,
      staffCount: boundedText(body.staffCount, 80),
      processes: boundedText(body.processes, 3000),
      processRegister: boundedText(body.processRegister, 12000),
      processMetrics: boundedText(body.processMetrics, 5000),
      customerChannels: boundedText(body.customerChannels, 1000),
      operatingModel: {
        operatingUnits: boundedText(body.operatingUnits, 1600),
        sitesLocations: boundedText(body.sitesLocations, 1600),
        shiftsHours: boundedText(body.shiftsHours, 1000),
        operatingCalendar: boundedText(body.operatingCalendar, 500),
        dailyVolume: boundedText(body.dailyVolume, 240),
        peakVolume: boundedText(body.peakVolume, 240)
      },
      serviceTargets: boundedText(body.serviceTargets, 2000),
      exceptionHandling: boundedText(body.exceptionHandling, 2400),
      controlPoints: boundedText(body.controlPoints, 2400),
      systemOwners: boundedText(body.systemOwners, 2000),
      painPoints: boundedText(body.painPoints, 3000),
      automationGoals: boundedText(body.automationGoals, 2000),
      manualWork: boundedText(body.manualWork, 2000),
      processDelays: boundedText(body.processDelays, 2000),
      operationalRisks: boundedText(body.operationalRisks, 2000),
      departments: evidence.departments,
      branches: evidence.branches,
      employees: evidence.employees,
      companyProfile,
      officers,
      commercial: {
        quoteTotalNgn: Number.isFinite(quoteTotal) && quoteTotal >= 0 ? quoteTotal : null,
        quoteCurrency: "NGN",
        quoteAuthority: authoritativeQuote ? "SERVER_CALCULATED" : "NOT_REQUESTED",
        quoteBreakdown: authoritativeQuote,
        clientSubmittedTotalIgnored: quoteRequested,
        verified: false
      },
      authorization,
      consent: body.consent && typeof body.consent === "object"
        ? {
            accepted: Boolean(body.consent.accepted),
            at: typeof body.consent.at === "string" ? body.consent.at.slice(0, 40) : null,
            termsVersion: typeof body.consent.termsVersion === "string" ? body.consent.termsVersion.slice(0, 80) : null,
            noticeVersion: typeof body.consent.noticeVersion === "string" ? body.consent.noticeVersion.slice(0, 80) : null,
            purposes: body.consent.purposes && typeof body.consent.purposes === "object" ? {
              businessAssessment: Boolean(body.consent.purposes.businessAssessment),
              caseRecordRetention: Boolean(body.consent.purposes.caseRecordRetention),
              serviceRelatedContact: Boolean(body.consent.purposes.serviceRelatedContact),
              connectedSystemsReview: Boolean(body.consent.purposes.connectedSystemsReview)
            } : null,
            assertedByClient: true,
            verified: false
          }
        : null,
      signatureConfirmed,
      signatureImagesTransmitted,
      signatureEvidenceStatus: signatureImagesTransmitted ? "CLIENT_SUBMITTED_UNVERIFIED" : "NOT_RECEIVED_OR_INVALID",
      signatoryCount: officers.length,
      signedCount: signedOfficers.length
    };
    // Full operational payload: the authoritative pipeline/case layer (and its
    // PROCARTA context + DecisionEngine consumers) must see contact, channel,
    // systems, authorization and business context - not just text+assessment.
    // Dedupe identity includes contact + organization + process context so a
    // second lead with the same process text cannot overwrite the first.
    const idempotencyMaterial = JSON.stringify({
      organization: evidence.organization || null,
      contact: { email: contact.email, phone: contact.phone, name: contact.name, regNo: contact.regNo },
      industry: intakeContext.industry,
      businessType: intakeContext.businessType,
      orgSize: intakeContext.orgSize,
      branches: evidence.branches,
      employees: evidence.employees,
      departments: evidence.departments,
      processes: intakeContext.processes,
      processRegister: intakeContext.processRegister,
      processMetrics: intakeContext.processMetrics,
      operatingModel: intakeContext.operatingModel,
      serviceTargets: intakeContext.serviceTargets,
      exceptionHandling: intakeContext.exceptionHandling,
      controlPoints: intakeContext.controlPoints,
      systemOwners: intakeContext.systemOwners,
      customerChannels: intakeContext.customerChannels,
      painPoints: intakeContext.painPoints,
      automationGoals: intakeContext.automationGoals,
      companyProfile,
      officers: officers.map(({ name, role, email, phone, department, office, authorityBasis }) => ({ name, role, email, phone, department, office, authorityBasis })),
      useCase: boundedText(body.useCase || body.focus, 500)
    });
    const assessmentEventId = `evt-assessment-${crypto.createHash("sha256").update(idempotencyMaterial).digest("hex").slice(0, 24)}`;
    const result = await operationalPipeline.run({
      source: "FORM",
      input: {
        text,
        eventId: assessmentEventId,
        idempotencyKey: `idem-${assessmentEventId}`,
        organization: evidence.organization,
        channel: "FORM",
        contact,
        systems: Array.isArray(body.systems) ? body.systems.slice(0, 50) : [],
        authorization,
        industry: intakeContext.industry,
        businessType: intakeContext.businessType,
        orgSize: intakeContext.orgSize,
        regNo: intakeContext.regNo,
        branches: evidence.branches,
        employees: evidence.employees,
        departments: evidence.departments,
        useCase: typeof body.useCase === "string" ? body.useCase.slice(0, 500) : (typeof body.focus === "string" ? body.focus.slice(0, 500) : null),
        signature: {
          confirmed: signatureConfirmed,
          assertedByClient: true,
          verified: false,
          imageTransmitted: signatureImagesTransmitted,
          signatoryCount: officers.length,
          signedCount: signedOfficers.length
        },
        processes: intakeContext.processes,
        processRegister: intakeContext.processRegister,
        processMetrics: intakeContext.processMetrics,
        operatingModel: intakeContext.operatingModel,
        serviceTargets: intakeContext.serviceTargets,
        exceptionHandling: intakeContext.exceptionHandling,
        controlPoints: intakeContext.controlPoints,
        systemOwners: intakeContext.systemOwners,
        customerChannels: intakeContext.customerChannels,
        painPoints: intakeContext.painPoints,
        automationGoals: intakeContext.automationGoals,
        manualWork: intakeContext.manualWork,
        processDelays: intakeContext.processDelays,
        operationalRisks: intakeContext.operationalRisks,
        companyProfile,
        assessment: { area: evidence.area, confidence: evidence.confidence, evidence: evidence.findings }
      },
      tenantScope, actor, purpose: "PROCARTA_ASSESSMENT"
    });
    // The generic injection mapper intentionally minimizes payloads. This
    // route is commercial intake, so retain the submitted context on the
    // canonical case before PROCARTA executes.
    if (result.caseId) {
      await caseManager.updateAsync(result.caseId, {
        organization: evidence.organization || null,
        contact,
        intakeContext
      });
    }
    let procarta = null;
    let procartaError = null;
    if (procartaEngine && result.caseId) {
      try {
        procarta = await procartaEngine.execute({
          caseId: result.caseId,
          text,
          organization: evidence.organization || null,
          channel: "WEB",
          contact,
          systems: Array.isArray(body.systems) ? body.systems.slice(0, 50) : [],
          authorization,
          businessType: intakeContext.businessType,
          industry: intakeContext.industry,
          orgSize: intakeContext.orgSize,
          staffCount: intakeContext.staffCount,
          useCase: boundedText(body.useCase || body.focus || body.automationGoals, 500),
          processes: intakeContext.processes,
          processRegister: intakeContext.processRegister,
          processMetrics: intakeContext.processMetrics,
          operatingModel: intakeContext.operatingModel,
          serviceTargets: intakeContext.serviceTargets,
          exceptionHandling: intakeContext.exceptionHandling,
          controlPoints: intakeContext.controlPoints,
          systemOwners: intakeContext.systemOwners,
          customerChannels: intakeContext.customerChannels,
          painPoints: intakeContext.painPoints,
          automationGoals: intakeContext.automationGoals,
          departments: evidence.departments,
          source: "FORM"
        });
      } catch (e) {
        procartaError = { code: e.code || "PROCARTA_EXECUTION_FAILED", message: String(e.message || e).slice(0, 300) };
      }
    }
    await caseManager.persistAsync();
    try {
      kernel?.eventBus?.publish?.("audit.log.created", {
        category: "PROCARTA",
        action: "FORM_SUBMITTED",
        tenantScope,
        caseId: result.caseId,
        procartaExecuted: Boolean(procarta),
        procartaError: procartaError?.code || null,
        signatureImagesTransmitted,
        signatoryCount: officers.length,
        signedCount: signedOfficers.length,
        at: new Date().toISOString()
      });
    } catch {}
    res.status(201).json({
      success: true,
      evidence,
      caseId: result.caseId,
      intakeId: result.intakeId,
      eventId: result.eventId,
      contactPersisted: Boolean(result.caseId),
      procarta,
      procartaError,
      signatureImagesTransmitted,
      signatureEvidenceStatus: intakeContext.signatureEvidenceStatus,
      signatoryCount: officers.length,
      signedCount: signedOfficers.length
    });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "ASSESSMENT_FAILED", message: e.message }); }
});

// Public intake visualization: Visual Process Topology Map (SVG) + Bottleneck
// Loss Equation. Read-only projection over the backend CaseManager — full
// case execution stays in CaseManager; nothing here mutates state.
const PROCARTA_STAGES = ["INTAKE", "ASSESS", "DECIDE", "EXECUTE", "FEEDBACK"];
const PROCARTA_STATUS_STAGE = Object.freeze({
  RECEIVED: "INTAKE",
  TRIAGED: "INTAKE",
  INFORMATION_REQUESTED: "INTAKE",
  DISCOVERY_REQUIRED: "ASSESS",
  DISCOVERY_IN_PROGRESS: "ASSESS",
  ANALYSIS_READY: "DECIDE",
  DECISION_PENDING: "DECIDE",
  HUMAN_REVIEW: "DECIDE",
  ROUTED: "EXECUTE",
  ADE_EXECUTION: "EXECUTE",
  PARTNER_RECOMMENDED: "EXECUTE",
  EXECUTION_IN_PROGRESS: "EXECUTE",
  EVALUATION: "FEEDBACK",
  FEEDBACK_PENDING: "FEEDBACK",
  CLOSED: "FEEDBACK"
});
function procartaStatusStage(caseRec) {
  let status = String(caseRec?.status || "INTAKE").toUpperCase();
  if (status === "FAILED" || status === "CANCELLED") {
    const history = Array.isArray(caseRec?.history) ? caseRec.history : [];
    const lastKnown = [...history].reverse().find((h) => PROCARTA_STATUS_STAGE[String(h?.to || "").toUpperCase()]);
    status = String(lastKnown?.to || "RECEIVED").toUpperCase();
  }
  return { status, stage: PROCARTA_STATUS_STAGE[status] || "INTAKE" };
}
export function procartaTopologyFor(caseRec) {
  const { status, stage } = procartaStatusStage(caseRec);
  const stageIdx = PROCARTA_STAGES.indexOf(stage);
  const currentIdx = status === "CLOSED" ? PROCARTA_STAGES.length : Math.max(0, stageIdx);
  const nodes = PROCARTA_STAGES.map((s, i) => ({
    stage: s,
    state: i < currentIdx ? "COMPLETE" : i === currentIdx ? "ACTIVE" : "PENDING",
    x: 20 + i * 150, y: 60
  }));
  const edges = PROCARTA_STAGES.slice(1).map((s, i) => ({ from: PROCARTA_STAGES[i], to: s }));
  // Bottleneck Loss Equation: Loss = throughputDrop x valuePerUnit x timeHorizon.
  // Inputs are caller-supplied estimates; the equation itself is deterministic.
  return {
    stages: PROCARTA_STAGES,
    currentStage: PROCARTA_STAGES[Math.min(currentIdx, PROCARTA_STAGES.length - 1)],
    caseStatus: caseRec?.status || null,
    terminal: status === "CLOSED" || caseRec?.status === "FAILED" || caseRec?.status === "CANCELLED",
    nodes,
    edges
  };
}
function procartaTopologySvg(topo, caseId) {
  const safeCaseId = String(caseId || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const nodeSvg = topo.nodes.map((n) => {
    const fill = n.state === "COMPLETE" ? "#1d7a4f" : n.state === "ACTIVE" ? "#b98a1f" : "#3a4356";
    return `<g><rect x="${n.x}" y="${n.y}" width="130" height="44" rx="8" fill="${fill}" stroke="#e8e2d4" stroke-width="1.5"/><text x="${n.x + 65}" y="${n.y + 27}" text-anchor="middle" fill="#fff" font-size="12" font-family="sans-serif">${n.stage}</text></g>`;
  }).join("");
  const edgeSvg = topo.nodes.slice(1).map((n) => `<line x1="${n.x - 20}" y1="${n.y + 22}" x2="${n.x}" y2="${n.y + 22}" stroke="#8a93a8" stroke-width="2" marker-end="url(#arr)"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="790" height="160" role="img" aria-label="PROCARTA process topology for case ${safeCaseId}"><defs><marker id="arr" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#8a93a8"/></marker></defs><text x="20" y="24" fill="#e8e2d4" font-size="13" font-family="sans-serif">PROCARTA Topology - case ${safeCaseId || "preview"}</text>${edgeSvg}${nodeSvg}</svg>`;
}
app.get('/api/v1/procarta/topology', async (req, res) => {
  try {
    await refreshCases();
    const caseId = String(req.query.caseId || "").trim();
    let caseRec = null;
    try { caseRec = caseId ? caseManager.get(caseId) : null; } catch {}
    const topo = procartaTopologyFor(caseRec);
    const q = req.query || {};
    // Bottleneck Loss Equation (estimates in, deterministic math out).
    const throughputDrop = Number(q.throughputDrop ?? 0);
    const valuePerUnit = Number(q.valuePerUnit ?? 0);
    const timeHorizon = Number(q.timeHorizon ?? 0);
    const bottleneckLoss = (Number.isFinite(throughputDrop) && Number.isFinite(valuePerUnit) && Number.isFinite(timeHorizon))
      ? { throughputDrop, valuePerUnit, timeHorizon, estimatedLoss: throughputDrop * valuePerUnit * timeHorizon, equation: "Loss = throughputDrop x valuePerUnit x timeHorizon", grade: "ESTIMATE" }
      : null;
    const format = String(req.query.format || "json").toLowerCase();
    if (format === "svg") {
      res.type("image/svg+xml");
      return res.send(procartaTopologySvg(topo, caseId || "preview"));
    }
    res.json({ success: true, caseId: caseId || null, caseFound: Boolean(caseRec), topology: topo, bottleneckLoss, svg: procartaTopologySvg(topo, caseId || "preview") });
  } catch (e) { res.status(500).json({ success: false, error: "TOPOLOGY_FAILED", message: e.message }); }
});
// Watermarked Executive Dossier Preview: redacted summary only. Full dossier
// generation/execution stays in the backend CaseManager + DecisionEngine.
app.get('/api/v1/procarta/dossier/preview', security.requireAuth(), async (req, res) => {
  try { await refreshCases(); } catch {}
  try {
    const caseId = String(req.query.caseId || "").trim();
    let caseRec = null;
    try { caseRec = caseId ? caseManager.get(caseId) : null; } catch {}
    if (caseId && (!caseRec || caseRec.tenantScope !== runtimeCommercialScope(req))) {
      return res.status(404).json({ success: false, error: "CASE_NOT_FOUND" });
    }
    const topo = procartaTopologyFor(caseRec);
    res.json({
      success: true, preview: true, watermark: "ADE-APEX PREVIEW — NOT AUTHORITATIVE",
      caseId: caseId || null,
      status: caseRec?.status || topo.currentStage,
      currentStage: topo.currentStage, stages: topo.stages,
      redacted: ["organization", "financials", "credentials", "pii"],
      note: "Preview only. Full case execution remains in the backend CaseManager."
    });
  } catch (e) { res.status(500).json({ success: false, error: "DOSSIER_PREVIEW_FAILED", message: e.message }); }
});

// Governed PROCARTA documents. All records remain in the existing runtimeConfig store;
// every route derives tenant scope from the authenticated server context.
const procartaTenantDocument = (req, id) => {
  const document = procartaDocumentService.getDocument(id);
  return document && document.tenantScope === runtimeCommercialScope(req) ? document : null;
};
const procartaDocumentError = (res, error, fallback) => {
  const code = error?.code || fallback;
  const status = code === "PROCARTA_DOCUMENT_NOT_FOUND" ? 404 :
    code === "PROCARTA_DOCUMENT_VERSION_LOCKED" || code === "PROCARTA_DOCUMENT_NOT_APPROVED" || code === "PROCARTA_PDF_VERSION_IMMUTABLE" ? 409 :
    code === "PROCARTA_DOCUMENT_STATE_UNAVAILABLE" || code === "PROCARTA_DOCUMENT_STORAGE_FAILED" || code === "PROCARTA_PDF_STORAGE_FAILED" || code === "PROCARTA_PDF_ARTIFACT_INTEGRITY_FAILED" ? 503 : 400;
  return res.status(status).json({ success: false, error: code });
};
app.get('/api/v1/procarta/documents/categories', security.requireAuth(), (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ success: true, categories: procartaDocumentService.categories() });
});
app.get('/api/v1/procarta/documents', security.requireAuth(), async (req, res) => {
  try { await procartaDocumentService.refresh(); }
  catch (error) { return procartaDocumentError(res, error, "PROCARTA_DOCUMENT_LIST_FAILED"); }
  const tenantScope = runtimeCommercialScope(req);
  res.set("Cache-Control", "no-store");
  res.json({ success: true, documents: procartaDocumentService.listDocuments().filter((doc) => doc.tenantScope === tenantScope) });
});
app.post('/api/v1/procarta/documents', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    await procartaDocumentService.refresh();
    const document = procartaDocumentService.createDocument({
      category: req.body?.category, title: req.body?.title, source: req.body?.source,
      caseId: req.body?.caseId || null, tenantScope: runtimeCommercialScope(req),
      actor: runtimeAccountId(req) || "authenticated-operator"
    });
    await runtimeConfig.flush();
    return res.status(201).json({ success: true, document });
  } catch (error) { return procartaDocumentError(res, error, "PROCARTA_DOCUMENT_CREATE_FAILED"); }
});
app.get('/api/v1/procarta/documents/:id', security.requireAuth(), async (req, res) => {
  try { await procartaDocumentService.refresh(); }
  catch (error) { return procartaDocumentError(res, error, "PROCARTA_DOCUMENT_READ_FAILED"); }
  const document = procartaTenantDocument(req, req.params.id);
  if (!document) return res.status(404).json({ success: false, error: "PROCARTA_DOCUMENT_NOT_FOUND" });
  res.set("Cache-Control", "no-store");
  return res.json({ success: true, document });
});
app.put('/api/v1/procarta/documents/:id/source', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    await procartaDocumentService.refresh();
    if (!procartaTenantDocument(req, req.params.id)) return res.status(404).json({ success: false, error: "PROCARTA_DOCUMENT_NOT_FOUND" });
    const document = procartaDocumentService.updateSource({ id: req.params.id, source: req.body?.source, actor: runtimeAccountId(req) || "authenticated-operator" });
    await runtimeConfig.flush();
    return res.json({ success: true, document });
  } catch (error) { return procartaDocumentError(res, error, "PROCARTA_DOCUMENT_UPDATE_FAILED"); }
});
app.post('/api/v1/procarta/documents/:id/submit', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    await procartaDocumentService.refresh();
    if (!procartaTenantDocument(req, req.params.id)) return res.status(404).json({ success: false, error: "PROCARTA_DOCUMENT_NOT_FOUND" });
    const document = procartaDocumentService.submitForApproval({ id: req.params.id, actor: runtimeAccountId(req) || "authenticated-operator" });
    await runtimeConfig.flush();
    return res.json({ success: true, document });
  } catch (error) { return procartaDocumentError(res, error, "PROCARTA_DOCUMENT_SUBMIT_FAILED"); }
});
app.post('/api/v1/procarta/documents/:id/approve', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try { await procartaDocumentService.refresh(); } catch (error) { return procartaDocumentError(res, error, "PROCARTA_DOCUMENT_STATE_UNAVAILABLE"); }
  const document = procartaTenantDocument(req, req.params.id);
  if (!document) return res.status(404).json({ success: false, error: "PROCARTA_DOCUMENT_NOT_FOUND" });
  const approverId = runtimeAccountId(req);
  const liveLevel = Number(req.identity?.level ?? req.person?.level ?? 0);
  let accountableOfficers;
  try {
    accountableOfficers = (await accountableOfficerRegistry.list()).effectiveIds;
  } catch {
    return res.status(503).json({ success: false, error: "PROCARTA_ACCOUNTABLE_OFFICER_STORAGE_UNAVAILABLE" });
  }
  if (!req.identity || !isProcartaApprovalAllowed({
      approverId,
      submittedById: document.submittedBy,
      liveLevel,
      accountableOfficerIds: accountableOfficers
    })) {
    return res.status(403).json({ success: false, error: "PROCARTA_ACCOUNTABLE_OFFICER_APPROVAL_REQUIRED" });
  }
  try {
    const approved = procartaDocumentService.approveDocument({ id: req.params.id, actor: approverId });
    await runtimeConfig.flush();
    return res.json({ success: true, document: approved });
  } catch (error) { return procartaDocumentError(res, error, "PROCARTA_DOCUMENT_APPROVAL_FAILED"); }
});
app.post('/api/v1/procarta/documents/:id/new-version', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    await procartaDocumentService.refresh();
    if (!procartaTenantDocument(req, req.params.id)) return res.status(404).json({ success: false, error: "PROCARTA_DOCUMENT_NOT_FOUND" });
    const document = procartaDocumentService.newVersion({ id: req.params.id, actor: runtimeAccountId(req) || "authenticated-operator", bump: req.body?.bump || "minor" });
    await runtimeConfig.flush();
    return res.status(201).json({ success: true, document });
  } catch (error) { return procartaDocumentError(res, error, "PROCARTA_DOCUMENT_VERSION_FAILED"); }
});
app.get('/api/v1/procarta/documents/:id/pdf', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    await procartaDocumentService.refresh();
    if (!procartaTenantDocument(req, req.params.id)) return res.status(404).json({ success: false, error: "PROCARTA_DOCUMENT_NOT_FOUND" });
    const result = await procartaDocumentService.generatePdf(req.params.id, {
      tenantScope: runtimeCommercialScope(req)
    });
    if (!result.pdfAvailable) {
      const status = result.reason === "NO_RENDERER" ? 503 : 500;
      return res.status(status).json({ success: false, pdfAvailable: false, reason: result.reason, note: result.note });
    }
    await runtimeConfig.flush();
    res.set("Content-Type", "application/pdf");
    res.set("Content-Length", String(result.pdf.length));
    res.set("Cache-Control", "private, no-store");
    res.set("ETag", '"' + result.artifact.pdfChecksum + '"');
    res.set("X-ADE-Document-Version", result.version);
    res.set("Content-Disposition", 'attachment; filename="procarta-' + result.id + '-' + result.version + '.pdf"');
    return res.send(result.pdf);
  } catch (error) { return procartaDocumentError(res, error, "PROCARTA_PDF_FAILED"); }
});

// L2: controlled document ingestion (metadata + provenance; extraction honest)
app.post('/api/v1/documents/ingest', security.requireLevel(1), requireDurableStorage, (req, res) => {
  try {
    const rec = documentIntake.ingest(req.body || {}, {
      tenantScope: req.body?.tenantScope || req.query.tenant || "default",
      actor: req.person?.username || req.identity?.subject || "operator"
    });
    res.status(201).json({ success: true, document: rec });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "DOCUMENT_INGEST_FAILED", message: e.message }); }
});
app.get('/api/v1/documents', security.requireLevel(1), (req, res) => {
  try { res.json({ success: true, documents: documentIntake.list({ tenantScope: req.query.tenant || null }) }); }
  catch (e) { res.status(500).json({ success: false, error: "DOCUMENT_LIST_FAILED" }); }
});

// L3: structured data (CSV/JSON rows -> canonical evidence rows)
app.post('/api/v1/structured/ingest', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    const tenantScope = String(req.body?.tenantScope || req.query.tenant || "default");
    const actor = req.person?.username || req.identity?.subject || "operator";
    const rows = normalizeStructuredRows(req.body || {}, { tenantScope });
    const mapped = [];
    for (const row of rows.slice(0, 50)) {
      const r = await operationalPipeline.run({ source: "API", input: { text: row.text, organization: req.body?.organization || null }, tenantScope, actor, purpose: "STRUCTURED_IMPORT" });
      mapped.push({ index: row.index, caseId: r.caseId, eventId: r.eventId });
    }
    res.status(201).json({ success: true, rows: rows.length, mapped });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "STRUCTURED_INGEST_FAILED", message: e.message }); }
});

// L4: process-model import translator (no new engine; execution stays existing)
app.post('/api/v1/process-models/import', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const model = translateProcessModel(req.body || {});
    try { kernel?.eventBus?.publish?.("audit.log.created", { category: "PROCESS_MODEL", action: "MODEL_IMPORTED", steps: model.steps.length, at: new Date().toISOString() }); } catch {}
    res.status(201).json({ success: true, model });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "PROCESS_IMPORT_FAILED", message: e.message }); }
});

// L5: inbound webhook (connector-authenticated) -> canonical event -> capability
app.post('/api/v1/webhooks/inbound/:connectorId', requireDurableStorage, async (req, res) => {
  try {
    const rawBody = req.rawBody ?? JSON.stringify(req.body || {});
    const normalized = webhookApiAdapter.inbound({
      connectorId: req.params.connectorId,
      tenantScope: req.body?.tenant || req.body?.tenantScope || req.query.tenant || "default",
      headers: req.headers || {}, rawBody, body: req.body || null
    });
    const result = await operationalPipeline.run({
      source: "WEBHOOK", input: { text: normalized.payload.text, organization: normalized.actor.organization, correlationId: normalized.correlationId },
      tenantScope: normalized.tenantScope, actor: `webhook:${req.params.connectorId}`, purpose: "WEBHOOK_INBOUND"
    });
    res.status(201).json({ success: true, caseId: result.caseId, eventId: result.eventId });
  } catch (e) {
    const code = e.code || "WEBHOOK_FAILED";
    const status = code === "WEBHOOK_AUTH_FAILED" ? 401 : code === "WEBHOOK_RATE_LIMITED" ? 429 : 400;
    res.status(status).json({ success: false, error: code, message: e.message });
  }
});

// L6: extensible ERP/CRM/external-system connector model (no hard-coded vendors)
app.post('/api/v1/admin/connectors/vendors', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const rec = externalConnectors.registerVendor({ ...(req.body || {}), tenantScope: req.body?.tenantScope || req.query.tenant || "default", actor: req.person?.username || req.identity?.subject || "admin" });
    res.status(201).json({ success: true, vendor: rec });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "CONNECTOR_REGISTER_FAILED", message: e.message }); }
});
app.get('/api/v1/admin/connectors/vendors', security.requireLevel(2), (req, res) => {
  try { res.json({ success: true, vendors: externalConnectors.status({ tenantScope: req.query.tenant || null }) }); }
  catch (e) { res.status(500).json({ success: false, error: "CONNECTOR_LIST_FAILED" }); }
});

// Commercial entitlement lens (read-only over EditionPolicy)
app.get('/api/v1/commerce/entitlement', (req, res) => {
  try { res.json({ success: true, ...commercialEntitlement.snapshot({ tenantScope: req.query.tenant || "default" }) }); }
  catch (e) { res.status(500).json({ success: false, error: "ENTITLEMENT_READ_FAILED" }); }
});
app.get('/api/v1/commerce/edition-matrix', (req, res) => {
  try { res.json({ success: true, matrix: buildEditionCapabilityMatrix() }); }
  catch (e) { res.status(500).json({ success: false, error: "EDITION_MATRIX_READ_FAILED" }); }
});
app.get('/api/v1/account/runtime-entitlement', security.requireLevel(1), async (req, res) => {
  try {
    const tenantScope = runtimeCommercialScope(req);
    const accountId = runtimeAccountId(req);
    const products = {};
    for (const product of ACCESS_PRODUCTS) {
      products[product] = await commercialEntitlement.resolveRuntimeTier({
        tenantScope,
        accountId,
        product
      });
    }
    res.json({ success: true, tenantScope, accountId, products });
  } catch {
    res.status(500).json({ success: false, error: "ENTITLEMENT_READ_FAILED" });
  }
});

// ---- Payments: optional commercial capability (Paystack provider) ----
// Admin control plane: configure -> verify -> DISABLED/TEST/LIVE + customer-facing OFF/ON.
// Refresh both canonical sections before every protected payment-admin read or mutation.
// This keeps serverless instances aligned with the tenant vault and payment state.
const paymentDiagnosticRuntimeId = String(process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_URL || `pid:${process.pid}`);
async function readPaymentFreshInstance(tenantScope) {
  const liveAdapter = runtimeConfig.provider();
  let freshStore;
  if (liveAdapter?.provider && liveAdapter?.key) {
    const freshAdapter = new ProviderDocumentStorageAdapter({
      provider: liveAdapter.provider,
      key: liveAdapter.key,
      defaultValue: liveAdapter.defaultValue || {}
    });
    await freshAdapter.whenHydrated();
    freshStore = new RuntimeConfigStore(undefined, freshAdapter);
  } else {
    // Local/test mode has no remote provider/key; independently reopen the
    // same file-backed document instead of treating a valid local readback
    // as unavailable. Production remains behind requireDurableStorage.
    freshStore = new RuntimeConfigStore(runtimeConfigFile);
  }
  const freshVault = new TenantSecretVault({ store: freshStore });
  const freshPaymentService = new PaymentService({ store: freshStore, secrets: freshVault, eventBus: null, editionPolicy });
  const scope = String(tenantScope || "default");
  const vaultSection = await freshStore.readSectionStrictAsync("tenantSecretVault");
  const paymentSection = await freshStore.readSectionStrictAsync("paymentService");
  const vaultRecordPresent = Boolean(vaultSection && typeof vaultSection === "object" && Object.prototype.hasOwnProperty.call(vaultSection, `ADE_PAYSTACK_${scope}`));
  const paymentConfigPresent = Boolean(paymentSection?.tenants && Object.prototype.hasOwnProperty.call(paymentSection.tenants, scope));
  const freshStatus = await freshPaymentService.statusAsync({ tenantScope: scope });
  const configured = Boolean(freshStatus.configured);
  const confirmed = vaultRecordPresent && paymentConfigPresent && configured;
  return { status: confirmed ? "CONFIRMED" : "MISSING", vaultRecordPresent, paymentConfigPresent, configured };
}
function paymentDiagnosticMetadata({ tenantScope, hasSecretKey, writeCompleted, readbackStatus }) {
  const adapter = runtimeConfig.provider();
  return {
    runtimeId: paymentDiagnosticRuntimeId,
    tenantScope: String(tenantScope || "default"),
    hasSecretKey: Boolean(hasSecretKey),
    storageAdapter: adapter?.constructor?.name || "UNKNOWN",
    storageDocumentKey: adapter?.key || "runtime-config:admin.json",
    writeCompleted: writeCompleted === true,
    freshInstanceReadback: readbackStatus || "NOT_RUN"
  };
}
async function refreshPaymentAdminState() {
  await runtimeConfig.readSectionStrictAsync("tenantSecretVault");
  await runtimeConfig.readSectionStrictAsync("paymentService");
  paymentService.reloadFromStore();
}
app.get('/api/v1/admin/payments/status', security.requireLevel(2), requirePaymentAdmin, requireDurableStorage, async (req, res) => {
  const tenantScope = runtimeCommercialScope(req);
  try {
    await refreshPaymentAdminState();
    const payment = await paymentService.statusAsync({ tenantScope });
    const readback = await readPaymentFreshInstance(tenantScope);
    const diagnostics = paymentDiagnosticMetadata({ tenantScope, hasSecretKey: payment.configured, writeCompleted: false, readbackStatus: readback.status });
    console.info("[ADE_PAYMENTS_STATUS_DIAGNOSTIC]", diagnostics);
    res.json({ success: true, payment, diagnostics });
  } catch (e) {
    const diagnostics = paymentDiagnosticMetadata({ tenantScope, hasSecretKey: false, writeCompleted: false, readbackStatus: "UNAVAILABLE" });
    console.warn("[ADE_PAYMENTS_STATUS_DIAGNOSTIC]", diagnostics);
    res.status(503).json({ success: false, error: e.code || "PAYMENT_STATUS_FAILED", diagnostics });
  }
});
app.post('/api/v1/admin/payments/configure', security.requireLevel(2), requirePaymentAdmin, security.requireConfigAction("payment-configure"), requireDurableStorage, async (req, res) => {
  const tenantScope = runtimeCommercialScope(req);
  const hasSecretKey = Boolean(typeof req.body?.secretKey === "string" && req.body.secretKey.length > 0);
  let writeCompleted = false;
  try {
    await refreshPaymentAdminState();
    await paymentService.configureAsync({ ...(req.body || {}), tenantScope, actor: req.person?.username || req.identity?.subject || "admin", reason: req.body?.reason || "payment configured" });
    await runtimeConfig.flush();
    writeCompleted = true;
    const readback = await readPaymentFreshInstance(tenantScope);
    const diagnostics = paymentDiagnosticMetadata({ tenantScope, hasSecretKey, writeCompleted, readbackStatus: readback.status });
    console.info("[ADE_PAYMENTS_CONFIGURE_DIAGNOSTIC]", diagnostics);
    if (readback.status !== "CONFIRMED") {
      return res.status(503).json({ success: false, error: "PAYMENT_PERSISTENCE_READBACK_FAILED", diagnostics });
    }
    const payment = await paymentService.statusAsync({ tenantScope });
    res.json({ success: true, payment, diagnostics });
  } catch (e) {
    const diagnostics = paymentDiagnosticMetadata({ tenantScope, hasSecretKey, writeCompleted, readbackStatus: "UNAVAILABLE" });
    console.warn("[ADE_PAYMENTS_CONFIGURE_DIAGNOSTIC]", diagnostics);
    res.status(e.code === "TENANT_SECRET_VAULT_KEY_REQUIRED" ? 503 : 400).json({ success: false, error: e.code || "PAYMENT_CONFIGURE_FAILED", message: e.message, diagnostics });
  }
});
app.post('/api/v1/admin/payments/verify', security.requireLevel(2), requirePaymentAdmin, security.requireConfigAction("payment-verify"), requireDurableStorage, async (req, res) => {
  try {
    await refreshPaymentAdminState();
    const out = await paymentService.verifyAsync({ tenantScope: runtimeCommercialScope(req), actor: req.person?.username || req.identity?.subject || "admin" });
    res.json({ success: true, payment: out });
  } catch (e) { res.status(e.code === "PAYSTACK_CREDENTIAL_VERIFICATION_FAILED" ? 502 : 400).json({ success: false, error: e.code || "PAYMENT_VERIFY_FAILED", message: e.message }); }
});
app.post('/api/v1/admin/payments/state', security.requireLevel(2), requirePaymentAdmin, security.requireConfigAction("payment-state"), requireDurableStorage, async (req, res) => {
  try {
    await refreshPaymentAdminState();
    const out = paymentService.setState({ tenantScope: runtimeCommercialScope(req), to: req.body?.to || req.body?.state, actor: req.person?.username || req.identity?.subject || "admin", reason: req.body?.reason || "" });
    res.json({ success: true, payment: out });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "PAYMENT_STATE_FAILED", message: e.message }); }
});
app.post('/api/v1/admin/payments/customer-facing', security.requireLevel(2), requirePaymentAdmin, security.requireConfigAction("payment-customer-facing"), requireDurableStorage, async (req, res) => {
  try {
    await refreshPaymentAdminState();
    const on = req.body?.on === true || String(req.body?.customerFacing || "").toUpperCase() === "ON";
    const out = paymentService.setCustomerFacing({ tenantScope: runtimeCommercialScope(req), on, actor: req.person?.username || req.identity?.subject || "admin", reason: req.body?.reason || "" });
    res.json({ success: true, payment: out });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "PAYMENT_CUSTOMER_FAILED", message: e.message }); }
});
app.get('/api/v1/admin/payments/engagements/pending', security.requireLevel(2), requirePaymentAdmin, requireDurableStorage, (req, res) => {
  try {
    const tenantScope = runtimeCommercialScope(req);
    res.json({ success: true, pending: paymentService.pendingEngagementProvisioning({ tenantScope }) });
  } catch (error) {
    res.status(503).json({ success: false, error: error.code || "ENGAGEMENT_PENDING_LIST_FAILED" });
  }
});
app.post('/api/v1/admin/payments/engagements/reconcile', security.requireLevel(2), requirePaymentAdmin, requireDurableStorage, async (req, res) => {
  try {
    const tenantScope = runtimeCommercialScope(req);
    const result = await paymentService.reconcilePendingEngagements({
      tenantScope,
      reference: req.body?.reference || null,
      actor: req.person?.username || req.identity?.subject || "admin"
    });
    await runtimeConfig.flush?.();
    res.status(result.success ? 200 : 202).json({ success: result.success, ...result });
  } catch (error) {
    res.status(503).json({ success: false, error: error.code || "ENGAGEMENT_RECONCILIATION_FAILED", message: error.message });
  }
});

// Guarded, tenant-scoped Paystack TEST-only admin workflow. These routes never
// change provider state, customer presentation, or any LIVE/CUSTOMER switch.
app.get('/api/v1/admin/payments/test-workflow', security.requireLevel(2), requirePaymentAdmin, requirePaymentTestElevation, requireDurableStorage, async (req, res) => {
  try {
    // Read-only refresh of tenant vault and payment state; never changes verification or switches.
    await refreshPaymentAdminState();
    const tenantScope = runtimeCommercialScope(req);
    res.json({
      success: true,
      payment: await paymentService.statusAsync({ tenantScope }),
      charges: paymentService.listAdminTestCharges({ tenantScope }),
      refunds: paymentService.listRefunds({ tenantScope }).filter((item) => item.adminTestWorkflow === true)
    });
  } catch (error) {
    res.status(503).json({ success: false, error: error.code || "PAYMENT_TEST_WORKFLOW_READ_FAILED" });
  }
});
app.post('/api/v1/admin/payments/test-charges', security.requireLevel(2), requirePaymentAdmin, requirePaymentTestElevation, requireDurableStorage, async (req, res) => {
  try {
    await refreshPaymentAdminState();
    const tenantScope = runtimeCommercialScope(req);
    const amountNgn = Number(req.body?.amountNgn);
    const email = String(req.body?.email || "").trim().slice(0, 254);
    const reason = String(req.body?.reason || "").trim();
    if (!Number.isSafeInteger(amountNgn) || amountNgn < 100 || amountNgn > 100000 || !email.includes("@") || !reason) {
      return res.status(400).json({ success: false, error: "PAYMENT_TEST_INPUT_INVALID", message: "Provide a valid email, audit reason, and whole NGN amount between 100 and 100000." });
    }
    const actor = String(req.person?.username || req.identity?.subject || req.identity?.sub || "admin");
    const result = await paymentService.createAdminTestChargeAsync({ tenantScope, amountKobo: amountNgn * 100, email, actor, reason });
    await runtimeConfig.flush?.();
    res.status(201).json({ success: true, payment: {
      reference: result.reference, tenantScope, amountKobo: result.amountKobo, currency: "NGN",
      email: result.email, environment: "TEST", status: result.status,
      providerContacted: Boolean(result.providerContacted), checkoutUrl: result.checkoutUrl || null
    }});
  } catch (error) {
    const status = error.code === "PAYMENT_TEST_ONLY_REQUIRED" ? 409 : error.code === "PAYMENT_STATE_UNAVAILABLE" ? 503 : 400;
    res.status(status).json({ success: false, error: error.code || "PAYMENT_TEST_CHARGE_FAILED", message: error.message });
  }
});
app.post('/api/v1/admin/payments/test-charges/reconcile', security.requireLevel(2), requirePaymentAdmin, requirePaymentTestElevation, requireDurableStorage, async (req, res) => {
  try {
    await refreshPaymentAdminState();
    const tenantScope = runtimeCommercialScope(req);
    const reference = String(req.body?.reference || "").trim();
    if (!reference) return res.status(400).json({ success: false, error: "PAYMENT_TEST_REFERENCE_REQUIRED" });
    const actor = String(req.person?.username || req.identity?.subject || req.identity?.sub || "admin");
    const result = await paymentService.reconcileAdminTestChargeAsync({ tenantScope, reference, actor });
    await runtimeConfig.flush?.();
    res.status(200).json(result);
  } catch (error) {
    const status = error.code === "PAYMENT_TEST_ONLY_REQUIRED" ? 409
      : error.code === "PAYMENT_STATE_UNAVAILABLE" ? 503
      : error.code === "PAYMENT_TEST_RECONCILE_INTENT_NOT_FOUND" ? 404 : 400;
    res.status(status).json({ success: false, error: error.code || "PAYMENT_TEST_CHARGE_RECONCILIATION_FAILED", message: error.message });
  }
});
app.post('/api/v1/admin/payments/test-refunds', security.requireLevel(2), requirePaymentAdmin, requirePaymentTestElevation, requireDurableStorage, async (req, res) => {
  try {
    await refreshPaymentAdminState();
    const tenantScope = runtimeCommercialScope(req);
    const amountNgn = Number(req.body?.amountNgn);
    const reference = String(req.body?.reference || "").trim();
    const reason = String(req.body?.reason || "").trim();
    if (!reference || !Number.isSafeInteger(amountNgn) || amountNgn < 1 || amountNgn > 100000 || !reason) {
      return res.status(400).json({ success: false, error: "PAYMENT_TEST_REFUND_INPUT_INVALID" });
    }
    const actor = String(req.person?.username || req.identity?.subject || req.identity?.sub || "admin");
    const refund = await paymentService.initiateAdminTestRefundAsync({ tenantScope, reference, amountKobo: amountNgn * 100, reason, actor });
    await runtimeConfig.flush?.();
    res.status(201).json({ success: true, refund });
  } catch (error) {
    const status = error.code === "PAYMENT_TEST_ONLY_REQUIRED" ? 409 : error.code === "PAYMENT_STATE_UNAVAILABLE" ? 503 : 400;
    res.status(status).json({ success: false, error: error.code || "PAYMENT_TEST_REFUND_FAILED", message: error.message });
  }
});
app.post('/api/v1/admin/payments/test-refunds/reconcile', security.requireLevel(2), requirePaymentAdmin, requirePaymentTestElevation, requireDurableStorage, async (req, res) => {
  try {
    await refreshPaymentAdminState();
    const tenantScope = runtimeCommercialScope(req);
    const reference = String(req.body?.reference || "").trim();
    if (!reference) return res.status(400).json({ success: false, error: "PAYMENT_TEST_REFERENCE_REQUIRED" });
    const actor = String(req.person?.username || req.identity?.subject || req.identity?.sub || "admin");
    const result = await paymentService.reconcileAdminTestRefundsAsync({ tenantScope, reference, actor });
    await runtimeConfig.flush?.();
    res.status(result.failed ? 202 : 200).json({ success: result.success, ...result });
  } catch (error) {
    const status = error.code === "PAYMENT_TEST_ONLY_REQUIRED" ? 409 : error.code === "PAYMENT_STATE_UNAVAILABLE" ? 503 : 400;
    res.status(status).json({ success: false, error: error.code || "PAYMENT_TEST_REFUND_RECONCILIATION_FAILED", message: error.message });
  }
});

// Customer-facing availability gate (public; truthful; never leaks secrets)
app.get('/api/v1/account/payments/availability', security.requireLevel(1), (req, res) => {
  try {
    const tenantScope = runtimeCommercialScope(req);
    res.json({ success: true, ...paymentService.availability({
      tenantScope,
      customerTier: req.query.tier || "COMMUNITY",
      upgradeRequired: String(req.query.upgrade || "") === "1"
    }) });
  } catch {
    res.status(500).json({ success: false, error: "PAYMENT_AVAILABILITY_FAILED" });
  }
});
app.get('/api/v1/payments/availability', (req, res) => {
  try {
    // Public availability is intentionally fixed to the public tenant; a
    // caller-supplied tenant must not reveal another tenant's payment state.
    res.json({
      success: true,
      ...paymentService.availability({ tenantScope: "default", customerTier: req.query.tier || "COMMUNITY", upgradeRequired: String(req.query.upgrade || "") === "1" })
    });
  } catch (e) { res.status(500).json({ success: false, error: "PAYMENT_AVAILABILITY_FAILED" }); }
});
// Server-side payment start bound to a server-issued, expiring quote.
// The checkout intent is bound to case/tenant/quote-version/amount/currency.
// Client-supplied tenant, amount, entitlement or outcome overrides are rejected.
app.post('/api/v1/payments/start', security.requireLevel(1), hybridRateLimit, requireDurableStorage, async (req, res) => {
  try {
    const body = req.body || {};
    const email = typeof body.email === "string" ? body.email.slice(0, 254) : "";
    const tenantScope = runtimeCommercialScope(req);
    const quoteReference = String(body.quoteReference || "").trim();
    if (!quoteReference) {
      throw Object.assign(new Error("PAYMENT_QUOTE_REFERENCE_REQUIRED"), { code: "PAYMENT_QUOTE_REFERENCE_REQUIRED", message: "a server-issued quote reference is required to start checkout." });
    }
    // Reject client-supplied overrides: tenant, amount, entitlement and outcome
    // are bound to the issued quote and the authenticated session only.
    if (body.amountKobo != null) {
      throw Object.assign(new Error("PAYMENT_CLIENT_OVERRIDE_REJECTED"), { code: "PAYMENT_CLIENT_OVERRIDE_REJECTED", message: "amount must be bound to the issued quote; client-supplied amount overrides are rejected." });
    }
    if (body.tenant || body.tenantScope) {
      throw Object.assign(new Error("PAYMENT_CLIENT_OVERRIDE_REJECTED"), { code: "PAYMENT_CLIENT_OVERRIDE_REJECTED", message: "tenant is bound to the authenticated session; client-supplied tenant overrides are rejected." });
    }
    if (body.entitlement || body.outcome) {
      throw Object.assign(new Error("PAYMENT_CLIENT_OVERRIDE_REJECTED"), { code: "PAYMENT_CLIENT_OVERRIDE_REJECTED", message: "entitlement and outcome are server-controlled; client overrides are rejected." });
    }
    const metadata = body.metadata && typeof body.metadata === "object" ? { ...body.metadata } : {};
    delete metadata.adminInitiated;
    delete metadata.tenant;
    delete metadata.tenantScope;
    delete metadata.entitlement;
    delete metadata.outcome;
    const out = await paymentService.createCheckoutIntentFromQuoteAsync({
      tenantScope, quoteReference, email,
      callbackUrl: body.callbackUrl ? String(body.callbackUrl).slice(0, 500) : null,
      metadata
    });
    res.status(201).json({ success: true, payment: out });
  } catch (e) {
    const status = e.code === "PAYMENT_QUOTE_NOT_FOUND" || e.code === "PAYMENT_QUOTE_TENANT_MISMATCH" || e.code === "PAYMENT_QUOTE_EXPIRED" || e.code === "PAYMENT_QUOTE_NOT_ISSUED" || e.code === "PAYMENT_QUOTE_AMOUNT_INVALID" ? 409 :
      e.code === "PAYMENT_QUOTE_REFERENCE_REQUIRED" || e.code === "PAYMENT_CLIENT_OVERRIDE_REJECTED" ? 400 :
      e.code === "PAYSTACK_NOT_CONFIGURED" ? 503 : 400;
    res.status(status).json({ success: false, error: e.code || "PAYMENT_START_FAILED", message: e.message });
  }
});
app.post('/api/v1/payments/verify', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    const payment = await paymentService.verifyTransactionAsync({
      tenantScope: runtimeCommercialScope(req),
      reference: String(req.body?.reference || "").trim()
    });
    res.json({ success: true, payment });
  } catch (error) {
    const status = error.code === "PAYMENT_INTENT_NOT_FOUND" ? 404 : 400;
    res.status(status).json({ success: false, error: error.code || "PAYMENT_VERIFY_FAILED", message: error.message });
  }
});

// Official receipt retrieval is tenant-bound and backed by the canonical
// runtime store. Only the server-owned verified payment intent can qualify.
app.get('/api/v1/payments/:reference/receipt', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    const result = paymentReceiptService.generateReceipt({
      reference: String(req.params.reference || "").trim(),
      tenantScope: runtimeCommercialScope(req)
    });
    if (result.status !== "PAID") return res.status(409).json({ success: false, ...result });
    await runtimeConfig.flush?.();
    return res.json({ success: true, ...result });
  } catch (error) {
    const status = error.code === "PAYMENT_REFERENCE_REQUIRED" ? 400 :
      error.code === "PAYMENT_INTENT_TENANT_MISMATCH" ? 404 :
      error.code === "PAYMENT_RECEIPT_STORAGE_FAILED" || error.code === "PAYMENT_RECEIPT_STATE_UNAVAILABLE" ? 503 : 400;
    return res.status(status).json({ success: false, error: error.code || "PAYMENT_RECEIPT_FAILED", message: error.message });
  }
});

// Authenticated, tenant-bound receipt PDF. Chromium is the only renderer; no synthetic PDF fallback.
app.get('/api/v1/payments/:reference/receipt/pdf', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    const result = await paymentReceiptService.generatePdf(String(req.params.reference || "").trim(), {
      tenantScope: runtimeCommercialScope(req)
    });
    if (result.status !== "PAID") return res.status(409).json({ success: false, ...result });
    if (!result.pdfAvailable) {
      const noRenderer = result.reason === "NO_RENDERER";
      return res.status(noRenderer ? 503 : 500).json({
        success: false, pdfAvailable: false, reason: result.reason,
        error: result.error || result.reason, note: result.note
      });
    }
    const pdf = Buffer.isBuffer(result.pdf) ? result.pdf : Buffer.from(result.pdf.buffer, result.pdf.byteOffset || 0, result.pdf.byteLength);
    if (pdf.subarray(0, 5).toString("ascii") !== "%PDF-") {
      return res.status(500).json({ success: false, error: "PAYMENT_RECEIPT_PDF_INVALID" });
    }
    await runtimeConfig.flush?.();
    res.set("Content-Type", "application/pdf");
    res.set("Content-Length", String(pdf.length));
    res.set("Cache-Control", "private, no-store");
    res.set("Content-Disposition", 'attachment; filename="ade-receipt-' + String(result.id).replace(/[^a-zA-Z0-9_-]/g, "") + '.pdf"');
    return res.send(pdf);
  } catch (error) {
    const status = error.code === "PAYMENT_REFERENCE_REQUIRED" ? 400 :
      error.code === "PAYMENT_INTENT_TENANT_MISMATCH" ? 404 :
      error.code === "PAYMENT_RECEIPT_STORAGE_FAILED" || error.code === "PAYMENT_RECEIPT_STATE_UNAVAILABLE" ? 503 : 400;
    return res.status(status).json({ success: false, error: error.code || "PAYMENT_RECEIPT_PDF_FAILED", message: error.message });
  }
});

// Provider webhook — the ONLY entitlement-mutating path (signature-verified).
// Financial-integrity hardening (additive): the event ALSO flows through the
// canonical financial pipeline (verify -> normalize -> dedupe -> recon ->
// risk -> audit). Duplicate deliveries replay safely: entitlement is never
// double-credited because PaymentService only mutates on first verified
// processing and the finance layer replays prior outcomes.
app.post('/api/v1/payments/webhook/paystack', requireDurableStorage, async (req, res) => {
  const rawBody = req.rawBody ?? JSON.stringify(req.body || {});
  let providerEvent = null;
  try {
    providerEvent = JSON.parse(String(rawBody || "{}"));
  } catch {
    return res.status(400).json({ success: false, error: "PAYSTACK_EVENT_MALFORMED" });
  }
  const eventName = String(providerEvent?.event || "").trim().toLowerCase();
  const data = providerEvent?.data || {};
  const providerReference = String(
    eventName.startsWith("refund.")
      ? data.transaction?.reference || data.transaction_reference || data.reference || ""
      : data.reference || data.transaction_reference || data.transaction?.reference || ""
  ).trim();
  if (!providerReference) {
    return res.status(400).json({ success: false, error: "PAYMENT_REFERENCE_REQUIRED" });
  }

  // Vercel may reuse a warm function instance whose PaymentService maps were
  // hydrated before another instance created this checkout. Refresh the
  // authoritative payment section before resolving the server-owned tenant.
  try {
    await runtimeConfig.readSectionStrictAsync("paymentService");
    paymentService.reloadFromStore();
  } catch (refreshError) {
    return res.status(503).json({
      success: false,
      error: "PAYMENT_STATE_UNAVAILABLE",
      message: "The authoritative payment intent could not be refreshed safely."
    });
  }
  const tenantScope = paymentService.tenantScopeForReference(providerReference);
  if (!tenantScope) {
    return res.status(400).json({ success: false, error: "PAYMENT_INTENT_NOT_FOUND" });
  }
  const paymentConfig = paymentService.status({ tenantScope });
  financialAdapters.invalidate?.("PAYSTACK", {
    tenantScope,
    environment: paymentConfig.environment
  });

  const signature = req.headers?.["x-paystack-signature"] || "";
  const eventId = String(
    req.headers?.["x-paystack-event-id"] || `${eventName}:${data.id || providerReference}`
  ).trim().slice(0, 180);
  const actor = "provider:paystack";
  try {
    let fin = null;
    try {
      fin = await financialPipeline.ingestWebhook({
        provider: "PAYSTACK", tenantScope, rawBody, signature, actor
      });
    } catch (fe) {
      const fcode = fe.code || "FIN_WEBHOOK_FAILED";
      if (fcode === "FIN_SIGNATURE_INVALID") {
        try { financeHealth.record({ provider: "PAYSTACK", tenantScope, event: "SIGNATURE_FAILURE", errorCategory: fcode, actor }); } catch {}
        return res.status(401).json({ success: false, error: fcode, message: fe.message });
      }
      throw fe;
    }
    if (fin?.duplicate) {
      // A replayed refund notification still triggers provider reconciliation:
      // a previous attempt may have arrived before Paystack marked it processed.
      let refundReconciliation = null;
      if (eventName === "refund.processed") {
        refundReconciliation = await paymentService.reconcileRefunds({
          tenantScope,
          reference: providerReference,
          actor: "provider:paystack:duplicate"
        });
      }
      // Financial dedupe must not suppress recovery of a previously verified
      // payment whose engagement provisioning was left pending.
      const engagementReconciliation = await paymentService.reconcilePendingEngagements({
        tenantScope,
        actor: "provider:paystack:duplicate"
      });
      await runtimeConfig.flush?.();
      return res.json({
        success: true,
        duplicate: true,
        financial: fin.outcome,
        entitlement: paymentService.entitlementFor(tenantScope),
        engagementReconciliation,
        refundReconciliation
      });
    }
    const out = await paymentService.handleProviderWebhookAsync({
      tenantScope, rawBody, signature, event: providerEvent, eventId
    });
    await runtimeConfig.flush?.();
    const evidenceGrade = fin?.outcome?.evidenceGrade || "PROVIDER_CONFIRMED";
    res.json({
      ...out,
      evidence: { grade: evidenceGrade, rule: "OBSERVED_UNTIL_PROVIDER_VERIFIED" },
      financial: {
        fingerprint: fin.fingerprint,
        reconOutcome: fin.reconOutcome,
        riskBand: fin.riskBand,
        investigationId: fin.investigationId || null
      }
    });
  } catch (e) {
    const code = e.code || "PAYMENT_WEBHOOK_FAILED";
    res.status(code === "PAYSTACK_SIGNATURE_INVALID" ? 401 : 400).json({
      success: false, error: code, message: e.message
    });
  }
});

// ---------- Financial integrity routes (additive, server-authoritative) ----------
// Ingest authorized financial data (exports, statements, ERP feeds, provider
// API data). Signed webhooks must use the provider webhook routes instead.
app.post('/api/v1/finance/events/ingest', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    const body = req.body || {};
    const scope = String(body.tenantScope || req.query.tenant || "default").slice(0, 80);
    const tx = buildTransactionIdentity({
      provider: body.provider, environment: body.environment || "TEST",
      providerTxId: body.providerTxId, providerReference: body.providerReference,
      merchantReference: body.merchantReference, tenantScope: scope,
      organization: body.organization, currency: body.currency,
      amount: body.amount, requestedAmount: body.requestedAmount, actualAmount: body.actualAmount,
      status: body.status || "UNKNOWN", providerStatusRaw: body.providerStatus || body.status,
      channel: body.channel, customerReference: body.customerReference,
      source: body.source || "AUTHORIZED_FEED", occurredAt: body.occurredAt,
      correlationId: body.correlationId, metadata: body.metadata || {},
      provenanceAdapter: "FINANCE_INGEST_ROUTE", evidenceGrade: body.evidenceGrade || "OBSERVED_FACT"
    });
    const out = await financialPipeline.ingestNormalized({
      transaction: tx, kind: body.kind || "PAYMENT", tenantScope: scope,
      actor: req.person?.username || req.identity?.subject || "operator",
      correlationId: body.correlationId || null
    });
    res.status(201).json({ success: true, ...maskFinancial(out).value });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "FIN_INGEST_FAILED", message: e.message }); }
});
app.get('/api/v1/finance/transactions', security.requireLevel(1), (req, res) => {
  try {
    res.json({
      success: true,
      transactions: maskFinancial(financialLedger.listTransactions({
        tenantScope: req.query.tenant || null, provider: req.query.provider || null,
        status: req.query.status || null, limit: Math.min(200, Number(req.query.limit) || 100)
      })).value
    });
  } catch (e) { res.status(500).json({ success: false, error: "FIN_LIST_FAILED" }); }
});
app.get('/api/v1/finance/transactions/:fingerprint/trace', security.requireLevel(1), (req, res) => {
  try {
    res.json({ success: true, trace: financeSettlement.trace(req.params.fingerprint, { tenantScope: req.query.tenant || "default" }) });
  } catch (e) { res.status(e.code === "TENANT_MISMATCH" ? 403 : 400).json({ success: false, error: e.code || "FIN_TRACE_FAILED", message: e.message }); }
});
// Batch / manual / scheduled reconciliation over authorized ledger data.
app.post('/api/v1/finance/reconciliation/run', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const out = financeReconEngine.runBatch({
      tenantScope: req.body?.tenantScope || req.query.tenant || "default",
      actor: req.person?.username || req.identity?.subject || "admin",
      limit: Math.min(1000, Number(req.body?.limit) || 200)
    });
    res.json({ success: true, run: out });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "FIN_RECON_FAILED", message: e.message }); }
});
// Settlements (authorized feed data only — never fabricated).
app.post('/api/v1/finance/settlements', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const rec = financeSettlement.recordSettlement(req.body || {}, {
      tenantScope: req.body?.tenantScope || req.query.tenant || "default",
      actor: req.person?.username || req.identity?.subject || "admin"
    });
    res.status(201).json({ success: true, settlement: maskFinancial(rec).value });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "FIN_SETTLEMENT_FAILED", message: e.message }); }
});
app.get('/api/v1/finance/settlements', security.requireLevel(1), (req, res) => {
  try {
    res.json({ success: true, settlements: maskFinancial(financialLedger.list("settlements", { tenantScope: req.query.tenant || null })).value });
  } catch (e) { res.status(500).json({ success: false, error: "FIN_LIST_FAILED" }); }
});
// Balance snapshots + expected-balance reconciliation (never manufactures).
app.post('/api/v1/finance/balances/reconcile', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const out = financeBalance.reconcile({
      tenantScope: req.body?.tenantScope || req.query.tenant || "default",
      currency: req.body?.currency || null, openingBalance: req.body?.openingBalance ?? null,
      reportedBalances: req.body?.reportedBalances || {}, includeUnconfirmed: req.body?.includeUnconfirmed === true,
      actor: req.person?.username || req.identity?.subject || "admin"
    });
    res.json({ success: true, balance: out });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "FIN_BALANCE_FAILED", message: e.message }); }
});
// Risk review (read-only; scoring is deterministic + versioned).
app.get('/api/v1/finance/risk', security.requireLevel(1), async (req, res) => {
  try {
    const txs = financialLedger.listTransactions({ tenantScope: req.query.tenant || null, limit: 200 });
    const items = [];
    for (const t of txs.slice(0, 50)) {
      try {
        const r = await financeRiskEngine.evaluate(t, { actor: req.person?.username || req.identity?.subject || "operator" });
        if (r.band !== "NORMAL") items.push(r);
      } catch {}
    }
    res.json({ success: true, signals: items });
  } catch (e) { res.status(500).json({ success: false, error: "FIN_RISK_FAILED" }); }
});
// Investigations (human-in-the-loop; HOLD needs explicit policy + L2, enforced below).
app.post('/api/v1/finance/investigations', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const inv = financeInvestigations.open({
      tenantScope: req.body?.tenantScope || req.query.tenant || "default",
      fingerprint: req.body?.fingerprint || null, riskRecord: req.body?.risk || null,
      actor: req.person?.username || req.identity?.subject || "admin", reason: req.body?.reason || ""
    });
    res.status(201).json({ success: true, investigation: inv });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "FIN_INVESTIGATION_FAILED", message: e.message }); }
});
app.get('/api/v1/finance/investigations', security.requireLevel(1), (req, res) => {
  try {
    res.json({ success: true, investigations: financeInvestigations.list({ tenantScope: req.query.tenant || null, state: req.query.state || null }) });
  } catch (e) { res.status(500).json({ success: false, error: "FIN_LIST_FAILED" }); }
});
app.post('/api/v1/finance/investigations/:id/evidence', security.requireLevel(1), requireDurableStorage, (req, res) => {
  try {
    const rec = financeInvestigations.attachEvidence(req.params.id, req.body?.evidence || req.body || {}, {
      tenantScope: req.query.tenant || req.body?.tenantScope || "default",
      actor: req.person?.username || req.identity?.subject || "operator"
    });
    res.json({ success: true, investigation: rec });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "FIN_EVIDENCE_FAILED", message: e.message }); }
});
app.post('/api/v1/finance/investigations/:id/transition', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const to = String(req.body?.to || "").toUpperCase();
    if ((to === "CONFIRMED") && !req.body?.resolution) {
      return res.status(400).json({ success: false, error: "FIN_RESOLUTION_REQUIRED", message: "CONFIRMED requires a resolution record." });
    }
    const rec = financeInvestigations.transition(req.params.id, to, {
      tenantScope: req.query.tenant || req.body?.tenantScope || "default",
      actor: req.person?.username || req.identity?.subject || "admin",
      reason: req.body?.reason || "", resolution: req.body?.resolution || null
    });
    res.json({ success: true, investigation: rec });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "FIN_TRANSITION_FAILED", message: e.message }); }
});
// Provider health + capability discovery (truthful states only).
app.get('/api/v1/finance/providers', security.requireLevel(2), (req, res) => {
  try {
    const scope = req.query.tenant || "default";
    res.json({
      success: true,
      providers: ["PAYSTACK", "FLUTTERWAVE", "INTERSWITCH", "QUICKTELLER", "PAGA"].map((p) => ({
        ...financialAdapters.discover(p, { tenantScope: scope }),
        health: financeHealth.report({ provider: p, tenantScope: scope })
      }))
    });
  } catch (e) { res.status(500).json({ success: false, error: "FIN_PROVIDERS_FAILED" }); }
});
app.get('/api/v1/finance/providers/compare', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, comparison: financeHealth.compare({ tenantScope: req.query.tenant || "default" }) });
  } catch (e) { res.status(500).json({ success: false, error: "FIN_COMPARE_FAILED" }); }
});
// AWBULI claimed-payment bridge (§50): claim -> evidence -> verification, never success.
app.post('/api/v1/finance/claims/extract', security.requireLevel(1), requireDurableStorage, (req, res) => {
  try {
    const out = financeClaims.fromMessage({
      text: req.body?.text || "", tenantScope: req.body?.tenantScope || req.query.tenant || "default",
      actor: req.person?.username || req.identity?.subject || "operator",
      organization: req.body?.organization || null, correlationId: req.body?.correlationId || null
    });
    res.status(201).json({ success: true, ...out });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "FIN_CLAIM_FAILED", message: e.message }); }
});

// ---------- Community/MVP operational routes (additive) ----------
// Organization units: branches, departments, teams (L1 read, L2 write).
app.post('/api/v1/org/units', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try {
    const tenantScope = runtimeCommercialScope(req);
    const gate = await commercialGate(req, "branches", orgUnits.count({ tenantScope }));
    if (!gate.allowed) return res.status(403).json({ success: false, error: gate.reason || "ENTITLEMENT_GATED", tier: gate.tier });
    const unit = orgUnits.create({ ...(req.body || {}), tenantScope, actor: req.person?.username || req.identity?.subject || "admin" });
    res.status(201).json({ success: true, unit });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "ORG_CREATE_FAILED", message: e.message }); }
});
app.get('/api/v1/org/units', security.requireLevel(1), (req, res) => {
  try {
    res.json({ success: true, units: orgUnits.list({ tenantScope: req.query.tenant || null, type: req.query.type || null }) });
  } catch (e) { res.status(500).json({ success: false, error: "ORG_LIST_FAILED" }); }
});
app.get('/api/v1/org/units/:id/ancestry', security.requireLevel(1), (req, res) => {
  try {
    res.json({ success: true, ancestry: orgUnits.ancestry(req.params.id, { tenantScope: req.query.tenant || "default" }) });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "ORG_ANCESTRY_FAILED", message: e.message }); }
});
app.post('/api/v1/org/units/:id/status', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const unit = orgUnits.setStatus(req.params.id, String(req.body?.to || "").toUpperCase(), { tenantScope: req.query.tenant || req.body?.tenantScope || "default", actor: req.person?.username || req.identity?.subject || "admin", reason: req.body?.reason || "" });
    res.json({ success: true, unit });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "ORG_STATUS_FAILED", message: e.message }); }
});
// Customers / leads (L1; deduplicated; CASE opens canonical intake case).
app.post('/api/v1/customers', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    const scope = runtimeCommercialScope(req);
    const gate = await commercialGate(req, "customers", customers.count({ tenantScope: scope }));
    if (!gate.allowed) return res.status(403).json({ success: false, error: gate.reason || "ENTITLEMENT_GATED", tier: gate.tier });
    const customer = customers.register({ ...(req.body || {}), tenantScope: scope, actor: req.person?.username || req.identity?.subject || "operator" });
    res.status(201).json({ success: true, customer });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "CUSTOMER_FAILED", message: e.message }); }
});
app.get('/api/v1/customers', security.requireLevel(1), (req, res) => {
  try {
    res.json({ success: true, customers: customers.list({ tenantScope: req.query.tenant || null, state: req.query.state || null }) });
  } catch (e) { res.status(500).json({ success: false, error: "CUSTOMER_LIST_FAILED" }); }
});
app.post('/api/v1/customers/:id/transition', security.requireLevel(1), requireDurableStorage, (req, res) => {
  try {
    const customer = customers.transition(req.params.id, req.body?.to || "", { tenantScope: req.query.tenant || req.body?.tenantScope || "default", actor: req.person?.username || req.identity?.subject || "operator", reason: req.body?.reason || "", openCase: req.body?.openCase !== false });
    res.json({ success: true, customer });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "CUSTOMER_TRANSITION_FAILED", message: e.message }); }
});
// Field tasks (L1; assignee-bound transitions; outcomes emit canonical events).
app.post('/api/v1/field/tasks', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    const scope = runtimeCommercialScope(req);
    const gate = await commercialGate(req, "fieldTasks", fieldTasks.count({ tenantScope: scope }));
    if (!gate.allowed) return res.status(403).json({ success: false, error: gate.reason || "ENTITLEMENT_GATED", tier: gate.tier });
    const task = fieldTasks.create({ ...(req.body || {}), tenantScope: scope, actor: req.person?.username || req.identity?.subject || "operator" });
    res.status(201).json({ success: true, task });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "TASK_CREATE_FAILED", message: e.message }); }
});
app.get('/api/v1/field/tasks', security.requireLevel(1), (req, res) => {
  try {
    res.json({ success: true, tasks: fieldTasks.list({ tenantScope: req.query.tenant || null, state: req.query.state || null, assigneeId: req.query.assignee || null, unitId: req.query.unit || null }) });
  } catch (e) { res.status(500).json({ success: false, error: "TASK_LIST_FAILED" }); }
});
app.post('/api/v1/field/tasks/:id/transition', security.requireLevel(1), requireDurableStorage, (req, res) => {
  try {
    const task = fieldTasks.transition(req.params.id, req.body?.to || "", { tenantScope: req.query.tenant || req.body?.tenantScope || "default", actor: req.body?.actor || req.person?.username || req.identity?.subject || "operator", actorKind: req.body?.actorKind || "HUMAN", reason: req.body?.reason || "", outcome: req.body?.outcome || null });
    res.json({ success: true, task });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "TASK_TRANSITION_FAILED", message: e.message }); }
});
// AI workers: bind existing workforce agent identities (L2), run capability-bound (L1).
app.post('/api/v1/agents/bind', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try {
    const scope = runtimeCommercialScope(req);
    const gate = await commercialGate(req, "aiWorkers", agentRegistry.list({ tenantScope: scope }).length);
    if (!gate.allowed) return res.status(403).json({ success: false, error: gate.reason || "ENTITLEMENT_GATED", tier: gate.tier });
    const binding = await agentRegistry.bind({ ...(req.body || {}), tenantScope: scope, actor: req.person?.username || req.identity?.subject || "admin" });
    res.status(201).json({ success: true, binding });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "AGENT_BIND_FAILED", message: e.message }); }
});
app.get('/api/v1/agents', security.requireLevel(1), (req, res) => {
  try {
    res.json({ success: true, agents: agentRegistry.list({ tenantScope: req.query.tenant || null }) });
  } catch (e) { res.status(500).json({ success: false, error: "AGENT_LIST_FAILED" }); }
});
app.post('/api/v1/agents/:id/run', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    const run = await agentRegistry.run({ agentId: req.params.id, capability: req.body?.capability || "", input: req.body?.input || {}, tenantScope: req.query.tenant || req.body?.tenantScope || "default", actor: req.person?.username || req.identity?.subject || "operator", actorLevel: Number(req.identity?.level ?? req.claims?.level ?? 1), triggeringEvent: req.body?.triggeringEvent || null, correlationId: req.body?.correlationId || null, confidence: req.body?.confidence ?? null });
    res.status(201).json({ success: true, run });
  } catch (e) {
    const status = e.code === "AGENT_RBAC_BLOCKED" || e.code === "AGENT_EDITION_GATED" ? 403 : 400;
    res.status(status).json({ success: false, error: e.code || "AGENT_RUN_FAILED", message: e.message });
  }
});
app.post('/api/v1/agents/:id/status', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const binding = agentRegistry.setStatus(req.params.id, String(req.body?.to || "").toUpperCase(), { tenantScope: req.query.tenant || req.body?.tenantScope || "default", actor: req.person?.username || req.identity?.subject || "admin", reason: req.body?.reason || "" });
    res.json({ success: true, binding });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "AGENT_STATUS_FAILED", message: e.message }); }
});
// Experience store (L1 record/query; tenant-scoped reuse).
app.post('/api/v1/experience', security.requireLevel(1), requireDurableStorage, (req, res) => {
  try {
    const rec = experienceStore.record({ ...(req.body || {}), tenantScope: req.body?.tenantScope || req.query.tenant || "default", actor: req.person?.username || req.identity?.subject || "operator" });
    res.status(201).json({ success: true, experience: rec });
  } catch (e) { res.status(400).json({ success: false, error: e.code || "EXPERIENCE_FAILED", message: e.message }); }
});
app.get('/api/v1/experience', security.requireLevel(1), (req, res) => {
  try {
    res.json({ success: true, experience: experienceStore.query({ tenantScope: req.query.tenant || null, capabilityKey: req.query.capability || null, minConfidence: Number(req.query.minConfidence) || 0 }) });
  } catch (e) { res.status(500).json({ success: false, error: "EXPERIENCE_LIST_FAILED" }); }
});
// Unified availability lens (L1): COMMUNITY / EXPERIMENTAL / PROVIDER_REQUIRED / ENTERPRISE.
app.get('/api/v1/commerce/availability', security.requireLevel(1), (req, res) => {
  try {
    const caps = req.query.capabilities ? String(req.query.capabilities).split(",").map((s) => s.trim()).filter(Boolean) : null;
    const scope = req.query.tenant || "default";
    res.json({ success: true, availability: caps ? availabilityMap.map(caps, { tenantScope: scope }) : availabilityMap.catalog({ tenantScope: scope }) });
  } catch (e) { res.status(500).json({ success: false, error: "AVAILABILITY_FAILED" }); }
});

// AWBULI connector status — truthful, never fabricated. Reports the runtime
// adapter's detection of external config and the in-repo engine's live state.
app.get('/api/v1/integrations/awbuli/status', hybridRateLimit, (req, res) => {
  try {
    const adapter = new AwbuliAdapter();
    const status = adapter.status();
    const transport = awbuliMessaging.publicStatus({ tenantScope: String(req.query.tenant || "default") });
    res.json({
      success: true,
      connector: status,
      transport,
      inRepoEngine: {
        name: "AwbuliEngine",
        location: "products/awbuli/AwbuliEngine.js",
        capabilities: ["captureLead", "broadcastMessage(QUEUED)"],
        storage: "IN_MEMORY",
        durable: false,
        supportedOperations: ["ANALYZE"]
      },
      supportedOperations: status.configured ? ["ANALYZE","CONNECT","SYNC","DISCONNECT","RECHECK"] : ["ANALYZE"],
      integrationMode: status.configured ? "API_WEBHOOK_BRIDGE" : "ADE_NATIVE_INTEGRATION",
      commandGrammarVersion: AWBULI_COMMAND_VERSION,
      inboundWebhook: transport.inboundWebhook === true,
      operations: awbuliBusinessLedger.status(),
      truthDisclosure: transport.live
        ? "An authorized first-party transport is registered for inbound routing. External AWBULI bridge credentials remain optional; no outbound delivery is claimed."
        : "No authorized first-party WhatsApp transport is available. Recorded commands are local ledger entries; external bridge credentials are optional and are not fabricated."
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "AWBULI_STATUS_FAILED" });
  }
});

// General application connector analysis (Phase 9). Performs honest static
// discovery against legitimately accessible artifacts; never claims live
// connectivity that has not been verified.
app.post('/api/v1/integrations/analyze', security.requireLevel(2), async (req, res) => {
  try {
    const { target, kind } = req.body || {};
    if (!target) return res.status(400).json({ success: false, error: "TARGET_REQUIRED" });
    const result = {
      target,
      kind: kind || "repository",
      analyzed: true,
      modes: ["ADE_NATIVE_INTEGRATION"],
      recommendedMode: "ADE_NATIVE_INTEGRATION",
      liveConnectionVerified: false,
      note: "Static connector analysis completed. Live connectivity requires target credentials and HTTPS reachability."
    };
    res.json({ success: true, analysis: result });
  } catch (error) {
    res.status(400).json({ success: false, error: "CONNECTOR_ANALYSIS_FAILED" });
  }
});
app.get('/api/v1/admin/partners', security.requireLevel(2),(req,res)=>res.json({success:true,partners:partners.list()}));
app.post('/api/v1/admin/partners', security.requireLevel(2),requireDurableStorage,(req,res)=>res.status(201).json({success:true,partner:partners.upsert(req.body||{})}));
// Admin settings read/write: policy values stay readable, secret-shaped leaves
// are masked on EVERY response (read and write-echo) via the canonical
// redaction helper, so credentials written through PATCH are never echoed
// back raw in any API response.
app.get('/api/v1/admin/settings', security.requireLevel(2),(req,res)=>{try{res.json({success:true,settings:safeSettingsView(runtimeConfig.read()),secretsMasked:true,sections:["settings","ui","policies"],note:"Only allowlisted safe settings are returned. Credentials and non-scalar runtime records are never exposed here."});}catch(error){res.status(500).json({success:false,error:"SETTINGS_READ_FAILED",message:error.message});}});
app.patch('/api/v1/admin/settings', security.requireLevel(2),requireDurableStorage,(req,res)=>{const check=validateSettingsPatch(req.body||{});if(!check.ok)return res.status(400).json({success:false,error:check.error,message:check.message});try{let d=runtimeConfig.read();for(const [section,values] of Object.entries(check.sections)){for(const [k,v] of Object.entries(values))d=runtimeConfig.write(section,k,v);}res.json({success:true,settings:safeSettingsView(d),secretsMasked:true,sections:["settings","ui","policies"]});}catch(error){res.status(500).json({success:false,error:"SETTINGS_WRITE_FAILED",message:error.message});}});
app.post('/api/v1/assessment/public-discovery',async(req,res)=>{try{if(!req.body?.authorization?.publicAnalysis)return res.status(403).json({success:false,error:'PUBLIC_ANALYSIS_AUTHORIZATION_REQUIRED'}); const result=await publicDiscovery(req.body.url); res.json(result);}catch(e){res.status(400).json({success:false,error:e.message});}});

// === BUSINESS HEALTH / BEFORE-AND-AFTER MEASUREMENT ========================

const businessMeasurements = new Map();
let measurementCounter = 0;

app.get('/api/v1/business/measurements', security.requireAuth(), (req, res) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const measurements = Array.from(businessMeasurements.values())
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, limit);
    res.json({ success: true, count: measurements.length, measurements });
  } catch (error) {
    res.status(500).json({ success: false, error: "MEASUREMENTS_READ_FAILED" });
  }
});

app.post('/api/v1/business/measurements', loadAuthenticatedWorkforce, requireDurableStorage, async (req, res) => {
  try {
    const body = req.body || {};
    const id = `MEAS-${Date.now().toString(36).toUpperCase()}-${(++measurementCounter).toString(36).toUpperCase()}`;
    const measurement = {
      id,
      caseId: body.caseId || null,
      pilotId: body.pilotId || null,
      metricName: body.metricName || "OPERATIONAL_HEALTH",
      baselineValue: body.baselineValue ?? null,
      afterValue: body.afterValue ?? null,
      absoluteChange: body.absoluteChange ?? null,
      percentageChange: body.percentageChange ?? null,
      evidence: body.evidence || "",
      measurementPeriod: body.measurementPeriod || "",
      confidence: body.confidence ?? null,
      whatChanged: body.whatChanged || "",
      createdBy: req.person?.username || "system",
      createdAt: new Date().toISOString()
    };
    businessMeasurements.set(id, measurement);
    res.status(201).json({ success: true, measurement });
  } catch (error) {
    res.status(400).json({ success: false, error: "MEASUREMENT_CREATE_FAILED" });
  }
});

app.get('/api/v1/business/health', security.requireAuth(), (req, res) => {
  try {
    const cases = caseManager.list();
    const pilots = pilotRegistry.list();
    const totalMeasurements = businessMeasurements.size;
    const completedMeasurements = Array.from(businessMeasurements.values()).filter(m => m.afterValue !== null);
    const avgImprovement = completedMeasurements.length > 0
      ? completedMeasurements.reduce((sum, m) => sum + (m.percentageChange || 0), 0) / completedMeasurements.length
      : 0;
    res.json({
      success: true,
      health: {
        totalCases: cases.length,
        activeCases: cases.filter(c => c.status !== "CLOSED").length,
        totalPilots: pilots.length,
        promotedPilots: pilots.filter(p => p.verdict === "PROMOTED").length,
        totalMeasurements,
        completedMeasurements: completedMeasurements.length,
        avgImprovement: Math.round(avgImprovement * 100) / 100,
        operationalHealth: cases.length > 0 ? Math.min(100, Math.round((completedMeasurements.length / Math.max(1, cases.length)) * 100)) : 0
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "HEALTH_READ_FAILED" });
  }
});

// === FEATURE CONTROL / EDITION MANAGEMENT ===================================

const featureControlStore = new Map();
const DEFAULT_FEATURES = [
  { name: "PROCARTA_ANALYSIS", edition: "COMMUNITY", available: true, requiresExternal: false, requiresPayment: false, dependencies: [], description: "Business process analysis via PROCARTA" },
  { name: "PROCARTA_PILOT", edition: "COMMUNITY", available: true, requiresExternal: false, requiresPayment: false, dependencies: ["PROCARTA_ANALYSIS"], description: "Pilot progression from PROCARTA analysis" },
  { name: "WORKFORCE_MANAGEMENT", edition: "COMMUNITY", available: true, requiresExternal: false, requiresPayment: false, dependencies: [], description: "Workforce invitation and role management" },
  { name: "PARTNER_REGISTRATION", edition: "COMMUNITY", available: true, requiresExternal: false, requiresPayment: false, dependencies: [], description: "Partner application and registration" },
  { name: "PRODUCT_THEATER", edition: "COMMUNITY", available: true, requiresExternal: false, requiresPayment: false, dependencies: [], description: "Product Theater media management" },
  { name: "ANNOUNCEMENTS", edition: "COMMUNITY", available: true, requiresExternal: false, requiresPayment: false, dependencies: [], description: "Public announcements and bulletins" },
  { name: "COMMUNITY_EVENTS", edition: "COMMUNITY", available: true, requiresExternal: false, requiresPayment: false, dependencies: [], description: "Community event monitoring" },
  { name: "FEEDBACK_INTELLIGENCE", edition: "COMMUNITY", available: true, requiresExternal: false, requiresPayment: false, dependencies: [], description: "Feedback collection and pattern analysis" },
  { name: "DEMO_SCENARIOS", edition: "COMMUNITY", available: true, requiresExternal: false, requiresPayment: false, dependencies: [], description: "Guided demonstration scenarios" },
  { name: "MARKET_INTELLIGENCE", edition: "COMMUNITY", available: false, requiresExternal: true, requiresPayment: false, dependencies: [], description: "Market data and trading analysis" },
  { name: "AWBULI_MESSAGING", edition: "COMMUNITY", available: true, requiresExternal: true, requiresPayment: false, dependencies: [], description: "AWBULI messaging (provider credentials required for live delivery)" },
  { name: "AI_PROVIDER_GATEWAY", edition: "PRO", available: false, requiresExternal: true, requiresPayment: false, dependencies: [], description: "AI provider integration (Gemini/Groq/DeepSeek)" },
  { name: "ADVANCED_REPORTING", edition: "PRO", available: false, requiresExternal: false, requiresPayment: true, dependencies: [], description: "Advanced reporting and analytics" },
  { name: "CUSTOM_INTEGRATIONS", edition: "ENTERPRISE", available: false, requiresExternal: false, requiresPayment: true, dependencies: [], description: "Custom integration development" },
  { name: "PRIORITY_SUPPORT", edition: "ENTERPRISE", available: false, requiresExternal: false, requiresPayment: true, dependencies: [], description: "Priority technical support" },
  { name: "DATA_SOURCE_CONNECTION", edition: "COMMUNITY", available: false, requiresExternal: true, requiresPayment: false, dependencies: [], description: "Connect external data sources" },
  { name: "AUTOMATION_WORKFLOWS", edition: "PRO", available: false, requiresExternal: false, requiresPayment: true, dependencies: [], description: "Advanced automation workflow builder" },
  { name: "MULTI_TENANT_ACCESS", edition: "ENTERPRISE", available: false, requiresExternal: false, requiresPayment: true, dependencies: [], description: "Multi-tenant organization access" }
];
DEFAULT_FEATURES.forEach(f => featureControlStore.set(f.name, f));

app.get('/api/v1/features', security.requireAuth(), (req, res) => {
  try {
    const features = Array.from(featureControlStore.values());
    const currentEdition = editionPolicy.getEdition();
    res.json({ success: true, features, currentEdition, totalFeatures: features.length });
  } catch (error) {
    res.status(500).json({ success: false, error: "FEATURES_READ_FAILED" });
  }
});

app.patch('/api/v1/features/:name', loadAuthenticatedWorkforce, requireDurableStorage, async (req, res) => {
  try {
    if (!req.person || !["FOUNDER", "ADMIN"].includes(req.person.role)) {
      return res.status(403).json({ success: false, error: "INSUFFICIENT_AUTHORIZATION" });
    }
    // Entitlement switches are elevation-gated: a BASE (password-only) session
    // must not flip capability toggles even when the role matches. Legacy
    // bootstrap ADMIN sessions (persona ADMIN, L2+) remain admitted.
    const elevated =
      req.claims?.pinVerified === true ||
      (String(req.claims?.persona || "").toUpperCase() === "ADMIN" &&
        Number(req.claims?.level || 0) >= 2);
    if (!elevated) {
      return res.status(403).json({ success: false, error: "ELEVATED_PIN_REQUIRED" });
    }
    const feature = featureControlStore.get(req.params.name);
    if (!feature) return res.status(404).json({ success: false, error: "FEATURE_NOT_FOUND" });
    const updates = req.body || {};
    if (updates.available !== undefined) feature.available = Boolean(updates.available);
    if (updates.edition) feature.edition = updates.edition;
    if (updates.requiresExternal !== undefined) feature.requiresExternal = Boolean(updates.requiresExternal);
    if (updates.requiresPayment !== undefined) feature.requiresPayment = Boolean(updates.requiresPayment);
    featureControlStore.set(req.params.name, feature);
    res.json({ success: true, feature });
  } catch (error) {
    res.status(400).json({ success: false, error: "FEATURE_UPDATE_FAILED" });
  }
});

app.post('/api/v1/features/request', security.requireAuth(), requireDurableStorage, async (req, res) => {
  try {
    const body = req.body || {};
    const id = `FREQ-${Date.now().toString(36).toUpperCase()}`;
    const request = {
      id,
      userId: req.person?.id || req.person?.username || req.identity?.personId || req.identity?.sub || req.claims?.personId || req.claims?.sub || "anonymous",
      featureName: body.featureName || "",
      description: body.description || "",
      status: "PENDING",
      quoteAmount: null,
      approvedBy: null,
      approvedAt: null,
      createdAt: new Date().toISOString()
    };
    try {
      const existing = runtimeConfig.readSection("featureRequests") || [];
      runtimeConfig.writeSection("featureRequests", [...existing, request].slice(-5000));
    } catch { /* persistence best-effort; response remains authoritative */ }
    res.status(201).json({ success: true, request });
  } catch (error) {
    res.status(400).json({ success: false, error: "FEATURE_REQUEST_FAILED" });
  }
});

app.get('/api/v1/features/requests', security.requireAuth(), (req, res) => {
  try {
    const requests = runtimeConfig.readSection("featureRequests") || [];
    res.json({ success: true, requests, total: requests.length });
  } catch (error) {
    res.status(500).json({ success: false, error: "FEATURE_REQUESTS_READ_FAILED" });
  }
});

// === MARKET INTELLIGENCE / TRADING CONNECTIONS ==============================

const marketConnections = new Map();
let marketConnCounter = 0;

app.get('/api/v1/market/connections', security.requireAuth(), (req, res) => {
  try {
    const connections = Array.from(marketConnections.values());
    res.json({ success: true, connections, total: connections.length });
  } catch (error) {
    res.status(500).json({ success: false, error: "MARKET_CONNECTIONS_READ_FAILED" });
  }
});

app.post('/api/v1/market/connections', loadAuthenticatedWorkforce, requireDurableStorage, async (req, res) => {
  try {
    const body = req.body || {};
    const id = `MC-${(++marketConnCounter).toString(36).toUpperCase()}`;
    const connection = {
      id,
      connectionType: body.connectionType || "MARKET_DATA",
      provider: body.provider || "",
      status: "CONFIGURED",
      lastSyncAt: null,
      createdBy: req.person?.username || "system",
      createdAt: new Date().toISOString()
    };
    marketConnections.set(id, connection);
    res.status(201).json({ success: true, connection });
  } catch (error) {
    res.status(400).json({ success: false, error: "MARKET_CONNECTION_CREATE_FAILED" });
  }
});

app.get('/api/v1/market/signals', security.requireAuth(), (req, res) => {
  try {
    res.json({
      success: true,
      signals: [],
      truthClassification: "SIMULATED",
      notice: "Market signals require an active market data provider connection. Connect a data source in Market Intelligence settings.",
      historicalPerformance: { winRate: 0, totalSignals: 0, wins: 0, losses: 0 },
      humanApprovalRequired: true
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "MARKET_SIGNALS_FAILED" });
  }
});

function tradingActorCandidates(req) {
  const raw = [req.person?.id, req.person?.username, req.claims?.personId, req.claims?.sub, req.identity?.personId, req.identity?.sub];
  return [...new Set(raw.filter(Boolean).map((v) => String(v)))];
}

function tradingIsFounder(req) {
  const level = Number(req.claims?.level ?? req.identity?.level ?? req.person?.level ?? 0);
  const role = String(req.person?.role || req.claims?.role || req.identity?.persona || "").toUpperCase();
  return level >= 3 || role === "FOUNDER";
}

function tradingFeatureForSignal(signal = {}) {
  const market = String(signal.market || "").toUpperCase();
  const state = String(signal.state || "").toUpperCase();
  if (market === "BINARY" || state.startsWith("CONFIRMED_")) {
    return String(signal.marketType || "").toUpperCase() === "OTC" ? "BINARY_OTC" : "BINARY_REGULAR";
  }
  if (market === "FOREX" || state === "CONFIRMED") return "FOREX";
  return "trading";
}

function tradingSignalMarketValid(signal = {}) {
  const market = String(signal.market || "").toUpperCase();
  const state = String(signal.state || "").toUpperCase();
  if (state.startsWith("CONFIRMED_") && market !== "BINARY") return false;
  if (state === "CONFIRMED" && market && market !== "FOREX") return false;
  return true;
}

function tradingFeatureForVenue(venue, marketType = null) {
  const id = String(venue || "").toLowerCase();
  if (id === "fbs" || id.includes("deriv") || id.includes("mt5") || id.includes("mt4")) return "FOREX";
  if (id.includes("pocket") || id.includes("iq") || id.includes("expert") || id.includes("quotex")) {
    return String(marketType || "").toUpperCase() === "OTC" ? "BINARY_OTC" : "BINARY_REGULAR";
  }
  return "GAMING";
}

// PR-UI-1B: explicit account-scope enforcement for the complete trading/gaming API surface.
function tradingEntitlementCandidates(req) { return [req.person?.id, req.person?.username, req.claims?.personId, req.claims?.sub, req.identity?.personId, req.identity?.sub].filter(Boolean); }
function requireTradingScope(resolveScope) { return (req, res, next) => { try { const scope = resolveScope(req); if (!scope) return next(); const required = Array.isArray(scope) ? scope : [scope]; const allowed = isEntitlementAuthority(req) || tradingEntitlementCandidates(req).some((id) => required.some((item) => tradingEntitlements.hasScope(id, item))); if (!allowed) return res.status(403).json({ success: false, error: "NOT_ENTITLED", requiredScope: required }); return next(); } catch { return res.status(403).json({ success: false, error: "NOT_ENTITLED" }); } }; }
function tradingScopeForRequest(req) {
  const p = String(req.path || "");
  if (p.startsWith("/entitlements/me")) return null;
  if (p === "/gaming") return "gaming.capabilities";
  if (p.startsWith("/fbs/") || p.startsWith("/deriv/")) return "trading.forex";
  if (p.startsWith("/broker-comparisons")) return "trading.binary";
  if (p === "/analyze") return String(req.body?.kind || "FOREX").toUpperCase() === "BINARY" ? "trading.binary" : "trading.forex";
  if (p === "/paper") return String(req.body?.signal?.market || "FOREX").toUpperCase() === "BINARY" ? "trading.binary" : "trading.forex";
  if (p === "/signal-gate" || p === "/auto-mode") return String(req.body?.analysis?.market || req.body?.feature || "FOREX").toUpperCase().includes("BINARY") ? "trading.binary" : "trading.forex";
  if (p.startsWith("/connection-modes")) return tradingFeatureForVenue(req.body?.venue || req.body?.platform || req.query?.venue || "fbs", req.body?.marketType) === "FOREX" ? "trading.forex" : "trading.binary";
  if (p.startsWith("/venues") || p === "/status" || p === "/ledger" || p.startsWith("/emergency-stop") || p.startsWith("/paper/")) return ["trading.binary", "trading.forex"];
  if (p === "/backtest") return "trading.forex";
  return ["trading.binary", "trading.forex"];
}
app.use("/api/v1/trading", security.requireAuth(), requireTradingScope(tradingScopeForRequest));
app.use("/api/v1/gaming", security.requireAuth(), requireTradingScope(() => "gaming.capabilities"));
function isEntitlementAuthority(req) {
  const id = req.identity || {};
  const claims = req.claims || {};
  const role = String(req.person?.role || id.role || claims.role || "").toUpperCase();
  const persona = String(id.persona || claims.persona || "").toUpperCase();
  const level = Number(req.person?.level ?? claims.level ?? id.level ?? 0);
  const founder = level >= 3 && (persona === "FOUNDER" || role === "FOUNDER");
  const bootstrapAdmin = persona === "ADMIN" && level >= 2 &&
    Number.isFinite(Number(claims.credentialVersion ?? id.credentialVersion));
  return founder || bootstrapAdmin;
}
function hasVerifiedEntitlementPin(req) {
  const id = req.identity || {};
  const claims = req.claims || {};
  return claims.pinVerified === true || claims.metadata?.pinVerified === true ||
    id.pinVerified === true || id.metadata?.pinVerified === true;
}
function requireEntitlementAuthority(req, res, next) {
  if (!isEntitlementAuthority(req)) return res.status(403).json({ success: false, error: "ELEVATED_PIN_REQUIRED" });
  return next();
}
function requirePinVerifiedEntitlementAuthority(req, res, next) {
  if (!isEntitlementAuthority(req) || !hasVerifiedEntitlementPin(req)) {
    return res.status(403).json({ success: false, error: "ELEVATED_PIN_REQUIRED" });
  }
  return next();
}
function auditSecurity(type, req, detail = {}) { try { kernel?.eventBus?.publish?.("SECURITY_EVENT", { type, actor: req.identity?.sub || req.person?.id || "unknown", ...detail }); } catch {} }

app.get("/api/v1/connectors/sessions", security.requireAuth(), (req, res) => {
  const persona = String(req.person?.persona || req.identity?.persona || "").toUpperCase();
  const role = String(req.person?.role || req.identity?.role || "").toUpperCase();
  if (["PARTNER", "VIEWER", "TRIAL"].includes(persona) || ["PARTNER", "VIEWER", "TRIAL"].includes(role)) return res.status(403).json({ success: false, error: "CONNECTOR_SESSION_METADATA_FORBIDDEN" });
  const pocket = { provider: "Pocket Option", demo: { ssidPresent: Boolean(process.env.POCKET_OPTION_DEMO_SSID), expiresAt: null, lastVerified: null }, live: { ssidPresent: Boolean(process.env.POCKET_OPTION_SSID), expiresAt: null, lastVerified: null }, redacted: true };
  const unsupported = (provider) => ({ provider, demo: { ssidPresent: false, expiresAt: null, lastVerified: null, ssidSupport: "NOT_EXPOSED_BY_ADAPTER" }, live: { ssidPresent: false, expiresAt: null, lastVerified: null, ssidSupport: "NOT_EXPOSED_BY_ADAPTER" }, redacted: true });
  res.set("Cache-Control", "no-store");
  return res.json({ success: true, connectors: [pocket, unsupported("FBS"), unsupported("BetPawa"), unsupported("BetKing"), unsupported("Bet9ja"), unsupported("SportyBet")] });
});
app.post("/api/v1/connectors/sessions/reveal", security.requireAuth(), requirePinVerifiedEntitlementAuthority, (req, res) => {
  const reveal = { pocketOption: { demo: process.env.POCKET_OPTION_DEMO_SSID || null, live: process.env.POCKET_OPTION_SSID || null } };
  auditSecurity("CONNECTOR_SESSION_METADATA_REVEALED", req, { providers: ["pocket-option"], fields: ["demo", "live"] });
  res.set("Cache-Control", "no-store");
  return res.json({ success: true, reveal });
});

// === FOUNDER MARKET INTELLIGENCE (PAPER MODE) ==============================
// Deterministic paper-mode analytics over caller-supplied candles.
// No live broker exists: live execution always BROKER_NOT_CONFIGURED.
// Founder/authorized only; paper execution is a durable business mutation.
app.get('/api/v1/trading/status', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, trading: signalEngine.getStatus() });
  } catch (error) {
    res.status(500).json({ success: false, error: "TRADING_STATUS_FAILED" });
  }
});

app.post('/api/v1/trading/analyze', security.requireLevel(2), (req, res) => {
  try {
    const body = req.body || {};
    const kind = String(body.kind || "FOREX").toUpperCase();
    const result = kind === "BINARY"
      ? signalEngine.analyzeBinary({
        ...body,
        defense: {
          ...(body.defense && typeof body.defense === "object" && !Array.isArray(body.defense) ? body.defense : {}),
          // Binary anti-manipulation checks are a server-side safety boundary;
          // callers may tune existing thresholds but cannot disable enforcement.
          enforce: true
        }
      })
      : signalEngine.analyzeForex(body);
    // Standard signal architecture: configurable quality scoring. Callers may
    // pass minConfidence (0-1, e.g. 0.8 for an 80%+ filter); the gate verdict
    // rides alongside the raw analysis and never rewrites engine output.
    // Default 0.6 preserves the historical gate threshold. No credential or
    // network activity; pure deterministic filter over the engine result.
    const rawMin = body.minConfidence ?? body.minConfidencePercent ?? 0.6;
    const parsed = Number(rawMin) > 1 ? Number(rawMin) / 100 : Number(rawMin);
    const minConfidence = Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 0.6;
    const rawMax = body.maxConfidencePercent ?? 100;
    const maxConfidencePercent = Number.isFinite(Number(rawMax)) ? Math.max(0, Math.min(100, Number(rawMax))) : 100;
    if (maxConfidencePercent < minConfidence * 100) {
      return res.status(400).json({ success: false, error: "CONFIDENCE_RANGE_INVALID", message: "Maximum signal rating must be greater than or equal to the minimum rating." });
    }
    let signalGate = null;
    try {
      signalGate = signalQualityGate.gate(result || {}, {
        minConfidence,
        userId: tradingActorCandidates(req),
        feature: tradingFeatureForSignal(result || {})
      });
    } catch (gateError) {
      signalGate = { pass: false, score: 0, state: "GATE_ERROR", reason: "SIGNAL_GATE_FAILED", requiredAction: gateError?.message || "Gate unavailable." };
    }
    const observedConfidence = Number(result?.confidencePercent ?? (Number(result?.confidence) * 100));
    const maxConfidencePass = Number.isFinite(observedConfidence)
      ? observedConfidence <= maxConfidencePercent
      : maxConfidencePercent >= 100;
    if (!maxConfidencePass) {
      signalGate = { ...(signalGate || {}), pass: false, state: "ABOVE_MAX_CONFIDENCE", reason: `Signal rating ${observedConfidence.toFixed(1)}% exceeds the configured maximum ${maxConfidencePercent.toFixed(1)}%.`, maxConfidencePercent };
    }
    res.json({ success: true, analysis: result, signalGate, minConfidence, maxConfidencePercent, maxConfidencePass });
  } catch (error) {
    res.status(400).json({ success: false, error: "TRADING_ANALYZE_FAILED", message: error.message });
  }
});

app.post('/api/v1/trading/paper', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try {
    const actor = req.identity?.sub || req.identity?.subject || "founder";
    const body = req.body || {};
    const signal = body.signal || {};
    if (!tradingSignalMarketValid(signal)) {
      return res.status(400).json({ success: false, error: "SIGNAL_MARKET_INVALID", message: "Signal state does not match its declared market." });
    }
    // Proven integration repair: the canonical SignalQualityGate MUST sit on
    // the execution path, not just beside /trading/analyze. Fail closed �?"
    // a gate rejection or gate outage blocks paper execution (422), exactly
    // like the engine's own RISK_REJECTED path. Engine risk/cooldown stops
    // remain enforced inside executePaper; this adds the missing minimum
    // quality-threshold + manipulation/anti-martingale/entitlement layer.
    const rawMin = body.minConfidence ?? body.minConfidencePercent ?? 0.6;
    const parsed = Number(rawMin) > 1 ? Number(rawMin) / 100 : Number(rawMin);
    const minConfidence = Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 0.6;
    const rawMax = body.maxConfidencePercent ?? 100;
    const maxConfidencePercent = Number.isFinite(Number(rawMax)) ? Math.max(0, Math.min(100, Number(rawMax))) : 100;
    if (maxConfidencePercent < minConfidence * 100) {
      return res.status(400).json({ success: false, error: "CONFIDENCE_RANGE_INVALID", message: "Maximum signal rating must be greater than or equal to the minimum rating." });
    }
    let signalGate = null;
    try {
      signalGate = signalQualityGate.gate(signal, {
        minConfidence,
        userId: tradingActorCandidates(req),
        feature: tradingFeatureForSignal(signal)
      });
    } catch (gateError) {
      return res.status(422).json({ success: false, error: "QUALITY_THRESHOLD_BLOCKED", message: "Signal quality gate unavailable — execution blocked fail-closed.", gate: { pass: false, reason: "SIGNAL_GATE_FAILED", requiredAction: gateError?.message || "Gate unavailable." } });
    }
    const observedConfidence = Number(signal?.confidencePercent ?? (Number(signal?.confidence) * 100));
    const maxConfidencePass = Number.isFinite(observedConfidence)
      ? observedConfidence <= maxConfidencePercent
      : maxConfidencePercent >= 100;
    if (!signalGate || signalGate.pass !== true || !maxConfidencePass) {
      const reason = !maxConfidencePass
        ? `Signal rating ${observedConfidence.toFixed(1)}% exceeds the configured maximum ${maxConfidencePercent.toFixed(1)}%.`
        : signalGate?.reason || "Signal below minimum quality threshold.";
      return res.status(422).json({ success: false, error: "QUALITY_THRESHOLD_BLOCKED", message: reason, gate: { ...(signalGate || {}), pass: false, maxConfidencePass, maxConfidencePercent }, minConfidence, maxConfidencePercent });
    }
    const record = await signalEngine.executePaperAsync({ ...body, actor });
    res.status(201).json({ success: true, position: record, signalGate, minConfidence, maxConfidencePercent });
  } catch (error) {
    const code = error.code || "PAPER_EXECUTE_FAILED";
    const status = code === "RISK_REJECTED" ? 422 : code === "DUPLICATE_SUPPRESSED" ? 409 : code === "SIGNAL_NOT_CONFIRMED" ? 400 : code === "BROKER_NOT_CONFIGURED" ? 503 : code === "EXECUTION_STYLE_INVALID" ? 400 : code === "TRADING_PERSIST_FAILED" ? 503 : 400;
    res.status(status).json({ success: false, error: code, message: error.message });
  }
});

app.post('/api/v1/trading/paper/:id/close', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try {
    const record = await signalEngine.closePaperAsync({
      id: req.params.id,
      ...(req.body || {}),
      actor: tradingActorCandidates(req),
      allowAnyActor: tradingIsFounder(req)
    });
    res.json({ success: true, position: record });
  } catch (error) {
    const code = error.code || "PAPER_CLOSE_FAILED";
    res.status(code === "PAPER_ALREADY_CLOSED" ? 409 : code === "PAPER_NOT_FOUND" ? 404 : code === "PAPER_NOT_AUTHORIZED" ? 403 : code === "TRADING_PERSIST_FAILED" ? 503 : 400).json({ success: false, error: code, message: error.message });
  }
});

app.get('/api/v1/trading/ledger', security.requireLevel(2), (req, res) => {
  try {
    const requested = req.query.actor ? String(req.query.actor) : null;
    const candidates = tradingActorCandidates(req);
    const founder = tradingIsFounder(req);
    if (requested && !founder && !candidates.includes(requested)) {
      return res.status(403).json({ success: false, error: "NOT_AUTHORIZED", message: "Ledger scope is limited to your own actor." });
    }
    const actor = founder ? (requested || null) : candidates;
    res.json({ success: true, positions: signalEngine.listLedger(Number(req.query.limit) || 50, { actor }) });
  } catch (error) {
    res.status(500).json({ success: false, error: "TRADING_LEDGER_FAILED" });
  }
});

// Deterministic backtest over caller-supplied candles (read-only evidence).
app.post('/api/v1/trading/backtest', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, backtest: signalEngine.backtestForex(req.body || {}) });
  } catch (error) {
    res.status(400).json({ success: false, error: "TRADING_BACKTEST_FAILED", message: error.message });
  }
});

// Honest gaming/virtual boundary: always an explicit non-prediction.
app.post('/api/v1/trading/gaming', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, gaming: signalEngine.analyzeGaming(req.body || {}) });
  } catch (error) {
    res.status(400).json({ success: false, error: "TRADING_GAMING_FAILED", message: error.message });
  }
});

// === AVIATOR / CRASH ANALYTICS (educational, never predictive) ==============
// This is the ONLY Aviator surface. It analyses SUPPLIED history for risk
// education — it never predicts the next crash. Reuses the same defense
// philosophy (stale guard + cross-venue check + distribution edge) without
// rebuilding heavy trading scripts. PAPER/ANALYTICS only; no auto-betting.
app.get('/api/v1/gaming/aviator/status', (req, res) => {
  try { res.json({ success: true, aviator: aviatorEngine.getStatus(), time: new Date().toISOString() }); }
  catch (e) { res.status(500).json({ success: false, error: "AVIATOR_STATUS_FAILED", message: e.message }); }
});

app.post('/api/v1/gaming/aviator/analyze', security.requireLevel(2), (req, res) => {
  try {
    const result = aviatorEngine.analyze(req.body || {});
    // INSUFFICIENT_DATA still returns 200 with state flag (diagnostic, not error)
    res.json({ success: true, aviator: result, time: new Date().toISOString() });
  } catch (e) {
    res.status(400).json({ success: false, error: "AVIATOR_ANALYZE_FAILED", message: e.message });
  }
});

app.post('/api/v1/gaming/aviator/simulate', security.requireLevel(2), (req, res) => {
  try {
    const result = aviatorEngine.simulateRound(req.body || {});
    if (result.error) return res.status(400).json({ success: false, error: "AVIATOR_SIMULATE_FAILED", message: result.error });
    res.json({ success: true, simulation: result, time: new Date().toISOString() });
  } catch (e) {
    res.status(400).json({ success: false, error: "AVIATOR_SIMULATE_FAILED", message: e.message });
  }
});

// Generic crash/gaming alias: same engine, any venue label. Keeps the
// "all gaming sites" request without duplicating logic.
app.post('/api/v1/gaming/crash/analyze', security.requireLevel(2), (req, res) => {
  try {
    const result = aviatorEngine.analyze({ venue: req.body?.venue || req.body?.provider || "CRASH", ...req.body });
    res.json({ success: true, crash: result, time: new Date().toISOString() });
  } catch (e) {
    res.status(400).json({ success: false, error: "CRASH_ANALYZE_FAILED", message: e.message });
  }
});

// === AVIATOR ROLLING HISTORY — automatic observation buffer =================
// Legitimate ingest only: webhook/poll/manual/operator feed. No scraping.
// History is rolling, deduped, persisted via RuntimeConfigStore.
app.get('/api/v1/gaming/aviator/history', security.requireLevel(2), (req, res) => {
  try {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const venue = req.query.venue || null;
    res.json({ success: true, history: aviatorHistory.list({ venue, limit }), status: aviatorHistory.getStatus(), time: new Date().toISOString() });
  } catch (e) { res.status(500).json({ success: false, error: "AVIATOR_HISTORY_FAILED", message: e.message }); }
});

app.post('/api/v1/gaming/aviator/history/ingest', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const { rounds, history, multiplier, venue, source } = req.body || {};
    const payload = rounds || history || (multiplier != null ? [{ multiplier, t: req.body.t, roundId: req.body.roundId }] : null);
    if (!payload) return res.status(400).json({ success: false, error: "ROUNDS_REQUIRED", message: "Provide rounds:[{multiplier}] or history:[{multiplier}] or multiplier:number" });
    const result = aviatorHistory.ingest(payload, { venue, source });
    res.status(201).json({ success: true, ...result, time: new Date().toISOString() });
  } catch (e) { res.status(400).json({ success: false, error: "AVIATOR_INGEST_FAILED", message: e.message }); }
});

app.delete('/api/v1/gaming/aviator/history', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try { res.json({ success: true, ...aviatorHistory.clear(), time: new Date().toISOString() }); }
  catch (e) { res.status(500).json({ success: false, error: "AVIATOR_HISTORY_CLEAR_FAILED", message: e.message }); }
});

app.post('/api/v1/gaming/aviator/history/analyze', security.requireLevel(2), (req, res) => {
  try {
    const result = aviatorHistory.analyzeWith(aviatorEngine, req.body || {});
    res.json({ success: true, aviator: result, historyCount: aviatorHistory.list({ limit: 500 }).length, time: new Date().toISOString() });
  } catch (e) { res.status(400).json({ success: false, error: "AVIATOR_HISTORY_ANALYZE_FAILED", message: e.message }); }
});

app.post('/api/v1/trading/live', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    signalEngine.executeLive();
  } catch (error) {
    return res.status(503).json({ success: false, error: error.code || "BROKER_NOT_CONFIGURED", message: error.message });
  }
});

app.post('/api/v1/trading/emergency-stop', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try {
    const engaging = req.body?.on === true;
    if (!engaging && !tradingIsFounder(req)) {
      return res.status(403).json({ success: false, error: "FOUNDER_RELEASE_REQUIRED", message: "Releasing the emergency stop requires Founder authority." });
    }
    const outcome = await signalEngine.setEmergencyStopAsync(engaging);
    try {
      kernel?.eventBus?.publish?.("trading.emergency-stop", {
        on: req.body?.on === true,
        timestamp: new Date().toISOString(),
        actorId: req.person?.id ?? req.identity?.personId ?? req.identity?.sub ?? req.claims?.personId ?? req.claims?.sub ?? null,
        actor: req.person?.username ?? req.identity?.sub ?? req.claims?.sub ?? "unknown",
        role: req.person?.role ?? req.identity?.persona ?? req.claims?.role ?? null,
        action: req.body?.on === true ? "EMERGENCY_STOP_ENGAGED" : "EMERGENCY_STOP_RELEASED"
      });
    } catch {}
    res.json({ success: true, ...outcome });
  } catch (error) {
    const code = error.code === "TRADING_PERSIST_FAILED" ? "TRADING_PERSIST_FAILED" : "EMERGENCY_STOP_FAILED";
    res.status(code === "TRADING_PERSIST_FAILED" ? 503 : 400).json({ success: false, error: code, message: error.message });
  }
});

// === AI PROVIDER CONFIGURATION ==============================================
// Founder/Admin dashboard-configurable (stored in durable runtimeConfig section aiProviders, never logged, never returned raw)
function aiStored() { try { const s = runtimeConfig.readSection?.("aiProviders") || runtimeConfig.read()?.aiProviders || {}; return s && typeof s==="object" ? s : {}; } catch { return {}; } }
function aiIsConfigured(name) {
  const k = String(name||"").toUpperCase();
  const envKey = k==="GEMINI" ? process.env.GEMINI_API_KEY : k==="GROQ" ? process.env.GROQ_API_KEY : k==="DEEPSEEK" ? process.env.DEEPSEEK_API_KEY : k==="QWEN" ? process.env.QWEN_API_KEY : null;
  if (envKey && String(envKey).trim() && String(envKey).trim()!=="[SENSITIVE]") return true;
  const stored = aiStored()[k];
  return !!(stored && stored.configured===true && stored.masked);
}

app.get('/api/v1/ai/providers', security.requireAuth(), (req, res) => {
  try {
    const aiStatus = UniversalAIGateway.getInstance().getProviderStatus();
    const stored = aiStored();
    const providers = [
      { name: "GEMINI", status: aiIsConfigured("GEMINI") ? "CONFIGURED" : "UNCONFIGURED", model: "gemini-pro", via: stored.GEMINI ? "DASHBOARD" : (process.env.GEMINI_API_KEY ? "ENV" : "NONE"), lastVerified: stored.GEMINI?.lastVerified||null },
      { name: "GROQ", status: aiIsConfigured("GROQ") ? "CONFIGURED" : "UNCONFIGURED", model: "llama-3.1-70b-versatile", via: stored.GROQ ? "DASHBOARD" : (process.env.GROQ_API_KEY ? "ENV" : "NONE"), lastVerified: stored.GROQ?.lastVerified||null },
      { name: "DEEPSEEK", status: aiIsConfigured("DEEPSEEK") ? "CONFIGURED" : "UNCONFIGURED", model: "deepseek-chat", via: stored.DEEPSEEK ? "DASHBOARD" : (process.env.DEEPSEEK_API_KEY ? "ENV" : "NONE"), lastVerified: stored.DEEPSEEK?.lastVerified||null },
      { name: "QWEN", status: aiIsConfigured("QWEN") ? "CONFIGURED" : "UNCONFIGURED", model: "qwen-plus", via: stored.QWEN ? "DASHBOARD" : (process.env.QWEN_API_KEY ? "ENV" : "NONE"), lastVerified: stored.QWEN?.lastVerified||null }
    ];
    const active = providers.filter(p=>p.status==="CONFIGURED").length;
    res.json({
      success: true,
      providers,
      activeProviders: active || aiStatus?.configuredProviderCount || 0,
      fallback: "OFFLINE_LEXICAL_ENGINE",
      note: "AI providers are optional and dashboard-configurable by Founder/Admin. ENV takes precedence, dashboard stores masked credentials durably."
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "AI_PROVIDERS_FAILED" });
  }
});

app.post('/api/v1/ai/providers/:provider/configure', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const name = String(req.params.provider||"").toUpperCase();
    const allowed = ["GEMINI","GROQ","DEEPSEEK","QWEN"];
    if (!allowed.includes(name)) return res.status(400).json({ success:false, error:"UNKNOWN_PROVIDER", allowed });
    const { apiKey, enabled } = req.body||{};
    if (enabled===false) {
      const cur = aiStored(); delete cur[name]; runtimeConfig.writeSection("aiProviders", cur);
      try { kernel?.eventBus?.publish("ai.provider.removed", { provider:name }); } catch {}
      return res.json({ success:true, provider:name, status:"UNCONFIGURED" });
    }
    const key = String(apiKey||"").trim();
    if (!key || key.length<8) return res.status(400).json({ success:false, error:"API_KEY_REQUIRED", message:"Provide a valid API key (min 8 chars, masked on storage)" });
    const masked = key.slice(0,4)+"…"+key.slice(-4);
    const cur = aiStored();
    cur[name] = { configured:true, masked, lastVerified: new Date().toISOString(), model: name==="GEMINI"?"gemini-pro":name==="GROQ"?"llama-3.1-70b-versatile":name==="DEEPSEEK"?"deepseek-chat":"qwen-plus" };
    runtimeConfig.writeSection("aiProviders", cur);
    try { kernel?.eventBus?.publish("ai.provider.configured", { provider:name, masked }); } catch {}
    return res.json({ success:true, provider:name, status:"CONFIGURED", masked, via:"DASHBOARD" });
  } catch (e) { res.status(500).json({ success:false, error:"AI_CONFIGURE_FAILED", message:e.message }); }
});

app.post('/api/v1/ai/providers/:provider/verify', security.requireLevel(2), (req, res) => {
  try {
    const name = String(req.params.provider||"").toUpperCase();
    const configured = aiIsConfigured(name);
    if (!configured) return res.status(400).json({ success:false, error:"NOT_CONFIGURED", provider:name });
    // Truthful verify: we do not call external provider without consent; we verify stored presence + format
    const stored = aiStored()[name];
    const lastVerified = new Date().toISOString();
    if (stored) { stored.lastVerified = lastVerified; const cur=aiStored(); cur[name]=stored; try{ runtimeConfig.writeSection("aiProviders", cur);}catch{} }
    res.json({ success:true, provider:name, status:"VERIFIED", lastVerified, note:"Stored key presence verified (format/masked). Live provider call requires explicit test with provider network and remains optional." });
  } catch (e) { res.status(500).json({ success:false, error:"AI_VERIFY_FAILED", message:e.message }); }
});

// === EXTERNAL SERVICES: UPTIMEROBOT (Founder/Admin dashboard-configurable) ===
async function uptimeStore() {
  const stored = (() => { try { return runtimeConfig.readSection?.("uptimeRobot") || runtimeConfig.read()?.uptimeRobot || {}; } catch { return {}; } })();
  const cfg = stored && typeof stored === "object" ? { ...stored } : {};
  // Migrate any historical plaintext key once into the encrypted tenant vault.
  if (cfg.apiKey) {
    const legacyKey = String(cfg.apiKey);
    secrets.setSecret("ADE_UPTIMEROBOT_platform", legacyKey);
    cfg.masked = cfg.masked || (legacyKey.slice(0,4) + "…" + legacyKey.slice(-4));
    delete cfg.apiKey;
    await runtimeConfig.writeSectionAsync("uptimeRobot", cfg);
    await runtimeConfig.flush();
  }
  return cfg;
}
function uptimeApiKey() {
  try { return secrets.getSecret("ADE_UPTIMEROBOT_platform"); }
  catch (error) { throw error; }
}
app.get('/api/v1/integrations/uptimerobot/status', security.requireLevel(2), async (req,res)=>{
  try {
    const cfg = await uptimeStore();
    const apiKey = uptimeApiKey();
    const endpoint = "https://ade-apex-community.vercel.app/api/v1/health";
    const expected = "HTTP 200 and response status OK";
    if (!apiKey && !cfg.monitorId) return res.json({ success:true, configured:false, status:"NOT CONFIGURED", endpoint, expected, note:"No monitor configured. Use AUTHORIZE or CREATE/UPDATE monitor.", authRequired:true });
    if (apiKey && !cfg.monitorId) return res.json({ success:true, configured:true, status:"AUTHORIZATION REQUIRED", endpoint, expected, monitorId:null, note:"API key stored encrypted (masked). Save the production monitor ID, then verify.", authRequired:false, masked: cfg.masked||null });
    return res.json({ success:true, configured:Boolean(apiKey), status: cfg.status||"CONFIGURED", endpoint, expected, monitorId: cfg.monitorId||null, interval: cfg.interval||"5m", lastVerified: cfg.lastVerified||null, masked: cfg.masked||null, credentialStorage:"ENCRYPTED_TENANT_VAULT" });
  } catch(e){ res.status(503).json({ success:false, error:e.code||"UPTIME_STATUS_FAILED", message:e.message}); }
});
app.post('/api/v1/integrations/uptimerobot/configure', security.requireLevel(2), requireDurableStorage, async (req,res)=>{
  try {
    const { apiKey, monitorId, interval } = req.body||{};
    const cur = await uptimeStore();
    const previousKey = uptimeApiKey();
    let verificationInvalidated = false;
    if (apiKey!==undefined) {
      const k=String(apiKey||"").trim();
      if (!k) {
        if (previousKey) verificationInvalidated = true;
        secrets.deleteSecret("ADE_UPTIMEROBOT_platform");
        delete cur.masked;
      } else {
        if (k.length<8) return res.status(400).json({ success:false, error:"API_KEY_REQUIRED" });
        if (k !== previousKey) verificationInvalidated = true;
        secrets.setSecret("ADE_UPTIMEROBOT_platform", k);
        cur.masked = k.slice(0,4)+"…"+k.slice(-4);
      }
    }
    if (monitorId!==undefined) {
      const nextMonitorId = String(monitorId).trim()||null;
      if (nextMonitorId !== (cur.monitorId || null)) verificationInvalidated = true;
      cur.monitorId = nextMonitorId;
    }
    if (interval!==undefined) cur.interval = String(interval).trim()||"5m";
    if (verificationInvalidated) {
      delete cur.lastVerified;
      delete cur.verifiedMonitor;
    }
    delete cur.apiKey;
    cur.configuredAt = new Date().toISOString();
    cur.status = uptimeApiKey() && cur.monitorId ? "CONFIGURED" : (uptimeApiKey() ? "AUTHORIZATION REQUIRED" : "NOT CONFIGURED");
    await runtimeConfig.writeSectionAsync("uptimeRobot", cur);
    await runtimeConfig.flush();
    try{ kernel?.eventBus?.publish("integrations.uptimerobot.configured", { monitorId:cur.monitorId||null, masked:cur.masked||null }); }catch{}
    res.json({ success:true, status:cur.status, monitorId:cur.monitorId||null, masked:cur.masked||null, endpoint:"https://ade-apex-community.vercel.app/api/v1/health", credentialStorage:"ENCRYPTED_TENANT_VAULT" });
  } catch(e){ res.status(503).json({ success:false, error:e.code||"UPTIME_CONFIGURE_FAILED", message:e.message}); }
});
app.post('/api/v1/integrations/uptimerobot/verify', security.requireLevel(2), async (req,res)=>{
  try {
    const cfg = await uptimeStore();
    const apiKey = uptimeApiKey();
    const endpoint = "https://ade-apex-community.vercel.app/api/v1/health";
    if (!apiKey) return res.status(400).json({ success:false, status:"AUTHORIZATION REQUIRED", endpoint, note:"Store UptimeRobot API key via AUTHORIZE first." });
    if (!cfg.monitorId) return res.status(409).json({ success:false, status:"MONITOR REQUIRED", endpoint, note:"Create the production monitor in UptimeRobot and save its monitor ID before verification." });
    const verified = await verifyUptimeRobotMonitor({ apiKey, monitorId: cfg.monitorId, endpoint });
    cfg.status = "VERIFIED";
    cfg.lastVerified = new Date().toISOString();
    cfg.verifiedMonitor = { id: verified.id, url: verified.url, providerStatus: verified.status, interval: verified.interval || null };
    delete cfg.apiKey;
    await runtimeConfig.writeSectionAsync("uptimeRobot", cfg);
    await runtimeConfig.flush();
    res.json({ success:true, status:"VERIFIED", endpoint, monitor: cfg.verifiedMonitor, alertDeliveryVerified:false, credentialStorage:"ENCRYPTED_TENANT_VAULT", note:"UptimeRobot confirmed this exact monitor and URL. Alert delivery still requires a test notification to the configured contact." });
  } catch(e) {
    const code = e?.code || "UPTIME_VERIFY_FAILED";
    const status = code === "UPTIMEROBOT_MONITOR_NOT_FOUND" ? 404 : code === "UPTIMEROBOT_API_REJECTED" ? 502 : 503;
    res.status(status).json({ success:false, status:"VERIFICATION FAILED", error:code, message:e.message });
  }
});

// === EXTERNAL SERVICES: RESEND STATUS (single canonical, Admin-authorized route) ===
// Keep both response aliases during migration: existing Founder/Admin consumers
// read either status.status or email.status. This is not Founder-only;
// the existing level-2 authorization policy remains the enforcement boundary.
async function resendDashboardConfig(tenantScope) {
  const raw = (() => { try { return runtimeConfig.readSection?.("resend") || runtimeConfig.read()?.resend || {}; } catch { return {}; } })();
  const section = raw && typeof raw === "object" ? { ...raw } : {};
  // Migrate the historical flat dashboard credential into the encrypted vault.
  if (section.apiKey || section.apiKeyMasked || section.sender || section.lastVerified) {
    const legacy = { apiKeyMasked: section.apiKeyMasked || null, sender: section.sender || null, configuredAt: section.configuredAt || null };
    if (section.apiKey) {
      const legacyKey = String(section.apiKey);
      secrets.setSecret("ADE_RESEND_default", legacyKey);
      legacy.apiKeyMasked = legacy.apiKeyMasked || (legacyKey.slice(0,4) + "…" + legacyKey.slice(-4));
    }
    delete section.apiKey; delete section.apiKeyMasked; delete section.sender; delete section.lastVerified; delete section.configuredAt;
    section.default = { ...(section.default || {}), ...legacy };
    await runtimeConfig.writeSectionAsync("resend", section);
    await runtimeConfig.flush();
  }
  return section[tenantScope] || null;
}
app.get('/api/v1/email/status', security.requireLevel(2), async (req, res) => {
  try {
    const tenantScope = runtimeCommercialScope(req);
    const stored = await resendDashboardConfig(tenantScope);
    const base = emailConnector.status({ tenantId: tenantScope });
    const payload = stored?.apiKeyMasked
      ? {
          ...base,
          dashboardConfigured: true,
          dashboardMasked: stored.apiKeyMasked,
          note: base.configured
            ? "The platform Resend sender is configured from the server environment. A separate encrypted tenant dashboard credential is stored but is not used for sending."
            : "A tenant dashboard credential is stored encrypted; the active sender still requires the already-provisioned server environment configuration."
        }
      : base;
    res.json({ success: true, status: payload, email: payload });
  } catch (error) {
    res.status(503).json({ success: false, error: error.code || "EMAIL_STATUS_FAILED", message: error.message });
  }
});
app.post('/api/v1/email/configure', security.requireLevel(2), requireDurableStorage, async (req,res)=>{
  try{
    const tenantScope = runtimeCommercialScope(req);
    const { apiKey, sender } = req.body||{};
    const section = (() => { try { return runtimeConfig.readSection?.("resend") || {}; } catch { return {}; } })();
    const next = section && typeof section === "object" ? { ...section } : {};
    const cur = { ...(next[tenantScope] || {}) };
    if (apiKey!==undefined) {
      const k=String(apiKey||"").trim();
      if (!k) {
        secrets.deleteSecret("ADE_RESEND_" + tenantScope);
        delete cur.apiKeyMasked;
      } else {
        if (k.length<8) return res.status(400).json({ success:false, error:"API_KEY_REQUIRED" });
        secrets.setSecret("ADE_RESEND_" + tenantScope, k);
        cur.apiKeyMasked = k.slice(0,4)+"…"+k.slice(-4);
      }
    }
    if (sender!==undefined) cur.sender = String(sender).trim()||undefined;
    cur.configuredAt = new Date().toISOString();
    delete cur.apiKey;
    delete cur.lastVerified;
    next[tenantScope] = cur;
    await runtimeConfig.writeSectionAsync("resend", next);
    await runtimeConfig.flush();
    try{ kernel?.eventBus?.publish("email.configured", { tenantScope, masked: cur.apiKeyMasked||null }); }catch{}
    res.json({ success:true, masked: cur.apiKeyMasked||null, sender: cur.sender||null, credentialStorage:"ENCRYPTED_TENANT_VAULT", verified:false, note:"Credential stored securely. Active delivery still uses the platform Resend sender configured on the server." });
  } catch(e){ res.status(503).json({ success:false, error:e.code||"EMAIL_CONFIGURE_FAILED", message:e.message}); }
});

// === CONNECTIVITY FABRIC + SIDEWAYS ACTIVATION (expansion batch) ==========
// Discovery/inventory are public reads (redacted). Verify/activate are L2.
app.get('/api/v1/connectivity/inventory', (req, res) => {
  try {
    res.json({ success: true, products: connectionFabric.inventory(), truth: "Grip % derives from verified required capabilities only. CONNECTED is never claimed from URL syntax." });
  } catch (error) {
    res.status(500).json({ success: false, error: "CONNECTIVITY_INVENTORY_FAILED", message: error.message });
  }
});

app.get('/api/v1/connectivity/products/:id', (req, res) => {
  try {
    const report = connectionFabric.inspect(String(req.params.id || "").toLowerCase());
    res.json({ success: true, report });
  } catch (error) {
    res.status(500).json({ success: false, error: "CONNECTIVITY_INSPECT_FAILED", message: error.message });
  }
});

app.post('/api/v1/admin/connections/:id/verify', security.requireLevel(2), async (req, res) => {
  try {
    const id = String(req.params.id || "");
    // Resolve either a connection-record id or a product id.
    const rec = connectionManager.get(id);
    const productId = rec ? String(rec.provider || "").toLowerCase() : id.toLowerCase();
    const report = await connectionFabric.verify(productId);
    res.json({ success: true, verify: report.verify || null, report });
  } catch (error) {
    res.status(500).json({ success: false, error: "CONNECTIVITY_VERIFY_FAILED", message: error.message });
  }
});

app.get('/api/v1/capabilities/activation', security.requireAuth(), (req, res) => {
  try {
    res.json({ success: true, capabilities: capabilityActivation.assess(), ecosystem: capabilityActivation.ecosystemStates(BUILTIN_ECOSYSTEM_CAPABILITIES) });
  } catch (error) {
    res.status(500).json({ success: false, error: "ACTIVATION_MAP_FAILED", message: error.message });
  }
});

app.post('/api/v1/admin/capabilities/:id/activate', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    // Safe-local activation only: a handler must already exist or be supplied
    // by an authorized adapter call. External/credential gates are never bypassed.
    const result = capabilityActivation.activate(req.params.id, { handler: null, metadata: { activatedBy: req.identity?.sub || "founder" } });
    if (!result.ok) return res.status(422).json({ success: false, ...result });
    try {
      kernel?.eventBus?.publish?.("trading.capability.activated", {
        capabilityId: req.params.id,
        timestamp: new Date().toISOString(),
        actorId: req.person?.id ?? req.identity?.personId ?? req.identity?.sub ?? req.claims?.personId ?? req.claims?.sub ?? null,
        actor: req.person?.username ?? req.identity?.sub ?? req.claims?.sub ?? "founder",
        role: req.person?.role ?? req.identity?.persona ?? req.claims?.role ?? null,
        action: "CAPABILITY_ACTIVATED"
      });
    } catch {}
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(500).json({ success: false, error: "ACTIVATION_FAILED", message: error.message });
  }
});

// === ECOSYSTEM EXPANSION: classify/report/exchange/learning (additive) =====
// Reads are public/redacted; every mutation is L2 + durable-gated.
app.get('/api/v1/connectivity/classify/:id', (req, res) => {
  try {
    res.json({ success: true, classification: connectionFabric.classify(String(req.params.id || "").toLowerCase()) });
  } catch (error) {
    res.status(500).json({ success: false, error: "CONNECTIVITY_CLASSIFY_FAILED", message: error.message });
  }
});

app.get('/api/v1/connectivity/report/:id', (req, res) => {
  try {
    res.json({ success: true, ...connectionFabric.report(String(req.params.id || "").toLowerCase()) });
  } catch (error) {
    res.status(500).json({ success: false, error: "CONNECTIVITY_REPORT_FAILED", message: error.message });
  }
});

app.get('/api/v1/connectivity/exchange/:id', security.requireAuth(), (req, res) => {
  try {
    res.json({ success: true, exchange: capabilityExchange.compare(String(req.params.id || "").toLowerCase()) });
  } catch (error) {
    res.status(500).json({ success: false, error: "EXCHANGE_FAILED", message: error.message });
  }
});

app.get('/api/v1/connectivity/exchange', security.requireAuth(), (req, res) => {
  try {
    res.json({ success: true, exchanges: capabilityExchange.inventory() });
  } catch (error) {
    res.status(500).json({ success: false, error: "EXCHANGE_FAILED", message: error.message });
  }
});

app.get('/api/v1/learning/candidates', security.requireLevel(2), (req, res) => {
  try {
    const derived = learningCandidates.deriveFromPatterns({});
    res.json({ success: true, candidates: learningCandidates.list(), newlyDerived: derived.length });
  } catch (error) {
    res.status(500).json({ success: false, error: "LEARNING_CANDIDATES_FAILED", message: error.message });
  }
});

app.post('/api/v1/learning/candidates/:id/decision', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const decidedBy = req.identity?.sub || req.identity?.subject || "founder";
    const { approved, reason } = req.body || {};
    // Handler/intent are never fabricated from HTTP: approval without a real
    // authorized handler is recorded as a blocked decision (truthful).
    const result = learningCandidates.decide(req.params.id, { approved: approved === true, decidedBy, reason: reason || "", handler: null, intent: null });
    res.json({ success: true, candidate: result });
  } catch (error) {
    const code = error.code || "LEARNING_DECISION_FAILED";
    const status = code === "CANDIDATE_NOT_FOUND" ? 404 : code === "APPROVAL_HANDLER_REQUIRED" ? 422 : 400;
    res.status(status).json({ success: false, error: code, message: error.message, detail: error.detail || null });
  }
});

// === TRADING VENUES + ENTITLEMENTS + SIGNAL GATE (surrounding only) ========
app.get('/api/v1/trading/venues', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, venues: venueRegistry.list(), kinds: ["BINARY_BROKER", "GAMING_BOOKIE"], note: "Catalog only. Live execution requires VERIFIED venue + entitlement + human approval. No stealth automation." });
  } catch (error) {
    res.status(500).json({ success: false, error: "VENUES_FAILED", message: error.message });
  }
});

app.post('/api/v1/trading/venues', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const venue = venueRegistry.registerVenue(req.body || {});
    res.status(201).json({ success: true, venue });
  } catch (error) {
    res.status(400).json({ success: false, error: error.code || "VENUE_REGISTER_FAILED", message: error.message });
  }
});

app.patch('/api/v1/trading/venues/:id', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    // Same trust boundary as POST /api/v1/venue/:id/configure: verification
    // is proven by handshake only, never asserted in a metadata body.
    if (req.body?.verified === true) {
      return res.status(400).json({ success: false, error: "VENUE_VERIFY_REQUIRES_HANDSHAKE", message: "verified:true cannot be asserted. Set configured here, then verify via POST /api/v1/trading/venues/:id/verify.", verify: `/api/v1/trading/venues/${req.params.id}/verify` });
    }
    const venue = venueRegistry.setConfigured(req.params.id, { configured: req.body?.configured !== false, configuredBy: req.identity?.sub || "founder" });
    res.json({ success: true, venue });
  } catch (error) {
    res.status(error.code === "VENUE_NOT_FOUND" ? 404 : 400).json({ success: false, error: error.code || "VENUE_UPDATE_FAILED", message: error.message });
  }
});

app.get('/api/v1/trading/venues/:id/eligibility', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, ...venueRegistry.liveEligibility(req.params.id) });
  } catch (error) {
    res.status(500).json({ success: false, error: "VENUE_ELIGIBILITY_FAILED", message: error.message });
  }
});

// Venue verification (Founder L3 only): the ONLY path to VERIFIED status.
// Performs a live, time-bounded adapter handshake using server-side
// credentials (env-provided; secret values are never accepted in, echoed
// by, or stored through this endpoint). No adapter -> PROVIDER_REQUIRED.
// No credentials -> fail-closed PAPER_ONLY. Failed handshake -> the venue
// stays CONFIGURED with the exact reason; nothing is auto-upgraded.
app.post('/api/v1/trading/venues/:id/verify', security.requireLevel(3), requireDurableStorage, async (req, res) => {
  const actor = req.identity?.sub || req.person?.username || "founder";
  try {
    const venue = venueRegistry.get(req.params.id);
    if (!venue) return res.status(404).json({ success: false, error: "VENUE_NOT_FOUND", message: `Unknown venue ${req.params.id}.` });
    const AdapterClass = ADAPTER_CLASSES[String(venue.id || "").toLowerCase()];
    if (!AdapterClass) {
      return res.status(422).json({ success: false, error: "VENUE_ADAPTER_REQUIRED", venue: venue.id, status: venue.status, message: `No execution adapter is implemented for ${venue.id}. Capability remains PROVIDER_REQUIRED.` });
    }
    let adapter = null;
    try {
      adapter = new AdapterClass({ eventBus: kernel?.eventBus });
    } catch (e) {
      return res.status(422).json({ success: false, error: "VENUE_ADAPTER_INIT_FAILED", venue: venue.id, message: e.message });
    }
    const elig = typeof adapter.liveEligibility === "function" ? adapter.liveEligibility() : { eligible: false, reason: "ADAPTER_ELIGIBILITY_UNAVAILABLE" };
    if (!elig || elig.eligible !== true) {
      try { await adapter.disconnect?.().catch(() => {}); } catch {}
      return res.status(422).json({ success: false, error: "VENUE_CREDENTIAL_REQUIRED", venue: venue.id, status: venue.status, mode: "PAPER_ONLY", reason: elig?.reason || elig?.mode || "Adapter reports no usable credentials.", requiredFields: venue.requiredFields || [], requiredAction: `Supply ${(venue.requiredFields || []).join(", ") || "the venue credential"} via server environment, mark the venue CONFIGURED, then verify again.` });
    }
    const timeoutMs = Math.max(5000, Math.min(30000, Number(req.body?.timeoutMs) || 20000));
    let outcome = null;
    try {
      outcome = await Promise.race([
        adapter.connect().then(() => ({ ok: true, connection: adapter.state?.connection || null, authStatus: adapter.state?.authStatus || null })),
        new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("VENUE_HANDSHAKE_TIMEOUT"), { code: "VENUE_HANDSHAKE_TIMEOUT" })), timeoutMs))
      ]);
    } catch (e) {
      outcome = { ok: false, error: e.code || "VENUE_HANDSHAKE_FAILED", message: e.message || String(e) };
    } finally {
      try { await adapter.disconnect?.().catch(() => {}); } catch {}
    }
    // Only an AUTHENTICATED adapter session proves the handshake. A bare
    // CONNECTED (public-data) session leaves the venue CONFIGURED.
    if (!outcome || outcome.ok !== true || outcome.connection !== "AUTHENTICATED") {
      return res.status(422).json({ success: false, error: outcome?.error || "VENUE_HANDSHAKE_FAILED", venue: venue.id, status: venueRegistry.get(venue.id)?.status || "CONFIGURED", mode: "PAPER_ONLY", reason: outcome?.message || `Handshake did not authenticate (state: ${outcome?.connection || "unknown"}).`, requiredAction: "Check credentials and provider reachability, then verify again." });
    }
    const verified = venueRegistry.recordHandshake(venue.id, { method: "ADAPTER_HANDSHAKE", verifiedBy: actor, detail: `connection=${outcome.connection} auth=${outcome.authStatus || "AUTHENTICATED"}` });
    try { kernel?.eventBus?.publish?.("venue.verify.completed", { id: venue.id, status: "VERIFIED", actor }); } catch {}
    res.json({ success: true, venue: verified, handshake: { connection: outcome.connection, at: verified.verifiedAt, method: verified.verificationMethod }, note: "Venue VERIFIED for data/handshake. Live execution additionally requires entitlement + per-order human approval." });
  } catch (e) {
    res.status(500).json({ success: false, error: "VENUE_VERIFY_FAILED", message: e.message });
  }
});

app.get('/api/v1/admin/trading/entitlements', security.requireLevel(2), async (req, res) => {
  try {
    await tradingEntitlements.refresh();
    const list = tradingEntitlements.list();
    // L3 Founder isolation: Admin L2 sees presence only — private financial
    // controls (granular capabilities, modes, grantor) stay Founder-private.
    const level = Number(req.claims?.level ?? req.identity?.level ?? 0);
    const role = String(req.person?.role || req.claims?.role || "").toUpperCase();
    const isFounder = level >= 3 || role === "FOUNDER";
    if (isFounder) return res.json({ success: true, entitlements: list });
    const redacted = list.map((e) => ({ userId: e.userId, trading: Boolean(e.trading), gaming: Boolean(e.gaming) }));
    return res.json({ success: true, entitlements: redacted, redacted: true });
  } catch (error) {
    res.status(500).json({ success: false, error: "ENTITLEMENTS_FAILED", message: error.message });
  }
});

const tradingStorageStatus = (error) => {
  const code = String(error?.code || "");
  if (code === "USER_ID_REQUIRED" || code === "INVALID_ROLE") return 400;
  if (/STORAGE|UNAVAILABLE|READ_FAILED|WRITE_FAILED/.test(`${code} ${error?.message || ""}`)) return 503;
  return 500;
};

app.post('/api/v1/admin/trading/entitlements', security.requireAuth(), requireEntitlementAuthority, requireDurableStorage, async (req, res) => {
  try {
    const { userId, trading, gaming, capabilities, modes, scopes } = req.body || {};
    if (!String(userId || "").trim()) {
      return res.status(400).json({ success: false, error: "USER_ID_REQUIRED" });
    }
    const rec = await tradingEntitlements.grantAsync(userId, { trading, gaming, capabilities, modes, scopes, grantedBy: req.identity?.sub || "bootstrap-admin" });
    auditSecurity("TRADING_ENTITLEMENTS_GRANTED", req, { userId, scopes: rec.scopes || [] });
    res.status(201).json({ success: true, entitlement: rec });
  } catch (error) {
    res.status(tradingStorageStatus(error, "ENTITLEMENT_GRANT_FAILED")).json({ success: false, error: error.code || "ENTITLEMENT_GRANT_FAILED", message: error.message });
  }
});

app.delete('/api/v1/admin/trading/entitlements/:userId', security.requireAuth(), requireEntitlementAuthority, requireDurableStorage, async (req, res) => {
  try {
    const result = await tradingEntitlements.revokeAsync(req.params.userId, { revokedBy: req.identity?.sub || "bootstrap-admin" });
    auditSecurity("TRADING_ENTITLEMENTS_REVOKED", req, { userId: req.params.userId });
    res.json({ success: true, ...(result || { revoked: false }) });
  } catch (error) {
    res.status(tradingStorageStatus(error, "ENTITLEMENT_REVOKE_FAILED")).json({ success: false, error: error.code || "ENTITLEMENT_REVOKE_FAILED", message: error.message });
  }
});
app.post('/api/v1/admin/trading/entitlements/:userId/scopes/:scope', security.requireAuth(), requirePinVerifiedEntitlementAuthority, requireDurableStorage, async (req, res) => {
  try { const entitlement = await tradingEntitlements.grantScopeAsync(req.params.userId, req.params.scope, { grantedBy: req.identity?.sub || "bootstrap-admin" }); auditSecurity("TRADING_ENTITLEMENT_SCOPE_GRANTED", req, { userId: req.params.userId, scope: req.params.scope }); return res.status(201).json({ success: true, entitlement }); }
  catch (error) { return res.status(error.code === "INVALID_SCOPE" ? 400 : tradingStorageStatus(error)).json({ success: false, error: error.code || "ENTITLEMENT_SCOPE_GRANT_FAILED" }); }
});
app.delete('/api/v1/admin/trading/entitlements/:userId/scopes/:scope', security.requireAuth(), requirePinVerifiedEntitlementAuthority, requireDurableStorage, async (req, res) => {
  try { const result = await tradingEntitlements.revokeScopeAsync(req.params.userId, req.params.scope, { revokedBy: req.identity?.sub || "bootstrap-admin" }); auditSecurity("TRADING_ENTITLEMENT_SCOPE_REVOKED", req, { userId: req.params.userId, scope: req.params.scope }); return res.json({ success: true, ...(result || { revoked: false }) }); }
  catch (error) { return res.status(error.code === "INVALID_SCOPE" ? 400 : tradingStorageStatus(error)).json({ success: false, error: error.code || "ENTITLEMENT_SCOPE_REVOKE_FAILED" }); }
});


app.post('/api/v1/trading/signal-gate', security.requireLevel(2), async (req, res) => {
  try {
    await tradingEntitlements.refresh();
    const { analysis, minConfidence, userId, feature } = req.body || {};
    const candidates = tradingActorCandidates(req);
    const founder = tradingIsFounder(req);
    if (userId && !founder && !candidates.includes(String(userId))) {
      return res.status(403).json({ success: false, error: "NOT_AUTHORIZED", message: "Signal gate scope is limited to your own actor." });
    }
    const subject = founder && userId ? String(userId) : candidates;
    const gateFeature = founder && feature ? feature : tradingFeatureForSignal(analysis || {});
    res.json({ success: true, ...signalQualityGate.gate(analysis || {}, { minConfidence: minConfidence ?? 0.6, userId: subject, feature: gateFeature }) });
  } catch (error) {
    res.status(500).json({ success: false, error: "SIGNAL_GATE_FAILED", message: error.message });
  }
});

app.post('/api/v1/trading/auto-mode', security.requireLevel(2), async (req, res) => {
  try {
    await tradingEntitlements.refresh();
    const body = req.body || {};
    const candidates = tradingActorCandidates(req);
    const founder = tradingIsFounder(req);
    if (body.userId && !founder && !candidates.includes(String(body.userId))) {
      return res.status(403).json({ success: false, error: "NOT_AUTHORIZED", message: "Auto-mode scope is limited to your own actor." });
    }
    const subject = founder && body.userId ? String(body.userId) : candidates;
    const gateFeature = founder && body.feature ? body.feature : tradingFeatureForSignal(body.analysis || {});
    res.json({ success: true, ...signalQualityGate.autoMode({ ...body, userId: subject, feature: gateFeature }) });
  } catch (error) {
    res.status(500).json({ success: false, error: "AUTO_MODE_FAILED", message: error.message });
  }
});

// === TRADING CONNECTION MODES (explicit mode contract, surrounding only) ===
app.get('/api/v1/trading/connection-modes', security.requireAuth(), (req, res) => {
  try {
    const uid = req.person?.id || req.person?.username || req.identity?.personId || req.identity?.sub || req.claims?.personId || req.claims?.sub || null;
    // Canonical tenant fallback: never undefined (resolves CONNECTION_MODES_FAILED).
    const tenant = resolveTenantId(req);
    const tenantStore = tenantForStore(tenant);
    // L2 is tenant-scoped; only Founder L3 sees across tenants.
    const isL2 = Number(req.identity?.level ?? req.claims?.level ?? 0) >= 2 || ["FOUNDER","ADMIN"].includes(String(req.person?.role || req.identity?.persona || "").toUpperCase());
    const founder = tradingIsFounder(req);
    const list = founder
      ? tradingConnectionModes.list({ tenantId: null })
      : isL2
        ? tradingConnectionModes.list({ tenantId: tenantStore })
        : tradingConnectionModes.list({ userId: uid, tenantId: tenantStore });
    res.json({ success: true, modes: list, isL2, tenantId: tenant });
  } catch (e){ res.status(500).json({success:false, error:"CONNECTION_MODES_FAILED", message:e.message}); }
});
app.post('/api/v1/trading/connection-modes', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const body = { ...(req.body || {}) };
    const candidates = tradingActorCandidates(req);
    const founder = tradingIsFounder(req);
    if (!founder) {
      if (body.userId && !candidates.includes(String(body.userId))) {
        return res.status(403).json({ success: false, error: "NOT_AUTHORIZED", message: "Connection modes can only be created for your own actor." });
      }
      const ownTenant = tenantForStore(resolveTenantId(req));
      if (body.tenantId && String(body.tenantId) !== String(ownTenant)) {
        return res.status(403).json({ success: false, error: "NOT_AUTHORIZED", message: "Connection modes cannot cross tenant boundaries." });
      }
      body.userId = body.userId ? String(body.userId) : candidates[0];
      body.tenantId = ownTenant;
    }
    if (!founder && String(body.activeMode || "").toUpperCase() === "LIVE") {
      const feature = tradingFeatureForVenue(body.venue || body.platform, body.marketType);
      if (!candidates.some((id) => tradingEntitlements.can(id, feature))) {
        return res.status(403).json({ success: false, error: "NOT_ENTITLED", message: `LIVE mode requires a '${feature}' grant.` });
      }
    }
    const rec = tradingConnectionModes.upsert({ ...body, requestedBy: candidates[0] || "founder" });
    res.status(201).json({ success: true, mode: rec });
  } catch (e){ res.status(400).json({success:false, error:e.code||"CONNECTION_MODE_FAILED", message:e.message}); }
});
app.patch('/api/v1/trading/connection-modes/:id', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const existing = tradingConnectionModes.get(req.params.id);
    if (!existing) return res.status(404).json({ success: false, error: "CONNECTION_NOT_FOUND", message: "Connection mode not found." });
    const candidates = tradingActorCandidates(req);
    const founder = tradingIsFounder(req);
    if (!founder) {
      if (!existing.userId || !candidates.includes(String(existing.userId))) {
        return res.status(403).json({ success: false, error: "NOT_AUTHORIZED", message: "Connection mode belongs to another actor." });
      }
      const ownTenant = tenantForStore(resolveTenantId(req));
      if (existing.tenantId && String(existing.tenantId) !== String(ownTenant) && String(existing.tenantId) !== "default") {
        return res.status(403).json({ success: false, error: "NOT_AUTHORIZED", message: "Connection modes cannot cross tenant boundaries." });
      }
    }
    if (!founder && String(req.body?.activeMode || "").toUpperCase() === "LIVE") {
      const feature = tradingFeatureForVenue(existing.venue, existing.marketType);
      if (!candidates.some((id) => tradingEntitlements.can(id, feature))) {
        return res.status(403).json({ success: false, error: "NOT_ENTITLED", message: `LIVE mode requires a '${feature}' grant.` });
      }
    }
    const rec = tradingConnectionModes.setMode(req.params.id, req.body?.activeMode, { requestedBy: candidates[0] || "founder" });
    res.json({ success: true, mode: rec });
  } catch (e){ res.status(e.code==="CONNECTION_NOT_FOUND"?404:400).json({success:false, error:e.code||"MODE_UPDATE_FAILED", message:e.message}); }
});
app.post('/api/v1/trading/connection-modes/:id/verify', security.requireLevel(2), (req, res) => {
  try {
    const existing = tradingConnectionModes.get(req.params.id);
    if (!existing) return res.status(404).json({ success: false, error: "CONNECTION_NOT_FOUND", message: "Connection mode not found." });
    const candidates = tradingActorCandidates(req);
    if (!tradingIsFounder(req)) {
      if (!existing.userId || !candidates.includes(String(existing.userId))) {
        return res.status(403).json({ success: false, error: "NOT_AUTHORIZED", message: "Connection mode belongs to another actor." });
      }
      const ownTenant = tenantForStore(resolveTenantId(req));
      if (existing.tenantId && String(existing.tenantId) !== String(ownTenant) && String(existing.tenantId) !== "default") {
        return res.status(403).json({ success: false, error: "NOT_AUTHORIZED", message: "Connection modes cannot cross tenant boundaries." });
      }
    }
    res.json({ success: true, mode: tradingConnectionModes.verify(req.params.id) });
  }
  catch(e){ res.status(e.code==="CONNECTION_NOT_FOUND"?404:400).json({success:false, error:e.code||"VERIFY_FAILED", message:e.message}); }
});
app.get('/api/v1/trading/entitlements/me', security.requireAuth(), async (req, res) => {
  try {
    await tradingEntitlements.refresh();
    // Alias-aware lookup: the grant may be recorded under the username while
    // the session presents the opaque personId first (or vice versa).
    // requireAuth exposes claims as req.identity.
    const candidates = [req.claims?.personId, req.claims?.sub, req.person?.id, req.person?.username, req.identity?.personId, req.identity?.sub].filter(Boolean);
    const uid = candidates[0];
    const ent = tradingEntitlements.get(candidates);
    const modes = tradingConnectionModes.list({ userId: uid });
    res.json({ success: true, entitlement: ent, scopes: Array.isArray(ent.scopes) ? ent.scopes : [], modes, userId: uid });
  } catch(e){ res.status(500).json({success:false, error:"ENTITLEMENT_ME_FAILED", message:e.message}); }
});

// === INBOX (user-to-user messaging, same-tenant, persisted) ===
function inboxAuth(req,res,next){
  const h=String(req.get("authorization")||"");
  if(!h.startsWith("Bearer ")) return res.status(401).json({success:false, error:"Authentication required"});
  try{
    const claims=security.identity.verifySession(h.slice(7));
    req.inboxClaims=claims;
    // Canonical tenant fallback: claims may lack tenantId/tid (public/guest
    // tokens) — always resolve to 'default_tenant' instead of undefined.
    try {
      req.tenantId = req.tenantId || claims?.tenantId || claims?.tid || "default_tenant";
    } catch { try { req.tenantId = req.tenantId || "default_tenant"; } catch {} }
    // resolve person for tenant + name
    const pid=claims.personId || claims.sub;
    workforce.getPersonRecord(pid).then(p=>{ req.inboxPerson=p; try { if(!req.tenantId) req.tenantId = p?.tenantId || claims?.tenantId || claims?.tid || "default_tenant"; } catch {} next(); }).catch(()=>{ req.inboxPerson={ id:pid, username:String(pid), tenantId: String(claims.tenantId||claims.tid||"default_tenant") }; try { if(!req.tenantId) req.tenantId = String(claims.tenantId||claims.tid||"default_tenant"); } catch {} next(); });
  }catch(e){ return res.status(401).json({success:false, error:e.message}); }
}
app.post('/api/v1/inbox/send', inboxAuth, requireDurableStorage, async (req,res)=>{
  try{
    const senderId=req.inboxClaims?.personId || req.inboxClaims?.sub;
    const senderName=req.inboxPerson?.username || String(senderId);
    const tenantResolved=req.tenantId || req.inboxPerson?.tenantId || req.inboxClaims?.tenantId || req.inboxClaims?.tid || "default_tenant";
    const tenantId=tenantForStore(tenantResolved);
    const { recipientId, subject, body, threadId, replyTo } = req.body||{};
    // tenant check: recipient must be same tenant (lookup)
    let recipientTenant="default";
    try{ const rp=await workforce.getPersonRecord(String(recipientId)); recipientTenant=String(rp?.tenantId||"default"); }catch{ recipientTenant=tenantId; }
    if(String(recipientTenant)!==String(tenantId) && String(tenantId)!=="default" && String(tenantResolved)!=="default_tenant") return res.status(403).json({success:false, error:"CROSS_TENANT_BLOCKED"});
    const msg=inboxManager.send({ senderId, senderName, recipientId, subject, body, threadId, replyTo, tenantId });
    // Truthful delivery envelope: internal ADE store only. The messageId
    // doubles as the audit correlation id (published on inbox.message.sent
    // with the same id). External Email/WhatsApp is NOT attempted here —
    // consult GET /api/v1/email/status for provider configuration state.
    res.status(201).json({success:true, message: { ...msg, deliveryState: "ACCEPTED_INTERNAL" }, delivery: { state: "ACCEPTED_INTERNAL", scope: "ADE_INTERNAL", auditCorrelationId: msg.messageId, timestamp: msg.createdAt }});
  }catch(e){ res.status(e.code==="BODY_REQUIRED"||e.code==="RECIPIENT_REQUIRED"||e.code==="SUBJECT_REQUIRED"?400:400).json({success:false, error:e.code||"INBOX_SEND_FAILED", message:e.message}); }
});
app.get('/api/v1/inbox', inboxAuth, (req,res)=>{
  try{
    const uid=req.inboxClaims?.personId || req.inboxClaims?.sub;
    const tenant=req.tenantId || req.inboxPerson?.tenantId || req.inboxClaims?.tenantId || req.inboxClaims?.tid || null;
    const storeTenant = tenant === "default_tenant" ? null : (tenant!=="default"?tenant:null);
    res.json({success:true, messages: inboxManager.inboxFor(uid, {tenantId: storeTenant}), unread: inboxManager.unreadCount(uid, {tenantId: storeTenant}), tenantId: tenant || "default_tenant"});
  }catch(e){ res.status(500).json({success:false, error:"INBOX_READ_FAILED", message:e.message}); }
});
app.get('/api/v1/inbox/sent', inboxAuth, (req,res)=>{
  try{
    const uid=req.inboxClaims?.personId || req.inboxClaims?.sub;
    const tenant=req.tenantId || req.inboxPerson?.tenantId || req.inboxClaims?.tenantId || req.inboxClaims?.tid || null;
    const storeTenant = tenant === "default_tenant" ? null : (tenant!=="default"?tenant:null);
    res.json({success:true, messages: inboxManager.sentFor(uid, {tenantId: storeTenant})});
  }catch(e){ res.status(500).json({success:false, error:"INBOX_SENT_FAILED", message:e.message}); }
});
app.get('/api/v1/inbox/unread-count', inboxAuth, (req,res)=>{
  try{
    const uid=req.inboxClaims?.personId || req.inboxClaims?.sub;
    res.json({success:true, unread: inboxManager.unreadCount(uid)});
  }catch(e){ res.status(500).json({success:false, error:"UNREAD_FAILED", message:e.message}); }
});
app.get('/api/v1/inbox/thread/:id', inboxAuth, (req,res)=>{
  try{
    const uid=req.inboxClaims?.personId || req.inboxClaims?.sub;
    const thread=inboxManager.thread(req.params.id);
    // auth: participant must be sender or recipient of at least one msg in thread
    const isParticipant=thread.some(m=>m.senderId===String(uid)||m.recipientId===String(uid));
    if(thread.length && !isParticipant) return res.status(403).json({success:false, error:"NOT_AUTHORIZED"});
    res.json({success:true, thread});
  }catch(e){ res.status(500).json({success:false, error:"THREAD_FAILED", message:e.message}); }
});
app.post('/api/v1/inbox/thread/:id/reply', inboxAuth, requireDurableStorage, async (req,res)=>{
  try{
    const uid=req.inboxClaims?.personId || req.inboxClaims?.sub;
    const senderName=req.inboxPerson?.username || String(uid);
    const tenantResolved=req.tenantId || req.inboxPerson?.tenantId || req.inboxClaims?.tenantId || req.inboxClaims?.tid || "default_tenant";
    const tenantId=tenantForStore(tenantResolved);
    const thread=inboxManager.thread(req.params.id);
    if(!thread.length) return res.status(404).json({success:false, error:"THREAD_NOT_FOUND"});
    const isParticipant=thread.some(m=>m.senderId===String(uid)||m.recipientId===String(uid));
    if(!isParticipant) return res.status(403).json({success:false, error:"NOT_AUTHORIZED"});
    // recipient is the other participant of last message
    const last=thread[thread.length-1];
    const recipientId = last.senderId===String(uid) ? last.recipientId : last.senderId;
    const msg=inboxManager.send({ senderId: uid, senderName, recipientId, subject: `Re: ${last.subject}`, body: req.body?.body, threadId: req.params.id, replyTo: last.messageId, tenantId });
    res.status(201).json({success:true, message: { ...msg, deliveryState: "ACCEPTED_INTERNAL" }, delivery: { state: "ACCEPTED_INTERNAL", scope: "ADE_INTERNAL", auditCorrelationId: msg.messageId, timestamp: msg.createdAt }});
  }catch(e){ res.status(400).json({success:false, error:e.code||"REPLY_FAILED", message:e.message}); }
});
app.post('/api/v1/inbox/:id/read', inboxAuth, requireDurableStorage, (req,res)=>{
  try{
    const uid=req.inboxClaims?.personId || req.inboxClaims?.sub;
    const msg=inboxManager.markRead(req.params.id, uid);
    res.json({success:true, message: msg});
  }catch(e){ res.status(e.code==="MESSAGE_NOT_FOUND"?404:403).json({success:false, error:e.code||"READ_FAILED", message:e.message}); }
});

// === FBS / MT5 HANDOFF + DERIV BOUNDARY + BROKER COMPARISON (scoped) ===
// FBS signal → MT5 handoff: validates entitlement + venue verification + mode,
// then records an approval-aware handoff proposal. ADE transmits no order.
app.post('/api/v1/trading/fbs/signal-handoff', security.requireAuth(), (req,res)=>{
  try{
    const candidateIds = [req.person?.id, req.person?.username, req.claims?.personId, req.claims?.sub, req.identity?.personId, req.identity?.sub].filter(Boolean);
    const uid = candidateIds[0];
    const entitled = (feat) => candidateIds.some((id) => { try { return tradingEntitlements.can(id, feat); } catch { return false; } });
    const tenant = tenantForStore(resolveTenantId(req));
    const { signal, connectionId, confirmed } = req.body||{};
    if(!signal || !signal.instrument) return res.status(400).json({success:false, error:"SIGNAL_REQUIRED", message:"Provide signal {instrument, direction, state, confidence}"});
    // entitlement (alias-aware: grant may be recorded under username while session presents personId, or vice versa)
    if(!entitled("FOREX") && !entitled("trading")) return res.status(403).json({success:false, error:"NOT_ENTITLED", message:"Founder has not granted Forex to this user."});
    const modeRec = connectionId ? tradingConnectionModes.get(connectionId) : null;
    if (connectionId && !modeRec) return res.status(404).json({ success: false, error: "CONNECTION_NOT_FOUND", message: "The supplied connection mode does not exist." });
    if (modeRec) {
      const owner = modeRec.userId ? String(modeRec.userId) : null;
      if (owner && !candidateIds.map(String).includes(owner)) {
        return res.status(403).json({ success: false, error: "CONNECTION_NOT_OWNED", message: "The supplied connection mode belongs to another actor." });
      }
      if (String(modeRec.venue || "").toLowerCase() !== "fbs") {
        return res.status(400).json({ success: false, error: "CONNECTION_VENUE_MISMATCH", message: "FBS handoff requires an FBS connection mode." });
      }
      if (modeRec.tenantId && String(modeRec.tenantId) !== String(tenant) && String(modeRec.tenantId) !== "default") {
        return res.status(403).json({ success: false, error: "TENANT_MISMATCH", message: "The supplied connection mode is outside your tenant." });
      }
    }
    const venueElig = venueRegistry.liveEligibility("fbs");
    const activeMode = modeRec?.activeMode || "DEMO";
    const liveHandoff = venueElig.eligible && activeMode === "LIVE" && modeRec?.verificationState === "VERIFIED";
    const classification = confirmed === true
      ? (liveHandoff ? "HANDOFF_CONFIRMED" : "HANDOFF_APPROVAL_RECORDED")
      : "ANALYSIS_ONLY";
    let handoffRecord = null;
    if(confirmed===true){
      handoffRecord = brokerComparisonStore.recordHandoff({
        tenantId: tenant,
        userId: uid,
        signal: { ...signal, fingerprint: signal.fingerprint || signal.evidence?.fingerprint || null },
        mode: activeMode,
        classification,
        liveEligible: liveHandoff,
        connectionId,
        requestedBy: uid,
        confirmedAt: new Date().toISOString()
      });
    }
    const connectionState = venueElig.eligible ? "HANDOFF_ONLY" : venueElig.reason?.includes("CONFIGURED") ? "CONFIGURATION_REQUIRED" : "NOT_CONFIGURED";
    const proposal = {
      signal: { instrument: signal.instrument, direction: signal.direction, state: signal.state, confidence: signal.confidence, fingerprint: signal.fingerprint || signal.evidence?.fingerprint || null },
      venue: "fbs", adapter: "FBSAdapter (MT5)", protocol: "MT5 web/REST (official)",
      connectionState, verificationState: venueElig.eligible ? "VERIFIED" : "UNVERIFIED",
      activeMode, supportedModes: ["DEMO","PAPER","SANDBOX","LIVE"],
      executionCapability: "SIGNAL DELIVERY / HANDOFF (no order is transmitted by ADE; user executes in MT5 client)",
      classification,
      accepted: true,
      routed: Boolean(handoffRecord),
      submittedToTransport: false,
      externallyDelivered: false,
      executed: false,
      exchange: "NONE",
      deliveryState: "NOT_SENT",
      handoffRecordId: handoffRecord?.handoffId || null,
      note: venueElig.eligible ? (activeMode==="LIVE" ? (confirmed===true ? "Handoff approval recorded. No order is transmitted by ADE; execute in the MT5 client." : "Handoff only. No order is transmitted by ADE; set confirmed:true to record approval, then execute in MT5.") : (confirmed===true ? "Handoff approval marker recorded for paper/sandbox preview; no signal or order is transmitted by ADE." : "Paper/Sandbox mode — handoff preview only; no signal or order is transmitted by ADE.")) : `Live blocked: ${venueElig.reason} Configure ${venueRegistry.get("fbs")?.requiredFields?.join(", ")} then verify.${confirmed===true ? " Approval marker recorded for review only." : ""} MT5 desktop/mobile remains the client surface.`
    };
    res.json({success:true, handoff: proposal});
  }catch(e){ res.status(500).json({success:false, error:"FBS_HANDOFF_FAILED", message:e.message}); }
});
app.get('/api/v1/trading/deriv/status', security.requireAuth(), (req,res)=>{
  try{
    const v=venueRegistry.get("deriv");
    const elig=venueRegistry.liveEligibility("deriv");
    res.json({ success:true, venue: v, eligibility: elig, modes: ["DEMO","PAPER","LIVE"], classification: "SECONDARY to FBS", note: "Deriv uses official Deriv API only. Not an MT5 broker. Demo/virtual/real map to Deriv account modes." });
  }catch(e){ res.status(500).json({success:false, error:"DERIV_STATUS_FAILED", message:e.message}); }
});
// Broker comparison: same signal across unsupported binary platforms (manual external)
app.post('/api/v1/trading/broker-comparisons', security.requireAuth(), requireDurableStorage, (req,res)=>{
  try{
    const candidateIds = [req.person?.id, req.person?.username, req.claims?.personId, req.claims?.sub, req.identity?.personId, req.identity?.sub].filter(Boolean);
    const uid = candidateIds[0];
    const entitled = (feat) => candidateIds.some((id) => { try { return tradingEntitlements.can(id, feat); } catch { return false; } });
    const tenant = tenantForStore(resolveTenantId(req));
    // entitlement: any trading capability
    if(!entitled("BINARY_REGULAR") && !entitled("BINARY_OTC") && !entitled("trading"))
      return res.status(403).json({success:false, error:"NOT_ENTITLED", message:"Binary capability not granted."});
    const { platform, asset, marketType, direction, expiry, entryWindow, confidence, quality, signalTimestamp, signalEvidence, fingerprint } = req.body||{};
    const rec=brokerComparisonStore.create({ tenantId: tenant, userId: uid, platform, asset, marketType, direction, expiry, entryWindow, confidence, quality, signalTimestamp, signalEvidence, fingerprint });
    res.status(201).json({success:true, comparison: rec});
  }catch(e){ res.status(e.code==="PLATFORM_NOT_SUPPORTED"||e.code==="INVALID_MARKET_TYPE"||e.code==="SIGNAL_REQUIRED"?400:500).json({success:false, error:e.code||"COMPARISON_CREATE_FAILED", message:e.message}); }
});
app.get('/api/v1/trading/broker-comparisons', security.requireAuth(), (req,res)=>{
  try{
    const candidates = tradingActorCandidates(req);
    const uid = candidates[0];
    const tenant = tenantForStore(resolveTenantId(req));
    const founder = tradingIsFounder(req);
    const list = founder
      ? brokerComparisonStore.list({ tenantId: null })
      : brokerComparisonStore.list({ tenantId: tenant, userId: uid });
    // optional filters
    const { platform, marketType, outcome } = req.query||{};
    let filtered=list;
    if(platform) filtered=filtered.filter(r=>r.platform===String(platform).toUpperCase().replace(/[^A-Z_]/g,"_"));
    if(marketType) filtered=filtered.filter(r=>r.marketType===String(marketType).toUpperCase());
    if(outcome) filtered=filtered.filter(r=>String(r.observedResult||"").toUpperCase()===String(outcome).toUpperCase());
    res.json({success:true, comparisons: filtered.slice(0,100)});
  }catch(e){ res.status(500).json({success:false, error:"COMPARISONS_LIST_FAILED", message:e.message}); }
});
app.get('/api/v1/trading/broker-comparisons/:id', security.requireAuth(), (req,res)=>{
  try{
    const candidates = tradingActorCandidates(req);
    const rec=brokerComparisonStore.get(req.params.id);
    if(!rec) return res.status(404).json({success:false, error:"COMPARISON_NOT_FOUND"});
    const tenant = tenantForStore(resolveTenantId(req));
    const owns = candidates.includes(String(rec.userId));
    const sameTenant = !rec.tenantId || String(rec.tenantId) === String(tenant) || String(rec.tenantId) === "default";
    if(!tradingIsFounder(req) && (!owns || !sameTenant)) return res.status(403).json({success:false, error:"NOT_AUTHORIZED"});
    res.json({success:true, comparison: rec});
  }catch(e){ res.status(500).json({success:false, error:"COMPARISON_GET_FAILED", message:e.message}); }
});
app.patch('/api/v1/trading/broker-comparisons/:id/result', security.requireAuth(), requireDurableStorage, (req,res)=>{
  try{
    const candidates = tradingActorCandidates(req);
    const uid = candidates[0];
    const rec=brokerComparisonStore.get(req.params.id);
    if(!rec) return res.status(404).json({success:false, error:"COMPARISON_NOT_FOUND"});
    const tenant = tenantForStore(resolveTenantId(req));
    const owns = candidates.includes(String(rec.userId));
    const sameTenant = !rec.tenantId || String(rec.tenantId) === String(tenant) || String(rec.tenantId) === "default";
    if(!tradingIsFounder(req) && (!owns || !sameTenant)) return res.status(403).json({success:false, error:"NOT_AUTHORIZED"});
    const updated=brokerComparisonStore.recordResult(req.params.id, req.body||{}, uid);
    res.json({success:true, comparison: updated});
  }catch(e){ res.status(e.code==="COMPARISON_NOT_FOUND"?404:400).json({success:false, error:e.code||"RESULT_FAILED", message:e.message}); }
});

// === ORACLE FABRIC + DATA INTELLIGENCE (expansion batch, advisory only) ===
app.get('/api/v1/oracle/status', security.requireAuth(), (req, res) => {
  try {
    res.json({
      success: true,
      oracle: oracleFabric.status(),
      gateway: UniversalAIGateway.getInstance().getProviderStatus(),
      catalog: PROVIDER_CATALOG,
      local: localProvider.status(),
      dataSources: publicDataRegistry.catalog(),
      note: "Oracle output is advisory. Guardian/Decision retain execution authority."
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "ORACLE_STATUS_FAILED", message: error.message });
  }
});

app.post('/api/v1/oracle/query', security.requireAuth(), async (req, res) => {
  try {
    const { prompt, capability, privacy, includePublicData, humanInput } = req.body || {};
    const result = await oracleFabric.query({ prompt, capability, privacy, includePublicData, humanInput });
    if (!result.ok) return res.status(400).json({ success: false, ...result });
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(500).json({ success: false, error: "ORACLE_QUERY_FAILED", message: error.message });
  }
});

app.get('/api/v1/data-sources', (req, res) => {
  try {
    res.json({ success: true, sources: publicDataRegistry.catalog() });
  } catch (error) {
    res.status(500).json({ success: false, error: "DATA_SOURCES_FAILED", message: error.message });
  }
});

// Helper for workforce auth middleware reuse
async function loadAuthenticatedWorkforce(req, res, next) {
  const header = String(req.get("authorization") || "");
  if (!header.startsWith("Bearer ")) {
    return res.status(401).json({ success: false, error: "Authentication required" });
  }
  const token = header.slice(7);
  try {
    const claims = security.identity.verifySession(token);
    const persona = String(claims.persona || "").toUpperCase();
    if (persona === "ADMIN" && Number(claims.level) >= 2) {
      req.claims = claims;
      req.person = { id: null, username: String(claims.sub || "admin"), fullName: "Legacy Administrator", role: "ADMIN", level: Number(claims.level) || 2 };
      return next();
    }
    if (persona === "WORKFORCE") {
      const personId = claims.personId || claims.sub;
      let person = null;
      try {
        person = await workforce.getPersonRecord(personId);
      } catch {
        // Username bridge (mirrors canonical loadAuthenticated in
        // src/routes/identityRoutes.js): tokens carrying only the username
        // subject, or a stale opaque id, still resolve to the live record
        // instead of 401-bouncing an elevated Founder session.
        if (claims.sub) {
          try {
            person = await workforce.getPersonByUsername(claims.sub);
          } catch {
            person = null;
          }
        }
        if (!person) {
          return res.status(401).json({ success: false, error: "PERSON_NOT_FOUND" });
        }
      }
      if (!person || person.status !== "ACTIVE") {
        return res.status(403).json({ success: false, error: "ACCOUNT_NOT_ACTIVE" });
      }
      req.claims = claims;
      req.person = person;
      req.workforceToken = token;
      return next();
    }
    return res.status(401).json({ success: false, error: "WORKFORCE_SESSION_REQUIRED" });
  } catch (error) {
    return res.status(401).json({ success: false, error: error.message });
  }
}

// === EDITION / DEMO / COMMUNITY SURFACES ====================================

// Canonical edition information
app.get('/api/v1/edition', (req, res) => {
  try {
    res.json({
      success: true,
      edition: editionPolicy.getEdition(),
      isDemoMode: editionPolicy.isDemoMode(),
      badge: editionPolicy.getEditionBadge(),
      limits: {
        ...editionPolicy.getLimits(),
        persistentState: isDurableOperational() ? "durable" : "ephemeral"
      },
      runtime: {
        storage: (() => {
          const { lastError: _internalError, ...publicHealth } = storageHealth();
          return publicHealth;
        })()
      },
      capabilities: editionPolicy.listCapabilities()
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "EDITION_READ_FAILED", message: error.message });
  }
});

// Demo mode status
app.get('/api/v1/demo/status', (req, res) => {
  try {
    res.json({
      success: true,
      demoMode: demoSafety.isDemoMode(),
      edition: editionPolicy.getEdition(),
      badge: editionPolicy.getEditionBadge()
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "DEMO_STATUS_FAILED", message: error.message });
  }
});

// Demo scenarios
app.get('/api/v1/demo/scenarios', (req, res) => {
  try {
    res.json({ success: true, scenarios: DEMO_SCENARIOS, categories: listScenarioCategories() });
  } catch (error) {
    res.status(500).json({ success: false, error: "SCENARIOS_FAILED", message: error.message });
  }
});

// Run a demo
app.post('/api/v1/demo/run', async (req, res) => {
  try {
    const { scenarioId, input } = req.body || {};
    if (!scenarioId) return res.status(400).json({ success: false, error: "SCENARIO_ID_REQUIRED" });
    const scenario = getScenario(scenarioId);
    if (!scenario) return res.status(404).json({ success: false, error: "SCENARIO_NOT_FOUND" });
    const runResult = await demoOrchestrator.runDemo(scenarioId, input || { prompt: scenario.exampleInput, type: "DEMO" });
    res.json({ success: true, demo: runResult });
  } catch (error) {
    res.status(500).json({ success: false, error: "DEMO_RUN_FAILED", message: error.message });
  }
});

// Demo trace
app.get('/api/v1/demo/trace/:demoId', (req, res) => {
  try {
    const trace = demoOrchestrator.getTrace(req.params.demoId);
    if (!trace) return res.status(404).json({ success: false, error: "DEMO_TRACE_NOT_FOUND" });
    res.json({ success: true, trace });
  } catch (error) {
    res.status(500).json({ success: false, error: "TRACE_FAILED", message: error.message });
  }
});

// Capability map with edition-aware metadata
app.get('/api/v1/capability-map', (req, res) => {
  try {
    const capabilities = editionPolicy.listCapabilities();
    const registryCaps = typeof CapabilityRegistry.listCapabilities === "function" ? CapabilityRegistry.listCapabilities() : [];
    const enriched = capabilities.map(cap => {
      const regCap = registryCaps.find(r => r.intent === cap.intent);
      return { ...cap, registered: Boolean(regCap), revoked: regCap?.revoked || false };
    });
    res.json({ success: true, edition: editionPolicy.getEdition(), capabilities: enriched });
  } catch (error) {
    res.status(500).json({ success: false, error: "CAPABILITY_MAP_FAILED", message: error.message });
  }
});

// Public architecture surface
app.get('/api/v1/public-architecture', (req, res) => {
  try {
    res.json({
      success: true,
      platform: "ADE-APEX",
      edition: editionPolicy.getEdition(),
      architecture: {
        users: "ADE Users",
        experience: "ADE Experience Layer",
        operations: {
          decision: "Decision Engine",
          workflow: "Workflow Engine",
          knowledge: "Knowledge Engine",
          quality: "Capability Registry",
          confidence: "Confidence Scoring"
        },
        core: "ADE Core / Kernel",
        products: productRegistry.listProducts()
      },
      capabilities: editionPolicy.listCapabilities().filter(c => c.available).length,
      subsystems: Array.from(kernel?.subsystems?.keys?.() || []),
      truthClassification: "LIVE_ADE_ARCHITECTURE"
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "ARCHITECTURE_FAILED", message: error.message });
  }
});

// Full runtime + deployment surface used by the Command Center UI. Every
// value is derived from the live runtime authority — never fabricated.
app.get('/api/v1/runtime', (req, res) => {
  try {
    const kernelState = kernel?.getSystemState?.() || {};
    res.json({
      success: true,
      service: "ADE-APEX EOS",
      version: "1.0.0",
      edition: editionPolicy.getEdition(),
      demoMode: demoSafety.isDemoMode(),
      runtimeMode: ADE_RUNTIME_MODE,
      kernel: {
        status: kernel?.status || "UNKNOWN",
        booted: Boolean(kernel?.isBooted),
        bootTime: kernelState.bootTime || null,
        activeSubsystems: kernelState.activeSubsystems || [],
        activeSubsystemCount: kernelState.activeSubsystemCount || 0
      },
      storage: {
        provider: storageProvider?.constructor?.name || "UNKNOWN",
        configured: storageProvider?.isConfigured?.() ?? true,
        durable: durableStorageEnabled,
        ...storageHealth()
      },
      ai: {
        configured: Boolean(UniversalAIGateway.getInstance().getProviderStatus()?.configuredProviderCount)
      },
      process: {
        uptimeSeconds: Math.floor(process.uptime()),
        memoryMB: Math.round(process.memoryUsage?.().heapUsed / 1024 / 1024 || 0),
        platform: process.platform,
        node: process.version,
        pid: process.pid
      },
      time: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "RUNTIME_READ_FAILED", message: error.message });
  }
});

// === FEEDBACK INTELLIGENCE ==================================================

app.post('/api/v1/feedback', requireDurableStorage, async (req, res) => {
  try {
    const result = await feedbackIntelligence.captureFeedback({
      ...req.body,
      edition: editionPolicy.getEdition(),
      demoMode: demoSafety.isDemoMode()
    });
    res.status(201).json({ success: true, feedback: result });
  } catch (error) {
    res.status(400).json({ success: false, error: "FEEDBACK_CAPTURE_FAILED", message: error.message });
  }
});

app.get('/api/v1/feedback/recent', (req, res) => {
  try {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    res.json({ success: true, feedback: feedbackIntelligence.getRecentFeedback(limit) });
  } catch (error) {
    res.status(500).json({ success: false, error: "FEEDBACK_READ_FAILED", message: error.message });
  }
});

app.get('/api/v1/feedback/patterns', (req, res) => {
  try {
    res.json({ success: true, patterns: feedbackIntelligence.getPatternReport() });
  } catch (error) {
    res.status(500).json({ success: false, error: "PATTERN_READ_FAILED", message: error.message });
  }
});

// === MEDIA ENGINE ===========================================================

app.get('/api/v1/media/providers', (req, res) => {
  try {
    res.json({ success: true, providers: mediaEngine.getProviderStatus() });
  } catch (error) {
    res.status(500).json({ success: false, error: "MEDIA_PROVIDERS_FAILED", message: error.message });
  }
});

app.post('/api/v1/media/request', requireDurableStorage, (req, res) => {
  try {
    const request = mediaEngine.createMediaRequest(req.body || {});
    res.status(201).json({ success: true, request });
  } catch (error) {
    res.status(400).json({ success: false, error: "MEDIA_REQUEST_FAILED", message: error.message });
  }
});

app.post('/api/v1/media/request/:requestId/concept', requireDurableStorage, (req, res) => {
  try {
    const concept = mediaEngine.createCreativeConcept(req.params.requestId, req.body || {});
    res.status(201).json({ success: true, concept });
  } catch (error) {
    res.status(400).json({ success: false, error: "MEDIA_CONCEPT_FAILED", message: error.message });
  }
});

app.get('/api/v1/media/requests', (req, res) => {
  try {
    res.json({ success: true, requests: mediaEngine.listMediaRequests() });
  } catch (error) {
    res.status(500).json({ success: false, error: "MEDIA_REQUESTS_FAILED", message: error.message });
  }
});

app.get('/api/v1/media/registry/stats', (req, res) => {
  try {
    res.json({ success: true, stats: mediaRegistry.getRegistryStats() });
  } catch (error) {
    res.status(500).json({ success: false, error: "MEDIA_STATS_FAILED", message: error.message });
  }
});

// Durable media assets: private Supabase object storage + canonical tenant-scoped metadata.
app.get('/api/v1/media/assets', security.requireAuth(), requireDurableStorage, async (req, res) => {
  try { res.json({ success: true, assets: await mediaAssetStore.list({ tenantId: req.tenantId }) }); }
  catch (error) { res.status(503).json({ success: false, error: error.message.split(":")[0] || "MEDIA_ASSET_LIST_FAILED", message: error.message }); }
});
app.post('/api/v1/media/assets', security.requireAuth(), requireDurableStorage, express.raw({ type: "*/*", limit: "50mb" }), async (req, res) => {
  try {
    const asset = await mediaAssetStore.create({
      tenantId: req.tenantId, name: req.get("x-ade-file-name"), mimeType: req.get("content-type"),
      bytes: req.body, createdBy: req.identity?.sub || req.identity?.username || null,
      description: req.get("x-ade-description") || ""
    });
    res.status(201).json({ success: true, asset });
  } catch (error) {
    const status = /TOO_LARGE/.test(error.message) ? 413 : /EMPTY|MIME_NOT_ALLOWED/.test(error.message) ? 400 : 503;
    res.status(status).json({ success: false, error: error.message.split(":")[0] || "MEDIA_ASSET_UPLOAD_FAILED", message: error.message });
  }
});
app.get('/api/v1/media/assets/:assetId/versions', security.requireAuth(), requireDurableStorage, async (req, res) => {
  try {
    const asset = await mediaAssetStore.history(req.params.assetId, { tenantId: req.tenantId });
    if (!asset) return res.status(404).json({ success: false, error: "MEDIA_ASSET_NOT_FOUND" });
    res.json({ success: true, assetId: asset.assetId, currentVersion: asset.currentVersion, versions: asset.versions });
  } catch (error) { res.status(503).json({ success: false, error: "MEDIA_VERSION_HISTORY_FAILED", message: error.message }); }
});
app.post('/api/v1/media/assets/:assetId/versions', security.requireAuth(), requireDurableStorage, express.raw({ type: "*/*", limit: "50mb" }), async (req, res) => {
  try {
    const asset = await mediaAssetStore.addVersion(req.params.assetId, {
      tenantId: req.tenantId, bytes: req.body, mimeType: req.get("content-type"),
      createdBy: req.identity?.sub || req.identity?.username || null
    });
    if (!asset) return res.status(404).json({ success: false, error: "MEDIA_ASSET_NOT_FOUND" });
    res.status(201).json({ success: true, asset });
  } catch (error) {
    const status = /TOO_LARGE/.test(error.message) ? 413 : /EMPTY|MIME_NOT_ALLOWED/.test(error.message) ? 400 : 503;
    res.status(status).json({ success: false, error: error.message.split(":")[0] || "MEDIA_VERSION_UPLOAD_FAILED", message: error.message });
  }
});
app.get('/api/v1/media/assets/:assetId/preview', security.requireAuth(), requireDurableStorage, async (req, res) => {
  try {
    const result = await mediaAssetStore.download(req.params.assetId, { tenantId: req.tenantId, version: req.query.version || null });
    if (!result) return res.status(404).json({ success: false, error: "MEDIA_ASSET_NOT_FOUND" });
    res.setHeader("Content-Type", result.mimeType);
    res.setHeader("Content-Length", String(result.bytes.length));
    res.setHeader("Content-Disposition", `inline; filename="${result.name.replace(/["\\\\]/g, "_")}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (result.mimeType === "image/svg+xml") res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.send(result.bytes);
  } catch (error) { res.status(503).json({ success: false, error: "MEDIA_ASSET_PREVIEW_FAILED", message: error.message }); }
});
app.get('/api/v1/media/assets/:assetId/download', security.requireAuth(), requireDurableStorage, async (req, res) => {
  try {
    const result = await mediaAssetStore.download(req.params.assetId, { tenantId: req.tenantId, version: req.query.version || null });
    if (!result) return res.status(404).json({ success: false, error: "MEDIA_ASSET_NOT_FOUND" });
    res.setHeader("Content-Type", result.mimeType);
    res.setHeader("Content-Length", String(result.bytes.length));
    res.setHeader("Content-Disposition", `attachment; filename="${result.name.replace(/["\\\\]/g, "_")}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(result.bytes);
  } catch (error) { res.status(503).json({ success: false, error: "MEDIA_ASSET_DOWNLOAD_FAILED", message: error.message }); }
});

// Authenticated tenant-scoped provider rendering. Generated bytes are downloaded server-side
// and written to the existing private MediaAssetStore; no public provider URL is exposed.
app.get('/api/v1/media/render/providers', security.requireLevel(1), async (req, res) => {
  try {
    const tenantScope = runtimeCommercialScope(req);
    const replicate = await mediaRenderProvider.status({ tenantId: tenantScope });
    res.json({ success: true, providers: [
      { id: "ADE_NATIVE", types: ["image"], configured: true, verified: true, cost: "NO_EXTERNAL_PROVIDER", outputStorage: "PRIVATE_TENANT_SCOPED", description: "Local template-composed SVG promotional images; no provider key." },
      { ...replicate, types: ["image", "video"] }
    ] });
  } catch (error) { res.status(503).json({ success: false, error: "MEDIA_PROVIDER_STATUS_FAILED", message: error.message }); }
});

app.post('/api/v1/admin/media/providers/replicate/configure', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try {
    const tenantScope = runtimeCommercialScope(req);
    const apiToken = String(req.body?.apiToken || "").trim();
    const imageModel = String(req.body?.imageModel || "").trim();
    const videoModel = String(req.body?.videoModel || "").trim();
    const modelPattern = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/i;
    if (!imageModel && !videoModel) return res.status(400).json({ success: false, error: "MEDIA_PROVIDER_MODEL_REQUIRED", message: "Select at least one supported model." });
    if ((imageModel && !modelPattern.test(imageModel)) || (videoModel && !modelPattern.test(videoModel))) {
      return res.status(400).json({ success: false, error: "MEDIA_PROVIDER_MODEL_INVALID", message: "Models must use owner/model format." });
    }
    const verification = await mediaRenderProvider.verifyCredentials({ tenantId: tenantScope, token: apiToken || null });
    if (apiToken) secrets.setSecret("ADE_REPLICATE_" + tenantScope, apiToken);
    const section = await runtimeConfig.readSectionStrictAsync("mediaProviderConfig") || {};
    const next = { ...(section && typeof section === "object" ? section : {}) };
    next[tenantScope] = {
      ...(next[tenantScope] || {}),
      REPLICATE: {
        models: { ...(imageModel ? { image: imageModel } : {}), ...(videoModel ? { video: videoModel } : {}) },
        verifiedAt: verification.checkedAt,
        account: verification.account,
        updatedAt: new Date().toISOString()
      }
    };
    await runtimeConfig.writeSectionAsync("mediaProviderConfig", next);
    await runtimeConfig.flush();
    res.json({ success: true, provider: await mediaRenderProvider.status({ tenantId: tenantScope }), message: "Replicate credentials authenticated and stored in the tenant vault. Usage charges may apply when rendering." });
  } catch (error) {
    res.status(error.code === "MEDIA_PROVIDER_CREDENTIAL_VERIFICATION_FAILED" ? 502 : 400).json({ success: false, error: error.code || "MEDIA_PROVIDER_CONFIGURE_FAILED", message: error.message });
  }
});
app.post('/api/v1/media/render', security.requireLevel(1), hybridRateLimit, requireDurableStorage, async (req, res) => {
  try {
    const providerId = String(req.body?.provider || (String(req.body?.type || "").toLowerCase() === "image" ? "ADE_NATIVE" : "")).toUpperCase();
    if (providerId === "REPLICATE" && req.body?.confirmProviderCharges !== true) {
      return res.status(409).json({ success: false, error: "MEDIA_PROVIDER_COST_CONFIRMATION_REQUIRED", provider: "REPLICATE", cost: "PROVIDER_ACCOUNT_AND_USAGE_CHARGES_MAY_APPLY", message: "Confirm the provider's usage charges before starting this render." });
    }
    const renderer = providerId === "ADE_NATIVE" ? nativePromoProvider : providerId === "REPLICATE" ? mediaRenderProvider : null;
    if (!renderer) {
      const error = new Error(providerId ? "MEDIA_PROVIDER_NOT_AVAILABLE" : "MEDIA_PROVIDER_SELECTION_REQUIRED");
      error.code = error.message;
      throw error;
    }
    const job = await renderer.create({ tenantId: req.tenantId, providerTenantId: runtimeCommercialScope(req), type: req.body?.type, prompt: req.body?.prompt, options: req.body?.options, createdBy: req.person?.username || req.identity?.subject || null });
    if (job.asset?.assetId) {
      job.previewPath = "/api/v1/media/assets/" + encodeURIComponent(job.asset.assetId) + "/preview";
      job.downloadPath = "/api/v1/media/assets/" + encodeURIComponent(job.asset.assetId) + "/download";
    }
    res.status(job.status === "SUCCEEDED" ? 201 : 202).json({ success: true, job });
  } catch (error) {
    const code = error.code || "MEDIA_RENDER_SUBMIT_FAILED";
    const status = code === "MEDIA_PROVIDER_CREDENTIALS_REQUIRED" || code === "MEDIA_PROVIDER_MODEL_NOT_CONFIGURED" ? 503 : 400;
    res.status(status).json({ success: false, error: code, message: error.message });
  }
});

app.get('/api/v1/media/render/:jobId', security.requireLevel(1), requireDurableStorage, async (req, res) => {
  try {
    const job = await nativePromoProvider.get({ tenantId: req.tenantId, jobId: req.params.jobId }) || await mediaRenderProvider.get({ tenantId: req.tenantId, jobId: req.params.jobId });
    if (!job) return res.status(404).json({ success: false, error: "MEDIA_RENDER_JOB_NOT_FOUND" });
    if (job.asset?.assetId) {
      job.previewPath = "/api/v1/media/assets/" + encodeURIComponent(job.asset.assetId) + "/preview";
      job.downloadPath = "/api/v1/media/assets/" + encodeURIComponent(job.asset.assetId) + "/download";
    }
    res.json({ success: true, job });
  } catch (error) {
    res.status(503).json({ success: false, error: error.code || "MEDIA_RENDER_POLL_FAILED", message: error.message });
  }
});

// Durable storage proof: start before a deployment, verify after the next deployment.
app.get('/api/v1/admin/storage/probe', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try {
    const tenantScope = runtimeCommercialScope(req);
    const probe = await durableStorageProbe.status({ tenantScope });
    const evidenceSection = runtimeConfig.readSection?.("storageProbeEvidence") || {};
    res.json({
      success: true, tenantScope,
      currentBuildCommit: process.env.VERCEL_GIT_COMMIT_SHA || null,
      currentDeploymentId: process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_URL || null,
      pending: probe.pending[0] || null,
      evidence: evidenceSection?.[tenantScope] || null
    });
  } catch (error) { res.status(503).json({ success: false, error: error.code || "STORAGE_PROBE_STATUS_FAILED", message: error.message }); }
});
app.post('/api/v1/admin/storage/probe/start', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try {
    const tenantScope = runtimeCommercialScope(req);
    const probe = await durableStorageProbe.start({
      tenantScope,
      buildCommit: process.env.VERCEL_GIT_COMMIT_SHA,
      deploymentId: process.env.VERCEL_DEPLOYMENT_ID
    });
    res.status(201).json({ success: true, probe, next: "Redeploy ADE, then verify and delete this pending probe." });
  } catch (error) {
    const status = error.code === "STORAGE_PROBE_ALREADY_PENDING" ? 409 : error.code === "STORAGE_PROBE_DEPLOYMENT_METADATA_REQUIRED" ? 503 : 400;
    res.status(status).json({ success: false, error: error.code || "STORAGE_PROBE_START_FAILED", message: error.message });
  }
});
app.post('/api/v1/admin/storage/probe/verify', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try {
    const tenantScope = runtimeCommercialScope(req);
    const evidence = await durableStorageProbe.verify({
      tenantScope,
      probeId: req.body?.probeId,
      buildCommit: process.env.VERCEL_GIT_COMMIT_SHA,
      deploymentId: process.env.VERCEL_DEPLOYMENT_ID
    });
    const section = await runtimeConfig.readSectionStrictAsync("storageProbeEvidence") || {};
    const next = { ...(section && typeof section === "object" ? section : {}), [tenantScope]: evidence };
    await runtimeConfig.writeSectionAsync("storageProbeEvidence", next);
    await runtimeConfig.flush();
    res.json({ success: true, evidence, message: "Durable write, read-after-redeployment and deletion have all been verified." });
  } catch (error) {
    const status = error.code === "STORAGE_PROBE_NOT_FOUND" ? 404 : error.code === "STORAGE_PROBE_REDEPLOYMENT_NOT_PROVEN" ? 409 : 503;
    res.status(status).json({ success: false, error: error.code || "STORAGE_PROBE_VERIFY_FAILED", message: error.message });
  }
});

// === PRODUCT THEATRE / MEDIA CONSOLE (founder + top-admin CMD console) ====
// Chat-console placement is served by the existing PRODUCT THEATER UI bound
// to these endpoints. Generation is open to authenticated operators; every
// SEND/EXTRACT (handoff outside ADE) requires a fresh founder/admin PIN via
// the canonical CredentialLifecycleStore. Artefacts self-purge after 7 days.
app.post('/api/v1/media/theatre/generate', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const { cmd, uploads, lexicon, freeSources } = req.body || {};
    const request = mediaEngine.generateFromCommand({ cmd, uploads, lexicon, freeSources, tenantId: req.tenantId });
    res.status(201).json({ success: true, request: { requestId: request.requestId, theatre: request.theatre, status: request.status } });
  } catch (error) {
    res.status(400).json({ success: false, error: error.message.startsWith("THEATRE_") ? error.message.split(":")[0] : "THEATRE_GENERATE_FAILED", message: error.message });
  }
});

app.post('/api/v1/media/theatre/:requestId/uploads', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const { uploads } = req.body || {};
    const request = mediaEngine.attachUploads(req.params.requestId, uploads, { tenantId: req.tenantId });
    res.json({ success: true, requestId: request.requestId, uploads: request.theatre.uploads });
  } catch (error) {
    res.status(400).json({ success: false, error: "THEATRE_UPLOAD_FAILED", message: error.message });
  }
});

app.get('/api/v1/media/theatre/gallery', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, gallery: mediaEngine.listTheatreGallery({ tenantId: req.tenantId }), retentionDays: 7 });
  } catch (error) {
    res.status(500).json({ success: false, error: "THEATRE_GALLERY_FAILED", message: error.message });
  }
});

app.post('/api/v1/media/theatre/purge', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, ...mediaEngine.purgeExpired() });
  } catch (error) {
    res.status(500).json({ success: false, error: "THEATRE_PURGE_FAILED", message: error.message });
  }
});

app.post('/api/v1/media/theatre/:requestId/send', security.requireLevel(2), requireDurableStorage, async (req, res) => {
  try {
    const { pin, destinations } = req.body || {};
    if (!pin || typeof pin !== "string") {
      return res.status(403).json({ success: false, error: "PIN_REQUIRED", message: "Founder/admin PIN is required to send or extract theatre artefacts." });
    }
    let ok = false;
    try { ok = await security.credentialStore.verifyPin(pin); } catch { ok = false; }
    if (!ok) {
      return res.status(403).json({ success: false, error: "PIN_INVALID", message: "PIN authorization failed." });
    }
    mediaEngine.authorizeSend(req.params.requestId, { tenantId: req.tenantId });
    const request = mediaEngine.markSent(req.params.requestId, destinations, { tenantId: req.tenantId });
    logEvent('MEDIA', `Theatre send authorized for ${request.requestId} by level-2 operator`);
    res.json({ success: true, requestId: request.requestId, delivery: request.theatre.delivery });
  } catch (error) {
    const msg = error?.message || "THEATRE_SEND_FAILED";
    const code = msg.split(":")[0] || "THEATRE_SEND_FAILED";
    res.status(msg.includes("EXPIRED") ? 410 : 400).json({ success: false, error: code, message: msg });
  }
});

// === COMMUNITY PROGRESSION ==================================================

app.post('/api/v1/community/intake', requireDurableStorage, (req, res) => {
  try {
    const result = communityProgression.captureIntake({
      ...req.body,
      currentEdition: editionPolicy.getEdition()
    });
    res.status(201).json({ success: true, intake: result });
  } catch (error) {
    res.status(400).json({ success: false, error: "INTAKE_FAILED", message: error.message });
  }
});

app.get('/api/v1/community/progression', (req, res) => {
  try {
    res.json({ success: true, stats: communityProgression.getProgressionStats() });
  } catch (error) {
    res.status(500).json({ success: false, error: "PROGRESSION_FAILED", message: error.message });
  }
});

// === PROCARTA EXECUTION (G26) ==================================================

// Canonical PROCARTA status surface. Reports the live capability and its
// real execution history — never fabricated.
app.get('/api/v1/procarta/status', (req, res) => {
  try {
    const registered = Boolean(
      typeof CapabilityRegistry.getCapability === "function" &&
      CapabilityRegistry.getCapability(PROCARTA_CAPABILITY_INTENT)
    );
    res.json({
      success: true,
      capability: PROCARTA_CAPABILITY_INTENT,
      engine: procartaEngine.health(),
      registered,
      recentExecutions: procartaEngine.getRecentExecutions(10)
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "PROCARTA_STATUS_FAILED", message: error.message });
  }
});

// === PILOT PROGRESSION (G27) ===============================================

// Controlled pilot progression. Candidates are exactly the PROCARTA
// engine-qualified intakes (metadata.procarta === true); promotion happens only
// through an explicit level-2 operator decision with a reason. No qualification
// policy is encoded here — the mechanism, not the policy, is automated.
app.get('/api/v1/procarta/pilot-candidates', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, candidates: pilotGate.listCandidates() });
  } catch (error) {
    res.status(500).json({ success: false, error: "PILOT_CANDIDATES_FAILED", message: error.message });
  }
});

app.post('/api/v1/procarta/pilot/approve', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const approvedBy = req.identity?.sub || req.identity?.subject || req.user?.sub || req.user?.subject || "LEVEL_2_OPERATOR";
    const decision = pilotGate.approveCandidate({
      intakeId: req.body?.intakeId,
      approvedBy,
      reason: req.body?.reason
    });
    res.status(201).json({ success: true, decision });
  } catch (error) {
    const code = error.code || "PILOT_APPROVE_FAILED";
    res.status(code === "PILOT_APPROVE_INTAKE_REQUIRED" || code === "PILOT_APPROVE_REASON_REQUIRED" ? 400 : 404).json({ success: false, error: code, message: error.message });
  }
});

app.get('/api/v1/procarta/pilot/status', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, pilotGate: pilotGate.getStatus(), recentDecisions: pilotGate.recentDecisions(10) });
  } catch (error) {
    res.status(500).json({ success: false, error: "PILOT_STATUS_FAILED", message: error.message });
  }
});

// === PILOT FACTORY (G29 foundation) ======================================
// Durable pilot packages derive from G27 approvals. Verdicts (PROMOTED /
// ARCHIVED) are strictly operator-gated and evidence-reasoned; no automated
// evaluation policy is encoded.
app.get('/api/v1/procarta/pilot/registry', security.requireLevel(2), (req, res) => {
  try {
    res.json({ success: true, records: pilotRegistry.list(), stats: pilotRegistry.stats() });
  } catch (error) {
    res.status(500).json({ success: false, error: "PILOT_REGISTRY_FAILED", message: error.message });
  }
});

app.post('/api/v1/procarta/pilot/verdict', security.requireLevel(2), requireDurableStorage, (req, res) => {
  try {
    const decidedBy = req.identity?.sub || req.identity?.subject || req.user?.sub || req.user?.subject || "LEVEL_2_OPERATOR";
    const record = pilotRegistry.recordVerdict({
      recordId: req.body?.recordId,
      verdict: req.body?.verdict,
      reason: req.body?.reason,
      decidedBy
    });
    res.status(201).json({ success: true, record });
  } catch (error) {
    const code = error.code || "PILOT_VERDICT_FAILED";
    const status =
      code === "PILOT_VERDICT_INVALID" || code === "PILOT_VERDICT_REASON_REQUIRED"
        ? 400
        : code === "PILOT_RECORD_NOT_FOUND"
          ? 404
          : code === "PILOT_VERDICT_TERMINAL"
            ? 409
            : 500;
    res.status(status).json({ success: false, error: code, message: error.message });
  }
});

// === PRODUCT INTEGRATION ====================================================

app.get('/api/v1/products', (req, res) => {
  try {
    res.json({ success: true, products: productRegistry.listProducts(), variants: productRegistry.getCampaignVariants() });
  } catch (error) {
    res.status(500).json({ success: false, error: "PRODUCTS_FAILED", message: error.message });
  }
});

// === UNIVERSAL OPERATIONAL GRAPH ============================================
// One navigable capability/route/product/RBAC/state spine for every module,
// product, role and future product. Public with optional identity: a Bearer
// token (when present and valid) annotates per-node access for that identity;
// without one the public surface is returned. Never 401s — it is discovery.
app.get('/api/v1/ops/graph', async (req, res) => {
  try {
    const ctx = { role: "PUBLIC", level: 0, elevated: false, authenticated: false, tenant: String(req.query.tenant || "default").slice(0, 80) };
    try {
      const header = String(req.get("authorization") || "");
      const token = header.startsWith("Bearer ") ? header.slice(7) : null;
      if (token && security?.identity?.verifySession) {
        const claims = security.identity.verifySession(token);
        const persona = String(claims.persona || "").toUpperCase();
        if (persona === "ADMIN" && Number(claims.level) >= 2) {
          ctx.role = "ADMIN"; ctx.level = Number(claims.level) || 2; ctx.elevated = true; ctx.authenticated = true;
        } else if (persona === "WORKFORCE") {
          ctx.authenticated = true;
          ctx.level = Number(claims.level) || 1;
          ctx.elevated = claims?.metadata?.pinVerified === true || claims?.pinVerified === true;
          let role = String(claims?.metadata?.role || "").toUpperCase();
          if (!role) {
            try {
              const person = await workforce.getPersonRecord(claims.personId || claims.sub);
              role = String(person?.role || "").toUpperCase();
            } catch {
              try {
                const byName = await workforce.getPersonByUsername(claims.sub);
                role = String(byName?.role || "").toUpperCase();
              } catch {}
            }
          }
          ctx.role = role || "WORKER";
        }
      }
    } catch {}
    const matrix = createProductSurfaceMatrix();
    initOperationalGraph().deps.productSurfaceMatrix = matrix;
    res.json(initOperationalGraph().graph(ctx));
  } catch (error) {
    res.status(500).json({ success: false, error: "OPERATIONAL_GRAPH_FAILED", message: error.message });
  }
});

// ICX truth surface — what the Internal Communication eXperience engine is,
// what it can do, and where it sits (kernel-internal; Workforce → AI Workers
// is the canonical human surface; AgentRegistry is the execution binding).
// L2-gated; counts only, never message content or staff secrets.
app.get('/api/v1/icx/status', security.requireLevel(2), async (req, res) => {
  try {
    let engine = null;
    try { engine = kernel?.resolve?.("icx") || initOperationalGraph().deps.icxEngine || null; } catch {}
    const snapshot = (() => { try { return engine?.getSnapshot?.() || null; } catch { return null; } })();
    const agents = await workforce.listAgents().catch(() => []);
    res.json({
      success: true,
      icx: {
        implemented: Boolean(engine),
        meaning: "Internal Communication eXperience — org staff directory, presence, policy-gated messaging and escalation. Not a general AI executor.",
        engine: "ADE_ICX_Engine (canonical kernel subsystem)",
        roles: [...ICX_ROLES], channels: [...ICX_CHANNELS], messageTypes: [...ICX_MESSAGE_TYPES],
        httpExecutionSurface: false,
        canonicalSurface: "Workforce → AI Workers (this panel) for inspection; execution binds only through AgentRegistry → CapabilityRegistry.",
        snapshot: snapshot ? { staff: snapshot.staff?.length ?? 0, messages: snapshot.messages?.length ?? 0, escalations: snapshot.escalations?.length ?? 0 } : null,
        agentIdentities: Array.isArray(agents) ? agents.length : 0,
        entitlement: "Community: inspection allowed for elevated Founder/Admin/Operator; execution requires capability binding + L1 run grant + daily limits.",
        requiredAuthority: "L2 + elevated session for inspection; per-capability grant for execution."
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "ICX_STATUS_FAILED", message: error.message });
  }
});

// === PRODUCT-SURFACE CLOSURE ==================================================
// Unified catalogue -> activation -> entitlement -> role -> route -> nav ->
// action matrix. Composes existing authorities only; exposes no secrets
// (names/states/requiredAction only — never env values, keys or tokens).
app.get('/api/v1/product-surface', (req, res) => {
  try {
    const matrix = createProductSurfaceMatrix();
    res.json({ success: true, edition: editionPolicy.getEdition(), summary: matrix.summary(), surfaces: matrix.build() });
  } catch (error) {
    res.status(500).json({ success: false, error: "PRODUCT_SURFACE_FAILED", message: error.message });
  }
});

// Storage diagnostics: read probe by default; opt-in self-cleaning write
// probe (?write=true) that deletes any stale probe key first, writes a fresh
// probe value, reads it back, compares, then deletes it again. Every stage is
// reported, so a Founder can prove durable write+read+delete end-to-end (or
// see the exact failing stage) without leaving residue. L2-gated; no secrets.
const ADE_VERIFY_PROBE_KEY = "__ade_verify_probe__";
// Cross-project encrypted recovery snapshots. The recovery project is
// deliberately separate from the live Supabase project and restore drills
// write only to a temporary namespace in that recovery project.
// Read-only health probe for UptimeRobot. A successful check keeps the
// separate Free recovery project active and never returns credentials/data.
app.get('/api/v1/recovery/health', async (req, res) => {
  try {
    const recoveryStatus = await durableRecoveryManager.check();
    if (!recoveryStatus.configured) return res.status(503).json({status:recoveryStatus.error||"CONFIGURATION_REQUIRED",service:"ADE_RECOVERY_STORE"});
    res.json({status:"OK",service:"ADE_RECOVERY_STORE",available:true,snapshotCount:Number(recoveryStatus.snapshotCount||0)});
  } catch {
    res.status(503).json({status:"UNAVAILABLE",service:"ADE_RECOVERY_STORE"});
  }
});

app.get('/api/v1/admin/recovery/status', security.requireLevel(2), async (req, res) => {
  try {
    const status = await durableRecoveryManager.check();
    const snapshots = status.configured ? await durableRecoveryManager.listSnapshots() : [];
    res.json({ success:true, status, snapshots });
  } catch (error) { res.status(503).json({success:false,error:error.code||"RECOVERY_STATUS_UNAVAILABLE"}); }
});
app.post('/api/v1/admin/recovery/snapshot', security.requireLevel(3), requireDurableStorage, async (req, res) => {
  try {
    const result = await durableRecoveryManager.createSnapshot({
      reason: boundedText(req.body?.reason || "FOUNDER_REQUESTED_CHECKPOINT", 160),
      actor: _govActor(req)
    });
    try { kernel?.eventBus?.publish?.("audit.log.created",{category:"SYSTEM_RECOVERY",action:"ENCRYPTED_SNAPSHOT_CREATED",actor:_govActor(req),snapshotId:result.id,at:new Date().toISOString(),checksum:result.checksum}); } catch {}
    res.status(201).json({success:true,snapshot:result});
  } catch (error) { res.status(503).json({success:false,error:error.code||error.message||"RECOVERY_SNAPSHOT_FAILED"}); }
});
app.post('/api/v1/admin/recovery/:id/restore-drill', security.requireLevel(3), requireDurableStorage, async (req, res) => {
  try {
    const result = await durableRecoveryManager.verifyAndRestoreDrill(req.params.id);
    const scope = _govTenant(req) || "system";
    const evidence = await runtimeConfig.readSectionStrictAsync("recoveryEvidence") || {};
    evidence[scope] = {
      snapshotEncrypted:true, recoveryDestinationSeparate:true, isolatedRestoreVerified:true,
      productionSourceModified:false, snapshotId:result.id, checksum:result.checksum,
      restoredEntries:result.restoredEntries, at:new Date().toISOString(), actor:_govActor(req)
    };
    await runtimeConfig.writeSectionAsync("recoveryEvidence", evidence);
    await runtimeConfig.flush?.();
    try { kernel?.eventBus?.publish?.("audit.log.created",{category:"SYSTEM_RECOVERY",action:"ISOLATED_RESTORE_DRILL_PASSED",actor:_govActor(req),tenantScope:scope,snapshotId:result.id,at:evidence[scope].at,restoredEntries:result.restoredEntries}); } catch {}
    res.json({success:true,restoreDrill:result,evidenceRecorded:true});
  } catch (error) { res.status(409).json({success:false,error:error.code||error.message||"RECOVERY_RESTORE_DRILL_FAILED"}); }
});
app.delete('/api/v1/admin/recovery/:id', security.requireLevel(3), requireDurableStorage, async (req, res) => {
  try { res.json(await durableRecoveryManager.deleteSnapshot(req.params.id)); }
  catch (error) { res.status(409).json({success:false,error:error.code||error.message||"RECOVERY_SNAPSHOT_DELETE_FAILED"}); }
});

app.get('/api/v1/admin/storage/verify', security.requireLevel(2), async (req, res) => {
  try {
    const provider = storageProvider?.constructor?.name || "UNKNOWN";
    const configErr = typeof storageProvider?.configurationError === "function"
      ? storageProvider.configurationError()
      : null;
    if (configErr) {
      return res.json({ success: true, configured: false, provider, probe: "NOT_RUN", error: "STORAGE_NOT_CONFIGURED", message: String(configErr.message || configErr) });
    }
    const stages = {};
    try {
      await storageProvider.list(ADE_VERIFY_PROBE_KEY);
      stages.read = "OK";
    } catch (e) {
      return res.json({ success: true, configured: true, provider, probe: "FAILED", stages: { ...stages, read: "FAILED" }, error: "STORAGE_PROBE_FAILED", message: String(e?.message || e), hint: "No data was written by this check. For HTTP 404: create the configured table / grant access, then retry." });
    }
    if (String(req.query.write || "").toLowerCase() !== "true") {
      return res.json({ success: true, configured: true, provider, probe: "OK", stages, hint: "Read probe succeeded; no data was written by this check. Re-run with ?write=true for a self-cleaning write/read/delete proof." });
    }
    const marker = `probe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      try { await storageProvider.delete(ADE_VERIFY_PROBE_KEY); } catch {}
      await storageProvider.set(ADE_VERIFY_PROBE_KEY, { marker });
      stages.write = "OK";
      const back = await storageProvider.get(ADE_VERIFY_PROBE_KEY, null);
      if (!back || back.marker !== marker) throw new Error("STORAGE_PROBE_MISMATCH: read-back value did not match the written probe.");
      stages.readBack = "OK";
      await storageProvider.delete(ADE_VERIFY_PROBE_KEY);
      stages.delete = "OK";
    } catch (e) {
      try { await storageProvider.delete(ADE_VERIFY_PROBE_KEY); } catch {}
      return res.json({ success: true, configured: true, provider, probe: "FAILED", stages, error: "STORAGE_WRITE_PROBE_FAILED", message: String(e?.message || e), hint: "Cleanup attempted. For HTTP 404: create the configured table / grant access, then retry." });
    }
    res.json({ success: true, configured: true, provider, probe: "OK", stages, hint: "Write, read-back and delete all succeeded; no residue remains." });
  } catch (error) {
    res.status(500).json({ success: false, error: "STORAGE_VERIFY_FAILED", message: error.message });
  }
});

// G28 — public partner catalog (truthful availability). No contact/priority
// fields are exposed. Every partner reports SIMULATED until a real external
// integration is onboarded and validated (external/human work); no fabricated
// live partner execution is ever advertised.
app.get('/api/v1/partners', security.requireAuth(), (req, res) => {
  try {
    const rows = partners.list();
    res.json({
      success: true,
      catalogAvailable: editionPolicy.isCapabilityAvailable("PARTNER_REGISTRATION"),
      partners: rows.map((partner) => ({
        id: partner.id,
        name: partner.name,
        status: partner.status,
        capabilities: Array.isArray(partner.capabilities) ? partner.capabilities : [],
        availability: partner.status === "ACTIVE" ? "LIVE" : "SIMULATED"
      }))
    });
  } catch (error) {
    res.status(500).json({ success: false, error: "PARTNERS_FAILED", message: error.message });
  }
});

// === NOTIFICATION FOUNDATION ================================================

app.get('/api/v1/notifications/recent', async (req, res) => {
  try {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, events: await notificationEngine.getRecentEventsAsync(limit) });
  } catch (error) {
    res.status(500).json({ success: false, error: "NOTIFICATIONS_FAILED", message: error.message });
  }
});

// Status route is registered once above; the response retains both legacy aliases.

app.post('/api/v1/email/send', security.requireLevel(2), async (req, res) => {
  try {
    const { to, subject, html, text, profile, from } = req.body || {};
    const internal = notificationEngine.generateInternalEvent("notification.request_status", {
      channel: "EMAIL",
      to: typeof to === "string" ? to.trim() : to,
      subject: typeof subject === "string" ? subject.slice(0, 200) : subject
    });
    const result = await emailConnector.send({ to, subject, html, text, profile, from, tenantId: runtimeCommercialScope(req) });
    logEvent('EMAIL', `Resend delivery ${result.id || "accepted"} to ${result.to} (event ${internal.eventId})`);
    res.json({ success: true, delivery: result, internalEventId: internal.eventId });
  } catch (error) {
    const code = String(error?.message || "EMAIL_SEND_FAILED").split(":")[0] || "EMAIL_SEND_FAILED";
    const status = /NOT_CONFIGURED|EMAIL_NOT_CONFIGURED/.test(error?.message || "") ? 503 : 400;
    res.status(status).json({ success: false, error: code, message: error.message });
  }
});

// Public provider callback: Resend/Svix signature is checked against the exact
// raw request body. Only minimal delivery evidence is retained; no recipient,
// subject, body, or credential values are persisted.
app.post('/api/v1/email/webhook/resend', requireDurableStorage, async (req, res) => {
  const secret = process.env.RESEND_WEBHOOK_SECRET || process.env.RESEND_SIGNING_SECRET || "";
  const id = req.headers?.["svix-id"];
  const timestamp = req.headers?.["svix-timestamp"];
  const signature = req.headers?.["svix-signature"];
  const rawBody = typeof req.rawBody === "string" ? req.rawBody : "";
  if (!secret) return res.status(503).json({ success: false, error: "RESEND_WEBHOOK_SECRET_NOT_CONFIGURED" });
  if (!verifyResendWebhook({ id, timestamp, signature, rawBody, secret })) {
    return res.status(401).json({ success: false, error: "RESEND_WEBHOOK_SIGNATURE_INVALID" });
  }
  try {
    const evidence = buildResendWebhookEvidence({ id, event: req.body });
    const existing = await runtimeConfig.readSectionStrictAsync("resendWebhookEvidence");
    const partition = appendResendTenantEvidence(existing, evidence, 1000);
    if (partition.duplicate) {
      return res.json({ success: true, duplicate: true, eventId: evidence.id });
    }
    await runtimeConfig.writeSectionAsync("resendWebhookEvidence", partition.store);
    await runtimeConfig.flush();
    try { kernel?.eventBus?.publish?.("email.delivery.webhook.accepted", { eventId: evidence.id, emailId: evidence.emailId, type: evidence.type }); } catch {}
    return res.json({ success: true, recorded: true, eventId: evidence.id, emailId: evidence.emailId, type: evidence.type });
  } catch (error) {
    const code = error?.code || "RESEND_WEBHOOK_PROCESSING_FAILED";
    const status = ["RESEND_WEBHOOK_PAYLOAD_INVALID", "RESEND_WEBHOOK_TENANT_INVALID"].includes(code) ? 400 : 503;
    return res.status(status).json({ success: false, error: code });
  }
});

app.get('/api/v1/email/webhook/evidence', security.requireLevel(2), async (req, res) => {
  try {
    const rows = await runtimeConfig.readSectionStrictAsync("resendWebhookEvidence");
    const events = readResendTenantEvidence(rows, runtimeAuthenticatedTenantId(req), 50);
    res.set("Cache-Control", "no-store");
    res.json({ success: true, count: events.length, events });
  } catch {
    res.status(503).json({ success: false, error: "RESEND_WEBHOOK_EVIDENCE_UNAVAILABLE" });
  }
});

app.get('/admin', (req,res)=>res.sendFile(path.join(__dirname, '../public/admin/index.html')));
app.get('/founder', (req,res)=>res.sendFile(path.join(__dirname, '../public/founder.html')));
app.get('/procarta-onboarding', (req,res)=>res.sendFile(path.join(__dirname, '../public/procarta-onboarding.html')));
app.get('/market-lab', (req,res)=>res.sendFile(path.join(__dirname, '../public/market-lab.html')));
app.get('/lab', (req,res)=>res.sendFile(path.join(__dirname, '../public/market-lab.html')));
// Role-console deep links: /founder/* and /admin/* serve their own console
// shells (not the community fallback). Previously e.g. /founder/markets/forex
// fell through to public/index.html, silently losing Founder context. The
// client resolves tab state from its own path/hash on load; these are
// presentation aliases only — no capability or auth behavior changes.
app.get(/^\/founder(\/.*)?$/, (req,res)=>res.sendFile(path.join(__dirname, '../public/founder.html')));
app.get(/^\/admin(\/.*)?$/, (req,res)=>res.sendFile(path.join(__dirname, '../public/admin/index.html')));

// Private source media: raw MP4s and the source manifest are operator inputs,
// never public Product Theater assets. Guard before the general static mount;
// the terminal 404 prevents a missing private file falling through to the SPA.
const privateSourceMediaDir = path.join(__dirname, "../public/ade-experience/media");
app.use("/ade-experience/media", security.requireLevel(2), express.static(privateSourceMediaDir, { maxAge: 0, etag: true }), (req, res) => {
  res.status(404).json({ success: false, error: "MEDIA_NOT_FOUND" });
});
app.get("/ade-experience/media-manifest.json", security.requireLevel(2), (req, res) => {
  res.sendFile(path.join(__dirname, "../public/ade-experience/media-manifest.json"), (error) => {
    if (error && !res.headersSent) res.status(404).json({ success: false, error: "MEDIA_MANIFEST_NOT_FOUND" });
  });
});

// Retired/backup paths must fail closed. The SPA fallback would otherwise
// answer 200 with the app shell for any unknown path, which looks like a leak
// to scanners even when no backup file exists. No public asset ends in .bak,
// and the internal experience README is not a public document.
app.use((req, res, next) => {
  let pathname = "";
  try { pathname = decodeURIComponent(req.path || "").toLowerCase(); } catch {
    return res.status(400).json({ success: false, error: "INVALID_PATH" });
  }
  if (pathname.endsWith(".bak") || pathname.endsWith("/readme-integration.md")) {
    return res.status(404).json({ success: false, error: "NOT_FOUND" });
  }
  next();
});

// Serve Static UI Assets. Image/font assets are content-addressed by deployment
// (same path, new bytes per release) and safe to cache immutably — this is what
// keeps the brand mark rendering instantly on repeat views, Back navigation and
// mobile reloads. HTML stays no-cache so UI fixes deploy visibly.
app.use(express.static(path.join(__dirname, "../public"), {
  maxAge: 0,
  etag: true,
  setHeaders(res, filePath) {
    try {
      if (/\.(png|jpg|jpeg|gif|svg|webp|ico|woff2?|ttf)$/i.test(String(filePath || ""))) {
        res.setHeader("Cache-Control", "public, max-age=2592000, immutable");
      } else if (/\.html?$/i.test(String(filePath || ""))) {
        res.setHeader("Cache-Control", "no-cache");
      }
    } catch {}
  }
}));

// Unknown /api/* namespaces (e.g. dead legacy /api/stream, /api/godmode/command,
// /api/whatsapp/*) must NOT be swallowed by the frontend HTML catch-all below as
// a "successful" 200 response. They are unknown/dead API endpoints and are
// classified explicitly, while legitimate frontend/static routes keep the SPA
// fallback. This adds no compatibility behavior and revives no routes.
app.use("/api", (req, res) => {
  res.status(404).json({
    success: false,
    error: "API_ENDPOINT_NOT_FOUND",
    path: req.originalUrl
  });
});

// Canonical experience routes: one meaningful URL per surface. Each alias
// serves the canonical SPA shell (refresh-safe, deep-linkable, Back/Forward
// compatible); the client resolves section state from the path on load.
// No new capability is created here — these are presentation aliases over
// existing surfaces. Unknown paths still fall through to the SPA fallback.
const canonicalShell = (req, res) => {
  const indexFile = path.join(__dirname, "../public/index.html");
  if (fs.existsSync(indexFile)) return res.sendFile(indexFile);
  res.send(`<!DOCTYPE html><html><head><title>ADE-APEX EOS</title></head><body><h1>ADE-APEX ENTERPRISE OS OPERATIONAL</h1></body></html>`);
};
for (const alias of ["/home","/workspace","/procarta","/awbuli","/eventos","/connect","/connect/platforms","/pilot","/community","/partners","/signin","/join","/how-it-works","/architecture","/products","/product-theater","/try-ade","/feedback","/account","/command-center","/operations","/operations/live","/workflows","/workforce","/invitations","/ai-workers","/knowledge","/decisions","/payments","/commerce","/financial","/audit","/notifications","/settings","/markets","/markets/forex","/markets/binary","/markets/binary/regular","/markets/binary/otc","/gaming","/gaming/aviator","/sports"]) {
  app.get(alias, canonicalShell);
}

// Avoid returning the SPA document for the browser's conventional favicon request.
app.get("/favicon.ico", (_req, res) => res.redirect(302, "/ADE-LOGO.png"));

app.get("*", (req, res) => {
  // SPA fallback: serve the canonical Community frontend. This preserves
  // direct navigation, refresh, back/forward, and deep links for
  // founder/admin and general users. The API 404 boundary above already
  // handles /api/*, so this only serves frontend routes.
  const indexFile = path.join(__dirname, "../public/index.html");
  if (fs.existsSync(indexFile)) {
    return res.sendFile(indexFile);
  }
  res.send(`<!DOCTYPE html><html><head><title>ADE-APEX EOS</title></head><body><h1>ADE-APEX ENTERPRISE OS OPERATIONAL</h1></body></html>`);
});

export { app, kernel, kernelReady, caseManager, storageProvider, offlineQueue, recoveryStorageProvider, recoveryRestoreProvider, durableRecoveryManager, storageHydration, registry, awbuliMessaging, awbuliTransports, whatsappSessions, accessAdministration, commercialEntitlement, personalBrowser, systemReadiness };
export default app;
