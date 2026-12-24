// A árvore do .fla no modelo do Flush: cenas, camadas, pastas e keyframes, mais a vista de abertura. Saiu de import.ts sem mudar regra: o
// leitor do XFL monta a mesma FlaTree e passa por aqui, e o import.ts do .fla despacha para o do XFL sem import circular.
import type { Doc, Keyframe, Layer, LayerType, Timeline } from '../document';
import { timelineFrameCount, withFrameSound, withTweenPart } from '../document';
import { FACTORY_SNAP_ALIGN_SETTINGS, sameSnapAlignSettings } from '../editSnapping';
import { FACTORY_GRID_SETTINGS, sameGridSettings } from '../grid';
import { FACTORY_GUIDE_SETTINGS, sameGuideSettings } from '../guides';
import { layerCounters } from '../layers';
import { FACTORY_PUBLISH, setPublishSettings } from '../publish';
import { publishSoundFromFla } from '../publishSound';
import { derivedNextSceneNumber } from '../scenes';
import { resolveInstances } from '../symbol';
import { type FlaRefs, frameSoundFromFla, keyframeTweenFromFla, libraryFromFla } from './libraryItems';
import type { FlaKeyframe, FlaLayer, FlaPage } from './page';
import { frameContentFromFla } from './shapes';
import { screensFromFlaTree } from './screens';
import type { FlaTree } from './tree';

/** Onde a edição começa: a cena atual do arquivo, a camada atual dela (de cima para baixo) e o quadro atual dela, preso à linha do tempo. */
export interface FlaOpenView {
  /** A cena atual do arquivo (0 se ele não diz: um arquivo real do acervo e os arquivos sem o campo abrem na primeira). */
  readonly scene: number;
  /** A camada atual da cena `scene`. */
  readonly layer: number;
  /** O quadro atual da cena `scene`, preso à linha do tempo dela. */
  readonly frame: number;
  /** A camada e o quadro atuais de cada cena (viram a memória inicial das outras cenas). */
  readonly sceneViews: readonly { readonly layer: number; readonly frame: number }[];
}

function keyframeOf(k: FlaKeyframe, refs: FlaRefs): Keyframe {
  const { shape, elements } = frameContentFromFla(k.elements, refs);
  const { hints, ...part } = keyframeTweenFromFla(k);
  const base: Keyframe = { start: k.start, duration: k.duration, tween: 'none', shape, elements: [...elements], ...(k.label ? { label: k.label } : {}) };
  const tweened = withFrameSound(withTweenPart(base, part), frameSoundFromFla(k.soundRecord, refs));
  return hints ? { ...tweened, hints } : tweened;
}

/** O tipo do original sai do par tipo + mãe: mascarada = tipo 0 com mãe máscara; guiada = tipo 0 com mãe guia. */
function layerTypeOf(layer: FlaLayer, mother: FlaLayer | null): LayerType {
  switch (layer.typeCode) {
    case 3:
      return 'folder';
    case 4:
      return 'mask';
    case 1:
      return 'guide';
    default:
      return mother?.typeCode === 4 ? 'masked' : mother?.typeCode === 1 ? 'guided' : 'normal';
  }
}

function timelineOf(scene: FlaPage, name: string, nextId: () => string, refs: FlaRefs): Timeline {
  const ids = scene.layers.map(nextId);
  const layers: Layer[] = scene.layers.map((l, i) => {
    const folder = l.typeCode === 3;
    const mother = l.parent === null ? null : (scene.layers[l.parent] ?? null);
    const span = l.keyframes.reduce((sum, k) => sum + k.duration, 0);
    return {
      id: ids[i]!,
      name: l.name,
      layerType: layerTypeOf(l, mother),
      parentId: l.parent === null ? null : (ids[l.parent] ?? null),
      expanded: l.expanded ?? true,
      height: l.height,
      visible: l.visible,
      locked: l.locked,
      outline: l.outline,
      outlineColor: l.color,
      ...(folder ? { folderSpan: Math.max(1, span) } : {}),
      keyframes: folder ? [] : l.keyframes.map((k) => keyframeOf(k, refs)),
    };
  });
  const bare: Timeline = { name, layers, ...(scene.guides.length ? { guides: scene.guides } : {}) };
  const derived = layerCounters(bare);
  const counters = {
    layers: Math.max(scene.nextLayerNumber - 1, derived.layers),
    folders: Math.max(scene.nextFolderNumber - 1, derived.folders),
    created: derived.created,
  };
  counters.created = Math.max(derived.created, counters.layers + counters.folders);
  return { ...bare, counters };
}

/** O documento da árvore SEM resolver as instâncias (o conteúdo delas fica vazio); o view é o mesmo. O XFL confere ciclo e profundidade antes de resolver. */
export function unresolvedDocumentFromFlaTree(tree: FlaTree, fileName: string): { readonly doc: Doc; readonly view: FlaOpenView } {
  let n = 0;
  const nextId = () => `layer-${++n}`;
  // A Library primeiro: as instâncias das cenas e dos símbolos citam os símbolos e as mídias pelo número da stream.
  const lib = libraryFromFla(tree, (page, name, refs) => timelineOf(page, name, nextId, refs));
  // O arquivo de telas guarda a raiz como a tela atual; as outras telas ficam em `screens` com a timeline delas. As outras cenas ficam de fora.
  const screens = screensFromFlaTree(tree, (page, name) => timelineOf(page, name, nextId, lib.refs));
  const doc: Doc = {
    name: fileName,
    width: tree.document.width,
    height: tree.document.height,
    frameRate: tree.document.frameRate,
    backgroundColor: tree.document.backgroundColor,
    timelines: screens ? [screens.root] : tree.scenes.map((s) => timelineOf(s, s.name, nextId, lib.refs)),
    ...(lib.library.length > 0 ? { library: lib.library } : {}),
    ...(lib.libraryFolders.length > 0 ? { libraryFolders: lib.libraryFolders } : {}),
    ...(lib.media.length > 0 ? { media: lib.media } : {}),
    ...(screens ? { screens: { sceneName: screens.sceneName, screens: screens.screens } } : {}),
    ...(tree.view.rulers ? { rulers: true as const } : {}),
    ...(tree.view.soundsMuted ? { soundsMuted: true as const } : {}),
    ...(tree.view.guides && !sameGuideSettings(tree.view.guides, FACTORY_GUIDE_SETTINGS) ? { guideSettings: tree.view.guides } : {}),
    ...(tree.view.grid && !sameGridSettings(tree.view.grid, FACTORY_GRID_SETTINGS) ? { gridSettings: tree.view.grid } : {}),
    ...(tree.view.snapAlign && !sameSnapAlignSettings(tree.view.snapAlign, FACTORY_SNAP_ALIGN_SETTINGS) ? { snapAlignSettings: tree.view.snapAlign } : {}),
  };
  // Cada cena guarda a camada e o quadro atuais dela; o arquivo diz qual cena estava atual.
  const sceneViews = tree.scenes.map((scene, i) => {
    const t = doc.timelines[i];
    const last = t ? Math.max(0, timelineFrameCount(t) - 1) : 0;
    return { layer: Math.max(0, scene.layers.findIndex((l) => l.current)), frame: Math.max(0, Math.min(scene.currentFrame ?? 0, last)) };
  });
  const scene = screens ? 0 : (tree.scenesState.current ?? 0);
  const next = tree.scenesState.next;
  if (!screens && next !== null && next !== derivedNextSceneNumber(doc)) doc.nextSceneNumber = next;
  // A versão de ActionScript do arquivo (1.0 e 2.0) decide, por exemplo, se o Variable do texto é editável; 3.0 é a fábrica.
  const script = tree.actionScript;
  const codes = tree.publishSound;
  // Igual à fábrica não cria a chave no documento.
  const withScript = setPublishSettings(doc, {
    ...FACTORY_PUBLISH,
    script: script ?? 3,
    ...(codes ? { audioStream: publishSoundFromFla('stream', codes.stream), audioEvent: publishSoundFromFla('event', codes.event), overrideSounds: codes.override } : {}),
  });
  if (screens) return { doc: withScript, view: { scene: 0, layer: screens.view.layer, frame: screens.view.frame, sceneViews: [screens.view] } };
  return { doc: withScript, view: { scene, layer: sceneViews[scene]?.layer ?? 0, frame: sceneViews[scene]?.frame ?? 0, sceneViews } };
}

/** = resolveInstances(unresolvedDocumentFromFlaTree(...).doc). O conteúdo das instâncias vem do símbolo e o tamanho dos bitmaps da mídia; símbolo dentro de si mesmo lança (arquivo estragado). */
export function documentFromFlaTree(tree: FlaTree, fileName: string): { readonly doc: Doc; readonly view: FlaOpenView } {
  const { doc, view } = unresolvedDocumentFromFlaTree(tree, fileName);
  return { doc: resolveInstances(doc), view };
}
