# ADE System Readiness and Configuration Guide

Date: 2026-12-03
Repository: `F:\ADE-APP-SYS`
Production host: `https://ade-apex-community.vercel.app`

This guide explains how to read the central readiness surface, configure each
provider without exposing secrets, and distinguish configuration from genuine
live verification.

## 1. The single readiness surface

- Admin UI: **Providers** page.
- API: `GET /api/v1/system/readiness` or
  `GET /api/v1/admin/system/readiness`.
- Authentication: L2 owner/admin session with PIN step-up. An unauthenticated
  request must be rejected; it must never return configuration data.
- The API performs no network calls and never returns secret values. It returns
  credential **names**, presence booleans, provider state, and the next owner
  action.

Every item separates:

| Field | Meaning |
| --- | --- |
| `configured` | The required names/state are present. |
| `validated` | A genuine verification or live test has passed. |
| `status` | The canonical readiness state. |
| `mandatory` / `optional` | Whether it blocks the edition's core operation. |
| `automaticallyConfigurable` | ADE can complete the step when requirements exist. |
| `ownerAction` | The exact remaining human/provider action. |
| `autoResume` | Whether the step retries automatically. |

Overall status is the highest-priority mandatory issue, in this order:
`FAILED -> WAITING FOR OWNER ACTION -> WAITING FOR CREDENTIALS ->
WAITING FOR PROVIDER APPROVAL -> VERIFICATION REQUIRED ->
AUTOMATICALLY CONFIGURING -> READY`.

`LIVE AND VERIFIED` is used only when a genuine live test has passed. It is
never inferred from credentials or configuration.

## 2. Current production configuration (names only)

The local Vercel production environment snapshot contains these names; values
were not read or copied:

- Platform: `ADE_RUNTIME_MODE`, `ADE_DEMO_MODE`, `ADE_STORAGE_PROVIDER`
- Durable storage: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
  `SUPABASE_STORAGE_TABLE`
- Owner authentication: `ADE_ADMIN_PIN_HASH`
- Signing/security: `ADE_PRIVATE_KEY`, `ADE_PUBLIC_KEY`
- Credential vault: `ADE_CREDENTIAL_STORE_FILE`
- Email: `RESEND_API_KEY`

No AWBULI, Meta, Paystack, broker, bookmaker, gaming or external monitoring
credentials were present in that snapshot. Production readiness therefore
reports those as waiting/optional instead of claiming them live.

## 3. AWBULI WhatsApp configuration

### 3.1 Community inclusion

AWBULI messaging is included in every edition, including Community. No Access
grant is required for the messaging entitlement. Automation, integrations and
advanced analytics remain separately gated.

### 3.2 Automatic provider gate

When credentials are present, ADE:

1. Detects Meta Cloud API first, then an owner-operated AWBULI bridge.
2. Registers `AWBULI_WHATSAPP` if it does not exist.
3. Configures the provider with base URL and credential **names** only.
4. Runs the existing syntactic verification.
5. Enables the gate with an explicit system actor and audit reason.

Controls:

- `ADE_AWBULI_AUTO_PROVIDER_GATE=0` disables automatic activation. The owner
  must then register, configure, verify and enable the gate manually.
- An owner `SUSPENDED` gate is never overridden.
- Automatic enablement is **not** a live claim. The readiness status moves to
  `VERIFICATION REQUIRED`, not `LIVE`.

### 3.3 Official Meta Cloud API

Set these server-side:

```text
ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID
ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN
ADE_WHATSAPP_BUSINESS_APP_SECRET
ADE_WHATSAPP_BUSINESS_VERIFY_TOKEN
ADE_WHATSAPP_BUSINESS_ACCOUNT_ID        # optional
ADE_WHATSAPP_BUSINESS_API_VERSION       # optional, default v23.0
```

Webhook:

```text
https://ade-apex-community.vercel.app/api/v1/webhooks/whatsapp/provider
```

The GET challenge requires the matching verify token. POST events require a
valid `X-Hub-Signature-256` HMAC over the raw body. Duplicate provider event IDs
are ignored.

### 3.4 Optional official BSP bridge

```text
AWBULI_API_URL
AWBULI_API_KEY
```

Use only for an official bridge you already operate. The readiness entry is
`NOT APPLICABLE` until this mode is configured.

### 3.5 Optional linked-device transport

```text
ADE_WHATSAPP_MOBILE_ENABLED=1
```

This is opt-in and uses Baileys, an unofficial WhatsApp Web multi-device
library. It carries account-restriction risk. It is disabled by default. Live
status still requires independent linked-device confirmation, a genuine inbound
message, an outbound test with `DELIVERED` or `READ`, and Go LIVE.

### 3.6 Readiness sequence

| Stage | Status | Meaning |
| --- | --- | --- |
| No credentials | `WAITING FOR CREDENTIALS` | Set the listed names server-side. |
| Credentials present, auto on | `AUTOMATICALLY CONFIGURING` then `VERIFICATION REQUIRED` | Gate enabled after syntactic verification. |
| Gate enabled, no live session | `VERIFICATION REQUIRED` | Connect number and complete genuine tests. |
| Inbound + acknowledged outbound + LIVE | `LIVE AND VERIFIED` | Genuine live delivery evidence exists. |
| Owner suspension | `WAITING FOR OWNER ACTION` | Review the decision trail and re-enable explicitly. |
| Invalid base URL/credential shape | `FAILED - ACTION AVAILABLE` | Correct the shape and retry verification. |

## 4. Durable storage and authentication

### 4.1 Storage

Production requires a durable provider. For Supabase:

```text
ADE_STORAGE_PROVIDER=supabase
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
SUPABASE_STORAGE_TABLE
```

Never expose the service-role key to the browser. After configuration, write a
configuration value, restart/redeploy, and confirm it is still present. Local
ephemeral storage is acceptable only for development.

### 4.2 Owner authentication

```text
ADE_ADMIN_PIN_HASH
```

Set only the hash server-side. The readiness API requires L2 authentication;
an unauthenticated request must return `401`/`403`, never readiness data.

## 5. Payments, email, trading and gaming

### 5.1 Paystack (optional)

Configure only when paid upgrades are offered. Use separate TEST and LIVE
credentials; the provider refuses mismatched key prefixes. Complete a sandbox
payment and a verified webhook callback before switching to LIVE. Community
operation must not depend on payments.

### 5.2 Resend email (optional)

```text
RESEND_API_KEY
EMAIL_SENDER
```

Send one genuine test email and confirm delivery. Absence of email must not
block core operations.

### 5.3 Trading and gaming (optional, provider-gated)

- Trading venues are catalogued with required credential names.
- Live execution requires an approved provider and real account verification.
- Paper/educational results are never live trades.
- Aviator analytics do not predict the next crash and do not automate betting.
- Bookmaker/gaming surfaces require jurisdiction, provider and responsible-gaming
  approvals.

### 5.4 Browser and network

`PersonalBrowserService` isolates owner profiles, approves URLs, enforces idle
timeout and audits sessions. Serverless Vercel has no persistent browser
profile, so browser workflows require an approved worker host. SSID/browser
session credentials, when a provider adapter supports them, are operator-supplied
and never committed or returned.

## 6. Backups, monitoring and queues

- Backups: confirm the hosting/database schedule, perform one restore drill, then
  set `ADE_BACKUP_VERIFIED=1`. Without it, production readiness remains
  `WAITING FOR OWNER ACTION`.
- Monitoring: internal telemetry is available through the event bus. External
  uptime alerting is optional and requires an owner account.
- Queues: the in-process event bus, workflow engine and offline queue engine are
  the canonical infrastructure. Redis/Bull workers are not required and the
  local experimental `src/queue/` and `workers/` drafts are not deployed.

## 7. Deployment and verification procedure

1. Set environment names/values in the Vercel project, never in Git.
2. Redeploy.
3. Verify public health:

   ```text
   https://ade-apex-community.vercel.app/api/v1/health
   ```

   Confirm `build.commit` matches the intended deployment and the kernel reports
   healthy subsystems.
4. Sign in and open **Providers**, or call the authenticated readiness API.
5. Confirm unauthenticated readiness access is rejected.
6. Complete the genuine provider tests described in
   `ADE_FINAL_OWNER_MOBILE_ACTIONS.md`.
7. Record the evidence (timestamp, operator, provider, result, error) in the
   acceptance matrix. Do not change a status to LIVE without that evidence.

## 8. Troubleshooting

| Symptom | Check |
| --- | --- |
| Readiness 404 | The deployment does not include the readiness route; verify commit. |
| Readiness 401/403 | Expected without an L2 session; sign in with PIN step-up. |
| AWBULI `WAITING FOR CREDENTIALS` | Compare the missing names in the response with the server environment. |
| Gate enabled but adapter not configured | Credentials were removed or incomplete; restore names and restart. |
| `FAILED - ACTION AVAILABLE` | Inspect `reason`, correct base URL/credential shape, retry verification. |
| `WAITING FOR OWNER ACTION` | A gate is suspended or backups are unverified; review and act explicitly. |
| `VERIFICATION REQUIRED` | Configuration is present but no genuine live test passed. |
| No outbound delivery | Meta template/service-window policy or an invalid recipient; inspect provider error. |
| QR expired | Generate a new QR/pairing code. |

## 9. Security rules

- Never commit secrets, QR payloads, pairing codes, auth state, tokens or
  service-role keys.
- Never paste secrets into the admin UI, chat or screenshots.
- The API returns names and presence only.
- Automatic activation is auditable and cannot override owner suspension.
- Readiness is not a marketing surface: a missing external prerequisite is shown
  as waiting/blocked, never as live.
