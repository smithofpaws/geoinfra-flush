// As ferramentas MCP da Timeline: despacho, recusas, camadas, quadros, rótulo, tweens, navegação, reprodução e Document Properties do
// documento da frente. Cada uma roda o mesmo plano do core que o gesto da interface (planLayerCommand, planFramesCommand, planTweenCommand, planTweenEdit,
// planFrameLabel, goToFrame) e devolve o que o App aplica (McpTimelineEdit). Nada aqui muda o documento recebido nem o editor. Puro.
import {
  frameSoundOf,
  keyframeAt,
  layerFrameCount,
  sameFrameSound,
  SOUND_LEVEL_FULL,
  timelineFrameCount,
  type Doc,
  type SoundEffect,
  type SoundEnvelopePoint,
  type SoundSync,
  type Timeline,
} from '../document';
import { checkFrameRate, checkStageSize, type DocumentPropertiesChange } from '../documentProperties';
import {
  applyCellPick,
  applyFrames,
  dragSelectCells,
  planFramesCommand,
  pressCell,
  type FrameCommand,
  type FramesStageState,
} from '../frames';
import { planFrameLabel } from '../frameClipboard';
import { envelopeTarget, planSoundEdit, type SoundEdit } from '../frameSound';
import { ENVELOPE_HZ } from '../soundEnvelope';
import { libraryPath, mediaItemsOf } from '../library';
import { STEP_ACTIONS, type StepAction } from '../historyPanel';
import { planLayerCommand } from '../layerCommands';
import type { DocumentEditorState } from '../openDocuments';
import {
  applyLayerProperties,
  deleteNeedsConfirm,
  isContainer,
  isFolder,
  isGuide,
  isGuided,
  layerPropertiesOf,
  layerTypeOptions,
  propertiesNeedConfirm,
  singleLayer,
  type LayerDrop,
  type LayerProperties,
  type LayerTypeOption,
} from '../layers';
import type { FrameLabelType, LayerType } from '../document';
import { goToFrame } from '../timelineBar';
import { planTweenCommand, planTweenEdit, removeTweenEnabled, shapeTweenEnabled, touchedRuns, type TweenEdit } from '../tweenFrames';
import { libraryOf } from '../symbol';
import { readColor } from './args';
import { MCP_BUSY_TEXT, notFrontText, type McpBusy, type McpEditEnv } from './edit';
import type { McpToolResult } from './protocol';
import { MCP_SOUND_SECONDS_MAX, MCP_TIMELINE_TOOLS, isTimelineTool } from './timelineTools';
import { checkToolArguments } from './tools';
import { editorFramesState, failOutcome, nestingTooDeepText, nestsTooDeepIn, okOutcome, resolveDocument, resolveLayerArg, resolveLayerRow, resolveTarget, type McpOutcome, type McpWorld } from './world';

type Args = Readonly<Record<string, unknown>>;

/** O que a Timeline precisa do programa: o mesmo `busy` (o App monta igual) e `now` para a data dos símbolos "Tween N". */
export type McpTimelineEnv = Pick<McpEditEnv, 'busy' | 'now'>;

export type McpTimelineEdit =
  /**
   * Um comando sobre o estado da Timeline. `before` = o estado que o passo grava (o de agora, ou o de depois de escolher as células, que na
   * interface é um clique sem passo); `after` = o estado novo (setFramesState). action null (go_to_frame) = sem passo. `createdLayer` = o id da
   * camada criada (insert_layer).
   */
  | { readonly kind: 'state'; readonly action: StepAction | null; readonly before: FramesStageState; readonly after: FramesStageState; readonly createdLayer?: string }
  /** set_document_properties: o App grava 'document.modify' com keepPlaying e aplica no documento raiz. */
  | { readonly kind: 'document'; readonly change: DocumentPropertiesChange }
  /** A Timeline está tocando e o comando para antes de agir (PLAYBACK_EFFECTS 'timeline'/'command' = stopThenAct): o renderer para e chama de novo. */
  | { readonly kind: 'stopFirst' }
  /** go_to_frame com `scene` que não é a de agora (ou dentro de um símbolo): o renderer troca de cena e chama de novo com { document, frame }. */
  | { readonly kind: 'scene'; readonly scene: number; readonly frame: number }
  /** play / stop: o renderer liga (toggle se parado) ou para (halt). */
  | { readonly kind: 'playback'; readonly play: boolean };

const bad = (text: string) => failOutcome(`Invalid arguments: ${text}.`);
const NOTHING_CHANGED = 'Nothing changed.';

const stateEdit = (action: StepAction | null, before: FramesStageState, after: FramesStageState, createdLayer?: string): McpOutcome<McpTimelineEdit> =>
  okOutcome({ kind: 'state', action, before, after, ...(createdLayer !== undefined ? { createdLayer } : {}) });

// ---- Células ----

/** As linhas comuns de `a` a `b` (inclusive, em qualquer ordem). */
function rowsBetween(t: Timeline, a: number, b: number): number[] {
  const rows: number[] = [];
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) if (t.layers[i] && !isFolder(t.layers[i]!)) rows.push(i);
  return rows;
}

interface Range {
  /** O estado depois de escolher as células (o clique, sem passo): é o `before` do passo. */
  readonly picked: FramesStageState;
  readonly timeline: Timeline;
  /** As linhas comuns do intervalo, a primeira é `layer`. */
  readonly rows: readonly number[];
  readonly firstRow: number;
  /** 0-based. */
  readonly frame: number;
  readonly endFrame: number;
}

/**
 * O intervalo `layer`..`toLayer` × `frame`..`endFrame` escolhido como a interface escolhe: uma célula só pelo clique (pressCell, sem spanBased: o MCP pede a
 * célula, não o trecho), mais de uma pelo arraste (dragSelectCells), e o clique da seleção do palco (applyCellPick 'content'). Pasta é recusada.
 */
function pickRange(state: FramesStageState, args: Args): McpOutcome<Range> {
  const t = state.doc.timelines[0]!;
  const first = resolveLayerArg(t, (args.layer as number | string | undefined) ?? state.layers.current);
  if (!first.ok) return first;
  const last = args.toLayer === undefined ? first : resolveLayerArg(t, args.toLayer as number | string);
  if (!last.ok) return last;
  const frame = ((args.frame as number | undefined) ?? state.frame + 1) - 1;
  const endFrame = ((args.endFrame as number | undefined) ?? frame + 1) - 1;
  if (endFrame < frame) return bad('endFrame must not be less than frame');
  const from = { layer: first.value, frame };
  const to = { layer: last.value, frame: endFrame };
  const pick = first.value === last.value && frame === endFrame ? pressCell(t, state.cells, state.layers, from, 'none') : dragSelectCells(t, state.layers, from, to);
  const picked = applyCellPick(state, pick, 'content');
  return okOutcome({ picked, timeline: t, rows: rowsBetween(t, first.value, last.value), firstRow: first.value, frame, endFrame });
}

/** Nenhuma linha do intervalo tem quadro a partir de `frame`. */
const hasNoFrames = (r: Range): boolean => r.rows.every((i) => layerFrameCount(r.timeline.layers[i]!) <= r.frame);
const noFramesText = (r: Range): string => `Layer "${r.timeline.layers[r.firstRow]!.name}" has no frames in that range.`;

// ---- Camadas ----

function insertLayer(state: FramesStageState, args: Args): McpOutcome<McpTimelineEdit> {
  const t = state.doc.timelines[0]!;
  const index = (args.index as number | undefined) ?? state.layers.current;
  if (index > t.layers.length) return failOutcome(`Layer index ${index} is out of range (0 to ${t.layers.length}).`);
  const plan = planLayerCommand(state, { kind: 'insert', type: args.type === 'folder' ? 'folder' : 'normal', at: index });
  if (!plan) return failOutcome('A folder cannot be inserted inside a mask or guide group.');
  let after = plan.next;
  const created = after.layers.current;
  const createdId = after.doc.timelines[0]!.layers[created]!.id;
  // Com `name` o mesmo passo leva o nome (a interface grava New Layer e depois Layer Name).
  if (typeof args.name === 'string') after = planLayerCommand(after, { kind: 'rename', index: created, name: args.name })?.next ?? after;
  return stateEdit(plan.action, state, after, createdId);
}

function deleteLayer(state: FramesStageState, args: Args): McpOutcome<McpTimelineEdit> {
  const t = state.doc.timelines[0]!;
  const row = resolveLayerRow(t, args.layer as number | string);
  if (!row.ok) return row;
  const layers = singleLayer(row.value);
  const plan = planLayerCommand(state, { kind: 'delete', layers });
  if (!plan) return failOutcome('A timeline needs at least one layer.');
  if (deleteNeedsConfirm(t, layers) && args.confirm !== true) {
    return failOutcome(`Folder "${t.layers[row.value]!.name}" has layers inside; deleting it deletes them too. Pass confirm: true to delete it.`);
  }
  return stateEdit(plan.action, state, plan.next);
}

const TYPE_OPTION: Readonly<Record<LayerType, LayerTypeOption>> = { normal: 'Normal', mask: 'Mask', masked: 'Masked', folder: 'Folder', guide: 'Guide', guided: 'Guided' };

function setLayer(state: FramesStageState, args: Args): McpOutcome<McpTimelineEdit> {
  const t = state.doc.timelines[0]!;
  const row = resolveLayerRow(t, args.layer as number | string);
  if (!row.ok) return row;
  const l = t.layers[row.value]!;
  const columns = (['visible', 'locked', 'outline'] as const).filter((k) => args[k] !== undefined);
  const others = (args.name !== undefined ? 1 : 0) + columns.length;
  const type = args.type as LayerType | undefined;
  if (others === 0 && type === undefined) return bad('give name, visible, locked, outline or type');

  if (type === 'guided') {
    if (others > 0) return bad('type guided cannot be combined with other fields');
    if (l.layerType === 'guided') return failOutcome(NOTHING_CHANGED);
    // A janela Layer Properties não oferece Guided numa camada comum: o caminho é o da interface, arrastar a camada para o grupo da guia logo acima.
    const above = t.layers[row.value - 1];
    const drop: LayerDrop | null = above && isGuide(above) ? { kind: 'into', folder: row.value - 1 } : above && isGuided(above) ? { kind: 'after', layer: row.value - 1 } : null;
    if (!drop) return failOutcome(`Layer "${l.name}" cannot become guided here (it needs a guide layer right above).`);
    const plan = planLayerCommand(state, { kind: 'move', layers: singleLayer(row.value), dragged: row.value, drop });
    return plan ? stateEdit(plan.action, state, plan.next) : failOutcome(`Layer "${l.name}" cannot be moved there.`);
  }

  if (type === undefined && others === 1) {
    // Um campo só: o gesto da Timeline (renomear, o ponto da coluna com o valor dado).
    const command =
      args.name !== undefined
        ? ({ kind: 'rename', index: row.value, name: args.name as string } as const)
        : ({ kind: 'setColumn', index: row.value, column: columns[0] === 'visible' ? 'eye' : columns[0] === 'locked' ? 'lock' : 'outline', on: columns[0] === 'visible' ? !args.visible : args[columns[0]!] === true } as const);
    const plan = planLayerCommand(state, command);
    return plan ? stateEdit(plan.action, state, plan.next) : failOutcome(NOTHING_CHANGED);
  }

  let props: LayerProperties = {
    ...layerPropertiesOf(l),
    ...(args.name !== undefined ? { name: args.name as string } : {}),
    ...(args.visible !== undefined ? { visible: args.visible as boolean } : {}),
    ...(args.locked !== undefined ? { locked: args.locked as boolean } : {}),
    ...(args.outline !== undefined ? { outline: args.outline as boolean } : {}),
  };
  if (type !== undefined) {
    if (type !== l.layerType && layerTypeOptions(t, row.value)[TYPE_OPTION[type]] !== 'enabled') {
      return failOutcome(`Layer "${l.name}" cannot become ${type} here${type === 'masked' ? ' (masked needs a mask layer right above)' : ''}.`);
    }
    props = { ...props, layerType: type };
    if (propertiesNeedConfirm(t, row.value, props) && args.confirm !== true) {
      return failOutcome(`Layer "${l.name}" has content; turning it into a folder erases it. Pass confirm: true to do it.`);
    }
  }
  // O MCP não grava o OK sem mudança (a janela grava).
  if (applyLayerProperties(t, row.value, props) === null) return failOutcome(NOTHING_CHANGED);
  const plan = planLayerCommand(state, { kind: 'properties', index: row.value, props });
  return plan ? stateEdit(plan.action, state, plan.next) : failOutcome(NOTHING_CHANGED);
}

function moveLayer(state: FramesStageState, args: Args): McpOutcome<McpTimelineEdit> {
  const given = (['after', 'into', 'position'] as const).filter((k) => args[k] !== undefined);
  if (given.length !== 1) return bad('use one of after, into or position');
  const t = state.doc.timelines[0]!;
  const row = resolveLayerRow(t, args.layer as number | string);
  if (!row.ok) return row;
  let drop: LayerDrop;
  if (given[0] === 'position') drop = args.position === 'top' ? { kind: 'start' } : { kind: 'end' };
  else {
    const target = resolveLayerRow(t, args[given[0]!] as number | string);
    if (!target.ok) return target;
    if (given[0] === 'into') {
      if (!isContainer(t.layers[target.value]!)) return failOutcome(`Layer "${t.layers[target.value]!.name}" is not a folder, mask or guide.`);
      drop = { kind: 'into', folder: target.value };
    } else drop = { kind: 'after', layer: target.value };
  }
  const plan = planLayerCommand(state, { kind: 'move', layers: singleLayer(row.value), dragged: row.value, drop });
  return plan ? stateEdit(plan.action, state, plan.next) : failOutcome(`Layer "${t.layers[row.value]!.name}" cannot be moved there.`);
}

// ---- Quadros e rótulo ----

function frameCommand(state: FramesStageState, args: Args, pick: (r: Range) => FrameCommand, empty: (r: Range) => string): McpOutcome<McpTimelineEdit> {
  const range = pickRange(state, args);
  if (!range.ok) return range;
  const r = range.value;
  const plan = planFramesCommand(r.picked, pick(r));
  return plan ? stateEdit(plan.action, r.picked, applyFrames(plan.released, plan.result)) : failOutcome(empty(r));
}

const insertKeyframe = (state: FramesStageState, args: Args) =>
  frameCommand(
    state,
    args,
    (r) => {
      const several = r.endFrame > r.frame;
      const blank = args.blank === true;
      return several ? (blank ? 'convertBlankKeyframes' : 'convertKeyframes') : blank ? 'insertBlankKeyframe' : 'insertKeyframe';
    },
    () => NOTHING_CHANGED,
  );

function setFrameLabel(state: FramesStageState, args: Args): McpOutcome<McpTimelineEdit> {
  // Uma célula só: o keyframe que vale no quadro (o Properties edita um keyframe por vez).
  const range = pickRange(state, { layer: args.layer, frame: args.frame });
  if (!range.ok) return range;
  const r = range.value;
  if (hasNoFrames(r)) return failOutcome(noFramesText(r));
  const name = args.name as string;
  const wanted = args.type as FrameLabelType | undefined;
  // O nome que começa com "//" é comentário, como no campo; Comment pelo `type` leva o "//" na frente.
  const text = wanted === 'comment' && !name.startsWith('//') && name !== '' ? `//${name}` : name;
  const first = planFrameLabel(r.picked, { kind: 'text', text });
  let now = first ? applyFrames(first.released, first.result) : r.picked;
  let changed = first !== null;
  if (wanted !== undefined && wanted !== 'comment') {
    const label = keyframeAt(now.doc.timelines[0]!.layers[r.firstRow]!, r.frame)?.label;
    if (label && label.type !== wanted) {
      const second = planFrameLabel(now, { kind: 'type', type: wanted });
      if (second) {
        now = applyFrames(second.released, second.result);
        changed = true;
      }
    }
  }
  return changed ? stateEdit('frames.label', r.picked, now) : failOutcome(NOTHING_CHANGED);
}

/** O som da Library pelo id, pelo caminho "Pasta/Nome" ou pelo nome (nessa ordem); nome repetido pede o id. */
function findLibrarySound(doc: Doc, text: string, docName: string): McpOutcome<string> {
  const sounds = mediaItemsOf(doc).filter((m) => m.kind === 'sound');
  const byId = sounds.find((s) => s.id === text);
  if (byId) return okOutcome(byId.id);
  const lower = text.toLowerCase();
  const byPath = sounds.filter((s) => libraryPath(doc, s.id).toLowerCase() === lower);
  const found = byPath.length > 0 ? byPath : sounds.filter((s) => s.name.toLowerCase() === lower);
  if (found.length === 1) return okOutcome(found[0]!.id);
  if (found.length > 1) return failOutcome(`${found.length} library items are named "${text}"; use the id.`);
  return failOutcome(`Sound "${text}" is not in the library of ${docName}.`);
}

const POINT_FIELDS = ['time', 'left', 'right'] as const;
/** Volume máximo de um ponto, em %. */
const POINT_VOLUME_MAX = 200;

/** Os pontos do argumento `envelope` (segundos contados do In, volume em %) como o arquivo os guarda; o erro diz o caminho do campo. */
function readEnvelope(list: readonly unknown[]): McpOutcome<readonly SoundEnvelopePoint[]> {
  const out: SoundEnvelopePoint[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const where = `envelope[${i}]`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return bad(`${where} must be an object with time, left and right`);
    const unknown = Object.keys(item).find((k) => !(POINT_FIELDS as readonly string[]).includes(k));
    if (unknown !== undefined) return bad(`unknown field ${where}.${unknown.slice(0, 40)}`);
    const values: number[] = [];
    for (const field of POINT_FIELDS) {
      const v = (item as Record<string, unknown>)[field];
      const max = field === 'time' ? MCP_SOUND_SECONDS_MAX : POINT_VOLUME_MAX;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) return bad(`${where}.${field} must be a number from 0 to ${max}`);
      values.push(v);
    }
    const [time, left, right] = values as [number, number, number];
    const at = Math.round(time * ENVELOPE_HZ);
    if (out.length > 0 && at < out.at(-1)!.at) return bad(`${where}.time must not be smaller than the time of the point before it`);
    out.push({ at, left: Math.round((left / 100) * SOUND_LEVEL_FULL), right: Math.round((right / 100) * SOUND_LEVEL_FULL) });
  }
  return okOutcome(out);
}

/** Name, Effect, envelope/In/Out, Sync, Repeat/Loop e o número do keyframe que vale no quadro, cada um por planSoundEdit, num passo só. */
function setFrameSound(state: FramesStageState, args: Args, docName: string): McpOutcome<McpTimelineEdit> {
  let name: SoundEdit | null = null;
  if (args.name !== undefined) {
    const text = args.name as string;
    if (text === '') name = { kind: 'name', mediaId: null };
    else {
      const sound = findLibrarySound(state.doc, text, docName);
      if (!sound.ok) return sound;
      name = { kind: 'name', mediaId: sound.value };
    }
  }
  const effect = args.effect as SoundEffect | undefined;
  let points: readonly SoundEnvelopePoint[] | undefined;
  if (args.envelope !== undefined) {
    if (effect !== undefined && effect !== 'custom') return bad('envelope cannot be used with an effect other than custom');
    const read = readEnvelope(args.envelope as readonly unknown[]);
    if (!read.ok) return read;
    points = read.value;
  }
  const position = (v: unknown): number | undefined => (v === undefined ? undefined : Math.round((v as number) * ENVELOPE_HZ));
  const trim = { in: position(args.in), out: position(args.out) };
  const shaped = points !== undefined || trim.in !== undefined || trim.out !== undefined;
  const edits: SoundEdit[] = [];
  if (effect !== undefined) edits.push({ kind: 'effect', effect });
  if (shaped) edits.push({ kind: 'envelope', ...(points ? { points } : {}), ...(trim.in !== undefined ? { in: trim.in } : {}), ...(trim.out !== undefined ? { out: trim.out } : {}) });
  if (args.sync !== undefined) edits.push({ kind: 'sync', sync: args.sync as SoundSync });
  if (args.loop !== undefined) edits.push({ kind: 'loop', loop: args.loop as boolean });
  if (args.repeat !== undefined) edits.push({ kind: 'repeat', value: args.repeat as number });
  if (!name && edits.length === 0) return bad('give at least one of name, effect, in, out, envelope, sync, loop and repeat');
  if (args.loop === true && args.repeat !== undefined) return bad('loop: true cannot be used with repeat');
  const range = pickRange(state, { layer: args.layer, frame: args.frame });
  if (!range.ok) return range;
  const r = range.value;
  if (hasNoFrames(r)) return failOutcome(noFramesText(r));
  let now = r.picked;
  const apply = (edit: SoundEdit): void => {
    const plan = planSoundEdit(now, edit);
    if (plan) now = applyFrames(plan.released, plan.result);
  };
  if (name) apply(name);
  if ((effect !== undefined || shaped) && !envelopeTarget(now.doc.media ?? [], now.doc.timelines[0]!, now.cells)) return bad('effect, in, out and envelope need a sound in the keyframe');
  edits.forEach(apply);
  const soundsOf = (s: FramesStageState) => touchedRuns(s.doc.timelines[0]!, s.cells).map((run) => frameSoundOf(run.key));
  if (shaped) {
    const wrong = soundsOf(now).some((s) => s.in >= s.out);
    if (wrong) return bad('in must be before out');
  }
  const before = soundsOf(r.picked);
  return soundsOf(now).some((s, i) => !sameFrameSound(s, before[i]!)) ? stateEdit('frames.sound', r.picked, now) : failOutcome(NOTHING_CHANGED);
}

// ---- Tweens ----

const CLASSIC_ONLY = ['rotate', 'times', 'scale', 'sync', 'snap', 'orient'] as const;

/** Os campos do Properties dados, na ordem do plano: ease, blend, rotate, times, scale, sync, snap, orient. */
function tweenEdits(args: Args): TweenEdit[] {
  const edits: TweenEdit[] = [];
  if (args.ease !== undefined) edits.push({ kind: 'ease', value: args.ease as number });
  if (args.blend !== undefined) edits.push({ kind: 'blend', blend: args.blend as 'distributive' | 'angular' });
  if (args.rotate !== undefined) edits.push({ kind: 'rotate', rotate: args.rotate as 'none' | 'auto' | 'cw' | 'ccw' });
  if (args.times !== undefined) edits.push({ kind: 'times', value: args.times as number });
  for (const kind of ['scale', 'sync', 'snap', 'orient'] as const) if (args[kind] !== undefined) edits.push({ kind, on: args[kind] as boolean });
  return edits;
}

/** Cada campo por planTweenEdit (edit null = já está assim, segue); devolve o estado e a ação do 1º que mudou. */
function applyTweenEdits(state: FramesStageState, edits: readonly TweenEdit[]): { state: FramesStageState; action: StepAction | null } {
  let now = state;
  let action: StepAction | null = null;
  for (const edit of edits) {
    const plan = planTweenEdit(now, edit);
    if (!plan) continue;
    now = applyFrames(plan.released, plan.result);
    action ??= plan.action;
  }
  return { state: now, action };
}

function createTween(editor: DocumentEditorState, state: FramesStageState, env: McpTimelineEnv, args: Args): McpOutcome<McpTimelineEdit> {
  const shape = args.type === 'shape';
  if (shape) {
    for (const key of CLASSIC_ONLY) if (args[key] !== undefined) return bad(`${key} is only for classic tweens`);
  } else if (args.blend !== undefined) return bad('blend is only for shape tweens');
  if (typeof args.times === 'number' && args.times > 0 && args.rotate !== 'cw' && args.rotate !== 'ccw') return bad('times needs rotate cw or ccw');
  const range = pickRange(state, args);
  if (!range.ok) return range;
  const r = range.value;
  const t = r.picked.doc.timelines[0]!;
  if (removeTweenEnabled(t, r.picked.cells)) return failOutcome('That range already has a tween. Use remove_tween or set_tween.');
  if (hasNoFrames(r)) return failOutcome(noFramesText(r));
  if (shape && !shapeTweenEnabled(t, r.picked.cells)) {
    return failOutcome('Create Shape Tween needs a shape or drawing object (not a group, symbol or text) in every keyframe of the range.');
  }
  const plan = planTweenCommand(r.picked, shape ? 'createShapeTween' : 'createClassicTween', env.now);
  if (!plan) return failOutcome(NOTHING_CHANGED);
  const made = applyFrames(plan.released, plan.result);
  // O tween clássico troca o conteúdo do keyframe por uma instância de um gráfico novo que o contém (+1 nível por chamada, e o Remove Tween deixa a instância): chamadas válidas em
  // laço passariam de MAX_NESTING_DEPTH. O de forma não converte nada.
  if (!shape && nestsTooDeepIn(editor, made.doc)) return failOutcome(nestingTooDeepText('Create Classic Tween'));
  return stateEdit(plan.action, r.picked, applyTweenEdits(made, tweenEdits(args)).state);
}

function setTween(state: FramesStageState, args: Args): McpOutcome<McpTimelineEdit> {
  const edits = tweenEdits(args);
  if (edits.length === 0) return bad('give ease, blend, rotate, times, scale, sync, snap or orient');
  const range = pickRange(state, args);
  if (!range.ok) return range;
  const r = range.value;
  const done = applyTweenEdits(r.picked, edits);
  if (done.action) return stateEdit(done.action, r.picked, done.state);
  return failOutcome(removeTweenEnabled(r.picked.doc.timelines[0]!, r.picked.cells) ? NOTHING_CHANGED : 'The range has no tween.');
}

function removeTween(state: FramesStageState, args: Args): McpOutcome<McpTimelineEdit> {
  const range = pickRange(state, args);
  if (!range.ok) return range;
  const plan = planTweenCommand(range.value.picked, 'removeTween');
  return plan ? stateEdit(plan.action, range.value.picked, applyFrames(plan.released, plan.result)) : failOutcome('The range has no tween.');
}

// ---- Navegação, reprodução e Document Properties ----

function goTo(world: McpWorld, state: FramesStageState, args: Args): McpOutcome<McpTimelineEdit> {
  const frame = args.frame as number;
  const outside = (count: number) => failOutcome(`Frame ${frame} is outside the timeline (1 to ${count}).`);
  const context = resolveTarget(world, { document: args.document }, { frame: false });
  if (!context.ok) return context;
  if (args.scene !== undefined) {
    const target = resolveTarget(world, { document: args.document, scene: args.scene }, { frame: false });
    if (!target.ok) return target;
    const count = Math.max(1, timelineFrameCount(target.value.timeline));
    if (frame > count) return outside(count);
    // A cena de agora, fora de símbolo, é o clique da régua; qualquer outro caso o renderer troca de cena e chama de novo.
    if (context.value.kind === 'symbol' || target.value.scene !== context.value.scene) return okOutcome({ kind: 'scene', scene: target.value.scene, frame });
  }
  const count = Math.max(1, timelineFrameCount(state.doc.timelines[0]!));
  if (frame > count) return outside(count);
  const next = goToFrame(state, frame - 1);
  return stateEdit(null, state, next ?? state);
}

/**
 * Os campos width, height, frameRate e backgroundColor conferidos como a janela Document Properties (checkStageSize, checkFrameRate, readColor); `required`
 * = pelo menos um (set_document_properties); o new_document os aceita todos ausentes. Não muta nada.
 */
export function readDocumentChange(args: Args, opts: { readonly required: boolean }): McpOutcome<DocumentPropertiesChange> {
  const given = ['width', 'height', 'frameRate', 'backgroundColor'].filter((k) => args[k] !== undefined);
  if (opts.required && given.length === 0) return bad('give width, height, frameRate or backgroundColor');
  const change: { -readonly [K in keyof DocumentPropertiesChange]: DocumentPropertiesChange[K] } = {};
  for (const axis of ['width', 'height'] as const) {
    if (args[axis] === undefined) continue;
    const size = checkStageSize(String(args[axis]), 'pixels');
    if (!size.ok) return failOutcome(size.alert);
    change[axis] = size.px;
  }
  if (args.frameRate !== undefined) {
    const fps = checkFrameRate(String(args.frameRate));
    if (!fps.ok) return failOutcome(fps.alert);
    change.frameRate = fps.fps;
  }
  if (args.backgroundColor !== undefined) {
    const color = readColor(args.backgroundColor, 'backgroundColor');
    if (!color.ok) return color;
    change.backgroundColor = color.value;
  }
  return okOutcome(change);
}

function documentProperties(args: Args): McpOutcome<McpTimelineEdit> {
  const change = readDocumentChange(args, { required: true });
  return change.ok ? okOutcome({ kind: 'document', change: change.value }) : change;
}

// ---- Despacho ----

/**
 * Uma ferramenta da Timeline. null = `name` não é da Timeline. Ordem: argumentos (checkToolArguments) → documento (`document` que não é o da frente →
 * notFrontText; nenhum aberto → "No document is open.") → env.busy: 'modal', 'drag', 'textEdit' recusam com MCP_BUSY_TEXT; 'playing' devolve stopFirst
 * (menos play, stop e set_document_properties) → a ferramenta. Lê editorFramesState(editor) do da frente; nunca muta nada. Edição de grupo no lugar e de
 * símbolo valem (como na Timeline: os planos tratam `scope` e a lente do símbolo).
 */
export function runTimelineTool(world: McpWorld, env: McpTimelineEnv, name: string, args: Args): McpOutcome<McpTimelineEdit> | null {
  if (!isTimelineTool(name)) return null;
  const def = MCP_TIMELINE_TOOLS.find((t) => t.name === name)!;
  const invalid = checkToolArguments(def, args);
  if (invalid !== null) return failOutcome(invalid);
  const found = resolveDocument(world, args);
  if (!found.ok) return found;
  if (found.value.id !== world.front) return failOutcome(notFrontText(found.value.id));
  const busy: McpBusy | null = env.busy;
  if (busy && busy !== 'playing') return failOutcome(MCP_BUSY_TEXT[busy]);
  if (busy === 'playing' && name !== 'play' && name !== 'stop' && name !== 'set_document_properties') return okOutcome({ kind: 'stopFirst' });
  const state = editorFramesState(found.value.editor);

  switch (name) {
    case 'insert_layer':
      return insertLayer(state, args);
    case 'delete_layer':
      return deleteLayer(state, args);
    case 'set_layer':
      return setLayer(state, args);
    case 'move_layer':
      return moveLayer(state, args);
    case 'insert_frames':
      return frameCommand(state, args, () => 'insertFrame', () => NOTHING_CHANGED);
    case 'insert_keyframe':
      return insertKeyframe(state, args);
    case 'remove_frames':
      return frameCommand(state, args, () => 'removeFrames', (r) => (hasNoFrames(r) ? noFramesText(r) : NOTHING_CHANGED));
    case 'clear_keyframe':
      return frameCommand(state, args, () => 'clearKeyframe', () => 'There is no keyframe to clear in that range.');
    case 'set_frame_label':
      return setFrameLabel(state, args);
    case 'set_frame_sound':
      return setFrameSound(state, args, found.value.file.name);
    case 'create_tween':
      return createTween(found.value.editor, state, env, args);
    case 'set_tween':
      return setTween(state, args);
    case 'remove_tween':
      return removeTween(state, args);
    case 'go_to_frame':
      return goTo(world, state, args);
    case 'play':
      return okOutcome({ kind: 'playback', play: true });
    case 'stop':
      return okOutcome({ kind: 'playback', play: false });
    case 'set_document_properties':
      return documentProperties(args);
  }
}

/**
 * O resultado MCP depois de o App aplicar: ok → structuredContent { document, action: nome da linha do History (ou null), scene: nome da cena (ou null
 * dentro de um símbolo), symbol: nome do símbolo em edição ou null, frame: o quadro atual (a partir de 1), layer: { index, name } da atual, frameCount,
 * playing, layerCreated?: { index, id, name } }; erro → isError.
 */
export function timelineResult(edit: McpOutcome<McpTimelineEdit>, after: McpWorld, playing: boolean): McpToolResult {
  if (!edit.ok) return { content: [{ type: 'text', text: edit.message }], isError: true };
  const target = resolveTarget(after, {}, { frame: false });
  if (!target.ok) return { content: [{ type: 'text', text: target.message }], isError: true };
  const { doc, timeline, kind, scene, symbolId, entry } = target.value;
  const e = edit.value;
  const action: StepAction | null = e.kind === 'state' ? e.action : e.kind === 'document' ? 'document.modify' : null;
  const current = entry.editor.stage.layers.current;
  const created = e.kind === 'state' && e.createdLayer !== undefined ? timeline.layers.findIndex((l) => l.id === e.createdLayer) : -1;
  const structured = {
    document: after.front,
    action: action ? STEP_ACTIONS[action] : null,
    scene: kind === 'scene' ? (doc.timelines[scene]?.name ?? null) : null,
    symbol: symbolId === null ? null : (libraryOf(doc).find((s) => s.id === symbolId)?.name ?? null),
    frame: entry.editor.stage.frame + 1,
    layer: { index: current, name: timeline.layers[current]?.name ?? null },
    frameCount: timelineFrameCount(timeline),
    playing,
    ...(created >= 0 ? { layerCreated: { index: created, id: timeline.layers[created]!.id, name: timeline.layers[created]!.name } } : {}),
  };
  return { content: [{ type: 'text', text: JSON.stringify(structured) }], structuredContent: structured };
}
