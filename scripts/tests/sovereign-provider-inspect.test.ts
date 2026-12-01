import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, test, vi} from 'vitest';
import {inspectProvider} from '../sovereign-provider-inspect.ts';
import {REPO, type NativeApi} from '../sovereign-native.ts';

const owner = 'MightyMulligan-ops', ownerId = 353505747, baseline = 'a'.repeat(40);
const origin = 'https://api.openai.com/v1', modelPath = '/models/gpt-6.2-astra';
const listPath = '/agents/sessions?limit=100&order=desc';
const knownId = 'sess_0a6133af5996ce81006afb0b7108bc8192b6388c5f4231b355';
const knownPath = '/agents/sessions/' + knownId;
const privateText = 'PRIVATE_RESPONSE_MUST_NEVER_BE_PUBLISHED';
const session = (id = 'sess_one', status = 'idle') => ({id, object: 'agent.session', status,
  agent: {instructions: privateText, tools: [{parameters: privateText}]}, metadata: {privateText}, error: privateText});
const page = (entries = [session()], more = false) => ({object: 'list', data: entries,
  first_id: entries[0]?.id ?? null, last_id: entries.at(-1)?.id ?? null, has_more: more});
function fixture() {
  const env: NodeJS.ProcessEnv = {GITHUB_REPOSITORY: REPO, GITHUB_REF: 'refs/heads/main', GITHUB_SHA: baseline,
    GITHUB_ACTOR: owner, GITHUB_ACTOR_ID: String(ownerId), GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_RUN_ATTEMPT: '1',
    SOVEREIGN_PROVIDER_MODE: 'inspect', OPENAI_API_KEY: 'synthetic-provider-secret', SOVEREIGN_EXPECTED_PROJECT_ID: ''};
  const github: Record<string, unknown> = {
    [`/collaborators/${owner}/permission`]: {permission: 'admin', user: {login: owner, id: ownerId}},
    '/git/ref/heads/main': {ref: 'refs/heads/main', object: {sha: baseline}}
  };
  const githubCalls: {method: string; path: string}[] = [];
  const api: NativeApi = {async request(method, path) {githubCalls.push({method, path}); return {status: 200, data: github[path]};}};
  const replies = new Map<string, () => Response>([
    [modelPath, () => Response.json({id: 'gpt-6.2-astra', object: 'model', owned_by: privateText})],
    [listPath, () => Response.json(page())],
    [knownPath, () => Response.json(session(knownId))],
    ['/organization/spend_limit', () => Response.json({error: {message: privateText}}, {status: 401})]
  ]);
  const transport = vi.fn<typeof fetch>(async (url, options) => {
    expect(options?.method).toBe('GET');
    expect(options?.redirect).toBe('error');
    expect(options?.body).toBeUndefined();
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    expect(String(url).startsWith(origin + '/')).toBe(true);
    const path = String(url).slice(origin.length), reply = replies.get(path);
    if (!reply) throw Error(privateText);
    return reply();
  });
  return {env, api, github, githubCalls, replies, transport};
}
async function run(f: ReturnType<typeof fixture>) { return inspectProvider(f.api, f.env, f.transport); }
function sanitized(report: unknown, f: ReturnType<typeof fixture>) {
  const text = JSON.stringify(report);
  for (const value of [privateText, f.env.OPENAI_API_KEY!, knownId, 'proj_private', 'sk-', 'notification_channel', 'owned_by']) expect(text).not.toContain(value);
  expect(report).toMatchObject({inspectionState: 'BLOCKED', paidExecutionAllowed: false,
    projectKeyBindingVerified: false, claimsReleased: false, providerTerminationVerified: false});
}
test('GET-only inspection reports model access, complete visible states and expected Admin denial without authority', async () => {
  const f = fixture(), report = await run(f);
  expect(report.model).toEqual({httpStatus: 200, accessVerified: true});
  expect(report.sessionInventory).toEqual({httpStatus: 200, complete: true, snapshotOnly: true,
    statusCounts: {idle: 1, in_progress: 0, requires_action: 0, failed: 0, budget_reached: 0}});
  expect(report.knownSession).toEqual({httpStatus: 200, identityVerified: true, state: 'idle'});
  expect(report.organizationLimit).toEqual({httpStatus: 401, readable: false, monthlyTargetCompliant: null});
  expect(report.projectLimit).toEqual({requested: false, httpStatus: null, readable: false, monthlyTargetCompliant: null});
  expect(f.githubCalls.map(c => c.method)).toEqual(['GET', 'GET']);
  expect(f.transport.mock.calls.map(c => String(c[0]))).toEqual([modelPath, listPath, knownPath, '/organization/spend_limit'].map(p => origin + p));
  for (const [url, options] of f.transport.mock.calls) {
    const headers = new Headers(options!.headers);
    expect(headers.get('Authorization')).toBe('Bearer synthetic-provider-secret');
    expect(headers.get('OpenAI-Beta')).toBe(String(url).includes('/agents/') ? 'agents=v1' : null);
    expect(headers.has('OpenAI-Project')).toBe(false);
  }
  sanitized(report, f);
});
test.each(['GITHUB_REPOSITORY', 'GITHUB_REF', 'GITHUB_ACTOR', 'GITHUB_ACTOR_ID', 'GITHUB_EVENT_NAME', 'GITHUB_RUN_ATTEMPT', 'GITHUB_SHA', 'SOVEREIGN_PROVIDER_MODE'])(
  'invalid %s denies before GitHub or provider reads', async key => {
    const f = fixture(); f.env[key] = 'wrong';
    await expect(run(f)).rejects.toThrow('owner-inspection-only');
    expect(f.githubCalls).toEqual([]); expect(f.transport).not.toHaveBeenCalled();
  });
test.each(['permission', 'identity', 'main', 'key'])( 'missing or changed %s denies before provider reads', async kind => {
  const f = fixture();
  if (kind === 'permission') f.github[`/collaborators/${owner}/permission`] = {permission: 'write', user: {login: owner, id: ownerId}};
  if (kind === 'identity') f.github[`/collaborators/${owner}/permission`] = {permission: 'admin', user: {login: owner, id: 1}};
  if (kind === 'main') f.github['/git/ref/heads/main'] = {ref: 'refs/heads/main', object: {sha: 'b'.repeat(40)}};
  if (kind === 'key') delete f.env.OPENAI_API_KEY;
  await expect(run(f)).rejects.toThrow(); expect(f.transport).not.toHaveBeenCalled();
});
test.each(['proj_', '../project', 'proj_a/b', 'proj_a?secret', 'proj_a\n', ' proj_a', 'proj_' + 'a'.repeat(129)])(
  'invalid project routing input %j denies before external reads', async project => {
    const f = fixture(); f.env.SOVEREIGN_EXPECTED_PROJECT_ID = project;
    await expect(run(f)).rejects.toThrow('invalid-expected-project'); expect(f.githubCalls).toEqual([]); expect(f.transport).not.toHaveBeenCalled();
  });
test('optional known project adds only the documented request header and exact project-limit GET', async () => {
  const f = fixture(); f.env.SOVEREIGN_EXPECTED_PROJECT_ID = 'proj_private';
  f.replies.set('/organization/projects/proj_private/spend_limit', () => Response.json({object: 'project.spend_limit', threshold_amount: 4500,
    currency: 'USD', interval: 'month', enforcement: {status: 'enforcing'}, notification_channel: {recipients: [privateText]}}));
  const report = await run(f);
  expect(report.projectLimit).toEqual({requested: true, httpStatus: 200, readable: true, monthlyTargetCompliant: true});
  expect(f.transport.mock.calls.map(c => String(c[0]))).toEqual([modelPath, listPath, knownPath, '/organization/spend_limit', '/organization/projects/proj_private/spend_limit'].map(p => origin + p));
  for (const [, options] of f.transport.mock.calls) expect(new Headers(options!.headers).get('OpenAI-Project')).toBe('proj_private');
  sanitized(report, f); expect(JSON.stringify(report)).not.toContain('4500');
});
test.each([[4500, true], [4501, false], [5000, false]] as const)(
  'project limit %i cents respects its separate target without exposing amounts', async (threshold, compliant) => {
    const f = fixture(); f.env.SOVEREIGN_EXPECTED_PROJECT_ID = 'proj_private';
    f.replies.set('/organization/projects/proj_private/spend_limit', () => Response.json({object: 'project.spend_limit', threshold_amount: threshold,
      currency: 'USD', interval: 'month', enforcement: {status: 'enforcing'}}));
    f.replies.set('/organization/spend_limit', () => Response.json({object: 'organization.spend_limit', threshold_amount: 5000,
      currency: 'USD', interval: 'month', enforcement: {status: 'enforcing'}}));
    const report = await run(f);
    expect(report.projectLimit.monthlyTargetCompliant).toBe(compliant);
    expect(report.organizationLimit.monthlyTargetCompliant).toBe(true);
    expect(JSON.stringify(report)).not.toContain(String(threshold));
    expect(JSON.stringify(report)).not.toContain('5000');
    sanitized(report, f);
  });
test.each([
  [{}, true], [{threshold_amount: 5001}, false], [{enforcement: {status: 'inactive'}}, false],
  [{enforcement: {status: 'true'}}, false], [{interval: 'day'}, false], [{currency: 'EUR'}, false],
  [{threshold_amount: '5000'}, null], [{threshold_amount: -1}, null], [{threshold_amount: 1.5}, null],
  [{object: 'organization.spend_alert'}, null], [{enforcement: null}, null]
])('monthly-limit compliance remains strict and privately evaluated for %j', async (change, expected) => {
  const f = fixture();
  f.replies.set('/organization/spend_limit', () => Response.json({object: 'organization.spend_limit', threshold_amount: 5000,
    currency: 'USD', interval: 'month', enforcement: {status: 'enforcing'}, ...change}));
  const report = await run(f); expect(report.organizationLimit.monthlyTargetCompliant).toBe(expected); sanitized(report, f);
});
test('unfiltered session inventory follows documented cursor and counts all allowlisted states', async () => {
  const f = fixture();
  f.replies.set(listPath, () => Response.json(page([session('sess_1', 'in_progress'), session('sess_2', 'requires_action')], true)));
  f.replies.set(listPath + '&after=sess_2', () => Response.json(page([session('sess_3', 'budget_reached'), session('sess_4', 'failed')])));
  const report = await run(f);
  expect(report.sessionInventory).toMatchObject({complete: true, statusCounts: {idle: 0, in_progress: 1, requires_action: 1, failed: 1, budget_reached: 1}});
  expect(f.transport.mock.calls.filter(c => String(c[0]).includes('?')).map(c => String(c[0]))).toEqual([origin + listPath, origin + listPath + '&after=sess_2']);
  sanitized(report, f);
});
test('an empty valid page is a complete observed inventory, never termination or launch permission', async () => {
  const f = fixture(); f.replies.set(listPath, () => Response.json(page([])));
  const report = await run(f); expect(report.sessionInventory.complete).toBe(true); expect(report.sessionInventory.statusCounts?.in_progress).toBe(0); sanitized(report, f);
});
test.each([
  {object: 'wrong'}, {has_more: undefined}, {first_id: 'different'}, {last_id: 'different'},
  {data: [session('sess_1', 'unknown')]}, {data: [{...session(), object: 'wrong'}]},
  {data: [session('bad/id')]}, {data: Array(101).fill(session())},
  {data: [], first_id: null, last_id: null, has_more: true}
])('malformed inventory %j produces unknown counts', async changed => {
  const f = fixture(); f.replies.set(listPath, () => Response.json({...page(), ...changed}));
  const report = await run(f); expect(report.sessionInventory).toMatchObject({complete: false, statusCounts: null}); sanitized(report, f);
});
test('repeated session/cursor prevents a false complete inventory', async () => {
  const f = fixture(); f.replies.set(listPath, () => Response.json(page([session('sess_1')], true)));
  f.replies.set(listPath + '&after=sess_1', () => Response.json(page([session('sess_1')], true)));
  const report = await run(f); expect(report.sessionInventory).toMatchObject({complete: false, statusCounts: null});
  expect(f.transport.mock.calls.filter(c => String(c[0]).includes('?'))).toHaveLength(2);
});
test('pagination exceeding three pages remains incomplete without a fourth request', async () => {
  const f = fixture();
  for (let i = 0; i < 3; i++) f.replies.set(listPath + (i ? `&after=sess_${i}` : ''), () => Response.json(page([session(`sess_${i + 1}`)], true)));
  const report = await run(f); expect(report.sessionInventory).toMatchObject({complete: false, statusCounts: null});
  expect(f.transport.mock.calls.filter(c => String(c[0]).includes('?'))).toHaveLength(3);
});
test.each([401, 403, 404, 429, 500])( 'HTTP %i preserves uncertainty and never serializes raw private errors', async status => {
  const f = fixture();
  for (const path of [modelPath, listPath, knownPath, '/organization/spend_limit']) f.replies.set(path, () => Response.json({error: {message: privateText}}, {status}));
  const report = await run(f);
  expect(report.model).toEqual({httpStatus: status, accessVerified: false});
  expect(report.sessionInventory).toMatchObject({httpStatus: status, complete: false, statusCounts: null});
  expect(report.knownSession).toEqual({httpStatus: status, identityVerified: false, state: 'UNKNOWN'});
  sanitized(report, f);
});
test.each(['model-id', 'session-id', 'session-object', 'session-state'])('wrong %s cannot establish observation identity/state', async kind => {
  const f = fixture();
  if (kind === 'model-id') f.replies.set(modelPath, () => Response.json({object: 'model', id: 'other'}));
  else f.replies.set(knownPath, () => Response.json({...session(knownId),
    ...(kind === 'session-id' ? {id: 'other'} : kind === 'session-object' ? {object: 'other'} : {status: privateText})}));
  const report = await run(f);
  if (kind === 'model-id') expect(report.model.accessVerified).toBe(false);
  else expect(report.knownSession.state).toBe('UNKNOWN');
  sanitized(report, f);
});
test.each(['timeout', 'redirect', 'oversize', 'malformed', 'utf8'])( '%s produces sanitized unknown observation without retries', async kind => {
  const f = fixture();
  f.replies.set(modelPath, () => {
    if (kind === 'timeout') throw new DOMException(privateText, 'TimeoutError');
    if (kind === 'redirect') return new Response(null, {status: 302, headers: {Location: 'https://evil.example/' + privateText}});
    if (kind === 'oversize') return new Response('x'.repeat(2_000_001));
    if (kind === 'utf8') return new Response(new Uint8Array([255]));
    return new Response(privateText);
  });
  const report = await run(f); expect(report.model.accessVerified).toBe(false);
  expect(f.transport.mock.calls.filter(c => String(c[0]).endsWith(modelPath))).toHaveLength(1); sanitized(report, f);
});
test('workflow exposes the existing protected key only to trusted read-only inspection with pinned actions', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/sovereign-provider-inspect.yml', import.meta.url), 'utf8');
  for (const text of ["github.actor_id == '353505747'", "github.actor == 'MightyMulligan-ops'", "github.ref == 'refs/heads/main'", "github.run_attempt == '1'",
    'environment: sovereign-controller', 'timeout-minutes: 5', 'persist-credentials: false', 'node-version: \'24\'', 'scripts/sovereign-provider-inspect.ts inspect']) expect(workflow).toContain(text);
  expect(workflow.match(/secrets\.OPENAI_API_KEY/g)).toHaveLength(1);
  expect(workflow).not.toMatch(/: write|pull_request_target|schedule:|npm install|pnpm |codex exec|sovereign-native\.ts merge/);
  expect(workflow).toContain('path: ${{ runner.temp }}/sovereign-provider-inspection.json');
  for (const action of workflow.matchAll(/^\s+- uses: (\S+)/gm)) expect(action[1]).toMatch(/@[a-f0-9]{40}$/);
});

test('legacy flag observation uses only repository-context variables without environment secrets or checkout', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/sovereign-provider-inspect.yml', import.meta.url), 'utf8');
  const flags = workflow.split('  legacy_flags:\n')[1]!;
  expect(flags).toBeDefined();
  for (const text of ["github.repository == 'MightyMulligan-ops/strategy-game'", "github.actor_id == '353505747'",
    "github.actor == 'MightyMulligan-ops'", "github.ref == 'refs/heads/main'", "github.run_attempt == '1'", 'timeout-minutes: 1', 'contents: read']) expect(flags).toContain(text);
  expect(flags).not.toMatch(/environment:|secrets\.|checkout@|api\.openai|OPENAI_API_KEY|GITHUB_TOKEN|: write/);
  expect([...flags.matchAll(/\$\{\{ vars\.([A-Z_]+) \}\}/g)].map(match => match[1])).toEqual([
    'SOVEREIGN_OVERNIGHT_ENABLED', 'SOVEREIGN_OVERNIGHT_SCHEDULE_ENABLED'
  ]);
  expect(flags).toContain('name: sovereign-legacy-flags-${{ github.run_id }}');
  expect(flags).toContain('path: ${{ runner.temp }}/sovereign-legacy-flags.json');
  for (const action of flags.matchAll(/^\s+uses: (\S+)/gm)) expect(action[1]).toMatch(/@[a-f0-9]{40}$/);
});
test.each([
  ['true', 'false', 'true', 'false'], ['false', 'true', 'false', 'true'],
  [undefined, undefined, 'UNSET_OR_UNAVAILABLE', 'UNSET_OR_UNAVAILABLE'],
  ['', 'TRUE', 'UNSET_OR_UNAVAILABLE', 'UNSET_OR_UNAVAILABLE']
])('actual inline flag collector safely maps %j/%j without inferring disabled state', (enabled, scheduled, expectedEnabled, expectedScheduled) => {
  const workflow = readFileSync(new URL('../../.github/workflows/sovereign-provider-inspect.yml', import.meta.url), 'utf8');
  const inline = workflow.match(/node --input-type=module <<'NODE'\n([\s\S]*?)\n          NODE/)![1]!.replace(/^          /gm, '');
  const directory = mkdtempSync(join(tmpdir(), 'sovereign-flags-'));
  try {
    const child = spawnSync(process.execPath, ['--input-type=module'], {input: inline, encoding: 'utf8', timeout: 5000, maxBuffer: 4096,
      env: {RUNNER_TEMP: directory, UNRELATED_SECRET: privateText,
        ...(enabled === undefined ? {} : {SOVEREIGN_OVERNIGHT_ENABLED: enabled}),
        ...(scheduled === undefined ? {} : {SOVEREIGN_OVERNIGHT_SCHEDULE_ENABLED: scheduled})}});
    expect(child.status).toBe(0); expect(child.stdout).toBe(''); expect(child.stderr).toBe('');
    const text = readFileSync(join(directory, 'sovereign-legacy-flags.json'), 'utf8');
    expect(JSON.parse(text)).toEqual({version: 1, context: 'repository', overnightEnabled: expectedEnabled,
      scheduleEnabled: expectedScheduled, paidExecutionAllowed: false});
    expect(text).not.toContain(privateText);
  } finally {rmSync(directory, {recursive: true, force: true});}
});
