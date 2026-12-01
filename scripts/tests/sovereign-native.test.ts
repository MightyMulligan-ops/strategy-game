import {readFileSync} from 'node:fs';
import {expect, test, vi} from 'vitest';
import {githubApi, intake, issueDigest, merge, REPO, stop, type NativeApi} from '../sovereign-native.ts';

const base = 'a'.repeat(40), head = 'b'.repeat(40), ownerId = 353505747;
function fixture() {
  const env: NodeJS.ProcessEnv = {GITHUB_REPOSITORY: REPO, GITHUB_REF: 'refs/heads/main', GITHUB_SHA: base,
    GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: '300',
    GITHUB_ACTOR: 'MightyMulligan-ops', GITHUB_ACTOR_ID: String(ownerId),
    SOVEREIGN_ISSUE: '95', SOVEREIGN_BASE_SHA: base, SOVEREIGN_ISSUE_SHA256: issueDigest('Feature', 'bounded scope'),
    SOVEREIGN_PR: '200', SOVEREIGN_HEAD_SHA: head, SOVEREIGN_MERGE_MODE: 'verify',
    SOVEREIGN_ROUTINE_CHANGE: 'true',
    SOVEREIGN_STOP_RUN_ID: '100'};
  const rules = [
    {type: 'required_status_checks', parameters: {strict_required_status_checks_policy: true, do_not_enforce_on_create: false,
      required_status_checks: ['Application checks', 'PostgreSQL integration tests'].map(context => ({context, integration_id: 15368}))}},
    {type: 'pull_request', parameters: {required_approving_review_count: 0, dismiss_stale_reviews_on_push: false}},
    {type: 'non_fast_forward'}, {type: 'deletion'}
  ];
  const data: Record<string, unknown> = {
    '': {full_name: REPO, default_branch: 'main', owner: {login: 'MightyMulligan-ops', id: ownerId}, allow_auto_merge: true},
    '/collaborators/MightyMulligan-ops/permission': {permission: 'admin', user: {login: 'MightyMulligan-ops', id: ownerId}},
    '/git/ref/heads/main': {ref: 'refs/heads/main', object: {sha: base}},
    '/issues/95': {number: 95, state: 'open', title: 'Feature', body: 'bounded scope'},
    '/pulls?state=open&per_page=100&page=1': [],
    '/rules/branches/main': rules.map(r => ({...r, ruleset_id: 1, ruleset_source_type: 'Repository', ruleset_source: REPO})),
    '/rulesets/1': {id: 1, enforcement: 'active', bypass_actors: []},
    '/pulls/200': {number: 200, state: 'open', draft: false, merged: false, mergeable: true, mergeable_state: 'clean',
      base: {ref: 'main', sha: base, repo: {full_name: REPO}},
      head: {ref: 'sovereign/issue-95', sha: head, repo: {full_name: REPO}}, user: {login: 'MightyMulligan-ops', id: ownerId}},
    '/pulls/200/files?per_page=100&page=1': [{filename: 'packages/game-engine/src/combat-encounter-eligibility.ts', status: 'added'}],
    [`/commits/${head}/check-runs?filter=latest&per_page=100&page=1`]: {check_runs: ['Application checks', 'PostgreSQL integration tests'].map(name =>
      ({name, status: 'completed', conclusion: 'success', head_sha: head, app: {id: 15368}}))},
    [`/commits/${head}/statuses?per_page=100&page=1`]: [],
    '/pulls/200/reviews?per_page=100&page=1': [],
    '/actions/runs/100': {id: 100, repository: {full_name: REPO}, path: '.github/workflows/sovereign-overnight-queue.yml', head_branch: 'main', status: 'in_progress'}
  };
  const calls: {method: string; path: string; body: unknown}[] = [];
  const api: NativeApi = {async request(method, path, body) {
    calls.push({method, path, body});
    if (method === 'PUT') return {status: 200, data: {merged: true, sha: 'c'.repeat(40)}};
    if (method === 'POST') return {status: 202, data: null};
    if (!(path in data)) throw Error(`unexpected-test-path:${path}`);
    return {status: 200, data: structuredClone(data[path])};
  }};
  return {env, rules: data['/rules/branches/main'] as typeof rules, data, api, calls};
}
const mutations = (f: ReturnType<typeof fixture>) => f.calls.filter(c => c.method !== 'GET');
test('intake freezes an approved snapshot without model calls, execution reservation or GitHub writes', async () => {
  const f = fixture(), packet = await intake(f.api, f.env);
  expect(packet).toMatchObject({issue: 95, baseline: base, issueDigest: f.env.SOVEREIGN_ISSUE_SHA256,
    maxConcurrentSpecialists: 2, maxRepairCycles: 2, execution: 'NOT_STARTED', paidExecution: 'BLOCKED'});
  expect(mutations(f)).toEqual([]);
});
test.each(['GITHUB_REPOSITORY', 'GITHUB_REF', 'GITHUB_EVENT_NAME', 'GITHUB_RUN_ATTEMPT', 'GITHUB_ACTOR', 'GITHUB_ACTOR_ID'])(
  'intake denies invalid %s before any HTTP', async key => {
    const f = fixture(); f.env[key] = 'wrong'; await expect(intake(f.api, f.env)).rejects.toThrow('owner-dispatch-only'); expect(f.calls).toEqual([]);
  });
test.each(['permission', 'closed', 'pull-request', 'digest', 'baseline', 'existing-pr'])(
  'intake denies %s before any mutation', async kind => {
    const f = fixture();
    if (kind === 'permission') f.data['/collaborators/MightyMulligan-ops/permission'] = {permission: 'write', user: {id: ownerId}};
    if (kind === 'closed') f.data['/issues/95'] = {...f.data['/issues/95'] as object, state: 'closed'};
    if (kind === 'pull-request') f.data['/issues/95'] = {...f.data['/issues/95'] as object, pull_request: {}};
    if (kind === 'digest') f.env.SOVEREIGN_ISSUE_SHA256 = 'f'.repeat(64);
    if (kind === 'baseline') f.env.SOVEREIGN_BASE_SHA = 'f'.repeat(40);
    if (kind === 'existing-pr') f.data['/pulls?state=open&per_page=100&page=1'] = [{head: {ref: 'other'}, body: 'Closes #95'}];
    await expect(intake(f.api, f.env)).rejects.toThrow(); expect(mutations(f)).toEqual([]);
  });
test('verify is read-only and merge passes exact expected head to native GitHub enforcement once', async () => {
  const f = fixture(); expect(await merge(f.api, f.env)).toMatchObject({eligible: true, merged: false}); expect(mutations(f)).toEqual([]);
  f.env.SOVEREIGN_MERGE_MODE = 'merge'; expect(await merge(f.api, f.env)).toMatchObject({merged: true});
  expect(mutations(f)).toEqual([{method: 'PUT', path: '/pulls/200/merge', body: {sha: head, merge_method: 'squash'}}]);
});
test.each(['disabled', 'unclassified', 'strict', 'required-pr', 'bypass', 'fork', 'draft', 'head', 'protected-file', 'failed-check', 'pending-check', 'forged-check', 'missing-check', 'status', 'changes-requested'])(
  'conditional merge refuses %s without writes', async kind => {
    const f = fixture(); f.env.SOVEREIGN_MERGE_MODE = 'merge';
    const pr = f.data['/pulls/200'] as Record<string, unknown>;
    const checks = f.data[`/commits/${head}/check-runs?filter=latest&per_page=100&page=1`] as {check_runs: Record<string, unknown>[]};
    if (kind === 'disabled') (f.data[''] as Record<string, unknown>).allow_auto_merge = false;
    if (kind === 'unclassified') delete f.env.SOVEREIGN_ROUTINE_CHANGE;
    if (kind === 'strict') f.rules[0]!.parameters!.strict_required_status_checks_policy = false;
    if (kind === 'required-pr') f.rules.splice(1, 1);
    if (kind === 'bypass') f.data['/rulesets/1'] = {...f.data['/rulesets/1'] as object, bypass_actors: [{actor_id: 1}]};
    if (kind === 'fork') pr.head = {ref: 'sovereign/issue-95', sha: head, repo: {full_name: 'evil/fork'}};
    if (kind === 'draft') pr.draft = true;
    if (kind === 'head') pr.head = {ref: 'sovereign/issue-95', sha: base, repo: {full_name: REPO}};
    if (kind === 'protected-file') f.data['/pulls/200/files?per_page=100&page=1'] = [{filename: '.github/workflows/pwn.yml', status: 'added'}];
    if (kind === 'failed-check') checks.check_runs[0]!.conclusion = 'failure';
    if (kind === 'pending-check') checks.check_runs[0]!.status = 'in_progress';
    if (kind === 'forged-check') checks.check_runs[0]!.app = {id: 999};
    if (kind === 'missing-check') checks.check_runs.pop();
    if (kind === 'status') f.data[`/commits/${head}/statuses?per_page=100&page=1`] = [{context: 'extra', state: 'pending'}];
    if (kind === 'changes-requested') f.data['/pulls/200/reviews?per_page=100&page=1'] = [{state: 'APPROVED', commit_id: head, user: {id: 2, type: 'User'}}, {state: 'CHANGES_REQUESTED', commit_id: head, user: {id: 3, type: 'User'}}];
    await expect(merge(f.api, f.env)).rejects.toThrow(); expect(mutations(f)).toEqual([]);
  });
test.each(['verify', 'merge'])(
  '%s requires the live repository switch and verified repository/owner identity before writes', async mode => {
    for (const change of [
      {allow_auto_merge: false}, {allow_auto_merge: undefined}, {allow_auto_merge: 'true'},
      {full_name: 'evil/fork'}, {default_branch: 'other'},
      {owner: {login: 'other', id: ownerId}}, {owner: {login: 'MightyMulligan-ops', id: 1}}, {owner: null}
    ]) {
      const f = fixture(); f.env.SOVEREIGN_MERGE_MODE = mode;
      f.data[''] = {...f.data[''] as object, ...change};
      await expect(merge(f.api, f.env)).rejects.toThrow();
      expect(mutations(f)).toEqual([]);
      expect(f.calls.some(call => call.path === '/pulls/200')).toBe(false);
    }
  });
test.each(['verify', 'merge'])(
  '%s retains fail-closed ruleset verification with specific non-sensitive diagnostics', async mode => {
    for (const [change, code] of [
      [{id: 2}, 'ruleset-identity-mismatch'],
      [{id: '1'}, 'ruleset-identity-mismatch'],
      [{enforcement: 'disabled'}, 'ruleset-not-active'],
      [{enforcement: undefined}, 'ruleset-not-active'],
      [{bypass_actors: undefined}, 'ruleset-bypass-metadata-missing'],
      [{bypass_actors: null}, 'ruleset-bypass-metadata-missing'],
      [{bypass_actors: {}}, 'ruleset-bypass-metadata-missing'],
      [{bypass_actors: [{actor_id: 1}]}, 'ruleset-bypass-present']
    ] as const) {
      const f = fixture(); f.env.SOVEREIGN_MERGE_MODE = mode;
      f.data['/rulesets/1'] = {...f.data['/rulesets/1'] as object, ...change};
      await expect(merge(f.api, f.env)).rejects.toThrow(code);
      expect(mutations(f)).toEqual([]);
      expect(f.calls.at(-1)).toMatchObject({method: 'GET', path: '/rulesets/1'});
    }
  });
test('the owner can disable the repository switch during inspection and prevent the final write', async () => {
  const f = fixture(); f.env.SOVEREIGN_MERGE_MODE = 'merge'; let reads = 0;
  const shuttingDown: NativeApi = {async request(method, path, body) {
    const reply = await f.api.request(method, path, body);
    if (path === '' && ++reads === 2) return {status: 200, data: {...reply.data as object, allow_auto_merge: false}};
    return reply;
  }};
  await expect(merge(shuttingDown, f.env)).rejects.toThrow('repository-merge-disabled');
  expect(reads).toBe(2); expect(mutations(f)).toEqual([]);
  expect(f.calls.at(-1)).toMatchObject({method: 'GET', path: ''});
});
test('successful merge refreshes the live repository switch immediately before exact-head PUT', async () => {
  const f = fixture(); f.env.SOVEREIGN_MERGE_MODE = 'merge';
  await merge(f.api, f.env);
  expect(f.calls.filter(call => call.path === '')).toHaveLength(2);
  expect(f.calls.slice(-2).map(({method, path}) => ({method, path}))).toEqual([
    {method: 'GET', path: ''}, {method: 'PUT', path: '/pulls/200/merge'}
  ]);
});
test('base drift at final boundary prevents merge; GitHub rejects concurrent head change without retries', async () => {
  const f = fixture(); f.env.SOVEREIGN_MERGE_MODE = 'merge'; let reads = 0;
  const drifting: NativeApi = {async request(method, path, body) {
    if (path === '/git/ref/heads/main' && ++reads === 2) return {status: 200, data: {ref: 'refs/heads/main', object: {sha: 'd'.repeat(40)}}};
    return f.api.request(method, path, body);
  }};
  await expect(merge(drifting, f.env)).rejects.toThrow('base-drift'); expect(mutations(f)).toEqual([]);
  const conflict: NativeApi = {async request(method, path, body) {
    if (method === 'PUT') { f.calls.push({method, path, body}); return {status: 409, data: {merged: false}}; }
    return f.api.request(method, path, body);
  }};
  await expect(merge(conflict, f.env)).rejects.toThrow('merge-unconfirmed'); expect(mutations(f)).toHaveLength(1);
});
test('emergency stop cancels only Actions and explicitly retains unknown remote state and claims', async () => {
  const f = fixture(); expect(await stop(f.api, f.env)).toMatchObject({actionsState: 'cancellation-requested', providerTermination: 'UNKNOWN', claimsReleased: false});
  expect(mutations(f)).toEqual([{method: 'POST', path: '/actions/runs/100/cancel', body: undefined}]);
});
test.each(['self', 'foreign', 'ci', 'completed'])( 'stop handles %s safely without writes', async kind => {
  const f = fixture(), run = f.data['/actions/runs/100'] as Record<string, unknown>;
  if (kind === 'self') f.env.SOVEREIGN_STOP_RUN_ID = f.env.GITHUB_RUN_ID;
  if (kind === 'foreign') run.repository = {full_name: 'evil/fork'};
  if (kind === 'ci') run.path = '.github/workflows/ci.yml';
  if (kind === 'completed') {run.status = 'completed'; expect(await stop(f.api, f.env)).toMatchObject({providerTermination: 'UNKNOWN', claimsReleased: false});}
  else await expect(stop(f.api, f.env)).rejects.toThrow();
  expect(mutations(f)).toEqual([]);
});
test('HTTP adapter is fixed-origin, refuses redirects and never retries or exposes error content', async () => {
  const transport = vi.fn<typeof fetch>(async () => new Response('untrusted secret-bearing error', {status: 403}));
  const api = githubApi('synthetic-token', transport);
  await expect(api.request('GET', '/issues/95')).rejects.toThrow('github-response-json'); expect(transport).toHaveBeenCalledTimes(1);
  expect(transport.mock.calls[0]![0]).toBe(`https://api.github.com/repos/${REPO}/issues/95`);
  await expect(api.request('GET', '//evil/../x')).rejects.toThrow('github-path'); expect(transport).toHaveBeenCalledTimes(1);
});
test('HTTP adapter accepts only the empty repository root or existing guarded relative routes', async () => {
  const transport = vi.fn<typeof fetch>(async () => Response.json({full_name: REPO}));
  const api = githubApi('synthetic-token', transport);
  await expect(api.request('GET', '')).resolves.toMatchObject({status: 200, data: {full_name: REPO}});
  expect(transport.mock.calls[0]![0]).toBe(`https://api.github.com/repos/${REPO}`);
  expect(transport.mock.calls[0]![1]).toMatchObject({redirect: 'error'});
  for (const path of ['relative', '?query', 'https://evil.example', '/x/../y', '/x#fragment', '/x\r', '/x\n']) {
    await expect(api.request('GET', path)).rejects.toThrow('github-path');
  }
  expect(transport).toHaveBeenCalledTimes(1);
});
test('trusted workflows have owner/main/rerun gates, pinned actions and no paid or PR-code execution', () => {
  const read = (name: string) => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8');
  for (const name of ['sovereign-native-intake.yml', 'sovereign-native-merge.yml', 'sovereign-emergency-stop.yml']) {
    const workflow = read(name);
    expect(workflow).toContain("github.actor_id == '353505747'"); expect(workflow).toContain("github.run_attempt == '1'");
    expect(workflow).toContain("github.ref == 'refs/heads/main'");
    expect(workflow).not.toMatch(/secrets\.|OPENAI|pull_request_target:|schedule:|npm install|pnpm |head\.ref/);
    for (const match of workflow.matchAll(/^\s+- uses: (\S+)/gm)) expect(match[1]).toMatch(/@[a-f0-9]{40}$/);
  }
  expect(read('sovereign-native-intake.yml')).not.toMatch(/: write/);
  expect(read('sovereign-emergency-stop.yml')).not.toContain('group: sovereign-paid-coding');
  expect(read('sovereign-native-merge.yml')).not.toContain('SOVEREIGN_AUTO_MERGE_ENABLED');
  expect(read('sovereign-native-merge.yml')).toContain('scripts/sovereign-native.ts merge');
  const helper = readFileSync(new URL('../sovereign-native.ts', import.meta.url), 'utf8');
  expect(helper).toContain("const repository = row(await get(api, ''));");
  expect(helper).toContain('repository.allow_auto_merge === true');
  expect(helper.match(/await repositoryMergeSwitch\(api\);/g)).toHaveLength(2);
});

test('controller verification reuses the existing merge job without selecting helper merge mode', async () => {
  const workflow = readFileSync(new URL('../../.github/workflows/sovereign-native-merge.yml', import.meta.url), 'utf8');
  expect(workflow).toContain('options: [verify, verify_controller, merge]');
  expect(workflow).toContain('default: verify');
  const verifyJob = workflow.split('  verify:\n')[1]!.split('  merge:\n')[0]!;
  const controllerJob = workflow.split('  merge:\n')[1]!;
  expect(verifyJob).toContain("inputs.mode == 'verify'");
  expect(verifyJob).toContain('SOVEREIGN_MERGE_MODE: verify');
  expect(verifyJob).not.toContain(': write');
  expect(controllerJob).toContain("(inputs.mode == 'merge' || inputs.mode == 'verify_controller') &&");
  expect(controllerJob).toContain("SOVEREIGN_MERGE_MODE: ${{ inputs.mode == 'merge' && 'merge' || 'verify' }}");
  const permissions = controllerJob.match(/    permissions:\n([\s\S]*?)    steps:/)![1]!;
  expect(permissions).toBe('      contents: write\n      pull-requests: write\n      issues: read\n      checks: read\n      statuses: read\n');
  for (const text of ["github.ref == 'refs/heads/main'", "github.actor == 'MightyMulligan-ops'", "github.actor_id == '353505747'", "github.run_attempt == '1'"]) expect(controllerJob).toContain(text);
  const f = fixture(); f.env.SOVEREIGN_MERGE_MODE = 'verify';
  await expect(merge(f.api, f.env)).resolves.toMatchObject({eligible: true, merged: false});
  expect(mutations(f)).toEqual([]);
  (f.data['/rulesets/1'] as Record<string, unknown>).bypass_actors = undefined;
  await expect(merge(f.api, f.env)).rejects.toThrow('ruleset-bypass-metadata-missing');
  expect(mutations(f)).toEqual([]);
});
test('the helper rejects an unmapped controller mode rather than acquiring mutation authority', async () => {
  const f = fixture(); f.env.SOVEREIGN_MERGE_MODE = 'verify_controller';
  await expect(merge(f.api, f.env)).rejects.toThrow('merge-mode');
  expect(mutations(f)).toEqual([]);
});
