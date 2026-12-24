// O documento aberto de um.fla projetado no formato dos JSON do original, só para os testes
// a Library com o caminho de cada item, as timelines dos símbolos e as instâncias com os campos que o Flush guarda.
import { IDENTITY } from '../affine';
import { colorTransformOf } from '../colorEffect';
import { colorEffectFromRef } from '../colorEffectScenario';
import { filterFromRef } from '../filterScenario';
import type { Doc, GroupElement, Keyframe, LibraryFolder, Timeline } from '../document';
import { videoBox } from '../embeddedVideo';

export interface DomKeyframe {
  readonly start: number; // a partir de 1
  readonly duration: number;
  readonly instances: readonly DomInstance[];
}
export interface DomLayer {
  readonly name: string;
  readonly layerType: string;
  readonly keyframes: readonly DomKeyframe[];
}
export interface DomInstance {
  readonly instanceType: 'symbol' | 'bitmap' | 'embedded video';
  readonly libraryItem: string;
  readonly symbolType?: string;
  readonly element: GroupElement;
}
export interface DomItem {
  readonly name: string;
  readonly itemType: string;
  readonly layers?: readonly DomLayer[];
}

const folderPath = (folders: readonly LibraryFolder[], id: string | undefined): string => {
  const parts: string[] = [];
  for (let at = id ? folders.find((f) => f.id === id) : undefined; at; at = at.folder ? folders.find((f) => f.id === at!.folder) : undefined) parts.unshift(at.name);
  return parts.join('/');
};

const withPath = (folders: readonly LibraryFolder[], folder: string | undefined, name: string): string => {
  const base = folderPath(folders, folder);
  return base ? `${base}/${name}` : name;
};

const SYMBOL_NAMES: Readonly<Record<string, string>> = { movieClip: 'movie clip', button: 'button', graphic: 'graphic' };

function layersOf(doc: Doc, timeline: Timeline): DomLayer[] {
  const symbolPath = new Map((doc.library ?? []).map((s) => [s.id, withPath(doc.libraryFolders ?? [], s.folder, s.name)]));
  const mediaPath = new Map((doc.media ?? []).map((m) => [m.id, withPath(doc.libraryFolders ?? [], m.folder, m.name)]));
  const instancesOf = (k: Keyframe): DomInstance[] =>
    k.elements.flatMap((e): DomInstance[] =>
      e.instance
        ? [{ instanceType: 'symbol', libraryItem: symbolPath.get(e.instance.symbolId) ?? '?', symbolType: SYMBOL_NAMES[e.instance.type], element: e }]
        : e.bitmap
          ? [{ instanceType: 'bitmap', libraryItem: mediaPath.get(e.bitmap.mediaId) ?? '?', element: e }]
          : e.video
            ? [{ instanceType: 'embedded video', libraryItem: mediaPath.get(e.video.mediaId) ?? '?', element: e }]
            : [],
    );
  return timeline.layers.map((l) => ({
    name: l.name,
    layerType: l.layerType,
    keyframes: l.keyframes.map((k) => ({ start: k.start + 1, duration: k.duration, instances: instancesOf(k) })),
  }));
}

/** A Library do documento: pastas, símbolos (com a timeline) e mídias, cada um com o caminho completo no nome. */
export function projectLibrary(doc: Doc): DomItem[] {
  const folders = doc.libraryFolders ?? [];
  return [
    ...folders.map((f): DomItem => ({ name: withPath(folders, f.folder, f.name), itemType: 'folder' })),
    ...(doc.library ?? []).map((s): DomItem => ({ name: withPath(folders, s.folder, s.name), itemType: SYMBOL_NAMES[s.symbolType]!, layers: layersOf(doc, s.timeline) })),
    ...(doc.media ?? []).map((m): DomItem => ({ name: withPath(folders, m.folder, m.name), itemType: m.kind })),
  ];
}

/** As camadas da cena `index`. */
export function projectScene(doc: Doc, index: number): DomLayer[] {
  return layersOf(doc, doc.timelines[index]!);
}

export const matrixOf = (e: GroupElement): readonly [number, number, number, number, number, number] => {
  const m = e.matrix ?? IDENTITY;
  return [m.a, m.b, m.c, m.d, m.tx, m.ty];
};

// ---- O comparador com o JSON do original, para os testes e ----

type Json = Record<string, any>;

const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;
const LOOP: Readonly<Record<string, string>> = { playOnce: 'play once', singleFrame: 'single frame' };

/** O que diverge entre uma instância lida e a do original. */
function instanceDifferences(ours: DomInstance, e: Json, where: string): string[] {
  const out: string[] = [];
  const el = ours.element;
  if (ours.libraryItem !== e.libraryItem) out.push(`${where}: item "${ours.libraryItem}" em vez de "${e.libraryItem}"`);
  if (ours.instanceType !== e.instanceType) out.push(`${where}: ${ours.instanceType} em vez de ${e.instanceType}`);
  const m = matrixOf(el);
  e.matrix.forEach((v: number, i: number) => {
    if (!near(m[i]!, v, i < 4 ? 1 / 65536 + 1e-9 : 0.05 + 1e-9)) out.push(`${where}: matriz[${i}] ${m[i]} em vez de ${v}`);
  });
  if (el.pivot && !el.locked && !near(el.pivot[0], e.transformationPoint[0], 0.075 + 1e-9)) out.push(`${where}: ponto ${JSON.stringify(el.pivot)} em vez de ${JSON.stringify(e.transformationPoint)}`);
  if (el.bitmap) {
    if (e.hPixels !== undefined && el.bitmap.width !== e.hPixels) out.push(`${where}: largura ${el.bitmap.width} em vez de ${e.hPixels}`);
    if (e.vPixels !== undefined && el.bitmap.height !== e.vPixels) out.push(`${where}: altura ${el.bitmap.height} em vez de ${e.vPixels}`);
    return out;
  }
  if (el.video) {
    // A caixa do original é a do vídeo levada pela matriz: [esquerda, cima, largura, altura] em px.
    const box = videoBox(el)!;
    const have = [box.minX, box.minY, box.maxX - box.minX, box.maxY - box.minY];
    if (Array.isArray(e.box)) e.box.forEach((v: number, i: number) => !near(have[i]!, v, 0.06) && out.push(`${where}: caixa[${i}] ${have[i]} em vez de ${v}`));
    if ((el.video.name ?? '') !== (e.name ?? '')) out.push(`${where}: nome "${el.video.name ?? ''}" em vez de "${e.name ?? ''}"`);
    return out;
  }
  const inst = el.instance!;
  if (ours.symbolType !== e.symbolType) out.push(`${where}: tipo ${ours.symbolType} em vez de ${e.symbolType}`);
  const t = colorTransformOf(inst.colorEffect);
  const want = colorTransformOf(colorEffectFromRef(e.colorEffect));
  if (JSON.stringify(t) !== JSON.stringify(want)) out.push(`${where}: Color Effect ${JSON.stringify(t)} em vez de ${JSON.stringify(want)}`);
  if (inst.type === 'graphic') {
    const loop = LOOP[inst.loop ?? ''] ?? 'loop';
    if (loop !== e.loop) out.push(`${where}: Looping ${loop} em vez de ${e.loop}`);
    if ((inst.firstFrame ?? 0) !== e.firstFrame) out.push(`${where}: First ${inst.firstFrame ?? 0} em vez de ${e.firstFrame}`);
  } else {
    if ((inst.blendMode ?? 'normal') !== String(e.blendMode).toLowerCase()) out.push(`${where}: Blending ${inst.blendMode ?? 'normal'} em vez de ${e.blendMode}`);
    const filters = ((e.filters ?? []) as Json[]).map((f) => filterFromRef(f));
    const got = JSON.parse(JSON.stringify(inst.filters ?? [])) as unknown[];
    const wantFilters = JSON.parse(JSON.stringify(filters)) as Json[];
    got.forEach((g, i) => {
      const w = wantFilters[i];
      if (!w) return;
      for (const [k, v] of Object.entries(g as Json)) {
        const x = w[k];
        const same = typeof v === 'number' && typeof x === 'number' ? near(v, x, 0.01) : JSON.stringify(v) === JSON.stringify(x) || (k === 'stops' && Array.isArray(v) && JSON.stringify(v.map((s: Json) => [s.position, s.color])) === JSON.stringify((x as Json[]).map((s) => [s.position, s.color])));
        if (!same) out.push(`${where}: filtro ${i} ${k} ${JSON.stringify(v)} em vez de ${JSON.stringify(x)}`);
      }
    });
    if (got.length !== wantFilters.length) out.push(`${where}: ${got.length} filtros em vez de ${wantFilters.length}`);
    if (inst.type === 'button' && (inst.tracking ?? 'button') !== (e.buttonTracking === 'menu' ? 'menuItem' : e.buttonTracking)) out.push(`${where}: Tracking ${inst.tracking ?? 'button'} em vez de ${e.buttonTracking}`);
  }
  return out;
}

function layerDifferences(ours: readonly DomLayer[], layers: readonly Json[], where: string): string[] {
  const out: string[] = [];
  if (ours.length !== layers.length) return [`${where}: ${ours.length} camadas em vez de ${layers.length}`];
  layers.forEach((l, li) => {
    const o = ours[li]!;
    if (o.name !== l.name) out.push(`${where} camada ${li}: nome "${o.name}" em vez de "${l.name}"`);
    if (l.layerType === 'folder') return;
    const keys = l.keyframes as Json[];
    if (o.keyframes.length !== keys.length) {
      out.push(`${where} camada ${li}: ${o.keyframes.length} keyframes em vez de ${keys.length}`);
      return;
    }
    keys.forEach((k, ki) => {
      const ok = o.keyframes[ki]!;
      if (ok.start !== k.start || ok.duration !== k.duration) out.push(`${where} camada ${li} keyframe ${ki}: ${ok.start}+${ok.duration} em vez de ${k.start}+${k.duration}`);
      const want = (k.elements as Json[]).filter((e) => e.type === 'instance');
      if (ok.instances.length !== want.length) {
        out.push(`${where} camada ${li} quadro ${k.start}: ${ok.instances.length} instâncias em vez de ${want.length}`);
        return;
      }
      want.forEach((e, ei) => out.push(...instanceDifferences(ok.instances[ei]!, e, `${where} camada ${li} quadro ${k.start} #${ei}`)));
    });
  });
  return out;
}

/** O que diverge entre o documento aberto e o JSON do original: Library (nomes, tipos, pastas, timelines), camadas, keyframes e instâncias das cenas (usam o mesmo). */
export function symbolDomDifferences(doc: Doc, json: unknown, where: string): string[] {
  const out: string[] = [];
  const dom = json as Json;
  const library = projectLibrary(doc);
  const want = (dom.library as Json[]).map((i) => ({ name: i.name as string, itemType: i.itemType as string }));
  const have = library.map((i) => ({ name: i.name, itemType: i.itemType }));
  const key = (i: { name: string; itemType: string }) => `${i.itemType}:${i.name}`;
  const haveKeys = have.map(key).sort();
  const wantKeys = want.map(key).sort();
  if (JSON.stringify(haveKeys) !== JSON.stringify(wantKeys)) out.push(`${where}: Library ${JSON.stringify(haveKeys)} em vez de ${JSON.stringify(wantKeys)}`);
  for (const item of dom.library as Json[]) {
    if (!item.timeline) continue;
    const ours = library.find((i) => i.name === item.name && i.layers)!;
    out.push(...layerDifferences(ours.layers!, item.timeline.layers, `${where} símbolo "${item.name}"`));
  }
  (dom.scenes as Json[]).forEach((s, i) => out.push(...layerDifferences(projectScene(doc, i), s.layers, `${where} cena ${i}`)));
  return out;
}
