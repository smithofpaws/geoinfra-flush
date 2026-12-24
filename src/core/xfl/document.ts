// O DOMDocument.xml como FlaTree: documento, cenas, camadas, keyframes e as formas deles. A árvore é a mesma que o leitor do original produz, e o resto do caminho
// (documentFromFlaTree, omittedCounts, checkDocument) é o do .fla. Regras como no original.
import { canonicalColor, opaqueColor } from '../color';
import type { FrameLabelType, LayerHeight } from '../document';
import { FRAME_RATE_RANGE, STAGE_SIZE_RANGE } from '../documentProperties';
import type { FlaElement } from '../fla/elements';
import type { OmittedCounts, OmittedKind } from '../fla/omitted';
import type { FlaKeyframe, FlaLayer } from '../fla/page';
import type { FlaPage } from '../fla/page';
import type { FlaScene, FlaTree } from '../fla/tree';
import { decodeXmlBytes, parseXml, textOf, XML_LIMITS, type XmlElement } from '../xml';
import { attr, boolAttr, clamp, intAttr, kid, kids, numAttr } from './dom';
import { xflElements, type XflExtraKind } from './elements';
import { readXflLibrary, type XflItems } from './library';
import { xflJpegQuality } from './media';
import { xflTween } from './tweens';

export interface XflRead {
  readonly tree: FlaTree;
  readonly extra: OmittedCounts;
  /** A Quality do `PublishSettings.xml` (a do documento, que o item Photo sem qualidade própria usa); null = ausente, inválida ou fora de 0 a 100. */
  readonly jpegQuality: number | null;
}

/** O que impede de abrir o documento por inteiro (duração fora de 1..65535): vira "Failed to open document.". */
export class XflDocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XflDocumentError';
  }
}

const DEFAULT_COLOR = '#4f4fff';
const MAX_DURATION = 65535;
const LAYER_TYPES: Readonly<Record<string, number>> = { normal: 0, guide: 1, folder: 3, mask: 4 };
const LABEL_TYPES: readonly FrameLabelType[] = ['name', 'comment', 'anchor'];
const colorOf = (text: string | undefined, fallback: string): string => (text !== undefined && canonicalColor(text) ? opaqueColor(canonicalColor(text)!) : fallback);
const toTwip = (px: number): number => Math.round(px * 20) / 20;

const EMPTY_KEYFRAME: FlaKeyframe = { start: 0, duration: 1, label: null, tween: 'none', script: '', sound: false, elements: [], tweenFields: null, hints: [] };

function frameOf(el: XmlElement, start: number, count: (kind: XflExtraKind, n?: number) => void, items?: XflItems): FlaKeyframe {
  const duration = attr(el, 'duration') === undefined ? 1 : intAttr(el, 'duration');
  if (duration === undefined || duration < 1 || duration > MAX_DURATION) throw new XflDocumentError(`Duração ${attr(el, 'duration')} fora de 1 a ${MAX_DURATION}`);
  const name = attr(el, 'name');
  const labelType = attr(el, 'labelType');
  const scriptEl = kid(kid(el, 'Actionscript'), 'script');
  const script = scriptEl ? textOf(scriptEl) : '';
  const elements: FlaElement[] = xflElements(kid(el, 'elements'), count, items);
  const { tween, tweenFields, hints } = xflTween(el, count);
  return {
    start,
    duration,
    label: name !== undefined && name !== '' ? { name, type: LABEL_TYPES.find((t) => t === labelType) ?? 'name' } : null,
    tween,
    script: script.trim() === '' ? '' : script,
    sound: attr(el, 'soundName') !== undefined,
    elements,
    tweenFields,
    hints,
  };
}

function layerOf(el: XmlElement, index: number, typeCodes: number[], count: (kind: XflExtraKind, n?: number) => void, items?: XflItems): FlaLayer {
  const type = attr(el, 'layerType');
  const typeCode = type === undefined ? 0 : (LAYER_TYPES[type] ?? -1);
  if (typeCode < 0) count('laterFeature');
  const code = Math.max(0, typeCode);
  typeCodes[index] = code;
  const keyframes: FlaKeyframe[] = [];
  let start = 0;
  for (const frame of kids(kid(el, 'frames'), 'DOMFrame')) {
    const k = frameOf(frame, start, count, items);
    keyframes.push(k);
    start += k.duration;
  }
  const mother = intAttr(el, 'parentLayerIndex');
  const parent = mother !== undefined && mother >= 0 && mother < index && [1, 3, 4].includes(typeCodes[mother] ?? 0) ? mother : null;
  const multiplier = intAttr(el, 'heightMultiplier');
  return {
    name: attr(el, 'name') ?? '',
    typeCode: code,
    parent,
    current: boolAttr(el, 'current', false),
    visible: boolAttr(el, 'visible', true),
    locked: boolAttr(el, 'locked', false),
    outline: boolAttr(el, 'outline', false),
    color: colorOf(attr(el, 'color'), DEFAULT_COLOR),
    height: (multiplier === 2 ? 200 : multiplier === 3 ? 300 : 100) satisfies LayerHeight,
    keyframes,
    // Pasta de camadas fechada: `open="false"`; sem o atributo, aberta.
    ...(code === 3 && attr(el, 'open')?.trim().toLowerCase() === 'false' ? { expanded: false as const } : {}),
  };
}

/**
 * O sucessor aceita filha longe da mãe (guiada com camadas no meio); o modelo exige as filhas em bloco logo abaixo dela e só mascaradas dentro da máscara e só
 * guiadas dentro da guia (`checkLayerTree`). A filha que não cabe fica sem mãe, no nível de cima.
 */
function inBlocks(layers: readonly FlaLayer[]): FlaLayer[] {
  let chain: number[] = [];
  return layers.map((l, i) => {
    let parent = l.parent;
    if (parent !== null) {
      const at = chain.indexOf(parent);
      const mother = layers[parent]!;
      if (at < 0 || ((mother.typeCode === 1 || mother.typeCode === 4) && l.typeCode !== 0)) parent = null;
      else chain = chain.slice(0, at + 1);
    }
    if (parent === null) chain = [];
    if (l.typeCode === 1 || l.typeCode === 3 || l.typeCode === 4) chain.push(i);
    return parent === l.parent ? l : { ...l, parent };
  });
}

/** Um DOMTimeline (cena ou símbolo) como FlaPage; `items` ausente = instâncias contadas. */
function pageOf(el: XmlElement | undefined, count: (kind: XflExtraKind, n?: number) => void, items?: XflItems): FlaPage {
  const typeCodes: number[] = [];
  const layers = inBlocks(kids(kid(el, 'layers'), 'DOMLayer').map((l, i) => layerOf(l, i, typeCodes, count, items)));
  // A pasta não tem quadros no arquivo e a Timeline a mostra com o comprimento da cena (o do `.fla` do original é o da camada mais longa).
  const span = Math.max(1, ...layers.filter((l) => l.typeCode !== 3).map((l) => l.keyframes.reduce((n, k) => n + k.duration, 0)));
  const withFolders = layers.map((l) => (l.typeCode === 3 && l.keyframes.length === 0 ? { ...l, keyframes: [{ ...EMPTY_KEYFRAME, duration: span }] } : l));
  // Sem camada nenhuma a cena fica com uma vazia (o documento do Flush não tem linha do tempo sem camada).
  const filled: FlaLayer[] =
    layers.length > 0
      ? withFolders
      : [{ name: 'Layer 1', typeCode: 0, parent: null, current: false, visible: true, locked: false, outline: false, color: DEFAULT_COLOR, height: 100, keyframes: [EMPTY_KEYFRAME] }];
  return {
    layers: filled,
    currentFrame: Math.max(0, intAttr(el, 'currentFrame') ?? 0),
    nextLayerNumber: 1,
    nextFolderNumber: 1,
    resynced: 0,
    guides: [],
  };
}

function sceneOf(el: XmlElement | undefined, index: number, count: (kind: XflExtraKind, n?: number) => void, items?: XflItems): FlaScene {
  return { ...pageOf(el, count, items), name: attr(el, 'name') ?? `Scene ${index + 1}`, stream: `DOMTimeline ${index}` };
}

/** A Quality do `PublishSettings.xml` da raiz; arquivo ausente ou XML inválido = null. */
function publishQuality(file: ((name: string) => Uint8Array | null) | undefined): number | null {
  const bytes = file ? file('PublishSettings.xml') : null;
  if (!bytes) return null;
  const text = decodeXmlBytes(bytes);
  const xml = text.ok ? parseXml(text.text, XML_LIMITS) : null;
  return xml && xml.ok ? xflJpegQuality(xml.root) : null;
}

/** `root` = o elemento raiz do DOMDocument.xml já conferido (nome local DOMDocument). Lança XflDocumentError (duração inválida). */
export function readXflDocument(root: XmlElement, file?: (name: string) => Uint8Array | null): XflRead {
  const counts: Partial<Record<OmittedKind, number>> = {};
  const count = (kind: XflExtraKind, n = 1): void => {
    if (n > 0) counts[kind] = (counts[kind] ?? 0) + n;
  };
  const width = toTwip(numAttr(root, 'width', 550));
  const height = toTwip(numAttr(root, 'height', 400));
  const rate = numAttr(root, 'frameRate', 24);
  const stage = (v: number): number => clamp(v, STAGE_SIZE_RANGE.min, STAGE_SIZE_RANGE.max);
  if (stage(width) !== width || stage(height) !== height) count('stageClamped');
  const frameRate = clamp(rate, FRAME_RATE_RANGE.min, FRAME_RATE_RANGE.max);
  if (frameRate !== rate) count('frameRateClamped');
  // A Library antes das cenas: as instâncias citam os itens pelo índice. `<media>`: os bitmaps são lidos; som, vídeo e o que não se conhece contam `libraryItem`.
  const { library, items } = readXflLibrary(root, file ?? null, (timeline, itemIndex) => pageOf(timeline, count, itemIndex), count);
  const scenes = kids(kid(root, 'timelines'), 'DOMTimeline').map((t, i) => sceneOf(t, i, count, items));
  const tree: FlaTree = {
    document: { width: stage(width), height: stage(height), frameRate, backgroundColor: colorOf(attr(root, 'backgroundColor'), '#ffffff') },
    view: { rulers: false, soundsMuted: false, guides: null, grid: null, snapAlign: null },
    scenesState: { current: null, next: null },
    actionScript: null, publishSound: null,
    scenes: scenes.length > 0 ? scenes : [sceneOf(undefined, 0, count, items)],
    symbols: library.symbols,
    screenPages: [],
    media: library.media,
    folders: library.folders,
    fonts: library.fonts,
    unreadable: [],
    orphans: [],
  };
  return { tree, extra: counts, jpegQuality: publishQuality(file) };
}
