// O hook do Properties e do menu Text no App (precedente: textEditActions.ts). Monta o alvo (a edição, os campos escolhidos ou a Text), aplica
// cada TextChange pelo `applyTextProps` do core, grava o `checkpoint` do passo e roteia o menu Text e a cor da barra, do Color e do Swatches para o
// texto. Nenhuma regra: tudo vem de src/core/text (textFlow.ts, textProps.ts, textMenu.ts, textPanel.ts).
import type { Doc } from '../core/document';
import type { StepAction } from '../core/historyPanel';
import type { PaintChange } from '../core/repaint';
import type { PlacedSelection } from '../core/selection';
import type { ScriptVersion } from '../core/publish';
import type { TextEditSession } from '../core/text/edit';
import { applyTextProps, scrollByHandle, textTarget, type TextState, type TextStep } from '../core/text/textFlow';
import { textMenuChange, textMenuState, TEXT_MENU_COMMANDS, type TextMenuState } from '../core/text/textMenu';
import { textPanelView, type TextPanelView } from '../core/text/textPanel';
import type { TextChange, TextTarget } from '../core/text/textProps';
import type { TextToolAttributes } from '../core/text/textTool';
import { fontEnvironment } from './fontCache';

export interface TextPropsArgs {
  readonly view: Doc;
  readonly setView: (doc: Doc) => void;
  readonly selection: PlacedSelection | null;
  readonly setSelection: (selection: PlacedSelection | null) => void;
  readonly session: TextEditSession | null;
  readonly setSession: (session: TextEditSession | null) => void;
  readonly attrs: TextToolAttributes;
  readonly setAttrs: (attrs: TextToolAttributes) => void;
  /** A Text é a ferramenta ativa (o alvo cai nos atributos dela quando nada de texto está escolhido). */
  readonly textToolActive: boolean;
  readonly script: ScriptVersion;
  readonly checkpoint: (action: StepAction) => void;
  readonly endNudge: () => void;
}

export interface TextPropsActions {
  /** O alvo de agora; null = nada de texto (o menu vale a Text). */
  readonly target: TextTarget | null;
  /** O que o Properties mostra (null = o painel de texto não aparece). */
  readonly panel: TextPanelView | null;
  readonly menuState: TextMenuState;
  /** Uma mudança do Properties, do menu ou de um atalho: true se mudou algo. */
  apply(change: TextChange): boolean;
  /** Um item do menu Text pelo `command` (ou rótulo); false = não é do Text. O Font vem de `font`. */
  menu(command: string): boolean;
  font(family: string, style: string | null): boolean;
  /** A cor de preenchimento da barra, do Color ou do Swatches: true = consumida (o alvo é texto: o gradiente e o resto não mudam nada). */
  paint(change: PaintChange): boolean;
  /** Shift+duplo clique na alça do Dynamic/Input. */
  scrollHandle(): boolean;
}

/** `panelWanted`: o Properties do texto aparece (campo escolhido, em edição ou a Text sem nada). */
export function useTextProps(args: TextPropsArgs): TextPropsActions {
  const state = (): TextState => ({ doc: args.view, session: args.session, selection: args.selection });
  const target = textTarget(state(), args.attrs, args.textToolActive);
  const env = fontEnvironment();

  const commit = (step: TextStep | null): boolean => {
    if (!step) return false;
    if (step.action) args.checkpoint(step.action);
    if (step.endMerge) args.endNudge();
    if (step.state.doc !== args.view) args.setView(step.state.doc);
    if (step.state.selection !== args.selection) args.setSelection(step.state.selection);
    if (step.state.session !== args.session) args.setSession(step.state.session);
    return true;
  };

  const apply = (change: TextChange): boolean => {
    const r = applyTextProps(state(), args.attrs, change, fontEnvironment());
    if (r.attrs !== args.attrs) args.setAttrs(r.attrs);
    return commit(r.step) || r.attrs !== args.attrs;
  };

  const menu = (command: string): boolean => {
    const cmd = TEXT_MENU_COMMANDS[command];
    if (!cmd) return false;
    apply(textMenuChange(cmd, target));
    return true;
  };

  return {
    target,
    panel: target ? textPanelView(target, env.catalog, env, args.script) : null,
    menuState: textMenuState(target, args.attrs),
    apply,
    menu,
    font: (family, style) => {
      apply(textMenuChange({ kind: 'font', family, style }));
      return true;
    },
    paint: (change) => {
      if (!target || target.kind === 'tool') return false;
      if (change.kind === 'fillColor') apply({ kind: 'fillColor', color: change.color });
      // Gradiente, sem cor e traço não mudam o texto (nem linha no History).
      return true;
    },
    scrollHandle: () => commit(scrollByHandle(state(), fontEnvironment())),
  };
}
