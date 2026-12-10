// A comparação de dois SWF lidos: o do Flush contra o do original. Compara o cabeçalho e, por quadro, a lista do que é desenhado (tipo, ordem, arestas no
// espaço do palco, estilos, matriz, efeito de cor, ratio, clip, filtros, blend), sem olhar números de profundidade nem de personagem. Puro.

import type { Box } from './geometry';
import type { ReadFill, ReadFont, ReadLine, ReadRecord, ReadShape, ReadStyles, SwfCxform, SwfDisplayItem, SwfFile, SwfFilter, SwfMatrix, SwfReadDefinition } from './swfRead';

/** Um item desenhado no quadro. */
export interface SwfDrawable {
  readonly kind: 'shape' | 'morph' | 'sprite' | 'button' | 'text' | 'editText';
  /** Multiconjunto normalizado (sentido e lados trocados juntos), no espaço do palco em twips: "estilos|x1,y1[,cx,cy],x2,y2". */
  readonly edges: readonly SwfEdgeKey[];
  readonly bounds: Box;
  readonly matrix: SwfMatrix;
  readonly cxform: { readonly mult: readonly number[]; readonly add: readonly number[] };
  readonly ratio: number | null;
  /** Quantos itens seguintes o clip cobre (null = não é clip). */
  readonly clipCount: number | null;
  readonly filters: readonly unknown[];
  readonly blend: string | null;
  /** A marca de cache da colocação (cacheAsBitmap === 1). */
  readonly cache: boolean;
  /** Sprite: os quadros dele; button: os registros por estado (recursivo). */
  readonly inner?: readonly (readonly SwfDrawable[])[];
  /** O texto resolvido: por letra (fonte por nome + marcas, código, x, y, altura, cor) no DefineText; as marcas, a caixa, a fonte, o layout, o Var, o HTML e o CSM no DefineEditText. */
  readonly text?: string;
  /** O nome da instância (PlaceObject2); só os textos o comparam. */
  readonly name: string | null;
}

export interface SwfEdgeKey {
  readonly style: string;
  /** x1, y1, [cx, cy,] x2, y2: a reta tem 4 números e a curva 6. */
  readonly p: readonly number[];
}

export interface SwfTolerance {
  readonly twips: number;
  readonly abcd: number;
  readonly edges: 'exact' | 'bounds';
  /** O ratio do morph pode diferir até isto (o original arredonda o Ease em passos que o Flush não reproduz exatamente); ausente = 0. */
  readonly ratio?: number;
  /** Cada número do efeito de cor pode diferir até isto (o meio do arredondamento dos quadros do Classic Tween); ausente = 0. */
  readonly cx?: number;
  /** A tolerância do interior dos sprites e dos botões (o giro do Classic Tween dentro de um Movie Clip acumula o erro de 302/65536); ausente = a mesma. */
  readonly inner?: SwfTolerance;
}

const fillDesc = (f: ReadFill | undefined): string => {
  if (!f) return '-';
  if (f.type === 'solid') return f.color!;
  return `${f.type}:${f.spread}:${f.interpolation}:${(f.stops ?? []).map((s) => `${s[0]}${s[1]}`).join('/')}${f.focal ? `:${f.focal}` : ''}`;
};
const lineDesc = (l: ReadLine | undefined, m: SwfMatrix): string => {
  if (!l) return '-';
  const scale = (l.noHScale && l.noVScale) ? 1 : Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  return `${Math.round(l.width * scale)}:${l.fill ? fillDesc(l.fill) : l.color}:${l.startCap ?? ''}:${l.endCap ?? ''}:${l.join ?? ''}:${l.miter ?? ''}:${l.noHScale ? 'h' : ''}${l.noVScale ? 'v' : ''}${l.pixelHinting ? 'p' : ''}`;
};

const apply = (m: SwfMatrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** As arestas de uma lista de registros, com os estilos resolvidos e levadas pela matriz. */
function edgesOf(records: readonly ReadRecord[], tables: (n: number) => ReadStyles, m: SwfMatrix): SwfEdgeKey[] {
  const out: SwfEdgeKey[] = [];
  let cur: [number, number] = [0, 0];
  let f0 = 0, f1 = 0, ln = 0, table = tables(0);
  for (const r of records) {
    if (r[0] === 'M') cur = [r[1], r[2]];
    else if (r[0] === 'F0') f0 = r[1];
    else if (r[0] === 'F1') f1 = r[1];
    else if (r[0] === 'S') ln = r[1];
    else if (r[0] === 'styles') {
      table = tables(r[1]);
      f0 = f1 = ln = 0;
    } else {
      const to: [number, number] = r[0] === 'L' ? [r[1], r[2]] : [r[3], r[4]];
      const a = apply(m, cur[0], cur[1]);
      const b = apply(m, to[0], to[1]);
      let c = r[0] === 'Q' ? apply(m, r[1], r[2]) : null;
      // Curva com o controle sobre a reta (a 1 twip) é reta: o morph grava assim o lado reto do par.
      if (c) {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len === 0 ? Math.hypot(c[0] - a[0], c[1] - a[1]) <= 1 : Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / len <= 1) c = null;
      }
      // Uma reta de comprimento zero não conta (o original fecha o laço do preenchimento do morph com uma, sobre o ponto onde o traço já começa).
      if (!c && a[0] === b[0] && a[1] === b[1]) {
        cur = to;
        continue;
      }
      let d0 = fillDesc(f0 ? table.fillStyles[f0 - 1] : undefined);
      let d1 = fillDesc(f1 ? table.fillStyles[f1 - 1] : undefined);
      // Sentido canônico: do menor ponto para o maior; trocar o sentido troca os lados.
      const swap = a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);
      const [p, q] = swap ? [b, a] : [a, b];
      if (swap) [d0, d1] = [d1, d0];
      out.push({ style: `${d0}|${d1}|${lineDesc(ln ? table.lineStyles[ln - 1] : undefined, m)}|${c ? 'Q' : 'L'}`, p: c ? [p[0], p[1], c[0], c[1], q[0], q[1]] : [p[0], p[1], q[0], q[1]] });
      cur = to;
    }
  }
  return out;
}

const boundsOfEdges = (edges: readonly SwfEdgeKey[]): Box => {
  const xs = edges.flatMap((e) => e.p.filter((_, i) => i % 2 === 0));
  const ys = edges.flatMap((e) => e.p.filter((_, i) => i % 2 === 1));
  return xs.length ? { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) } : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
};

const IDENT: SwfMatrix = [1, 0, 0, 1, 0, 0];

const composeM = (a: SwfMatrix, b: SwfMatrix): SwfMatrix => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

/** A fonte por nome e marcas (os números de personagem não contam). */
const fontKeyOf = (f: ReadFont): string => `${f.name}|${f.flags.bold ? 'b' : ''}${f.flags.italic ? 'i' : ''}${f.flags.smallText ? 's' : ''}`;
const csmKey = (c: { readonly textRenderer: number; readonly gridFit: number; readonly thickness: number; readonly sharpness: number } | undefined): string => (c ? `${c.textRenderer}/${c.gridFit}/${c.thickness}/${c.sharpness}` : '-');

/** DefineText: uma letra por linha, com a posição resolvida (o cursor dos registros), na ordem do desenho. */
function textKey(file: SwfFile, def: Extract<SwfReadDefinition, { kind: 'text' }>): string {
  const lines: string[] = [];
  let font: ReadFont | undefined;
  let color = '';
  let height = 0;
  let x = 0;
  let y = 0;
  for (const rec of def.records) {
    if (rec.font !== undefined) font = file.definitions.get(rec.font)?.kind === 'font' ? (file.definitions.get(rec.font) as ReadFont) : undefined;
    if (rec.color !== undefined) color = rec.color;
    if (rec.height !== undefined) height = rec.height;
    if (rec.x !== undefined) x = rec.x;
    if (rec.y !== undefined) y = rec.y;
    for (const [index, advance] of rec.glyphs) {
      lines.push(`${font ? fontKeyOf(font) : '?'}:${font?.glyphs[index]?.code ?? -1}@${x},${y} h${height} ${color}`);
      x += advance;
    }
  }
  return `${lines.join(';')} csm=${csmKey(def.csm)} a=${def.v2}`;
}

function editTextKey(file: SwfFile, def: Extract<SwfReadDefinition, { kind: 'editText' }>): string {
  const font = def.font !== undefined && file.definitions.get(def.font)?.kind === 'font' ? fontKeyOf(file.definitions.get(def.font) as ReadFont) : '-';
  const flags = Object.entries(def.flags)
    .filter(([k, v]) => v && !['hasText', 'hasFont', 'hasTextColor', 'hasMaxLength', 'hasLayout', 'hasFontClass'].includes(k))
    .map(([k]) => k)
    .join(',');
  return JSON.stringify([def.bounds, flags, font, def.height ?? null, def.color ?? null, def.maxLength ?? null, def.layout ?? null, def.variableName, def.text ?? null, csmKey(def.csm)]);
}
const cx = (c: SwfCxform | undefined): SwfDrawable['cxform'] => ({ mult: c?.mult ?? [256, 256, 256, 256], add: c?.add ?? [0, 0, 0, 0] });

/**
 * O morph: o original grava cada contorno uma vez só com o traço e outra com o preenchimento (e o traço que ficou ligado), o Flush grava um caminho para cada
 * estilo. Para comparar, cada aresta vira o que desenha (uma de preenchimento e uma de traço) e as repetidas somem.
 */
function drawnEdges(edges: readonly SwfEdgeKey[]): SwfEdgeKey[] {
  const seen = new Set<string>();
  const out: SwfEdgeKey[] = [];
  const add = (style: string, p: readonly number[]): void => {
    const key = `${style}@${p.join(',')}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ style, p });
  };
  for (const e of edges) {
    const [d0, d1, ln, kind] = e.style.split('|');
    if (d0 !== '-' || d1 !== '-') add(`${d0}|${d1}|-|${kind}`, e.p);
    if (ln !== '-') add(`-|-|${ln}|${kind}`, e.p);
  }
  return out;
}

function shapeEdges(def: ReadShape, m: SwfMatrix): SwfEdgeKey[] {
  return edgesOf(def.records, (n) => (n === 0 ? def : def.newStyles![n - 1]!), m);
}

function drawablesOf(file: SwfFile, items: readonly SwfDisplayItem[]): SwfDrawable[] {
  const out: SwfDrawable[] = [];
  const sorted = [...items].sort((a, b) => a.depth - b.depth);
  sorted.forEach((item, idx) => {
    const def: SwfReadDefinition | undefined = file.definitions.get(item.character ?? -1);
    if (!def) return;
    const m = item.matrix ?? IDENT;
    const base = {
      matrix: m,
      cxform: cx(item.colorTransform),
      ratio: item.ratio ?? null,
      clipCount: item.clipDepth !== undefined ? sorted.filter((o, k) => k > idx && o.depth <= item.clipDepth!).length : null,
      filters: (item.filters ?? []) as readonly SwfFilter[],
      blend: item.blendMode && item.blendMode !== 'normal' ? item.blendMode : null,
      cache: item.cacheAsBitmap === 1,
      name: item.name ?? null,
    };
    if (def.kind === 'shape') {
      const edges = shapeEdges(def, m);
      out.push({ kind: 'shape', edges, bounds: boundsOfEdges(edges), ...base });
    } else if (def.kind === 'morph') {
      const edges = edgesOf(def.startRecords, () => ({ fillStyles: def.fills.map((f) => ({ type: f.type, color: f.start, spread: f.spread, interpolation: f.interpolation, stops: f.stops?.map((s) => [s.startRatio, s.start] as [number, string]) })), lineStyles: def.lines.map((l) => ({ width: l.startWidth, color: l.start })) }), m);
      out.push({ kind: 'morph', edges: drawnEdges(edges), bounds: boundsOfEdges(edges), ...base });
    } else if (def.kind === 'sprite') {
      out.push({ kind: 'sprite', edges: [], bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, inner: def.frames.map((f) => drawablesOf(file, f.display)), ...base });
    } else if (def.kind === 'text') {
      out.push({ kind: 'text', edges: [], bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, text: textKey(file, def), ...base, matrix: composeM(m, def.matrix) });
    } else if (def.kind === 'editText') {
      out.push({ kind: 'editText', edges: [], bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, text: editTextKey(file, def), ...base });
    } else if (def.kind === 'button') {
      const states = (['up', 'over', 'down', 'hit'] as const).map((s) =>
        def.records
          .filter((r) => r.states.includes(s))
          .flatMap((r) => drawablesOf(file, [{ depth: r.depth, character: r.character, matrix: r.matrix, colorTransform: r.colorTransform, ...(r.filters ? { filters: r.filters } : {}), ...(r.blendMode ? { blendMode: r.blendMode } : {}) }])),
      );
      out.push({ kind: 'button', edges: [], bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, inner: states, ...base });
    }
  });
  return out;
}

/** O que é desenhado no quadro `frame` (a partir de 0), de baixo para cima. */
export function swfDrawables(file: SwfFile, frame: number): readonly SwfDrawable[] {
  return drawablesOf(file, file.frames[frame]?.display ?? []);
}

/** Diferenças de cabeçalho: tamanho, fps, quadros, fundo, versão, assinatura, FileAttributes, tags de controle na ordem. */
export function swfHeaderDifferences(ours: SwfFile, ref: SwfFile): string[] {
  const out: string[] = [];
  const cmp = (what: string, a: unknown, b: unknown): void => {
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${what}: ${JSON.stringify(a)} contra ${JSON.stringify(b)}`);
  };
  cmp('assinatura', ours.signature, ref.signature);
  cmp('versão', ours.version, ref.version);
  cmp('tamanho', ours.frameSize, ref.frameSize);
  cmp('fps', ours.frameRate, ref.frameRate);
  cmp('quadros', ours.frameCount, ref.frameCount);
  cmp('fundo', ours.background, ref.background);
  cmp('FileAttributes', ours.fileAttributes, ref.fileAttributes);
  cmp('metadata', ours.metadata !== null, ref.metadata !== null);
  cmp('Protect', ours.protect, ref.protect);
  cmp('ScriptLimits', ours.scriptLimits, ref.scriptLimits);
  cmp('cenas', ours.scenes, ref.scenes);
  const control = (f: SwfFile): string[] => f.tags.filter((t) => ['FileAttributes', 'Metadata', 'SetBackgroundColor', 'Protect', 'EnableDebugger2', 'DefineSceneAndFrameLabelData', 'ScriptLimits'].includes(t));
  cmp('tags de controle', control(ours), control(ref));
  return out;
}

const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

function edgeDifferences(a: readonly SwfEdgeKey[], b: readonly SwfEdgeKey[], tol: SwfTolerance): string[] {
  if (tol.edges === 'bounds') {
    const [x, y] = [boundsOfEdges(a), boundsOfEdges(b)];
    return (['minX', 'minY', 'maxX', 'maxY'] as const).filter((k) => !near(x[k], y[k], tol.twips)).map((k) => `caixa ${k}: ${x[k]} contra ${y[k]}`);
  }
  if (a.length !== b.length) return [`${a.length} arestas contra ${b.length}`];
  // Cada aresta de cá com a mais próxima, do mesmo estilo e do mesmo tipo, que sobra do outro lado (arredondar para ordenar separa arestas a 1 twip uma da outra).
  const pool = [...b];
  const out: string[] = [];
  const dist = (e: SwfEdgeKey, f: SwfEdgeKey): number => (e.style !== f.style || e.p.length !== f.p.length ? Infinity : Math.max(...e.p.map((v, k) => Math.abs(v - f.p[k]!))));
  for (const e of a) {
    let best = -1;
    pool.forEach((f, k) => {
      if (best < 0 || dist(e, f) < dist(e, pool[best]!)) best = k;
    });
    const f = pool[best]!;
    pool.splice(best, 1);
    if (e.style !== f.style) out.push(`estilo ${e.style} contra ${f.style}`);
    else if (dist(e, f) > tol.twips) out.push(`aresta [${e.p.join(',')}] contra [${f.p.join(',')}]`);
  }
  return out.slice(0, 12);
}

const inside = (b: Box, areas: readonly Box[]): boolean => areas.some((r) => b.minX >= r.minX * 20 && b.maxX <= r.maxX * 20 && b.minY >= r.minY * 20 && b.maxY <= r.maxY * 20);

function listDifferences(ours: readonly SwfDrawable[], ref: readonly SwfDrawable[], tol: SwfTolerance, ignore: readonly Box[], path: string): string[] {
  const out: string[] = [];
  const keep = (l: readonly SwfDrawable[]): readonly SwfDrawable[] => l.filter((d) => !(d.kind === 'sprite' && inside(spriteBox(d), ignore)));
  const [a, b] = [keep(ours), keep(ref)];
  if (a.length !== b.length) return [`${path}: ${a.length} itens contra ${b.length}`];
  a.forEach((x, i) => {
    const y = b[i]!;
    const at = `${path}[${i}]`;
    if (x.kind !== y.kind) return void out.push(`${at}: tipo ${x.kind} contra ${y.kind}`);
    if (x.kind === 'shape' || x.kind === 'morph') out.push(...edgeDifferences(x.edges, y.edges, tol).map((m) => `${at}: ${m}`));
    else if (x.kind === 'text' || x.kind === 'editText') {
      if (x.text !== y.text) out.push(`${at}: texto ${x.text} contra ${y.text}`);
      if (x.name !== y.name) out.push(`${at}: nome ${x.name} contra ${y.name}`);
      if (x.matrix.some((v, k) => !near(v, y.matrix[k]!, k < 4 ? tol.abcd : tol.twips))) out.push(`${at}: matriz [${x.matrix.join(',')}] contra [${y.matrix.join(',')}]`);
    } else if (x.matrix.some((v, k) => !near(v, y.matrix[k]!, k < 4 ? tol.abcd : tol.twips))) out.push(`${at}: matriz [${x.matrix.join(',')}] contra [${y.matrix.join(',')}]`);
    const cxTol = tol.cx ?? 0;
    if (x.cxform.mult.some((v, k) => Math.abs(v - y.cxform.mult[k]!) > cxTol) || x.cxform.add.some((v, k) => Math.abs(v - y.cxform.add[k]!) > cxTol)) out.push(`${at}: efeito ${JSON.stringify(x.cxform)} contra ${JSON.stringify(y.cxform)}`);
    if ((x.ratio === null) !== (y.ratio === null) || (x.ratio !== null && Math.abs(x.ratio - y.ratio!) > (tol.ratio ?? 0))) out.push(`${at}: ratio ${x.ratio} contra ${y.ratio}`);
    if (x.clipCount !== y.clipCount) out.push(`${at}: clip cobre ${x.clipCount} contra ${y.clipCount}`);
    if (JSON.stringify(x.filters) !== JSON.stringify(y.filters)) out.push(`${at}: filtros diferentes`);
    if (x.blend !== y.blend) out.push(`${at}: blend ${x.blend} contra ${y.blend}`);
    if (x.cache !== y.cache) out.push(`${at}: cache ${x.cache} contra ${y.cache}`);
    // Sprite: cada quadro dele; botão: cada estado (Up, Over, Down, Hit).
    const [xi, yi] = [x.inner ?? [], y.inner ?? []];
    if (xi.length !== yi.length) out.push(`${at}: ${xi.length} quadros ou estados contra ${yi.length}`);
    else xi.forEach((list, k) => out.push(...listDifferences(list, yi[k]!, tol.inner ?? tol, [], `${at}.${k + 1}`)));
  });
  return out;
}

const spriteBox = (d: SwfDrawable): Box => {
  const all = (d.inner ?? []).flat().map((x) => x.bounds);
  return all.length
    ? { minX: Math.min(...all.map((b) => b.minX)) / 20 + d.matrix[4] / 20, minY: Math.min(...all.map((b) => b.minY)) / 20 + d.matrix[5] / 20, maxX: Math.max(...all.map((b) => b.maxX)) / 20 + d.matrix[4] / 20, maxY: Math.max(...all.map((b) => b.maxY)) / 20 + d.matrix[5] / 20 }
    : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
};

/**
 * Diferenças entre os itens do quadro (ordem, tipo, arestas, estilos, matriz, efeito, ratio, clip, filtros, blend); `ignore` (px): itens cuja caixa cai inteira
 * nessas áreas não contam.
 */
export function swfFrameDifferences(ours: SwfFile, ref: SwfFile, frame: number, tol: SwfTolerance, ignore: readonly Box[] = []): string[] {
  return listDifferences(swfDrawables(ours, frame), swfDrawables(ref, frame), tol, ignore, `quadro ${frame + 1}`);
}

export interface SwfFontTolerance {
  /** Cada coordenada de contorno pode diferir até isto (unidades da DefineFont3). */
  readonly units: number;
  /** Cada número de zona pode diferir até isto. */
  readonly zones: number;
}

const fontsOf = (f: SwfFile): Map<string, ReadFont> => {
  const out = new Map<string, ReadFont>();
  for (const d of f.definitions.values()) if (d.kind === 'font') out.set(fontKeyOf(d), d);
  return out;
};

const recordNumbers = (records: readonly ReadRecord[]): number[] => records.flatMap((r) => (r[0] === 'M' || r[0] === 'L' || r[0] === 'Q' ? [r[0] === 'M' ? 0 : r[0] === 'L' ? 1 : 2, ...r.slice(1)] : [-1, ...r.slice(1)])) as number[];

/** As fontes dos dois arquivos, casadas por nome + negrito + itálico + smallText: códigos, contornos, layout, kerning, zonas e DefineFontName. [] = iguais. */
export function swfFontDifferences(ours: SwfFile, ref: SwfFile, tol: SwfFontTolerance): string[] {
  const out: string[] = [];
  const a = fontsOf(ours);
  const b = fontsOf(ref);
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(key);
    const y = b.get(key);
    if (!x || !y) {
      out.push(`fonte ${key}: só ${x ? 'no Flush' : 'no original'}`);
      continue;
    }
    const codesX = x.glyphs.map((g) => g.code);
    const codesY = y.glyphs.map((g) => g.code);
    if (JSON.stringify(codesX) !== JSON.stringify(codesY)) {
      out.push(`fonte ${key}: códigos [${codesX.join(',')}] contra [${codesY.join(',')}]`);
      continue;
    }
    if (x.flags.hasLayout !== y.flags.hasLayout) out.push(`fonte ${key}: layout ${x.flags.hasLayout} contra ${y.flags.hasLayout}`);
    else if (x.flags.hasLayout && (x.ascent !== y.ascent || x.descent !== y.descent || x.leading !== y.leading)) out.push(`fonte ${key}: ascent/descent/leading ${x.ascent}/${x.descent}/${x.leading} contra ${y.ascent}/${y.descent}/${y.leading}`);
    if (x.flags.hasLayout && y.flags.hasLayout && JSON.stringify(x.kerning) !== JSON.stringify(y.kerning)) out.push(`fonte ${key}: kerning diferente`);
    x.glyphs.forEach((g, i) => {
      const h = y.glyphs[i]!;
      if (g.advance !== h.advance) out.push(`fonte ${key} glifo ${g.code}: avanço ${g.advance} contra ${h.advance}`);
      const [p, q] = [recordNumbers(g.records), recordNumbers(h.records)];
      if (p.length !== q.length || p.some((v, k) => Math.abs(v - q[k]!) > tol.units)) out.push(`fonte ${key} glifo ${g.code}: contorno diferente`);
      const zx = x.zones?.glyphs[i];
      const zy = y.zones?.glyphs[i];
      if (!!zx !== !!zy || (zx && zy && (zx.maskX !== zy.maskX || zx.maskY !== zy.maskY || zx.zones.some((z, k) => Math.abs(z[0] - zy.zones[k]![0]) > tol.zones || Math.abs(z[1] - zy.zones[k]![1]) > tol.zones)))) out.push(`fonte ${key} glifo ${g.code}: zonas diferentes`);
    });
    if (!!x.zones !== !!y.zones) out.push(`fonte ${key}: DefineFontAlignZones ${!!x.zones} contra ${!!y.zones}`);
    if (JSON.stringify(x.fontName ?? null) !== JSON.stringify(y.fontName ?? null)) out.push(`fonte ${key}: DefineFontName diferente`);
  }
  return out;
}
