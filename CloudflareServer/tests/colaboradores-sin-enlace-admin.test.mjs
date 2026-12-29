import test from 'node:test';
import assert from 'node:assert/strict';
import { colaboradoresLoginHTML, colaboradoresDashboardHTML, adminColaboradoresHTML } from '../src/colaboradores-ui.js';

test('el acceso de colaboradores no anuncia ni enlaza el panel administrador', () => {
  const html = colaboradoresLoginHTML('nonce-prueba');
  assert.match(html, /DARK RESET · COLABORADORES/);
  assert.doesNotMatch(html, /<a\s+href="\/admin"/);
  assert.doesNotMatch(html, />Administrador<\/a>/);
});

test('el área administrativa conserva su enlace de regreso', () => {
  const html = adminColaboradoresHTML('nonce-prueba','token-csrf');
  assert.match(html, /href="\/admin"/);
});

test('panel de KEYs sigue disponible para colaboradores', () => {
  const html = colaboradoresDashboardHTML('nonce-prueba','token-csrf');
  assert.match(html, /Renovar KEY/);
  assert.match(html, /Eliminar KEY definitivamente/);
});
