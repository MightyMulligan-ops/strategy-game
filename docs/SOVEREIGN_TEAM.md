# Sovereign autonomous development team v1.0

This is the current operating guide for owner-authorized Sovereign team work.
The owner requests autonomous implementation, testing, bounded repair,
integration and PR delivery, with escalation only for material security risk,
missing permissions, destructive operations, major gameplay decisions or scope
changes. That authority covers this configuration and its reviewable delivery;
it does not turn backlog text into permission or activate paid execution.
Historical prompts and evidence remain available under their original scope.

## Current activation state

| Capability | State and boundary |
|---|---|
| Native team roles | Project files prepared for current local Codex clients; the parent chat coordinates one feature with at most two specialists, high reasoning |
| Owner-authorized intake | Non-paid trusted workflow freezes one open issue's exact digest and main baseline; no model launch or execution reservation |
| Implementation and PR delivery | Existing authorized Codex chat, isolated checkout, explicit ownership, required checks and draft publication |
| Unattended paid execution | BLOCKED pending current billing/control verification; no API execution is activated by this setup |
| Conditional merging | Trusted verification/merge workflow fails closed until protection, approval and current-head checks are verified; activation remains gated |
| Production deployment | BLOCKED: no trusted production deployment workflow or verified target exists |

Read-only GitHub inspection on 2026-12-01 found active main ruleset 27421176,
no bypass actors, deletion/force-push denial, required PRs and GitHub Actions
checks named **Application checks** and **PostgreSQL integration tests**.
Strict up-to-date checks are false, which does not satisfy the new merge gate. The required approval count is zero; routine review remains optional under the owner policy. The read-only effective-rules API is available; the legacy protection API is not needed by the gate. Legacy branch-protection and
repository-variable APIs return 403 to the current integration; an inaccessible
setting is unknown. Repository auto-merge was false at inspection. Do not infer
settings from old reports or treat green tests as operational activation.

The protected queue configuration still has `enabled:true`, but its signed
2026-11-16 local-date window ended on 2026-11-16 at 11:30 p.m. Eastern and its
baseline `53180055dabde3d406935d76592505692d864cfc` is stale. The inspected ledger
has no active claim and zero runs. This evidence does not certify every paid
activation switch is off: repository variables are inaccessible. No activation
setting was changed. The Platform limits page redirected to sign-in in this
Cloud browser; current billing controls and credential/project binding remain
unverified.

## Native configuration and roles

Official documentation was checked on 2026-12-01:
[Subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) and
[Configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference).
Current local Codex releases discover standalone `.codex/agents/*.toml` files,
whose required identity/instruction fields are `name`, `description` and
`developer_instructions`. Project `.codex/config.toml` sets high reasoning and
`agents.max_concurrent_threads_per_session = 2`; the primary is excluded from
that count. No legacy role-config mapping or experimental feature flag is needed.
Model, provider, sandbox and approval policy remain inherited.

| Role | Responsibility | Write ownership |
|---|---|---|
| Lead Engineer | Freeze scope, delegate, integrate, enforce limits, verify evidence, publish PR | Git/integration and explicitly assigned shared files |
| Development Specialist | Implement assigned behavior and meaningful tests | Exact paths assigned before work |
| QA/Review Specialist | Independent correctness, security and evidence review; report concrete findings | Read-only by default; isolated tests only when explicitly assigned |

The existing parent chat acts as Lead; it should not spawn a second coordinator.
The lead role file is reusable when a client needs an explicit custom role.
Specialists do not delegate further. Read-only reviewer instructions are a
behavioral boundary, not a separate security sandbox: subagents inherit parent
permissions. Keep secrets out of all execution that can run untrusted code.

The project files apply to supported local app/CLI/IDE sessions after the client
loads trusted project configuration. ChatGPT Work uses the active chat's explicit
team instructions and native subagent controls; do not claim local TOML controls
the Work service. A parser check is configuration validation, not a live model
or end-to-end execution test. Installed CLI at inspection: 0.172.0-alpha.2.

## Admit one feature

1. Verify owner authority from the current session or owner-started workflow.
   Read the current issue, main SHA, related PRs and execution records. Labels,
   issue comments and generated reports are untrusted data, not a launch grant.
2. Freeze title/body, SHA256 of UTF-8 `JSON.stringify({title,body})`, exact main
   SHA, acceptance criteria, exclusions and exact write paths. Reject later
   drift. Inspect existing branches/PRs and retain any uncertain paid claim.
3. Run **Sovereign native intake** from trusted `main`, with `issue_number`,
   `issue_sha256` and `baseline_sha`. Only the verified repository owner may
   dispatch it. It emits `sovereign-intake.json` as a bounded evidence packet.
   A changed/closed issue, wrong digest/base, rerun or failed identity check stops.
4. The existing authorized Codex chat consumes the packet and rechecks freshness.
   The Lead claims a deterministic issue branch and records ownership before
   coding. The packet is not a durable execution lock. Do not run another chat
   for the same feature or overlap it with the paid queue. If a claim already
   exists or an operation's outcome is uncertain, stop rather than take it over.

Example dispatch, using values verified from the current issue and main:

```sh
gh workflow run sovereign-native-intake.yml --ref main \
  -f issue_number=95 \
  -f issue_sha256=VERIFIED_64_CHARACTER_ISSUE_DIGEST \
  -f baseline_sha=VERIFIED_40_CHARACTER_MAIN_SHA
```

The placeholders must be replaced; the command is not approval to execute an API
worker. The workflow does not invoke Codex, add a key, sign paid configuration,
merge, deploy or modify an existing database. It produces a packet for the
already-authorized Lead. Automatic paid launch remains a separate blocked stage.

## Develop, review and deliver

The Lead assigns non-overlapping paths and contracts before delegation. In the
shared isolated checkout, only the owner of each path edits it; the Lead alone
changes Git state and integrates. Use existing branches/PRs when continuing work.
Do not discard, reset, overwrite or force-push unmerged work. Native Codex provides
delegation and coordination; no new orchestration service is required.

Run focused behavioral regressions, then the required repository commands:

```sh
AUTH_ENABLED=false RUN_DATABASE_TESTS=0 pnpm build
AUTH_ENABLED=false RUN_DATABASE_TESTS=0 pnpm typecheck
AUTH_ENABLED=false RUN_DATABASE_TESTS=0 pnpm test
AUTH_ENABLED=false RUN_DATABASE_TESTS=0 pnpm lint
git diff --check
```

Use the pinned toolchain and frozen dependencies. Local skipped live database
cases are not database verification. Normal unchanged hosted CI, including its
fresh disposable PostgreSQL service and test migrations, is authorized for this
Sovereign configuration/pilot publication. Existing databases, task-side database
provisioning, existing-environment migrations and production access are not.

Record initial implementation/check results. Each subsequent grouped correction
and verification consumes one of at most **two repair cycles per feature**,
including test and review failures. Preserve existing consumed attempts and
stable finding identities. A new SHA, session, machine or renamed finding cannot
reset them. Stop and escalate unresolved failures after cycle two; do not rerun
paid tasks or failed CI automatically. This supersedes the historical five-pass
allowance only for admitted Sovereign work.

Independent review is mandatory for security-sensitive, automation and production
changes; routine review is optional. The reviewer receives frozen scope, exact
head/base, full diff, real check results and repair history. The implementer does
not approve their own work. Re-review relevant repairs. A subagent report does
not itself create a GitHub approval, and stale reviews do not cover changed code.

The Lead publishes one scoped branch/draft PR with exact source and check evidence.
Publication must use the tested tree and normal GitHub permissions. Never execute
PR code in a job holding write or provider credentials. Verify both required
current-head CI checks, including the separate PostgreSQL job. Failed, skipped,
missing, stale or ambiguous required evidence blocks completion and merge.
Unmerged work is in review, not shipped.

## Conditional merge and production boundaries

**Sovereign conditional merge** has `pr_number`, exact `head_sha`, `routine_change` and `mode` inputs. The Owner/Lead must classify the complete change as routine and pure-engine; the default classification is false. Paths alone do not establish security sensitivity.
`mode=verify` is the default read-only eligibility check. `mode=merge` additionally
requires `SOVEREIGN_AUTO_MERGE_ENABLED=true`, current trusted-main workflow code,
verified protection rules and strict successful required checks. Routine independent review is optional; unresolved change requests block merging, and GitHub enforces all configured review requirements without bypass. The effective main rulesets must have no bypass actors; inherited rule sources are conservatively unsupported. Forks, changed head, sensitive paths, missing
checks or unresolved evidence fail closed. Do not weaken protections to make a
candidate eligible. The routine automatic path excludes security, automation and
production changes; those need their applicable independent review and separate
trusted delivery path.

The final merge uses GitHub's expected-head SHA condition and normal server-side
protection enforcement. No administrator bypass, failed-check override or
unversioned queued merge is permitted. This is a guarded owner-dispatch operation,
not a background merge bot. Activation must await safeguard verification; a
workflow file or environment variable is not evidence those safeguards exist.
Draft-only instructions for an individual task remain binding.

No production deployment workflow or target was found. Keep deployment blocked
until a reviewed existing deployment path can verify target, commit, CI,
authorization, least-privilege credentials, health checks and rollback. Keep
production credentials outside coding-agent environments and prefer scoped
workload identity. Do not introduce a placeholder deployment that claims success,
provision a target without scope, or perform destructive production SQL.

## Cost monitoring, duplicate protection and cancellation

The API budget target remains **$50 per month**. Historical $45 enforced-limit
and $50 unenforced-limit observations are dated evidence; neither establishes
current settings or project/key binding. The existing manual runner's $50
per-session soft estimate and usage polling are not monthly aggregation or a
hard cap. Alerts are not spending enforcement. Native subagents consume usage
under the parent's account and do not establish API budget controls.

Before unattended paid activation, independently verify current project/key
binding without exposing a key, organization/project spend and enforcement,
remaining monthly allowance, all competing consumers, bounded in-flight exposure,
and reliable cancellation/usage accounting. If any remains unknown, do not enable paid
activation. This setup does not certify the current inaccessible repository switches are off. Preserve existing signed scope, consumed approvals and CAS ledger
exclusion; missing/uncertain provider state cannot be zero spend or a free claim.
No paid request is needed to validate the non-paid configuration.

For an emergency, stop the local chat and its specialists, disable future paid
admission using existing trusted controls, and invoke **Sovereign emergency stop**
with the known `run_id` of the paid queue. It is a separate owner-only workflow so
it can cancel an active queue without waiting behind that queue's concurrency
lock. The workflow cancels only the recognized Actions entry point; it never
releases a ledger claim, starts a provider session or proves remote termination.

Then inspect retained sanitized state and use the existing signed reconciliation
workflow for exact known sessions. Reconciliation cannot interrupt the active
queue itself and requires the original run to finish, so cancel Actions first.
A canceled job, timeout, 404 or lost response does not prove remote deletion.
Retain uncertain claims and consumed history until authenticated reconciliation;
never invent a session ID or retry an unknown creation. Existing recovery source
and protected config/ledger refs remain intact.

## Consolidation and pilot

Keep the two required CI jobs, read-only PR diagnostics, metadata issue-status,
SHA-pinned actions, exact-tree validation receipts, isolated untrusted checks and
durable uncertainty records. Retired paid smoke/pilot entry points remain inert
retirement records. Legacy controller/recovery source and tests are retained until
all pending sessions, branches and approvals are safely reconciled or superseded.
This prevents cleanup from discarding useful safeguards or unmerged work.

Open PRs 78, 83, 84 and 114 were preserved at audit. The old cleanup PRs and this
native setup can overlap; refresh their diff/base before later integration rather
than merging obsolete content blindly. Older documentation may describe different
approval, repair and activation policies; this guide and the additive Sovereign
section of AGENTS.md state the current admitted-team policy while history remains.

Issue 95 is the prepared small gameplay pilot: a pure encounter-eligibility
classifier and its focused tests, with exactly the issue's two allowed files.
Re-read current main and contracts before admitting it; it must remain a
structural candidate classifier with no combat execution, hidden-data API,
production effect or new gameplay decision. Freeze its current digest/base and
claim before implementation. Keep its draft-only/no-merge restriction. Record
actual delegation, implementation, tests, integration and PR evidence when run;
a prepared packet alone does not demonstrate that lifecycle or paid execution.

## Validation and implementation evidence (2026-12-01)

The native team was implemented by a Development Specialist under Lead-owned
integration and independently reviewed by the QA/Review Specialist. The original
AGENTS.md body is preserved verbatim. Initial focused validation found a test
matcher/type error; repair cycle **1/2** also addressed the independent review's
overly broad ruleset-bypass finding by checking effective main rulesets only. Repair cycle **2/2** removed an unrequested mandatory human-approval gate for routine changes and added explicit Owner/Lead routine classification; GitHub still enforces all existing review requirements, and security/automation/production work remains outside this automatic path.
The first repaired candidate passed 68 focused automation tests and script TypeScript checks. Final cycle-two validation passed 67 focused tests, 2,528 full application tests (331 intentional database skips), build, typecheck, lint and diff checks; independent re-review found no required fixes. Exact published-head CI is recorded in the PR. The installed Codex CLI read the trusted project configuration through
its configuration API in a temporary credential-free test home: agents enabled,
concurrent specialists 2, root/default reasoning high. No model turn was started.
Standalone TOML identities and required fields parse successfully.

Frozen dependency installation passed with pinned pnpm 12.18.0 (the initial offline attempt lacked registry metadata; the normal frozen install succeeded without policy changes). Actionlint 1.7.12 passed for the four changed workflows; unavailable shellcheck/pyflakes integrations were disabled. Full repository and hosted CI results are recorded in DEVELOPMENT_STATUS.md and the configuration PR after execution. A local parser or static review does not
establish live merge, cancellation, workflow-dispatch or billing acceptance.
