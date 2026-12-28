// As ferramentas MCP dos slides: argumentos, recusas, achar o slide pelo nome, a lista e o plano de cada edição (a regra é a das telas, screenEdit.ts). Nada aqui muda o
// documento recebido nem o editor: quem chama aplica o plano como aplica o gesto da interface. Puro.
import { timelineFrameCount, type Doc, type Screen } from '../document';
import { STEP_ACTIONS } from '../historyPanel';
import {
  deleteScreen,
  insertScreen,
  moveScreen,
  renameScreen,
  screenNameMessage,
  screenNameProblem,
  type ScreenDrop,
  type ScreenEdit,
  type ScreenStepAction,
} from '../screenEdit';
import { currentScreen, MAX_SCREEN_DEPTH, screenById, screenMatrix, screenPath, screenTimeline, switchScreen } from '../screenTree';
import { slideShowPlan } from '../slideshow';
import { MCP_BUSY_TEXT, notFrontText, type McpBusy } from './edit';
import { MCP_FILE_BUSY_TEXT } from './files';
import type { McpToolResult } from './protocol';
import { outcomeResult } from './read';
import { MCP_SLIDE_TOOLS, isSlideTool } from './slideTools';
import { resolveSlide, slidesProblem } from './slideTarget';
import { checkToolArguments } from './tools';
import { failOutcome, okOutcome, resolveDocument, savedDoc, type McpOutcome, type McpWorld } from './world';

type Args = Readonly<Record<string, unknown>>;

export { resolveSlide, slidesProblem };

export interface McpSlideInfo {
  readonly name: string;
  readonly parent: string | null;
  /** 0 = raiz. */
  readonly level: number;
  readonly current: boolean;
  readonly frames: number;
  /** Linhas da Timeline, pastas incluídas, como o layerCount do list_scenes. */
  readonly layers: number;
  /** 1..total; null = não é parada. */
  readonly stop: number | null;
  readonly origin: { readonly x: number; readonly y: number };
}

export interface McpSlideList {
  readonly document: number;
  readonly current: string;
  /** O número de paradas. */
  readonly total: number;
  readonly slides: readonly McpSlideInfo[];
}

export interface McpSlideEnv {
  readonly busy: McpBusy | null;
  readonly fileBusy: boolean;
}

export type McpSlideEdit =
  | { readonly kind: 'list'; readonly value: McpSlideList }
  /** A Timeline toca: quem chama para e chama de novo. */
  | { readonly kind: 'stopFirst' }
  | { readonly kind: 'select'; readonly id: string }
  | { readonly kind: 'rename'; readonly edit: ScreenEdit }
  /** `make` roda no documento que sai da tela (acha tudo por id e pode rodar duas vezes). */
  | { readonly kind: 'tree'; readonly action: ScreenStepAction; readonly make: (doc: Doc) => ScreenEdit | null; readonly inserted?: true; readonly deleted?: readonly string[] };

const NOTHING_CHANGED = 'Nothing changed.';
const bad = (text: string) => failOutcome(`Invalid arguments: ${text}.`);
const TOO_DEEP = `Slides cannot nest deeper than ${MAX_SCREEN_DEPTH} levels.`;

function slideInfo(doc: Doc, screen: Screen): McpSlideInfo {
  const plan = slideShowPlan(doc);
  const stop = plan ? plan.stops.findIndex((i) => plan.screens[i]!.id === screen.id) : -1;
  const timeline = screenTimeline(doc, screen.id)!;
  const m = screenMatrix(doc, screen.id);
  return {
    name: screen.name,
    parent: screen.parent === null ? null : screenById(doc, screen.parent)!.name,
    level: screenPath(doc, screen.id).length - 1,
    current: screen.timeline === undefined,
    frames: timelineFrameCount(timeline),
    layers: timeline.layers.length,
    stop: stop < 0 ? null : stop + 1,
    origin: { x: m.tx, y: m.ty },
  };
}

const stopCount = (doc: Doc): number => slideShowPlan(doc)?.stops.length ?? 0;

/** As telas de dentro de `id` e ela, em pré-ordem. */
const subtreeOf = (doc: Doc, id: string): readonly Screen[] => (doc.screens?.screens ?? []).filter((s) => screenPath(doc, s.id).some((a) => a.id === id));

function planInsert(doc: Doc, documentName: string, args: Args): McpOutcome<McpSlideEdit> {
  const wanted = (args.into ?? args.after) as string | undefined;
  let reference = currentScreen(doc)!.id;
  if (wanted !== undefined) {
    const found = resolveSlide(doc, documentName, wanted);
    if (!found.ok) return found;
    reference = found.value.id;
  }
  const name = args.name as string | undefined;
  if (name !== undefined) {
    const problem = screenNameProblem(doc, '', name);
    if (problem) return failOutcome(screenNameMessage(problem, name));
  }
  const mode = args.into !== undefined ? 'nested' : 'screen';
  const make = (d: Doc): ScreenEdit | null => {
    const made = insertScreen(switchScreen(d, reference), mode);
    if (!made || name === undefined) return made;
    const renamed = renameScreen(made.doc, made.id, name);
    // O nome padrão pedido por escrito não muda nada; o problema do nome já foi conferido.
    return renamed && !('problem' in renamed) ? { ...made, doc: renamed.doc } : made;
  };
  const first = make(doc);
  return first ? okOutcome({ kind: 'tree', action: first.action, make, inserted: true }) : failOutcome(TOO_DEEP);
}

function planMove(doc: Doc, documentName: string, args: Args): McpOutcome<McpSlideEdit> {
  const source = resolveSlide(doc, documentName, args.slide as string);
  if (!source.ok) return source;
  const kind = args.before !== undefined ? 'before' : args.after !== undefined ? 'after' : 'into';
  const target = resolveSlide(doc, documentName, args[kind] as string);
  if (!target.ok) return target;
  const id = source.value.id;
  const screen = source.value;
  if (screen.parent === null) return failOutcome(`"${screen.name}" is the root of the presentation: it cannot be moved.`);
  if (kind !== 'into' && target.value.parent === null) return failOutcome(`Nothing goes before or after "${target.value.name}", the root of the presentation. Use into.`);
  if (kind !== 'into' && target.value.id === id) return failOutcome(NOTHING_CHANGED);
  const inside = subtreeOf(doc, id);
  if (inside.some((s) => s.id === target.value.id)) return failOutcome(`"${screen.name}" cannot move into itself or into a slide inside it.`);
  const parent = kind === 'into' ? target.value.id : target.value.parent!;
  const depth = screenPath(doc, id).length;
  const height = Math.max(...inside.map((s) => screenPath(doc, s.id).length - depth));
  if (screenPath(doc, parent).length + height > MAX_SCREEN_DEPTH) return failOutcome(TOO_DEEP);
  const drop: ScreenDrop = { kind, target: target.value.id };
  const make = (d: Doc): ScreenEdit | null => moveScreen(d, id, drop);
  return make(doc) ? okOutcome({ kind: 'tree', action: 'screen.move', make }) : failOutcome(NOTHING_CHANGED);
}

/** null = não é ferramenta desta família. Não muta e não aplica: o App (ou o harness) aplica o plano. */
export function runSlideTool(world: McpWorld, env: McpSlideEnv, name: string, args: Args): McpOutcome<McpSlideEdit> | null {
  if (!isSlideTool(name)) return null;
  const invalid = checkToolArguments(MCP_SLIDE_TOOLS.find((t) => t.name === name)!, args);
  if (invalid !== null) return failOutcome(invalid);
  if (name === 'insert_slide' && args.after !== undefined && args.into !== undefined) return bad('give after or into, not both');
  if (name === 'move_slide' && ['before', 'after', 'into'].filter((k) => args[k] !== undefined).length !== 1) return bad('give exactly one of before, after and into');
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  const { id, file, editor } = found.value;
  if (name !== 'list_slides') {
    if (id !== world.front) return failOutcome(notFrontText(id));
    if (env.busy && env.busy !== 'playing') return failOutcome(MCP_BUSY_TEXT[env.busy]);
    if (env.fileBusy) return failOutcome(MCP_FILE_BUSY_TEXT);
  }
  const doc = savedDoc(editor);
  const problem = slidesProblem(doc, file.name);
  if (problem !== null) return failOutcome(problem);

  if (name === 'list_slides') {
    const slides = doc.screens!.screens.map((s) => slideInfo(doc, s));
    return okOutcome({ kind: 'list', value: { document: id, current: currentScreen(doc)!.name, total: stopCount(doc), slides } });
  }

  let out: McpOutcome<McpSlideEdit>;
  if (name === 'insert_slide') out = planInsert(doc, file.name, args);
  else if (name === 'move_slide') out = planMove(doc, file.name, args);
  else {
    const given = args.slide as string | undefined;
    const slide = given === undefined ? okOutcome(currentScreen(doc)!) : resolveSlide(doc, file.name, given);
    if (!slide.ok) return slide;
    const target = slide.value;
    if (name === 'select_slide') out = okOutcome({ kind: 'select', id: target.id });
    else if (name === 'rename_slide') {
      const edit = renameScreen(doc, target.id, args.name as string);
      if (!edit) return failOutcome(NOTHING_CHANGED);
      if ('problem' in edit) return failOutcome(screenNameMessage(edit.problem, args.name as string));
      // Renomear não para a reprodução, como na interface.
      return okOutcome({ kind: 'rename', edit });
    } else {
      if (target.parent === null) return failOutcome(`"${target.name}" is the root of the presentation: it cannot be deleted.`);
      const collapsed = editor.screens?.collapsed ?? new Set<string>();
      const make = (d: Doc): ScreenEdit | null => deleteScreen(d, target.id, collapsed);
      out = okOutcome({ kind: 'tree', action: 'screen.delete', make, deleted: subtreeOf(doc, target.id).map((s) => s.name) });
    }
  }
  return out.ok && env.busy === 'playing' ? okOutcome({ kind: 'stopFirst' }) : out;
}

/** O resultado MCP; `after` é o mundo depois de o plano ser aplicado. */
export function slideResult(edit: McpOutcome<McpSlideEdit>, after: McpWorld): McpToolResult {
  if (!edit.ok) return outcomeResult(edit);
  const e = edit.value;
  if (e.kind === 'list') return outcomeResult(okOutcome(e.value));
  if (e.kind === 'stopFirst') return outcomeResult(failOutcome(MCP_BUSY_TEXT.playing));
  const front = after.documents.find((d) => d.id === after.front)!;
  const doc = savedDoc(front.editor);
  const action = e.kind === 'select' ? null : STEP_ACTIONS[e.kind === 'rename' ? e.edit.action : e.action];
  // Depois de renomear, o renomeado; nas outras, o atual.
  const slide = screenById(doc, e.kind === 'rename' ? e.edit.id : currentScreen(doc)!.id)!;
  const deleted = e.kind === 'tree' ? e.deleted : undefined;
  return outcomeResult(okOutcome({ document: front.id, action, slide: slideInfo(doc, slide), total: stopCount(doc), ...(deleted ? { deleted } : {}) }));
}
