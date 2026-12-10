// A gramática do atributo `edges` do XFL, do XFL. Nunca lança; devolve os trechos em 1/256 de twip, as unidades
// de FlaEdge, sem arredondar (quem usa decide a grade).
import type { FlaUnits } from '../fla/elements';

/** Um trecho do atributo `edges`, em 1/256 de twip (as unidades de FlaEdge), sem arredondar. */
export interface XflSegment {
  readonly from: FlaUnits;
  readonly control: FlaUnits | null;
  readonly to: FlaUnits;
}
export interface XflEdgesParse {
  readonly segments: readonly XflSegment[];
  /** true = um caractere fora da gramática, `#-`, número sem fim ou fora de ±(2^31 − 1) unidades, ou reta/curva antes do primeiro `!`: o resto do atributo foi descartado. */
  readonly unknown: boolean;
}

const LIMIT = 2 ** 31 - 1;
const DECIMAL = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/;
const HEX = /^#([0-9A-Fa-f]+)(?:\.([0-9A-Fa-f]*))?$/;

/**
 * Decimal `[+-]?d+(.d*)?|[+-]?.d+` → twips × 256 + trunc(fração × 256), com o sinal (a fração negativa abaixo de 1/256 não foi conferida: trunca para zero);
 * hexadecimal `#H+(.h{1,2})?` → H × 256 + fração posicional (`.8` = 0x80, `.08` = 8); além de dois dígitos de fração, os outros são ignorados (não conferido).
 * null = inválido.
 */
export function xflNumber(token: string): number | null {
  const hex = HEX.exec(token);
  if (hex) {
    const frac = (hex[2] ?? '').slice(0, 2);
    const fraction = frac === '' ? 0 : frac.length === 1 ? parseInt(frac, 16) * 16 : parseInt(frac, 16);
    return parseInt(hex[1]!, 16) * 256 + fraction;
  }
  const dec = DECIMAL.exec(token);
  if (!dec) return null;
  const digits = (dec[3] ?? dec[4] ?? '').slice(0, 12);
  const fraction = digits === '' ? 0 : Math.floor((Number(digits) * 256) / 10 ** digits.length);
  const units = Number(dec[2] ?? '0') * 256 + fraction;
  return dec[1] === '-' ? -units : units;
}

const SPACE = /[ \t\r\n]/;
const NUMBER_CHAR = /[#0-9A-Fa-f.+-]/;

/** Nunca lança. Espaço, tabulação e quebra de linha separam os itens. */
export function parseXflEdges(text: string): XflEdgesParse {
  const segments: XflSegment[] = [];
  let at = 0;
  let current: FlaUnits | null = null;

  const skip = (): void => {
    while (at < text.length && SPACE.test(text[at]!)) at++;
  };
  /** Um número; undefined = inválido ou faltando (o atributo acaba aqui). */
  const number = (): number | undefined => {
    skip();
    const from = at;
    while (at < text.length && NUMBER_CHAR.test(text[at]!)) at++;
    if (at === from) return undefined;
    const n = xflNumber(text.slice(from, at));
    return n === null || Math.abs(n) > LIMIT ? undefined : n;
  };
  const point = (): FlaUnits | undefined => {
    const x = number();
    if (x === undefined) return undefined;
    const y = number();
    return y === undefined ? undefined : [x, y];
  };
  const bad: XflEdgesParse = { segments, unknown: true };

  for (;;) {
    skip();
    if (at >= text.length) return { segments, unknown: false };
    const c = text[at++]!;
    if (c === '!') {
      const p = point();
      if (!p) return bad;
      current = p;
    } else if (c === '|' || c === '/') {
      const p = point();
      if (!p || !current) return bad;
      segments.push({ from: current, control: null, to: p });
      current = p;
    } else if (c === '[' || c === ']') {
      const control = point();
      const p = control ? point() : undefined;
      if (!control || !p || !current) return bad;
      segments.push({ from: current, control, to: p });
      current = p;
    } else if (c === 'S' && current) {
      // S<n> depois de um ponto não muda a geometria.
      const from = at;
      while (at < text.length && text[at]! >= '0' && text[at]! <= '9') at++;
      if (at === from) return bad;
    } else {
      return bad;
    }
  }
}
