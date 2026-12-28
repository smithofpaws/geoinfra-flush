// O que ficou de fora ao abrir um .fla: contagem por tipo e o texto do aviso.
import type { XflExtraKind } from '../xfl/elements';
import { videoStreamInfo } from '../embeddedVideo';
import { videoProblem } from '../videoFrames';
import type { FlaElement } from './elements';
import { NO_PRIMITIVES, type PrimitiveCounts } from './primitives';
import { primitiveFromFla } from './shapes';
import type { FlaTree } from './tree';
import { IDENTITY } from '../affine';
import { APP_NAME } from '../packaging';

export type OmittedKind =
  | 'script'
  | 'otherTween'
  | 'sound'
  // O clipe compilado (componente de antes do CS3) é ActionScript: um por item da Library.
  | 'compiledClip'
  // O vídeo embutido sem imagem (um por item da Library, pelo motivo): a caixa aparece no palco; o de cabeçalho ilegível fica na Library sem imagem.
  | 'videoCodec'
  | 'videoNoPicture'
  | 'videoTooLarge'
  | 'unreadableVideo'
  | 'instanceName'
  | 'missingItem'
  | 'unreadableSymbol'
  | 'unreadableMedia'
  | 'unreadable'
  // As cenas de um documento de telas além da primeira (o leitor fica com as telas).
  | 'screenScenes'
  // Só o que o gravador tira (nenhum leitor os produz): não entram nos GROUPS do aviso de abrir.
  | 'blendMode'
  | 'cacheAsBitmap'
  | 'customEase'
  | 'shapeHint'
  // A hachura (função do Flush) vira formas na gravação: o gravador conta o que converteu e o que ficou acima do teto de densidade.
  | 'hatchFill'
  | 'hatchTween'
  | 'hatchDense'
  // O que só o XFL traz (os  leem instâncias, bitmaps, texto, filtros, tweens e a Library e tiram os seus daqui).
  | XflExtraKind;

export type OmittedCounts = Readonly<Partial<Record<OmittedKind, number>>>;

/** A soma das duas contagens, tipo a tipo. */
export function addOmitted(a: OmittedCounts, b: OmittedCounts): OmittedCounts {
  const sum: Partial<Record<OmittedKind, number>> = { ...a };
  for (const kind of Object.keys(b) as OmittedKind[]) sum[kind] = (sum[kind] ?? 0) + (b[kind] ?? 0);
  return sum;
}

interface Known {
  readonly symbols: ReadonlySet<number>;
  readonly bitmaps: ReadonlySet<number>;
  /** Os `n` dos itens de vídeo (o item existe mesmo com a stream ilegível). */
  readonly videos: ReadonlySet<number>;
  /** Streams `M n` que o Contents não lista; a instância que as cita abre sem aviso (e sem item). */
  readonly orphanMedia: ReadonlySet<number>;
}

/** Os `n` das streams `M n` órfãs (tree.orphans, nome "M <n> <...>"); `undefined` (árvores de teste antigas) = nenhuma. */
export function orphanMediaNumbers(orphans: readonly string[] | undefined): ReadonlySet<number> {
  const out = new Set<number>();
  for (const name of orphans ?? []) {
    const m = /^M (\d+)(?: |$)/.exec(name);
    if (m) out.add(Number(m[1]));
  }
  return out;
}

/**
 * Os elementos contam pelo que o Flush não guarda: nome de instância (ActionScript); instância ou
 * bitmap que cita um item que não está na Library conta como item ausente. Forma solta, grupo, Drawing Object, primitivo (vira Drawing Object), instância e bitmap são
 * importados e não contam.
 */
function countElements(elements: readonly FlaElement[], known: Known, add: (kind: OmittedKind) => void): void {
  for (const el of elements) {
    switch (el.kind) {
      case 'graphic':
      case 'movieClip':
      case 'button':
        if (!known.symbols.has(el.libraryItem)) add('missingItem');
        else if (el.name) add('instanceName');
        break;
      case 'bitmap':
        if (!known.bitmaps.has(el.media) && !known.orphanMedia.has(el.media)) add('missingItem');
        break;
      case 'video':
        if (!known.videos.has(el.media) && !known.orphanMedia.has(el.media)) add('missingItem');
        break;
      case 'group':
      case 'drawingObject':
        countElements(el.children, known, add);
        break;
      default:
        break;
    }
  }
}

function countPrimitives(elements: readonly FlaElement[], out: { rectangle: number; oval: number }): void {
  for (const el of elements) {
    if (el.kind === 'rectanglePrimitive' || el.kind === 'ovalPrimitive') {
      if (primitiveFromFla(el, IDENTITY) !== null) out[el.kind === 'rectanglePrimitive' ? 'rectangle' : 'oval']++;
    } else if (el.kind === 'group' || el.kind === 'drawingObject') countPrimitives(el.children, out);
  }
}

/** Os primitivos de cenas e símbolos legíveis (dentro de grupos também; keyframe não lido fica de fora) que viram Drawing Object (primitiveFromFla(el, IDENTITY) !== null), por tipo. */
export function primitiveCounts(tree: FlaTree): PrimitiveCounts {
  const out = { rectangle: 0, oval: 0 };
  for (const page of [...tree.scenes, ...tree.symbols.filter((s) => s.ok)]) {
    for (const layer of page.layers) for (const k of layer.keyframes) if (k.elements) countPrimitives(k.elements, out);
  }
  return out.rectangle === 0 && out.oval === 0 ? NO_PRIMITIVES : out;
}

/** Conta nas cenas e nos símbolos: elementos, keyframes com script, som, tween de outro tipo ou ressincronizados; e as streams S e M que não abriram. */
export function omittedCounts(tree: FlaTree): OmittedCounts {
  const counts: Partial<Record<OmittedKind, number>> = {};
  const add = (kind: OmittedKind, n = 1) => {
    if (n > 0) counts[kind] = (counts[kind] ?? 0) + n;
  };
  const sounds = new Set(tree.media.filter((m) => m.entry.info?.kind === 'sound').map((m) => m.entry.n));
  const known: Known = {
    symbols: new Set(tree.symbols.map((s) => s.entry.n)),
    bitmaps: new Set(tree.media.filter((m) => m.bitmap).map((m) => m.entry.n)),
    videos: new Set(tree.media.filter((m) => m.entry.info?.kind === 'video').map((m) => m.entry.n)),
    orphanMedia: orphanMediaNumbers(tree.orphans),
  };
  // As páginas das telas também (o conteúdo de cada tela é lido como o de um símbolo).
  const pages = [...tree.scenes, ...tree.symbols.filter((s) => s.ok), ...(tree.screenPages ?? []).filter((s) => s.ok)];
  for (const page of pages) {
    for (const layer of page.layers) {
      for (const k of layer.keyframes) {
        if (k.elements === null) add('unreadable');
        else countElements(k.elements, known, add);
        if (k.script !== '') add('script');
        // O som decodificado (registro lido) entra no documento e não conta; só o não lido (keyframe ressincronizado) fica no aviso.
        if (k.sound && !k.soundRecord) add('sound');
        else if (k.soundRecord && k.soundRecord.media !== 0 && !sounds.has(k.soundRecord.media) && !known.orphanMedia.has(k.soundRecord.media)) add('missingItem');
        if (k.tween === 'other') add('otherTween');
      }
    }
  }
  add('compiledClip', tree.compiledClips ?? 0);
  const videoItems = tree.media.filter((m) => m.entry.info?.kind === 'video');
  const problems = videoItems.map((m) => videoProblem(m.video ?? new Uint8Array(0)));
  add('videoCodec', problems.filter((p) => p === 'codec').length);
  add('videoNoPicture', problems.filter((p) => p === 'noPicture').length);
  add('videoTooLarge', problems.filter((p) => p === 'tooLarge').length);
  add('unreadableVideo', videoItems.filter((m) => videoStreamInfo(m.video ?? new Uint8Array(0)) === null).length);
  const listed = new Set(tree.symbols.map((s) => s.entry.stream));
  add('unreadableSymbol', tree.symbols.filter((s) => !s.ok).length + tree.unreadable.filter((u) => u.kind === 'symbol' && !listed.has(u.stream)).length);
  add('unreadableMedia', tree.unreadable.filter((u) => u.kind === 'media').length);
  // Documento de telas com mais de uma cena (o original não cria isso pelo Insert): o leitor fica com as telas e descarta as outras cenas.
  if (isScreensTree(tree)) add('screenScenes', tree.scenes.length - 1);
  return counts;
}

/** A primeira cena guarda a raiz de um documento de telas: um elemento `screen` em algum quadro dela. */
export function isScreensTree(tree: FlaTree): boolean {
  return (tree.scenes[0]?.layers ?? []).some((l) => l.keyframes.some((k) => (k.elements ?? []).some((e) => e.kind === 'screen')));
}

export interface OmittedNotice {
  readonly text: string;
  readonly groups: readonly { readonly heading: string; readonly items: readonly string[] }[];
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Texto de cada tipo: singular e plural. */
const PHRASES: Readonly<Record<OmittedKind, (n: number) => string>> = {
  script: (n) => `ActionScript in ${plural(n, 'frame', 'frames')}`,
  otherTween: (n) => plural(n, 'tween of another kind', 'tweens of another kind'),
  sound: (n) => (n === 1 ? 'sound in 1 frame' : `sounds in ${n} frames`),
  instanceName: (n) => plural(n, 'instance name', 'instance names'),
  missingItem: (n) => `${plural(n, 'instance', 'instances')} of items missing from the Library`,
  compiledClip: (n) => plural(n, 'compiled clip', 'compiled clips'),
  videoCodec: (n) => plural(n, 'embedded video in a codec that is not decoded (shown as an empty box)', 'embedded videos in a codec that is not decoded (shown as empty boxes)'),
  videoNoPicture: (n) => plural(n, 'embedded video without any picture (shown as an empty box)', 'embedded videos without any picture (shown as empty boxes)'),
  videoTooLarge: (n) => plural(n, 'embedded video too large to decode (shown as an empty box)', 'embedded videos too large to decode (shown as empty boxes)'),
  unreadableVideo: (n) => plural(n, 'embedded video whose data could not be read', 'embedded videos whose data could not be read'),
  unreadableSymbol: (n) => plural(n, 'symbol that could not be read', 'symbols that could not be read'),
  unreadableMedia: (n) => plural(n, 'bitmap or sound that could not be read', 'bitmaps or sounds that could not be read'),
  unreadable: (n) => `the content of ${plural(n, 'frame', 'frames')}`,
  screenScenes: (n) => plural(n, 'scene of a screens document', 'scenes of a screens document'),
  variableWidth: (n) => (n === 1 ? '1 stroke of variable width, drawn at its base width' : `${n} strokes of variable width, drawn at their base width`),
  laterFeature: (n) => plural(n, 'item from a later version', 'items from a later version'),
  stageClamped: () => 'the stage size, limited to 1 to 2880 pixels',
  frameRateClamped: () => 'the frame rate, limited to 0.01 to 120 fps',
  instance: (n) => plural(n, 'symbol instance', 'symbol instances'),
  bitmap: (n) => plural(n, 'bitmap', 'bitmaps'),
  text: (n) => plural(n, 'text field', 'text fields'),
  tween: (n) => plural(n, 'tween', 'tweens'),
  filters: (n) => `filters on ${plural(n, 'item', 'items')}`,
  libraryItem: (n) => plural(n, 'Library item', 'Library items'),
  bitmapFill: (n) => plural(n, 'bitmap fill', 'bitmap fills'),
  edgeNotation: (n) => plural(n, 'shape edge in an unknown notation', 'shape edges in an unknown notation'),
  blendMode: (n) => `blend mode on ${plural(n, 'item', 'items')}`,
  cacheAsBitmap: (n) => `Cache as bitmap on ${plural(n, 'item', 'items')}`,
  customEase: (n) => `custom ease on ${plural(n, 'tween', 'tweens')}`,
  shapeHint: (n) => plural(n, 'shape hint', 'shape hints'),
  hatchFill: (n) => plural(n, 'hatch fill', 'hatch fills'),
  hatchTween: (n) => `${plural(n, 'shape tween', 'shape tweens')} with a hatch fill, as one keyframe per frame`,
  hatchDense: (n) => `${plural(n, 'hatch fill', 'hatch fills')} with too many tiles`,
};

/** O texto de cada tipo, para o aviso de gravar. */
export const omittedPhrase = (kind: OmittedKind, n: number): string => PHRASES[kind](n);

const GROUPS: readonly { readonly heading: string; readonly kinds: readonly OmittedKind[] }[] = [
  { heading: `Not supported by ${APP_NAME}:`, kinds: ['script', 'otherTween', 'sound', 'instanceName', 'compiledClip', 'videoCodec', 'videoNoPicture', 'videoTooLarge', 'screenScenes', 'variableWidth', 'laterFeature', 'stageClamped', 'frameRateClamped'] },
  { heading: 'Could not be read:', kinds: ['missingItem', 'unreadableSymbol', 'unreadableMedia', 'unreadableVideo', 'unreadable', 'instance', 'bitmap', 'text', 'tween', 'filters', 'libraryItem', 'bitmapFill', 'edgeNotation'] },
];

/** null = nada ficou de fora (b-empty). Grupos vazios não aparecem. */
export function omittedNotice(fileName: string, counts: OmittedCounts): OmittedNotice | null {
  const groups = GROUPS.map(({ heading, kinds }) => ({
    heading,
    items: kinds.filter((k) => (counts[k] ?? 0) > 0).map((k) => PHRASES[k](counts[k]!)),
  })).filter((g) => g.items.length > 0);
  if (groups.length === 0) return null;
  return { text: `"${fileName}" was opened without some of its content.`, groups };
}
