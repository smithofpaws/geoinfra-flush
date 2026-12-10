// A memória do Desfazer. O documento é imutável e cada passo do History guarda o estado inteiro de antes dele, mas os
// estados compartilham, por identidade, tudo o que o passo não mexeu. Aqui está a conta do que cada passo custa de verdade (só o que
// é dele), o selo que a grava no passo, e o teto de segurança que tira os passos mais antigos, como se o Undo levels fosse menor.
//
// O modelo de bytes abaixo APROXIMA o V8 de 64 bits com ponteiros comprimidos (o do Electron); NÃO é o heap de verdade (o renderer não o
// enxerga por identidade). Ele é fixo e testado: os números da tabela dependem dele.
import type { History, HistoryStep } from './history';

/** 512 MiB: o piso do teto. */
export const UNDO_CEILING_MIN_BYTES = 512 * 1024 * 1024;

/** O teto de segurança: max(512 MiB, floor(totalMemory / 4)); ausente, não finito ou ≤ 0 → 512 MiB. */
export function undoCeilingBytes(totalMemory: number | null | undefined): number {
  if (typeof totalMemory !== 'number' || !Number.isFinite(totalMemory) || totalMemory <= 0) return UNDO_CEILING_MIN_BYTES;
  return Math.max(UNDO_CEILING_MIN_BYTES, Math.floor(totalMemory / 4));
}

type Mark = 1 | 2 | 3;
type Obj = object;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null;
const round4 = (n: number): number => (n + 3) & ~3;
const isSmi = (v: number): boolean => Number.isInteger(v) && v >= -(2 ** 30) && v < 2 ** 30;

/** Um valor que não é objeto, no campo de um objeto ou num array misto: o que ele custa dentro de quem o segura. */
function fieldCost(v: unknown): number {
  if (typeof v === 'number') return isSmi(v) ? 0 : 12;
  if (typeof v === 'string') {
    let wide = false;
    for (let i = 0; i < v.length; i++) {
      if (v.charCodeAt(i) > 0xff) {
        wide = true;
        break;
      }
    }
    return 12 + round4(wide ? 2 * v.length : v.length);
  }
  return 0;
}

/** O tamanho de um objeto (só o dele) e os objetos filhos que ele segura. */
function inspect(o: Obj, children: Obj[]): number {
  const push = (v: unknown): number => {
    if (isObj(v)) {
      children.push(v);
      return 0;
    }
    return fieldCost(v);
  };
  if (Array.isArray(o)) {
    const n = o.length;
    if (n > 0 && o.every((v) => typeof v === 'number')) return 24 + 8 * n;
    let size = 24 + 4 * n;
    for (const v of o) size += push(v);
    return size;
  }
  if (o instanceof Map) {
    let size = 28 + 12 * o.size;
    for (const [k, v] of o) size += push(k) + push(v);
    return size;
  }
  if (o instanceof Set) {
    let size = 28 + 8 * o.size;
    for (const v of o) size += push(v);
    return size;
  }
  if (o instanceof ArrayBuffer) return 48 + o.byteLength;
  if (ArrayBuffer.isView(o)) {
    children.push(o.buffer);
    return 48;
  }
  const keys = Object.keys(o);
  let size = 12 + 4 * keys.length;
  for (const k of keys) size += push((o as Record<string, unknown>)[k]);
  return size;
}

/** O tamanho de um objeto só dele (os filhos contam por si) e os filhos que ele segura; a conta ingênua do teste usa. */
export const shallowBytes = (o: object, children: object[] = []): number => inspect(o, children);

export interface UniqueMeasure {
  /** Bytes (modelo do topo do arquivo) dos objetos alcançáveis de `before` e não de `after`. Limite de cima do exato. */
  readonly bytes: number;
  /** Objetos marcados ou subidos: o trabalho feito (o teste prova que um passo pequeno não percorre o documento). */
  readonly visited: number;
}

/**
 * O que `before` guarda e `after` não: busca em largura dos dois lados, em passo (nível a nível; em cada nível, primeiro a fronteira
 * de `before`, depois a de `after`), com uma marca por objeto (1 = só antes, 2 = só depois, 3 = os dois). Quando um lado chega a um
 * objeto marcado pelo outro, ele sobe para 3 e a subárvore não é percorrida (é alcançada pelos dois): o custo acompanha o tamanho da
 * mudança, não o do documento. O resultado é limite de cima do exato (um objeto marcado 1 pode ser alcançável pelos dois quando o
 * caminho passa por um 3 sem descer). Só lê: as marcas ficam num Map local. Sem recursão de JS (documento fundo não estoura a pilha).
 */
export function measureUnique(before: unknown, after: unknown): UniqueMeasure {
  if (!isObj(before)) return { bytes: fieldCost(before), visited: 0 };
  if (before === after) return { bytes: 0, visited: 0 };
  const marks = new Map<Obj, Mark>();
  const sizes = new Map<Obj, number>();
  let visited = 0;

  const upgrade = (start: Obj): void => {
    const stack: Obj[] = [start];
    marks.set(start, 3);
    visited++;
    while (stack.length > 0) {
      const o = stack.pop()!;
      const kids: Obj[] = [];
      inspect(o, kids);
      for (const c of kids) {
        const m = marks.get(c);
        if (m === undefined) {
          marks.set(c, 3);
          visited++;
        } else if (m !== 3) {
          marks.set(c, 3);
          visited++;
          stack.push(c);
        }
      }
    }
  };

  const step = (frontier: Obj[], mine: 1 | 2): Obj[] => {
    const next: Obj[] = [];
    for (const o of frontier) {
      const m = marks.get(o);
      if (m === undefined) {
        marks.set(o, mine);
        visited++;
        const kids: Obj[] = [];
        sizes.set(o, inspect(o, kids));
        for (const c of kids) next.push(c);
      } else if (m !== mine && m !== 3) {
        upgrade(o);
      }
    }
    return next;
  };

  let a: Obj[] = [before];
  let b: Obj[] = isObj(after) ? [after] : [];
  while (a.length > 0 || b.length > 0) {
    a = step(a, 1);
    b = step(b, 2);
  }
  let bytes = 0;
  for (const [o, m] of marks) if (m === 1) bytes += sizes.get(o) ?? 0;
  return { bytes, visited };
}

export const uniqueBytes = (before: unknown, after: unknown): number => measureUnique(before, after).bytes;
/** Tudo o que `value` alcança: uniqueBytes(value, undefined). */
export const totalBytes = (value: unknown): number => uniqueBytes(value, undefined);

/**
 * Mede (bytes) cada passo do `past` sem medida que tem um passo depois dele: past[i].bytes = measure(past[i].state, past[i + 1].state).
 * O último fica sem medida (é o que ainda pode crescer). Nada a medir: o próprio `h`. `measure` padrão = uniqueBytes.
 */
export function sealSteps<T>(h: History<T>, measure: (older: T, newer: T) => number = uniqueBytes): History<T> {
  let past: HistoryStep<T>[] | null = null;
  for (let i = 0; i < h.past.length - 1; i++) {
    const step = h.past[i]!;
    if (step.bytes !== undefined) continue;
    past ??= [...h.past];
    past[i] = { ...step, bytes: measure(step.state, h.past[i + 1]!.state) };
  }
  return past ? { ...h, past } : h;
}

/**
 * Σ bytes do `past` (passo sem medida conta 0). Limite de cima: um objeto que some num passo e volta num posterior (desfazer à mão,
 * repintar e voltar a cor) conta duas vezes; para uma trava esse é o lado seguro.
 */
export function historyBytes<T>(h: History<T>): number {
  let sum = 0;
  for (const s of h.past) sum += s.bytes ?? 0;
  return sum;
}

/** Tira os `count` passos mais antigos do `past`, nunca o último: count é limitado a past.length - 1. 0: `h`. */
export function dropOldestSteps<T>(h: History<T>, count: number): History<T> {
  const n = Math.min(Math.floor(count), h.past.length - 1);
  return n > 0 ? { ...h, past: h.past.slice(n) } : h;
}

export interface CeilingDocument<T> {
  /** O id de sessão do documento (docSerial no App). */
  readonly id: number;
  /** O nome da aba (tabTitle), para o aviso. */
  readonly name: string;
  readonly history: History<T>;
}
export interface CeilingPlan<T> {
  /** Só os documentos cujo histórico mudou (selado ou cortado), com o histórico novo. Vazio = nada a fazer. */
  readonly histories: ReadonlyMap<number, History<T>>;
  /** Por documento cortado, quantas linhas saíram de cima (o App desloca as linhas azuis com shiftPick). */
  readonly removed: ReadonlyMap<number, number>;
  /** As linhas novas do Output (uma por documento cortado pela primeira vez). */
  readonly lines: readonly string[];
  /** `warned` com os ids avisados agora (o mesmo objeto se nenhum). */
  readonly warned: ReadonlySet<number>;
}

/**
 * Sela todos os históricos (sealSteps) e, se a soma de historyBytes passa de `ceiling`, corta os passos mais antigos: primeiro os
 * documentos que não são `front`, o de maior soma primeiro, cada um até o último passo; depois o `front`. Corta só o necessário (o
 * passo a passo, do mais antigo, até a soma caber). Documento cortado que não está em `warned` ganha uma linha (undoCeilingWarning).
 * A memória é do processo: o teto vale para todos os documentos abertos juntos, e o passo atual de cada um nunca sai.
 */
export function planUndoCeiling<T>(docs: readonly CeilingDocument<T>[], front: number, ceiling: number, warned: ReadonlySet<number>): CeilingPlan<T> {
  const sealed = docs.map((d) => ({ doc: d, history: sealSteps(d.history), cut: 0 }));
  let total = 0;
  for (const s of sealed) total += historyBytes(s.history);
  if (total > ceiling) {
    const order = sealed
      .map((s, i) => ({ s, i, sum: historyBytes(s.history) }))
      .sort((x, y) => Number(x.s.doc.id === front) - Number(y.s.doc.id === front) || y.sum - x.sum || x.i - y.i);
    for (const { s } of order) {
      while (total > ceiling && s.history.past.length - s.cut > 1) total -= s.history.past[s.cut++]!.bytes ?? 0;
      if (total <= ceiling) break;
    }
  }
  const histories = new Map<number, History<T>>();
  const removed = new Map<number, number>();
  const lines: string[] = [];
  let nowWarned: Set<number> | null = null;
  for (const s of sealed) {
    const history = dropOldestSteps(s.history, s.cut);
    if (history !== s.doc.history) histories.set(s.doc.id, history);
    if (s.cut > 0) {
      removed.set(s.doc.id, s.cut);
      if (!warned.has(s.doc.id)) {
        nowWarned ??= new Set(warned);
        nowWarned.add(s.doc.id);
        lines.push(undoCeilingWarning(s.doc.name, ceiling));
      }
    }
  }
  return { histories, removed, lines, warned: nowWarned ?? warned };
}

/** O texto do aviso, em inglês como o resto da interface. */
export const undoCeilingWarning = (name: string, ceiling: number): string => `Undo: ${name} passed the memory limit of ${formatMemory(ceiling)}; the oldest steps were removed.`;

/** 512 MiB → "512 MB"; 4 GiB → "4 GB"; 1536 → "1.5 KB"; < 1 KiB → "N bytes" (base 1024, uma casa, sem ",0"). */
export function formatMemory(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let u = 0;
  while (value >= 1024 && u < units.length - 1) {
    value /= 1024;
    u++;
  }
  return `${Math.round(value * 10) / 10} ${units[u]}`;
}
