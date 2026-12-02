import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {expect,test} from 'vitest';
const read=(file:string)=>readFileSync(new URL('../../.github/workflows/'+file,import.meta.url),'utf8');
const archived=(file:string)=>readFileSync(new URL('../../docs/archive/sovereign-v1/'+file,import.meta.url),'utf8');
const legacy=[
  ['sovereign-overnight-queue.yml','6acb37b8789b1a5ed8c232511238ebf4fa00dc784cd87a422ecd37414a468501'],
  ['sovereign-overnight-task.yml','89e392f279d98177684dcd93bd30bbcdb09e498187725d7b1daf29978ae3b40e'],
  ['sovereign-ledger-bootstrap.yml','ba6151d636d53e92405df53326a527d2ebbecb8a2d4c72d19f7d78a22a1d0a25'],
] as const;
test.each(legacy)('archived %s exactly preserves the fee3c50 v1 audit fixture', (file,digest)=>{
  expect(createHash('sha256').update(archived(file)).digest('hex')).toBe(digest);
});
test.each(legacy)('active %s is an inert manual tombstone without execution authority', file=>{
  const workflow=read(file);
  expect(workflow.split('\non:')[1]!.split('\npermissions:')[0]).toBe('\n  workflow_dispatch:');
  expect(workflow).toContain('\npermissions: {}\n');
  expect(workflow.match(/^  [a-zA-Z0-9_-]+:/gm)).toEqual(['  workflow_dispatch:','  retired:']);
  expect(workflow).toContain("github.repository == 'MightyMulligan-ops/strategy-game'");
  expect(workflow).toContain("github.ref == 'refs/heads/main'");
  expect(workflow).toContain("github.event_name == 'workflow_dispatch'");
  expect(workflow).toContain("github.actor == 'MightyMulligan-ops'");
  expect(workflow).toContain("github.actor_id == '353505747'");
  expect(workflow).toContain("github.run_attempt == '1'");
  expect(workflow).toContain('timeout-minutes: 1');
  expect(workflow.match(/^\s+run:.*$/gm)).toEqual(['        run: exit 1 # Retired; no credentials, claims, provider calls or bootstrap.']);
  expect(workflow.match(/^\s+- name:/gm)).toHaveLength(1);
  expect(workflow).not.toMatch(/uses:|environment:|env:|secrets\.|vars\.|github\.token|OPENAI_API_KEY|GITHUB_TOKEN|inputs:|outputs:|needs:|workflow_call:|schedule:|workflow_run:|repository_dispatch:|pull_request:|push:|contents:|actions:|issues:|pull-requests:|id-token:|scripts\/|https?:/);
});
test.each(['sovereign-hosted-pilot.yml','automation-015-codex-smoke.yml'])('retired %s has no provider, checkout or privileged publication path', file=>{
  const workflow=read(file);
  expect(workflow).toContain('run: exit 1 # Retired');
  expect(workflow).toContain('workflow_dispatch:');
  expect(workflow).toContain('contents: read');
  expect(workflow).not.toMatch(/uses:|secrets\.|OPENAI_API_KEY|contents: write|pull-requests: write|schedule:|workflow_run:/);
});
test('archived signed lane retains ordered reconstruction, isolated execution and authenticated publication evidence',()=>{
  const task=archived('sovereign-overnight-task.yml');
  const validation=task.split('\n  validate:')[1]!.split('\n  publish:')[0]!;
  expect(validation.indexOf('scripts/codex-proposal-replay.py')).toBeLessThan(validation.indexOf('pnpm install --frozen-lockfile'));
  expect(validation.indexOf('pnpm prepare:checks')).toBeLessThan(validation.indexOf('git apply --check'));
  expect(validation).not.toMatch(/OPENAI_API_KEY|GITHUB_TOKEN|contents: write|pull-requests: write/);
  expect(validation).toContain('scripts/codex-pilot-validator.ts');
  expect(validation).toContain('test -n "$VALIDATION_SHA256"');
  expect(validation).toContain('sha256sum --check --status');
  const publication=task.split('\n  publish:')[1]!;
  expect(publication).toContain("needs.validate.result == 'success'");
  expect(publication).toContain("needs.validate.outputs.validation_sha256 != ''");
  expect(publication).toContain('EXPECTED_VALIDATION_SHA256: ${{ needs.validate.outputs.validation_sha256 }}');
  expect(publication).not.toContain('OPENAI_API_KEY');
});
