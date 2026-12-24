// Refaz os cenários `tx-*` do original (o roteiro de ações tx-*.json) com a pilha real (history.ts) e o estado
// {documento, sessão, seleção}, como o hook useTextEdit do App faz com a interface: cada gesto chama a cola de textFlow.ts, grava o passo
// de Desfazer ANTES de aplicar o estado e encerra a soma quando o gesto é uma linha Select do original. Precedente: layerScenario.ts.
import { createDocument, frameContentAt, type Doc, type GroupElement } from '../document';
import { groupsOnly } from '../group';
import type { Point } from '../geometry';
import { placeKeySelection } from '../multiFrame';
import { commitStageSelection } from '../multiLayer';
import { emptyHistory, endMerge, historyRows, record, redo, undo, type History } from './../history';
import { stepRecord } from '../historyPanel';
import { caretBox, indexAt } from './caret';
import { textKeyCommand, type KeyInput } from './edit';
import { textOf, type TextRun } from './field';
import type { FontEnvironment } from './fonts';
import { layoutText } from './layout';
import {
  applyTextProps, copyOf, createField, cutSelection, deleteKey, editedElement, enterAt, enterByDouble, exitEdit, growByHandle, moveKey, pasteInto, pasteStage, resizeByHandle, selectAllKey,
  scrollByHandle, selectWordAt, setSelection, textTarget, typeText, type TextState, type TextStep,
} from './textFlow';
import type { TextChange, TextTarget } from './textProps';
import { planTextPress, type TextPress, type TextToolAttributes } from './textTool';
import { IDENTITY, applyMatrix, invert } from '../affine';

export const key = (k: string, mods: Partial<Omit<KeyInput, 'key' | 'code'>> = {}): KeyInput => ({ key: k, code: k, ctrl: false, shift: false, alt: false, meta: false, ...mods });

export class TextSim {
  state: TextState;
  h: History<TextState> = emptyHistory();
  /** A área de transferência do Flush (os trechos) e a do sistema (o texto). */
  clip: { text: string; runs: readonly TextRun[] } | null = null;
  constructor(
    readonly env: FontEnvironment,
    public attrs: TextToolAttributes,
    readonly color = '#000000',
    doc: Doc = createDocument('t.fla'),
    readonly layer = 0,
    readonly frame = 0,
  ) {
    this.state = { doc, session: null, selection: null };
  }

  protected apply(s: TextStep | null): boolean {
    if (!s) return false;
    if (s.action) this.h = record(this.h, this.state, stepRecord(s.action));
    if (s.endMerge) this.h = endMerge(this.h);
    this.state = s.state;
    if (s.echo) this.h = record(this.h, this.state, stepRecord(s.echo));
    return true;
  }

  rows = (): string[] => historyRows(this.h).map((r) => r.name);
  elements = (): readonly GroupElement[] => frameContentAt(this.state.doc, this.layer, this.frame)!.elements;
  /** O texto de cada campo de texto da camada. */
  texts = (): string[] => this.elements().flatMap((e) => (e.text ? [textOf(e.text)] : []));
  /** A caixa de um campo (a área com a margem) levada pela matriz: [left, top, largura, altura]. */
  box(e: GroupElement): [number, number, number, number] {
    const t = e.text!;
    const m = e.matrix ?? IDENTITY;
    return [m.tx + t.area.minX - 2, m.ty + t.area.minY - 2, t.area.maxX - t.area.minX + 4, t.area.maxY - t.area.minY + 4];
  }

  /** O ponto de palco no meio da linha, no limite de letra `index` do campo `element`. */
  pointAt(element: number, index: number): Point {
    const e = this.elements()[element]!;
    const layout = layoutText(e.text!, this.env, { editing: this.state.session?.element === element });
    const c = caretBox(e.text!, layout, this.env, index);
    return applyMatrix(e.matrix ?? IDENTITY, [c.x, (c.top + c.bottom) / 2]);
  }

  private indexUnder(element: number, p: Point): number {
    const e = this.elements()[element]!;
    const inv = invert(e.matrix ?? IDENTITY)!;
    const layout = layoutText(e.text!, this.env, { editing: this.state.session?.element === element });
    return indexAt(e.text!, layout, this.env, applyMatrix(inv, p));
  }

  /** O clique (sem `end`) ou o arraste da Text. */
  textPress(start: Point, end: Point | null = null): TextPress['kind'] {
    const plan = planTextPress({ view: this.state.doc, layer: this.layer, frame: this.frame, hasSelection: this.state.selection !== null, session: this.state.session, p: start, pixel: 1, env: this.env });
    switch (plan.kind) {
      case 'exit':
        this.apply(exitEdit(this.state, this.env, false));
        break;
      case 'caret': {
        const s = this.state.session!;
        const to = end ? this.indexUnder(s.element, end) : plan.index;
        this.apply(setSelection(this.state, plan.index, to));
        break;
      }
      case 'handle':
        if (end) this.apply(resizeByHandle(this.state, end, this.env));
        break;
      case 'deselect':
        this.apply({ state: { ...this.state, doc: commitStageSelection(this.state.doc, this.state.selection), selection: null }, action: null, endMerge: true });
        break;
      case 'enter':
        this.apply(enterAt(this.state, plan.layer, this.frame, plan.element, plan.index));
        break;
      case 'create':
        this.apply(createField(this.state, this.layer, this.frame, this.attrs, this.color, this.env, start, end));
        break;
      default:
    }
    return plan.kind;
  }

  /** O texto já composto (o que o input da caixa escondida entrega). */
  type(text: string): boolean {
    return this.apply(typeText(this.state, text, this.env));
  }

  /** Uma tecla da edição pela tabela de teclas (textKeyCommand); as de caractere vão por `type`. */
  press(k: KeyInput): boolean {
    const cmd = textKeyCommand(k);
    if (!cmd) return false;
    switch (cmd.kind) {
      case 'newline':
        return this.apply(typeText(this.state, '\r', this.env));
      case 'delete':
        return this.apply(deleteKey(this.state, cmd.direction, this.env));
      case 'move':
        return this.apply(moveKey(this.state, cmd.move, cmd.extend, this.env));
      case 'selectAll':
        return this.apply(selectAllKey(this.state));
      case 'exit':
        return this.apply(exitEdit(this.state, this.env, true));
      case 'copy':
        this.clip = copyOf(this.state);
        return this.clip !== null;
      case 'cut':
        this.clip = copyOf(this.state);
        return this.apply(cutSelection(this.state, this.env));
      case 'paste':
        return this.clip ? this.apply(pasteInto(this.state, this.clip.text, this.env, this.clip.runs)) : false;
      case 'undo':
        return this.undo();
      case 'redo':
        return this.redo();
      default:
        return false;
    }
  }

  /** Ctrl+V com texto de outro programa na edição. */
  pasteSystem(text: string): boolean {
    return this.apply(pasteInto(this.state, text, this.env));
  }

  /** O duplo clique da Text na edição: a palavra sob p. */
  doubleClickWord(p: Point): boolean {
    const s = this.state.session!;
    return this.apply(selectWordAt(this.state, this.indexUnder(s.element, p)));
  }

  /** O duplo clique da Selection num campo (o que estava selecionado antes decide o cursor). */
  selectionDoubleClick(element: number, p: Point): void {
    const wasSelected = (this.state.selection?.groups ?? []).includes(element);
    this.apply(enterByDouble(this.state, this.layer, this.frame, element, p, wasSelected, this.env));
  }

  /** Um clique da Selection num campo: o campo fica selecionado. */
  selectField(element: number): void {
    const content = frameContentAt(this.state.doc, this.layer, this.frame)!;
    this.state = { ...this.state, selection: placeKeySelection(this.frame, { layer: this.layer, frame: this.frame }, groupsOnly(content.shape, [element])) };
  }

  growHandle(): boolean {
    return this.apply(growByHandle(this.state, this.env));
  }

  pasteStageText(text: string, center: Point): boolean {
    return this.apply(pasteStage(this.state, this.layer, this.frame, text, this.attrs, this.color, this.env, center));
  }

  undo(): boolean {
    const r = undo(this.h, this.state);
    if (!r) return false;
    this.h = r.history;
    this.state = r.present;
    return true;
  }

  redo(): boolean {
    const r = redo(this.h, this.state);
    if (!r) return false;
    this.h = r.history;
    this.state = r.present;
    return true;
  }

  edited = (): GroupElement | null => editedElement(this.state);
}

/** O TextSim com as mudanças do Properties e do menu Text (cada uma pelo textFlow.applyTextProps, como o hook useTextProps do App). */
export class TextPropsSim extends TextSim {
  /** O alvo de agora (a edição, os campos escolhidos ou a Text). */
  target = (textToolActive = true): TextTarget | null => textTarget(this.state, this.attrs, textToolActive);

  /** Uma mudança do Properties, do menu ou de um atalho; true se mudou algo (o documento, a sessão ou os atributos da Text). */
  change(c: TextChange): boolean {
    const r = applyTextProps(this.state, this.attrs, c, this.env);
    const attrsChanged = r.attrs !== this.attrs;
    this.attrs = r.attrs;
    return this.apply(r.step) || attrsChanged;
  }

  /** Escolhe vários campos de uma vez (Shift+clique). */
  selectFields(...elements: number[]): void {
    const content = frameContentAt(this.state.doc, this.layer, this.frame)!;
    this.state = { ...this.state, selection: placeKeySelection(this.frame, { layer: this.layer, frame: this.frame }, groupsOnly(content.shape, elements)) };
  }

  /** Shift+duplo clique na alça. */
  scrollHandle(): boolean {
    return this.apply(scrollByHandle(this.state, this.env));
  }
}
