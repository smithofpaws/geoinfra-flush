// O hook da ferramenta Text no App (precedente: stageClipboardActions.ts). Roteia as teclas, o texto da caixa escondida, o Ctrl+C/X/V com a
// área de transferência do sistema, o aperto e o arraste da Text no palco, o Esc e a saída por troca de ferramenta, e grava o `checkpoint` de cada
// passo. Nenhuma regra: tudo vem de src/core/text (textFlow.ts, textTool.ts, edit.ts). Cada gesto devolve um TextStep; aqui só se aplica.
import { useRef } from 'react';
import type { Doc } from '../core/document';
import type { Point } from '../core/geometry';
import type { StepAction } from '../core/historyPanel';
import type { ToolbarPaint } from '../core/repaint';
import type { PlacedSelection } from '../core/selection';
import { commitStageSelection } from '../core/multiLayer';
import type { ToolId } from '../core/tools';
import { frameContentAt } from '../core/document';
import { indexAt } from '../core/text/caret';
import { clipboardText, normalizeTypedText, textKeyCommand, type TextEditSession } from '../core/text/edit';
import type { TextRun } from '../core/text/field';
import { IDENTITY, applyMatrix, invert } from '../core/affine';
import {
  copyOf, createField, cutSelection, deleteKey, editedElement, enterAt, enterByDouble, exitEdit, growByHandle, moveKey, pasteInto, pasteStage, resizeByHandle, selectAllKey, selectWordAt,
  scrollByHandle, setSelection as setTextSelection, typeText, type TextState, type TextStep,
} from '../core/text/textFlow';
import { hitsTextHandle, planTextPress, handleOf, textColorOf, textHoverAt, type TextPress, type TextToolAttributes } from '../core/text/textTool';
import { hitsText } from '../core/text/element';
import { editLayoutOf, fontEnvironment } from './fontCache';

/** O que o palco usa da edição de texto (StageArea): o plano do aperto, o efeito dele, o arraste, o duplo clique, o cursor e a caixa escondida. */
export interface TextStageProps {
  readonly session: TextEditSession | null;
  /** O que um aperto da Text em `p` faria (sem efeito); `pixel` = 1 / zoom. */
  plan(p: Point, pixel: number): TextPress;
  /** O efeito do aperto: 'exit', 'deselect', 'enter' e 'caret' agem já; 'create' e 'handle' esperam a soltura. */
  press(plan: TextPress): void;
  /** O arraste que começou num 'caret': o trecho vai da âncora ao limite de letra sob `p`. */
  dragSelect(anchor: number, p: Point): void;
  /** Soltou: o campo novo (clique ou arraste) ou a largura nova pela alça. */
  release(plan: TextPress, start: Point, end: Point): void;
  /** O duplo clique da Text na edição: volta a crescer (alça quadrada) ou escolhe a palavra. */
  doubleClick(p: Point, pixel: number, shift?: boolean): void;
  hover(p: Point, pixel: number): 'create' | 'text' | 'handle';
  /** O duplo clique da Selection num campo: entra com a Text. */
  enterByDoubleClick(layer: number, element: number, p: Point, wasSelected: boolean): void;
  /** O texto já composto que a caixa escondida entrega. */
  typed(text: string): void;
  /** A posição do cursor de uma sessão no palco (para pôr a caixa escondida); null = sem campo. */
  indexAt(p: Point): number | null;
}

export interface TextEditActions {
  readonly stage: TextStageProps;
  /** keydown com a edição aberta: true = consumida (preventDefault só quando não é 'type'). */
  onKey(e: KeyboardEvent): boolean;
  /** Os itens do Edit com a edição aberta (Cut, Copy, Paste in Center, Select All, Deselect All): true = consumido. */
  runMenu(label: string): boolean;
  /** Sai da edição (Esc = select true; clique fora, troca de ferramenta, quadro, camada, cena, documento = false). */
  exit(select: boolean): void;
  /** Ctrl+V fora da edição com texto do sistema: cria o campo (true) ou não há texto (false: o Paste do palco segue). */
  pasteSystemText(): Promise<boolean>;
}

export interface TextEditArgs {
  readonly view: Doc;
  readonly setView: (doc: Doc) => void;
  readonly selection: PlacedSelection | null;
  readonly setSelection: (selection: PlacedSelection | null) => void;
  readonly session: TextEditSession | null;
  readonly setSession: (session: TextEditSession | null) => void;
  /** A camada e o quadro em que o palco age (activeLayer e stageFrame do App). */
  readonly layer: number;
  readonly frame: number;
  readonly attrs: TextToolAttributes;
  readonly toolbar: ToolbarPaint;
  readonly checkpoint: (action: StepAction) => void;
  readonly endNudge: () => void;
  readonly step: (direction: 'undo' | 'redo') => void;
  readonly platform: string;
  readonly setTool: (tool: ToolId) => void;
  readonly selectLayer: (layer: number) => void;
  readonly onBlocked: () => void;
  readonly onInterpolated: () => void;
  /** O centro do palco (onde nasce o campo colado de fora). */
  readonly stageCenter: () => Point;
}

export function useTextEdit(args: TextEditArgs): TextEditActions {
  // Tudo lê o estado de agora: o texto da caixa escondida e as teclas chegam entre duas renderizações.
  const latest = useRef(args);
  latest.current = args;
  /** O que o Ctrl+C do Flush guardou: os trechos (o texto do sistema é o puro, e o Ctrl+V só usa os trechos se o sistema ainda tem o que ele gravou). */
  const clip = useRef<{ readonly text: string; readonly runs: readonly TextRun[] } | null>(null);

  const stateOf = (): TextState => ({ doc: latest.current.view, session: latest.current.session, selection: latest.current.selection });

  /** Grava o passo de Desfazer antes (se há) e aplica o estado novo; o estado de agora já vale para o gesto seguinte antes da renderização. */
  const apply = (next: TextStep | null): boolean => {
    if (!next) return false;
    const a = latest.current;
    if (next.action) a.checkpoint(next.action);
    if (next.endMerge) a.endNudge();
    if (next.state.doc !== a.view) a.setView(next.state.doc);
    if (next.state.selection !== a.selection) a.setSelection(next.state.selection);
    if (next.state.session !== a.session) a.setSession(next.state.session);
    latest.current = { ...a, view: next.state.doc, selection: next.state.selection, session: next.state.session };
    return true;
  };

  const writeClip = (text: string, runs: readonly TextRun[]) => {
    clip.current = { text, runs };
    window.host?.writeClipboardText?.(clipboardText(text, latest.current.platform));
  };

  /** Ctrl+V na edição: os trechos do Flush se o sistema ainda tem o texto que ele gravou; senão o texto puro de fora. */
  const paste = async (): Promise<void> => {
    const system = (await window.host?.readClipboardText?.()) ?? '';
    const own = clip.current;
    if (own && normalizeTypedText(system) === own.text) apply(pasteInto(stateOf(), '', fontEnvironment(), own.runs));
    else if (system !== '') apply(pasteInto(stateOf(), system, fontEnvironment()));
  };

  const copy = (): boolean => {
    const c = copyOf(stateOf());
    if (c) writeClip(c.text, c.runs);
    return true;
  };
  const cut = (): boolean => {
    const c = copyOf(stateOf());
    if (c) {
      writeClip(c.text, c.runs);
      apply(cutSelection(stateOf(), fontEnvironment()));
    }
    return true;
  };

  /** O campo em edição e o ponto nas coordenadas dele. */
  const indexUnder = (p: Point): number | null => {
    const s = stateOf();
    const e = editedElement(s);
    const inv = e && invert(e.matrix ?? IDENTITY);
    if (!e?.text || !inv) return null;
    return indexAt(e.text, editLayoutOf(e.text), fontEnvironment(), applyMatrix(inv, p));
  };

  const stage: TextStageProps = {
    get session() {
      return latest.current.session;
    },
    plan: (p, pixel) => {
      const a = latest.current;
      return planTextPress({ view: a.view, layer: a.layer, frame: a.frame, hasSelection: a.selection !== null, session: a.session, p, pixel, env: fontEnvironment() });
    },
    press: (plan) => {
      const a = latest.current;
      const s = stateOf();
      if (plan.kind === 'blocked') a.onBlocked();
      else if (plan.kind === 'interpolated') a.onInterpolated();
      else if (plan.kind === 'exit') apply(exitEdit(s, fontEnvironment(), false));
      // A seleção levantada funde antes de ser solta: a Eyedropper passa à Text sem soltar e a repintura ou o movimento se perderiam.
      else if (plan.kind === 'deselect') apply({ state: { ...s, doc: commitStageSelection(a.view, a.selection), selection: null }, action: null, endMerge: true });
      else if (plan.kind === 'enter') {
        a.selectLayer(plan.layer);
        apply(enterAt(s, plan.layer, a.frame, plan.element, plan.index));
      } else if (plan.kind === 'caret') apply(setTextSelection(s, plan.index, plan.index));
    },
    dragSelect: (anchor, p) => {
      const s = stateOf();
      const index = indexUnder(p);
      if (index === null || !s.session || (s.session.anchor === anchor && s.session.caret === index)) return;
      apply(setTextSelection(s, anchor, index));
    },
    release: (plan, start, end) => {
      const a = latest.current;
      const s = stateOf();
      if (plan.kind === 'create') {
        apply(createField(s, a.layer, a.frame, a.attrs, textColorOf(a.toolbar), fontEnvironment(), start, end));
      } else if (plan.kind === 'handle' && (end[0] !== start[0] || end[1] !== start[1])) apply(resizeByHandle(s, end, fontEnvironment()));
    },
    doubleClick: (p, pixel, shift) => {
      const s = stateOf();
      const e = editedElement(s);
      if (!e?.text) return;
      // Shift+duplo clique na alça do Dynamic/Input liga o Scrollable (Text Property).
      if (shift && hitsTextHandle(e, p, pixel)) apply(scrollByHandle(s, fontEnvironment()));
      else if (hitsTextHandle(e, p, pixel) && handleOf(e.text) === 'square') apply(growByHandle(s, fontEnvironment()));
      else if (hitsText(e, p, pixel)) {
        const index = indexUnder(p);
        if (index !== null) apply(selectWordAt(s, index));
      }
    },
    hover: (p, pixel) => {
      const a = latest.current;
      return textHoverAt({ view: a.view, layer: a.layer, frame: a.frame, session: a.session, p, pixel, env: fontEnvironment() });
    },
    enterByDoubleClick: (layer, element, p, wasSelected) => {
      const a = latest.current;
      a.setTool('text');
      a.selectLayer(layer);
      apply(enterByDouble(stateOf(), layer, a.frame, element, p, wasSelected, fontEnvironment()));
    },
    typed: (text) => {
      apply(typeText(stateOf(), text, fontEnvironment()));
    },
    indexAt: indexUnder,
  };

  const exit = (select: boolean): void => {
    if (latest.current.session) apply(exitEdit(stateOf(), fontEnvironment(), select));
  };

  const onKey = (e: KeyboardEvent): boolean => {
    if (!latest.current.session) return false;
    const cmd = textKeyCommand({ key: e.key, code: e.code, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey });
    if (!cmd) return false;
    // O texto das teclas de caractere chega pelo input da caixa escondida (composição e teclas mortas): aqui só se impede o atalho.
    if (cmd.kind === 'type') return true;
    e.preventDefault();
    const env = fontEnvironment();
    const s = stateOf();
    switch (cmd.kind) {
      case 'move':
        apply(moveKey(s, cmd.move, cmd.extend, env));
        break;
      case 'delete':
        apply(deleteKey(s, cmd.direction, env));
        break;
      case 'newline':
        apply(typeText(s, '\r', env));
        break;
      case 'selectAll':
        apply(selectAllKey(s));
        break;
      case 'exit':
        exit(true);
        break;
      case 'copy':
        copy();
        break;
      case 'cut':
        cut();
        break;
      case 'paste':
        if (!e.repeat) void paste();
        break;
      case 'undo':
        latest.current.step('undo');
        break;
      case 'redo':
        latest.current.step('redo');
        break;
      default:
    }
    return true;
  };

  const runMenu = (label: string): boolean => {
    if (!latest.current.session) return false;
    if (label === 'Cut') return cut();
    if (label === 'Copy') return copy();
    if (label === 'Paste in Center') {
      void paste();
      return true;
    }
    if (label === 'Select All') return apply(selectAllKey(stateOf())) || true;
    if (label === 'Deselect All') {
      const s = stateOf();
      return s.session ? apply(setTextSelection(s, s.session.caret, s.session.caret)) || true : false;
    }
    return false;
  };

  const pasteSystemText = async (): Promise<boolean> => {
    const text = (await window.host?.readClipboardText?.()) ?? '';
    if (normalizeTypedText(text) === '') return false;
    const a = latest.current;
    // A seleção levantada funde antes (senão o desenho solto se perde sem passo de Desfazer); o checkpoint do apply guarda o estado de antes.
    const merged: TextState = { ...stateOf(), doc: commitStageSelection(a.view, a.selection), selection: null };
    if (!frameContentAt(merged.doc, a.layer, a.frame)) return false;
    return apply(pasteStage(merged, a.layer, a.frame, text, a.attrs, textColorOf(a.toolbar), fontEnvironment(), a.stageCenter()));
  };

  return { stage, onKey, runMenu, exit, pasteSystemText };
}

