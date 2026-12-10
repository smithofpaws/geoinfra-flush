// A tabela `CFF ` do OpenType (contornos PostScript). Lê índices, dicionários, subrotinas e charstrings Type 2 e devolve
// contornos cúbicos. Segue a especificação pública do formato CFF (Technical Notes 5176 e 5177); nada do original.
import type { GlyphCommand } from './sfnt';

interface Index {
  readonly count: number;
  /** Os bytes do objeto i (sem copiar). */
  at(i: number): Uint8Array;
  readonly end: number;
}

function readIndex(t: Uint8Array, offset: number): Index | null {
  if (offset + 2 > t.length) return null;
  const count = (t[offset]! << 8) | t[offset + 1]!;
  if (count === 0) return { count: 0, at: () => new Uint8Array(0), end: offset + 2 };
  const offSize = t[offset + 2]!;
  if (offSize < 1 || offSize > 4) return null;
  const read = (i: number): number => {
    let v = 0;
    const p = offset + 3 + i * offSize;
    for (let k = 0; k < offSize; k++) v = v * 256 + (t[p + k] ?? 0);
    return v;
  };
  const dataStart = offset + 3 + (count + 1) * offSize - 1;
  const last = read(count);
  if (dataStart + last > t.length) return null;
  return { count, at: (i) => (i < 0 || i >= count ? new Uint8Array(0) : t.subarray(dataStart + read(i), dataStart + read(i + 1))), end: dataStart + last };
}

/** Um dicionário CFF: operador (12 x = 1200 + x) → operandos. */
function readDict(b: Uint8Array): Map<number, number[]> {
  const out = new Map<number, number[]>();
  let ops: number[] = [];
  let p = 0;
  while (p < b.length) {
    const b0 = b[p++]!;
    if (b0 <= 21) {
      const op = b0 === 12 ? 1200 + (b[p++] ?? 0) : b0;
      out.set(op, ops);
      ops = [];
    } else if (b0 === 28) {
      ops.push(((b[p]! << 8) | b[p + 1]!) << 16 >> 16);
      p += 2;
    } else if (b0 === 29) {
      ops.push((b[p]! << 24) | (b[p + 1]! << 16) | (b[p + 2]! << 8) | b[p + 3]!);
      p += 4;
    } else if (b0 === 30) {
      let s = '';
      for (let done = false; !done && p < b.length; ) {
        const v = b[p++]!;
        for (const nib of [v >> 4, v & 15]) {
          if (nib === 15) {
            done = true;
            break;
          }
          s += nib < 10 ? String(nib) : nib === 10 ? '.' : nib === 11 ? 'E' : nib === 12 ? 'E-' : nib === 14 ? '-' : '';
        }
      }
      ops.push(Number(s) || 0);
    } else if (b0 >= 32 && b0 <= 246) ops.push(b0 - 139);
    else if (b0 >= 247 && b0 <= 250) ops.push((b0 - 247) * 256 + (b[p++] ?? 0) + 108);
    else if (b0 >= 251 && b0 <= 254) ops.push(-(b0 - 251) * 256 - (b[p++] ?? 0) - 108);
  }
  return out;
}

const bias = (n: number): number => (n < 1240 ? 107 : n < 33900 ? 1131 : 32768);

export interface CffOutlines {
  readonly glyphCount: number;
  outlineOf(glyph: number): readonly GlyphCommand[];
}

/** null se a tabela não é um CFF legível (CID-keyed fica de fora: sem FDArray). */
export function cffOutlines(table: Uint8Array): CffOutlines | null {
  if (table.length < 4 || table[0] !== 1) return null;
  const hdrSize = table[2]!;
  const names = readIndex(table, hdrSize);
  const tops = names && readIndex(table, names.end);
  const strings = tops && readIndex(table, tops.end);
  const gsubrs = strings && readIndex(table, strings.end);
  if (!tops || !gsubrs || tops.count < 1) return null;
  const top = readDict(tops.at(0));
  if (top.has(1230)) return null; // ROS: CID-keyed
  const csOffset = top.get(17)?.[0];
  if (csOffset === undefined) return null;
  const charStrings = readIndex(table, csOffset);
  if (!charStrings) return null;
  const priv = top.get(18);
  let localSubrs: Index | null = null;
  if (priv && priv.length === 2) {
    const [size, off] = priv as [number, number];
    const pd = readDict(table.subarray(off, off + size));
    const sub = pd.get(19)?.[0];
    if (sub !== undefined) localSubrs = readIndex(table, off + sub);
  }
  const cache = new Map<number, readonly GlyphCommand[]>();

  function run(code: Uint8Array): GlyphCommand[] {
    const cmds: GlyphCommand[] = [];
    const stack: number[] = [];
    let x = 0;
    let y = 0;
    let stems = 0;
    let widthDone = false;
    let ended = false;
    const take = (n: number) => {
      // O primeiro operador que limpa a pilha pode trazer a largura na frente: descarta o que passa de n.
      if (!widthDone) {
        widthDone = true;
        if (stack.length > n) stack.splice(0, stack.length - n);
      }
    };
    const moveTo = (dx: number, dy: number) => {
      x += dx;
      y += dy;
      cmds.push(['M', x, y]);
    };
    const lineTo = (dx: number, dy: number) => {
      x += dx;
      y += dy;
      cmds.push(['L', x, y]);
    };
    const curveTo = (a: number, b: number, c: number, d: number, e: number, f: number) => {
      const x1 = x + a;
      const y1 = y + b;
      const x2 = x1 + c;
      const y2 = y1 + d;
      x = x2 + e;
      y = y2 + f;
      cmds.push(['C', x1, y1, x2, y2, x, y]);
    };
    const exec = (bytes: Uint8Array, depth: number): boolean => {
      if (depth > 10) return false;
      let p = 0;
      while (p < bytes.length && !ended) {
        const b0 = bytes[p++]!;
        if (b0 >= 32 || b0 === 28) {
          if (b0 === 28) {
            stack.push(((bytes[p]! << 8) | bytes[p + 1]!) << 16 >> 16);
            p += 2;
          } else if (b0 <= 246) stack.push(b0 - 139);
          else if (b0 <= 250) stack.push((b0 - 247) * 256 + bytes[p++]! + 108);
          else if (b0 <= 254) stack.push(-(b0 - 251) * 256 - bytes[p++]! - 108);
          else {
            stack.push(((bytes[p]! << 24) | (bytes[p + 1]! << 16) | (bytes[p + 2]! << 8) | bytes[p + 3]!) / 65536);
            p += 4;
          }
          continue;
        }
        switch (b0) {
          case 1:
          case 3:
          case 18:
          case 23:
            if (!widthDone) {
              widthDone = true;
              if (stack.length % 2 === 1) stack.shift();
            }
            stems += stack.length >> 1;
            stack.length = 0;
            break;
          case 19:
          case 20:
            if (!widthDone) {
              widthDone = true;
              if (stack.length % 2 === 1) stack.shift();
            }
            stems += stack.length >> 1;
            stack.length = 0;
            p += (stems + 7) >> 3;
            break;
          case 21:
            take(2);
            moveTo(stack[0] ?? 0, stack[1] ?? 0);
            stack.length = 0;
            break;
          case 22:
            take(1);
            moveTo(stack[0] ?? 0, 0);
            stack.length = 0;
            break;
          case 4:
            take(1);
            moveTo(0, stack[0] ?? 0);
            stack.length = 0;
            break;
          case 5:
            for (let i = 0; i + 1 < stack.length; i += 2) lineTo(stack[i]!, stack[i + 1]!);
            stack.length = 0;
            break;
          case 6:
          case 7: {
            let horizontal = b0 === 6;
            for (const v of stack) {
              if (horizontal) lineTo(v, 0);
              else lineTo(0, v);
              horizontal = !horizontal;
            }
            stack.length = 0;
            break;
          }
          case 8:
            for (let i = 0; i + 5 < stack.length; i += 6) curveTo(stack[i]!, stack[i + 1]!, stack[i + 2]!, stack[i + 3]!, stack[i + 4]!, stack[i + 5]!);
            stack.length = 0;
            break;
          case 24: {
            let i = 0;
            for (; i + 6 <= stack.length - 2; i += 6) curveTo(stack[i]!, stack[i + 1]!, stack[i + 2]!, stack[i + 3]!, stack[i + 4]!, stack[i + 5]!);
            lineTo(stack[i] ?? 0, stack[i + 1] ?? 0);
            stack.length = 0;
            break;
          }
          case 25: {
            let i = 0;
            for (; i + 2 <= stack.length - 6; i += 2) lineTo(stack[i]!, stack[i + 1]!);
            curveTo(stack[i]!, stack[i + 1]!, stack[i + 2]!, stack[i + 3]!, stack[i + 4]!, stack[i + 5]!);
            stack.length = 0;
            break;
          }
          case 26: {
            let i = 0;
            let dx1 = 0;
            if (stack.length % 4 === 1) dx1 = stack[i++]!;
            for (; i + 3 < stack.length; i += 4) {
              curveTo(dx1, stack[i]!, stack[i + 1]!, stack[i + 2]!, 0, stack[i + 3]!);
              dx1 = 0;
            }
            stack.length = 0;
            break;
          }
          case 27: {
            let i = 0;
            let dy1 = 0;
            if (stack.length % 4 === 1) dy1 = stack[i++]!;
            for (; i + 3 < stack.length; i += 4) {
              curveTo(stack[i]!, dy1, stack[i + 1]!, stack[i + 2]!, stack[i + 3]!, 0);
              dy1 = 0;
            }
            stack.length = 0;
            break;
          }
          case 30:
          case 31: {
            let horizontal = b0 === 31;
            let i = 0;
            while (i + 3 < stack.length) {
              const last = stack.length - i === 5 ? stack[i + 4]! : 0;
              if (horizontal) curveTo(stack[i]!, 0, stack[i + 1]!, stack[i + 2]!, last, stack[i + 3]!);
              else curveTo(0, stack[i]!, stack[i + 1]!, stack[i + 2]!, stack[i + 3]!, last);
              horizontal = !horizontal;
              i += 4;
            }
            stack.length = 0;
            break;
          }
          case 10:
          case 29: {
            const subrs = b0 === 10 ? localSubrs : gsubrs;
            const n = stack.pop();
            if (subrs && n !== undefined) {
              const s = subrs.at(n + bias(subrs.count));
              if (!exec(s, depth + 1)) return false;
            }
            break;
          }
          case 11:
            return true;
          case 14:
            take(0);
            ended = true;
            return true;
          case 12: {
            const op = bytes[p++]!;
            if (op === 35 && stack.length >= 12) {
              curveTo(stack[0]!, stack[1]!, stack[2]!, stack[3]!, stack[4]!, stack[5]!);
              curveTo(stack[6]!, stack[7]!, stack[8]!, stack[9]!, stack[10]!, stack[11]!);
            } else if (op === 34 && stack.length >= 7) {
              curveTo(stack[0]!, 0, stack[1]!, stack[2]!, stack[3]!, 0);
              curveTo(stack[4]!, 0, stack[5]!, -stack[2]!, stack[6]!, 0);
            } else if (op === 36 && stack.length >= 9) {
              curveTo(stack[0]!, stack[1]!, stack[2]!, stack[3]!, stack[4]!, 0);
              curveTo(stack[5]!, 0, stack[6]!, stack[7]!, stack[8]!, -(stack[1]! + stack[3]! + stack[7]!));
            } else if (op === 37 && stack.length >= 11) {
              const dx = stack[0]! + stack[2]! + stack[4]! + stack[6]! + stack[8]!;
              const dy = stack[1]! + stack[3]! + stack[5]! + stack[7]! + stack[9]!;
              curveTo(stack[0]!, stack[1]!, stack[2]!, stack[3]!, stack[4]!, stack[5]!);
              if (Math.abs(dx) > Math.abs(dy)) curveTo(stack[6]!, stack[7]!, stack[8]!, stack[9]!, stack[10]!, -dy);
              else curveTo(stack[6]!, stack[7]!, stack[8]!, stack[9]!, -dx, stack[10]!);
            }
            stack.length = 0;
            break;
          }
          default:
            stack.length = 0;
        }
      }
      return true;
    };
    exec(code, 0);
    return cmds;
  }

  return {
    glyphCount: charStrings.count,
    outlineOf(glyph) {
      const hit = cache.get(glyph);
      if (hit) return hit;
      const out = glyph >= 0 && glyph < charStrings.count ? run(charStrings.at(glyph)) : [];
      cache.set(glyph, out);
      return out;
    },
  };
}
