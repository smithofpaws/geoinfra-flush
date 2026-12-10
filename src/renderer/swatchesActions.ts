// O Swatches: liga o menu do painel e os gestos ao core (swatches.ts, swatchFiles.ts, swatchesLayout.ts). A lista é do documento (setRootDoc: a lente do
// símbolo não a leva); a selecionada e a divisória são da sessão, fora do documento, do arquivo e do Desfazer. Nenhum comando grava passo: o único passo é o do repintar a
// seleção quando a amostra é aplicada (applySwatch, o mesmo caminho do clique).
import { useEffect, useRef, useState } from 'react';
import type { Doc } from '../core/document';
import type { Gradient } from '../core/gradient';
import type { ToolbarPaint } from '../core/repaint';
import type { Fill } from '../core/shape';
import {
  CLEARED_SWATCHES,
  FACTORY_SWATCHES,
  SAVE_AS_DEFAULT_PROMPT,
  SWATCHES_MENU_COMMANDS,
  addSwatchFromColor,
  addSwatches,
  appendSwatch,
  deleteSwatch,
  duplicateSwatch,
  pickSwatch,
  replaceSwatches,
  setSwatches,
  sortSwatchesByColor,
  swatchesGesture,
  swatchesOf,
  type SwatchList,
  type SwatchRef,
  type SwatchesCommand,
  type SwatchesResult,
  type SwatchesState,
} from '../core/swatches';
import { SWATCH_SAVE_FILTERS, readSwatchFile, swatchSaveTarget, writeAct, writeClr } from '../core/swatchFiles';
import { SWATCHES_GRADIENT_INNER_DEFAULT, draggedGradientInner } from '../core/swatchesLayout';
import type { PanelMenu } from './components/PanelBody';
import { PANEL_MENUS } from './menus';

export interface SwatchesActions {
  readonly list: SwatchList;
  readonly selected: SwatchRef | null;
  /** A divisória da sessão: a altura por dentro da área dos gradientes (padrão: SWATCHES_GRADIENT_INNER_DEFAULT). */
  readonly gradientInner: number;
  /** Entra no PanelBody do Swatches. */
  readonly menu: PanelMenu;
  click(hit: SwatchRef | 'empty', mods: { ctrl: boolean; button: 'left' | 'right' }): void;
  dragDivider(paletteHeight: number, requestedBandTop: number): void;
  /** Add Swatch do menu do Color: a pintura da caixa ativa vai para o fim da lista; sem aplicar amostra e sem "*". */
  addFromColor(paint: Fill | null): void;
}

export interface SwatchesDeps {
  /** O documento raiz (a lista é dele). */
  doc(): Doc;
  setRootDoc(next: (root: Doc) => Doc): void;
  /** O "*" do título. */
  markChanged(): void;
  /** A caixa de preenchimento da barra: o que o clique no vazio acrescenta. */
  toolbar(): ToolbarPaint;
  /** O mesmo caminho do clique numa amostra (swatchesChange / gradientSwatchChange). */
  applySwatch(paint: { color: string } | { gradient: Gradient }): void;
  /** O padrão lido de userData (o Save as Default o troca). */
  defaults: { current: SwatchList | null };
  /** O aviso Yes/No (Enter = Yes). */
  ask(text: string, answer: (yes: boolean) => void): void;
  /** Troca de documento zera a selecionada. */
  documentKey: unknown;
}

export function useSwatchesActions(deps: SwatchesDeps): SwatchesActions {
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const [selected, setSelectedState] = useState<SwatchRef | null>(null);
  const selectedRef = useRef<SwatchRef | null>(null);
  const [gradientInner, setGradientInner] = useState(SWATCHES_GRADIENT_INNER_DEFAULT);
  const setSelected = (ref: SwatchRef | null) => {
    selectedRef.current = ref;
    setSelectedState(ref);
  };
  useEffect(() => setSelected(null), [deps.documentKey]);

  const list = swatchesOf(deps.doc());
  const present = (): SwatchesState => ({ list: swatchesOf(depsRef.current.doc()), selected: selectedRef.current });
  const paintOf = (l: SwatchList, ref: SwatchRef): { color: string } | { gradient: Gradient } | null => {
    if (ref.part === 'colors') {
      const color = l.colors[ref.index];
      return color === undefined ? null : { color };
    }
    const gradient = l.gradients[ref.index];
    return gradient === undefined ? null : { gradient };
  };
  /**
   * Um comando de gesto: a amostra a aplicar vai primeiro (o repintar a seleção escreve o documento inteiro) e a lista depois, por cima, pelo estado de agora
   * (função de atualização); o "*" só nos comandos que aplicam uma cor.
   */
  const commit = (r: SwatchesResult) => {
    const d = depsRef.current;
    const paint = r.apply ? paintOf(r.state.list, r.apply) : null;
    if (paint) d.applySwatch(paint);
    d.setRootDoc((root) => setSwatches(root, r.state.list));
    setSelected(r.state.selected);
    if (r.marksChanged) d.markChanged();
  };
  /** Troca a lista inteira (Clear, Web 216, Load Default, Sort): sem selecionada, sem passo e sem "*". */
  const replaceList = (next: SwatchList) => {
    depsRef.current.setRootDoc((root) => setSwatches(root, next));
    setSelected(null);
  };

  const importFile = async (mode: 'add' | 'replace') => {
    const api = window.host;
    if (!api) return;
    const path = await api.showSwatchOpenDialog();
    if (!path) return;
    const read = await api.readBinaryFile(path);
    if (!read.ok) return;
    // Arquivo inválido ou cortado: nada muda, sem aviso (tudo ou nada, como o original).
    const content = readSwatchFile(read.bytes, path);
    if (!content) return;
    depsRef.current.setRootDoc((root) => setSwatches(root, mode === 'add' ? addSwatches(swatchesOf(root), content) : replaceSwatches(swatchesOf(root), content)));
    if (mode === 'replace') setSelected(null);
  };
  const saveColors = async () => {
    const api = window.host;
    if (!api) return;
    const picked = await api.showExportDialog('Colors.clr', SWATCH_SAVE_FILTERS.map((f) => ({ name: f.name, extensions: [...f.extensions] })), 'Export Color Swatch');
    if (!picked) return;
    const target = swatchSaveTarget(picked);
    const current = swatchesOf(depsRef.current.doc());
    const wrote = await api.writeBinaryFile(target.path, target.kind === 'act' ? writeAct(current) : writeClr(current));
    if (!wrote.ok) console.log(`swatches: não gravou ${target.path}: ${wrote.message}`);
  };

  const run = (command: SwatchesCommand) => {
    const d = depsRef.current;
    const state = present();
    switch (command) {
      case 'duplicate': {
        const r = duplicateSwatch(state);
        if (r) commit(r);
        return;
      }
      case 'delete': {
        const r = deleteSwatch(state);
        if (r) commit(r);
        return;
      }
      case 'clear':
        return replaceList(CLEARED_SWATCHES);
      case 'web216':
        return replaceList(FACTORY_SWATCHES);
      case 'loadDefault':
        return replaceList(d.defaults.current ?? FACTORY_SWATCHES);
      case 'sort':
        return replaceList(sortSwatchesByColor(state.list));
      case 'add':
        return void importFile('add');
      case 'replace':
        return void importFile('replace');
      case 'save':
        return void saveColors();
      case 'saveAsDefault':
        // A única pergunta do menu. Yes grava o padrão com os bytes do Save Colors (o documento novo e o Load Default Colors o trazem); No não grava nada.
        return d.ask(SAVE_AS_DEFAULT_PROMPT, (yes) => {
          if (!yes) return;
          const now = swatchesOf(depsRef.current.doc());
          window.host?.setDefaultSwatches(writeClr(now));
          depsRef.current.defaults.current = now;
        });
    }
  };

  const menu: PanelMenu = {
    entries: PANEL_MENUS.swatches,
    onPick: (label) => {
      const command = SWATCHES_MENU_COMMANDS[label];
      if (command) run(command);
    },
  };

  return {
    list,
    selected,
    gradientInner,
    menu,
    click(hit, mods) {
      const d = depsRef.current;
      const state = present();
      const gesture = swatchesGesture(state.list, hit, mods);
      switch (gesture.kind) {
        case 'pick':
          return commit(pickSwatch(state, gesture.ref));
        case 'delete': {
          const r = deleteSwatch(state, gesture.ref);
          if (r) commit(r);
          return;
        }
        case 'append': {
          // A pintura da caixa de preenchimento da barra: o gradiente vai para os gradientes, a cor (com o alfa) para as cores; "sem cor": nada.
          const bar = d.toolbar();
          if (bar.noFill) return;
          return commit(appendSwatch(state, bar.fillGradient ? { gradient: bar.fillGradient } : { color: bar.fillColor }));
        }
        case 'none':
          return;
      }
    },
    dragDivider(paletteHeight, requestedBandTop) {
      setGradientInner(draggedGradientInner(paletteHeight, requestedBandTop));
    },
    addFromColor(paint) {
      const r = addSwatchFromColor(present(), paint);
      if (r) commit(r);
    },
  };
}
