// O registro CPicScreen do .fla: uma tela de Slide Presentation ou de Form Application na timeline da mãe. Segue o de um Movie Clip (matriz,
// looping, efeito de cor, página do símbolo, bloco 0x08, script, nome da instância), com a lista de parâmetros de componente no lugar dos 22 bytes e o nome da
// tela no fim. A matriz já está no ponto de registro da tela. Ler VALIDA: forma fora do que foi visto é FlaReadError.
import type { Matrix } from '../affine';
import type { Screen, ScreenParam, ScreenType, Timeline } from '../document';
import { MAX_SCREEN_DEPTH, withScreenHidden } from '../screenTree';
import { ArchiveReader, FlaReadError } from './archive';
import { flaMatrix } from './matrices';
import { type FlaElement, readSymbolPart, skipInstanceBlock } from './elements';
import { SCREEN_PARAM_RECORD, SWF_RECORD } from './recordVersions';
import type { FlaLayer, FlaPage } from './page';
import type { FlaTree } from './tree';

export interface FlaScreenRecord {
  readonly matrix: Matrix;
  /** O número da página `S n` da tela. */
  readonly page: number;
  readonly instanceName: string;
  readonly params: readonly ScreenParam[];
  readonly componentXml: string;
  /** A marca Hide Screen. */
  readonly hidden: boolean;
  readonly script: string;
  /** O nome que fecha o registro. */
  readonly name: string;
}

/** Quantos parâmetros cabem: o original grava 5 (Slide) ou 3 (Form); um teto largo protege a leitura de um arquivo estragado. */
const MAX_PARAMS = 64;

/** Um parâmetro: versão 3, nome, versão 8, tipo (u16), quantidade de valores, índice escolhido, 4 bytes, os valores (texto e tipo), 4 bytes, o nome de novo, 17 bytes (um byte e um GUID), a categoria e 4 bytes. */
function readParam(r: ArchiveReader): ScreenParam {
  r.expect(0x03);
  const name = r.cstring();
  const record = SCREEN_PARAM_RECORD[r.version('parâmetro de componente', Object.keys(SCREEN_PARAM_RECORD).map(Number))]!;
  const type = r.u16();
  const at = r.pos;
  const count = r.u32();
  if (count > MAX_PARAMS) throw new FlaReadError(`Parâmetro "${name}" com ${count} valores`, at);
  const listIndex = r.u32();
  r.skip(4);
  const values: string[] = [];
  for (let i = 0; i < count; i++) {
    values.push(r.cstring());
    if (record.valueType) r.u16();
  }
  r.skip(record.afterValues);
  r.cstring();
  r.skip(17);
  r.cstring();
  r.skip(4);
  const valueType = PARAM_TYPES[type] ?? `type${type}`;
  // A List guarda todos os itens e o escolhido; o resto, um valor só.
  return valueType === 'List'
    ? { name, valueType, value: values, listIndex }
    : { name, valueType, value: values[0] ?? '' };
}

/** O tipo de parâmetro do arquivo (u16) → o nome do original. */
const PARAM_TYPES: Readonly<Record<number, string>> = { 4: 'List', 5: 'String', 7: 'Boolean' };

/** Lê o CPicScreen a partir do ponto depois da base do objeto. */
export function readScreenRecord(r: ArchiveReader): FlaScreenRecord {
  const part = readSymbolPart(r);
  r.expect(0x08);
  skipInstanceBlock(r);
  const script = r.cstring();
  const instanceName = r.cstring();
  r.expect(0x02);
  const at = r.pos;
  const n = r.u32();
  if (n > MAX_PARAMS) throw new FlaReadError(`${n} parâmetros de componente`, at);
  const params: ScreenParam[] = [];
  for (let i = 0; i < n; i++) params.push(readParam(r));
  r.skip(17);
  const componentXml = r.cstring();
  // Treze bytes depois do XML: o segundo é a marca Hide Screen.
  r.skip(1);
  const hidden = r.u8() !== 0;
  r.skip(11);
  const name = r.cstring();
  return { hidden, matrix: flaMatrix(part.matrix), page: part.libraryItem, instanceName, params, componentXml, script, name };
}

/**
 * O CPicSwf (o clipe compilado de um componente) depois da base: versão (SWF_RECORD), matriz, 22 bytes de campos, duas CStrings, 0x02 e a lista de parâmetros de
 * componente como a da tela, 13 bytes, o XML do componente e os bytes da cauda. Nada disso entra no documento (o clipe compilado é ActionScript, fora do escopo): só se lê até o fim.
 */
export function skipCompiledClipRecord(r: ArchiveReader): void {
  const record = SWF_RECORD[r.version('CPicSwf', Object.keys(SWF_RECORD).map(Number))]!;
  r.matrix();
  r.skip(22);
  r.cstring();
  r.cstring();
  r.expect(0x02);
  const at = r.pos;
  const n = r.u32();
  if (n > MAX_PARAMS) throw new FlaReadError(`${n} parâmetros de componente`, at);
  for (let i = 0; i < n; i++) readParam(r);
  r.skip(13);
  r.cstring();
  r.skip(record.tail);
}

// ---- A árvore das telas ----

/** A camada escondida que guarda as telas filhas na página da mãe. */
const SCREEN_LAYER_NAME = 'MM_Screen_Layer';

/** As telas que uma página cita: as dos elementos `screen` dos quadros da camada escondida do original (`MM_Screen_Layer`), na ordem em que aparecem, e os índices dessas camadas. */
function screenLayersOf(page: FlaPage): { readonly layers: ReadonlySet<number>; readonly records: readonly FlaScreenRecord[] } {
  const layers = new Set<number>();
  const records: FlaScreenRecord[] = [];
  page.layers.forEach((layer, i) => {
    // Uma tela sem filhas também a tem, vazia: o nome basta.
    if (layer.name === SCREEN_LAYER_NAME) layers.add(i);
    for (const k of layer.keyframes) {
      for (const el of k.elements ?? ([] as readonly FlaElement[])) {
        if (el.kind !== 'screen') continue;
        layers.add(i);
        records.push(el.screen);
      }
    }
  });
  return { layers, records };
}

/** A página sem as camadas das telas; as referências de pasta e de máscara das outras camadas são refeitas como no Delete Layer. */
function withoutScreenLayers(page: FlaPage, gone: ReadonlySet<number>): FlaPage {
  if (gone.size === 0) return page;
  const shift = (i: number): number => i - [...gone].filter((g) => g < i).length;
  const layers = page.layers.flatMap((l, i): FlaLayer[] => {
    if (gone.has(i)) return [];
    return [l.parent === null ? l : { ...l, parent: gone.has(l.parent) ? null : shift(l.parent) }];
  });
  return { ...page, layers };
}

/** O tipo da tela pelos parâmetros de componente que o original grava: autoKeyNav = Slide; visible sem autoKeyNav = Form; nenhum = sem tipo. */
function screenTypeOf(params: readonly ScreenParam[]): ScreenType | undefined {
  if (params.some((p) => p.name === 'autoKeyNav')) return 'Slide';
  if (params.some((p) => p.name === 'visible')) return 'Form';
  return undefined;
}

/** O que `screensFromFlaTree` devolve: as telas, a timeline da raiz (a tela atual) e quantas cenas do arquivo ficaram de fora. */
export interface FlaScreens {
  readonly sceneName: string;
  readonly screens: readonly Screen[];
  readonly root: Timeline;
  readonly droppedScenes: number;
  /** A camada e o quadro atuais da raiz (a vista de abertura). */
  readonly view: { readonly layer: number; readonly frame: number };
}

/**
 * A árvore das telas: começa no CPicScreen da cena e desce pela camada de telas de cada página, de forma iterativa e parada em MAX_SCREEN_DEPTH. Em cada tela a
 * camada das telas sai da timeline. A raiz fica como atual (sem `timeline`). null quando a cena não tem CPicScreen (documento comum). Lança FlaReadError com uma
 * página que falta, a que se repete ou a que passa do teto.
 */
export function screensFromFlaTree(tree: FlaTree, buildTimeline: (page: FlaPage, name: string) => Timeline): FlaScreens | null {
  const scene = tree.scenes[0];
  if (!scene) return null;
  const rootRecord = screenLayersOf(scene).records[0];
  if (!rootRecord) return null;
  const pages = new Map(tree.screenPages.filter((p) => p.ok).map((p) => [p.entry.n, p]));
  const seen = new Set<number>();
  const screens: Screen[] = [];
  let rootTimeline: Timeline | null = null;
  let rootView = { layer: 0, frame: 0 };
  const stack: { record: FlaScreenRecord; parent: string | null; depth: number }[] = [{ record: rootRecord, parent: null, depth: 0 }];
  while (stack.length > 0) {
    const { record, parent, depth } = stack.pop()!;
    if (depth > MAX_SCREEN_DEPTH) throw new FlaReadError(`Telas aninhadas além de ${MAX_SCREEN_DEPTH} níveis`, 0);
    const page = pages.get(record.page);
    if (!page) throw new FlaReadError(`A tela "${record.instanceName || record.name}" cita a página ${record.page}, que não existe`, 0);
    if (seen.has(record.page)) throw new FlaReadError(`A página ${record.page} é de mais de uma tela`, 0);
    seen.add(record.page);
    const { layers: gone, records: children } = screenLayersOf(page);
    const stripped = withoutScreenLayers(page, gone);
    const name = record.instanceName || record.name;
    const timeline = buildTimeline(stripped, name);
    const id = `screen-${screens.length + 1}`;
    if (parent === null) {
      rootTimeline = timeline;
      const last = Math.max(0, timeline.layers.reduce((n, l) => Math.max(n, l.keyframes.reduce((m, k) => Math.max(m, k.start + k.duration), 0)), 0) - 1);
      rootView = { layer: Math.max(0, stripped.layers.findIndex((l) => l.current)), frame: Math.max(0, Math.min(stripped.currentFrame, last)) };
    }
    const type = screenTypeOf(record.params);
    const screen: Screen = {
      id,
      // O nome da tela é o da instância: o que fecha o registro é o da tela de onde ela foi copiada (Slide_I02_copy fecha com Slide_I02).
      name,
      parent,
      ...(type ? { screenType: type, className: `mx.screens.${type}` } : {}),
      matrix: record.matrix,
      params: record.params,
      ...(record.componentXml ? { componentXml: record.componentXml } : {}),
      ...(record.script ? { script: record.script } : {}),
      ...(parent === null ? {} : { timeline }),
    };
    screens.push(withScreenHidden(screen, record.hidden));
    for (let i = children.length - 1; i >= 0; i--) stack.push({ record: children[i]!, parent: id, depth: depth + 1 });
  }
  return { sceneName: scene.name, screens, root: rootTimeline!, droppedScenes: tree.scenes.length - 1, view: rootView };
}
