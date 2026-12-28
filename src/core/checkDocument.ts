// O conferidor do documento. Puro e iterativo (pilha própria: 5.000 níveis encaixados não estouram), linear no tamanho do documento.
// Quem lê um arquivo (.nfl, .fla, cópia de recuperação) passa o documento por aqui antes de abri-lo: o que não passa nunca vira aba.
// As regras são as propriedades que o motor e o desenho assumem; regra nova do modelo entra na tabela RULES.
import { BITMAP_SIDE_MAX, SOUND_REPEAT_MAX, type Doc, type GroupElement, type Keyframe, type Layer, type Timeline } from './document';
import { FRAME_RATE_RANGE, STAGE_SIZE_RANGE, isOnTwip } from './documentProperties';
import type { Point } from './geometry';
import { HATCH_PRESETS } from './hatch';
import { checkLayerTree, isFolder } from './layers';
import { paintKey, type Fill, type Shape, type Stroke } from './shape';
import { FONT_SIZE_RANGE } from './text/textProps';

/** As regras, na ordem em que são conferidas (estrutura antes de geometria). */
export type DocumentRule = 'frames' | 'screens' | 'ids' | 'reference' | 'sound' | 'cycle' | 'depth' | 'range' | 'font' | 'bitmapFill' | 'hatchFill' | 'finite' | 'twips' | 'loops' | 'video';
export const DOCUMENT_RULES: readonly DocumentRule[] = ['frames', 'screens', 'ids', 'reference', 'sound', 'cycle', 'depth', 'range', 'font', 'bitmapFill', 'hatchFill', 'finite', 'twips', 'loops', 'video'];
/**
 * O que o `.nfl` e a cópia de recuperação (o que o próprio programa grava) têm de cumprir ao abrir: tudo menos `loops`. O Envelope sobre uma face escolhida
 * ainda deixa preenchimento aberto, e recusar na volta o arquivo que o Flush gravou o tornaria irrecuperável; o `.fla`
 * importado segue com todas as regras. Quando o motor deixar de abrir laço, o `.nfl` volta a `DOCUMENT_RULES`.
 */
export const SAVED_DOCUMENT_RULES: readonly DocumentRule[] = DOCUMENT_RULES.filter((rule) => rule !== 'loops');
/** Níveis de grupo, Drawing Object e instância encaixados a partir da linha do tempo (entrando nos símbolos). Medida do acervo: 3; a pilha dos leitores estoura acima de ~800. */
export const MAX_NESTING_DEPTH = 100;

export interface DocumentProblem {
  readonly rule: DocumentRule;
  /** Caminho no modelo: 'timelines[0].layers[2].keyframes[1].shape.edges[4].seg.a', 'library[3]', 'width'. */
  readonly where: string;
  /** Para o usuário, em inglês, sem ponto final: 'must be on the twip grid'. */
  readonly message: string;
}

/** 'The document is damaged: <where> <message>.' (o .nfl e o .fla usam o mesmo texto). */
export function documentDamagedText(problem: DocumentProblem): string {
  return `The document is damaged: ${problem.where ? `${problem.where} ` : ''}${problem.message}.`;
}

// ---------- Caminhos e coletor ----------

/** O caminho é uma lista ligada de pedaços: só vira texto quando há problema (documento de 5.000 níveis não monta 5.000 textos). */
interface Where {
  readonly parent: Where | null;
  readonly label: string;
}
const at = (parent: Where | null, label: string): Where => ({ parent, label });
function whereText(w: Where | string | null): string {
  if (typeof w === 'string') return w;
  const parts: string[] = [];
  for (let p = w; p; p = p.parent) parts.push(p.label);
  return parts.reverse().join('');
}

class Collector {
  readonly problems: DocumentProblem[] = [];
  private readonly limit: number;
  constructor(limit: number) {
    this.limit = limit;
  }
  get full(): boolean {
    return this.problems.length >= this.limit;
  }
  add(rule: DocumentRule, where: Where | string | null, message: string): void {
    if (!this.full) this.problems.push({ rule, where: whereText(where), message });
  }
}

/** Uma linha do tempo a percorrer: as cenas (`timelines[i]`) e os símbolos (`library[i].timeline`). */
interface Root {
  readonly timeline: Timeline;
  readonly where: Where;
  /** Índice do símbolo na Library; -1 = cena. */
  readonly symbol: number;
}

interface Context {
  readonly doc: Doc;
  readonly c: Collector;
  readonly roots: readonly Root[];
  /** Calculado na primeira regra que o pede (cycle e depth usam o mesmo). */
  graph?: SymbolGraph;
}

function rootsOf(doc: Doc): Root[] {
  const scenes = doc.timelines.map((timeline, i): Root => ({ timeline, where: at(null, `timelines[${i}]`), symbol: -1 }));
  const symbols = (doc.library ?? []).map((item, i): Root => ({ timeline: item.timeline, where: at(null, `library[${i}].timeline`), symbol: i }));
  // As timelines guardadas das telas (as outras que não a atual) seguem as mesmas regras de uma cena.
  const stored = (doc.screens?.screens ?? []).flatMap((screen, i): Root[] =>
    screen.timeline ? [{ timeline: screen.timeline, where: at(null, `screens.screens[${i}].timeline`), symbol: -1 }] : [],
  );
  return [...scenes, ...stored, ...symbols];
}

// ---------- Percurso ----------

interface Handlers {
  /** Cada keyframe das camadas comuns. */
  keyframe?(k: Keyframe, where: Where): void;
  /** O desenho solto do keyframe e o de cada grupo (instância, bitmap, vídeo e texto não têm desenho próprio). */
  shape?(shape: Shape, where: Where): void;
  /** Cada elemento, no nível `level` (1 = direto no keyframe). `false` = não entra nos filhos. */
  element?(e: GroupElement, where: Where, level: number): boolean | void;
}

interface ElementNode {
  readonly e: GroupElement;
  readonly where: Where;
  readonly level: number;
}

/**
 * Percorre uma linha do tempo sem recursão. Não desce no conteúdo das instâncias: esse conteúdo é o do símbolo da Library, que é
 * percorrido uma vez, no lugar dele (por isso o resultado vale igual antes e depois do `resolveInstances`).
 */
function walkRoot(root: Root, h: Handlers, c: Collector): void {
  const layers = root.timeline.layers;
  for (let li = 0; li < layers.length && !c.full; li++) {
    const layer = layers[li]!;
    if (isFolder(layer)) continue;
    const lw = at(root.where, `.layers[${li}]`);
    for (let ki = 0; ki < layer.keyframes.length && !c.full; ki++) {
      const k = layer.keyframes[ki]!;
      const kw = at(lw, `.keyframes[${ki}]`);
      h.keyframe?.(k, kw);
      h.shape?.(k.shape, at(kw, '.shape'));
      const stack: ElementNode[] = [];
      for (let ei = k.elements.length - 1; ei >= 0; ei--) stack.push({ e: k.elements[ei]!, where: at(kw, `.elements[${ei}]`), level: 1 });
      while (stack.length > 0 && !c.full) {
        const n = stack.pop()!;
        if (h.element?.(n.e, n.where, n.level) === false) continue;
        if (n.e.instance || n.e.bitmap || n.e.video || n.e.text) continue;
        h.shape?.(n.e.shape, at(n.where, '.shape'));
        for (let i = n.e.elements.length - 1; i >= 0; i--) stack.push({ e: n.e.elements[i]!, where: at(n.where, `.elements[${i}]`), level: n.level + 1 });
      }
    }
  }
}

// ---------- frames ----------

const TWEEN_NAMES: readonly string[] = ['none', 'classic', 'shape'];

/** "[3].parent must be…" do checkLayerTree: o lugar (índice e, se vier, o campo) e o resto da frase. */
function splitLayerTreeProblem(text: string): { where: string; message: string } {
  const m = /^(\[\d+\](?:\.\w+)?)\s*(.*)$/.exec(text);
  return m ? { where: m[1]!, message: m[2]! } : { where: '', message: text };
}

const isWhole = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min;

function checkKeyframes(layer: Layer, lw: Where, c: Collector): void {
  let expectedStart = 0;
  for (let ki = 0; ki < layer.keyframes.length && !c.full; ki++) {
    const k = layer.keyframes[ki]!;
    const kw = at(lw, `.keyframes[${ki}]`);
    if (!isWhole(k.start, 0)) c.add('frames', at(kw, '.start'), 'must be a whole number of at least 0');
    else if (k.start !== expectedStart) c.add('frames', at(kw, '.start'), `must be ${expectedStart} (keyframes cannot overlap or leave gaps)`);
    if (!isWhole(k.duration, 1)) c.add('frames', at(kw, '.duration'), 'must be a whole number of at least 1');
    // Depois de um erro de início ou duração a conta dos próximos não faz sentido: segue pelo que o keyframe declara.
    expectedStart = (isWhole(k.start, 0) ? k.start : expectedStart) + (isWhole(k.duration, 1) ? k.duration : 1);
    if (!TWEEN_NAMES.includes(k.tween)) c.add('frames', at(kw, '.tween'), 'must be none, classic or shape');
    // Ease, Blend e Classic só existem com o tween deles (withTweenPart tira o resto); nunca 0 nem 'distributive' explícitos.
    if (k.ease !== undefined) {
      if (!Number.isInteger(k.ease) || k.ease < -100 || k.ease > 100 || k.ease === 0) c.add('frames', at(kw, '.ease'), 'must be a whole number from -100 to 100 other than 0');
      else if (k.tween === 'none') c.add('frames', at(kw, '.ease'), 'needs a tween');
    }
    if (k.hints !== undefined) {
      if (k.tween !== 'shape') c.add('frames', at(kw, '.hints'), 'needs a shape tween');
      else if (k.hints.length < 1 || k.hints.length > 26) c.add('frames', at(kw, '.hints'), 'must have from 1 to 26 shape hints');
    }
    if (k.blend !== undefined && (k.tween !== 'shape' || k.blend !== 'angular')) c.add('frames', at(kw, '.blend'), 'must be angular and needs a shape tween');
    if (k.classic !== undefined && k.tween !== 'classic') c.add('frames', at(kw, '.classic'), 'needs a classic tween');
    if (k.label !== undefined && (typeof k.label.name !== 'string' || k.label.name === '')) c.add('frames', at(kw, '.label.name'), 'must not be empty');
  }
}

function checkTimeline(root: Root, c: Collector): void {
  const layers = root.timeline.layers;
  if (layers.length === 0) {
    c.add('frames', at(root.where, '.layers'), 'must have at least one layer');
    return;
  }
  const broken = checkLayerTree(layers);
  if (broken) {
    const { where, message } = splitLayerTreeProblem(broken);
    c.add('frames', at(at(root.where, '.layers'), where), message);
  }
  for (let li = 0; li < layers.length && !c.full; li++) {
    const layer = layers[li]!;
    const lw = at(root.where, `.layers[${li}]`);
    if (isFolder(layer)) {
      if (layer.folderSpan !== undefined && !isWhole(layer.folderSpan, 1)) c.add('frames', at(lw, '.folderSpan'), 'must be a whole number of at least 1');
    } else checkKeyframes(layer, lw, c);
  }
}

function framesRule({ doc, c, roots }: Context): void {
  if (doc.timelines.length === 0) c.add('frames', 'timelines', 'must have at least one scene');
  for (const root of roots) {
    if (c.full) return;
    checkTimeline(root, c);
  }
}

// ---------- telas ----------

const MAX_SCREEN_DEPTH = 100;

/** A regra das telas: a árvore é uma pré-ordem de uma raiz só, de nomes únicos e sem espaço, e exatamente uma tela (a atual) sem timeline. */
function screensRule({ doc, c }: Context): void {
  const tree = doc.screens;
  if (!tree) return;
  if (doc.timelines.length !== 1) c.add('screens', 'timelines', 'must have exactly one timeline (the current screen) in a screens document');
  const screens = tree.screens;
  if (!Array.isArray(screens) || screens.length === 0) {
    c.add('screens', 'screens.screens', 'must have at least one screen');
    return;
  }
  const index = new Map<string, number>();
  const names = new Map<string, number>();
  let roots = 0;
  let current = 0;
  for (let i = 0; i < screens.length && !c.full; i++) {
    const s = screens[i]!;
    const w = `screens.screens[${i}]`;
    if (index.has(s.id)) c.add('screens', `${w}.id`, 'must be unique');
    else index.set(s.id, i);
    if (s.parent === null) {
      roots++;
      if (i !== 0) c.add('screens', `${w}.parent`, 'must name a screen (only the first screen is the root)');
    }
    if (typeof s.name !== 'string' || s.name === '') c.add('screens', `${w}.name`, 'must not be empty');
    else if (/\s/.test(s.name)) c.add('screens', `${w}.name`, 'must not contain spaces');
    else if (names.has(s.name)) c.add('screens', `${w}.name`, `must be unique (the same name is used by screens.screens[${names.get(s.name)}])`);
    else names.set(s.name, i);
    if (!s.timeline) current++;
    const m = s.matrix;
    if (!m || ![m.a, m.b, m.c, m.d, m.tx, m.ty].every(Number.isFinite)) c.add('screens', `${w}.matrix`, 'must be finite numbers');
    if (s.hidden !== undefined && typeof s.hidden !== 'boolean') c.add('screens', `${w}.hidden`, 'must be true or false');
  }
  if (roots > 1) c.add('screens', 'screens.screens', 'must have a single root');
  if (current !== 1) c.add('screens', 'screens.screens', current === 0 ? 'must have a current screen (one without a stored timeline)' : 'must have only one current screen (the others keep a timeline)');
  // Mãe que existe, vem antes da filha (assim não há ciclo) e a árvore não passa do teto de profundidade.
  const depth: number[] = [];
  for (let i = 0; i < screens.length && !c.full; i++) {
    const s = screens[i]!;
    if (s.parent === null) {
      depth[i] = 0;
      continue;
    }
    const p = index.get(s.parent);
    if (p === undefined) c.add('screens', `screens.screens[${i}].parent`, 'must name a screen that exists');
    else if (p >= i) c.add('screens', `screens.screens[${i}].parent`, 'must come before the screen (no cycles)');
    else {
      depth[i] = (depth[p] ?? 0) + 1;
      if (depth[i]! > MAX_SCREEN_DEPTH) c.add('screens', `screens.screens[${i}].parent`, `must not nest deeper than ${MAX_SCREEN_DEPTH} levels`);
    }
  }
}

// ---------- ids e referências ----------

function idsRule({ doc, c }: Context): void {
  const seen = new Map<string, string>();
  const claim = (id: string, where: string): void => {
    const before = seen.get(id);
    if (before !== undefined) c.add('ids', `${where}.id`, `must be unique (the same id is used by ${before})`);
    else seen.set(id, where);
  };
  (doc.libraryFolders ?? []).forEach((f, i) => claim(f.id, `libraryFolders[${i}]`));
  (doc.library ?? []).forEach((s, i) => claim(s.id, `library[${i}]`));
  (doc.media ?? []).forEach((m, i) => claim(m.id, `media[${i}]`));
}

function referenceRule({ doc, c, roots }: Context): void {
  const folders = new Set((doc.libraryFolders ?? []).map((f) => f.id));
  const symbols = new Set((doc.library ?? []).map((s) => s.id));
  const bitmaps = new Set((doc.media ?? []).flatMap((m) => (m.kind === 'bitmap' ? [m.id] : [])));
  const videos = new Set((doc.media ?? []).flatMap((m) => (m.kind === 'video' ? [m.id] : [])));
  const inFolder = (folder: string | undefined, where: string): void => {
    if (folder !== undefined && !folders.has(folder)) c.add('reference', `${where}.folder`, 'must name a library folder');
  };
  (doc.libraryFolders ?? []).forEach((f, i) => inFolder(f.folder, `libraryFolders[${i}]`));
  (doc.library ?? []).forEach((s, i) => inFolder(s.folder, `library[${i}]`));
  (doc.media ?? []).forEach((m, i) => inFolder(m.folder, `media[${i}]`));
  for (const root of roots) {
    walkRoot(
      root,
      {
        element(e, where) {
          if (e.instance && !symbols.has(e.instance.symbolId)) c.add('reference', at(where, '.instance.symbolId'), 'must name a library symbol');
          if (e.bitmap && !bitmaps.has(e.bitmap.mediaId)) c.add('reference', at(where, '.bitmap.mediaId'), 'must name a library bitmap');
          if (e.video && !videos.has(e.video.mediaId)) c.add('reference', at(where, '.video.mediaId'), 'must name a library video');
        },
      },
      c,
    );
    if (c.full) return;
  }
}

const isUint = (n: unknown, max: number): boolean => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
const SYNCS: readonly unknown[] = ['event', 'start', 'stop', 'stream'];
const EFFECTS: readonly unknown[] = ['none', 'left', 'right', 'fadeRight', 'fadeLeft', 'fadeIn', 'fadeOut', 'custom'];

/** O som de cada keyframe: o item é um som da Library e cada campo cabe no que o arquivo guarda. */
function soundRule({ doc, c, roots }: Context): void {
  const sounds = new Set((doc.media ?? []).flatMap((m) => (m.kind === 'sound' ? [m.id] : [])));
  const WHOLE = 'must be a whole number from 0 to ';
  for (const root of roots) {
    walkRoot(
      root,
      {
        keyframe(k, where) {
          const s = k.sound;
          if (!s) return;
          const w = at(where, '.sound');
          if (s.mediaId !== undefined && (typeof s.mediaId !== 'string' || !sounds.has(s.mediaId))) c.add('sound', at(w, '.mediaId'), 'must be a sound of the library');
          if (!SYNCS.includes(s.sync)) c.add('sound', at(w, '.sync'), 'must be event, start, stop or stream');
          if (!EFFECTS.includes(s.effect)) c.add('sound', at(w, '.effect'), 'must be a sound effect');
          if (!isUint(s.repeat, SOUND_REPEAT_MAX)) c.add('sound', at(w, '.repeat'), `${WHOLE}65535`);
          if (!Array.isArray(s.envelope)) c.add('sound', at(w, '.envelope'), 'must be a list');
          else
            s.envelope.forEach((p, i) => {
              const pw = at(at(w, '.envelope'), `[${i}]`);
              if (!isUint(p?.at, 0xffffffff)) c.add('sound', at(pw, '.at'), `${WHOLE}4294967295`);
              if (!isUint(p?.left, 65535)) c.add('sound', at(pw, '.left'), `${WHOLE}65535`);
              if (!isUint(p?.right, 65535)) c.add('sound', at(pw, '.right'), `${WHOLE}65535`);
            });
          if (!isUint(s.in, 0xffffffff)) c.add('sound', at(w, '.in'), `${WHOLE}4294967295`);
          if (!isUint(s.out, 0xffffffff)) c.add('sound', at(w, '.out'), `${WHOLE}4294967295`);
          if (!isUint(s.tail, 65535)) c.add('sound', at(w, '.tail'), `${WHOLE}65535`);
        },
      },
      c,
    );
    if (c.full) return;
  }
}

// ---------- ciclos e profundidade ----------

interface SymbolGraph {
  /** Os símbolos que cada símbolo da Library usa (índices em `library`), pelas instâncias de qualquer nível. */
  readonly uses: readonly (readonly number[])[];
  /** Pós-ordem: quem é usado vem antes de quem usa (as voltas não entram duas vezes). */
  readonly order: readonly number[];
  /** Os símbolos que fecham uma volta (o que o DFS achou "em visita" ao reencontrar). */
  readonly cyclic: readonly number[];
}

function symbolGraph(ctx: Context): SymbolGraph {
  if (ctx.graph) return ctx.graph;
  const { doc, roots } = ctx;
  const library = doc.library ?? [];
  const index = new Map(library.map((s, i) => [s.id, i] as const));
  const uses: number[][] = library.map(() => []);
  for (const root of roots) {
    if (root.symbol < 0) continue;
    const seen = new Set<number>();
    walkRoot(
      root,
      {
        element(e) {
          const target = e.instance ? index.get(e.instance.symbolId) : undefined;
          if (target !== undefined && !seen.has(target)) {
            seen.add(target);
            uses[root.symbol]!.push(target);
          }
        },
      },
      // Sem teto de problemas: aqui só se acumula (o coletor de verdade fica com quem reporta).
      new Collector(Infinity),
    );
  }
  // DFS iterativo em três cores: 0 = não visto, 1 = em visita, 2 = pronto.
  const state = new Array<number>(library.length).fill(0);
  const order: number[] = [];
  const cyclic: number[] = [];
  for (let start = 0; start < library.length; start++) {
    if (state[start] !== 0) continue;
    const stack: { node: number; next: number }[] = [{ node: start, next: 0 }];
    state[start] = 1;
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!;
      const edges = uses[top.node]!;
      if (top.next < edges.length) {
        const to = edges[top.next++]!;
        if (state[to] === 1) cyclic.push(to);
        else if (state[to] === 0) {
          state[to] = 1;
          stack.push({ node: to, next: 0 });
        }
      } else {
        state[top.node] = 2;
        order.push(top.node);
        stack.pop();
      }
    }
  }
  return (ctx.graph = { uses, order, cyclic });
}

/** Pastas da Library: cada uma sobe pelo `folder` até a raiz sem voltar a si mesma (O(n): o que já se sabe ser raiz não se refaz). */
function folderCycles(doc: Doc, c: Collector): void {
  const folders = doc.libraryFolders ?? [];
  const parent = new Map(folders.map((f) => [f.id, f.folder] as const));
  const done = new Set<string>();
  folders.forEach((f, i) => {
    if (done.has(f.id)) return;
    const path = new Set<string>();
    let hit = false;
    for (let id: string | undefined = f.id; id !== undefined && !done.has(id); id = parent.get(id)) {
      if (path.has(id)) {
        hit = true;
        break;
      }
      path.add(id);
    }
    path.forEach((id) => done.add(id));
    if (hit) c.add('cycle', `libraryFolders[${i}].folder`, 'must not contain itself');
  });
}

function cycleRule(ctx: Context): void {
  const { doc, c } = ctx;
  const graph = symbolGraph(ctx);
  for (const i of new Set(graph.cyclic)) c.add('cycle', `library[${i}]`, 'must not contain a symbol that contains itself');
  folderCycles(doc, c);
}

function depthRule(ctx: Context): void {
  const { doc, c, roots } = ctx;
  const graph = symbolGraph(ctx);
  const index = new Map((doc.library ?? []).map((s, i) => [s.id, i] as const));
  // Altura de cada símbolo, dos usados para os que usam: o nível mais fundo que o conteúdo dele alcança (volta de símbolo conta 0: a regra `cycle` a acusa).
  const height = new Array<number>((doc.library ?? []).length).fill(0);
  const total = (e: GroupElement, level: number): number => {
    const target = e.instance ? index.get(e.instance.symbolId) : undefined;
    return level + (target === undefined ? 0 : height[target]!);
  };
  const quiet = new Collector(Infinity);
  for (const i of graph.order) {
    let deepest = 0;
    walkRoot(
      roots[doc.timelines.length + i]!,
      {
        element(e, _where, level) {
          deepest = Math.max(deepest, total(e, level));
          // Passou do teto: o que há embaixo só aumenta o número, e não se desce mais (documento de 5.000 níveis não é percorrido inteiro).
          return level <= MAX_NESTING_DEPTH;
        },
      },
      quiet,
    );
    height[i] = deepest;
  }
  for (const root of roots) {
    walkRoot(
      root,
      {
        element(e, where, level) {
          if (total(e, level) <= MAX_NESTING_DEPTH) return true;
          c.add('depth', where, `is nested more than ${MAX_NESTING_DEPTH} levels deep`);
          return false;
        },
      },
      c,
    );
    if (c.full) return;
  }
}

// ---------- faixas e fontes ----------

const inRange = (v: unknown, min: number, max: number): boolean => typeof v === 'number' && v >= min && v <= max;

function rangeRule({ doc, c, roots }: Context): void {
  if (!inRange(doc.width, STAGE_SIZE_RANGE.min, STAGE_SIZE_RANGE.max)) c.add('range', 'width', `must be a number from ${STAGE_SIZE_RANGE.min} to ${STAGE_SIZE_RANGE.max}`);
  if (!inRange(doc.height, STAGE_SIZE_RANGE.min, STAGE_SIZE_RANGE.max)) c.add('range', 'height', `must be a number from ${STAGE_SIZE_RANGE.min} to ${STAGE_SIZE_RANGE.max}`);
  if (!inRange(doc.frameRate, FRAME_RATE_RANGE.min, FRAME_RATE_RANGE.max)) c.add('range', 'frameRate', `must be a number from ${FRAME_RATE_RANGE.min} to ${FRAME_RATE_RANGE.max}`);
  if (doc.nextSceneNumber !== undefined && !isWhole(doc.nextSceneNumber, doc.timelines.length + 1)) {
    c.add('range', 'nextSceneNumber', `must be a whole number of at least ${doc.timelines.length + 1}`);
  }
  (doc.media ?? []).forEach((m, i) => {
    if (m.kind !== 'bitmap') return;
    for (const side of ['width', 'height'] as const) {
      if (!isWhole(m[side], 1) || m[side] > BITMAP_SIDE_MAX) c.add('range', `media[${i}].${side}`, `must be a whole number from 1 to ${BITMAP_SIDE_MAX}`);
    }
  });
  for (const root of roots) {
    walkRoot(
      root,
      {
        shape(shape, where) {
          for (let i = 0; i < shape.edges.length && !c.full; i++) {
            const stroke = shape.edges[i]!.stroke;
            if (stroke && !(stroke.thickness >= 0)) c.add('range', at(at(where, `.edges[${i}]`), '.stroke.thickness'), 'must be a number of at least 0');
          }
        },
      },
      c,
    );
    if (c.full) return;
  }
}

/**
 * Fonte: a referência "Nome*" de um trecho sem o item de fonte NÃO é problema (o Delete na Library não reescreve os trechos e o colar de outro documento
 * a traz; o desenho trata como fonte que falta). Aqui só o que é estrutural.
 */
function fontRule({ doc, c, roots }: Context): void {
  (doc.media ?? []).forEach((m, i) => {
    if (m.kind === 'font' && !inRange(m.size, FONT_SIZE_RANGE[0], FONT_SIZE_RANGE[1])) c.add('font', `media[${i}].size`, `must be a number from ${FONT_SIZE_RANGE[0]} to ${FONT_SIZE_RANGE[1]}`);
  });
  for (const root of roots) {
    walkRoot(
      root,
      {
        element(e, where) {
          if (!e.text) return;
          const runs = e.text.runs;
          if (runs.length === 0) c.add('font', at(where, '.text.runs'), 'must have at least one run');
          runs.forEach((run, i) => {
            // O charSet vira um u8 no .fla (o gravador só mascara: 300 viraria 44 em silêncio).
            if (run.charSet !== undefined && !(Number.isInteger(run.charSet) && run.charSet >= 0 && run.charSet <= 255)) c.add('font', at(where, `.text.runs[${i}].charSet`), 'must be a whole number from 0 to 255');
            // O Size 0 do Properties da Text o original aceita; o tamanho 0 não pode deixar o.nfl que o programa grava sem reabrir.
            if (!(typeof run.size === 'number' && Number.isFinite(run.size) && run.size >= 0)) c.add('font', at(where, `.text.runs[${i}].size`), 'must be a number of at least 0');
          });
        },
      },
      c,
    );
    if (c.full) return;
  }
}

/**
 * Todo preenchimento e traço de bitmap das formas (cenas, símbolos e grupos) é um registro inteiro: `mediaId` texto não vazio, `clipped` só `true`, sem gradiente junto. `mediaId` que não
 * nomeia um bitmap NÃO é erro: o desenho pinta de vermelho, como o original pinta o item que não existe. Os números passam pela regra `finite`.
 */
function bitmapFillRule({ c, roots }: Context): void {
  const seen = new Set<Fill | Stroke>();
  for (const root of roots) {
    walkRoot(
      root,
      {
        shape(shape, where) {
          for (let i = 0; i < shape.edges.length && !c.full; i++) {
            for (const side of ['left', 'right', 'stroke'] as const) {
              const f = shape.edges[i]![side];
              if (!f?.bitmap || seen.has(f)) continue;
              seen.add(f);
              const here = at(at(where, `.edges[${i}]`), `.${side}`);
              if (typeof f.bitmap.mediaId !== 'string' || f.bitmap.mediaId === '') c.add('bitmapFill', at(at(here, '.bitmap'), '.mediaId'), 'must name a library item');
              else if (f.bitmap.clipped !== undefined && f.bitmap.clipped !== true) c.add('bitmapFill', at(at(here, '.bitmap'), '.clipped'), 'must be true when present');
              else if (f.gradient) c.add('bitmapFill', at(here, '.gradient'), 'cannot be combined with a bitmap');
            }
          }
        },
      },
      c,
    );
    if (c.full) return;
  }
}

/**
 * Toda hachura das formas (cenas, símbolos e grupos) é um registro inteiro: a fonte é uma pronta da lista ou um `symbolId` texto não vazio, a `color` só na pronta (e texto), sem
 * gradiente nem bitmap junto; o símbolo marcado `hatch` é Graphic. `symbolId` que não nomeia um símbolo NÃO é erro: o desenho pinta de vermelho, como o bitmap. Os números passam pela regra `finite`.
 */
function hatchFillRule({ doc, c, roots }: Context): void {
  const seen = new Set<Fill>();
  for (const root of roots) {
    walkRoot(
      root,
      {
        shape(shape, where) {
          for (let i = 0; i < shape.edges.length && !c.full; i++) {
            for (const side of ['left', 'right'] as const) {
              const f = shape.edges[i]![side];
              if (!f?.hatch || seen.has(f)) continue;
              seen.add(f);
              const here = at(at(where, `.edges[${i}]`), `.${side}`);
              const source = f.hatch.source as { preset?: unknown; symbolId?: unknown } | null;
              const preset = typeof source === 'object' && source !== null && 'preset' in source;
              if (!preset && !(typeof source === 'object' && source !== null && typeof source.symbolId === 'string' && source.symbolId !== '')) c.add('hatchFill', at(at(here, '.hatch'), '.source'), 'must be a preset or name a library symbol');
              else if (preset && !HATCH_PRESETS.includes(source!.preset as never)) c.add('hatchFill', at(at(at(here, '.hatch'), '.source'), '.preset'), 'must be a hatch preset');
              else if (f.hatch.color !== undefined && (!preset || typeof f.hatch.color !== 'string')) c.add('hatchFill', at(at(here, '.hatch'), '.color'), 'only a preset has a color');
              else if (f.gradient || f.bitmap) c.add('hatchFill', at(here, f.gradient ? '.gradient' : '.bitmap'), 'cannot be combined with a hatch');
            }
          }
        },
      },
      c,
    );
    if (c.full) return;
  }
  (doc.library ?? []).forEach((item, i) => {
    if (item.hatch !== undefined && (item.hatch !== true || item.symbolType !== 'graphic')) c.add('hatchFill', `library[${i}].hatch`, 'must be true and only on a graphic');
  });
}

// ---------- números e geometria ----------

/** Todo número do documento é finito: percurso genérico de objetos e listas (o `Uint8Array` dos bitmaps e sons é pulado; cada objeto compartilhado é visto uma vez). */
function finiteRule({ doc, c }: Context): void {
  const seen = new Set<object>();
  const stack: { value: object; where: Where | null }[] = [{ value: doc, where: null }];
  const visit = (value: unknown, parent: Where | null, label: string): void => {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) c.add('finite', at(parent, label), 'must be a finite number');
    } else if (typeof value === 'object' && value !== null && !ArrayBuffer.isView(value) && !seen.has(value)) {
      seen.add(value);
      stack.push({ value, where: at(parent, label) });
    }
  };
  seen.add(doc);
  while (stack.length > 0 && !c.full) {
    const { value, where } = stack.pop()!;
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i--) visit(value[i], where, `[${i}]`);
    } else {
      const record = value as Record<string, unknown>;
      for (const key of Object.keys(record)) visit(record[key], where, where ? `.${key}` : key);
    }
  }
}

const onHalfTwip = (v: number): boolean => Math.abs(v * 40 - Math.round(v * 40)) <= 1e-6;

/** As pontas das arestas na grade de meio twip (1/40 px): o twip e o meio twip da fusão. Os controles e os trechos cúbicos são livres (só finitos). */
function twipsRule({ doc, c, roots }: Context): void {
  // O palco também fica no twip; o não-número é só do range.
  for (const side of ['width', 'height'] as const) if (Number.isFinite(doc[side]) && !isOnTwip(doc[side])) c.add('twips', side, 'must be on the twip grid');
  for (const root of roots) {
    walkRoot(
      root,
      {
        shape(shape, where) {
          for (let i = 0; i < shape.edges.length && !c.full; i++) {
            const { a, b } = shape.edges[i]!.seg;
            if (!onHalfTwip(a[0]) || !onHalfTwip(a[1])) c.add('twips', at(at(where, `.edges[${i}]`), '.seg.a'), 'must be on the twip grid');
            else if (!onHalfTwip(b[0]) || !onHalfTwip(b[1])) c.add('twips', at(at(where, `.edges[${i}]`), '.seg.b'), 'must be on the twip grid');
          }
        },
      },
      c,
    );
    if (c.full) return;
  }
}

const vertexKey = (x: number, y: number): string => `${Math.round(x * 40)},${Math.round(y * 40)}`;

/**
 * Até onde duas pontas do mesmo preenchimento contam como o mesmo vértice: 1 px, o vão que não se vê. O motor deixa pontas do mesmo laço a meio
 * twip uma da outra (a fusão e o Expand) e, na Brush e na Eraser, a frações de pixel (medido: até ~0,5 px em sessões de 25 pinceladas, onde 1 twip
 * deixava 4 de 40 sessões sem reabrir); o arquivo que o Flush grava tem de reabrir. Um lado que falta de verdade deixa um vão do tamanho dele,
 * em geral muito acima disso (o lado de um retângulo, um trecho inteiro do contorno).
 */
const LOOP_JOIN = 1;

/** Visita cada lado preenchido de cada aresta, no sentido do laço (o direito corre de a para b; o esquerdo, de b para a): `paint` é o número do preenchimento. */
function eachSide(shape: Shape, paints: Map<string, number>, visit: (paint: number, from: Point, to: Point, edge: number) => void): void {
  const paintId = (fill: Fill): number => {
    const key = paintKey(fill);
    let id = paints.get(key);
    if (id === undefined) paints.set(key, (id = paints.size));
    return id;
  };
  shape.edges.forEach((e, i) => {
    if (e.right) visit(paintId(e.right), e.seg.a, e.seg.b, i);
    if (e.left) visit(paintId(e.left), e.seg.b, e.seg.a, i);
  });
}

/** Uma ponta de lado: o primeiro ponto que caiu no vértice (para o aviso) e a aresta de onde veio. */
interface Vertex {
  readonly x: number;
  readonly y: number;
  readonly edge: number;
  readonly paint: number;
}

/**
 * Os vértices onde o preenchimento não fecha, para o caso em que o ponto exato não bastou: as pontas a até `LOOP_JOIN` uma da outra, do mesmo
 * preenchimento, são um vértice só (grade de células + união-busca), e o lado que o motor deixa duas vezes no mesmo lugar (o Expand dentro de uma
 * curva repete arestas, às vezes com uma ponta a meio twip da outra) conta uma vez: o desenho por cima é o mesmo. O vão de um lado que falta
 * continua aparecendo, porque o vão é o lado inteiro.
 */
function openVertices(shape: Shape, paints: Map<string, number>): Vertex[] {
  const nodes: Vertex[] = [];
  const exact = new Map<string, number>();
  const node = (paint: number, p: Point, edge: number): number => {
    const key = `${paint}:${vertexKey(p[0], p[1])}`;
    let n = exact.get(key);
    if (n === undefined) {
      n = nodes.length;
      exact.set(key, n);
      nodes.push({ x: p[0], y: p[1], edge, paint });
    }
    return n;
  };
  const sides: [number, number][] = [];
  eachSide(shape, paints, (paint, from, to, edge) => sides.push([node(paint, from, edge), node(paint, to, edge)]));

  const parent = nodes.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  const cell = LOOP_JOIN * 2;
  const cells = new Map<string, number[]>();
  const cellOf = (v: Vertex): [number, number] => [Math.floor(v.x / cell), Math.floor(v.y / cell)];
  nodes.forEach((v, i) => {
    const [cx, cy] = cellOf(v);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of cells.get(`${v.paint}:${cx + dx},${cy + dy}`) ?? []) {
          const w = nodes[j]!;
          if (Math.hypot(v.x - w.x, v.y - w.y) <= LOOP_JOIN + 1e-9) parent[find(j)] = find(i);
        }
      }
    }
    const key = `${v.paint}:${cx},${cy}`;
    const list = cells.get(key);
    if (list) list.push(i);
    else cells.set(key, [i]);
  });

  const net = new Array<number>(nodes.length).fill(0);
  const seen = new Set<string>();
  for (const [from, to] of sides) {
    const a = find(from);
    const b = find(to);
    if (a === b || seen.has(`${a}>${b}`)) continue;
    seen.add(`${a}>${b}`);
    net[a]!++;
    net[b]!--;
  }
  const reported = new Set<number>();
  return nodes.filter((_, i) => {
    const root = find(i);
    if (net[root] === 0 || reported.has(root)) return false;
    reported.add(root);
    return true;
  });
}

/**
 * Os vértices (ponto exato, na grade de meio twip) em que algum preenchimento tem lados saindo e chegando em número diferente; [] = fecha. É a primeira passada da
 * regra `loops`, sem a folga de `LOOP_JOIN`: o que a fusão de uma forma limpa entrega fecha no ponto exato. `paints` só numera os preenchimentos; quem
 * chama várias formas pode dividi-lo, o resultado não depende dele.
 */
export function unbalancedFillVertices(shape: Shape, paints: Map<string, number> = new Map()): readonly Point[] {
  // Por preenchimento e vértice: +1 para cada lado que sai, −1 para cada um que chega; fechado = tudo em 0.
  const balance = new Map<string, number>();
  eachSide(shape, paints, (paint, from, to) => {
    const out = `${paint}:${vertexKey(from[0], from[1])}`;
    const into = `${paint}:${vertexKey(to[0], to[1])}`;
    balance.set(out, (balance.get(out) ?? 0) + 1);
    balance.set(into, (balance.get(into) ?? 0) - 1);
  });
  const open: Point[] = [];
  const seen = new Set<string>();
  for (const [key, net] of balance) {
    if (net === 0) continue;
    const at = key.slice(key.indexOf(':') + 1);
    if (seen.has(at)) continue;
    seen.add(at);
    const [x, y] = at.split(',').map(Number) as [number, number];
    open.push([x / 40, y / 40]);
  }
  return open;
}

/**
 * Cada preenchimento fecha: em cada vértice, os lados que saem são tantos quanto os que chegam (o lado direito corre de a para b; o esquerdo, de b
 * para a). O vértice é o ponto da fusão e, quando ele não fecha, o que cai a até `LOOP_JOIN` em volta (`openVertices`); o traço sem preenchimento
 * pode ficar aberto.
 */
function loopsRule({ c, roots }: Context): void {
  const paints = new Map<string, number>();
  for (const root of roots) {
    walkRoot(
      root,
      {
        shape(shape, where) {
          // O caso comum fecha no ponto exato.
          if (unbalancedFillVertices(shape, paints).length === 0) return;
          for (const { edge, x, y } of openVertices(shape, paints)) {
            c.add('loops', at(where, `.edges[${edge}]`), `has a fill that does not close at (${x}, ${y})`);
            if (c.full) return;
          }
        },
      },
      c,
    );
    if (c.full) return;
  }
}

/** Os lados da caixa do vídeo, em twips: o campo do arquivo é um i32 e o teto é o mesmo do palco. */
const MAX_VIDEO_SIDE = 2_880_000 / 20;

/** Instância e item de vídeo: caixa positiva na grade de twips, nome não vazio, elemento sem os outros papéis e stream em bytes. */
function videoRule({ doc, c, roots }: Context): void {
  (doc.media ?? []).forEach((m, i) => {
    if (m.kind === 'video' && !(m.stream instanceof Uint8Array)) c.add('video', `media[${i}].stream`, 'must be bytes');
  });
  for (const root of roots) {
    walkRoot(
      root,
      {
        element(e, where) {
          const v = e.video;
          if (!v) return;
          for (const side of ['width', 'height'] as const) {
            const n = v[side];
            if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > MAX_VIDEO_SIDE) c.add('video', at(where, `.video.${side}`), `must be a number above 0 and up to ${MAX_VIDEO_SIDE}`);
            else if (!isOnTwip(n)) c.add('video', at(where, `.video.${side}`), 'must be on the twip grid');
          }
          if (v.name !== undefined && (typeof v.name !== 'string' || v.name === '')) c.add('video', at(where, '.video.name'), 'must be a non-empty text when present');
          if (e.instance || e.bitmap || e.text || e.drawingObject) c.add('video', where, 'cannot be combined with an instance, bitmap, text or drawing object');
          else if (e.shape.edges.length > 0 || e.elements.length > 0) c.add('video', where, 'must have no shape and no elements');
        },
      },
      c,
    );
    if (c.full) return;
  }
}

const RULES: Record<DocumentRule, (ctx: Context) => void> = {
  frames: framesRule,
  screens: screensRule,
  ids: idsRule,
  reference: referenceRule,
  sound: soundRule,
  cycle: cycleRule,
  depth: depthRule,
  range: rangeRule,
  font: fontRule,
  bitmapFill: bitmapFillRule,
  hatchFill: hatchFillRule,
  finite: finiteRule,
  twips: twipsRule,
  loops: loopsRule,
  video: videoRule,
};

/**
 * A regra `depth` sozinha: true se grupo, Drawing Object ou instância passam de MAX_NESTING_DEPTH níveis (as instâncias somam a altura do símbolo). Quem aninha um nível por chamada (Group e
 * Convert to Symbol do MCP) recusa o que daria true: o `.nfl` gravado tem de reabrir, e a leitura recusa acima do teto. Nunca lança e não muda nada.
 */
export function nestsTooDeep(doc: Doc): boolean {
  return checkDocument(doc, 1, ['depth']).some((p) => p.rule === 'depth');
}

/** Nunca lança e não muda nada. [] = válido. Para depois de `limit` problemas; só confere as `rules` dadas (todas por padrão, na ordem de `DOCUMENT_RULES`). */
export function checkDocument(doc: Doc, limit = 10, rules: readonly DocumentRule[] = DOCUMENT_RULES): readonly DocumentProblem[] {
  const c = new Collector(limit);
  try {
    const ctx: Context = { doc, c, roots: rootsOf(doc) };
    for (const rule of DOCUMENT_RULES) {
      if (!rules.includes(rule)) continue;
      if (c.full) break;
      RULES[rule](ctx);
    }
  } catch {
    // Última rede: documento com a forma errada (campo que falta, lista que não é lista) é problema, não exceção.
    if (c.problems.length === 0) c.problems.push({ rule: 'frames', where: '', message: 'does not have the shape of a document' });
  }
  return c.problems;
}
