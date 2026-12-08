// Cola única de YouTube, Instagram y TikTok (scripts/cola.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  construirCola, actualizarCola, entrada, esQuien, clase, horaHST, HORAS_UTC, tieneYouTube, tieneInstagram, tieneTiktok, TIKTOK_DESDE, partesHechasIG,
  partesEstimadas, planTurno, estadoCola, limitar, usadas24h, MAX_ALCANZAR, TOPE_24H, FORMATOS, STORIES_GRIEGAS,
} from '../scripts/cola.mjs';

const raiz = new URL('../', import.meta.url).pathname;
const J = (f) => JSON.parse(readFileSync(raiz + f, 'utf8'));

// ── lista
const T = {
  'griegas-01-a': { titulo: 'A | Greek Mythology S1E1', temporada: 1, episodio: 1 },
  'griegas-02-b': { titulo: 'B | Greek Mythology S1E2', temporada: 1, episodio: 2 },
  'griegas-08-c': { titulo: 'C | Greek Mythology S2E1', temporada: 2, episodio: 1 },
  'griegas-09-d': { titulo: 'D | Greek Mythology S2E2', temporada: 2, episodio: 2 },
  'nordicas-01-e': { titulo: 'E | Norse Mythology S1E1', temporada: 1, episodio: 1 },
  'egipcias-01-f': { titulo: 'F | Egyptian Mythology S1E1', temporada: 1, episodio: 1 },
  'griegas-99-hades': { titulo: 'H | Lords of the Dead Special', temporada: 0, episodio: 3, especial: 'Lords of the Dead' },
  'nordicas-99-hel': { titulo: 'Hel | Lords of the Dead Special', temporada: 0, episodio: 1, especial: 'Lords of the Dead' },
  'griegas-97-odisea-1': { titulo: 'O1 | The Odyssey Special · Part 1', temporada: 0, episodio: 1, especial: 'The Odyssey', parte: 1 },
  'hawaianas-01-g': { titulo: 'G | Hawaiian Mythology S1E1', temporada: 1, episodio: 1 },
  'hawaianas-02-h': { titulo: 'H2 | Hawaiian Mythology S1E2', temporada: 1, episodio: 2 },
  'aztecas-01-i': { titulo: 'I | Aztec Mythology S1E1', temporada: 1, episodio: 1 },
  'nordicas-16-x': { titulo: 'X | Norse Mythology S2E3', temporada: 2, episodio: 3 },
};
// subidas a YouTube en este orden (como youtube-ids.json): mezcladas, con Shorts viejos
const YT = { 'griegas-01-a': 'v', 'nordicas-01-e': 'v', 'griegas-08-c': 'v', 'short-griegas-viejo': 'v', 'egipcias-01-f': 'v', 'griegas-02-b': 'v', 'nordicas-99-hel': 'v', 'griegas-99-hades': 'v', 'hawaianas-01-g': 'v' };

test('lista: lo publicado en el orden de YouTube por grupos (T1 griega, nórdica, egipcia, especiales, hawaiana, T2 griega)', () => {
  const ids = construirCola({ titulos: T, ytIds: YT, stories: [] }).map((e) => e.id);
  assert.deepEqual(ids.slice(0, 7), ['griegas-01-a', 'griegas-02-b', 'nordicas-01-e', 'egipcias-01-f', 'nordicas-99-hel', 'griegas-99-hades', 'hawaianas-01-g']);
  assert.equal(ids[7], 'griegas-08-c');
});

test('lista: después solo temporadas (T2 griega, nórdica, egipcia, después las T1); sin Odisea ni Stories', () => {
  const ids = construirCola({ titulos: T, ytIds: YT, stories: ['griegas-80-s'] }).map((e) => e.id);
  assert.deepEqual(ids.slice(8), ['griegas-09-d', 'nordicas-16-x', 'hawaianas-02-h', 'aztecas-01-i']);
});

test('lista: un "Who is…?" detrás de cada episodio que falta; mini historias viejas afuera', () => {
  const quien = ['short-griegas-quien-zeus', 'short-griegas-nadie', 'short-griegas-dioses-60s', 'short-griegas-quien-hermes'];
  const cola = construirCola({ titulos: T, ytIds: YT, quien, stories: [] });
  const ids = cola.map((e) => e.id);
  assert.ok(!ids.includes('short-griegas-nadie') && !ids.includes('short-griegas-viejo') && !ids.includes('short-griegas-dioses-60s'));
  assert.deepEqual(ids.slice(8, 13), ['griegas-09-d', 'short-griegas-quien-zeus', 'nordicas-16-x', 'short-griegas-quien-hermes', 'hawaianas-02-h']);
  assert.ok(esQuien('short-griegas-quien-zeus') && !esQuien('short-griegas-dioses-60s') && !esQuien('short-griegas-cerbero'));
});

test('lista: sobran "Who is…?" → van al final; formato por plataforma', () => {
  const cola = construirCola({ titulos: { 'griegas-01-a': T['griegas-01-a'] }, ytIds: { 'griegas-01-a': 'v' }, quien: ['short-griegas-quien-a', 'short-griegas-quien-b'], stories: [] });
  assert.deepEqual(cola.map((e) => e.id), ['griegas-01-a', 'short-griegas-quien-a', 'short-griegas-quien-b']);
  assert.deepEqual(cola[0].formato, { youtube: 'horizontal', instagram: 'horizontal', tiktok: 'vertical' }); // IG horizontal desde 2026-11-24
  assert.deepEqual(cola[1].formato, { youtube: 'short', instagram: 'short', tiktok: 'short' });
  assert.deepEqual(entrada('short-x-quien-y').formato, FORMATOS.short);
});

test('lista guardada: no se reordena; lo nuevo va al final', () => {
  const g = ['a', 'b', 'c'].map((id) => ({ id, tipo: 'episodio' }));
  const n = ['c', 'x', 'a', 'y'].map((id) => ({ id, tipo: 'episodio' }));
  assert.deepEqual(actualizarCola(g, n).map((e) => e.id), ['a', 'b', 'c', 'x', 'y']);
  assert.deepEqual(actualizarCola(null, n), n);
});

test('lista con los datos reales: empieza por la T1 griega y trae la T2 griega 10 y los "Who is…?" (sin Stories ni Odisea pendientes)', () => {
  const titulos = J('src/videos/titulos.json');
  const ytIds = Object.fromEntries(Object.keys(titulos).filter((id) => /^(griegas-(0\d|1[0-6])|nordicas-(0\d|1[0-5])|egipcias-(0\d|1[0-3])|hawaianas-0[1-5])-|-99-/.test(id)).map((id) => [id, 'v']));
  const cola = construirCola({ titulos, ytIds, quien: ['short-griegas-quien-zeus'] });
  assert.equal(cola[0].id, 'griegas-01-origen');
  const i = cola.findIndex((e) => e.id === 'griegas-17-dioniso-piratas');
  assert.equal(cola[i + 1].id, 'short-griegas-quien-zeus');
  assert.ok(cola.slice(0, i).every((e) => ytIds[e.id]));
  assert.ok(!cola.some((e) => STORIES_GRIEGAS.includes(e.id) || /odisea/.test(e.id) && !ytIds[e.id]));
});

// ── turnos
test('turnos: 6 por día, uno de cada serie (00 Gnosis, 04 Biblia, 08 griego, 12 nórdico, 16 egipcio, 20 hawaiano)', () => {
  assert.deepEqual(HORAS_UTC.map(horaHST), [16, 20, 0, 4, 8, 12]);
  assert.deepEqual(Object.fromEntries(HORAS_UTC.map((h) => [horaHST(h), clase(h)])),
    { 4: 'serie:biblia', 8: 'serie:griegas', 12: 'serie:nordicas', 16: 'serie:egipcias', 20: 'serie:hawaianas', 0: 'serie:gnosticas' });
});

test('turno de serie: el próximo de ESA serie que le falta a cada red, estricto en orden; especiales afuera', () => {
  const c = [ep('griegas-01'), ep('nordicas-01'), ep('griegas-02'), ep('griegas-03'), ep('nordicas-02'), sh('short-q1')];
  const tiene = { youtube: mapa(['griegas-01', 'nordicas-01']), instagram: mapa(['griegas-01']), tiktok: mapa([]) };
  const p = (pl, s, extra = {}) => planTurno({ cola: c, tiene, plataforma: pl, clase: `serie:${s}`, inicio: INICIO, ...extra }).ids;
  assert.deepEqual(p('youtube', 'griegas'), ['griegas-02', 'griegas-03', 'nordicas-02']); // 2 de la serie + relleno (LLENAR_YT, 2026-11-29)
  assert.deepEqual(p('instagram', 'griegas'), ['griegas-02']);
  assert.deepEqual(p('tiktok', 'griegas'), ['griegas-01']); // cada red sigue su propio orden
  assert.deepEqual(p('instagram', 'nordicas'), ['nordicas-01']);
  assert.deepEqual(p('youtube', 'nordicas'), ['nordicas-02', 'griegas-02', 'griegas-03']); // YouTube completa el turno con otra serie (2026-11-29)
  assert.deepEqual(p('youtube', 'biblia'), ['griegas-02', 'nordicas-02', 'griegas-03']); // sin episodios de esa serie: YouTube usa el lugar con otras
  assert.deepEqual(p('instagram', 'biblia'), []); // Instagram no
  assert.deepEqual(p('youtube', 'griegas', { listo: (id) => id !== 'griegas-02' }), ['nordicas-02']); // no listo: espera, no salta al 03 (el lugar va a otra serie)
  assert.deepEqual(p('youtube', 'griegas', { rota: (id) => id !== 'griegas-02' }), ['griegas-03', 'nordicas-02']); // especial: fuera de la rotación
  assert.deepEqual(planTurno({ cola: c, tiene, plataforma: 'youtube', clase: 'nada', inicio: INICIO }).ids, []);
});

test('YouTube: la serie con prioridad (Gnosis, Matías 2026-12-08) sale entera primero; Instagram no cambia', () => {
  const c = [ep('gnosticas-13'), ep('griegas-02'), ep('gnosticas-14'), ep('gnosticas-15'), ep('nordicas-02'), ep('gnosticas-16'), ep('gnosticas-17')];
  const tiene = { youtube: mapa(['gnosticas-13']), instagram: mapa([]), tiktok: mapa([]) };
  const p = (pl, s, extra = {}) => planTurno({ cola: c, tiene, plataforma: pl, clase: `serie:${s}`, inicio: INICIO, prioridad: 'gnosticas', ...extra }).ids;
  assert.deepEqual(p('youtube', 'griegas'), ['griegas-02', 'gnosticas-14', 'gnosticas-15', 'gnosticas-16', 'gnosticas-17', 'nordicas-02']);
  assert.deepEqual(p('youtube', 'gnosticas'), ['gnosticas-14', 'gnosticas-15', 'gnosticas-16', 'gnosticas-17', 'griegas-02', 'nordicas-02']);
  assert.deepEqual(p('youtube', 'griegas', { listo: (id) => id !== 'gnosticas-16' }), ['griegas-02', 'gnosticas-14', 'gnosticas-15', 'nordicas-02']); // estricto: no salta el 16
  assert.deepEqual(p('instagram', 'griegas'), ['griegas-02']); // Instagram: solo el de la serie, sin relleno ni prioridad
  assert.deepEqual(p('youtube', 'griegas', { prioridad: null }), ['griegas-02', 'gnosticas-14', 'nordicas-02', 'gnosticas-15', 'gnosticas-16', 'gnosticas-17']); // sin prioridad: de a uno por serie
});

// ── qué tiene cada plataforma
test('YouTube: lo de youtube-ids, con la fecha de subida del registro', () => {
  const m = tieneYouTube({ a: 'v', b: 'w' }, [{ id: 'b', fecha: '2026-10-17T10:00:00Z' }, { id: 'c', video: 'z', fecha: '2026-10-17T11:00:00Z' }]);
  assert.deepEqual([...m.keys()].sort(), ['a', 'b', 'c']);
  assert.equal(m.get('a'), 0);
  assert.equal(m.get('b'), Date.parse('2026-10-17T10:00:00Z'));
});

test('Instagram: episodio = todas sus partes (o Reel entero/apaisado de antes); Short por archivo', () => {
  const h = [
    { tipo: 'reel-apaisado-a-archivar', id: 'g1', fecha: '2026-10-10T00:00:00Z' },
    { tipo: 'reel-parte', id: 'n8', parte: 1, de: 2, fecha: '2026-10-11T00:00:00Z' }, { tipo: 'reel-parte', id: 'n8', parte: 2, de: 2, fecha: '2026-10-12T00:00:00Z' },
    { tipo: 'reel-parte', id: 'n9', parte: 1, de: 2, fecha: '2026-10-12T00:00:00Z' },
    { id: null, archivo: 'out/short-x/short-x.mp4', fecha: '2026-10-13T00:00:00Z' }, { tipo: 'episodio-borrado', id: 'g2', archivo: 'out/.instagram/g2/parte-1.mp4' },
  ];
  const m = tieneInstagram(h);
  assert.deepEqual([...m.keys()].sort(), ['g1', 'n8', 'short-x']);
  assert.equal(m.get('n8'), Date.parse('2026-10-12T00:00:00Z')); // cuando salió la última parte
  assert.deepEqual([...partesHechasIG(h, 'n9')], [1]);
});

test('TikTok: lo anotado en subidas-buffer (fecha o dueAt)', () => {
  const m = tieneTiktok([{ id: 'short-a', dueAt: '2026-10-12T14:00:00Z' }, { id: 'g1', tipo: 'episodio', fecha: '2026-10-18T00:00:00Z' }], null);
  assert.equal(m.get('short-a'), Date.parse('2026-10-12T14:00:00Z'));
  assert.ok(m.has('g1'));
});

test('TikTok desde cero (2026-10-29): lo anterior a TIKTOK_DESDE no cuenta y la serie vuelve a E1', () => {
  const buf = [{ id: 'griegas-01-origen', fecha: '2026-10-18T00:00:00Z' }, { id: 'griegas-02-prometeo', fecha: '2026-10-29T18:15:00Z' },
    { id: 'griegas-01-origen', fecha: '2026-10-29T22:15:00Z' }];
  const m = tieneTiktok(buf);
  assert.equal(TIKTOK_DESDE, '2026-10-29T21:00:00Z');
  assert.ok(!m.has('griegas-02-prometeo'));
  assert.equal(m.get('griegas-01-origen'), Date.parse('2026-10-29T22:15:00Z'));
  const cola = ['griegas-01-origen', 'griegas-02-prometeo', 'griegas-03-pandora'].map(entrada);
  const viejo = tieneTiktok(buf.slice(0, 2));
  const plan = planTurno({ cola, tiene: { youtube: new Map(), instagram: new Map(), tiktok: viejo }, plataforma: 'tiktok', clase: 'serie:griegas' });
  assert.deepEqual(plan.ids, ['griegas-01-origen']);
});

test('partes estimadas: < 175 s de contenido por parte (como vertical-partes.mjs)', () => {
  assert.equal(partesEstimadas({ fps: 30, total: 30 * 170, outroFrames: 0 }), 1);
  assert.equal(partesEstimadas({ fps: 30, total: 30 * 300, outroFrames: 30 * 10 }), 2);
  assert.equal(partesEstimadas({ fps: 30, total: 30 * 530, outroFrames: 0 }), 4);
  assert.equal(partesEstimadas(null), 3); // sin datos: el peor caso
});

// ── plan del turno
const ep = (id) => ({ id, tipo: 'episodio' }), sh = (id) => ({ id, tipo: 'short' });
const COLA = [ep('e1'), ep('e2'), ep('e3'), ep('e4'), ep('e5'), ep('e6'), ep('e7'), sh('short-q1'), ep('e8'), sh('short-q2')];
const mapa = (ids, f = 0) => new Map(ids.map((id) => [id, f]));
const INICIO = Date.parse('2026-10-18T18:00:00Z');
const plan = (tiene, plataforma, c, extra = {}) => planTurno({ cola: COLA, tiene, plataforma, clase: c, inicio: INICIO, ...extra }).ids;

test('puntero por plataforma y la que va adelante', () => {
  const tiene = { youtube: mapa(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']), instagram: mapa(['e1', 'e2']), tiktok: mapa([]) };
  const s = estadoCola({ cola: COLA, tiene, inicio: INICIO });
  assert.deepEqual(s.punteros, { youtube: 6, instagram: 2, tiktok: 0 });
  assert.equal(s.lider, 6);
  assert.equal(s.parejo, false);
  // un hueco cuenta: el puntero es el primero que falta
  assert.equal(estadoCola({ cola: COLA, tiene: { ...tiene, instagram: mapa(['e1', 'e3']) }, inicio: INICIO }).punteros.instagram, 1);
});

test('alcanzar: YouTube (adelante) NO publica episodios; IG hasta 4 por turno, TikTok de a 1, en orden, sin pasarse', () => {
  const tiene = { youtube: mapa(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']), instagram: mapa(['e1', 'e2', 'e3']), tiktok: mapa([]) };
  for (const c of ['alcanzar', 'episodio']) {
    assert.deepEqual(plan(tiene, 'youtube', c), []);
    assert.deepEqual(plan(tiene, 'instagram', c), ['e4', 'e5', 'e6']); // le faltan 3: no se adelanta a YouTube
    assert.deepEqual(plan(tiene, 'tiktok', c), ['e1']);
  }
  assert.deepEqual(plan(tiene, 'tiktok', 'alcanzar', { max: 2 }), ['e1', 'e2']); // TikTok frenado
  assert.equal(MAX_ALCANZAR.instagram, 4);
  assert.equal(MAX_ALCANZAR.tiktok, 1);
});

test('alcanzar: los "Who is…?" salen igual, a las tres juntas, antes que los episodios', () => {
  const tiene = { youtube: mapa(['e1', 'e2', 'e3', 'e4', 'e5', 'e6']), instagram: mapa(['e1']), tiktok: mapa([]) };
  assert.deepEqual(plan(tiene, 'youtube', 'quien'), ['short-q1']);
  assert.deepEqual(plan(tiene, 'instagram', 'quien'), ['short-q1', 'e2', 'e3', 'e4', 'e5']);
  assert.deepEqual(plan(tiene, 'tiktok', 'quien'), ['short-q1', 'e1']);
});

test('parejo: 1 episodio el mismo a las tres en el turno de las 08; "Who is…?" a las 12 y 20; nada en los demás', () => {
  const todos = ['e1', 'e2', 'e3'];
  const tiene = { youtube: mapa(todos), instagram: mapa(todos), tiktok: mapa(todos) };
  for (const p of ['youtube', 'instagram', 'tiktok']) {
    assert.deepEqual(plan(tiene, p, 'episodio'), ['e4']);
    assert.deepEqual(plan(tiene, p, 'quien'), ['short-q1']);
    assert.deepEqual(plan(tiene, p, 'alcanzar'), []);
  }
});

test('parejo: por día 1 episodio + 2 "Who is…?" en las tres', () => {
  const tiene = { youtube: mapa([]), instagram: mapa([]), tiktok: mapa([]) };
  const dia = ['alcanzar', 'quien', 'alcanzar', 'alcanzar', 'episodio', 'quien']; // 16, 20, 00, 04, 08, 12 HST
  let t = INICIO;
  for (const c of dia) {
    const planes = Object.fromEntries(['youtube', 'instagram', 'tiktok'].map((p) => [p, planTurno({ cola: COLA, tiene, plataforma: p, clase: c, inicio: t }).ids]));
    for (const [p, ids] of Object.entries(planes)) for (const id of ids) tiene[p].set(id, t + 1);
    t += 4 * 3600e3;
  }
  for (const p of ['youtube', 'instagram', 'tiktok']) assert.deepEqual([...tiene[p].keys()], ['short-q1', 'e1', 'short-q2']);
});

test('el plan sale de lo que había al EMPEZAR el turno: el orden en que corren las plataformas no lo cambia', () => {
  const todos = ['e1', 'e2', 'e3'];
  const tiene = { youtube: mapa(todos), instagram: mapa(todos), tiktok: mapa(todos) };
  tiene.youtube.set('e4', INICIO + 60e3); // YouTube ya publicó el de este turno
  assert.deepEqual(plan(tiene, 'youtube', 'episodio'), []);
  assert.deepEqual(plan(tiene, 'instagram', 'episodio'), ['e4']); // no se cree atrasada ni publica de más
  tiene.instagram.set('e4', INICIO + 120e3);
  assert.deepEqual(plan(tiene, 'instagram', 'episodio'), []); // un 2.º intento del mismo turno no repite
});

test('lo que no está listo no frena: se salta', () => {
  const tiene = { youtube: mapa(['e1']), instagram: mapa(['e1']), tiktok: mapa(['e1']) };
  assert.deepEqual(planTurno({ cola: COLA, tiene, plataforma: 'tiktok', clase: 'episodio', inicio: INICIO, listo: (id) => id !== 'e2' }).ids, ['e3']);
  assert.deepEqual(planTurno({ cola: COLA, tiene, plataforma: 'tiktok', clase: 'quien', inicio: INICIO, listo: (id) => id !== 'short-q1' }).ids, ['short-q2']);
});

test('TikTok atrasado alcanza solo y NO frena a YouTube e Instagram (siguen con su episodio)', () => {
  const tiene = { youtube: mapa(['e1', 'e2']), instagram: mapa(['e1', 'e2']), tiktok: mapa(['e1']) };
  assert.deepEqual(plan(tiene, 'youtube', 'episodio'), ['e3']);
  assert.deepEqual(plan(tiene, 'instagram', 'episodio'), ['e3']);
  assert.deepEqual(plan(tiene, 'youtube', 'alcanzar'), []);
  assert.deepEqual(plan(tiene, 'tiktok', 'alcanzar'), ['e2']);
});

test('YouTube o Instagram atrasada: la otra espera (entre ellas sí van parejas)', () => {
  const tiene = { youtube: mapa(['e1', 'e2']), instagram: mapa(['e1']), tiktok: mapa([]) };
  assert.deepEqual(plan(tiene, 'youtube', 'episodio'), []);
  assert.deepEqual(plan(tiene, 'instagram', 'episodio'), ['e2']);
});

// ── topes
test('topes de 24 h: Instagram cuenta cada parte; si no entra, menos episodios en el turno', () => {
  const partes = { e1: 2, e2: 3, e3: 2 };
  assert.deepEqual(limitar(['e1', 'e2', 'e3'], (id) => partes[id], 84, TOPE_24H.instagram), ['e1', 'e2']);
  assert.deepEqual(limitar(['e1', 'e2', 'e3'], (id) => partes[id], 89, TOPE_24H.instagram), []);
  assert.deepEqual(limitar(['a', 'b'], () => 1, 99, TOPE_24H.youtube), ['a']);
  assert.equal(TOPE_24H.instagram, 90);
  assert.equal(TOPE_24H.youtube, 100);
});

test('publicaciones en las últimas 24 h', () => {
  const ahora = Date.parse('2026-10-18T12:00:00Z');
  const reg = [{ fecha: '2026-10-18T11:00:00Z' }, { fecha: '2026-10-17T11:00:00Z' }, { dueAt: '2026-10-18T02:00:00Z' }, { dueAt: '2026-10-19T02:00:00Z' }, {}];
  assert.equal(usadas24h(reg, ahora), 2);
});

test('datos reales: la cola guardada tiene sus carpetas (salvo Stories que todavía no se hicieron)', () => {
  if (!existsSync(raiz + 'out/cola-unificada.json')) return;
  for (const e of J('out/cola-unificada.json')) if (!STORIES_GRIEGAS.includes(e.id)) assert.ok(existsSync(`${raiz}src/videos/${e.id}/guion.json`), e.id);
});

test('datos reales: cada especial de la lista tiene su lista de YouTube (Odisea, Stories, Lords of the Dead)', () => {
  const titulos = J('src/videos/titulos.json'), listas = J('src/videos/listas.json');
  const cola = construirCola({ titulos, ytIds: {} });
  for (const e of cola) if (titulos[e.id]?.especial) assert.ok(listas[titulos[e.id].especial], e.id);
});

test('Biblia (cuando vuelva): 1 capítulo por día a las 12 HST, en orden, sin mover el episodio de Myths de las 08', () => {
  const cola = [...COLA, entrada('biblia-genesis-01'), entrada('biblia-genesis-02'), entrada('biblia-genesis-03'), entrada('biblia-genesis-04')];
  const todos = ['e1', 'e2', 'e3'];
  const tiene = { youtube: mapa(todos), instagram: mapa(todos), tiktok: mapa(todos) };
  for (const p of ['youtube', 'instagram', 'tiktok']) {
    assert.deepEqual(planTurno({ cola, tiene, plataforma: p, clase: 'biblia', inicio: INICIO }).ids, ['biblia-genesis-01']);
    assert.deepEqual(planTurno({ cola, tiene, plataforma: p, clase: 'episodio', inicio: INICIO }).ids, ['e4'], 'la Biblia no cuenta como episodio de Myths');
  }
  const dia = ['alcanzar', 'alcanzar', 'alcanzar', 'alcanzar', 'episodio', 'biblia']; // 16, 20, 00, 04, 08, 12 HST
  let t = INICIO;
  for (const c of dia) {
    const planes = Object.fromEntries(['youtube', 'instagram', 'tiktok'].map((p) => [p, planTurno({ cola, tiene, plataforma: p, clase: c, inicio: t }).ids]));
    for (const [p, ids] of Object.entries(planes)) for (const id of ids) tiene[p].set(id, t + 1);
    t += 4 * 3600e3;
  }
  for (const p of ['youtube', 'instagram', 'tiktok']) assert.deepEqual([...tiene[p].keys()].slice(3), ['e4', 'biblia-genesis-01']);
  assert.deepEqual(planTurno({ cola, tiene: { youtube: mapa([]), instagram: mapa([]), tiktok: mapa([]) }, plataforma: 'youtube', clase: 'biblia', inicio: INICIO, listo: (id) => id !== 'biblia-genesis-01' }).ids, [], 'si el próximo no está verificado se espera: nunca se saltea a uno posterior');
});

test('Biblia en pausa (2026-10-24): ningún turno del día es de la Biblia', () => {
  assert.ok(!HORAS_UTC.some((h) => clase(h) === 'biblia'));
});

test('recuperar Instagram: el próximo de la serie aunque la serie haya publicado recién; estricto en orden', async () => {
  const { planRecuperar } = await import('../scripts/nube.mjs');
  const cola = ['griegas-01-a', 'griegas-02-b', 'griegas-08-c'].map((id) => ({ id, tipo: 'episodio' }));
  const tiene = { youtube: new Map(), instagram: new Map([['griegas-01-a', Date.now()]]), tiktok: new Map() };
  const b = { cola, tiene, serie: 'griegas', listo: () => true, rota: () => true };
  assert.deepEqual(planRecuperar(b).ids, ['griegas-02-b']);
  assert.deepEqual(planRecuperar({ ...b, listo: (id) => id !== 'griegas-02-b' }).ids, []); // no saltea
  assert.throws(() => planRecuperar({ ...b, serie: 'x' }), /serie desconocida/);
});

test('Instagram: un video por día, cada saga su día de la semana (hora de Hawái)', async () => {
  const { claseIG, serieDiaIG } = await import('../scripts/cola.mjs');
  const turno = (iso) => Date.parse(iso);
  // lunes 2026-12-07 en Hawái: Gnosis (00 HST = 10 UTC); las otras sagas de ese día no salen
  assert.equal(serieDiaIG(turno('2026-12-07T10:00:00Z')), 'gnosticas');
  assert.equal(claseIG('serie:gnosticas', turno('2026-12-07T10:00:00Z')), 'serie:gnosticas');
  assert.equal(claseIG('serie:griegas', turno('2026-12-07T18:00:00Z')), 'nada');
  // sábado 20 HST = domingo 06 UTC: sigue siendo sábado en Hawái → hawaianas
  assert.equal(claseIG('serie:hawaianas', turno('2026-12-13T06:00:00Z')), 'serie:hawaianas');
  // domingo en Hawái: nada
  assert.equal(serieDiaIG(turno('2026-12-13T22:00:00Z')), null);
  assert.equal(claseIG('serie:egipcias', turno('2026-12-14T02:00:00Z')), 'nada');
  // una vez por semana cada saga, ninguna dos veces
  const dias = [...Array(7)].map((_, i) => serieDiaIG(turno('2026-12-07T10:00:00Z') + i * 864e5)).filter(Boolean);
  assert.deepEqual(dias.sort(), ['biblia', 'egipcias', 'gnosticas', 'griegas', 'hawaianas', 'nordicas']);
  assert.equal(claseIG('nada', turno('2026-12-07T10:00:00Z')), 'nada');
});
