// Publicación desde GitHub Actions (workflow "publicar" del repo público mitologias-render), sin la Mac.
// UNA sola cola para YouTube, Instagram y TikTok (scripts/cola.mjs; guardada en la rama "estado" como cola-unificada.json):
// cada turno (cada 4 h) cada plataforma publica lo que le toca según esa lista. Instagram: un video por día, cada saga su
// día de la semana (cola.mjs › DIA_IG, desde 2026-12-05).
// Los videos y portadas viven como assets del release "media" del repo público; si falta uno, se renderiza en la misma
// corrida y se sube. Sus URL públicas las bajan Instagram y Buffer.
// Uso (con NUBE=1, en Actions):
//   node scripts/nube.mjs cola                         → arma/actualiza out/cola-unificada.json (lo nuevo va al final)
//   node scripts/nube.mjs plan                         → qué publicaría cada plataforma en este turno (no publica)
//   node scripts/nube.mjs turno youtube|instagram|tiktok → publica lo de este turno en esa plataforma (una vez por turno)
//   node scripts/nube.mjs adelantar                    → deja en el release lo que van a usar los próximos turnos
//   node scripts/nube.mjs sembrar [--max=4]            → (Mac) sube al release lo ya renderizado de lo próximo
// Cada plataforma se hace una sola vez por turno (out/turnos.json en el estado): otra corrida del mismo turno no repite.
// Desde 2026-11-24 (Matías: solo Instagram, horizontal): publica solo Instagram (ACTIVAS), con el episodio horizontal 16:9, y solo
// episodios cuyo guion tenga "claridad": true (la marca Matías a mano después de revisar el render).
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, rmSync, copyFileSync, mkdtempSync, readdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { ganchoParte } from './titulos.mjs';
import { viejosDeArchivo } from './legacy.mjs';
import { SEG_GANCHO, desplazarSrt } from './gancho-horizontal.mjs';
import { tieneGancho } from '../lib/marco.mjs';
import {
  HORAS_UTC, clase, construirCola, actualizarCola, tieneYouTube, tieneInstagram, tieneTiktok,
  planTurno, SERIE_HST, estadoCola, limitar, usadas24h, esQuien, esShort, PLATAFORMAS, MAX_ALCANZAR, MAX_TIKTOK_FRENADO, TOPE_24H, TOPE_COLA_BUFFER,
  horizontalTurno, claveHorizontal, esBiblia, ACTIVAS, proximosSerie, YT_DESDE, claseIG, PRIORIDAD_YT, ADELANTAR_PRIORIDAD, serieDe,
} from './cola.mjs';
import { tituloQuienHorizontal, listaQuien, mitologiaEn } from '../lib/quien.mjs';
import * as yo from './nube.mjs'; // este mismo módulo, para pasárselo a buffer-tiktok (ver prepararTiktok)

export const REPO = 'matiasosuna/mitologias-render', RELEASE = 'media';
// GitHub acepta hasta 1000 assets por release: cuando "media" se llena se sigue en "media-2", "media-3"… (2026-11-05)
export const TOPE_ASSETS = 980; // margen para subidas en paralelo
export const urlAsset = (nombre, release = RELEASE) => `https://github.com/${REPO}/releases/download/${release}/${nombre}`;
/** Releases de videos con su cantidad de assets, en orden (media, media-2, …). */
export const releasesMedia = (filas) => filas.filter((r) => /^media(-\d+)?$/.test(r.tag)).sort((a, b) => (+a.tag.split('-')[1] || 1) - (+b.tag.split('-')[1] || 1));
/** Dónde subir un asset nuevo: el primer release con lugar, o el nombre del próximo a crear. */
export function releaseConLugar(filas, tope = TOPE_ASSETS) {
  const rs = releasesMedia(filas);
  const libre = rs.find((r) => r.n < tope);
  return libre ? { tag: libre.tag, crear: false } : { tag: `media-${rs.length ? (+rs.at(-1).tag.split('-')[1] || 1) + 1 : 1}`.replace(/^media-1$/, 'media'), crear: true };
}
export function leerReleases() {
  const out = execFileSync('gh', ['api', `repos/${REPO}/releases`, '--paginate', '-q', '.[]|"\\(.tag_name) \\(.assets|length)"'], { encoding: 'utf8' });
  return out.split('\n').filter(Boolean).map((l) => { const [tag, n] = l.split(' '); return { tag, n: +n }; });
}
let tagsCache;
const tagsMedia = () => { try { tagsCache ??= releasesMedia(leerReleases()).map((r) => r.tag); } catch { tagsCache = [RELEASE]; } return tagsCache.length ? tagsCache : [RELEASE]; };
const dondeCache = new Map();
/** Release que tiene el asset (o null): prueba media, media-2, … */
export function dondeAsset(nombre) {
  if (dondeCache.has(nombre)) return dondeCache.get(nombre);
  for (const tag of tagsMedia()) {
    try { execFileSync('curl', ['-fsIL', '--retry', '2', '-o', '/dev/null', urlAsset(nombre, tag)], { stdio: 'ignore' }); dondeCache.set(nombre, tag); return tag; } catch {}
  }
  return null;
}

// ── turnos: cron cada 4 h a las 2, 6, 10, 14, 18 y 22 UTC = 16, 20, 00, 04, 08 y 12 HST (UTC−10)
/** Fecha del turno: la de creación de la corrida (TURNO_FECHA, la pone el workflow) aunque haya esperado en la cola. */
export const fechaTurno = () => new Date(process.env.TURNO_FECHA || Date.now());
/** Hora UTC del turno al que pertenece una fecha: el último ya empezado (los cron de Actions suelen llegar tarde). */
export const turnoUTC = (fecha) => [...HORAS_UTC].reverse().find((h) => h <= fecha.getUTCHours()) ?? 22;
export { horaHST } from './cola.mjs';
/** Comienzo (ms UTC) del turno al que pertenece una fecha. */
export function inicioTurno(fecha) {
  const t = turnoUTC(fecha);
  return Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate(), t) - (t > fecha.getUTCHours() ? 864e5 : 0);
}
/** Clave de "este paso ya se hizo en este turno", p. ej. 2026-10-14T18Z|cola-youtube. */
export const claveTurno = (fecha, paso) => `${new Date(inicioTurno(fecha)).toISOString().slice(0, 13)}Z|${paso}`;

// ── nombres de los assets del release y su lugar en out/
const ASSETS = {
  short: [(id) => `${id}.mp4`, (id) => `${id}.mp4`],
  parte: [(id, n) => `${id}.parte-${n}.mp4`, (id, n) => `${id}.parte-${n}.mp4`],
  partes: [(id) => `${id}.partes.json`, () => 'partes.json'],
  tiktok: [(id) => `${id}.tiktok.mp4`, (id) => `${id}.tiktok.mp4`],
  'tiktok-meta': [(id) => `${id}.tiktok.json`, () => 'tiktok.json'], // huella del guion del mp4 de TikTok de un episodio
  vertical: [(id) => `${id}.vertical.mp4`, (id) => `${id}.vertical.mp4`],
  'portada-short': [(id) => `${id}.portada-short.jpg`, () => 'portada-short.jpg'],
  'portada-ig': [(id) => `${id}.portada-ig.jpg`, () => 'portada-ig.jpg'],
  'portada-ig-parte': [(id, n) => `${id}.portada-ig-${n}.jpg`, (id, n) => `portada-ig-${n}.jpg`], // con su "n/m" debajo del título
  'tapa-ig': [(id, n) => (n ? `${id}.tapa-ig-${n}.jpg` : `${id}.tapa-ig.jpg`), (id, n) => (n ? `tapa-ig-${n}.jpg` : 'tapa-ig.jpg')],
  horizontal: [(id) => `${id}.horizontal.mp4`, (id) => `${id}.en.mp4`], // el episodio largo que sube subir.mjs
  'horizontal-meta': [(id) => `${id}.horizontal.json`, () => 'horizontal.json'], // huella del guion del horizontal (episodios con gancho)
  'srt-en': [(id) => `${id}.en.srt`, (id) => `${id}.en.srt`],
  'srt-es': [(id) => `${id}.es.srt`, (id) => `${id}.es.srt`],
  miniatura: [(id) => `${id}.miniatura.jpg`, () => 'miniatura.jpg'],
};
const claseAsset = (c) => { if (!ASSETS[c]) throw new Error(`clase de asset desconocida: ${c}`); return ASSETS[c]; };
export const nombreAsset = (id, c, n) => claseAsset(c)[0](id, n);
export const rutaLocal = (id, c, n) => join('out', id, claseAsset(c)[1](id, n));

/** La marca "claridad": true (2026-11-24, la pone Matías a mano al revisar el render) no cuenta para la huella: marcar no tira
 *  el horizontal ya revisado ni el VERIFICADO. Se saca con su coma (vaya primera, en el medio o última), así queda el texto de antes. */
export function sinClaridad(texto) {
  const clave = /,\s*"claridad"\s*:\s*(?:true|false)/;
  return clave.test(texto) ? texto.replace(clave, '') : texto.replace(/"claridad"\s*:\s*(?:true|false)\s*,\s*/, '');
}
/** Huella del guion + timeline: si cambia (p. ej. elenco oficial nuevo), los verticales viejos no se reusan. */
export function huella(id) {
  const h = createHash('sha1');
  for (const f of ['guion.json', 'timeline.json']) {
    const r = join('src/videos', id, f);
    if (!existsSync(r)) continue;
    const b = readFileSync(r);
    h.update(f === 'guion.json' && b.includes('"claridad"') ? sinClaridad(b.toString('utf8')) : b);
  }
  return h.digest('hex').slice(0, 12);
}

export const leerLista = (archivo) => (existsSync(archivo) ? readFileSync(archivo, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean) : []);
/** Miniaturas que YouTube rechazó (límite): registro solo-agregar con estado pendiente | ok, por video. */
export function miniaturasPendientes(reg) {
  reg = reg.filter((r) => !r.tipo); // las de tipo 'lista' | 'subtitulos' son de completarYT
  const ok = new Set(reg.filter((r) => r.estado === 'ok').map((r) => r.video));
  return [...new Map(reg.filter((r) => r.estado === 'pendiente' && !ok.has(r.video)).map((r) => [r.video, r])).values()];
}
/** Lo que falta completar en YouTube ('lista' | 'subtitulos'), por video, en el orden en que quedó pendiente. Mismo registro
 *  solo-agregar que las miniaturas: manda la última anotación de cada video, así un 'pendiente' nuevo después de un 'ok'
 *  lo vuelve a poner en cola (p. ej. los que quedaron "ok" sin lista porque su temporada no tenía nombre). */
export function completarPendientes(reg, tipo) {
  const ultimo = new Map();
  for (const r of reg) if (r.tipo === tipo) { ultimo.delete(r.video); ultimo.set(r.video, r); }
  return [...ultimo.values()].filter((r) => r.estado === 'pendiente');
}
/** Subtítulos (CC) por 24 h y por corrida: ~900 unidades cada video; lo demás de la cuota queda para subir episodios. */
export const TOPE_CC = { dia: 7, corrida: 3 };
/** Cuántos subtítulos se pueden poner ahora. */
export const cupoCC = (reg, ahora = Date.now()) => Math.max(0, Math.min(TOPE_CC.corrida, TOPE_CC.dia - reg.filter((r) => r.tipo === 'subtitulos' && r.estado === 'ok' && ahora - Date.parse(r.fecha) < 864e5).length));
/** Título con el que subir.mjs sube un Short nativo (sirve para no subirlo dos veces). */
export const tituloShortYT = (guion) => `${guion.gancho.en} #Shorts`;
/** Busca un título en la salida de `youtube-api.mjs videos` (id \t estado \t título). */
export function buscarTitulo(listado, titulo) {
  const fila = listado.split('\n').map((l) => l.split('\t')).find((c) => c.length >= 3 && c.slice(2).join('\t').trim() === titulo.trim());
  return fila ? fila[0] : null;
}
/** Argumentos extra de subir.mjs para un episodio: especiales y Stories a su lista (Odisea, Greek Myth Stories…). */
export function extraYT(entradaTitulos, listas) {
  const l = entradaTitulos?.especial && listas[entradaTitulos.especial];
  return l ? [`--lista=${l}`] : [];
}

// ── release
/** Guarda: ningún video ni portada (video, partes, tiktok, portada-ig/short, tapa-ig, miniatura) se sube ni se baja para publicar
 *  si el guion de su episodio todavía tiene una clave vieja con diseño oficial (personajes, animales o los de la portada). */
export function guardaLegacy(nombre, viejos = viejosDeArchivo) {
  const m = /^([^.]+)\.(?:horizontal\.mp4|vertical\.mp4|tiktok\.mp4|mp4|parte-\d+\.mp4|portada-ig(?:-\d+)?\.jpg|portada-short\.jpg|tapa-ig(?:-\d+)?\.jpg|miniatura\.jpg)$/.exec(basename(nombre));
  if (!m || !existsSync(join('src/videos', m[1], 'guion.json'))) return;
  const v = viejos(m[1]);
  if (v.length) throw new Error(`${nombre}: no se sube/publica; el guion de ${m[1]} tiene ${v.length} claves viejas con diseño nuevo, p. ej. ${v[0]}`);
}
/** Baja un asset del release a `destino`. false si no está. */
export function bajar(nombre, destino) {
  guardaLegacy(nombre);
  mkdirSync(dirname(destino), { recursive: true });
  const tmp = `${destino}.bajando`;
  const tag = dondeAsset(nombre);
  if (!tag) return false;
  try { execFileSync('curl', ['-fsSL', '--retry', '3', '-o', tmp, urlAsset(nombre, tag)], { stdio: 'ignore' }); renameSync(tmp, destino); return true; }
  catch { rmSync(tmp, { force: true }); return false; }
}
export const hayAsset = (nombre) => Boolean(dondeAsset(nombre));
/** Release donde subir `nombre`: donde ya está (se pisa) o el primero con lugar (lo crea si están todos llenos). */
function destinoSubida(nombre) {
  const ya = dondeAsset(nombre);
  if (ya) return ya;
  const { tag, crear } = releaseConLugar(leerReleases());
  if (crear) {
    try { execFileSync('gh', ['release', 'create', tag, '-R', REPO, '--title', tag, '--notes', 'Videos y portadas (sigue de "media": GitHub permite 1000 archivos por release)'], { stdio: 'ignore' }); console.log(`  release nuevo: ${tag}`); }
    catch {} // otro job lo creó al mismo tiempo
    tagsCache = undefined;
  }
  return tag;
}
/** Sube (o reemplaza) un archivo como asset del release y devuelve su URL pública. */
export function subirAsset(ruta, nombre) {
  guardaLegacy(nombre);
  const dir = mkdtempSync(join(tmpdir(), 'media-')), f = join(dir, nombre);
  copyFileSync(ruta, f);
  const tag = destinoSubida(nombre);
  try { execFileSync('gh', ['release', 'upload', tag, f, '--clobber', '-R', REPO], { stdio: ['ignore', 'ignore', 'inherit'] }); }
  finally { rmSync(dir, { recursive: true, force: true }); }
  dondeCache.set(nombre, tag);
  console.log(`  ↑ release ${tag}: ${nombre}`);
  return urlAsset(nombre, tag);
}
/** URL pública de un archivo: si el release ya lo tiene se usa ese; si no, se sube. Espera a que responda. */
export function publicarUrl(ruta, nombre) {
  const url = hayAsset(nombre) ? urlAsset(nombre, dondeAsset(nombre)) : subirAsset(ruta, nombre);
  const sirve = () => { try { execFileSync('curl', ['-fsIL', '--retry', '2', '-o', '/dev/null', url], { stdio: 'ignore' }); return true; } catch { return false; } };
  for (let i = 0; i < 40 && !sirve(); i++) execFileSync('sleep', ['5']); // un asset recién subido puede tardar ~1–3 min en servirse
  if (!sirve()) throw new Error(`el release no sirve ${nombre}`);
  return url;
}

// ── asegurar: dejar el archivo en out/ (bajado del release o renderizado acá y subido)
const correr = (script, id, ...extra) => execFileSync('node', [script, id, ...extra], { stdio: ['ignore', 'inherit', 'inherit'] });
/** ¿Ya hay partes de este episodio publicadas en Instagram? (entonces se termina con las mismas partes) */
const empezadoIG = (id) => leerJSON('out/subidas-instagram.json', []).some((h) => h.tipo === 'reel-parte' && h.id === id);
/** Partes que sirven: ritmo normal, el cartel del título actual y la huella del guion actual (elenco oficial), o
 *  cualquiera si el episodio ya empezó a publicarse con ellas. Sin huella (partes de antes) vale lo demás. */
export const partesVigentes = (partes, empezado, gancho, h) => Boolean(partes) && (empezado || (partes.ritmo !== 'rapido'
  && (gancho === undefined || partes.gancho === gancho) && (h === undefined || partes.huella === h)));
// vertical-partes.mjs le pasa a cada parte su cartel gancho (título del capítulo, de titulos.json) por inputProps
function renderPartes(id) {
  bajar(nombreAsset(id, 'portada-ig'), rutaLocal(id, 'portada-ig')); // misma portada que la Mac, si está
  correr('scripts/vertical-partes.mjs', id); // ritmo normal (--rapido apagado por defecto)
  const { de } = JSON.parse(readFileSync(rutaLocal(id, 'partes'), 'utf8'));
  for (let n = 1; n <= de; n++) subirAsset(rutaLocal(id, 'parte', n), nombreAsset(id, 'parte', n));
  if (existsSync(rutaLocal(id, 'portada-ig'))) subirAsset(rutaLocal(id, 'portada-ig'), nombreAsset(id, 'portada-ig')); // con gancho narrado no hay portada adentro del video
  subirAsset(rutaLocal(id, 'partes'), nombreAsset(id, 'partes')); // al final: marca que el juego de partes está completo
}
const RENDER = {
  short: (id) => correr('scripts/short-render.mjs', id),
  partes: renderPartes,
  parte: renderPartes,
  vertical: (id) => correr('scripts/vertical-render.mjs', id),
  'portada-ig': (id) => correr('scripts/portadas-ig.mjs', id),
  'portada-ig-parte': (id, n) => correr('scripts/portadas-ig.mjs', id, `--parte=${n}`),
  'portada-short': (id) => correr('scripts/portadas-short.mjs', id),
  miniatura: (id) => correr('scripts/miniaturas.mjs', id),
};
/** Devuelve la ruta local del archivo, o null si no se pudo conseguir. */
export function asegurar(id, c, n) {
  const ruta = rutaLocal(id, c, n);
  if (existsSync(ruta) || bajar(nombreAsset(id, c, n), ruta)) {
    // partes con otro ritmo, título o guion (y episodio sin empezar en Instagram): se rehacen y reemplazan en el release
    if (c !== 'partes' || partesVigentes(leerJSON(ruta, null), empezadoIG(id), ganchoParte(id), huella(id))) return ruta;
    console.log(`  partes viejas (otro ritmo, título o guion) de ${id}: se rehacen`);
    rmSync(ruta, { force: true });
    for (let k = 1; k <= 12; k++) rmSync(rutaLocal(id, 'parte', k), { force: true });
  }
  if (!RENDER[c]) return null;
  console.log(`  render en la nube: ${id} (${c})`);
  RENDER[c](id, n);
  if (c !== 'parte' && c !== 'partes' && c !== 'vertical') subirAsset(ruta, nombreAsset(id, c, n));
  return existsSync(ruta) ? ruta : null;
}
const EPISODIO = ['horizontal', 'srt-en', 'srt-es', 'miniatura'];
/** Trae del último artefacto vigente de render-nube (`<id>-horizontal`) los archivos que falten. */
function desdeArtefacto(id, clases) {
  const nombre = `${id}-horizontal`;
  let a;
  try {
    a = JSON.parse(execFileSync('gh', ['api', `repos/${REPO}/actions/artifacts?name=${nombre}&per_page=30`], { encoding: 'utf8' })).artifacts
      .filter((x) => !x.expired).sort((x, y) => y.created_at.localeCompare(x.created_at))[0];
  } catch { return false; }
  if (!a) return false;
  const dir = mkdtempSync(join(tmpdir(), 'art-'));
  try {
    execFileSync('gh', ['run', 'download', String(a.workflow_run.id), '-n', nombre, '-D', dir, '-R', REPO], { stdio: ['ignore', 'ignore', 'inherit'] });
    const archivos = readdirSync(dir, { recursive: true }).map(String);
    for (const c of clases) {
      const f = archivos.find((x) => basename(x) === basename(rutaLocal(id, c)));
      if (f) { mkdirSync(dirname(rutaLocal(id, c)), { recursive: true }); copyFileSync(join(dir, f), rutaLocal(id, c)); }
    }
    console.log(`  artefacto ${nombre} (corrida ${a.workflow_run.id})`);
    return true;
  } catch { return false; } finally { rmSync(dir, { recursive: true, force: true }); }
}
/** Episodio largo en out/: release → artefacto de render-nube → render acá (si `render`). Lo nuevo se sube al release. */
/** El horizontal anota la huella del guion con que se hizo (<id>.horizontal.json): si hay huella y no es la actual (p. ej. se
 *  le sacó el gancho, 2026-10-24) se tira y se renderiza de nuevo. Sin huella (horizontales de antes del gancho): sirve. */
/** Estilo de personajes con que se renderiza (igual a ESTILO_PJ de src/comun/vasija.tsx; lo controla un test). Los episodios
 *  con la marca de claridad (la tanda nueva desde el E1) se vuelven a renderizar si su horizontal es de otro estilo. */
export const PJ = 'v7+animales+camara2+subs'; // estilo de personajes (ESTILO_PJ) + revisión; cambiarlo rehace los horizontales con claridad
export function horizontalVigente(id) {
  const meta = rutaLocal(id, 'horizontal-meta');
  if (!existsSync(meta)) bajar(nombreAsset(id, 'horizontal-meta'), meta);
  const m = leerJSON(meta, {}), h = m.huella;
  if (claro(id) && m.pj !== PJ) return false;
  return h === undefined || h === huella(id);
}
/** Prerender: el asset del release sirve solo si es de este guion (horizontal y vertical de episodio miran su huella, como el turno). */
export function assetVigente(id, c) {
  if (!hayAsset(nombreAsset(id, c))) return false;
  if (c === 'horizontal') return horizontalVigente(id);
  if (c === 'tiktok' && !esShort(id)) { const meta = rutaLocal(id, 'tiktok-meta'); return bajar(nombreAsset(id, 'tiktok-meta'), meta) && leerJSON(meta, {}).huella === huella(id); }
  return true;
}
export function asegurarEpisodio(id, { render = true } = {}) {
  if (!horizontalVigente(id)) {
    console.log(`  ${id}: horizontal de un guion viejo (otra huella): se renderiza de nuevo`);
    for (const c of ['horizontal', 'srt-en', 'srt-es', 'horizontal-meta']) rmSync(rutaLocal(id, c), { force: true });
    if (!render) return false;
    mkdirSync(join('out', id), { recursive: true });
    correr('scripts/motor-render.mjs', id, '--imagen=en', '--audio=en');
    if (!existsSync(rutaLocal(id, 'miniatura'))) correr('scripts/miniaturas.mjs', id);
    writeFileSync(rutaLocal(id, 'horizontal-meta'), JSON.stringify({ huella: huella(id), pj: PJ }));
    for (const c of [...EPISODIO, 'horizontal-meta']) if (existsSync(rutaLocal(id, c))) subirAsset(rutaLocal(id, c), nombreAsset(id, c));
    return existsSync(rutaLocal(id, 'horizontal'));
  }
  const faltan = () => EPISODIO.filter((c) => !existsSync(rutaLocal(id, c)));
  let f = EPISODIO.filter((c) => !existsSync(rutaLocal(id, c)) && !bajar(nombreAsset(id, c), rutaLocal(id, c)));
  const subirNuevos = (antes) => { for (const c of antes) if (existsSync(rutaLocal(id, c))) subirAsset(rutaLocal(id, c), nombreAsset(id, c)); };
  if (f.length && desdeArtefacto(id, f)) { subirNuevos(f); f = faltan(); }
  if (render && (f.includes('horizontal') || f.includes('miniatura'))) {
    console.log(`  render en la nube: ${id} (horizontal)`);
    if (!existsSync(rutaLocal(id, 'horizontal'))) correr('scripts/motor-render.mjs', id, '--imagen=en', '--audio=en');
    if (!existsSync(rutaLocal(id, 'miniatura'))) correr('scripts/miniaturas.mjs', id);
    writeFileSync(rutaLocal(id, 'horizontal-meta'), JSON.stringify({ huella: huella(id), pj: PJ })); f.push('horizontal-meta');
    subirNuevos(f); f = faltan();
  }
  return existsSync(rutaLocal(id, 'horizontal'));
}

// ── datos de la cola
const leerJSON = (f, def) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : def);
const guion = (id) => JSON.parse(readFileSync(join('src/videos', id, 'guion.json'), 'utf8'));
/** ¿Tiene versión horizontal 16:9? (Short "Who is…?" con `quien`: scripts/quien-horizontal.mjs) */
const conHorizontal = (id) => esShort(id) && existsSync(join('src/videos', id, 'guion.json')) && guion(id).formato === 'short' && Boolean(guion(id).quien);
export const COLA = 'out/cola-unificada.json', SHORTS_ORDEN = 'out/shorts-orden.txt', RITMO_TK = 'out/tiktok-ritmo.json';
const IDS = 'src/videos/youtube-ids.json', API = 'out/subidas-api.json', IG = 'out/subidas-instagram.json', BUF = 'out/subidas-buffer.json';
/** Listo para publicar: narrado (guion + timeline) y, si es episodio, con título en titulos.json. */
/** Biblia: además, la marca VERIFICADO que deja su sesión cuando el capítulo está revisado (no sale nada a medio hacer). */
const listoCon = (titulos) => (id) => ['guion.json', 'timeline.json'].every((f) => existsSync(join('src/videos', id, f))) && (!(esBiblia(id) || id.startsWith('gnosticas-')) || verificadoVigente(id)) && (esShort(id) || Boolean(titulos[id]?.titulo));
/** En la rotación de series: temporadas sí, especiales no (Odisea, Stories, Lords of the Dead). */
export const rotaCon = (titulos) => (id) => !titulos[id]?.especial;
/** Compuerta de calidad de Instagram (Matías 2026-11-24): el episodio sale solo si su guion tiene "claridad": true. */
export const claro = (id) => { const f = join('src/videos', id, 'guion.json'); return existsSync(f) && JSON.parse(readFileSync(f, 'utf8')).claridad === true; };
/** VERIFICADO guarda la huella del guion+timeline revisados (scripts/verificado.mjs): si el guion cambió después, no vale. */
export const verificadoVigente = (id) => { const f = join('src/videos', id, 'VERIFICADO'); return existsSync(f) && readFileSync(f, 'utf8').trim() === huella(id); };
/** "Who is…?" en orden: los del orden de Shorts de la rama estado, después las carpetas nuevas. */
const quienes = () => [...leerLista(SHORTS_ORDEN), ...readdirSync('src/videos').sort()].filter(esQuien);
function datos() {
  const titulos = leerJSON('src/videos/titulos.json', {}), ytIds = leerJSON(IDS, {});
  const api = leerJSON(API, []), igH = leerJSON(IG, []), buf = leerJSON(BUF, []);
  const cola = leerJSON(COLA, null) ?? construirCola({ titulos, ytIds, quien: quienes() });
  const tiene = { youtube: tieneYouTube(ytIds, api, Date.parse(YT_DESDE)), instagram: tieneInstagram(igH), tiktok: tieneTiktok(buf) };
  return { titulos, ytIds, api, igH, buf, cola, tiene, listo: listoCon(titulos) };
}
function actualizar() {
  const titulos = leerJSON('src/videos/titulos.json', {}), ytIds = leerJSON(IDS, {});
  const antes = leerJSON(COLA, []), cola = actualizarCola(antes, construirCola({ titulos, ytIds, quien: quienes() }));
  mkdirSync('out', { recursive: true }); writeFileSync(COLA, JSON.stringify(cola, null, 1));
  console.log(`cola única: ${cola.length} ítems (${cola.length - antes.length} nuevos)`);
}
/** TikTok frenado (rechazó por límite): 2 por turno durante 24 h; después se vuelve a probar con 4. */
export const tiktokFrenado = (ritmo, ahora = Date.now()) => Boolean(ritmo?.max && ritmo.desde && ahora - Date.parse(ritmo.desde) < 864e5);
/** TikTok pidió esperar 24 h: en ese lapso no se intenta nada (reintentar alarga el bloqueo y el turno falla). */
export const tiktokEnPausa = (ritmo, ahora = Date.now()) => Boolean(ritmo?.pausa && ritmo.desde && ahora - Date.parse(ritmo.desde) < 864e5);
const envF = () => Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));

/** Listo para publicar en `p`. Instagram (2026-11-24): además, la marca "claridad" en episodios (los Shorts no la llevan). Sin
 *  ella el turno de la serie espera (planTurno › espera): no publica nada, no falla, no saltea al siguiente y no reintenta. */
export const listoPara = (p, listo, esClaro = claro) => (p === 'instagram' || p === 'youtube' ? (id) => listo(id) && (esShort(id) || esClaro(id)) : listo);
/** Plan de una plataforma en este turno, ya recortado por sus topes (24 h y, en TikTok, la cola de Buffer). */
function planDe(p, d, f = fechaTurno()) {
  const c0 = clase(turnoUTC(f)), ahora = Date.now();
  const c = p === 'instagram' ? claseIG(c0, inicioTurno(f)) : c0; // Instagram: 1 por día, cada saga su día (cola.mjs › DIA_IG)
  const max = p === 'tiktok' && tiktokFrenado(leerJSON(RITMO_TK, null), ahora) ? MAX_TIKTOK_FRENADO : MAX_ALCANZAR[p];
  const listo = listoPara(p, d.listo);
  const plan = planTurno({ cola: d.cola, tiene: d.tiene, plataforma: p, clase: c, listo, inicio: inicioTurno(f), max, rota: rotaCon(d.titulos) });
  if (plan.espera) console.log(`${p}: ${p === 'instagram' && d.listo(plan.espera) ? 'esperando revisión' : 'esperando que esté listo (guion, timeline, título o VERIFICADO)'}: ${plan.espera}`);
  // YouTube: un "Who is…?" cuesta 2 (su Short + su horizontal, en el mismo turno)
  const [reg, costo] = { youtube: [d.api, (id) => (conHorizontal(id) ? 2 : 1)], instagram: [d.igH, () => 1], tiktok: [d.buf, () => 1] }[p];
  const ids = limitar(plan.ids, costo, usadas24h(reg, ahora), TOPE_24H[p]);
  if (ids.length < plan.ids.length) console.log(`${p}: tope de ${TOPE_24H[p]} en 24 h → ${ids.length} de ${plan.ids.length}`);
  return { ...plan, clase: c, max, ids };
}

// ── publicar un ítem
const MINIS = 'out/miniaturas-youtube.json';
/** Lo anotado en youtube-ids que haya quedado privado sin fecha (falló el paso a público después de subir) pasa a público.
 *  Cuesta 1 unidad cada 50 ids + 50 por arreglo. Si falla, no frena el turno. */
/** Videos subidos desde YT_DESDE (los de antes están archivados en privado y así quedan). */
const nuevosYT = () => new Set(leerJSON(API, []).filter((h) => h.video && (Date.parse(h.fecha) || 0) >= Date.parse(YT_DESDE)).map((h) => h.video));
/** El listado del canal sin los videos archivados (privados de antes de YT_DESDE): así un título viejo no frena la subida nueva. */
export function sinArchivados(listado, viejos) { return listado.split('\n').filter((l) => !viejos.has(l.split('\t')[0])).join('\n'); }
const archivadosYT = () => { const n = nuevosYT(); return new Set([...leerJSON(API, []).map((h) => h.video), ...Object.values(leerJSON(IDS, {}))].filter((v) => v && !n.has(v)).concat(leerJSON('out/borrados.json', []))); }; // + lo archivado en borrados.json: si no, su título «ya estaba» y saltea el nuevo (Griegas E10, 2026-12-01)
function publicarPrivados() {
  const n = nuevosYT(), ids = [...new Set(Object.values(leerJSON(IDS, {})).filter((v) => v && n.has(v)))]; // nunca los archivados
  if (!ids.length) return;
  try { const s = execFileSync('node', ['scripts/youtube-api.mjs', 'publicos', ...ids], { encoding: 'utf8', maxBuffer: 1 << 24 }).trim(); if (s) console.log(`YouTube privados: ${s}`); }
  catch (e) { console.log(`YouTube privados: no se pudo revisar (${String(e.message).slice(0, 200)})`); }
}
function reintentarMiniaturas() {
  const reg = leerJSON(MINIS, []);
  for (const p of miniaturasPendientes(reg)) {
    const ruta = asegurar(p.id, 'miniatura');
    const r = ruta ? spawnSync('node', ['scripts/youtube-api.mjs', 'miniatura', p.video, ruta], { encoding: 'utf8' }) : { status: 1, stderr: 'sin miniatura' };
    if (r.status === 0) { reg.push({ id: p.id, video: p.video, estado: 'ok', fecha: new Date().toISOString() }); writeFileSync(MINIS, JSON.stringify(reg, null, 1)); console.log(`miniatura puesta: ${p.id}`); }
    else console.log(`miniatura de ${p.id} sigue pendiente: ${String(r.stderr).match(/\d{3} .{0,160}|sin miniatura/)?.[0] ?? 'error'}`);
  }
}
// Primero la cuota (aunque venga en el cuerpo JSON de varias líneas, después de «Error: PUT /videos → 403 {»): si no, el turno
// queda en rojo en vez de «se reintenta» (Gnosis E21, 2026-12-08). Si no es cuota, el error con el cuerpo en una línea.
const errorYT = (id, salida) => new Error(`YouTube ${id}: ${salida.match(/uploadLimitExceeded|quotaExceeded/)?.[0] ?? (/exceeded your[\s\S]{0,80}quota/.test(salida) ? 'quotaExceeded' : null) ?? salida.match(/Error: [^\n]*(?:\n[^\n]*){0,8}/)?.[0].replace(/\s+/g, ' ').slice(0, 400) ?? salida.trim().slice(-300)}`);
/** "Who is…?" a YouTube como Short (duplicados por título contra el canal). */
function shortYT(id) {
  const hist = leerJSON(API, []), ids = leerJSON(IDS, {});
  const listado = execFileSync('node', ['scripts/youtube-api.mjs', 'videos'], { encoding: 'utf8', maxBuffer: 1 << 24 });
  const previo = buscarTitulo(listado, tituloShortYT(guion(id)));
  if (previo) {
    hist.push({ id, short: 'nativo', video: previo, cuando: 'ya', fecha: new Date().toISOString(), nota: 'ya estaba en el canal' });
    writeFileSync(API, JSON.stringify(hist, null, 1)); ids[id] = previo; writeFileSync(IDS, JSON.stringify(ids, null, 2));
    return console.log(`YouTube: ${id} ya estaba: https://youtu.be/${previo}`);
  }
  if (!asegurar(id, 'short')) throw new Error(`no hay video de ${id}`);
  const r = spawnSync('node', ['scripts/subir.mjs', id, '--api'], { encoding: 'utf8', maxBuffer: 1 << 24 });
  const salida = `${r.stdout}\n${r.stderr}`, subido = salida.match(/subido: \S+/)?.[0];
  if (r.status !== 0 || !subido) throw errorYT(id, salida);
  console.log(`YouTube: ${id} ${subido}`);
}
/** Episodio largo con subir.mjs --api: duplicados por título, anota aunque se corte después de subir, y deja la
 *  miniatura pendiente si YouTube no la aceptó. Título = el de titulos.json (el escrito en el video). */
function episodioYT(id, titulo, extra = []) {
  const anotar = (video, nota) => {
    const ids = leerJSON(IDS, {}), hist = leerJSON(API, []);
    if (ids[id] !== video) { ids[id] = video; writeFileSync(IDS, JSON.stringify(ids, null, 2)); }
    if (!hist.some((h) => h.id === id && h.video === video)) { hist.push({ id, short: null, video, cuando: 'ya', fecha: new Date().toISOString(), ...(nota ? { nota } : {}) }); writeFileSync(API, JSON.stringify(hist, null, 1)); }
  };
  const listado = sinArchivados(execFileSync('node', ['scripts/youtube-api.mjs', 'videos'], { encoding: 'utf8', maxBuffer: 1 << 24 }), archivadosYT());
  const previo = buscarTitulo(listado, titulo);
  const falta = (video, tipo, mas = {}) => { const m = leerJSON(MINIS, []); m.push({ id, video, ...(tipo ? { tipo } : {}), estado: 'pendiente', fecha: new Date().toISOString(), ...mas }); writeFileSync(MINIS, JSON.stringify(m, null, 1)); };
  // subido en una corrida que se cortó: se completa lo que pueda faltarle (completarYT mira antes de poner)
  if (previo) {
    anotar(previo, 'ya estaba en el canal');
    if (!leerJSON(MINIS, []).some((m) => m.video === previo && m.tipo)) { falta(previo, null); falta(previo, 'lista'); falta(previo, 'subtitulos', { seg: segCartel(id) }); }
    return console.log(`YouTube: ${id} ya estaba: https://youtu.be/${previo}`);
  }
  if (!asegurarEpisodio(id)) throw new Error(`no hay video de ${id}`);
  if (!extra.some((x) => x.startsWith('--lista='))) {
    try { const l = listaEpisodioId(id); if (l) extra = [...extra, `--lista=${l}`]; } catch (e) { console.log(`lista de ${id}: ${e.message.slice(0, 200)} (queda pendiente)`); }
  }
  const r = spawnSync('node', ['scripts/subir.mjs', id, '--api', '--sin-subtitulos', ...extra], { encoding: 'utf8', maxBuffer: 1 << 24 });
  const salida = `${r.stdout}\n${r.stderr}`;
  const video = salida.match(/subido: https:\/\/youtu\.be\/(\S+)/)?.[1];
  if (video) {
    anotar(video);
    falta(video, 'subtitulos', { seg: Number(salida.match(/cartel gancho: ok \(([\d.]+) s\)/)?.[1] ?? 0) });
    if (!/agregado /.test(salida)) falta(video, 'lista');
    if (!/miniatura ok/.test(salida)) {
      falta(video, null);
      console.log(`miniatura pendiente: ${id} (se reintenta en las próximas corridas)`);
    }
  }
  if (r.status !== 0 || !video) throw errorYT(id, salida);
  console.log(`YouTube: ${id} https://youtu.be/${video}`);
}
/** Segundos que el cartel gancho corre los .srt (subir.mjs). */
const segCartel = (id) => (tieneGancho(guion(id)) ? 0 : SEG_GANCHO);
/** Pone lo que les falte a los videos ya subidos. 'lista' (51 unidades) antes de subir; 'subtitulos' (~900) al final del turno,
 *  solo si no queda nada listo por subir y con cupo (cupoCC). Si YouTube frena o algo falla, sigue en la próxima corrida. */
function completarYT(tipo, cuantos = Infinity) {
  const viejos = archivadosYT();
  for (const p of completarPendientes(leerJSON(MINIS, []), tipo).slice(0, cuantos)) {
    if (viejos.has(p.video)) { console.log(`YouTube completar (${tipo}) ${p.id}: ${p.video} es un video archivado, no se completa`); continue; }
    try {
      let args;
      if (tipo === 'lista') {
        const lista = listaEpisodioId(p.id);
        if (!lista) throw new Error(`sin lista: falta el nombre de su temporada en src/videos/temporadas.json`);
        const ep = leerJSON('src/videos/titulos.json', {})[p.id]?.episodio;
        args = [lista, ...(ep ? [`pos=${ep - 1}`] : [])];
      } else {
        asegurarEpisodio(p.id);
        const srts = ['en', 'es'].map((l) => {
          const f = rutaLocal(p.id, `srt-${l}`), o = `${f}.yt.srt`;
          if (!existsSync(f)) throw new Error(`falta ${f}`);
          writeFileSync(o, desplazarSrt(readFileSync(f, 'utf8'), (p.seg ?? 0) * 1000));
          return `${l}=${o}`;
        });
        args = ['-', ...srts];
      }
      const s = execFileSync('node', ['scripts/youtube-api.mjs', 'completar', p.video, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      const m = leerJSON(MINIS, []); m.push({ id: p.id, video: p.video, tipo, estado: 'ok', fecha: new Date().toISOString() }); writeFileSync(MINIS, JSON.stringify(m, null, 1));
      console.log(`YouTube completado (${tipo}) ${p.id}: ${s.replace(/\n/g, ' · ') || 'sin lista'}`);
    } catch (e) {
      const t = `${e.stderr ?? ''}${e.message}`;
      const motivo = t.match(/quotaExceeded|exceeded your/)?.[0] ?? t.split('\n').find((l) => / → \d{3} /.test(l))?.slice(0, 300) ?? t.slice(0, 200);
      console.log(`YouTube completar (${tipo}) ${p.id}: ${motivo}; sigue en la próxima corrida`);
      if (/quotaExceeded|exceeded your/.test(t)) return;
    }
  }
}
/** Vuelve a poner en cola la lista de todos los episodios ya subidos, en orden de episodio (completar mira antes: el que
 *  ya está en su lista cuesta 1 unidad). Para cuando faltaban listas de temporada. */
export function encolarTodasLasListas() {
  const ids = leerJSON(IDS, {}), titulos = leerJSON('src/videos/titulos.json', {}), m = leerJSON(MINIS, []), fecha = new Date().toISOString();
  const viejos = archivadosYT(); // los privados de antes de YT_DESDE no van a ninguna lista (se ven como "no disponible")
  const eps = Object.keys(ids).filter((id) => titulos[id]?.temporada && !esShort(id) && !viejos.has(ids[id])).sort();
  for (const id of eps) m.push({ id, video: ids[id], tipo: 'lista', estado: 'pendiente', fecha });
  writeFileSync(MINIS, JSON.stringify(m, null, 1));
  console.log(`listas en cola: ${eps.length} episodios`);
}
/** Todas las listas del canal (listas.json): públicas, sin archivados/borrados/repetidos/otra temporada, en orden de
 *  episodio (youtube-api.mjs arreglar). Si YouTube corta por cuota, sigue la próxima vez. */
function arreglarListas() {
  const ids = [...new Set(Object.values(leerJSON('src/videos/listas.json', {})))];
  try { console.log(execFileSync('node', ['scripts/youtube-api.mjs', 'arreglar', ...ids, '--', ...archivadosYT()], { encoding: 'utf8', maxBuffer: 1 << 24 }).trim()); }
  catch (e) { const t = `${e.stdout ?? ''}${e.stderr ?? ''}${e.message}`; console.log(`${String(e.stdout ?? '').trim()}\nlistas: ${/quotaExceeded|exceeded your/.test(t) ? 'cortó la cuota de YouTube' : t.split('\n').find((l) => / → \d{3} /.test(l))?.slice(0, 300) ?? t.slice(0, 200)}; sigue la próxima vez`); }
}
/** Id de la lista de YouTube de un episodio (la de su temporada, o la de su especial): youtube-meta da el nombre y, si no
 *  está en listas.json, se crea en YouTube (youtube-api.mjs lista crea o encuentra por título) y se guarda (rama estado).
 *  null = el episodio no tiene lista (temporada sin nombre en src/videos/temporadas.json). */
export function listaEpisodioId(id) {
  mkdirSync(join('out', id), { recursive: true }); // youtube-meta escribe out/<id>/youtube.json
  execFileSync('node', ['scripts/youtube-meta.mjs', id], { stdio: 'ignore' });
  const nombre = leerJSON(join('out', id, 'youtube.json'), {}).lista;
  if (!nombre) return null;
  const f = 'src/videos/listas.json', listas = leerJSON(f, {});
  if (listas[nombre]) return listas[nombre];
  const desc = `Every episode of ${nombre}, in order, told simply. By Myths on Clay.`;
  const lid = execFileSync('node', ['scripts/youtube-api.mjs', 'lista', nombre, desc], { encoding: 'utf8' }).trim().split('\n').pop().trim();
  if (!/^PL[\w-]+$/.test(lid)) throw new Error(`no se pudo crear la lista "${nombre}": ${lid.slice(0, 200)}`);
  writeFileSync(f, JSON.stringify({ ...leerJSON(f, {}), [nombre]: lid }, null, 1));
  console.log(`lista nueva: ${nombre} → ${lid}`);
  return lid;
}
/** Id de la lista "<Mitología>: Who's Who": la de listas.json o, la primera vez (justo antes de subir el primer video),
 *  la crea en YouTube (youtube-api.mjs lista crea o encuentra por título) y la guarda en listas.json (rama estado). */
function listaQuienId(serie) {
  const f = 'src/videos/listas.json', listas = leerJSON(f, {}), nombre = listaQuien(serie);
  if (listas[nombre]) return listas[nombre];
  const desc = `Who's who in ${mitologiaEn(serie)}: one god or hero per video, explained simply. By Myths on Clay.`;
  const id = execFileSync('node', ['scripts/youtube-api.mjs', 'lista', nombre, desc], { encoding: 'utf8' }).trim().split('\n').pop().trim();
  if (!/^PL[\w-]+$/.test(id)) throw new Error(`no se pudo crear la lista "${nombre}": ${id.slice(0, 200)}`);
  writeFileSync(f, JSON.stringify({ ...leerJSON(f, {}), [nombre]: id }, null, 1));
  console.log(`lista nueva: ${nombre} → ${id}`);
  return id;
}
/** Versión horizontal de un "Who is…?" (video normal, a su lista), mismo turno que su Short: duplicados por título,
 *  anota aunque se corte después de subir y deja la miniatura pendiente si YouTube no la aceptó. */
function horizontalYT(id) {
  const g = guion(id), clave = claveHorizontal(id), titulo = tituloQuienHorizontal(g);
  const anotar = (video, nota) => {
    const ids = leerJSON(IDS, {}), hist = leerJSON(API, []);
    if (ids[clave] !== video) { ids[clave] = video; writeFileSync(IDS, JSON.stringify(ids, null, 2)); }
    if (!hist.some((h) => h.id === clave && h.video === video)) { hist.push({ id: clave, short: 'horizontal', video, cuando: 'ya', fecha: new Date().toISOString(), ...(nota ? { nota } : {}) }); writeFileSync(API, JSON.stringify(hist, null, 1)); }
  };
  const listado = execFileSync('node', ['scripts/youtube-api.mjs', 'videos'], { encoding: 'utf8', maxBuffer: 1 << 24 });
  const previo = buscarTitulo(listado, titulo);
  if (previo) { anotar(previo, 'ya estaba en el canal'); return console.log(`YouTube: ${clave} ya estaba: https://youtu.be/${previo}`); }
  if (!asegurarEpisodio(id)) throw new Error(`no hay video horizontal de ${id}`);
  const lista = listaQuienId(g.serie);
  const r = spawnSync('node', ['scripts/subir.mjs', id, '--api', '--horizontal', `--lista=${lista}`], { encoding: 'utf8', maxBuffer: 1 << 24 });
  const salida = `${r.stdout}\n${r.stderr}`, video = salida.match(/subido: https:\/\/youtu\.be\/(\S+)/)?.[1];
  if (video) {
    anotar(video);
    if (!/miniatura ok/.test(salida)) {
      const m = leerJSON(MINIS, []); m.push({ id, video, estado: 'pendiente', fecha: new Date().toISOString() }); writeFileSync(MINIS, JSON.stringify(m, null, 1));
      console.log(`miniatura pendiente: ${clave} (se reintenta en las próximas corridas)`);
    }
  }
  if (r.status !== 0 || !video) throw errorYT(clave, salida);
  console.log(`YouTube: ${clave} https://youtu.be/${video}`);
}
/** Corre un script de Instagram: primero --probar (prepara los archivos), después publica con 3 intentos (no duplica). */
function correrIG(args, etiqueta) {
  const prep = spawnSync('node', [...args, '--probar'], { encoding: 'utf8', maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'inherit'] });
  if (prep.status !== 0) throw new Error(`Instagram ${etiqueta}: no se pudo preparar el video`);
  for (let intento = 1; intento <= 3; intento++) {
    const r = spawnSync('node', args, { encoding: 'utf8', timeout: 1500e3, maxBuffer: 1 << 24 });
    const salida = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
    const linea = salida.split('\n').find((l) => /publicado|ya estaba|esperando|nada pendiente|ya hay una cola/.test(l));
    console.log(`Instagram ${etiqueta} intento ${intento}: ${linea ?? (salida.split('\n').filter((l) => /Error|error:/.test(l)).slice(0, 3).join(' | ') || salida.trim().slice(-400))}`);
    if (r.status === 0 && linea && !/esperando|ya hay una cola/.test(linea)) return;
    if (intento < 3) execFileSync('sleep', ['300']);
  }
  throw new Error(`Instagram ${etiqueta}: no se pudo publicar`);
}
function itemIG(id) {
  if (esShort(id)) {
    const lista = join('out', `.lista-${id}.txt`); mkdirSync('out', { recursive: true }); writeFileSync(lista, `${id}\n`);
    try { correrIG(['scripts/instagram-shorts.mjs', lista], id); } finally { rmSync(lista, { force: true }); }
    return;
  }
  // episodio (desde 2026-10-24): ENTERO en un solo Reel largo (antes iba en partes); desde 2026-11-24 el horizontal 16:9
  if (tieneInstagram(leerJSON(IG, [])).has(id)) return console.log(`Instagram ${id}: ya estaba`);
  if (!claro(id)) return console.log(`Instagram: esperando revisión: ${id}`); // el plan ya lo deja afuera; por si se llama directo
  correrIG(['scripts/instagram-reels.mjs', `--solo=${id}`, '--entero'], `${id}`);
  if (!tieneInstagram(leerJSON(IG, [])).has(id)) throw new Error(`Instagram ${id}: el Reel no quedó anotado`);
}

/** "Who is…?" horizontal de este turno de YouTube (o null). Si no viene con su Short en el plan, es un reintento y tiene
 *  que entrar en el tope de 24 h además de lo del plan. */
function horizontalDe(d, plan) {
  const id = horizontalTurno({ cola: d.cola, tieneYT: d.tiene.youtube, ytIds: d.ytIds, ids: plan.ids, clase: plan.clase, conHorizontal });
  if (!id || plan.ids.includes(id)) return id;
  const usados = usadas24h(d.api, Date.now()) + plan.ids.reduce((n, x) => n + (conHorizontal(x) ? 2 : 1), 0);
  return usados + 1 <= TOPE_24H.youtube ? id : null;
}

// ── un turno de una plataforma
async function turno(p, probar = false) {
  if (!PLATAFORMAS.includes(p)) throw new Error(`plataforma desconocida: ${p}`);
  if (!ACTIVAS.includes(p)) return console.log(`${p}: parado (Matías 2026-11-24: solo Instagram; 2026-11-27 vuelve YouTube); no se publica`);
  if (p === 'youtube' && !probar) {
    // borrar todo el canal (pedido de Matías 2026-10-27): mientras quede algo viejo, no se sube nada a YouTube
    const { pendiente, borrarCanal } = await import('./youtube-borrar-todo.mjs');
    const antes = pendiente();
    if (antes && (await borrarCanal(antes))) return console.log('YouTube: el borrado del canal sigue en la próxima corrida; no se sube nada en este turno');
    reintentarMiniaturas();
    publicarPrivados();
    completarYT('lista');
    if ([8, 9].includes(new Date().getUTCHours())) arreglarListas(); // recién renovada la cuota (~08 UTC), dos veces por día
  }
  await unaVez(`cola-${p}`, async () => { // clave propia: no choca con los pasos del calendario viejo
    const d = datos(), plan = planDe(p, d);
    const hz = p === 'youtube' ? horizontalDe(d, plan) : null;
    console.log(`${p} · turno ${plan.clase} · ${plan.parejo ? 'parejo' : `alcanzando (punteros ${JSON.stringify(plan.punteros)}, va adelante: ${plan.lider})`} · toca: ${plan.ids.join(' ') || 'nada'}${hz ? ` · horizontal: ${hz}` : ''}`);
    if (probar || (!plan.ids.length && !hz)) return;
    if (p === 'youtube') {
      const listas = leerJSON('src/videos/listas.json', {});
      for (const id of plan.ids) esShort(id) ? shortYT(id) : episodioYT(id, d.titulos[id].titulo, extraYT(d.titulos[id], listas));
      if (hz) horizontalYT(hz); // el mismo turno (y día) que su Short
    } else if (p === 'instagram') for (const id of plan.ids) itemIG(id);
    else {
      if (tiktokEnPausa(leerJSON(RITMO_TK, null))) return console.log('TikTok: en pausa 24 h (lo pidió TikTok); no se publica en este turno');
      const { publicarTiktok, enCola } = await import('./buffer-tiktok.mjs');
      const { cliente, esEspera } = await import('./buffer.mjs');
      const env = envF(), n = await enCola(cliente(env.BUFFER_API_KEY));
      if (n >= TOPE_COLA_BUFFER) return console.log(`TikTok: la cola de Buffer está llena (${n}); no se publica en este turno`);
      for (const id of plan.ids) {
        try { await publicarTiktok(id, { env, rel: yo }); }
        catch (e) {
          if (!e.limite) throw e;
          writeFileSync(RITMO_TK, JSON.stringify({ max: MAX_TIKTOK_FRENADO, ...(esEspera(e.message) ? { pausa: true } : {}), desde: new Date().toISOString(), motivo: String(e.message).slice(0, 300) }));
          return console.log(`TikTok: frenado por la plataforma (${String(e.message).slice(0, 160)}): ${MAX_TIKTOK_FRENADO} por turno durante 24 h`);
        }
      }
    }
  }, probar);
  // los subtítulos, con la cuota que sobra: solo si no queda ningún episodio listo por subir
  if (p === 'youtube' && !probar && !planDe('youtube', datos(), new Date(Date.now() + 864e5)).ids.length) completarYT('subtitulos', cupoCC(leerJSON(MINIS, [])));
}

/** Turnos que Instagram perdió (2026-11-30: permiso de Meta caído desde el 29): publica YA el próximo episodio de cada serie
 *  pedida, estricto en orden y fuera del calendario (no marca turnos). Por turno no se puede: si la serie ya publicó después
 *  del inicio de ese turno viejo, planTurno lo da por hecho. Se pide a mano: publicar.yml › recuperar_ig. */
export function planRecuperar({ cola, tiene, serie, listo, rota }) {
  if (!Object.values(SERIE_HST).includes(serie)) throw new Error(`serie desconocida: ${serie}`);
  return planTurno({ cola, tiene, plataforma: 'instagram', clase: `serie:${serie}`, listo, rota }); // sin inicio: todo lo publicado cuenta
}
function recuperarIG(serie, probar) {
  const d = datos(), plan = planRecuperar({ cola: d.cola, tiene: d.tiene, serie, listo: listoPara('instagram', d.listo), rota: rotaCon(d.titulos) });
  const ids = limitar(plan.ids, () => 1, usadas24h(d.igH, Date.now()), TOPE_24H.instagram);
  console.log(`instagram · recuperar ${serie} · toca: ${ids.join(' ') || (plan.espera ? `nada (espera ${plan.espera})` : 'nada')}`);
  if (!probar) for (const id of ids) itemIG(id);
}

// ── una vez por turno
const TURNOS = 'out/turnos.json';
async function unaVez(paso, fn, probar = false) {
  const clave = claveTurno(fechaTurno(), paso);
  if (!probar && leerJSON(TURNOS, []).includes(clave)) return console.log(`${paso}: ya hecho en este turno (${clave})`);
  await fn();
  if (probar) return;
  const h = leerJSON(TURNOS, []); if (!h.includes(clave)) { h.push(clave); writeFileSync(TURNOS, JSON.stringify(h, null, 1)); }
}

/** Lo que le falta a cada plataforma, en el orden en que lo va a publicar (para adelantar renders). */
function proximos(d, p, n) {
  const { eps } = estadoCola({ cola: d.cola, tiene: d.tiene, listo: d.listo });
  const q = d.cola.filter((e) => e.tipo === 'short' && d.listo(e.id) && !d.tiene[p].has(e.id)).slice(0, 2).map((e) => e.id);
  return [...q, ...eps.filter((e) => !d.tiene[p].has(e.id)).slice(0, n).map((e) => e.id)];
}
/** Deja en el release lo que van a usar los próximos turnos. Desde 2026-11-24 (Matías: solo Instagram, horizontal): solo el
 *  horizontal + miniatura de los 2 próximos episodios de cada serie en Instagram (también los que esperan "claridad": Matías
 *  revisa ese render). Nada para YouTube ni TikTok (antes: verticales de TikTok, horizontales de YouTube, "Who is…?"). */
async function adelantar(minutos = 150) {
  const d = datos(), hasta = Date.now() + minutos * 60e3;
  // el mismo horizontal sirve a Instagram y a YouTube (2026-11-27): lo próximo de las dos, sin repetir
  // PRIORIDAD_YT (cola.mjs): primero los próximos ADELANTAR_PRIORIDAD de esa serie en YouTube, así el tiempo va a ellos
  const pri = PRIORIDAD_YT ? proximosSerie({ cola: d.cola, tiene: d.tiene.youtube, listo: listoPara('youtube', d.listo), rota: rotaCon(d.titulos), n: ADELANTAR_PRIORIDAD }).filter((id) => serieDe(id) === PRIORIDAD_YT) : [];
  const ig = [...new Set([...pri, ...['instagram', 'youtube'].flatMap((p) => proximosSerie({ cola: d.cola, tiene: d.tiene[p], listo: listoPara(p, d.listo), rota: rotaCon(d.titulos), n: 2 }))])];
  console.log(`adelantar (Instagram y YouTube, horizontal): ${ig.join(' ') || 'nada'}`);
  const tareas = ig.map((id) => () => {
    if (assetVigente(id, 'horizontal') && hayAsset(nombreAsset(id, 'miniatura'))) return; // ya está en el release (sin bajar el video)
    if (asegurarEpisodio(id)) asegurar(id, 'miniatura');
  });
  for (const t of tareas) {
    if (Date.now() > hasta) { console.log('adelantar: se acabó el tiempo; sigue en la próxima corrida'); break; }
    try { await t(); } catch (e) { console.log(`adelantar: ${String(e.message).slice(0, 200)}`); }
  }
}

/** Mac: sube al release lo ya renderizado de lo próximo de cada plataforma, para que la nube no lo tenga que renderizar. */
function sembrar(max) {
  const d = datos();
  const subir = (id, c, n) => { const r = rutaLocal(id, c, n); if (existsSync(r) && !hayAsset(nombreAsset(id, c, n))) subirAsset(r, nombreAsset(id, c, n)); };
  const ids = new Set(PLATAFORMAS.flatMap((p) => proximos(d, p, max)));
  for (const id of ids) {
    if (esShort(id)) {
      subir(id, 'short'); subir(id, 'portada-short'); if (existsSync(`${rutaLocal(id, 'tiktok')}.tapa`)) subir(id, 'tiktok');
      if (conHorizontal(id)) for (const c of ['horizontal', 'srt-en', 'srt-es', 'miniatura']) subir(id, c);
      continue;
    }
    if (leerJSON(rutaLocal(id, 'tiktok-meta'), {}).huella === huella(id)) { subir(id, 'tiktok'); subir(id, 'tiktok-meta'); }
    const partes = leerJSON(rutaLocal(id, 'partes'), null);
    if (!partesVigentes(partes, empezadoIG(id), ganchoParte(id), huella(id))) continue; // que la nube las rehaga
    if (![...Array(partes.de).keys()].every((i) => existsSync(rutaLocal(id, 'parte', i + 1)))) continue;
    for (let n = 1; n <= partes.de; n++) subir(id, 'parte', n);
    subir(id, 'portada-ig'); subir(id, 'partes');
  }
  console.log(`sembrado: ${ids.size} ítems revisados`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.chdir(new URL('..', import.meta.url).pathname);
  const [cmd, ...a] = process.argv.slice(2);
  const pos = a.filter((x) => !x.startsWith('--')), max = Number(a.find((x) => x.startsWith('--max='))?.split('=')[1] ?? 4);
  try {
    if (cmd === 'cola') actualizar();
    else if (cmd === 'plan' || cmd === 'slot') { const d = datos(); for (const p of ACTIVAS) { const x = planDe(p, d); console.log(JSON.stringify({ plataforma: p, turno: x.clase, parejo: x.parejo, punteros: x.punteros, toca: x.ids })); } }
    else if (cmd === 'pendientes') { // rutina de claridad (RUTINA-CLARIDAD.md): los próximos 2 de cada serie en IG que todavía no tienen la marca
      // de Instagram y de YouTube (2026-11-27: YouTube arranca del E1, así los E1 que ya salieron en IG también se revisan)
      const d = datos(), n = Number(a.find((x) => x.startsWith('--n='))?.split('=')[1] ?? 2);
      const ids = ['youtube', 'instagram'].flatMap((p) => proximosSerie({ cola: d.cola, tiene: d.tiene[p], rota: rotaCon(d.titulos), n }));
      console.log([...new Set(ids)].filter((id) => !claro(id)).join('\n')); }
    else if (cmd === 'turno') await turno(pos[0], a.includes('--probar'));
    else if (cmd === 'recuperar') recuperarIG(pos[0], a.includes('--probar'));
    else if (cmd === 'limpiar-listas') { const viejos = [...archivadosYT()]; for (const l of pos) console.log(execFileSync('node', ['scripts/youtube-api.mjs', 'quitar', l, ...viejos], { encoding: 'utf8' }).trim()); }
    else if (cmd === 'arreglar-listas') arreglarListas();
    else if (cmd === 'completar') { if (a.includes('--sembrar') && pos[0] === 'lista') encolarTodasLasListas(); completarYT(pos[0] === 'subtitulos' ? 'subtitulos' : 'lista'); }
    else if (cmd === 'adelantar') await adelantar();
    else if (cmd === 'sembrar') sembrar(max);
    else throw new Error('uso: node scripts/nube.mjs cola|plan|turno <youtube|instagram|tiktok>|recuperar <serie>|completar <lista|subtitulos> [--sembrar]|adelantar|sembrar');
  } catch (e) {
    const m = String(e.message ?? e);
    // sin cuota diaria de la API de YouTube (se renueva a medianoche del Pacífico ≈ 21:00 HST): no es una falla,
    // el turno queda pendiente y se reintenta en la corrida siguiente (no pone el job en rojo)
    if (/exceeded your[\s\S]{0,80}quota|quotaExceeded|uploadLimitExceeded/.test(m)) { console.log(`YouTube: frenó YouTube (${m.match(/uploadLimitExceeded|quotaExceeded/)?.[0] ?? 'cuota'}) por hoy (${cmd}); se reintenta en la próxima corrida`); process.exit(0); }
    console.error(m.slice(0, 500)); process.exit(1);
  }
}
