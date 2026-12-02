# ADE Final Engineering Closeout

Date: 2026-12-02
Repository: `F:\ADE-APP-SYS` (`mfisch007-rgb/ade-app-sys`, branch `main`)
Starting HEAD: `9d78e5a67e65f6f05c33824e33cc7a98c2c3a53f`
Scope: local completion directive; no production deployment, no credential
collection, no destructive git or database operations.

## A. Outcome

Local implementation, hardening, and verification are complete. The handover
includes a fail-closed live-messaging entitlement, hybrid mobile/Business
WhatsApp adapters, tenant-scoped session routes, admin QR/code UI, webhook
verification, tests, and release artifact refresh.

Live WhatsApp connectivity is **not verified**. No real QR was scanned, no real
message was sent, and no Meta Cloud API credentials were available. The system
therefore makes no claim of live WhatsApp or trading connectivity. Owner actions
are in `ADE_FINAL_OWNER_MOBILE_ACTIONS.md`.

## B. Preserved starting state

- Starting HEAD matched `9d78e5a`, and local `main` was synchronised with
  `origin/main`.
- Pre-existing runtime edits `.ade_capability_store.json` and
  `data/audit_ledger.json` were left intact and are not part of the reviewed
  source change set.
- Local-only/untracked handoff ZIPs, `auth/`, `src/queue/`, `workers/`, `node`,
  and `debug.log` were preserved. Git ignore rules were added for `auth/`,
  `/node`, and `debug.log`; no local-only file was deleted.
- No `git reset`, `git clean`, `git stash`, force push, blanket `git add`, or
  destructive checkout/restore was used.
- Legacy `src/whatsapp/whatsappClient.js` and `src/routes/whatsapp.js` remain
  broken and unmounted; the canonical AWBULI session integration was used
  instead.

## C. Completed engineering changes

### C1. Entitlement bypass fixed

- Added `src/commerce/AwbuliMessagingEntitlement.js`.
- Resolves the runtime tier through `CommercialEntitlement.resolveRuntimeTier`
  and then calls `CommercialEntitlement.check({ capability: "messaging" })`.
- Community is denied by the canonical `COMMERCIAL_GATES.messaging` policy;
  TRIAL/PAID/ENTERPRISE can pass.
- Missing authority returns `ENTITLEMENT_AUTHORITY_UNAVAILABLE`; a thrown check
  returns `ENTITLEMENT_CHECK_FAILED`. Both fail closed. An explicit denial keeps
  its canonical reason and is not overwritten.
- `src/app.js` now wires this authority into `awbuliMessaging` instead of
  passing an unconditional `allowed: true`.

### C2. Hybrid WhatsApp session layer

- `src/awbuli/WhatsAppSessionService.js`:
  - tenant guards on read and mutation paths;
  - `MOBILE` / `BUSINESS_API` connection propagation to every adapter call;
  - linked number must match the registered sender line
    (`LINKED_NUMBER_MISMATCH`);
  - pairing QR/code hints are memory-only, never persisted;
  - inbound/outbound preparation, provider webhook ingestion, delivery polling,
    reconnect, suspend/disconnect, and graceful `shutdown()`;
  - public configuration status exposes environment variable names and
    configured booleans, never secret values.
- `src/awbuli/WhatsAppSessionAdapter.js`: built-in hybrid adapter is the default;
  an external adapter module still takes precedence; built-in resolution can be
  disabled with `ADE_WHATSAPP_BUILTIN_ADAPTER=0`.
- `src/awbuli/HybridWhatsAppAdapter.js`: routes `MOBILE` to Baileys and
  `BUSINESS_API` to the Meta adapter.
- `src/awbuli/BaileysWhatsAppAdapter.js`: lazy imports, per-session auth
  directories, QR data URL and pairing-code generation, inbound/status tracking,
  outbound delivery polling, reconnect/disconnect, local auth revocation on
  disconnect. Injectable socket factory/dependencies make it unit-testable.
- `src/awbuli/BusinessWhatsAppAdapter.js`: Meta Cloud API configuration from
  server environment, `X-Hub-Signature-256` HMAC verification over the raw body,
  idempotent webhook receipts, GET challenge verification, send/delivery status,
  inbound-test preparation, reconnect/health. Missing credentials fail closed.
- `src/ingestion/WhatsAppNumberRegistry.js`: added `matchesNumber()` fingerprint
  verification for the adapter-confirmed number.
- `src/server.js`: adapter shutdown is included in graceful process shutdown.
- `.env.example`, `README.md`: hybrid configuration and operator flow documented.
- `public/admin/index.html`: connection selector, QR `<img>` and pairing-code
  display, polling while verifying, refresh/new QR/code controls, prepare/verify
  inbound test, outbound test, and connection column.

### C3. API surface

Tenant-aware session lifecycle routes were updated, and these additive routes
were added:

- `GET  /api/v1/admin/awbuli/provider-config`
- `GET  /api/v1/admin/awbuli/sessions/:id/pairing`
- `POST /api/v1/admin/awbuli/sessions/:id/pairing/refresh`
- `POST /api/v1/admin/awbuli/sessions/:id/test/inbound/prepare`
- `GET  /api/v1/webhooks/whatsapp/provider` (challenge)
- `POST /api/v1/webhooks/whatsapp/provider` (signed ingestion)

Error codes map to appropriate HTTP statuses for entitlement denial, tenant
mismatch, missing authority, number mismatch, and provider configuration errors.

### C4. Dependencies and artifact

- Added and locked `@whiskeysockets/baileys@^7.0.0` (installed stable 7.0.0,
  avoiding the reported 7.0.0-rc.9 spoofing advisory) and `qrcode@^1.5.4`.
- `npm ls --depth=0` confirmed both direct dependencies are present.
- `npm run verify:release` rebuilt the tracked Community artifact:
  - `dist/ade-community-edition.zip`: 22,305,719 bytes
  - SHA-256: `fba16e7e1af00e006b9913ef45ad836e9df956d069c972824ed31cf84269c8c9`
  - `dist/build-manifest.json` updated; its commit SHA records the starting HEAD
    (`9d78e5a`), consistent with the repository's existing build-then-commit
    convention.

## D. Tests and verification evidence

- Baseline suite before changes: 869 passing.
- Final `npm test`: **881 passing, 0 failing** (12 new tests:
  6 entitlement, 6 adapter), including the previously flaky HTTP lifecycle test.
- `npm run validate`: **13/13, 100%** (kernel boot, stores, events, workflow,
  telemetry, failure isolation, deterministic missing dependency, shutdown,
  restart).
- `npm run verify:release`: **3/3 passed**, including Community artifact build.
- Inline admin script syntax validated; server boot is exercised by tests.
- New adapter tests use fake fetch/socket dependencies, so they verify adapter
  logic and fail-closed behavior, not WhatsApp/Meta availability.

### Transient `ECONNRESET` remediation

`tests/security/g18-14-http-lifecycle.test.mjs` previously assumed a hardcoded
ephemeral port could be rebound and fetched immediately. It now:

- reserves a deterministic free port with `node:net`;
- waits for readiness using `AbortSignal.timeout(1000)` rather than an
  ungoverned fetch.

The test passed in the final full suite; the transient `ECONNRESET` was not
reproduced. No global retry was added to production code.

## E. Security review

- CLI/test-only entitlements cannot be forged into live approval: live transport
  still requires the canonical commercial authority plus provider gate and health
  states.
- Tenant-scoped session lookup prevents cross-tenant pairing, send, reconnect, or
  disconnect.
- Webhook POST requires valid HMAC over the raw body before ingestion; duplicate
  provider event IDs are ignored.
- QR payloads, pairing codes, auth state, access tokens, app secrets, and signing
  secrets are not returned by API responses or persisted in the runtime config.
- Raw phone numbers remain masked/fingerprinted in status/log contexts.
- No secret was added to a tracked file; `.env.example` contains names and
  placeholders only.
- Rate limiting remains in place on the admin/session surface; the provider
  webhook deliberately relies on signature verification and provider retry
  semantics rather than the low public request budget.

## F. Trading / editions reconciliation

The audit confirmed the existing truthful presentation rather than requiring new
trading code:

- Trading/Forex/binary/bookmaker/gaming/Aviator surfaces retain
  simulated/educational labels and provider-gated live paths.
- Existing truthfulness/hardening tests remain in the suite: binary broker
  truthfulness, market adapters, trading hardening, identity routes, paper
  trading, and venue verification.
- No live venue connectivity is claimed; no credentials were added.

## G. Limitations and external blockers

1. Real QR/pairing against WhatsApp servers requires the owner phone and explicit
   authorisation; not performed here.
2. Real Business API verification requires Meta Cloud API credentials, a public
   HTTPS webhook, and provider-side delivery; not available here.
3. End-to-end webhook delivery from Meta was not exercised.
4. Mobile linked-device support uses the unofficial Baileys multi-device
   protocol, with account-restriction risk accepted by the owner before go-live.
5. AWBULI live messaging remains denied in Community by policy; an owner/admin
   must grant AWBULI TRIAL/PAID/ENTERPRISE before pairing can succeed. A Founder
   cannot self-grant (`SELF_GRANT_FORBIDDEN`); use another Admin/Founder or an
   explicit PILOT/PROFESSIONAL pilot deployment.
6. Live delivery evidence (`DELIVERED`/`READ`) is required by the service; an
   accepted send alone does not reach LIVE.
7. The `AWBULI_WHATSAPP` provider gate must be separately registered, verified,
   and ENABLED; otherwise Go LIVE fails with `PROVIDER_GATE_NOT_ENABLED`.
8. This environment does not prove production hosting, DNS/TLS, or remote
   provider behavior.

## H. Repository / release state

- Review and commit are limited to the intended source, test, dependency,
  documentation, ignore, and release-artifact files.
- Local runtime files (`.ade_capability_store.json`, `data/audit_ledger.json`),
  handoff ZIPs, `src/queue/`, `workers/`, and auth material must remain outside
  the commit.
- A safe push to `origin main` is attempted only after the reviewed commit. If
  GitHub authentication is unavailable, the push is reported as failed rather
  than bypassed or forced.

## I. Rollback

- Source rollback: revert the reviewed commit (or redeploy the previous commit).
  No database migration or destructive schema change is part of this work.
- Configuration rollback: unset the AWBULI WhatsApp/Meta environment variables
  and restart; built-in adapters then report configuration unavailable and fail
  closed. Set `ADE_WHATSAPP_BUILTIN_ADAPTER=0` to disable built-ins.
- Session rollback: disconnect/publish-off the WhatsApp session and remove the
  linked device in WhatsApp; local `auth/` material can then be cleared.
- The rebuilt `dist/` artifact can be restored from the prior commit if the new
  artifact is not the desired release candidate.

## J. Next steps for release owner

1. Follow `ADE_FINAL_OWNER_MOBILE_ACTIONS.md` to grant entitlement and perform
   the real mobile or Business API verification.
2. Confirm the deployed server has the expected environment names and public
   webhook URL.
3. Keep the session below LIVE until inbound and outbound delivery tests pass.
4. Record exact provider evidence and any failure in the operational log; do not
   convert simulated or catalog state into a live claim.
