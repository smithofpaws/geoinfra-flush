// A regra dos blocos do DXF, sem geometria de curva: a matriz de um INSERT (ponto base, escala com sinal, giro, extrusão), as células do MINSERT, quais blocos dependem da cor de quem os insere
// (BYBLOCK), o nome do Graphic, a seta e o caminho do LEADER e a dica de escala que aperta a tolerância das curvas de um Graphic. Puro: nunca lança e não muta nada.
import { compose, IDENTITY, type Matrix } from '../affine';
import { MAX_NESTING_DEPTH } from '../checkDocument';
import type { Point } from '../geometry';
import { isByBlockAlpha, isByBlockColor } from './dxfColors';
import { ocsMatrix } from './dxfCurves';
import { isLayoutBlock, type DxfBlock, type DxfEntity, type DxfPaintCodes, type InsertEntity, type LeaderEntity } from './dxfParse';

export { isLayoutBlock };

/** Quantos níveis de referência (INSERT, cota) uma cadeia pode ter: o limite de aninhamento do documento menos os que o grupo do arquivo e o texto sublinhado (grupo e campo) no fundo ocupam. */
export const DXF_BLOCK_NESTING_LIMIT = MAX_NESTING_DEPTH - 4;
/** O peso expandido que as instâncias de uma leitura somam (como o SVG): forma 1 a cada `DXF_EDGES_PER_WEIGHT` arestas, texto 1, instância o peso do Graphic dela. */
export const DXF_EXPANDED_LIMIT = 100_000;
/**
 * Quantas arestas da forma de um Graphic valem 1 de peso expandido. O que o grupo do arquivo paga (a caixa e a cópia de cada instância) cresce com instâncias × arestas, não só com instâncias: medido,
 * cada aresta expandida custa cerca de 0,8 µs e 290 bytes de memória passageira (400 instâncias de 9 104 arestas: 2,8 s e 840 MB; 10 000 de 905: 6,8 s). Com 5 o teto de 100 000 deixa no máximo 500 mil
 * arestas expandidas (formas de dezenas a milhares de arestas: menos de 0,5 s e 150 MB), e a forma de até 5 arestas pesa 1 como antes.
 */
export const DXF_EDGES_PER_WEIGHT = 5;

const DEG = Math.PI / 180;

/** A rotação de `degrees` (anti-horária, Y para cima); os múltiplos de 90° saem exatos, sem o 6e-17 do cosseno. */
function rotation(degrees: number): Matrix {
  const quarter = degrees / 90;
  const exact = Number.isInteger(quarter);
  const cos = exact ? [1, 0, -1, 0][((quarter % 4) + 4) % 4]! : Math.cos(degrees * DEG);
  const sin = exact ? [0, 1, 0, -1][((quarter % 4) + 4) % 4]! : Math.sin(degrees * DEG);
  return { a: cos, b: sin, c: -sin, d: cos, tx: 0, ty: 0 };
}

/**
 * A matriz do bloco ao desenho (unidades do desenho, Y para cima): OCS · T(inserção) · R(giro) · S(sx, sy) · T(−base). O ponto base do bloco vai à inserção; a escala com sinal espelha (sx = sy = −1 é o giro
 * de 180°); a extrusão (0, 0, −1) espelha o x do que está no OCS (a inserção também). O `43` (escala Z) não conta. `scale` = escala 0 em x ou y; `invalid` = extrusão nula ou não finita.
 */
export function insertMatrix(e: Pick<InsertEntity, 'insert' | 'scale' | 'rotation' | 'normal'>, base: Point): { readonly ok: true; readonly matrix: Matrix } | { readonly ok: false; readonly reason: 'scale' | 'invalid' } {
  const ocs = ocsMatrix(e.normal, 0);
  if (!ocs) return { ok: false, reason: 'invalid' };
  const [sx, sy] = e.scale;
  if (sx === 0 || sy === 0) return { ok: false, reason: 'scale' };
  const local: Matrix = { a: sx, b: 0, c: 0, d: sy, tx: -sx * base[0], ty: -sy * base[1] };
  const placed = compose({ a: 1, b: 0, c: 0, d: 1, tx: e.insert[0], ty: e.insert[1] }, compose(rotation(e.rotation), local));
  return { ok: true, matrix: compose(ocs, placed) };
}

/**
 * Os deslocamentos das células do MINSERT no desenho (depois do OCS), na ordem linha a linha: R(giro) · (coluna · espaço entre colunas, linha · espaço entre linhas), sem a escala. O espaço 0 num eixo não
 * repete a posição naquele eixo. No máximo `limit` deslocamentos: o resto não é gerado (uma grade de 32767 × 32767 não vira um bilhão de voltas). Extrusão nula: nenhum. Um por vez: quem para de
 * pedir não paga pelos que sobram (milhares de MINSERT enormes, cada um parando na primeira célula, não alocam grade nenhuma).
 */
export function* minsertCells(e: Pick<InsertEntity, 'rotation' | 'normal' | 'columns' | 'rows' | 'columnSpacing' | 'rowSpacing'>, limit: number): Generator<Point, void> {
  const ocs = ocsMatrix(e.normal, 0);
  if (!ocs) return;
  const columns = e.columnSpacing !== 0 ? e.columns : 1;
  const rows = e.rowSpacing !== 0 ? e.rows : 1;
  const turn = compose(ocs, rotation(e.rotation));
  let made = 0;
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (made++ >= limit) return;
      const [x, y] = [column * e.columnSpacing, row * e.rowSpacing];
      yield [turn.a * x + turn.c * y + 0, turn.b * x + turn.d * y + 0];
    }
  }
}

/** As células de `minsertCells` numa lista (no máximo `limit`). */
export const minsertOffsets = (e: Parameters<typeof minsertCells>[0], limit: number): Point[] => Array.from(minsertCells(e, limit));

/** A chave de uma pintura que um INSERT passa adiante (cor e alfa): a de cada combinação de Graphic de um bloco que depende dela. */
export const dxfPaintKey = (paint: { readonly rgb: number; readonly alpha: number }): string => `${paint.rgb.toString(16)}:${paint.alpha}`;

/** O nome do BLOCK sem os caracteres de controle (U+0000 a U+001F e U+007F); o alocador de nomes faz o resto. */
export const dxfBlockName = (name: string): string => name.replace(/[\u0000-\u001f\u007f]/g, '');

/** O bloco anônimo (`*D`, `*U`, `*X`, `*T`…): o que o programa gera para cotas, setas e blocos dinâmicos; o de layout não é. */
export const isAnonymousBlock = (name: string): boolean => name.startsWith('*') && !isLayoutBlock(name);

const byBlockPaint = (codes: DxfPaintCodes): boolean => isByBlockColor(codes) || isByBlockAlpha(codes);

/** O MTEXT que pede a cor BYBLOCK por dentro (`\C0;`). */
const BYBLOCK_CODE = /\\C0(?:\.0*)?;/;

/**
 * Quais blocos dependem da pintura de fora (o que o INSERT que os chama passa para o BYBLOCK de dentro): os que têm uma entidade BYBLOCK (também o MTEXT com `\C0;`), ou um `ATTRIB` BYBLOCK de um
 * INSERT de dentro, ou um INSERT ou cota BYBLOCK de dentro cujo bloco depende. O ponto fixo é calculado uma vez, também com ciclo entre blocos. A busca é pelo nome sem diferenciar maiúsculas.
 */
export function blockPaintDependence(blocks: ReadonlyMap<string, DxfBlock>): (name: string) => boolean {
  let dependent: ReadonlySet<string> | null = null;
  const compute = (): ReadonlySet<string> => {
    const found = new Set<string>();
    /** O bloco chamado → os blocos que o chamam com a pintura BYBLOCK. */
    const callers = new Map<string, string[]>();
    for (const [key, block] of blocks) {
      let direct = false;
      for (const e of block.entities) {
        if (e.kind === 'insert' || e.kind === 'dimension') {
          if (e.kind === 'insert' && e.attribs.some(byBlockPaint)) direct = true;
          if (byBlockPaint(e)) {
            const target = e.block.trim().toUpperCase();
            const list = callers.get(target);
            if (list) list.push(key);
            else callers.set(target, [key]);
          }
        } else if (byBlockPaint(e) || ((e.kind === 'mtext') && BYBLOCK_CODE.test(e.text))) direct = true;
      }
      if (direct) found.add(key);
    }
    const pending = [...found];
    for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
      for (const caller of callers.get(key) ?? []) {
        if (found.has(caller)) continue;
        found.add(caller);
        pending.push(caller);
      }
    }
    return found;
  };
  return (name) => (dependent ??= compute()).has(name.trim().toUpperCase());
}

/** A meia abertura da seta cheia padrão: o ângulo de 18,924644° entre as duas bordas; a meia largura é seno de metade dele vezes o comprimento. */
const ARROW_HALF_ANGLE = (18.924644 / 2) * DEG;

const samePoint = (p: Point, q: Point): boolean => p[0] === q[0] && p[1] === q[1];

/**
 * O caminho do LEADER (as retas entre os vértices, ou a spline por ajuste quando `spline`) e a seta cheia fechada de `size` de comprimento no primeiro vértice (a ponta), em unidades do desenho; null =
 * menos de 2 vértices distintos (os repetidos em seguida contam um só). Com a seta e as retas, o caminho começa no meio da base da seta (a reta não sai da ponta), desde que a base caiba antes do
 * segundo vértice. A linha de gancho (`75`) não é desenhada e a seta é sempre a cheia, o `DIMLDRBLK` não é lido.
 */
export function leaderGeometry(e: LeaderEntity, size: number): { readonly path: readonly Point[]; readonly spline: boolean; readonly arrow: readonly [Point, Point, Point] | null } | null {
  const path: Point[] = [];
  for (const v of e.vertices) if (path.length === 0 || !samePoint(path[path.length - 1]!, v)) path.push(v);
  if (path.length < 2) return null;
  let arrow: [Point, Point, Point] | null = null;
  if (e.arrow && size > 0 && Number.isFinite(size)) {
    const [tip, next] = [path[0]!, path[1]!];
    const length = Math.hypot(next[0] - tip[0], next[1] - tip[1]);
    if (length > 0 && Number.isFinite(length)) {
      // `u` aponta do segundo vértice para a ponta; a seta se estende de volta para o segundo vértice.
      const u: Point = [(tip[0] - next[0]) / length, (tip[1] - next[1]) / length];
      const half = Math.sin(ARROW_HALF_ANGLE) * size;
      const base: Point = [tip[0] - u[0] * size, tip[1] - u[1] * size];
      arrow = [
        [base[0] - u[1] * half, base[1] + u[0] * half],
        tip,
        [base[0] + u[1] * half, base[1] - u[0] * half],
      ];
      if (!e.spline && size < length) path[0] = base;
    }
  }
  return { path, spline: e.spline, arrow };
}

/** O maior valor singular da parte linear de `m`: quanto a matriz estica, no máximo. */
export function largestScale(m: Matrix): number {
  const sum = m.a * m.a + m.b * m.b + m.c * m.c + m.d * m.d;
  const det = m.a * m.d - m.b * m.c;
  return Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * det * det))) / 2);
}

/** O trabalho máximo da dica de escala (entidades visitadas); passou dele, os blocos que faltam ficam sem a dica. */
const HINT_WORK_LIMIT = 200_000;
/** O maior expoente de dois que a dica aperta a tolerância (65 536 vezes): acima disso o orçamento de segmentos é que decide. */
const HINT_MAX_EXPONENT = 16;

/**
 * Para cada bloco nomeado, o expoente `k` tal que `2^k` cobre a maior escala com que alguma instância dele (e das que o contêm) aparece no arquivo; o Graphic do bloco divide a tolerância das curvas por
 * `2^k`, para a curva continuar a até a tolerância no maior uso. É uma dica: o resto da conversão confere ciclos, profundidade e orçamentos. Os blocos anônimos e as cotas, que se desenham no lugar,
 * passam a escala deles para as instâncias de dentro. Só aumentos de expoente são revisitados (no máximo 17 por bloco) e o trabalho todo tem teto.
 */
export function blockScaleHints(blocks: ReadonlyMap<string, DxfBlock>, entities: readonly DxfEntity[]): ReadonlyMap<string, number> {
  const hints = new Map<string, number>();
  let work = 0;
  const visit = (list: readonly DxfEntity[], exponent: number, linear: Matrix, chain: readonly string[]): void => {
    for (const e of list) {
      if (e.kind !== 'insert' && e.kind !== 'dimension') continue;
      if (++work > HINT_WORK_LIMIT) return;
      const key = e.block.trim().toUpperCase();
      const block = blocks.get(key);
      if (!block || block.xref || chain.includes(key) || chain.length >= DXF_BLOCK_NESTING_LIMIT) continue;
      let step: Matrix;
      if (e.kind === 'insert') {
        const w = insertMatrix(e, block.base);
        if (!w.ok) continue;
        step = compose(linear, { ...w.matrix, tx: 0, ty: 0 });
      } else step = linear;
      if (e.kind === 'dimension' || isAnonymousBlock(block.name)) {
        visit(block.entities, exponent, step, [...chain, key]);
        continue;
      }
      const scale = largestScale(step);
      if (!(scale > 0) || !Number.isFinite(scale)) continue;
      const next = Math.min(HINT_MAX_EXPONENT, Math.max(0, exponent + Math.ceil(Math.log2(scale) - 1e-9)));
      if ((hints.get(key) ?? -1) >= next) continue;
      hints.set(key, next);
      visit(block.entities, next, IDENTITY, [...chain, key]);
    }
  };
  visit(entities, 0, IDENTITY, []);
  return hints;
}
