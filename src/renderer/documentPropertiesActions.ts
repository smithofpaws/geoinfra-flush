// A fiação do Document Properties com o App: as preferências do programa (padrão do documento novo e seções do Properties, lidas na partida e gravadas a
// cada mudança), a janela Modify > Document..., o FPS do Properties, o fps da Timeline e a amostra Stage. Nenhuma regra mora aqui: o que cada gesto faz está em
// core/documentProperties.ts e core/documentPrefs.ts e. Precedente: alignActions.ts (preferência em userData).
import { useEffect, useRef, useState } from 'react';
import { opaqueColor } from '../core/color';
import type { Doc, GuideSettings, SnapAlignSettings } from '../core/document';
import type { GridDefaults } from '../core/grid';
import {
  confirmDocProps,
  dialogDefaults,
  frameRateRecords,
  openDocPropsDialog,
  type DocPropsDialog,
  type DocumentPropertiesChange,
} from '../core/documentProperties';
import {
  FACTORY_DOCUMENT_PREFS,
  makeDefault,
  parseDocumentPrefs,
  rememberFrameRate,
  rememberGridSnap,
  saveGridDefault,
  saveGuideDefault,
  saveSnapAlignDefault,
  serializeDocumentPrefs,
  setGridOver,
  setSnappingAdvanced,
  toggleSection,
  type DocumentPrefs,
  type PropertiesSection,
} from '../core/documentPrefs';

export interface DocumentPropertiesActions {
  prefs: DocumentPrefs;
  /** A janela aberta (null = fechada). */
  dialog: DocPropsDialog | null;
  /** Ctrl+J, Modify > Document... e o Edit... do Size. */
  open(): void;
  onDialogChange(next: DocPropsDialog): void;
  /** OK: o aviso (files.tell) e a janela continua, ou grava o passo e fecha. */
  ok(): Promise<void>;
  cancel(): void;
  /** Make Default: grava o padrão com os valores da janela (mesma validação do OK); a janela continua aberta e o documento não muda. */
  makeDefault(): Promise<void>;
  /** Enter ou Tab no texto clicável (Properties ou Timeline): um passo se o fps mudou. */
  setFrameRate(fps: number, source: 'properties' | 'timeline'): void;
  /** O arraste do texto clicável: ao vivo, um passo ao soltar. */
  scrubFrameRate(phase: 'begin' | 'move' | 'end', fps: number, source: 'properties' | 'timeline'): void;
  /** A amostra Stage do Properties (muda na hora; um passo só se a cor muda). */
  setBackground(hex: string): void;
  toggleSection(section: PropertiesSection): void;
  /** Save Default da janela Edit Guides: grava os valores como padrão do documento novo (a janela e o documento atual não mudam). */
  saveGuideDefault(settings: GuideSettings): void;
  /** Save Default da janela Edit Grid (tudo menos Snap to grid). */
  saveGridDefault(defaults: GridDefaults): void;
  /** O último Snap to grid escolhido (menu, atalho ou janelas): o documento novo nasce com ele. */
  rememberGridSnap(on: boolean): void;
  /** Show over objects (vale no clique, também se a janela terminar em Cancel). */
  setGridOver(on: boolean): void;
  /** Save Default da janela Edit Snapping (Stage border, Object spacing e centros). */
  saveSnapAlignDefault(settings: SnapAlignSettings): void;
  /** A Edit Snapping abre no último modo (Advanced ou Basic). */
  setSnappingAdvanced(on: boolean): void;
}

interface Args {
  /** O documento como o resto do editor o enxerga (a vista do símbolo em edição, se houver). */
  doc: Doc;
  /** O documento como o Save o grava (App: documentForSaveInSymbol(session)): o Match Contents olha a cena inteira, com a seleção solta e fora da edição de símbolo. */
  dialogDoc: () => Doc;
  /** Grava o passo "Modify FLA Document" e aplica a mudança (o App: checkpoint com keepPlaying). `before` = a vista de antes de um gesto que já mudou o documento ao vivo. */
  apply: (change: DocumentPropertiesChange, before?: Doc) => void;
  /** A mudança ao vivo de um arraste: o documento muda sem passo. */
  preview: (change: DocumentPropertiesChange) => void;
  tell: (message: string) => Promise<void>;
  /** As preferências chegaram do disco (uma vez, na partida): o App dá o padrão ao Untitled-1 se ele ainda é o intocado. */
  onLoaded?: (prefs: DocumentPrefs) => void;
}

export function useDocumentProperties(args: Args): DocumentPropertiesActions {
  const [prefs, setPrefs] = useState<DocumentPrefs>(FACTORY_DOCUMENT_PREFS);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const [dialog, setDialog] = useState<DocPropsDialog | null>(null);
  const dialogRef = useRef<DocPropsDialog | null>(null);
  dialogRef.current = dialog;
  // Mudado antes de o arquivo chegar: vale o gesto, não a leitura antiga.
  const touched = useRef(false);
  // O gesto que chega depois do evento que o criou lê sempre o estado de agora.
  const latest = useRef(args);
  latest.current = args;
  // O arraste do fps: a vista de antes e o fps de partida.
  const scrub = useRef<{ before: Doc; start: number } | null>(null);

  useEffect(() => {
    let alive = true;
    void window.host?.getDocumentPrefs?.().then((text) => {
      if (!alive || touched.current) return;
      const loaded = parseDocumentPrefs(text);
      prefsRef.current = loaded;
      setPrefs(loaded);
      latest.current.onLoaded?.(loaded);
    });
    return () => {
      alive = false;
    };
  }, []);

  const save = (next: DocumentPrefs) => {
    touched.current = true;
    prefsRef.current = next;
    setPrefs(next);
    window.host?.setDocumentPrefs?.(serializeDocumentPrefs(next));
  };

  return {
    prefs,
    dialog,
    open: () => {
      if (dialogRef.current) return;
      const next = openDocPropsDialog(latest.current.dialogDoc(),prefsRef.current.defaults);
      dialogRef.current = next;
      setDialog(next);
    },
    onDialogChange: (next) => {
      dialogRef.current = next;
      setDialog(next);
    },
    ok: async () => {
      const d = dialogRef.current;
      if (!d) return;
      const r = confirmDocProps(d);
      if (!r.ok) {
        dialogRef.current = r.dialog;
        setDialog(r.dialog);
        await latest.current.tell(r.alert);
        return;
      }
      dialogRef.current = null;
      setDialog(null);
      latest.current.apply(r.change);
      // O fps posto pelo OK vira o do documento novo (o do Cancel e o da Timeline não).
      if (r.change.frameRate !== undefined) save(rememberFrameRate(prefsRef.current, r.change.frameRate));
    },
    cancel: () => {
      dialogRef.current = null;
      setDialog(null);
    },
    makeDefault: async () => {
      const d = dialogRef.current;
      if (!d) return;
      const r = dialogDefaults(d);
      if (!r.ok) {
        dialogRef.current = r.dialog;
        setDialog(r.dialog);
        await latest.current.tell(r.alert);
        return;
      }
      save(makeDefault(prefsRef.current, r.defaults));
    },
    setFrameRate: (fps, source) => {
      const { doc, apply } = latest.current;
      if (source === 'properties') save(rememberFrameRate(prefsRef.current, fps));
      // A Timeline grava um passo por Enter, também sem mudança; o Properties só se o valor mudou.
      if (!frameRateRecords(source, doc.frameRate, fps)) return;
      apply({ frameRate: fps });
    },
    scrubFrameRate: (phase, fps, source) => {
      const { doc, apply, preview } = latest.current;
      if (phase === 'begin') {
        scrub.current = { before: doc, start: doc.frameRate };
        return;
      }
      const s = scrub.current;
      if (!s) return;
      if (phase === 'move') {
        preview({ frameRate: fps });
        return;
      }
      scrub.current = null;
      if (source === 'properties') save(rememberFrameRate(prefsRef.current, fps));
      // Um passo só para o arraste inteiro, e nenhum se o valor voltou ao de antes.
      if (fps === s.start) preview({ frameRate: s.start });
      else apply({ frameRate: fps }, s.before);
    },
    setBackground: (hex) => {
      const { doc, apply } = latest.current;
      const color = opaqueColor(hex);
      if (color === doc.backgroundColor) return;
      apply({ backgroundColor: color });
    },
    toggleSection: (section) => save(toggleSection(prefsRef.current, section)),
    saveGuideDefault: (settings) => save(saveGuideDefault(prefsRef.current, settings)),
    saveGridDefault: (defaults) => save(saveGridDefault(prefsRef.current, defaults)),
    rememberGridSnap: (on) => {
      if (prefsRef.current.gridSnap !== on) save(rememberGridSnap(prefsRef.current, on));
    },
    setGridOver: (on) => {
      if (prefsRef.current.gridOver !== on) save(setGridOver(prefsRef.current, on));
    },
    saveSnapAlignDefault: (settings) => save(saveSnapAlignDefault(prefsRef.current, settings)),
    setSnappingAdvanced: (on) => {
      if (prefsRef.current.snappingAdvanced !== on) save(setSnappingAdvanced(prefsRef.current, on));
    },
  };
}
