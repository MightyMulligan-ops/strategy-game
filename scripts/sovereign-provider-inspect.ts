/** Trusted GET-only provider inspection. Private responses never leave this process. */
import {writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {githubApi, REPO, type NativeApi} from './sovereign-native.ts';

const OWNER = 'MightyMulligan-ops', OWNER_ID = 353505747;
const MODEL = 'gpt-6.2-astra';
const KNOWN_SESSION = 'sess_0a6133af5996ce81006afb0b7108bc8192b6388c5f4231b355';
const STATES = ['idle', 'in_progress', 'requires_action', 'failed', 'budget_reached'] as const;
type State = typeof STATES[number];
type Row = Record<string, unknown>;
type Reading = {httpStatus: number | null; data: Row | null};
type Counts = Record<State, number>;
function record(value: unknown): Row | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : null;
}
function requireFact(value: unknown, code: string): asserts value { if (!value) throw Error(code); }
function id(value: unknown): value is string { return typeof value === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(value); }
function state(value: unknown): value is State { return STATES.some(status => value === status); }
async function githubRead(api: NativeApi, path: string): Promise<Row> {
  const reply = await api.request('GET', path), data = record(reply.data);
  requireFact(reply.status === 200 && data, 'github-inspection-unavailable'); return data;
}
async function admission(api: NativeApi, env: NodeJS.ProcessEnv): Promise<string> {
  requireFact(env.GITHUB_REPOSITORY === REPO && env.GITHUB_REF === 'refs/heads/main' &&
    env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_RUN_ATTEMPT === '1' &&
    env.GITHUB_ACTOR === OWNER && env.GITHUB_ACTOR_ID === String(OWNER_ID) &&
    /^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '') && env.SOVEREIGN_PROVIDER_MODE === 'inspect', 'owner-inspection-only');
  const project = env.SOVEREIGN_EXPECTED_PROJECT_ID ?? '';
  requireFact(project === '' || /^proj_[A-Za-z0-9_-]{1,128}$/.test(project), 'invalid-expected-project');
  const permission = await githubRead(api, `/collaborators/${OWNER}/permission`), user = record(permission.user);
  requireFact(permission.permission === 'admin' && user?.login === OWNER && user.id === OWNER_ID, 'owner-permission');
  const main = await githubRead(api, '/git/ref/heads/main');
  requireFact(main.ref === 'refs/heads/main' && record(main.object)?.sha === env.GITHUB_SHA, 'trusted-main-drift');
  requireFact(typeof env.OPENAI_API_KEY === 'string' && env.OPENAI_API_KEY.length > 0, 'provider-key-unavailable');
  return project;
}
function providerReader(key: string, project: string, transport: typeof fetch) {
  return async (path: string): Promise<Reading> => {
    const fixed = [`/models/${MODEL}`, `/agents/sessions/${KNOWN_SESSION}`, '/organization/spend_limit'];
    if (project) fixed.push(`/organization/projects/${project}/spend_limit`);
    requireFact(fixed.includes(path) || /^\/agents\/sessions\?limit=100&order=desc(?:&after=[A-Za-z0-9_-]{1,256})?$/.test(path), 'provider-route-denied');
    let httpStatus: number | null = null;
    try {
      const response = await transport(`https://api.openai.com/v1${path}`, {method: 'GET', redirect: 'error',
        signal: AbortSignal.timeout(20_000), headers: {Authorization: `Bearer ${key}`, Accept: 'application/json',
          ...(path.startsWith('/agents/') ? {'OpenAI-Beta': 'agents=v1'} : {}),
          ...(project ? {'OpenAI-Project': project} : {})}});
      httpStatus = response.status;
      if (response.status !== 200) { await response.body?.cancel(); return {httpStatus, data: null}; }
      const chunks: Uint8Array[] = []; let size = 0;
      if (response.body) for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 2_000_000) throw Error('response-size');
        chunks.push(chunk);
      }
      const data = record(JSON.parse(new TextDecoder('utf8', {fatal: true}).decode(Buffer.concat(chunks))));
      return {httpStatus, data};
    } catch { return {httpStatus, data: null}; }
  };
}
async function inventory(read: ReturnType<typeof providerReader>) {
  const counts: Counts = {idle: 0, in_progress: 0, requires_action: 0, failed: 0, budget_reached: 0};
  const seen = new Set<string>(); let cursor = '', httpStatus: number | null = null;
  const incomplete = () => ({httpStatus, complete: false, statusCounts: null, snapshotOnly: true});
  for (let page = 0; page < 3; page++) {
    const reply = await read('/agents/sessions?limit=100&order=desc' + (cursor ? `&after=${cursor}` : ''));
    httpStatus = reply.httpStatus;
    const data = reply.data;
    if (!data || data.object !== 'list' || !Array.isArray(data.data) || data.data.length > 100 || typeof data.has_more !== 'boolean') return incomplete();
    const sessions = data.data.map(record);
    if (sessions.some(session => !session || session.object !== 'agent.session' || !id(session.id) || !state(session.status))) return incomplete();
    if (sessions.length === 0) {
      if (data.first_id !== null || data.last_id !== null || data.has_more) return incomplete();
    } else if (data.first_id !== sessions[0]!.id || data.last_id !== sessions.at(-1)!.id) return incomplete();
    for (const session of sessions) {
      const sessionId = session!.id as string, status = session!.status as State;
      if (seen.has(sessionId)) return incomplete();
      seen.add(sessionId); counts[status]++;
    }
    if (!data.has_more) return {httpStatus, complete: true, statusCounts: counts, snapshotOnly: true};
    if (!id(data.last_id) || data.last_id === cursor) return incomplete();
    cursor = data.last_id;
  }
  return incomplete();
}
function limitReading(reply: Reading, object: string, ceilingCents: number) {
  const data = reply.data, enforcement = record(data?.enforcement);
  const readable = !!data && data.object === object && typeof data.threshold_amount === 'number' &&
    Number.isSafeInteger(data.threshold_amount) && data.threshold_amount >= 0 &&
    typeof data.currency === 'string' && typeof data.interval === 'string' && typeof enforcement?.status === 'string';
  return {httpStatus: reply.httpStatus, readable,
    monthlyTargetCompliant: readable ? data!.currency === 'USD' && data!.interval === 'month' &&
      enforcement!.status === 'enforcing' && (data!.threshold_amount as number) <= ceilingCents : null};
}
/** Successful inspection is evidence only, never paid authority or an execution lock. */
export async function inspectProvider(api: NativeApi, env: NodeJS.ProcessEnv, transport: typeof fetch = fetch) {
  const project = await admission(api, env);
  const read = providerReader(env.OPENAI_API_KEY!, project, transport);
  const model = await read(`/models/${MODEL}`);
  const modelAccessVerified = model.data?.object === 'model' && model.data.id === MODEL;
  const sessions = await inventory(read);
  const known = await read(`/agents/sessions/${KNOWN_SESSION}`);
  const identityVerified = known.data?.object === 'agent.session' && known.data.id === KNOWN_SESSION;
  const knownState = identityVerified && state(known.data?.status) ? known.data!.status as State : 'UNKNOWN';
  const organizationLimit = limitReading(await read('/organization/spend_limit'), 'organization.spend_limit', 5000);
  const projectLimit = project ? limitReading(await read(`/organization/projects/${project}/spend_limit`), 'project.spend_limit', 4500) :
    {httpStatus: null, readable: false, monthlyTargetCompliant: null};
  return {version: 1, inspectionState: 'BLOCKED', paidExecutionAllowed: false, projectKeyBindingVerified: false,
    claimsReleased: false, providerTerminationVerified: false,
    model: {httpStatus: model.httpStatus, accessVerified: modelAccessVerified}, sessionInventory: sessions,
    knownSession: {httpStatus: known.httpStatus, identityVerified, state: knownState},
    organizationLimit, projectLimit: {requested: project.length > 0, ...projectLimit}};
}
async function cli() {
  requireFact(process.argv[2] === 'inspect' && process.argv.length === 3 && process.env.RUNNER_TEMP, 'inspection-command');
  const report = await inspectProvider(githubApi(process.env.GITHUB_TOKEN ?? ''), process.env);
  writeFileSync(join(process.env.RUNNER_TEMP, 'sovereign-provider-inspection.json'), JSON.stringify(report, null, 2) + '\n', {mode: 0o600});
  process.stdout.write('Read-only provider inspection recorded. Paid execution remains blocked.\n');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  cli().catch(() => {process.stderr.write('Provider inspection denied or unavailable; no authority granted.\n'); process.exitCode = 1;});
}
