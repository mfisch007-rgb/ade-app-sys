# CSP Report-Only Rollout

## Purpose and safety boundary

This phase adds an opt-in Content-Security-Policy-Report-Only header for observation. The existing enforcing Content-Security-Policy remains unchanged, including its current inline/eval allowances and source lists. No enforcement tightening is included.

## Activation

- Default: disabled; no report-only header is emitted unless ADE_CSP_REPORT_ONLY=1.
- Optional policy override: ADE_CSP_REPORT_ONLY_POLICY supplies the exact report-only policy string.
- Without an override, ADE emits a stricter observation policy that omits unsafe-inline and unsafe-eval from script/style sources.
- The report-only header does not block execution and does not enable any provider, payment, broker, or customer capability.

## Observation and compatibility assessment

1. Enable report-only in a non-production Preview environment first, using a policy suitable for the tested routes.
2. Capture browser console violations and, if a reporting endpoint is configured externally, correlate reports with route, build SHA, browser, and release.
3. Exercise sign-in, Founder/Admin consoles, PROCARTA, AWBULI, document/PDF flows, charts, media, uploads, and permitted third-party integrations.
4. Classify each violation as required, avoidable, or unexpected. Do not add broad wildcard sources to silence reports.
5. Record compatibility findings and affected routes before proposing any enforcing-policy change.

## Staged migration

1. Inventory inline scripts/styles and dynamic evaluation. Identify ownership and execution paths.
2. Move inline scripts to same-origin external modules where practical; otherwise use per-response nonces or stable hashes with a documented lifecycle.
3. Replace runtime string evaluation with explicit module/function boundaries. Do not remove existing allowances until route-level regression testing passes.
4. Repeat report-only observation across Preview and a controlled production observation window.
5. Propose a separate, reviewed enforcement change with an explicit rollback plan. Report-only success is not authorization to tighten enforcement.

## Approval gates

- Keep the current enforcing header unchanged during this phase.
- Do not copy Production signing keys or secrets into Preview to test CSP.
- Do not change Vercel environment variables or Production configuration as part of this PR.
- Any future enforcing-policy change requires separate approval and evidence-backed compatibility review.
