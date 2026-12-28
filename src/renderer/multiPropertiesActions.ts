// A fiação da janela de propriedades de vários itens da Library (OK, Stage Preview e Cancel) com o documento e o Desfazer. Nenhuma regra
// mora aqui: o que cada gesto aplica é de core/multiProperties.ts. Precedente: mediaSourceActions.ts.
import type { Doc } from '../core/document';
import { QUALITY_INTEGER_TEXT, QUALITY_RANGE_TEXT } from '../core/bitmapProperties';
import type { StepAction } from '../core/historyPanel';
import { FACTORY_PUBLISH_SOUND, type PublishSound } from '../core/publishSound';
import {
  applyMultiSound,
  applyMultiSymbols,
  bitmapFormsWriter,
  keptBitmapForms,
  multiBitmapInvalid,
  multiMarksDocument,
  stagePreviewForm,
  type MultiBitmapForm,
  type MultiPropertiesForm,
  type MultiPropertiesTarget,
} from '../core/multiProperties';
import type { SymbolKind } from '../core/symbol';
import type { CheckpointBefore } from './components/StageArea';
import type { MultiPropertiesDialogState } from './components/MultiPropertiesDialog';

export interface MultiPropertiesDeps {
  /** O documento da vista agora. */
  readonly doc: () => Doc;
  /** Mostra um documento sem passo e sem asterisco (Stage Preview e Cancel). */
  readonly show: (doc: Doc) => void;
  readonly commit: (action: StepAction, doc: Doc, before: CheckpointBefore) => void;
  /** Aplica `f` ao documento de todos os passos do Desfazer: o que o Cancel deixa dos Stage Previews não é um passo e não volta. */
  readonly rewriteHistory: (f: (doc: Doc) => Doc) => void;
  readonly close: () => void;
}

export function multiPropertiesDialog(
  target: MultiPropertiesTarget,
  view: { readonly documentQuality: number; readonly audioEvent?: PublishSound; readonly kinds: readonly SymbolKind[] },
  deps: MultiPropertiesDeps,
): MultiPropertiesDialogState {
  const base = deps.doc();
  const previews: MultiBitmapForm[] = [];
  // Os bitmaps sempre partem da lista da abertura: os Stage Previews não se acumulam no que o OK e o Cancel decidem.
  const opening = (): Doc => (base.media ? { ...deps.doc(), media: base.media } : deps.doc());

  const ok = (answer: MultiPropertiesForm): string | null => {
    let next = deps.doc();
    let from = next;
    let anyFieldOn = false;
    if (answer.kind === 'bitmaps') {
      const invalid = multiBitmapInvalid(answer.form);
      if (invalid) return invalid === 'range' ? QUALITY_RANGE_TEXT : QUALITY_INTEGER_TEXT;
      const forms = keptBitmapForms(previews, answer.form);
      anyFieldOn = forms.some((f) => f.smoothingOn || f.compressionOn);
      // O passo parte da abertura da janela: o Desfazer devolve os N bitmaps, também os que um Stage Preview já tinha mudado. No original
      // eles não voltam; aqui é como na janela de um bitmap só.
      from = opening();
      next = bitmapFormsWriter(target.ids, forms)(from);
    } else if (answer.kind === 'sounds') {
      anyFieldOn = answer.form.compressionOn;
      next = applyMultiSound(from, target.ids, answer.form);
    } else if (answer.kind === 'symbols') {
      anyFieldOn = answer.form.typeOn;
      next = applyMultiSymbols(from, target.ids, answer.form);
    }
    deps.close();
    // Todo OK grava a linha, mesmo sem mudança; o asterisco, só em alguns.
    deps.commit('library.multiProperties', next, { doc: from, ...(multiMarksDocument(target, anyFieldOn) ? {} : { keepsFile: true as const }) });
    return null;
  };

  return {
    kind: 'multiProperties',
    target,
    documentQuality: view.documentQuality,
    audioEvent: view.audioEvent ?? FACTORY_PUBLISH_SOUND,
    kinds: view.kinds,
    ok,
    preview: (form) => {
      previews.push(stagePreviewForm(form));
      deps.show(bitmapFormsWriter(target.ids, previews)(opening()));
    },
    cancel: () => {
      deps.close();
      if (previews.length === 0) return;
      // Volta ao de antes do último Stage Preview: o que os anteriores aplicaram fica, sem passo e sem asterisco.
      const forms = keptBitmapForms(previews);
      const kept = bitmapFormsWriter(target.ids, forms);
      deps.show(kept(opening()));
      if (forms.length > 0) deps.rewriteHistory(kept);
    },
  };
}
