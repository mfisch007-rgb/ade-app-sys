/**
 * ADE SYSTEM READINESS CENTRE
 *
 * One truthful readiness model for platform, commerce, messaging, trading,
 * gaming, browser/network, email, queues, security, deployment, backups and
 * monitoring. Every entry separates:
 *   configured  — requirements are present
 *   validated   — a genuine verification/live test has passed
 *   status      — the canonical readiness state
 *
 * This module never performs network calls, never reads secret values, and
 * never upgrades configuration into a live claim.
 */

import { detectAwbuliProviderConfiguration, AWBULI_PROVIDER_ID } from "../awbuli/AwbuliProviderActivation.js";
import { readResendTenantEvidence } from "../notification/ResendTenantEvidence.js";

export const READINESS_STATUS = Object.freeze({
  READY: "READY",
  AUTOMATIC: "AUTOMATICALLY CONFIGURING",
  WAITING_CREDENTIALS: "WAITING FOR CREDENTIALS",
  WAITING_OWNER: "WAITING FOR OWNER ACTION",
  WAITING_PROVIDER: "WAITING FOR PROVIDER APPROVAL",
  VERIFICATION_REQUIRED: "VERIFICATION REQUIRED",
  FAILED: "FAILED — ACTION AVAILABLE",
  OPTIONAL: "OPTIONAL",
  NOT_APPLICABLE: "NOT APPLICABLE",
  LIVE: "LIVE AND VERIFIED"
});

const STATUS_PRIORITY = [
  READINESS_STATUS.FAILED,
  READINESS_STATUS.WAITING_OWNER,
  READINESS_STATUS.WAITING_CREDENTIALS,
  READINESS_STATUS.WAITING_PROVIDER,
  READINESS_STATUS.VERIFICATION_REQUIRED,
  READINESS_STATUS.AUTOMATIC,
  READINESS_STATUS.READY
];

function safe(fn, fallback = null) {
  try {
    const value = fn();
    return value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
}

async function safeAsync(fn, fallback = null) {
  try {
    const value = await fn();
    return value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
}

function baseEntry(fields = {}) {
  return {
    id: "",
    category: "platform",
    label: "",
    whatItIs: "",
    whyItMatters: "",
    configured: false,
    validated: false,
    optional: false,
    mandatory: false,
    automaticallyConfigurable: false,
    externalActionRequired: false,
    ownerAction: null,
    autoResume: false,
    status: READINESS_STATUS.OPTIONAL,
    evidence: {},
    lastCheckedAt: null,
    ...fields
  };
}

function summarize(entries) {
  const mandatory = entries.filter((entry) => entry.mandatory);
  const counts = {};
  for (const entry of entries) counts[entry.status] = (counts[entry.status] || 0) + 1;
  let status = READINESS_STATUS.READY;
  for (const candidate of STATUS_PRIORITY) {
    if (mandatory.some((entry) => entry.status === candidate)) {
      status = candidate;
      break;
    }
  }
  const attention = mandatory.filter((entry) =>
    ![READINESS_STATUS.READY, READINESS_STATUS.LIVE].includes(entry.status)
  );
  return {
    status,
    ready: status === READINESS_STATUS.READY,
    mandatoryCount: mandatory.length,
    readyCount: mandatory.filter((entry) => entry.status === READINESS_STATUS.READY).length,
    liveVerifiedCount: entries.filter((entry) => entry.status === READINESS_STATUS.LIVE).length,
    attentionCount: attention.length,
    attention: attention.map((entry) => ({
      id: entry.id,
      label: entry.label,
      status: entry.status,
      ownerAction: entry.ownerAction
    })),
    counts
  };
}

function categoryOf(entries) {
  const categories = {};
  for (const entry of entries) {
    if (!categories[entry.category]) categories[entry.category] = [];
    categories[entry.category].push(entry);
  }
  return categories;
}

export class SystemReadinessCentre {
  constructor({
    env = process.env,
    editionPolicy = null,
    commercialEntitlement = null,
    providerGate = null,
    whatsappSessions = null,
    whatsappNumbers = null,
    awbuliMessaging = null,
    paymentService = null,
    emailConnector = null,
    emailEvidenceStore = null,
    venueRegistry = null,
    aviatorEngine = null,
    browser = null,
    mediaEngine = null,
    mediaAssetStore = null,
    eventBus = null,
    storageConfigured = false,
    storageProbeEvidenceStore = null,
    recoveryEvidenceStore = null,
    now = () => new Date().toISOString()
  } = {}) {
    this.env = env;
    this.editionPolicy = editionPolicy;
    this.commercialEntitlement = commercialEntitlement;
    this.providerGate = providerGate;
    this.whatsappSessions = whatsappSessions;
    this.whatsappNumbers = whatsappNumbers;
    this.awbuliMessaging = awbuliMessaging;
    this.paymentService = paymentService;
    this.emailConnector = emailConnector;
    this.emailEvidenceStore = emailEvidenceStore;
    this.venueRegistry = venueRegistry;
    this.aviatorEngine = aviatorEngine;
    this.browser = browser;
    this.mediaEngine = mediaEngine;
    this.mediaAssetStore = mediaAssetStore;
    this.eventBus = eventBus;
    this.storageConfigured = Boolean(storageConfigured);
    this.storageProbeEvidenceStore = storageProbeEvidenceStore;
    this.recoveryEvidenceStore = recoveryEvidenceStore;
    this.now = now;
  }

  _platformEntries(tenantScope) {
    const edition = safe(() => this.editionPolicy?.getEdition?.(), "UNKNOWN");
    const badge = safe(() => this.editionPolicy?.getEditionBadge?.(), null);
    const commit = String(this.env.VERCEL_GIT_COMMIT_SHA || this.env.ADE_COMMIT_SHA || "").trim() || null;
    const environment = String(this.env.VERCEL_ENV || this.env.NODE_ENV || "development").trim();
    const at = this.now();
    const production = environment === "production" || Boolean(this.env.VERCEL);
    const storageProvider = String(this.env.ADE_STORAGE_PROVIDER || "local").trim();
    const storageEvidenceSection = safe(() => this.storageProbeEvidenceStore?.readSection?.("storageProbeEvidence"), {});
    const storageEvidence = storageEvidenceSection?.[tenantScope] || null;
    const storageProbeVerified = Boolean(storageEvidence?.writeReadVerified && storageEvidence?.survivedDeployment && storageEvidence?.deleteVerified);
    const pinConfigured = Boolean(
      this.env.ADE_ADMIN_PIN_HASH ||
      this.env.ADE_ADMIN_CREDENTIAL_HASH ||
      this.env.ADE_ADMIN_RECOVERY_KEY_HASH
    );
    return [
      baseEntry({
        id: "platform.identity",
        category: "platform",
        label: "ADE platform identity",
        whatItIs: "Runtime edition, build and environment identity.",
        whyItMatters: "Owners must know exactly what is running before trusting readiness claims.",
        configured: true,
        validated: true,
        mandatory: true,
        status: READINESS_STATUS.READY,
        evidence: { edition, environment, commit, node: process.version },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "platform.edition",
        category: "platform",
        label: "Edition and capability policy",
        whatItIs: "Canonical EditionPolicy resolved for this deployment.",
        whyItMatters: "Capabilities, limits and upgrade paths must agree with the commercial matrix.",
        configured: true,
        validated: true,
        mandatory: true,
        status: READINESS_STATUS.READY,
        evidence: { edition, badge },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "platform.storage",
        category: "platform",
        label: "Durable storage",
        whatItIs: "Canonical storage provider for operational state.",
        whyItMatters: "Local ephemeral storage loses configuration and evidence on restart.",
        configured: this.storageConfigured,
        validated: this.storageConfigured && storageProbeVerified,
        mandatory: production,
        optional: !production,
        automaticallyConfigurable: false,
        externalActionRequired: !this.storageConfigured || !storageProbeVerified,
        ownerAction: !this.storageConfigured
          ? "Configure the durable storage provider, then use Admin → Settings → Durable storage proof."
          : storageProbeVerified
            ? null
            : storageEvidence?.writeReadVerified
              ? "Redeploy ADE, then use Admin → Settings → Verify & delete the pending durability probe."
              : "Use Admin → Settings → Start durability probe, redeploy ADE, then verify and delete the probe.",
        status: !this.storageConfigured
          ? production ? READINESS_STATUS.WAITING_OWNER : READINESS_STATUS.OPTIONAL
          : storageProbeVerified ? READINESS_STATUS.READY : READINESS_STATUS.VERIFICATION_REQUIRED,
        evidence: { provider: storageProvider, configured: this.storageConfigured, liveCrudVerified: Boolean(storageEvidence?.writeReadVerified), redeploymentPersistenceVerified: Boolean(storageEvidence?.survivedDeployment), deleteVerified: Boolean(storageEvidence?.deleteVerified), probe: storageEvidence },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "security.authentication",
        category: "security",
        label: "Owner authentication",
        whatItIs: "Admin credential hash used by the existing authentication boundary.",
        whyItMatters: "L2 owner actions (provider enablement, readiness, configuration) must be protected.",
        configured: pinConfigured,
        validated: false,
        mandatory: production,
        optional: !production,
        externalActionRequired: !pinConfigured,
        ownerAction: pinConfigured
          ? "Credential hash is present; complete a real authenticated session and protected-action authorization check."
          : "Set ADE_ADMIN_PIN_HASH (or the configured credential hash) server-side; never commit the value.",
        status: pinConfigured
          ? READINESS_STATUS.VERIFICATION_REQUIRED
          : production
            ? READINESS_STATUS.WAITING_OWNER
            : READINESS_STATUS.OPTIONAL,
        evidence: { credentialHashConfigured: pinConfigured, liveAuthenticationVerified: false, protectedAuthorizationVerified: false },
        lastCheckedAt: at
      })
    ];
  }

  _commerceEntries(tenantScope) {
    const snapshot = safe(() => this.commercialEntitlement?.snapshot?.({ tenantScope }), null);
    const tier = snapshot?.commercialTier || "UNKNOWN";
    const payment = safe(() =>
      this.paymentService?.availability?.({ tenantScope, customerTier: tier }) || null
    );
    const at = this.now();
    return [
      baseEntry({
        id: "commerce.entitlements",
        category: "commerce",
        label: "Commercial entitlements",
        whatItIs: "Edition floor, commercial tier, limits and capability gates.",
        whyItMatters: "Community messaging must be available without silently granting paid capabilities.",
        configured: Boolean(snapshot),
        validated: Boolean(snapshot),
        mandatory: true,
        status: snapshot ? READINESS_STATUS.READY : READINESS_STATUS.FAILED,
        ownerAction: snapshot ? null : "Inspect CommercialEntitlement boot wiring; entitlement authority is unavailable.",
        evidence: snapshot
          ? { edition: snapshot.edition, tier, gates: snapshot.gates, limits: snapshot.limits }
          : {},
        lastCheckedAt: at
      }),
      baseEntry({
        id: "commerce.payments",
        category: "commerce",
        label: "Payment provider",
        whatItIs: "Optional Paystack commercial payment seam.",
        whyItMatters: "Paid upgrades require a configured provider; Community use must not depend on it.",
        configured: Boolean(payment && payment.state && payment.state !== "DISABLED"),
        validated: false,
        optional: true,
        automaticallyConfigurable: false,
        externalActionRequired: true,
        ownerAction: payment?.showPayment
          ? "Complete a provider sandbox payment and verify the settlement callback."
          : "Optional. Configure Paystack only when paid upgrades are offered.",
        status: payment?.showPayment ? READINESS_STATUS.READY : READINESS_STATUS.OPTIONAL,
        evidence: payment ? { state: payment.state, showPayment: Boolean(payment.showPayment) } : {},
        lastCheckedAt: at
      })
    ];
  }

  async _messagingEntries(tenantScope) {
    const at = this.now();
    const configuration = detectAwbuliProviderConfiguration(this.env);
    const adapterStatus = await safeAsync(() => this.whatsappSessions?.configurationStatus?.(), null);
    const adapters = adapterStatus?.adapters || {};
    const business = adapters.BUSINESS_API || {};
    const mobile = adapters.MOBILE || {};
    const sessions = safe(() => this.whatsappSessions?.list?.({ tenantScope }) || [], []);
    const liveSessions = sessions.filter((session) => session?.state === "LIVE");
    const testedSessions = sessions.filter((session) =>
      session?.tests?.inbound?.passed === true && session?.tests?.outbound?.passed === true
    );
    const gate = safe(() => this.providerGate?.get?.(AWBULI_PROVIDER_ID, { tenantScope }), null);
    const autoDisabled = String(this.env.ADE_AWBULI_AUTO_PROVIDER_GATE ?? "1").trim() === "0";
    const gateEnabled = gate?.state === "ENABLED";
    const ownerSuspended = gate?.state === "SUSPENDED";
    const credentialsPresent = Boolean(
      gate?.configPresent?.credentials || configuration.credentialsPresent || business.configured
    );

    let status = READINESS_STATUS.WAITING_CREDENTIALS;
    let ownerAction = `Set ${configuration.missing.join(", ") || "the required provider credentials"} server-side. The gate auto-registers and auto-enables once present.`;
    let autoResume = true;
    if (liveSessions.length > 0) {
      status = READINESS_STATUS.LIVE;
      ownerAction = null;
      autoResume = false;
    } else if (ownerSuspended) {
      status = READINESS_STATUS.WAITING_OWNER;
      ownerAction = "An owner suspended this provider. Review the decision trail, re-verify, and re-enable explicitly.";
      autoResume = false;
    } else if (gate?.state === "VERIFICATION_FAILED") {
      status = READINESS_STATUS.FAILED;
      ownerAction = "Correct the provider base URL or credential shape, then retry verification.";
      autoResume = true;
    } else if (gateEnabled && (business.configured || configuration.credentialsPresent)) {
      status = READINESS_STATUS.VERIFICATION_REQUIRED;
      ownerAction = "Connect the sender line, pass a genuine inbound test, pass an outbound test with provider acknowledgement, then Go LIVE.";
      autoResume = false;
    } else if (gateEnabled) {
      status = READINESS_STATUS.WAITING_CREDENTIALS;
      ownerAction = `Provider gate is enabled but the adapter is not configured. Set ${configuration.missing.join(", ") || "provider credentials"}.`;
      autoResume = true;
    } else if (credentialsPresent) {
      status = READINESS_STATUS.AUTOMATIC;
      ownerAction = autoDisabled
        ? "Automatic activation is disabled (ADE_AWBULI_AUTO_PROVIDER_GATE=0). Enable the provider explicitly in Providers."
        : "None — automatic activation runs at boot and before session transitions.";
      autoResume = !autoDisabled;
    } else if (autoDisabled) {
      status = READINESS_STATUS.WAITING_OWNER;
      ownerAction = "Automatic activation is disabled. Register and enable AWBULI_WHATSAPP explicitly after setting credentials.";
      autoResume = false;
    }

    return [
      baseEntry({
        id: "messaging.awbuli",
        category: "messaging",
        label: "AWBULI WhatsApp messaging",
        whatItIs: "Community-included messaging channel with provider-gated live delivery.",
        whyItMatters: "This is the owner-facing WhatsApp capability; entitlement, provider readiness and genuine live tests are separate facts.",
        configured: credentialsPresent || gateEnabled,
        validated: liveSessions.length > 0,
        mandatory: true,
        automaticallyConfigurable: true,
        externalActionRequired: liveSessions.length === 0,
        ownerAction,
        autoResume,
        status,
        evidence: {
          editionIncluded: true,
          providerMode: configuration.mode,
          credentialNames: configuration.credentialNames,
          missing: configuration.missing,
          gateState: gate?.state || "NOT_REGISTERED",
          autoActivationDisabled: autoDisabled,
          businessAdapter: { configured: Boolean(business.configured) },
          mobileAdapter: { enabled: Boolean(mobile.enabled), official: false },
          sessions: sessions.length,
          testedSessions: testedSessions.length,
          liveSessions: liveSessions.length,
          numbers: safe(() => this.whatsappNumbers?.summary?.({ tenantScope }) || null, null)
        },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "messaging.meta",
        category: "messaging",
        label: "Meta WhatsApp Cloud API",
        whatItIs: "Official Meta Cloud API provider seam.",
        whyItMatters: "Official provider delivery is preferred for production messaging and webhook evidence.",
        configured: Boolean(business.configured),
        validated: liveSessions.some((session) => session?.connection === "BUSINESS_API"),
        optional: true,
        automaticallyConfigurable: true,
        externalActionRequired: true,
        ownerAction: business.configured
          ? "Register the public HTTPS webhook, verify the challenge, then send a genuine inbound and outbound test."
          : "Set the Meta phone-number ID, access token and app secret server-side, plus the verify token for the webhook.",
        status: business.configured
          ? READINESS_STATUS.VERIFICATION_REQUIRED
          : READINESS_STATUS.WAITING_CREDENTIALS,
        evidence: {
          configured: Boolean(business.configured),
          verifyTokenConfigured: Boolean(business.hasVerifyToken),
          apiVersion: business.apiVersion || null,
          official: true
        },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "messaging.bsp",
        category: "messaging",
        label: "Official BSP bridge",
        whatItIs: "Optional owner-operated BSP/AWBULI bridge.",
        whyItMatters: "A bridge can be used when the owner already has an approved BSP relationship.",
        configured: configuration.mode === "AWBULI_BRIDGE" && configuration.credentialsPresent,
        validated: false,
        optional: true,
        automaticallyConfigurable: true,
        externalActionRequired: true,
        ownerAction: configuration.mode === "AWBULI_BRIDGE" && configuration.credentialsPresent
          ? "Verify the bridge handshake and complete genuine inbound/outbound tests."
          : "Optional. Set AWBULI_API_URL and AWBULI_API_KEY only for an official bridge.",
        status: configuration.mode === "AWBULI_BRIDGE" && configuration.credentialsPresent
          ? READINESS_STATUS.VERIFICATION_REQUIRED
          : READINESS_STATUS.NOT_APPLICABLE,
        evidence: { mode: configuration.mode },
        lastCheckedAt: at
      })
    ];
  }

  async _productEntries(tenantScope) {
    const at = this.now();
    const venues = safe(() => this.venueRegistry?.list?.() || [], []);
    const venueCount = Array.isArray(venues) ? venues.length : 0;
    const aviator = safe(() => this.aviatorEngine?.getStatus?.() || null, null);
    const browserServerless = Boolean(this.browser?.serverless);
    const emailStatus = safe(() => this.emailConnector?.status?.({ tenantId: tenantScope }) || null, null);
    const evidenceSection = await safeAsync(async () => {
      if (typeof this.emailEvidenceStore?.readSectionStrictAsync === "function") {
        return await this.emailEvidenceStore.readSectionStrictAsync("resendWebhookEvidence");
      }
      return this.emailEvidenceStore?.readSection?.("resendWebhookEvidence");
    }, null);
    const emailEvidence = readResendTenantEvidence(evidenceSection, tenantScope, 1000);
    const deliveredEmailEvidence = emailEvidence.find((event) => event?.type === "email.delivered") || null;
    const metrics = safe(() => this.eventBus?.getMetrics?.() || {}, {});
    const eventCount = Number(metrics.totalEvents ?? metrics.eventCount ?? 0);
    const mediaProviders = safe(() => this.mediaEngine?.getProviderStatus?.() || [], []);
    const configuredMediaProviders = mediaProviders.filter((provider) => provider.configured === true);
    const mobileEnabled = String(this.env.ADE_WHATSAPP_MOBILE_ENABLED || "0") === "1";
    const mobileSessions = safe(() => this.whatsappSessions?.list?.({ tenantScope }) || [], [])
      .filter((session) => session?.connection === "MOBILE");
    const mobileLive = mobileSessions.filter((session) => session?.state === "LIVE");
    return [
      baseEntry({
        id: "media.providers", category: "media", label: "Video and media generation providers",
        whatItIs: "Canonical MediaEngine provider registry for video, image, audio and captions.",
        whyItMatters: "A media request is not a generated asset; only a real provider response can be called live output.",
        configured: configuredMediaProviders.length > 0, validated: false, optional: true,
        externalActionRequired: configuredMediaProviders.length === 0,
        ownerAction: configuredMediaProviders.length
          ? "Run a genuine render, retrieve the resulting asset and verify provenance."
          : "Connect an approved video/image/audio provider through the secure provider configuration path, then run a genuine generation test.",
        status: configuredMediaProviders.length ? READINESS_STATUS.VERIFICATION_REQUIRED : READINESS_STATUS.WAITING_CREDENTIALS,
        evidence: { knownProviders: mediaProviders.length, configuredProviders: configuredMediaProviders.map((provider) => provider.id), liveRenderVerified: false },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "media.durable_assets", category: "media", label: "Durable media assets",
        whatItIs: "Private tenant-scoped Supabase object storage plus canonical ADE storage metadata.",
        whyItMatters: "Uploaded media, versions and provenance must survive redeployment and remain isolated by tenant.",
        configured: Boolean(this.mediaAssetStore && this.storageConfigured), validated: false, optional: true,
        externalActionRequired: true,
        ownerAction: "Upload a genuine test asset, read it back, verify version metadata, cross-tenant denial and persistence after redeployment.",
        status: this.mediaAssetStore && this.storageConfigured ? READINESS_STATUS.VERIFICATION_REQUIRED : READINESS_STATUS.WAITING_OWNER,
        evidence: { assetStoreWired: Boolean(this.mediaAssetStore), privateBucketConfigured: Boolean(this.env.SUPABASE_URL), uploadReadbackVerified: false, redeploymentPersistenceVerified: false, tenantIsolationVerified: false },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "messaging.linked_devices", category: "messaging", label: "Linked devices worker and pairing",
        whatItIs: "Optional WhatsApp linked-device transport with QR/phone-code pairing and session recovery.",
        whyItMatters: "Pairing state and authentication material must survive worker restarts; a serverless in-process socket is not a durable worker.",
        configured: mobileEnabled, validated: false, optional: true, externalActionRequired: true,
        ownerAction: mobileEnabled
          ? "Run the dedicated persistent worker, complete real QR or phone-code pairing, then test reconnect, revocation and recovery."
          : "Linked-device mode is disabled. Provision an approved persistent worker and enable it only after accepting the unofficial transport risk.",
        status: mobileEnabled ? READINESS_STATUS.VERIFICATION_REQUIRED : READINESS_STATUS.OPTIONAL,
        evidence: { enabled: mobileEnabled, sessions: mobileSessions.length, liveSessions: mobileLive.length, workerProcessVerified: false, pairingVerified: false, recoveryVerified: false },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "trading.market_data",
        category: "trading",
        label: "Trading venue catalog",
        whatItIs: "Registered trading venues and required credential field names.",
        whyItMatters: "Market data and execution are provider-gated; catalog presence is not connectivity.",
        configured: venueCount > 0,
        validated: false,
        optional: true,
        externalActionRequired: true,
        ownerAction: venueCount > 0
          ? "Configure an approved venue credential server-side, then complete the official handshake."
          : "Optional. Register an approved venue when trading is offered.",
        status: venueCount > 0 ? READINESS_STATUS.READY : READINESS_STATUS.OPTIONAL,
        evidence: { venues: venueCount, liveExecution: false },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "trading.forex_binary",
        category: "trading",
        label: "Forex / binary trading",
        whatItIs: "Educational and simulated trading surfaces only until an approved provider is connected.",
        whyItMatters: "No simulated or educational result may be presented as live trading.",
        configured: false,
        validated: false,
        optional: true,
        externalActionRequired: true,
        ownerAction: "Optional. Connect an approved broker/provider and verify a real account before enabling any live surface.",
        status: READINESS_STATUS.OPTIONAL,
        evidence: { executionMode: "SIMULATED", liveExecution: false },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "gaming.bookmaker",
        category: "gaming",
        label: "Bookmaker / gaming",
        whatItIs: "Provider-gated gaming surfaces.",
        whyItMatters: "Gaming must remain clearly labelled and unavailable without an approved provider.",
        configured: false,
        validated: false,
        optional: true,
        externalActionRequired: true,
        ownerAction: "Optional. Complete jurisdiction, provider and responsible-gaming approvals before enabling.",
        status: READINESS_STATUS.OPTIONAL,
        evidence: { liveExecution: false },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "gaming.aviator",
        category: "gaming",
        label: "Aviator analytics",
        whatItIs: "Educational analytics over supplied crash history.",
        whyItMatters: "The engine must never claim prediction or automate betting.",
        configured: Boolean(aviator),
        validated: Boolean(aviator),
        optional: true,
        status: aviator ? READINESS_STATUS.READY : READINESS_STATUS.OPTIONAL,
        ownerAction: aviator ? null : "Optional. Analytics engine unavailable; no live gaming claim is made.",
        evidence: aviator ? { mode: aviator.mode, predictsNextCrash: false } : {},
        lastCheckedAt: at
      }),
      baseEntry({
        id: "browser.network",
        category: "browser",
        label: "Browser and network access",
        whatItIs: "Owner-controlled personal browser service for approved URLs.",
        whyItMatters: "Browser automation requires explicit owner permission and must not be assumed available in serverless hosting.",
        configured: !browserServerless,
        validated: false,
        optional: true,
        externalActionRequired: true,
        ownerAction: browserServerless
          ? "Optional. Serverless hosting has no persistent browser profile; run browser workflows on an approved worker host."
          : "Optional. Grant explicit owner permission and verify an approved URL before use.",
        status: browserServerless ? READINESS_STATUS.NOT_APPLICABLE : READINESS_STATUS.READY,
        evidence: { serverless: browserServerless, liveExecution: false },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "email.notifications",
        category: "email",
        label: "Transactional email",
        whatItIs: "Resend transactional notification seam.",
        whyItMatters: "Invitations and alerts need a verified sender; absence must not block core operations.",
        configured: Boolean(emailStatus?.configured),
        validated: Boolean(deliveredEmailEvidence),
        optional: true,
        externalActionRequired: !deliveredEmailEvidence,
        ownerAction: deliveredEmailEvidence
          ? null
          : emailStatus?.configured
            ? "Credentials are present. Send a genuine message for this tenant and confirm its signed delivery event."
            : "Set RESEND_API_KEY and EMAIL_SENDER server-side, then send a genuine test message and confirm delivery.",
        status: deliveredEmailEvidence
          ? READINESS_STATUS.READY
          : emailStatus?.configured ? READINESS_STATUS.VERIFICATION_REQUIRED : READINESS_STATUS.WAITING_CREDENTIALS,
        evidence: emailStatus ? {
          provider: emailStatus.provider,
          configured: emailStatus.configured,
          providerAccepted: Boolean(deliveredEmailEvidence),
          deliveryConfirmed: Boolean(deliveredEmailEvidence),
          lastDeliveryAt: deliveredEmailEvidence?.receivedAt || null
        } : { deliveryConfirmed: Boolean(deliveredEmailEvidence) },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "queues.workers",
        category: "infrastructure",
        label: "Queues and workers",
        whatItIs: "In-process event bus, workflow engine and offline queue engine.",
        whyItMatters: "Operational work must be queued without loss; external workers are optional.",
        configured: Boolean(this.eventBus),
        validated: false,
        mandatory: true,
        status: this.eventBus ? READINESS_STATUS.VERIFICATION_REQUIRED : READINESS_STATUS.WAITING_OWNER,
        ownerAction: this.eventBus ? "Event bus is present; verify queue publish/consume acknowledgement and failure recovery." : "Inspect kernel event bus boot; queue delivery is unavailable.",
        evidence: { inProcess: Boolean(this.eventBus), eventCount, queueDeliveryVerified: false },
        lastCheckedAt: at
      })
    ];
  }

  _infrastructureEntries(tenantScope) {
    const at = this.now();
    const production = String(this.env.VERCEL_ENV || "").trim() === "production" || Boolean(this.env.VERCEL);
    const recoverySection = safe(() => this.recoveryEvidenceStore?.readSection?.("recoveryEvidence"), {});
    const recoveryEvidence = recoverySection?.[tenantScope] || null;
    const evidenceAt = Date.parse(recoveryEvidence?.at || "");
    const checkedAt = Date.parse(at);
    const backupEvidenceFresh = Number.isFinite(evidenceAt) && Number.isFinite(checkedAt) && checkedAt >= evidenceAt && (checkedAt - evidenceAt) <= 30 * 24 * 60 * 60 * 1000;
    const recoveryConfigured = Boolean(
      this.env.ADE_RECOVERY_SUPABASE_URL &&
      this.env.ADE_RECOVERY_SUPABASE_SECRET_KEY &&
      this.env.ADE_RECOVERY_STORAGE_TABLE &&
      this.env.ADE_RECOVERY_RESTORE_TABLE &&
      this.env.ADE_TENANT_SECRET_VAULT_KEY
    );
    const backupVerified = Boolean(
      recoveryConfigured &&
      backupEvidenceFresh &&
      recoveryEvidence?.snapshotEncrypted === true &&
      recoveryEvidence?.recoveryDestinationSeparate === true &&
      recoveryEvidence?.isolatedRestoreVerified === true &&
      recoveryEvidence?.productionSourceModified === false &&
      recoveryEvidence?.restoredEntries >= 0
    );
    const deploymentUrl = String(this.env.VERCEL_PROJECT_PRODUCTION_URL || this.env.VERCEL_URL || "").trim() || null;
    return [
      baseEntry({
        id: "deployment.domain_ssl",
        category: "deployment",
        label: "Deployment, domain and SSL",
        whatItIs: "Production deployment and HTTPS termination.",
        whyItMatters: "Webhooks and owner access require a stable HTTPS endpoint.",
        configured: production,
        validated: false,
        mandatory: production,
        optional: !production,
        status: production ? READINESS_STATUS.VERIFICATION_REQUIRED : READINESS_STATUS.OPTIONAL,
        ownerAction: production ? "Production environment detected; independently verify the production hostname, HTTPS certificate and renewal path." : "Optional in local development. Deploy to the configured hosting environment for HTTPS.",
        evidence: { production, deploymentUrl, provider: this.env.VERCEL ? "VERCEL" : null, httpsVerified: false, certificateVerified: false },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "backups.recovery",
        category: "infrastructure",
        label: "Backups and recovery",
        whatItIs: "Provider-backed data backup and restore verification.",
        whyItMatters: "Configuration, sessions and audit evidence must survive failure.",
        configured: recoveryConfigured,
        validated: backupVerified,
        mandatory: production,
        optional: !production,
        externalActionRequired: !backupVerified,
        ownerAction: backupVerified
          ? null
          : recoveryConfigured
            ? "Run a fresh encrypted cross-project snapshot and isolated restore drill in Founder/Admin → Recovery."
            : "Create a separate Supabase recovery project, configure ADE_RECOVERY_* and the existing vault encryption key, then run the encrypted snapshot and isolated restore drill.",
        status: backupVerified
          ? READINESS_STATUS.LIVE
          : production
            ? READINESS_STATUS.VERIFICATION_REQUIRED
            : READINESS_STATUS.OPTIONAL,
        evidence: {
          recoveryDestinationConfigured: recoveryConfigured,
          restoreDrillVerified: backupVerified,
          isolatedRestoreVerified: Boolean(recoveryEvidence?.isolatedRestoreVerified),
          snapshotEncrypted: Boolean(recoveryEvidence?.snapshotEncrypted),
          snapshotId: recoveryEvidence?.snapshotId || null,
          checksum: recoveryEvidence?.checksum || null,
          restoredEntries: Number(recoveryEvidence?.restoredEntries || 0),
          evidenceAt: recoveryEvidence?.at || null,
          evidenceFreshForDays: 30
        },
        lastCheckedAt: at
      }),
      baseEntry({
        id: "monitoring.incident",
        category: "monitoring",
        label: "Monitoring and incident response",
        whatItIs: "Internal telemetry plus optional external uptime alerting.",
        whyItMatters: "Owners need to know when a provider or deployment degrades.",
        configured: Boolean(this.eventBus),
        validated: false,
        optional: true,
        externalActionRequired: true,
        ownerAction: "Use ADE Admin → Providers → Production monitoring to save the UptimeRobot key and monitor ID, verify the exact production health URL, then confirm one genuine test alert reaches the owner. Internal event-bus presence is not external monitoring.",
        status: READINESS_STATUS.VERIFICATION_REQUIRED,
        evidence: { internalTelemetry: Boolean(this.eventBus), externalMonitorVerified: false, alertDeliveryVerified: false },
        lastCheckedAt: at
      })
    ];
  }

  async build({ tenantScope = "default" } = {}) {
    const scope = String(tenantScope || "default");
    const entries = [
      ...this._platformEntries(scope),
      ...this._commerceEntries(scope),
      ...(await this._messagingEntries(scope)),
      ...(await this._productEntries(scope)),
      ...this._infrastructureEntries(scope)
    ];
    return {
      generatedAt: this.now(),
      tenantScope: scope,
      overall: summarize(entries),
      entries,
      categories: categoryOf(entries),
      truthBoundary: "Configured and validated are separate. READY means requirements are present and the check passed; only LIVE AND VERIFIED means a genuine live test passed."
    };
  }
}

export default SystemReadinessCentre;
