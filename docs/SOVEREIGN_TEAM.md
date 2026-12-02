# Sovereign owner-started development team v1.1

Start one feature by describing it in a native Codex session for
`MightyMulligan-ops/strategy-game`. The Lead Engineer owns the complete feature
lifecycle, including delegation, integration, checks and protected GitHub
delivery. The owner stays involved for consequential decisions.

## Start a feature

Describe the outcome, what should pass, any exclusions and the allowed GitHub
delivery. An issue is optional. A short request is enough:

> Implement the approved feature on the current repository branch. Preserve
> existing work. Run local checks and the required GitHub CI, then deliver a
> draft PR. Keep these behaviors out of scope: [exclusions].

The Lead inspects the current branch, main, existing work, related PRs and
relevant design docs before editing. Record the feature scope, source SHA,
acceptance criteria, exclusions, roles and delivery authority. If the owner
points to an issue, fetch its current contents and record that snapshot for
handoff. Confirm reuse of any existing feature branch or PR before creating a
duplicate. A GitHub issue, label, comment or intake artifact carries no launch
authority on its own.

## Roles and execution

The parent Codex session acts as Lead. The checked-in [Codex configuration](../.codex/config.toml)
sets high reasoning and a maximum of two concurrent specialist threads. The
[agent definitions](../.codex/agents) provide Lead, Development and QA/Review
roles. Keep one active feature and no nested specialists.

| Role | Responsibility |
| --- | --- |
| Lead Engineer | Freeze scope, assign independent paths, integrate, verify checks and publish the reviewed result |
| Development Specialist | Implement and test a bounded slice within assigned paths |
| QA/Review Specialist | Verify acceptance and regressions. Independently review protected changes and any affected repairs |

The Lead can work directly on a small routine change. Delegate meaningful,
non-overlapping tasks when it helps. Keep Git and GitHub writes with the Lead.
This model uses the existing native Codex session and repository tools.

Make reversible technical decisions within scope. Escalate material security
risks, missing access, destructive operations, major design or gameplay decisions
and proposed scope changes. Keep unresolved work in its existing branch or draft
and include a clear handoff.

## Checks and repairs

Run focused acceptance checks, then the repository's required checks using the
pinned toolchain. Use these database-free commands from the repository root in
a POSIX shell:

```sh
export AUTH_ENABLED=false RUN_DATABASE_TESTS=0
pnpm build
pnpm typecheck
pnpm test
pnpm lint
git diff --check
```

Local skips are recorded separately from hosted PostgreSQL results. Existing
databases, production credentials and deployment require separate authority.
Keep hosted CI's disposable PostgreSQL service and migration checks intact.

Allow at most two repair cycles per feature. Record the initial outcome, grouped
findings, cycle, before/after SHA and actual check results. Existing counters
carry across machines, branches and sessions. Stop on unresolved failure after
the second cycle. The earlier setup is **2/2 consumed**, the v1.0 activation
feature **2/2**, provider inspection **1/2**, and the draft gameplay pilot **1/2**.
These are historical records, including where a plan is now retired.

Routine review is optional. Security-sensitive, automation, permissions and
production changes require independent review of the complete, current diff
and evidence. Re-review affected changes after repairs. A local review is
distinct from required GitHub approvals.

## GitHub delivery

Publish the tested tree to a scoped PR when the owner's request covers delivery.
The body records behavior, relevant checks, limitations and repair history. Aim
for a draft unless readiness is authorized. A scope with draft-only authority,
including [PR #116](https://github.com/MightyMulligan-ops/strategy-game/pull/116),
stays draft until separately authorized.

Verify current head and base, both required hosted checks (**Application checks**
and **PostgreSQL integration tests**), applicable approvals, and merge authority.
Use GitHub's normal protected PR procedures with the expected head. Preserve the
strict ruleset and empty bypass list. A failed or missing required check blocks
delivery as complete and blocks merge.

The existing native intake workflow can capture a read-only issue snapshot when
useful. The conditional merge workflow remains guarded. Its controller cannot
read required bypass metadata, so use a normal protected
merge when authorized. The Ruleset Evidence App is deferred; repository-level
auto-merge does not supply this missing controller evidence.

## Retired execution and incident recovery

The overnight initiative is retired. Its queue, callable worker and bootstrap
are inert. The previously retired hosted pilot stays inert. Source of the old
workflow definitions is preserved in [the v1 archive](archive/sovereign-v1), and
the old technical investigation lives in [v1.0 history](SOVEREIGN_TEAM_V1_HISTORY.md)
and [issue #92](https://github.com/MightyMulligan-ops/strategy-game/issues/92).
The signed manual API runner and proposed unattended bridge are historical
paths outside the active team roadmap. Keep both legacy flags false. Preserve
the historical $50 monthly API budget target and existing limit settings.

For suspected historical work, stop the known Actions run first through the
existing owner-only [emergency workflow](../.github/workflows/sovereign-emergency-stop.yml).
Use the [GET-only inspector](../.github/workflows/sovereign-provider-inspect.yml)
for evidence and the [signed recovery workflow](../.github/workflows/sovereign-overnight-reconcile.yml)
only for known work under separate owner authority and reviewed evidence.
Idle, timeout, failed cancellation, HTTP 202 acceptance, a missing session or
a deletion acknowledgement alone do not prove durable termination or billing
cleanup. The legacy cancellation-status mismatch and unresolved budget,
streaming and claim evidence remain recorded in issue #92. Hold uncertain
claims until provider and billing records reconcile. Preserve protected refs,
execution records, consumed approvals and credential settings. Application code
and feature agents never need the historical controller credential.

## Return to gameplay

1. **Deliver the capital-hold victory slice already in review.** With a new
   owner-started feature request, review [draft PR #114](https://github.com/MightyMulligan-ops/strategy-game/pull/114)
   against current main. Check its create-time rule pinning, additive SQL guard,
   atomic last-turn economy settlement, private reports and reload behavior.
   Run fresh exact-head CI and review before any authorized readiness or merge.
2. **Play a complete two-player city match on the delivered baseline.** Check
   recruitment, movement, Ready, capital ownership changes, victory and final
   reports in a disposable environment. Make the first reproducible player
   blocker the next narrow implementation slice. Choose new mechanics only
   after the owner settles the gameplay rules.
3. **Reconcile the backlog from actual gaps.** Audit residual scope in
   [#70](https://github.com/MightyMulligan-ops/strategy-game/issues/70) against
   merged movement, Ready, repeating combat and city recruitment. Keep
   [#71](https://github.com/MightyMulligan-ops/strategy-game/issues/71) for the
   separate legacy world decision and [#64](https://github.com/MightyMulligan-ops/strategy-game/issues/64)
   for measured capacity work. Sequence broader economy and Military Supplies
   after the small gameplay loop is accepted and their rules are approved.

Keep [#95 and PR #116](https://github.com/MightyMulligan-ops/strategy-game/pull/116)
as the preserved draft-only classifier. Its two-formation preflight is a
separate seam, not a prerequisite for capital victory or the existing
multi-force runtime.
