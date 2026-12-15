// O hook do Properties e do menu Text no App (precedente: textEditActions.ts). Monta o alvo (a edição, os campos escolhidos ou a Text), aplica
// cada TextChange pelo `applyTextProps` do core, grava o `checkpoint` do passo e roteia o menu Text e a cor da barra, do Color e do Swatches para o
// texto. Nenhuma regra: tudo vem de src/core/text (textFlow.ts, textProps.ts, textMenu.ts, textPanel.ts); o que mora aqui é a ORDEM: a mudança que traz uma face
// ainda não lida espera o arquivo chegar (a fila `createFontGate`) e só então aplica, porque sem ele o layout pula as letras do trecho e a caixa sai curta.
import { useMemo, useRef } from 'react';
import { flushSync } from 'react-dom';
import type { Doc } from '../core/document';
import { unfocusDocument, type EditScope } from '../core/editInPlace';
import type { StepAction } from '../core/historyPanel';
import type { PaintChange } from '../core/repaint';
import type { PlacedSelection } from '../core/selection';
import type { ScriptVersion } from '../core/publish';
import type { TextEditSession } from '../core/text/edit';
import { faceKey } from '../core/text/fonts';
import type { FontFaceInfo } from '../core/text/sfnt';
import { applyTextProps, scrollByHandle, textPropsFaces, textTarget, type TextState, type TextStep } from '../core/text/textFlow';
import { textMenuChange, textMenuState, TEXT_MENU_COMMANDS, type TextMenuState } from '../core/text/textMenu';
import { textPanelView, type TextPanelView } from '../core/text/textPanel';
import type { TextChange, TextTarget } from '../core/text/textProps';
import type { TextToolAttributes } from '../core/text/textTool';
import { ensureFontFaces, fontEnvironment } from './fontCache';

export interface TextPropsArgs {
  /** O documento do nível de símbolo, sem o foco da edição no lugar (`view` é ele com o foco de `scope`): o que o `checkpoint` guarda em `before.doc`. */
  readonly doc: Doc;
  /** O grupo em edição no lugar (null = a cena ou o símbolo inteiro). */
  readonly scope: EditScope | null;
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
  /** `before.doc`: o documento que o passo guarda no lugar do atual (a linha repetida da Family digitada guarda o novo). */
  readonly checkpoint: (action: StepAction, before?: { readonly doc?: Doc }) => void;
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

export interface FontGate {
  /**
   * Aplica já quando nada espera e `needs()` é vazio; senão entra na fila. Na vez dela as faces são pedidas de novo (`needs` lê o estado de agora, com o que as mudanças de antes
   * já trocaram: a Arial que a anterior pôs no trecho muda a face que um Bold pede), lê as que faltam (a falha de leitura não prende a fila) e chama `apply` dentro do `flush`.
   */
  run(needs: () => readonly FontFaceInfo[], apply: () => void): void;
}

/**
 * A fila das mudanças do texto que esperam arquivo de fonte. A leitura de cada uma começa já (as faces chegam em paralelo), mas a aplicação segue a ordem de chegada das mudanças,
 * também a de quem não tem face a ler: o estado de uma não pode passar na frente do de outra. Fila vazia e nada a ler = aplica na hora, no mesmo gesto.
 * `flush` roda a aplicação e deixa a interface renderizada com o resultado antes de a mudança seguinte olhar o estado (o `flushSync` do React: as mudanças da fila saem em
 * microtarefas seguidas, sem renderização entre elas).
 */
export function createFontGate(load: (faces: readonly FontFaceInfo[]) => Promise<unknown>, flush: (apply: () => void) => void = (apply) => apply()): FontGate {
  let tail: Promise<void> = Promise.resolve();
  let waiting = 0;
  return {
    run(needs, apply) {
      const faces = needs();
      if (waiting === 0 && faces.length === 0) {
        apply();
        return;
      }
      waiting++;
      // O que já foi pedido a `load` (a que não abre fica sem arquivo e continuaria em `needs`: a lista não pode voltar a pedi-la).
      const asked = new Set(faces.map(faceKey));
      const unasked = () => needs().filter((f) => !asked.has(faceKey(f)));
      const read = faces.length > 0 ? load(faces).catch(() => undefined) : Promise.resolve();
      tail = tail.then(async () => {
        try {
          await read;
          for (let more = unasked(); more.length > 0; more = unasked()) {
            for (const f of more) asked.add(faceKey(f));
            await load(more).catch(() => undefined);
          }
          flush(apply);
        } catch (error) {
          console.error('A mudança do texto não pôde ser aplicada:', error);
        } finally {
          waiting--;
        }
      });
    },
  };
}

/** `panelWanted`: o Properties do texto aparece (campo escolhido, em edição ou a Text sem nada). */
export function useTextProps(args: TextPropsArgs): TextPropsActions {
  const state = (a: TextPropsArgs): TextState => ({ doc: a.view, session: a.session, selection: a.selection });
  const target = textTarget(state(args), args.attrs, args.textToolActive);
  const env = fontEnvironment();
  // A mudança que espera a fonte aplica no render de depois: o que vale é o `args` mais novo, não o do gesto. A fila aplica dentro do flushSync: a renderização
  // renova este `args` (o documento, a seleção e o `checkpoint` com o resultado da mudança) antes de a seguinte da fila ler o estado.
  const latest = useRef(args);
  latest.current = args;
  const gate = useMemo(() => createFontGate(ensureFontFaces, flushSync), []);

  const commit = (step: TextStep | null, a: TextPropsArgs): boolean => {
    if (!step) return false;
    if (step.action) a.checkpoint(step.action);
    if (step.endMerge) a.endNudge();
    if (step.state.doc !== a.view) a.setView(step.state.doc);
    if (step.state.selection !== a.selection) a.setSelection(step.state.selection);
    if (step.state.session !== a.session) a.setSession(step.state.session);
    // A linha que o original repete (a Family digitada + Enter): guarda o estado novo, então o 1º Desfazer não muda nada. O `checkpoint` quer o documento sem o foco da edição
    // no lugar (o `setView` desfaz o foco do mesmo jeito): o da vista levaria as outras camadas travadas e o quadro com o conteúdo do grupo para o documento.
    if (step.echo) a.checkpoint(step.echo, { doc: a.scope ? unfocusDocument(a.doc, a.scope, step.state.doc) : step.state.doc });
    return true;
  };

  const applyNow = (change: TextChange): boolean => {
    const a = latest.current;
    const r = applyTextProps(state(a), a.attrs, change, fontEnvironment());
    if (r.attrs !== a.attrs) a.setAttrs(r.attrs);
    return commit(r.step, a) || r.attrs !== a.attrs;
  };

  /** true se mudou algo ou se a mudança entrou na fila (espera o arquivo da fonte e aplica logo que chega). */
  const apply = (change: TextChange): boolean => {
    let changed = false;
    let ran = false;
    gate.run(() => textPropsFaces(state(latest.current), change, fontEnvironment()), () => {
      ran = true;
      changed = applyNow(change);
    });
    return ran ? changed : true;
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
    scrollHandle: () => commit(scrollByHandle(state(args), fontEnvironment()), args),
  };
}
