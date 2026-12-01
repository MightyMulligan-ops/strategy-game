import {readFileSync} from 'node:fs';
import {expect,test} from 'vitest';
const read=(file:string)=>readFileSync(new URL('../../.github/workflows/'+file,import.meta.url),'utf8');
test.each(['sovereign-hosted-pilot.yml','automation-015-codex-smoke.yml'])('retired %s has no provider, checkout or privileged publication path', file=>{
  const workflow=read(file);
  expect(workflow).toContain('run: exit 1 # Retired');
  expect(workflow).toContain('workflow_dispatch:');
  expect(workflow).toContain('contents: read');
  expect(workflow).not.toMatch(/uses:|secrets\.|OPENAI_API_KEY|contents: write|pull-requests: write|schedule:|workflow_run:/);
});
test('signed lane retains ordered reconstruction, isolated execution and authenticated publication',()=>{
  const task=read('sovereign-overnight-task.yml');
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
