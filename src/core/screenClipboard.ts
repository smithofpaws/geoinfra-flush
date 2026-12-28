// Copiar e colar uma tela do Screen Outline com as descendentes. A cópia é do programa (fora do documento, do arquivo e do Desfazer) e
// completa: leva as timelines e os itens da Library que elas usam, e vale depois de a origem mudar ou fechar. Puro e imutável.
import type { Doc, Screen } from './document';
import { timelineDependencies } from './library';
import { matrixUnder, nextScreenId, type ScreenEdit } from './screenEdit';
import { currentScreen, MAX_SCREEN_DEPTH, screenTreeIndex, switchScreen } from './screenTree';
import { pasteConflicts, pasteLibraryItems, remapTimeline, type LibraryConflictChoice, type StageClipboard } from './stageClipboard';
import { resolveInstances } from './symbol';
import type { Matrix } from './affine';

/** As telas copiadas com as descendentes. */
export interface ScreenClipboard {
  /** Pré-ordem, com os ids da origem; todas com timeline. As copiadas de topo têm parent null, cada uma seguida das descendentes dela. */
  readonly screens: readonly Screen[];
  /** Coordenadas de cada copiada de topo -> palco, na origem, na ordem delas em `screens`. */
  readonly stageMatrices: readonly Matrix[];
  /** Os símbolos e mídias que as telas usam, como estavam no Copy, na forma que a Library do Paste entende. */
  readonly items: StageClipboard;
  /** O documento de onde saiu (docSerial do App). */
  readonly source: number;
}

/** Copy: não muda nada. Todas, na ordem do painel; a descendente de uma escolhida vai dentro dela, uma vez só. Vale na raiz. null sem telas ou sem id que exista. */
export function copyScreens(doc: Doc, ids: readonly string[], source: number): ScreenClipboard | null {
  const tree = doc.screens;
  if (!tree) return null;
  const index = screenTreeIndex(tree);
  const asked = new Set(ids);
  const screens: Screen[] = [];
  const stageMatrices: Matrix[] = [];
  for (let at = 0; at < tree.screens.length; ) {
    if (!asked.has(tree.screens[at]!.id)) {
      at++;
      continue;
    }
    stageMatrices.push(index.matrix[at]!);
    for (let i = at; i < index.end[at]!; i++) {
      const s = tree.screens[i]!;
      screens.push({ ...s, ...(i === at ? { parent: null } : {}), timeline: s.timeline ?? doc.timelines[0]! });
    }
    at = index.end[at]!;
  }
  if (screens.length === 0) return null;
  const deps = timelineDependencies(doc, screens.map((s) => s.timeline!));
  const items: StageClipboard = { shape: null, elements: [], symbols: deps.symbols, media: deps.media, source };
  return { screens, stageMatrices, items, source };
}

const COPY_SUFFIX = /^(.+)_copy\d*$/;

/** O nome de cada tela colada, na ordem: o livre fica; o ocupado vira o primeiro livre de base_copy, base_copy2...; cada nome dado ocupa para os seguintes. */
export function pastedScreenNames(names: readonly string[], used: ReadonlySet<string>): string[] {
  const taken = new Set(used);
  // O próximo número de cada base: muitas cópias do mesmo nome não recomeçam a busca.
  const next = new Map<string, number>();
  return names.map((name) => {
    let out = name;
    if (taken.has(out)) {
      const base = COPY_SUFFIX.exec(name)?.[1] ?? name;
      let n = next.get(base) ?? 1;
      do out = n === 1 ? `${base}_copy` : `${base}_copy${n}`, n++;
      while (taken.has(out));
      next.set(base, n);
    }
    taken.add(out);
    return out;
  });
}

/** 'sibling' = Paste; 'nested' = Paste Nested Screen. */
export type ScreenPasteMode = 'sibling' | 'nested';
export type ScreenPastePlan =
  /** Documento de telas: 'screen.paste' com a cópia atual; `edit.id` é a tela colada. */
  | { readonly kind: 'tree'; readonly edit: ScreenEdit }
  /** Documento sem telas: só a Library recebeu itens. */
  | { readonly kind: 'items'; readonly action: 'screen.paste'; readonly doc: Doc }
  | { readonly kind: 'conflict'; readonly names: readonly string[] }
  | { readonly kind: 'cycle' };

/** Onde a cópia entra: a mãe e o índice na lista. */
interface Place {
  readonly parent: Screen;
  readonly insertAt: number;
}

/** 'nested', ou a raiz atual (não tem irmã): primeira filha da atual. 'sibling': logo depois da atual e das descendentes dela. */
function placeFor(doc: Doc, mode: ScreenPasteMode): Place | null {
  const tree = doc.screens!;
  const current = currentScreen(doc);
  if (!current) return null;
  const index = screenTreeIndex(tree);
  const at = index.at.get(current.id)!;
  if (mode === 'nested' || current.parent === null) return { parent: current, insertAt: at + 1 };
  return { parent: tree.screens[index.parent[at]!]!, insertAt: index.end[at]! };
}

/** Quantos níveis a cópia tem abaixo das de topo (a mais funda de todas). */
function heightOf(screens: readonly Screen[]): number {
  const depth = new Map<string, number>();
  let height = 0;
  for (const s of screens) {
    const d = s.parent === null ? 0 : depth.get(s.parent)! + 1;
    depth.set(s.id, d);
    if (d > height) height = d;
  }
  return height;
}

/** null = nada a colar, sem passo (além de MAX_SCREEN_DEPTH; documento sem telas que já tem tudo). */
export function planScreenPaste(
  doc: Doc,
  clip: ScreenClipboard,
  mode: ScreenPasteMode,
  opts: { readonly target: number; readonly choice?: LibraryConflictChoice },
): ScreenPastePlan | null {
  // O lugar e o teto vêm antes de qualquer janela.
  let place: Place | null = null;
  if (doc.screens) {
    place = placeFor(doc, mode);
    if (!place) return null;
    const index = screenTreeIndex(doc.screens);
    let depth = 1;
    for (let p = index.parent[index.at.get(place.parent.id)!]!; p >= 0; p = index.parent[p]!) depth++;
    if (depth + heightOf(clip.screens) > MAX_SCREEN_DEPTH) return null;
  }
  const sameDocument = clip.source === opts.target;
  if (!opts.choice) {
    const names = pasteConflicts(doc, clip.items, sameDocument);
    if (names.length) return { kind: 'conflict', names };
  }
  let withItems: { doc: Doc; ids: ReadonlyMap<string, string> };
  try {
    withItems = pasteLibraryItems(doc, clip.items, sameDocument, opts.choice ?? 'keep');
  } catch {
    return { kind: 'cycle' };
  }
  const { doc: base, ids } = withItems;
  if (!place) return base === doc ? null : { kind: 'items', action: 'screen.paste', doc: base };

  const tree = base.screens!;
  const names = pastedScreenNames(clip.screens.map((s) => s.name), new Set(tree.screens.map((s) => s.name)));
  const first = Number(nextScreenId(base).slice('screen-'.length));
  const newIds = new Map(clip.screens.map((s, i) => [s.id, `screen-${first + i}`]));
  const index = screenTreeIndex(tree);
  const motherMatrix = index.matrix[index.at.get(place.parent.id)!]!;
  let top = 0;
  const made = clip.screens.map((s, i): Screen => {
    const { instanceName: _old, ...rest } = s;
    const name = names[i]!;
    return {
      ...rest,
      id: newIds.get(s.id)!,
      name,
      parent: s.parent === null ? place.parent.id : newIds.get(s.parent)!,
      // Cada copiada de topo fica no mesmo lugar do palco sob a mãe nova; as descendentes vão com ela.
      matrix: s.parent === null ? (matrixUnder(motherMatrix, clip.stageMatrices[top++]!) ?? s.matrix) : s.matrix,
      timeline: { ...remapTimeline(s.timeline!, ids), name },
    };
  });
  const screens = [...tree.screens.slice(0, place.insertAt), ...made, ...tree.screens.slice(place.insertAt)];
  let pasted: Doc;
  try {
    pasted = resolveInstances({ ...base, screens: { ...tree, screens } });
  } catch {
    return { kind: 'cycle' };
  }
  const id = made[0]!.id;
  return { kind: 'tree', edit: { doc: switchScreen(pasted, id), action: 'screen.paste', id } };
}
