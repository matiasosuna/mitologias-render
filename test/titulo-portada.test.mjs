// El título de la portada entra siempre en su caja (lib/titulo-portada.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { anchoTexto, renglones, tamTitulo } from '../lib/titulo-portada.mjs';

test('título corto: el tamaño de siempre', () => {
  assert.equal(tamTitulo('THE BLIND GOD'), 92);
  assert.equal(tamTitulo('THE WALL OF ASGARD'), 92);
});
test('palabra larga: se achica hasta entrar', () => {
  const t = tamTitulo('GENESIS 5: THE GENERATIONS FROM ADAM');
  assert.ok(t < 92 && t >= 70 && anchoTexto('GENERATIONS') * t <= 610, String(t));
});
test('todos los títulos de los guiones entran', () => {
  const raiz = new URL('../src/videos/', import.meta.url).pathname;
  for (const id of readdirSync(raiz)) {
    const f = `${raiz}${id}/guion.json`;
    if (!existsSync(f)) continue;
    const g = JSON.parse(readFileSync(f, 'utf8'));
    const t = (g.titulo?.en ?? g.titulo?.es ?? '').toUpperCase();
    if (!t) continue;
    const s = tamTitulo(t);
    for (const p of t.split(/\s+/)) assert.ok(anchoTexto(p) * s <= 610, `${id}: ${p}`);
    assert.ok(renglones(t, 610 / s) * s * 1.02 <= 480, id);
  }
});
