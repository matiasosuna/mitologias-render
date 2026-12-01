// Tamaño del título de la portada (src/comun/miniatura.tsx): 92 salvo que una palabra no entre en la caja o sobren renglones
// (2026-11-30: «GENERATIONS» salía cortado en la portada de Génesis 5). Anchos de Cinzel 700 en em, estimados y medidos
// contra portadas reales; un poco de más a propósito.
const ANCHO = { I: 0.37, J: 0.37, S: 0.58, E: 0.6, F: 0.57, L: 0.58, P: 0.62, B: 0.66, T: 0.67, R: 0.7, Z: 0.66, K: 0.72, X: 0.74, Y: 0.68, A: 0.77, V: 0.77, U: 0.76, H: 0.84, N: 0.85, D: 0.8, C: 0.76, G: 0.81, Q: 0.87, O: 0.87, M: 0.97, W: 1.07, Æ: 0.95, Þ: 0.62, Ð: 0.8 };
const letra = (c) => ANCHO[c] ?? ANCHO[c.normalize('NFD')[0]] ?? (/[0-9]/.test(c) ? 0.62 : /[\p{L}]/u.test(c) ? 0.8 : /[-–—]/.test(c) ? 0.5 : 0.28);
export const anchoTexto = (t) => [...t.normalize('NFC').toUpperCase()].reduce((n, c) => n + letra(c), 0);
/** Renglones al partir por espacios en `ancho` (en em). */
export function renglones(titulo, ancho) {
  let n = 1, x = 0;
  for (const p of titulo.split(/\s+/).filter(Boolean)) {
    const w = anchoTexto(p);
    if (x && x + 0.28 + w > ancho) { n++; x = w; } else x += (x ? 0.28 : 0) + w;
  }
  return n;
}
/** Tamaño en px: el mayor (hasta `max`) con el que cada palabra entra en `ancho` y el bloque no pasa de `alto`. */
export function tamTitulo(titulo, { ancho = 610, alto = 480, max = 92, min = 44 } = {}) {
  const larga = Math.max(...titulo.split(/\s+/).map(anchoTexto));
  for (let t = max; t > min; t -= 2) if (larga * t <= ancho && renglones(titulo, ancho / t) * t * 1.02 <= alto) return t;
  return min;
}
