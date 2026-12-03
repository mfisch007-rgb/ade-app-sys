# ADE Provider Integration Register

Date: 2026-12-03
Repository: `F:\ADE-APP-SYS`
Production host: `https://ade-apex-community.vercel.app`

Status vocabulary:

- **WIRED** - code path exists and is covered by repository tests.
- **CONFIGURED** - required names/state are present; no live claim.
- **LIVE AND VERIFIED** - a genuine external handshake/test passed.
- **WAITING FOR CREDENTIALS** - owner/provider input is absent.
- **WAITING FOR PROVIDER APPROVAL** - external approval or account is absent.
- **NOT APPLICABLE** - not used by this edition/deployment.
- **OPTIONAL** - does not block Community operation.

No entry below is marked LIVE unless a genuine external test was performed.
None of the external providers were live-tested in this environment.

## 1. Messaging

| Provider | Path | Configuration | Repository evidence | Current state | Next action |
| --- | --- | --- | --- | --- | --- |
| Meta WhatsApp Cloud API | `src/awbuli/BusinessWhatsAppAdapter.js` | `ADE_WHATSAPP_BUSINESS_PHONE_NUMBER_ID`, `ADE_WHATSAPP_BUSINESS_ACCESS_TOKEN`, `ADE_WHATSAPP_BUSINESS_APP_SECRET`, `ADE_WHATSAPP_BUSINESS_VERIFY_TOKEN`, optional account ID/API version | `tests/awbuli-whatsapp-adapters.test.js`, `tests/awbuli-whatsapp-session.test.js`, `tests/awbuli-whatsapp-entitlement.test.js` | WIRED; WAITING FOR CREDENTIALS | Set server-side credentials, register webhook, connect, inbound/outbound tests, Go LIVE |
| AWBULI official bridge | `src/awbuli/HybridWhatsAppAdapter.js`, provider gate | `AWBULI_API_URL`, `AWBULI_API_KEY` | `tests/awbuli-provider-activation.test.js` | WIRED; OPTIONAL; NOT CONFIGURED | Configure only for an official bridge you operate |
| Baileys linked device | `src/awbuli/BaileysWhatsAppAdapter.js` | `ADE_WHATSAPP_MOBILE_ENABLED=1`, optional `ADE_WHATSAPP_AUTH_DIR` | `tests/awbuli-whatsapp-adapters.test.js`, `tests/awbuli-whatsapp-session.test.js` | WIRED; DISABLED BY DEFAULT; UNOFFICIAL | Opt in only with an authorised account and accepted risk |
| WhatsApp webhook | `src/app.js`, `src/awbuli/WhatsAppSessionService.js` | Public HTTPS URL, verify token, app secret | Adapter/session tests | WIRED; NOT EXERCISED BY META | Register in Meta app and verify challenge/signature delivery |

Provider gate policy: `AWBULI_WHATSAPP` auto-registers, configures, verifies
and enables when credentials are present. It never overrides owner suspension.
Gate enablement is not live connectivity.

## 2. Commerce and payments

| Provider | Path | Configuration | Repository evidence | Current state | Next action |
| --- | --- | --- | --- | --- | --- |
| Paystack | `src/payments/PaymentService.js`, `src/payments/PaystackProvider.js` | `PAYSTACK_SECRET_KEY` / scoped vault secret; public key if used | `tests/payments/*`, `tests/security/*` | WIRED; DISABLED; WAITING FOR CREDENTIALS | Configure test keys, complete sandbox payment and verified callback; only then consider LIVE |
| Edition/commercial gates | `src/core/EditionPolicy.js`, `src/commerce/CommercialEntitlement.js` | No external credential | `tests/edition-capability-matrix.test.js` | VERIFIED IN REPOSITORY | None for Community messaging |

Payments are optional. Community operation must not depend on Paystack.

## 3. Storage, identity and email

| Provider | Path | Configuration | Repository evidence | Current state | Next action |
| --- | --- | --- | --- | --- | --- |
| Supabase durable storage | `src/storage/SupabaseStorageAdapter.js`, `src/storage/createStorageProvider.js` | `ADE_STORAGE_PROVIDER=supabase`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_TABLE` | `tests/storage/*`, `tests/g17-durable-storage.test.js` | WIRED; production env names present; live read/write not re-verified here | Verify a write/read survives redeploy; confirm backup/restore |
| Local filesystem storage | `src/storage/LocalStorageAdapter.js` | Default in development | `tests/storage/*` | VERIFIED IN REPOSITORY; NOT DURABLE IN SERVERLESS | Use only for development |
| Owner authentication | `src/security/*`, identity routes | `ADE_ADMIN_PIN_HASH`, optional recovery hash, RSA key pair | `tests/security/*`, `tests/g18-14-http-lifecycle.test.mjs` | CONFIGURED (hash name present); live login not attempted here | Sign in with PIN step-up and verify readiness route |
| Resend email | `src/notification/ResendEmailConnector.js` | `RESEND_API_KEY`, `EMAIL_SENDER` | `tests/notification/*` | WIRED; `RESEND_API_KEY` name present; sender/verified delivery not confirmed | Set sender, send one genuine test email, confirm delivery |

## 4. AI providers

| Provider | Path | Configuration | Current state | Next action |
| --- | --- | --- | --- | --- |
| Google Gemini | `src/ai/UniversalAIGateway.js` | `GEMINI_API_KEY` | WIRED; WAITING FOR CREDENTIALS | Optional |
| Groq | `src/ai/UniversalAIGateway.js` | `GROQ_API_KEY` | WIRED; WAITING FOR CREDENTIALS | Optional |
| DeepSeek | `src/ai/UniversalAIGateway.js` | `DEEPSEEK_API_KEY` | WIRED; WAITING FOR CREDENTIALS | Optional |
| Qwen / DashScope | `src/ai/UniversalAIGateway.js` | `QWEN_API_KEY` | WIRED; WAITING FOR CREDENTIALS | Optional |
| Offline lexical engine | `src/ai/UniversalAIGateway.js` | None | VERIFIED FALLBACK; labelled deterministic | None |

AI is optional for Community and never required for kernel boot or core
operations. An unconfigured provider is reported honestly, never as online.

## 5. Trading, binary and Forex

| Provider | Path | Configuration names | Current state | Next action |
| --- | --- | --- | --- | --- |
| FBS (MT4/MT5) | `src/trading/adapters/FBSAdapter.js` | `FBS_API_TOKEN`, `FBS_API_URL`, `FBS_MT5_LOGIN`, `FBS_MT5_PASSWORD`, `FBS_MT5_SERVER`, `FBS_ACCOUNT_ID` | WIRED; PAPER/CATALOG; WAITING FOR CREDENTIALS | Approved account, official handshake, real verification |
| Deriv | `VenueRegistry` catalog | `DERIV_API_TOKEN` | CATALOG; NOT CONFIGURED | Approved account and official API |
| Pocket Option | `src/trading/adapters/PocketOptionAdapter.js` | `POCKET_OPTION_SSID`, `POCKET_OPTION_DEMO_SSID`, `POCKET_OPTION_API_URL` | WIRED; PAPER/CATALOG; WAITING FOR CREDENTIALS | Confirm provider terms; configure operator SSID; verify handshake |
| IQ Option | `src/trading/adapters/IQOptionAdapter.js` | `IQ_OPTION_SSID`, `IQ_OPTION_API_URL` | WIRED; PAPER/CATALOG; WAITING FOR CREDENTIALS | Confirm provider terms; configure operator SSID; verify handshake |
| ExpertOption | `src/trading/adapters/ExpertOptionAdapter.js` | `EXPERT_OPTION_TOKEN`, `EXPERT_OPTION_API_URL` | WIRED; PAPER/CATALOG; WAITING FOR CREDENTIALS | Approved account and official handshake |
| Quotex | `VenueRegistry` catalog | `QUOTEX_API_TOKEN` | CATALOG; NOT CONFIGURED | Approved account and official API |

Trading engines remain paper/educational until a venue reaches `VERIFIED` and
an explicit entitlement exists. `FounderSignalEngine.executeLive()` always fails
closed with `BROKER_NOT_CONFIGURED`; no live order path is claimed.

Note: Pocket Option and IQ Option adapters contain an optional browser-session
SSID extraction path. It is operator-controlled, not exercised live here, and
must only be used where the provider's terms permit it. It is not an
anti-detection or ToS-evasion feature.

## 6. Sports, bookmaker and gaming

| Provider | Path | Configuration names | Current state | Next action |
| --- | --- | --- | --- | --- |
| SportyBet | `src/trading/adapters/SportyBetAdapter.js` | `SPORTYBET_FEED_URL`, `SPORTYBET_API_URL`, `SPORTYBET_API_KEY` | WIRED; CATALOG; WAITING FOR CREDENTIALS | Official/operator feed approval |
| BetPawa | `src/trading/adapters/BetPawaAdapter.js` | `BETPAWA_FEED_URL`, `BETPAWA_API_URL`, `BETPAWA_API_KEY` | WIRED; CATALOG; WAITING FOR CREDENTIALS | Official/operator feed approval |
| BetKing | `src/trading/adapters/BetKingAdapter.js` | `BETKING_FEED_URL`, `BETKING_API_URL`, `BETKING_API_KEY`, `BETKING_B2B_URL`, `BETKING_B2B_KEY` | WIRED; CATALOG; WAITING FOR CREDENTIALS | Official/operator feed approval |
| Bet9ja | `src/trading/adapters/Bet9jaAdapter.js` | `BET9JA_FEED_URL`, `BET9JA_API_URL`, `BET9JA_API_KEY` | WIRED; CATALOG; WAITING FOR CREDENTIALS | Official/operator feed approval |
| BangBet | `VenueRegistry` catalog | `BANGBET_FEED_URL` | CATALOG; NOT CONFIGURED | Official/operator feed approval |
| Betway | `VenueRegistry` catalog | `BETWAY_FEED_URL` | CATALOG; NOT CONFIGURED | Official/operator feed approval |
| BetNaija | `VenueRegistry` catalog | `BETNAIJA_FEED_URL` | CATALOG; NOT CONFIGURED | Official/operator feed approval |

Gaming execution requires jurisdiction, provider and responsible-gaming
approval. No scraping, automation against terms, or anti-bot evasion is
implemented as a supported path.

## 7. Market data and analytics

| Capability | Path | Current state | Next action |
| --- | --- | --- | --- |
| Market data registry | `src/trading/MarketDataRegistry.js` | WIRED; 8 adapters wired in `src/app.js` | None for catalog; connect a real provider for live data |
| Sports data bus | `src/trading/SportsDataBus.js` | WIRED; deterministic fixture identity | Connect approved feeds |
| Aviator analytics | `src/trading/AviatorAnalyticsEngine.js`, `AviatorHistoryStore.js` | VERIFIED ANALYTICS; no prediction/automation claim | Owner supplies history or official export |
| Signal quality/risk | `src/trading/SignalQualityGate.js`, `FounderSignalEngine.js` | VERIFIED IN REPOSITORY | None |
| Paper execution/ledger | `FounderSignalEngine`, `BrokerComparisonStore` | VERIFIED IN REPOSITORY; PAPER ONLY | None |

## 8. Browser, network and infrastructure

| Provider | Path | Configuration | Current state | Next action |
| --- | --- | --- | --- | --- |
| Personal browser | `src/browser/PersonalBrowserService.js` | `ADE_BROWSER_PROFILE_DIR`, approved URLs | WIRED; NOT APPLICABLE ON SERVERLESS VERCEL | Run on an approved worker host with owner permission |
| In-process queue/event bus | kernel `EnterpriseEventBus`, `OfflineQueueEngine` | None | VERIFIED IN REPOSITORY | None |
| External Redis/Bull workers | local untracked drafts | `REDIS_URL` etc. | NOT DEPLOYED / NOT CANONICAL | Not required; do not deploy the drafts as-is |
| Vercel hosting | `api/index.js`, `vercel.json` | Vercel project/environment | DEPLOYED (see acceptance matrix) | Confirm final commit and readiness route |
| GitHub source | remote `mfisch007-rgb/ade-app-sys` | `main` branch | VERIFIED REMOTE | Confirm final push and deployment |
| External uptime monitoring | hosting/provider account | Monitor URL and alert recipient | NOT CONFIGURED | Optional; add monitor and confirm one alert |
| Backups | Supabase/hosting account | Provider schedule; `ADE_BACKUP_VERIFIED=1` only after drill | NOT VERIFIED | Perform restore drill and record evidence |

## 9. Truth boundaries

- A configured name is not a working provider.
- A registered adapter is not a connection.
- A paper trade is not a live trade.
- A QR scan is not a verified session; inbound, acknowledged outbound and LIVE
  are required.
- A payment redirect is not a verified settlement; a signed webhook or verified
  transaction is required.
- No provider was live-tested in this environment.
