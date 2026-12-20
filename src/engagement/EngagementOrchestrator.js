import crypto from "node:crypto";
import { nowIso } from "../capabilities/CapabilityRecord.js";
import EngagementEvents from "./EngagementEvents.js";

function fail(code, detail) {
  const e = new Error(`${code}${detail ? `: ${detail}` : ""}`);
  e.code = code;
  return e;
}

export class EngagementOrchestrator {
  constructor({
    caseManager,
    partnerRegistry,
    capabilityRegistry,
    feedbackPipeline,
    publicDiscovery,
    kernel,
    eventBus,
    engagementStore
  } = {}) {
    this.caseManager = caseManager;
    this.partnerRegistry = partnerRegistry;
    this.capabilityRegistry = capabilityRegistry;
    this.feedbackPipeline = feedbackPipeline;
    this.publicDiscovery = publicDiscovery;
    this.kernel = kernel;
    this.eventBus = eventBus || kernel?.eventBus;
    // Single source of truth for post-payment engagement records. Payment
    // Service keeps verified payment (entitlement/intent) records only; it
    // never maintains a duplicate engagement ledger.
    this.engagements = new Map(); // reference -> engagement record
    this._pendingRetries = new Set(); // references whose provisioning failed and is retryable
    this._engagementStore = engagementStore || null;
    this._hydrationError = null;
    this._hydrateEngagements();
  }

  _hydrateEngagements() {
    try {
      const saved = this._engagementStore?.readSection?.("engagements");
      const entries = Array.isArray(saved) ? saved.map((item) => [item?.reference, item]) : Object.entries(saved || {});
      for (const [reference, engagement] of entries) {
        if (reference && engagement && typeof engagement === "object") {
          this.engagements.set(String(reference), { ...engagement });
          if (["PENDING_RETRY", "PROVISIONING"].includes(String(engagement.status || ""))) this._pendingRetries.add(String(reference));
        }
      }
    } catch (error) { this._hydrationError = error; }
  }

  reloadFromStore() {
    this.engagements.clear();
    this._pendingRetries.clear();
    this._hydrationError = null;
    this._hydrateEngagements();
    if (this._hydrationError) throw fail("ENGAGEMENT_STATE_UNAVAILABLE", String(this._hydrationError.message || this._hydrationError));
    return this.engagements.size;
  }

  publish(type, payload) {
    try {
      const result = this.eventBus?.publish?.(type, payload);
      if (result?.catch) result.catch(() => {});
    } catch (_) {}
  }

  resolve(name) {
    try {
      if (typeof this.kernel?.resolve === "function") return this.kernel.resolve(name);
    } catch (_) {}
    try {
      if (typeof this.kernel?.container?.resolve === "function") return this.kernel.container.resolve(name);
    } catch (_) {}
    try {
      if (typeof this.kernel?.container?.get === "function") return this.kernel.container.get(name);
    } catch (_) {}
    return null;
  }

  _audit(action, fields = {}) {
    try {
      this.eventBus?.publish?.("audit.log.created", { category: "ENGAGEMENT", action, at: nowIso(), ...fields });
    } catch {}
  }

  _persistEngagement() {
    if (this._hydrationError) throw fail("ENGAGEMENT_STATE_UNAVAILABLE", "stored engagement state could not be read; refusing to overwrite it.");
    if (this._engagementStore?.writeSection) {
      this._engagementStore.writeSection("engagements", Object.fromEntries(this.engagements));
    }
  }

  /**
   * Single provisioning authority for post-payment engagements.
   * Idempotent by transaction reference: replays return the existing
   * engagement and never create a second organisation, case, invoice or
   * engagement. Bound to reference + tenant + case + quoteVersion.
   * If durable storage fails, the engagement is left in PENDING_RETRY so it
   * can be retried without revoking the verified payment or reporting false
   * success.
   */
  provisionEngagement({ reference, caseId, tenantScope, quoteReference, quoteVersion, amountKobo, currency, plan, actor = "provider:paystack" } = {}) {
    const ref = String(reference || "").trim();
    if (!ref) throw fail("PAYMENT_REFERENCE_REQUIRED");
    const scope = String(tenantScope || "default");
    const existing = this.engagements.get(ref);
    if (existing) {
      if (String(existing.tenantScope || "default") !== scope || String(existing.caseId || "") !== String(caseId || null) || String(existing.quoteVersion || "") !== String(quoteVersion || "")) {
        throw fail("ENGAGEMENT_IDENTITY_MISMATCH", "payment reference is already bound to a different tenant, case or quote version.");
      }
      return { success: true, duplicate: true, engagement: { ...existing } };
    }
    const engagement = {
      engagementId: `ade-eng-${crypto.randomBytes(8).toString("hex")}`,
      reference: ref,
      tenantScope: scope,
      caseId: String(caseId || null),
      quoteReference: String(quoteReference || ""),
      quoteVersion: String(quoteVersion || ""),
      amountKobo: Number(amountKobo || 0),
      currency: String(currency || "NGN").toUpperCase(),
      plan: String(plan || "PROFESSIONAL").toUpperCase(),
      status: "PROVISIONED",
      provisionedAt: nowIso(),
      actor: String(actor).slice(0, 120)
    };
    this.engagements.set(ref, engagement);
    this._pendingRetries.delete(ref);
    try {
      this._persistEngagement();
    } catch (error) {
      engagement.status = "PENDING_RETRY";
      this.engagements.set(ref, engagement);
      this._pendingRetries.add(ref);
      this._audit("ENGAGEMENT_PROVISION_FAILED", { tenantScope: scope, reference: ref, error: String(error?.code || error?.message) });
      throw error;
    }
    this._audit("ENGAGEMENT_PROVISIONED", { tenantScope: scope, caseId: engagement.caseId, reference: ref, plan: engagement.plan });
    this.publish("engagement.provisioned", { tenantScope: scope, engagementId: engagement.engagementId, reference: ref });
    return { success: true, duplicate: false, engagement: { ...engagement } };
  }

  getEngagement(reference) {
    const engagement = this.engagements.get(String(reference || "").trim());
    return engagement ? { ...engagement } : null;
  }

  listEngagements() {
    return [...this.engagements.values()].map((engagement) => ({ ...engagement }));
  }

  pendingRetryReferences() {
    return [...this._pendingRetries];
  }

  /**
   * Retry a provisioning attempt that previously failed (PENDING_RETRY).
   * Safe to call repeatedly; never creates a duplicate engagement.
   */
  async retryProvisionEngagement(reference) {
    const ref = String(reference || "").trim();
    if (!ref) throw fail("PAYMENT_REFERENCE_REQUIRED");
    const engagement = this.engagements.get(ref);
    if (!engagement) throw fail("ENGAGEMENT_NOT_FOUND", "no engagement record exists for this reference.");
    if (engagement.status === "PROVISIONED") {
      return { success: true, duplicate: true, engagement: { ...engagement } };
    }
    if (!["PENDING_RETRY", "PROVISIONING"].includes(String(engagement.status || ""))) {
      throw fail("ENGAGEMENT_STATE_NOT_RETRYABLE", "only PENDING_RETRY or interrupted PROVISIONING records may be retried.");
    }
    engagement.status = "PROVISIONING";
    try {
      this._persistEngagement();
      engagement.status = "PROVISIONED";
      engagement.provisionedAt = nowIso();
      this.engagements.set(ref, engagement);
      this._pendingRetries.delete(ref);
      this._persistEngagement();
      this._audit("ENGAGEMENT_PROVISIONED", { tenantScope: engagement.tenantScope, caseId: engagement.caseId, reference: ref, plan: engagement.plan, retried: true });
      this.publish("engagement.provisioned", { tenantScope: engagement.tenantScope, engagementId: engagement.engagementId, reference: ref, retried: true });
      return { success: true, duplicate: false, engagement: { ...engagement } };
    } catch (error) {
      engagement.status = "PENDING_RETRY";
      this.engagements.set(ref, engagement);
      this._pendingRetries.add(ref);
      this._audit("ENGAGEMENT_PROVISION_FAILED", { tenantScope: engagement.tenantScope, reference: ref, error: String(error?.code || error?.message) });
      throw error;
    }
  }

  async process(caseId, options = {}) {
    let record = this.caseManager.get(caseId);
    if (!record) throw new Error("CASE_NOT_FOUND");

    if (record.status === "DISCOVERY_REQUIRED") {
      record = await this.runDiscovery(record, options);
    }

    if (record.status === "ANALYSIS_READY") {
      record = await this.runAnalysis(record);
    }

    if (record.status === "DECISION_PENDING") {
      record = await this.runDecision(record);
    }

    return record;
  }

  async runDiscovery(record, options = {}) {
    this.publish(EngagementEvents.DISCOVERY_STARTED, { caseId: record.id });

    record = this.caseManager.transition(record.id, "DISCOVERY_IN_PROGRESS", {
      reason: "DISCOVERY_STARTED",
      nextAction: "DISCOVERY"
    });

    try {
      let discovery = {
        source: "NONE",
        completedAt: new Date().toISOString()
      };

      const url = options.url || record.request?.url || record.request?.website || record.organization?.website;

      if (url && record.authorization?.publicAnalysis && typeof this.publicDiscovery === "function") {
        discovery = await this.publicDiscovery(url);
        discovery = { ...discovery, source: "PUBLIC_DISCOVERY", url };
      }

      record = this.caseManager.transition(record.id, "ANALYSIS_READY", {
        reason: "DISCOVERY_COMPLETED",
        nextAction: "ANALYZE",
        patch: { discovery }
      });

      this.publish(EngagementEvents.DISCOVERY_COMPLETED, {
        caseId: record.id,
        discovery
      });

      return record;
    } catch (error) {
      this.publish(EngagementEvents.DISCOVERY_FAILED, {
        caseId: record.id,
        error: error.message
      });

      return this.caseManager.transition(record.id, "FAILED", {
        reason: "DISCOVERY_FAILED",
        nextAction: "HUMAN_REVIEW",
        patch: { failure: { stage: "DISCOVERY", message: error.message } }
      });
    }
  }

  async runAnalysis(record) {
    const knowledge = this.resolve("knowledgeEngine");

    const analysisInput = {
      caseId: record.id,
      request: record.request,
      discovery: record.discovery,
      organization: record.organization
    };

    let knowledgeResult = analysisInput;

    try {
      if (knowledge?.process) knowledgeResult = await knowledge.process(analysisInput);
      else if (knowledge?.ingest) {
        knowledge.ingest(record.id, JSON.stringify(analysisInput));
        knowledgeResult = { ...analysisInput, ingested: true };
      }
    } catch (_) {
      knowledgeResult = { ...analysisInput, knowledgeStatus: "UNAVAILABLE" };
    }

    this.publish(EngagementEvents.KNOWLEDGE_INGESTED, {
      caseId: record.id,
      knowledge: knowledgeResult
    });

    return this.caseManager.transition(record.id, "DECISION_PENDING", {
      reason: "ANALYSIS_COMPLETED",
      nextAction: "DECIDE",
      patch: { analysis: knowledgeResult }
    });
  }

  async runDecision(record) {
    this.publish(EngagementEvents.DECISION_REQUESTED, { caseId: record.id });

    const decisionEngine = this.resolve("decisionEngine");

    const input = {
      caseId: record.id,
      request: record.request,
      discovery: record.discovery,
      analysis: record.analysis
    };

    let decision = {
      route: "HUMAN_REVIEW",
      confidence: Number(record.confidence || 0)
    };

    try {
      if (decisionEngine?.process) decision = await decisionEngine.process(input);
      else if (decisionEngine?.evaluate) decision = await decisionEngine.evaluate(input);
    } catch (error) {
      decision = {
        route: "HUMAN_REVIEW",
        confidence: 0,
        error: error.message
      };
    }

    const requiredCapabilities = Array.from(new Set(
      decision?.requiredCapabilities ||
      decision?.capabilities ||
      record.requiredCapabilities ||
      []
    )).filter(Boolean);

    this.publish(EngagementEvents.DECISION_COMPLETED, {
      caseId: record.id,
      decision,
      requiredCapabilities
    });

    const evaluated = requiredCapabilities.map(intent => ({
      intent,
      available: Boolean(this.capabilityRegistry?.getCapability?.(intent))
    }));

    const missing = evaluated.filter(x => !x.available).map(x => x.intent);

    this.publish(EngagementEvents.CAPABILITY_EVALUATED, {
      caseId: record.id,
      evaluated
    });

    if (missing.length === 0 && requiredCapabilities.length > 0) {
      this.publish(EngagementEvents.CAPABILITY_AVAILABLE, {
        caseId: record.id,
        capabilities: requiredCapabilities
      });

      record = this.caseManager.transition(record.id, "ROUTED", {
        reason: "ADE_CAPABILITIES_AVAILABLE",
        nextAction: "ADE_EXECUTION",
        patch: { decision, requiredCapabilities }
      });

      return this.caseManager.transition(record.id, "ADE_EXECUTION", {
        reason: "ROUTED_TO_ADE",
        nextAction: "START_WORKFLOW"
      });
    }

    if (missing.length > 0) {
      this.publish(EngagementEvents.CAPABILITY_GAP, {
        caseId: record.id,
        missing
      });

      const matches = this.partnerRegistry?.match?.(missing) || [];

      this.publish(EngagementEvents.PARTNER_MATCH_REQUESTED, {
        caseId: record.id,
        capabilities: missing
      });

      const recommendations = matches
        .filter(x => x.score > 0)
        .slice(0, 10);

      this.publish(EngagementEvents.PARTNER_RECOMMENDED, {
        caseId: record.id,
        recommendations
      });

      record = this.caseManager.transition(record.id, "ROUTED", {
        reason: "CAPABILITY_GAP_IDENTIFIED",
        nextAction: "PARTNER_MATCH",
        patch: { decision, requiredCapabilities, missingCapabilities: missing }
      });

      return this.caseManager.transition(record.id, "PARTNER_RECOMMENDED", {
        reason: "PARTNER_RECOMMENDATIONS_READY",
        nextAction: "HUMAN_REVIEW",
        patch: { partnerRecommendations: recommendations }
      });
    }

    return this.caseManager.transition(record.id, "HUMAN_REVIEW", {
      reason: "NO_EXECUTABLE_CAPABILITY_ROUTE",
      nextAction: "HUMAN_REVIEW",
      patch: { decision, requiredCapabilities }
    });
  }

  async executeCase(caseId) {
    let record = this.caseManager.get(caseId);
    if (!record) throw new Error("CASE_NOT_FOUND");
    if (record.status !== "ADE_EXECUTION") {
      throw new Error(`CASE_NOT_READY_FOR_EXECUTION:${record.status}`);
    }

    const workflow = this.resolve("workflowEngine");

    if (!workflow || typeof workflow.executeAutonomousWorkflow !== "function") {
      return this.caseManager.transition(caseId, "HUMAN_REVIEW", {
        reason: "WORKFLOW_ENGINE_UNAVAILABLE",
        nextAction: "HUMAN_REVIEW"
      });
    }

    record = this.caseManager.transition(caseId, "EXECUTION_IN_PROGRESS", {
      reason: "WORKFLOW_STARTED",
      nextAction: "EXECUTE"
    });

    this.publish(EngagementEvents.WORKFLOW_STARTED, { caseId });

    try {
      const result = await workflow.executeAutonomousWorkflow(caseId, {
        case: record,
        decision: record.decision
      });

      record = this.caseManager.transition(caseId, "EVALUATION", {
        reason: "WORKFLOW_COMPLETED",
        nextAction: "EVALUATE",
        patch: { workflow: result }
      });

      this.publish(EngagementEvents.WORKFLOW_COMPLETED, {
        caseId,
        result
      });

      return this.caseManager.transition(caseId, "FEEDBACK_PENDING", {
        reason: "EVALUATION_READY",
        nextAction: "REQUEST_FEEDBACK"
      });
    } catch (error) {
      this.publish(EngagementEvents.WORKFLOW_FAILED, {
        caseId,
        error: error.message
      });

      return this.caseManager.transition(caseId, "FAILED", {
        reason: "WORKFLOW_FAILED",
        nextAction: "HUMAN_REVIEW",
        patch: { failure: { stage: "WORKFLOW", message: error.message } }
      });
    }
  }

  async ingestFeedback(caseId, payload = {}) {
    const record = this.caseManager.get(caseId);
    if (!record) throw new Error("CASE_NOT_FOUND");

    const item = this.feedbackPipeline
      ? await this.feedbackPipeline.ingest({ caseId, ...payload })
      : { caseId, payload, status: "RECEIVED" };

    const feedback = [...(record.feedback || []), item];

    const next = this.caseManager.update(caseId, { feedback });

    this.publish(EngagementEvents.FEEDBACK_RECEIVED, {
      caseId,
      feedback: item
    });

    if (next.status === "FEEDBACK_PENDING") {
      return this.caseManager.transition(caseId, "CLOSED", {
        reason: "FEEDBACK_RECEIVED",
        nextAction: "NONE"
      });
    }

    return next;
  }
}

export default EngagementOrchestrator;
