import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Regression guard: Cloudflare Workers rejects PBKDF2 iteration counts >100000.
// Integration tests in colaboradores.test.mjs exercise create/login/password reset.
test('PBKDF2 colaborador respeta limite de Cloudflare Workers (100000)', () => {
  const source = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  const setting = source.match(/const COLLABORATOR_PBKDF2_ITERATIONS\s*=\s*(\d+)\s*;/);
  assert.ok(setting, 'Debe existir un valor centralizado de iteraciones');
  assert.equal(Number(setting[1]), 100000);
  assert.match(source, /iterations:COLLABORATOR_PBKDF2_ITERATIONS/);
  assert.doesNotMatch(source, /iterations:\s*170000/);
});
