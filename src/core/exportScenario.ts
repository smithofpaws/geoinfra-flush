// As cenas, refeitas pelos `steps` com as funções do core, e as
// imagens (a fonte, o formato e as opções de cada uma). Só os testes e as fixtures do e2e usam este módulo.
// Passos (os do original): ['rect'|'oval', [l,t,r,b], preenchimento|null, traço|null, espessura?], ['line', [[x,y],[x,y]], cor, espessura?],
// ['layer', nome], ['group', [l,t,r,b], graus], ['symbol', tipo, nome, [l,t,r,b]], ['symbolFrame', nome, [passos]], ['fx', [estilo, ...]],
// ['matrix', [a,b,c,d,tx,ty]], ['dup', matriz, fx?], ['keyframe', n], ['frames', n], ['hide'|'lock'|'outline'|'guide'], ['background', cor], ['frame', n].

import { colorEffectOfStep } from './colorEffectScenario';
import { blankKeyframe, frameContentAt, layerFrameCount, setFrameContent, type Doc, type Layer } from './document';
import { exportSource, type ExportArea, type ExportFormat, type ExportSource } from './exportImage';
import type { JpegExportOptions, PngExportOptions } from './exportDialog';
import type { PngColors, PngFilter } from './png';
import { gridMatrix } from './fixedMatrix';
import { partOn } from './selection';
import { resolveInstances } from './symbol';
import { buildSymbolScene } from './symbolScenario';

type Step = unknown[];

/** O passo da cena montada pelo buildSymbolScene (o que ele entende), ou null para os que esta função trata à parte. */
interface Plan {
  /** Passos para o buildSymbolScene, na ordem. */
  readonly steps: Step[];
  /** Os nomes das camadas, na ordem de criação (a primeira, a do documento novo, é "base"). */
  readonly names: string[];
  /** Estados por nome de camada (aplicados no fim, como o applyLayerStates do original). */
  readonly states: { name: string; kind: 'hide' | 'lock' | 'outline' | 'guide' }[];
  readonly background: string | null;
  /** Os passos depois dos quais o buildSymbolScene não alcança (matrix, dup, symbolFrame): tratados sobre o resultado, na ordem. */
  readonly after: Step[];
}

// matrix e dup agem na instância selecionada ao fim da montagem (são sempre os últimos passos); symbolFrame só muda a Library e pode vir antes de outros passos.
const LATE = new Set(['matrix', 'dup']);

function plan(steps: readonly Step[]): Plan {
  const out: Step[] = [];
  const names = ['base'];
  const states: Plan['states'] = [];
  const after: Step[] = [];
  let current = 'base';
  let background: string | null = null;
  let late = false;
  for (const s of steps) {
    const k = s[0] as string;
    if (LATE.has(k)) late = true;
    if (late || k === 'symbolFrame') {
      after.push(s);
      continue;
    }
    if (k === 'line') out.push(['line', s[1], null, s[2], s[3] ?? 1]);
    else if (k === 'layer') {
      current = s[1] as string;
      names.push(current);
      out.push(['layer']);
    } else if (k === 'group') {
      // Só o que está no retângulo da camada atual: as outras ficam travadas durante a seleção (a atual é sempre a de cima, índice 0).
      const others = names.map((_, i) => i).slice(1).map((i) => ['lock', i]);
      out.push(...others, ['selectrect', s[1]], ['group']);
      if (s[2]) out.push(['transform', 1, 1, s[2]]);
      out.push(['deselect'], ['unlock']);
    } else if (k === 'symbol') {
      const others = names.map((_, i) => i).slice(1).map((i) => ['lock', i]);
      out.push(...others, ['selectrect', s[3]], ['symbol', s[1], s[2], 'top left'], ['unlock']);
    } else if (k === 'fx') out.push(['cfx', ...(s[1] as unknown[])]);
    else if (k === 'keyframe') {
      out.push(['keyframe', s[1]]);
    } else if (k === 'frames') {
      // Como o original: se a camada atual tem menos quadros que o pedido, insere a diferença no fim dela (o tamanho vem da montagem até aqui).
      const so = buildSymbolScene(out);
      const have = layerFrameCount(so.doc.timelines[0]!.layers[so.layers.current]!);
      if (have < (s[1] as number)) out.push(['insertFrames', (s[1] as number) - have, have]);
    } else if (k === 'hide' || k === 'lock' || k === 'outline' || k === 'guide') states.push({ name: current, kind: k });
    else if (k === 'background') background = s[1] as string;
    else out.push(s);
  }
  return { steps: out, names, states, background, after };
}

/** A cena de um `exp-*.json` refeita pelos `steps`: o documento (Library resolvida) e o quadro atual (a partir de 0). */
export function exportSceneOf(json: unknown): { doc: Doc; frame: number } {
  const j = json as { steps: Step[]; width?: number; height?: number; currentFrame?: number };
  const p = plan(j.steps);
  const scene = buildSymbolScene(p.steps);
  let doc = scene.doc;
  const frame = scene.frame;

  // Os passos que o buildSymbolScene não tem. A instância é a última criada ou duplicada ('lastInstance' do original).
  const lastIndex = (): number | null => {
    const part = scene.selection ? partOn(scene.selection, scene.layers.current, frame) : null;
    return part && part.groups.length ? part.groups[part.groups.length - 1]! : null;
  };
  let instance = lastIndex();
  for (const s of p.after) {
    const k = s[0];
    const layer = scene.layers.current;
    if (k === 'matrix' && instance !== null) {
      const content = frameContentAt(doc, layer, frame)!;
      const m = s[1] as number[];
      const matrix = gridMatrix({ a: m[0]!, b: m[1]!, c: m[2]!, d: m[3]!, tx: m[4]!, ty: m[5]! });
      doc = setFrameContent(doc, layer, frame, { shape: content.shape, elements: content.elements.map((e, i) => (i === instance ? { ...e, matrix } : e)) });
    } else if (k === 'dup' && instance !== null) {
      const content = frameContentAt(doc, layer, frame)!;
      const m = s[1] as number[];
      const matrix = gridMatrix({ a: m[0]!, b: m[1]!, c: m[2]!, d: m[3]!, tx: m[4]!, ty: m[5]! });
      const src = content.elements[instance]!;
      // A cópia leva o efeito da original; o 'dup' troca pelo dele (sem efeito = None).
      const effect = colorEffectOfStep((s[2] as unknown[] | undefined) ?? null);
      const { colorEffect: _old, ...ref } = src.instance!;
      const copy = { ...src, matrix, instance: effect ? { ...ref, colorEffect: effect } : ref };
      doc = setFrameContent(doc, layer, frame, { shape: content.shape, elements: [...content.elements, copy] });
      instance = content.elements.length;
    } else if (k === 'symbolFrame') {
      // Um keyframe vazio novo no fim do símbolo, com os passos desenhados nas coordenadas dele.
      const item = (doc.library ?? []).find((i) => i.name === s[1]);
      if (!item) continue;
      const drawn = buildSymbolScene(s[2] as Step[]).doc.timelines[0]!.layers[0]!.keyframes[0]!;
      const t = item.timeline;
      const target = t.layers[t.layers.length - 1]!;
      const n = target.keyframes.reduce((acc, kf) => Math.max(acc, kf.start + kf.duration), 0);
      const added = { ...blankKeyframe(n), shape: drawn.shape, elements: [...drawn.elements] };
      const layers = t.layers.map((l) => (l === target ? { ...l, keyframes: [...l.keyframes, added] } : l));
      doc = resolveInstances({ ...doc, library: (doc.library ?? []).map((i) => (i === item ? { ...i, timeline: { ...t, layers } } : i)) });
    }
  }

  // Nomes e estados das camadas: a k-ésima criada é a que está em (n − 1 − k), porque cada nova entra no topo.
  const t = doc.timelines[0]!;
  const n = t.layers.length;
  const byName = new Map(p.names.map((name, k) => [name, n - 1 - k]));
  const layers: Layer[] = t.layers.map((l, i) => {
    const name = p.names[n - 1 - i] ?? l.name;
    let next: Layer = { ...l, name };
    for (const st of p.states) {
      if (byName.get(st.name) !== i) continue;
      next = st.kind === 'hide' ? { ...next, visible: false } : st.kind === 'lock' ? { ...next, locked: true } : st.kind === 'outline' ? { ...next, outline: true } : { ...next, layerType: 'guide' };
    }
    return next;
  });
  doc = { ...doc, name: 'Untitled-1', width: j.width ?? doc.width, height: j.height ?? doc.height, timelines: [{ ...t, layers }, ...doc.timelines.slice(1)], ...(p.background ? { backgroundColor: p.background } : {}) };
  return { doc, frame: typeof j.currentFrame === 'number' ? j.currentFrame - 1 : frame };
}

/** Uma imagem. */
export interface ExportEntryJson {
  file: string;
  scene: string;
  dialog: 'Export PNG' | 'Export JPEG';
  width: number;
  height: number;
  dpi: number;
  include: string;
  colors?: string;
  filter?: string;
  interlaced?: boolean;
  quality?: number;
  progressive?: boolean;
  mode?: string;
  currentFrame?: number;
  symbolFrame?: number;
  smooth?: boolean;
  ditherSolidColors?: boolean;
  /** O que o original gravou (lido do arquivo): para conferir o tamanho. */
  png?: { width: number; height: number; colorType: number; interlace: number; palette?: number };
}

const COLORS: Readonly<Record<string, PngColors>> = { '8 bit': 'bit8', '24 bit': 'bit24', '24 bit with alpha channel': 'bit24alpha' };

export interface ExportCase {
  readonly source: ExportSource;
  readonly format: Exclude<ExportFormat, 'svg' | 'dxf'>;
  readonly png?: PngExportOptions;
  readonly jpeg?: JpegExportOptions;
}

/**
 * Uma imagem: a fonte (cena; 'group in place' = a cena; 'symbol <nome> …' = o símbolo no symbolFrame), o formato e as opções.
 * `json` é a cena (exp-*.json) da entrada.
 */
export function exportCaseOf(json: unknown, entry: ExportEntryJson): ExportCase {
  const { doc, frame } = exportSceneOf(json);
  const symbol = /^symbol (\S+)/.exec(entry.mode ?? '')?.[1];
  const item = symbol ? (doc.library ?? []).find((i) => i.name === symbol) : undefined;
  const source = item ? exportSource(doc, item.id, (entry.symbolFrame ?? 1) - 1) : exportSource(doc, null, (entry.currentFrame ?? frame + 1) - 1);
  const include: ExportArea = entry.include === 'Full Document Size' ? 'full' : 'minimum';
  if (entry.dialog === 'Export JPEG') return { source, format: 'jpeg', jpeg: { resolution: entry.dpi, include, quality: entry.quality ?? 50, progressive: !!entry.progressive } };
  const colors = COLORS[entry.colors ?? '24 bit with alpha channel'] ?? 'bit24alpha';
  const filter = (entry.filter ?? 'None').toLowerCase() as PngFilter;
  return { source, format: 'png', png: { resolution: entry.dpi, include, colors, filter, interlaced: !!entry.interlaced, smooth: entry.smooth !== false, dither: !!entry.ditherSolidColors } };
}
