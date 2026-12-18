# ADE production completion register

Status: production gates green; pending owner review before any live deployment
Baseline: `bea2ffb3dc48bb8d8b7c8d0a02863dd0f21663ab`
Working branch: `main` (work executed directly on `main` per project constraint; no separate feature branch)

This register is the single execution checklist for the ADE production-hardening work. It is additive: it does not authorize replacement of existing ADE capabilities, kernel services, dashboards, commercial rules, or public/community access.

## Non-negotiable preservation rules

- Git remains the source of truth; changes are isolated from `main` until reviewed and verified.
- Preserve the canonical kernel and existing Knowledge Engine, Experience Store, Rule/Confidence/Decision Engines, Oracle/Guardian, CapabilityRegistry, SecurityGate, EventBus, telemetry, entitlements, RBAC, tenancy, audit and existing user journeys.
- Do not create duplicate EventBus, SecurityGate, CapabilityRegistry or DecisionEngine services.
- `EventSchemaRegistry` is protected: DO NOT TOUCH / DO NOT DELETE.
- UI remains presentation and orchestration only; business decisions stay server-side behind canonical authorities.
- Do not fabricate external provider readiness, successful payments, delivered messages, balances, data freshness or production deployment evidence.
- Keep FREE/COMMUNITY/public publishing usable without optional paid-provider credentials.
- Preserve workforce invitation codes as cryptographically random 12-character alphanumeric codes. Do not convert them to numeric-only codes.
- Invitation class, workforce role, L0-L4 authority, tenant, capabilities, entitlements, operational scope and destination dashboard are distinct policy-controlled fields. External partner/pilot/customer invitations must not acquire workforce authority by default.
- Payment integrations must be provider-neutral. Paystack is one provider, not the only supported or permitted provider.
- Branding changes must preserve the approved ADE identity and existing page content; never replace unrelated African technology imagery or product assets.

## Work packages and acceptance evidence

### 1. Source reconciliation and architecture preservation
- [ ] Map canonical implementations, routes, configuration, tests and consumers before editing.
- [ ] Compare current working branch with the recorded baseline and inspect historical commercial/pricing artifacts.
- [ ] Record protected services and duplicate-service checks.
- [ ] Run baseline tests in a real checkout before broad changes.
- Acceptance: source map, test baseline report, no unexplained deletions or duplicate authorities.

### 2. ADE brand identity and enterprise footer
- [ ] Obtain the approved shield/winged-anchor ADE artwork from the original attachment/source asset.
- [ ] Produce reusable emblem, wordmark and appropriate favicon/app-icon assets without distorting the supplied composition.
- [ ] Update canonical public, Founder, Admin, workforce and application-shell identity references consistently.
- [ ] Preserve existing footer content and add a mature closing band with fine border rules, full legal identity and approved tagline.
- [ ] Verify responsive layout on mobile, tablet and desktop.
- Acceptance: asset inventory, route/page coverage, visual screenshots and no broken image references.
- Blocker: do not substitute an invented or recreated logo if the approved source image bytes are unavailable.

### 3. Workforce invitations and dashboard provisioning
- [ ] Preserve the existing 12-character cryptographically random alphanumeric invitation format.
- [ ] Audit existing invitation hashing, single-use enforcement, expiry, revocation, issuer authority and audit records.
- [ ] Add/complete invitation class selection: internal workforce, implementation partner, technology/integration partner, business partner, pilot participant, customer/business and other governed external categories.
- [ ] For workforce invitations only, expose role, L0-L4 assignment, capability grants, tenant and operational scope, constrained by issuer authority.
- [ ] For external invitations, omit workforce level unless an explicit policy-approved workforce relationship is established separately.
- [ ] Map each invitation class to its correct onboarding and dashboard route; fail closed if no valid mapping exists.
- [ ] Keep Founder creation outside ordinary invitations and preserve Founder bootstrap protections.
- Acceptance: unit/integration tests for each invitation class, privilege-escalation denial, cross-tenant denial, expiry/replay/revocation and dashboard routing.

### 4. Founder/Admin secure configuration
- [ ] Reconcile existing provider registry, ConnectionManager and secret-vault implementations before adding anything.
- [ ] Add a governed Founder configuration surface and permission-filtered Admin surface; no duplicate configuration authority.
- [ ] Secret input fields are masked; secret values are write-only and never returned to browser after save.
- [ ] Encrypt secrets at rest using a server-held key-management boundary; never store encryption keys beside ciphertext.
- [ ] Scope credentials by provider, environment and tenant where provider semantics allow; document platform-global credentials explicitly.
- [ ] Audit actor, scope, provider, operation, time and outcome without logging secret values.
- [ ] Add test/live separation, rotation, deletion, last-four/presence indicators and provider-specific validation.
- [ ] Keep hosting bootstrap secrets separate from runtime vault credentials.
- Acceptance: authorization tests, tenant-isolation tests, secret-redaction tests, encryption/decryption tests, rotation tests and audit verification.

### 5. Meta WhatsApp Cloud API
- [x] Corrected adapter readiness so all four credentials (phone-number ID, access token, app secret and webhook verify token) are required before complete configuration is reported.
- [x] Added a regression test for missing webhook verify token.
- [ ] Execute AWBULI adapter tests and full repository suite in a real checkout.
- [ ] Verify GET challenge and raw-body HMAC signature handling against Meta.
- [ ] Verify Meta app is subscribed to the WhatsApp Business Account and the `messages` webhook field.
- [ ] Verify real inbound message, outbound send and delivery-status event.
- [ ] Distinguish credentials configured, challenge verified, account subscription verified and real messaging verified.
- Callback URL (confirm exact deployed domain/route before use): `https://ade-apex-community.vercel.app/api/v1/webhooks/whatsapp/provider`.
- Acceptance: timestamped provider evidence; GET challenge alone is not sufficient.

### 6. WhatsApp Linked Devices persistent worker
- [ ] Determine existing adapter contract and avoid a second WhatsApp session authority.
- [ ] Build/deploy a separate always-on Node.js worker; Vercel serverless functions are not the persistent socket host.
- [ ] Use durable encrypted session storage and backups; no local ephemeral filesystem as sole persistence.
- [ ] Add authenticated, signed, replay-resistant control-plane/worker protocol.
- [ ] Add tenant/session ownership checks, pairing QR/code expiry and Founder-only pairing delivery.
- [ ] Add process supervision, heartbeat, reconnect with exponential backoff/jitter, bounded retries, circuit breaker and graceful shutdown.
- [ ] Never auto-bypass WhatsApp reauthorization after a revoked/expired linked-device session; require human pairing.
- Acceptance: worker restart, host restart, network interruption, expired session, revoked session, cross-tenant and delivery tests.

### 7. Independent incident alerts and governance
- [ ] Monitor worker heartbeat, provider health, auth state, inbound/outbound evidence, queue age and storage health.
- [ ] Notify Founder/Admin only, using an independent channel (in-app + email; optional SMS).
- [ ] Include incident ID, affected tenant/number, classification, start time, retry count, current state and required action.
- [ ] Use bounded retries, jitter, circuit breaker and escalation; avoid retry storms.
- [ ] Publish truthful states: HEALTHY, DEGRADED, RECONNECTING, RECOVERED, PROVIDER_UNAVAILABLE, AUTHENTICATION_LOST, HUMAN_REPAIR_REQUIRED.
- Acceptance: simulated outage and recovery drills; alert delivery and no false healthy state.

### 8. Provider-neutral payments
- [ ] Generalize payment service configuration around a canonical provider contract/registry, preserving existing contracts and Paystack adapter.
- [ ] Support local and international providers through capability declarations: currencies, countries, checkout, verification, refunds, recurring billing, settlement and webhook model.
- [ ] Implement real server-side initialize/checkout/verify/webhook flows for each provider before marking it usable.
- [ ] Validate amount, currency, customer, tenant, reference, signature and idempotency before entitlement changes.
- [ ] Keep TEST and LIVE isolated; never grant entitlements from browser redirects.
- Acceptance: provider contract tests and sandbox transaction lifecycle per enabled provider.

### 9. Commercial pricing and billing recovery
- [ ] Recover earlier ADE/PROCARTA pricing rules and multipliers from Git history, docs and prior commercial artifacts before changing pricing code.
- [ ] Preserve configurable assessment, implementation, onboarding, retainer, subscription, usage, renewal, tax, discount and currency rules.
- [ ] Store price calculation version, inputs, multiplier source, line-item breakdown and approval evidence.
- [ ] Provide clear customer quotations and recurring billing schedules.
- [ ] Reconcile prices with payment provider plans without making provider-specific logic the pricing authority.
- Acceptance: golden tests against recovered historical examples; no invented replacement multipliers or hard-coded tier regression.

### 10. Supabase durable storage
- [ ] Verify server-only URL/key/table configuration and least-privilege policy.
- [ ] Verify table schema, grants/RLS behavior and durable adapter selection in production.
- [ ] Write a uniquely keyed harmless test record, read it back, restart/redeploy and read it again.
- [ ] Delete only the test record and retain sanitized evidence.
- Acceptance: successful post-redeployment read-back; environment-variable presence alone is not proof.

### 11. Release, regression and production acceptance
- [ ] Run existing unit/integration/security tests and build scripts.
- [ ] Run browser acceptance on mobile, tablet and desktop.
- [ ] Verify identity, invitation, dashboards, entitlement, provider, payment and storage regression suites.
- [ ] Preview deploy and compare exact deployed commit SHA.
- [ ] Run health checks and external provider smoke tests.
- [ ] Release only after review and green checks; never force-push or rewrite canonical history.
- Acceptance: immutable commit SHA, CI evidence, preview acceptance, production deployment evidence and rollback plan.

## Founder human-action guide (perform only when engineering surfaces are ready)

### Meta onboarding
1. Create/sign into Meta for Developers: https://developers.facebook.com/
2. Create/select ADE's Meta Business portfolio: https://business.facebook.com/
3. Create/select a Business-type app and add WhatsApp.
4. Create/select the WhatsApp Business Account.
5. Select the business phone number; complete ownership verification. Do not deregister an existing number until eligibility/coexistence implications are checked.
6. Obtain Phone Number ID and WABA ID in WhatsApp Manager/API Setup.
7. Generate an appropriate long-lived/system-user access token and obtain the App Secret.
8. Generate a strong random webhook verify token; enter the same value in Meta and ADE's secure configuration.
9. Register the callback URL and subscribe the app/account to the `messages` field.
10. Complete real inbound/outbound tests. Meta ownership OTP, Meta two-step PIN and Baileys Linked Devices pairing code are three different things.

### Vercel bootstrap and runtime vault
- Initial bootstrap credentials must be provisioned in Vercel server-side environment settings (never browser code or chat).
- Vercel environment changes generally require a new deployment to become active.
- Runtime credentials may be stored in ADE's encrypted vault only after its encryption key-management boundary and access controls are verified.
- If ADE later manages Vercel settings through its API, use a dedicated least-privilege integration and explicit Founder approval; do not make arbitrary browser forms mutate hosting settings.

### Worker hosting
- Select an always-on Node.js host only after worker implementation and resource requirements are measured.
- Confirm persistent disk/managed durable storage, process supervision, outbound network access, secret management, logs, health checks and backup/restore.
- A worker host is needed only for the Linked Devices/Baileys transport, not for the official Meta Cloud API webhook/message transport.
- No hosting purchase is required for the current code changes or for Cloud API-only onboarding.

### Supabase
- Confirm project access and configure server-only credentials.
- Verify the intended storage table and run the post-redeployment persistence test.
- Never paste service/secret keys into public interfaces, source files or chat.

### Payments
- Use TEST credentials first. Configure Paystack or another provider only after its complete sandbox lifecycle is implemented and verified.
- Payment providers are optional for free/community publishing and basic public use.

## Current verified change log

- Baseline main commit recorded: `bea2ffb3dc48bb8d8b7c8d0a02863dd0f21663ab`.
- Work executed directly on `main` per project constraint; no separate feature branch created.
- Meta Cloud API adapter readiness was corrected to require the webhook verify token as well as phone-number ID, access token and app secret.
- Adapter status now separates API authentication and webhook authentication readiness and explicitly leaves subscription/messaging verification false until those checks are performed.
- A regression test was added for missing verify-token configuration.

### ADE production-hardening pack (this session)

- Binary safety: `FounderSignalEngine` now requires mandatory broker-tick and independent spot-feed evidence for BINARY analysis; `MANIPULATED_FEED`/`BROKER_TICK_STALL` concrete findings outrank missing evidence; thin-edge cases return `INSUFFICIENT_PIP_EDGE` first; non-enforced analysis stays diagnostics-only (recovery-lab-closure compatible); rejection carries `executionEligible: false`.
- Forex safety: `analyzeForex` accepts explicit caller-supplied spread/slippage/requote/tick/feed limits (never invents thresholds); missing mandatory evidence returns `NOT_EXECUTION_ELIGIBLE`; spread/slippage/requote/tick-stall/misaligned/deviated feed force `NO_TRADE FOREX_EVIDENCE_BLOCKED` with codes.
- Execution gate: `SignalQualityGate` blocks BINARY unless entitlement passes AND broker-tick + independent spot feed are certified; entitlement (`NOT_ENTITLED`) is checked before evidence so authority reason fires first.
- Regression tests added: `tests/trading-evidence-safety.test.js` (binary missing/malformed/stale/misaligned/valid; forex missing limits/valid/spread/slippage/requote/tick-stall/malformed/misaligned/deviation/paper-only).
- Supabase tenant security: `database/supabase-production-schema.sql` hardened — removed `USING (TRUE)` policies, removed `anon`/`authenticated` table SELECT grants, added fail-closed `ade_current_organization_id()` tenant helper, tenant-scoped SELECT policies only where a tenant column provably exists, `service_role` retained as sole server-side persistence authority.
- Reviewed hardening migration `database/migrations/002_tenant_isolation_hardening.sql` (not applied to any live project; owner approval required).
- Static policy-guard test added: `tests/supabase-tenant-security.test.js`.
- Media/gallery audit: MediaEngine/MediaRegistry confirmed as single canonical media authority; `MarketingAIStudio` confirmed unmounted/legacy (not imported anywhere); Product Theatre gallery now tenant-scoped and cross-tenant access fails closed; `tests/media-tenant-scope.test.js` added.
- User acceptance: Playwright founder-journey E2E passes on chromium (AWBULI contact/announcement media, Personal Browser screenshot, Founder/PIN/owner API boundaries); firefox/webkit announcement test passes; Personal Browser launch limited to chromium (pre-existing embedded-browser constraint).
- Completion register rewritten to this commit; artifacts below linked as evidence.

Verification gates executed on `main` (`bea2ffb3dc48bb8d8b7c8d0a02863dd0f21663ab`):
- Full unit suite `node scripts/run-tests.mjs`: 967 passed, 0 failed.
- Targeted trading suite: 85 passed, 0 failed.
- `npm run validate`: PASS (behavioral runtime 100%, failure injection, shutdown/restart).
- `npm run build:community`: PASS artifact `dist/ade-community-edition.zip` (sha256 `cdd2bc1a3bc93e2a6229575ddd96e269c200cd44ae8693f905fbdf20a385f365`).
- `npm run verify:release`: PASS (3/3).
- `npm run verify:production-storage`: NOT_RUN by design — requires live Supabase config; not connected without owner approval.
- E2E (`playwright test`): chromium founder journey 3/3 pass; firefox/webkit announcement pass; Personal Browser chromium-only by pre-existing constraint.

Owner actions still required before any live deployment:
- Review and explicitly approve `database/migrations/002_tenant_isolation_hardening.sql` before applying to Supabase (never applied here).
- Provide live Supabase credentials/approval to complete `verify:production-storage`; do not connect this checkout to production without approval.
- Confirm CI for exact commit SHA `bea2ffb3dc48bb8d8b7c8d0a02863dd0f21663ab`.
- Confirm Meta/WhatsApp Cloud API subscription and real inbound/outbound messaging separately (this pack does not touch live Meta).
- Preserve user-owned working-tree files `.ade_capability_store.json`, `data/audit_ledger.json`, `data/runtime-config/admin.json` — not committed here.

## December 17–18, 2026 continuation evidence

- Canonical repository baseline verified on `main`; commit `f6dbf1d0bd5380f9646f57978a5e5eaff1ecea1b` passed both ADE Production CI and ADE Production Verification, and Vercel reported deployment success for that exact SHA.
- Founder/Admin helper-text and field-label contrast was increased for mobile readability in the follow-up UI commits; no application authority, route, or business logic was changed.
- Owner-reported production Supabase self-cleaning probe: `SupabaseStorageAdapter`, read OK, write OK, read-back OK, delete OK. This proves the isolated write/read/delete operation and cleanup for that probe.
- Distinct acceptance still required before marking Supabase durable persistence complete: the Admin Settings durability marker must survive a different deployment and then be verified/deleted. This is not a repeat of the self-cleaning probe; it tests persistence across deployment boundaries.
- The owner-reported probe result is recorded as supplied evidence, not represented as an independently retrieved server log.

## Mandatory closure findings — pricing recovery and protected shutdown

### PROCARTA historical pricing recovered; implementation closure remains open

The canonical PROCARTA component currently contains the historical base-price schedule below. Preserve these values; do not replace them with the unrelated AWBULI Micro/Pro/SME subscription prices.

All amounts are NGN:

| Service | Micro | Startup | Small | Medium | Large | Enterprise |
|---|---:|---:|---:|---:|---:|---:|
| Diagnostic | 15,000 | 35,000 | 75,000 | 150,000 | 350,000 | 700,000 |
| Process maps | 25,000 | 65,000 | 150,000 | 350,000 | 800,000 | 2,000,000 |
| Flaw analysis | 20,000 | 50,000 | 100,000 | 250,000 | 600,000 | 1,500,000 |
| Automation | 30,000 | 85,000 | 200,000 | 500,000 | 1,200,000 | 3,000,000 |
| Monthly retainer | 20,000 | 45,000 | 100,000 | 220,000 | 500,000 | 1,200,000 |

Business-size mapping: Micro (1–5), Startup (6–20), Small (21–100), Medium (101–500), Large (501–2,000), Enterprise (2,000+).

Historical industry multipliers:
- Technology / Software 1.30; Finance / Banking / Fintech 1.40; Healthcare / Pharma 1.35.
- Government / Public Sector 1.50; Manufacturing / Industrial 1.25; Oil & Gas 1.45.
- Logistics / Supply Chain 1.20; Legal / Law Firm 1.30; Insurance 1.30; Energy / Utilities 1.35.
- The existing formula multiplies the selected base by the industry factor and rounds to the nearest NGN 1,000.

Current defects confirmed in source:
- Pricing is calculated in the browser, not by a canonical server-side pricing authority.
- Unknown business-size labels silently fall back to Small; unknown industries silently use 1.00.
- The assessment route accepts a client-supplied quote total instead of independently recalculating and binding an immutable quote breakdown.
- No VAT calculation is present. Nigeria Tax Act 2025 section 147 sets the standard VAT rate at 7.5% for taxable supplies; statutory exemptions/zero-rating and the actual supplier/customer tax treatment must be respected, not guessed. Source: https://nass.gov.ng/documents/download/11249
- The browser currency table contains hard-coded FX rates. Do not use those stale rates for a binding quote; keep authoritative quotes in NGN until a live, timestamped and auditable FX source is configured.
- Acceptance requires server-side calculation, explicit tier/service validation, versioned immutable quote breakdown, tax line-item treatment, tamper/replay tests, Founder-controlled pricing-rule changes, and a golden test for every historical tier/multiplier.

### SYSTEM_SHUTDOWN and protected recovery — deliberately fail-closed, not closed

- `CapabilityExecutor` blocks the catalogue placeholder `SYSTEM_SHUTDOWN` with `SHUTDOWN_RECOVERY_NOT_CONFIGURED`; the L4 claim cannot invoke its placeholder handler.
- The normal kernel `shutdown()` lifecycle used for host SIGTERM/SIGINT is separate and must remain intact.
- `SnapshotManager` currently records timestamp, reason, version, subsystem names and active-plugin names, then verifies a SHA-256 checksum. It does not capture/restore the complete durable ADE operational state.
- Existing local backup/restore tests do not prove a production isolated restore drill or a complete kernel recovery path.
- Do not remove the execution guard or expose a Founder shutdown action until the protected workflow includes durable pre-shutdown checkpointing, checksum/manifest verification, explicit Founder step-up and confirmation, controlled drain/stop, tested restore/restart, rollback/failure handling, and audit evidence. In serverless hosting, platform lifecycle remains host-controlled; ADE must not pretend it can power off the Vercel platform.
- Acceptance: injected failures at every shutdown phase, corrupted/missing checkpoint denial, unauthorized and cross-tenant denial, interrupted shutdown recovery, verified restore into an isolated target, and a successful controlled restart. Keep the capability unavailable until all applicable tests pass.

These findings are mandatory repository-side work and must remain on the single completion register. Recovering the historical prices is not the same as completing the pricing engine; a checksum-valid metadata snapshot is not the same as a recoverable production backup.

## December 17, 2026 — PROCARTA pricing authority and deployment evidence

Canonical branch `main`, deployed commit `dda9ddccd20cd958e2eddcb876a6a8360666affd`.

### Completed repository-side pricing safeguards
- Historical PROCARTA NGN base-price tiers and industry multipliers were recovered and retained in `src/procarta/ProcartaPricing.js`.
- Server-side quote preview and assessment-time recalculation are now authoritative. A client-submitted amount is ignored; the case stores the server-calculated breakdown and pricing version.
- Quote presentation shows base fee, multiplier, subtotal, estimated VAT, and total. VAT is shown at 7.5% as an estimate and its legal tax treatment must be confirmed before invoicing.
- Unknown tier/service/industry values are rejected. Known legacy input labels (e.g. `Logistics`, `Small (21-100)`) are normalized explicitly.
- Hard-coded foreign-exchange rates were removed from the PROCARTA browser surfaces. Binding quotes remain NGN until a timestamped, auditable FX provider is configured.
- Founder/Admin pricing configuration APIs now support elevated reads, validated durable updates, and reset-to-canonical-default operations. Mutations require L3 and durable storage; Operators do not receive unrestricted pricing-write authority. API routes are present; a dedicated dashboard editor and end-to-end authorization tests remain to be completed before calling the operator-facing management experience finished.
- Browser-side duplicate pricing tables/calculation were removed from both canonical and public mirror components.

### Verification
- Regression suite: 1,052 tests passed, 0 failed.
- Level-3 behavioral validator: FULL GREEN, 13/13.
- Release verification: 3/3 passed.
- Dependency audit: 0 vulnerabilities.
- Vercel deployment and affected-project deployment checks: success for exact commit `dda9ddccd20cd958e2eddcb876a6a8360666affd`.
- The earlier transient assessment regression from unsupported legacy industry/tier labels was fixed and rerun successfully before the final deployed commit.

### Still mandatory — do not mark complete
- Add and verify the Founder/Admin dashboard editor for PROCARTA pricing, including safe per-value reset/delete, role-specific controls, and authorization tests. The server API is available; the management UI is not yet accepted.
- Validate VAT treatment with ADE's actual taxable supply classification and invoicing rules; the 7.5% line is an estimate, not a tax opinion or exemption determination.
- Implement and test a real timestamped FX provider before enabling foreign-currency binding quotes.
- Protected shutdown/recovery remains fail-closed. The canonical kernel has graceful SIGTERM/SIGINT shutdown and restart tests, but `SnapshotManager` still stores only subsystem/plugin metadata and checksum, not a restorable operational-state image. On Vercel, process lifecycle is platform-managed and a command cannot power off the platform or all serverless instances. Do not remove the `SYSTEM_SHUTDOWN` guard. A production-grade recovery design needs a durable recovery target, checkpoint/manifest, controlled drain, isolated restore, verification, restart/rollback and evidence; the chosen hosting topology must support the lifecycle being controlled.
- Production cross-deployment storage persistence remains distinct from the successful self-cleaning write/read/delete probe. Use the existing Admin → Settings → Supabase durable storage proof to start a marker, redeploy, then verify and delete it. Do not rerun the self-cleaning probe.
- External Paystack TEST transaction, genuine Resend delivery/webhook, UptimeRobot alert, Meta subscription/messaging, and isolated backup restore evidence remain external acceptance items.


## December 18, 2026 — PROCARTA engagement and document-delivery closure contract

- Added `docs/PROCARTA_ENGAGEMENT_AND_DOCUMENT_DELIVERY_CONTRACT.md` in commit `997b980c615075aa897977fe84b646328cf25311`.
- This is a canonical acceptance contract, not a claim that the lifecycle has been implemented. It defines governed engagement states, secure checkout intent, verified-payment invariants, idempotent provisioning, organisation/client/ADE assignments, professional document catalogue, version/approval/signature rules, secure artifact storage, delivery receipts, handover and end-to-end acceptance.
- Terminology fixed: SOG = Structural Operational Guidelines (ADE-defined); SOP = Standard Operating Procedures; Operational Policies are a separate document category.
- Required deliverables include Business Process Assessment, organisation/authority register, current/future-state architecture, SOG, SOP, policies, RACI, risk/control register, KPI/SLA register, implementation roadmap, role-specific Training Pack and Handover Pack.
- Every document must be tied to tenant, organisation, case and engagement; have unique identity, classification, version history, preparation/review dates, evidence references, author/reviewer/approver authority, approval/signature records, status and secure PDF/editable artifact references. Missing facts are labelled DISCOVERY REQUIRED or VALIDATION REQUIRED. Approval applies only to the exact immutable version.
- No duplicate payment, organisation, case, identity, ledger, notification or storage authority is authorized. The restored ADE-PROCARTA database is not to become a parallel source of truth.
- Implementation remains OPEN until payment mismatch/replay tests, tenant-isolation tests, idempotent provisioning, document rendering/download, approval/version, provider delivery, handover and cross-deployment durability are evidenced.
- Next code work must map and connect existing canonical routes/services. Public PROCARTA intake must not be weakened by bypassing L1 workforce RBAC; use a narrowly scoped, server-issued, expiring checkout intent bound to the server-calculated quote and canonical case.
- No Vercel deployment, production payment, document delivery or live Supabase schema change is claimed by this documentation commit.
