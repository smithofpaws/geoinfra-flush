// O estragador de arquivos com semente (cortes, bytes embaralhados, trechos removidos e duplicados; no .nfl, chave tirada, item duplicado e
// número hostil). Só os testes o usam: a mesma semente dá sempre os mesmos arquivos estragados, e a entrada nunca muda (cada função devolve cópia).
import { seededRandom } from './stress';

export type ByteDamage = 'cut' | 'scramble' | 'remove' | 'duplicate';
export const BYTE_DAMAGES: readonly ByteDamage[] = ['cut', 'scramble', 'remove', 'duplicate'];

export interface DamagedBytes {
  readonly kind: ByteDamage;
  /** Onde começa o trecho (o corte, em `cut`). */
  readonly from: number;
  /** Onde acaba o trecho (o fim do arquivo, em `cut`). */
  readonly to: number;
  readonly bytes: Uint8Array;
}

/** O tamanho do trecho: de 1 a min(2048, resto), puxado para os pequenos (o cubo de um sorteio uniforme: dois terços dos trechos ficam abaixo de 512). */
function spanSize(rest: number, rand: () => number): number {
  const max = Math.min(2048, rest);
  const u = rand();
  return Math.min(max, 1 + Math.floor(u * u * u * max));
}

/**
 * Uma cópia estragada (a entrada nunca muda): `cut` = só [0, from); `scramble` = [from, to) trocado por bytes de `rand`; `remove` = sem [from, to);
 * `duplicate` = [from, to) repetido logo depois. O começo do trecho é uniforme no arquivo.
 */
export function damageBytes(bytes: Uint8Array, kind: ByteDamage, rand: () => number): DamagedBytes {
  if (bytes.length === 0) return { kind, from: 0, to: 0, bytes: new Uint8Array(0) };
  const from = Math.floor(rand() * bytes.length);
  if (kind === 'cut') return { kind, from, to: bytes.length, bytes: bytes.slice(0, from) };
  const to = from + spanSize(bytes.length - from, rand);
  if (kind === 'scramble') {
    const out = bytes.slice();
    for (let i = from; i < to; i++) out[i] = Math.floor(rand() * 256);
    return { kind, from, to, bytes: out };
  }
  if (kind === 'remove') {
    const out = new Uint8Array(bytes.length - (to - from));
    out.set(bytes.subarray(0, from), 0);
    out.set(bytes.subarray(to), from);
    return { kind, from, to, bytes: out };
  }
  const out = new Uint8Array(bytes.length + (to - from));
  out.set(bytes.subarray(0, to), 0);
  out.set(bytes.subarray(from, to), to);
  out.set(bytes.subarray(to), to + (to - from));
  return { kind, from, to, bytes: out };
}

/** `count` cópias com a semente, os quatro tipos em rodízio; a mesma semente dá os mesmos bytes. */
export function damagedCopies(bytes: Uint8Array, seed: number, count: number): DamagedBytes[] {
  const rand = seededRandom(seed);
  return Array.from({ length: count }, (_, i) => damageBytes(bytes, BYTE_DAMAGES[i % BYTE_DAMAGES.length]!, rand));
}

export type JsonDamage = 'drop' | 'duplicate' | 'number';
export const JSON_DAMAGES: readonly JsonDamage[] = ['drop', 'duplicate', 'number'];

/** Números hostis escritos no texto ('1e999' vira Infinity no JSON.parse). */
export const HOSTILE_NUMBERS: readonly string[] = ['1e999', '-1e999', '-1', '0', '-0', '0.0123', '1e300', '2147483648'];

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Um lugar do documento: o contêiner, a chave ou o índice nele e o caminho em texto ('timelines[0].layers'). */
interface Spot {
  readonly parent: Json[] | { [key: string]: Json };
  readonly key: string | number;
  readonly path: string;
}

/** Todos os lugares do JSON (iterativo; o `.nfl` de estresse tem dezenas de milhares). */
function spotsOf(root: Json): Spot[] {
  const out: Spot[] = [];
  const stack: { value: Json; path: string }[] = [{ value: root, path: '' }];
  while (stack.length > 0) {
    const { value, path } = stack.pop()!;
    if (Array.isArray(value)) {
      value.forEach((item, i) => {
        out.push({ parent: value, key: i, path: `${path}[${i}]` });
        stack.push({ value: item, path: `${path}[${i}]` });
      });
    } else if (typeof value === 'object' && value !== null) {
      for (const key of Object.keys(value)) {
        const at = path ? `${path}.${key}` : key;
        out.push({ parent: value, key, path: at });
        stack.push({ value: value[key]!, path: at });
      }
    }
  }
  return out;
}

const valueAt = (spot: Spot): Json => (spot.parent as Record<string | number, Json>)[spot.key]!;
const SENTINEL = '__hostile_number__';

/**
 * .nfl: `drop` tira uma chave ou um item ao acaso, `duplicate` repete um item de lista logo depois, `number` troca um número por um de HOSTILE_NUMBERS
 * (escrito no texto, não no valor: 1e999 só existe como texto). Devolve o texto estragado e o lugar; texto que não é JSON, ou sem lugar para o estrago,
 * volta igual com o caminho vazio.
 */
export function damageJson(text: string, kind: JsonDamage, rand: () => number): { readonly kind: JsonDamage; readonly path: string; readonly text: string } {
  let root: Json;
  try {
    root = JSON.parse(text) as Json;
  } catch {
    return { kind, path: '', text };
  }
  const spots = spotsOf(root);
  const pool = kind === 'drop' ? spots : kind === 'duplicate' ? spots.filter((s) => Array.isArray(s.parent)) : spots.filter((s) => typeof valueAt(s) === 'number');
  if (pool.length === 0) return { kind, path: '', text };
  const spot = pool[Math.floor(rand() * pool.length)]!;
  if (kind === 'drop') {
    if (Array.isArray(spot.parent)) spot.parent.splice(spot.key as number, 1);
    else delete spot.parent[spot.key as string];
  } else if (kind === 'duplicate') {
    (spot.parent as Json[]).splice(spot.key as number, 0, structuredClone(valueAt(spot)));
  } else {
    (spot.parent as Record<string | number, Json>)[spot.key] = SENTINEL;
    const hostile = HOSTILE_NUMBERS[Math.floor(rand() * HOSTILE_NUMBERS.length)]!;
    return { kind, path: spot.path, text: JSON.stringify(root).replace(`"${SENTINEL}"`, hostile) };
  }
  return { kind, path: spot.path, text: JSON.stringify(root) };
}
