// A fiação de Símbolos e Library com o App: a janela Convert to Symbol (F8), Duplicate, New Folder, Symbol Properties, abrir e fechar
// pastas, mover (arrastar e Move to..., com o conflito de nomes), renomear e apagar itens, a seleção da Library, a ordem e a busca. Nenhuma regra
// mora aqui: ela está em core/library.ts e core/symbol.ts e é testada em library.test.ts e
// symbol.test.ts. Precedente: timelineActions.ts.
import { useRef, useState } from 'react';
import { applyBitmapProperties, bitmapPropertiesForm, QUALITY_INTEGER_TEXT, QUALITY_RANGE_TEXT } from '../core/bitmapProperties';
import type { FontItem, MediaItem, VideoItem } from '../core/document';
import { confirmFontSymbolDialog, openFontItemDialog, openNewFontDialog, type FontSymbolDialog } from '../core/text/fontSymbol';
import type { FontEnvironment } from '../core/text/fonts';
import type { TextToolAttributes } from '../core/text/textTool';
import { focusDocument, unfocusDocument } from '../core/editInPlace';
import { exitEditing, releaseForFrames, type FramesStageState } from '../core/frames';
import { stageHoldsEdits } from '../core/multiLayer';
import type { StepAction } from '../core/historyPanel';
import { singleLayer } from '../core/layers';
import {
  USER_LIBRARY_SORT,
  checkLibraryName,
  createLibraryFolder,
  deleteLibraryItems,
  duplicateSymbol,
  findLibraryEntry,
  libraryEntries,
  libraryFolderTree,
  libraryDropStaysAtRoot,
  libraryFoldersOf,
  libraryRows,
  moveConflicts,
  moveLibraryItem,
  newItemFolder,
  nextLibrarySort,
  renameLibraryItem,
  selectUnusedPlan,
  setAllFoldersExpanded,
  setFoldersExpanded,
  setSymbolProperties,
  suggestedDuplicateName,
  suggestedFolderName,
  visibleSelection,
  type LibraryColumn,
  type LibrarySort,
} from '../core/library';
import {
  FACTORY_CONVERT_DEFAULTS,
  convertEnabled,
  convertToSymbol,
  convertTypeShown,
  libraryOf,
  librarySelectionAfter,
  nameTakenText,
  selectionAfterSymbolDelete,
  suggestedSymbolName,
  symbolKindList,
  symbolKindOf,
  type ConvertOptions,
  type RegistrationPoint,
  type SymbolKind,
} from '../core/symbol';
import { stageStepExtras } from '../core/multiLayer';
import { frameContentAt, type Doc } from '../core/document';
import { publishSettingsOf } from '../core/publish';
import { applySoundProperties, soundPropertiesForm } from '../core/soundProperties';
import { multiPropertiesDialog } from './multiPropertiesActions';
import { multiPropertiesTarget } from '../core/multiProperties';
import { importBitmap, importSound, inspectBitmap, updateBitmap, updateSound } from './mediaSourceActions';
import type { CheckpointBefore } from './components/StageArea';
import type { BitmapDialogState, SoundDialogState } from './components/MediaDialogs';
import type { SymbolDialogState } from './components/SymbolDialogs';

interface Args {
  /** doc, selection, subselection, pen, scope, layers, parked, frame e cells do App. */
  state: FramesStageState;
  setState: (next: FramesStageState) => void;
  /** O passo de Desfazer, gravado antes da mudança (`before.doc`: o documento de antes, quando um gesto grava mais de um passo). */
  checkpoint: (action: StepAction, before?: CheckpointBefore) => void;
  /** Cancel e Esc da janela descartam os passos desfeitos (discardFuture no histórico do App). */
  discardRedo: () => void;
  /** Troca o documento de cada passo do Desfazer (mapStates no histórico do App): o Cancel da janela de vários bitmaps. */
  rewriteHistory: (f: (doc: Doc) => Doc) => void;
  endNudge: () => void;
  /**
   * Com a edição de símbolo aberta, apagar da Library passa por aqui em vez de `setState`: `next` é o estado já sem os itens, `before` o
   * documento (vista) de antes. Devolve true se tratou (a pilha de edição se acerta junto, afterLibraryDelete).
   */
  onSymbolsDeleted?: (next: FramesStageState, before: Doc, deleted: readonly string[]) => boolean;
  /** O que a janela Font Symbol Properties lê: o ambiente de fontes, a ferramenta Text (a família e o tamanho de partida) e Show font names in English. */
  fonts: () => { env: FontEnvironment; attrs: TextToolAttributes; english: boolean };
  /** O caminho do documento aberto (o caminho relativo da origem de um bitmap ou som, no Update); null = ainda não salvo. */
  documentPath: string | null;
  /** O Hatch do Flush está ligado (as opções do Flush marcadas): a lista Type das janelas e o tipo com que o F8 abre. */
  hatchOn: () => boolean;
}

export interface SymbolActions {
  /** F8 e Modify > Convert to Symbol...: abre a janela (nada sem seleção, convertEnabled). */
  openConvert: () => void;
  /** A janela e o aviso abertos; o App os desenha e bloqueia o teclado. */
  dialog: SymbolDialogState | null;
  /** Os itens selecionados na lista da Library, na ordem dos cliques: o último é o atual (fora do documento e do Desfazer). */
  librarySelected: readonly string[];
  selectLibraryItems: (ids: readonly string[]) => void;
  /** A ordem da lista (fica para a sessão) e o clique no cabeçalho de uma coluna; ordenar não é passo. */
  librarySort: LibrarySort;
  sortLibraryBy: (column: LibraryColumn) => void;
  /** O texto da busca (limpo por New/Open/Close). */
  librarySearch: string;
  setLibrarySearch: (text: string) => void;
  /** Duplo clique no nome, Enter e o item Rename: aplica, recusa ou avisa (símbolo ou pasta). */
  renameItem: (id: string, name: string) => void;
  /** Botão Delete, tecla Delete na lista e item Delete do menu: apaga os itens (a pasta leva o que tem dentro). */
  deleteItems: (ids: readonly string[], action?: 'library.delete' | 'library.cut') => void;
  /** Select Unused Items (menu do painel e do vazio da lista): seleciona os sem uso; abre as pastas que os escondem (passo "Expand Library Folder(s)", só se abriu alguma). */
  selectUnused: () => void;
  /** Duplicate do menu: a janela Duplicate Symbol do símbolo `id`. */
  openDuplicate: (id: string) => void;
  /** Properties: um item abre a janela dele, dois ou mais a de vários; uma pasta só ou nada: nada. */
  openSymbolProperties: (ids: readonly string[]) => void;
  /** Library > New Font...: a janela Font Symbol Properties; o OK grava "Create New Font Symbol". */
  openNewFont: () => void;
  /** New Folder: a pasta nasce na pasta do item atual, selecionada; devolve o id para abrir o campo do nome. */
  newFolder: () => string | null;
  /** O triângulo e o duplo clique no ícone da pasta. */
  toggleFolder: (id: string) => void;
  /** Expand/Collapse Folder (as pastas dadas) e Expand/Collapse All Folders ('all'). */
  setFoldersExpanded: (ids: readonly string[] | 'all', expanded: boolean) => void;
  /** Soltar itens numa pasta (null = a raiz); abre o conflito de nomes se houver. */
  moveItems: (ids: readonly string[], target: string | null) => void;
  /** Move to...: a janela. */
  openMoveTo: (ids: readonly string[]) => void;
  /** Depois de Desfazer, Refazer ou do trilho do History: os itens selecionados acompanham (librarySelectionAfter). */
  afterHistory: (before: Doc, after: Doc) => void;
  /** New/Open/Close: nada selecionado, busca limpa e nenhuma janela (o que a janela lembra e a ordem ficam: são do programa). */
  reset: () => void;
  /** A seleção e a busca da Library de agora, para guardar com o documento que sai da frente. */
  stash: () => LibraryUiState;
  /** A Library do documento que volta (nenhuma janela de símbolo aberta). */
  restore: (state: LibraryUiState) => void;
  /** Abre (ou fecha, com null) uma janela de símbolo que mora noutro hook (Create New Symbol, Swap, o aviso de ciclo). */
  showDialog: (dialog: SymbolDialogState | null) => void;
  /** O Type lembrado do F8 e do Ctrl+F8 (uma preferência só): o Hatch lembrado com as opções do Flush desmarcadas já volta como o de fábrica. */
  rememberedType: { get: () => SymbolKind; set: (type: SymbolKind) => void };
  /** A lista Type das janelas de símbolo: o Hatch junto com as opções do Flush, ou quando é o tipo de `current`. */
  kindList: (current?: SymbolKind) => readonly SymbolKind[];
  /** Cancel das janelas que descartam o Refazer ou não, e o Date Modified de um símbolo novo. */
  discardRedo: () => void;
}

/** O que a Library lembra por documento: os itens selecionados e a busca (a ordem e as pastas abertas ficam do programa). */
export interface LibraryUiState {
  readonly selected: readonly string[];
  readonly search: string;
}

/** O Date Modified de um símbolo novo: segundos desde 1970 (o relógio só existe aqui, o core recebe `now`). */
const nowSeconds = (): number => Math.floor(Date.now() / 1000);

export function useSymbolActions(args: Args): SymbolActions {
  const [dialog, setDialog] = useState<SymbolDialogState | null>(null);
  const [librarySelected, setLibrarySelected] = useState<readonly string[]>([]);
  const [librarySort, setLibrarySort] = useState<LibrarySort>(USER_LIBRARY_SORT);
  const [librarySearch, setSearch] = useState('');
  // Type e Registration vêm da última confirmação. Preferência do programa, como o Object Drawing: fora do documento e do
  // Desfazer. No original sobrevivem a fechar o programa; aqui só à sessão (diferença aceita do original).
  const remembered = useRef<{ type: SymbolKind; registration: RegistrationPoint }>({ ...FACTORY_CONVERT_DEFAULTS });
  // O Move to... lembra a opção da última confirmação (fábrica: New folder).
  const moveToOption = useRef<'new' | 'existing'>('new');
  // As respostas das janelas chegam depois do evento que as abriu: leem sempre o estado de agora.
  const latest = useRef(args);
  latest.current = args;
  const selectedRef = useRef(librarySelected);
  selectedRef.current = librarySelected;
  const sortRef = useRef(librarySort);
  sortRef.current = librarySort;
  const searchRef = useRef(librarySearch);
  searchRef.current = librarySearch;

  /** O documento que as ferramentas veem (na edição no lugar, o do grupo editado): onde o F8 age e de onde vem a Library. */
  const viewOf = (s: FramesStageState): Doc => (s.scope ? focusDocument(s.doc, s.scope) : s.doc);
  const rowIds = (doc: Doc): string[] => libraryRows(doc, sortRef.current, searchRef.current).map((r) => r.id);
  /** `ids` na ordem em que a lista os mostra (os que ela não mostra, depois, na ordem dada). */
  const inRowOrder = (doc: Doc, ids: readonly string[]): string[] => {
    const shown = rowIds(doc);
    return [...ids].sort((a, b) => (shown.indexOf(a) + 1 || Infinity) - (shown.indexOf(b) + 1 || Infinity));
  };

  /** Uma mudança só da Library (o palco não muda): um passo de Desfazer gravado antes, o documento novo. */
  const commit = (action: StepAction, doc: Doc, before?: CheckpointBefore) => {
    const a = latest.current;
    a.endNudge();
    a.checkpoint(action, before);
    a.setState({ ...a.state, doc });
  };

  /**
   * O preparo de quem muda o conteúdo das instâncias (apagar, Replace). Na edição no lugar sai-se dela antes (como o Edit All; diferença aceita 6 da
   * Como no original, a seleção do palco fica, sem os elementos que saem e com os índices novos; com edição pendente
   * (movida, repintada) ela é solta antes. Parada na cena, ela já é o documento: soltar a recriaria (cleanupShape) e o `lifted` deixaria de ser o da forma.
   */
  const prepared = (state: FramesStageState): FramesStageState => {
    const parkedScene = !state.scope && !!state.selection && !stageHoldsEdits(state.selection);
    const s: FramesStageState = parkedScene ? { ...state, subselection: null, pen: null } : releaseForFrames(state);
    return s.scope ? exitEditing(s, 0) : s;
  };
  /** A seleção que uma camada travada ou escondida guardou só volta se o conteúdo dela é o mesmo (parked.content é uma identidade). */
  const stillParked = (s: FramesStageState, doc: Doc) =>
    s.parked.filter((p) => {
      const index = doc.timelines[0]!.layers.findIndex((l) => l.id === p.layerId);
      const content = index >= 0 ? frameContentAt(doc, index, p.frame) : undefined;
      return !!content && content.shape === p.content.shape && content.elements.length === p.content.elements.length && content.elements.every((e, i) => e === p.content.elements[i]);
    });

  // ---- Convert to Symbol ----

  const apply = (options: ConvertOptions) => {
    const a = latest.current;
    const s = a.state;
    const view = viewOf(s);
    const selection = s.selection;
    if (!selection) return setDialog(null);
    const result = convertToSymbol(view, selection, options, nowSeconds());
    setDialog(null);
    if (!result) return;
    remembered.current = { type: options.type, registration: options.registration };
    a.endNudge();
    // Fora da edição de grupo o Desfazer devolve a camada atual e a seleção de vários quadros, como nos outros comandos do palco.
    const x = s.scope ? {} : stageStepExtras(selection, { doc: result.doc, selection: result.selection, current: result.currentLayer }, s.layers.current);
    a.checkpoint('symbol.convert', {
      ...(x.restoresLayers ? { restoresLayers: true as const } : {}),
      ...(x.redo ? { redoWith: { selection: x.redo.selection, layers: singleLayer(x.redo.current ?? s.layers.current) } } : {}),
    });
    // Na edição no lugar a instância fica dentro do grupo e a edição continua; na cena a camada atual passa a ser a de baixo.
    const doc = s.scope ? unfocusDocument(s.doc, s.scope, result.doc) : result.doc;
    a.setState({ ...s, doc, selection: result.selection, subselection: null, pen: null, ...(s.scope || result.currentLayer === null ? {} : { layers: singleLayer(result.currentLayer) }) });
    setLibrarySelected([result.symbolId]);
  };

  /** OK da janela: nome vazio não faz nada; nome repetido avisa e a janela fica com o que foi digitado; senão aplica. */
  const confirm = (convert: Extract<SymbolDialogState, { kind: 'convert' }>) => (options: ConvertOptions) => {
    // O símbolo nasce na raiz (o campo Folder da janela): só os nomes de lá contam.
    const verdict = checkLibraryName(viewOf(latest.current.state), undefined, options.name);
    if (verdict === 'empty') return;
    if (verdict === 'taken') return setDialog({ kind: 'nameTaken', text: nameTakenText(options.name), ok: () => setDialog(convert), behind: convert });
    apply(options);
  };

  const openConvert = () => {
    const a = latest.current;
    const selection = a.state.selection;
    if (dialog || !selection || !convertEnabled(selection, a.state.frame)) return;
    const view = viewOf(a.state);
    const shownType = convertTypeShown(remembered.current.type, a.hatchOn());
    const convert: Extract<SymbolDialogState, { kind: 'convert' }> = {
      kind: 'convert',
      name: suggestedSymbolName(libraryOf(view), libraryFoldersOf(view)),
      type: shownType,
      kinds: symbolKindList(a.hatchOn(), shownType),
      registration: remembered.current.registration,
      ok: (options) => confirm(convert)(options),
      // Fechar a janela sem confirmar descarta os passos desfeitos; o documento e a Library não mudam.
      cancel: () => {
        setDialog(null);
        latest.current.discardRedo();
      },
    };
    setDialog(convert);
  };

  // ---- Duplicate e Symbol Properties ----

  type FormDialog = Extract<SymbolDialogState, { kind: 'duplicate' | 'properties' | 'newSymbol' }>;
  const warnTaken = (name: string, behind: FormDialog | Extract<SymbolDialogState, { kind: 'moveTo' }>) =>
    setDialog({ kind: 'nameTaken', text: nameTakenText(name), ok: () => setDialog(behind), behind });

  const openDuplicate = (id: string) => {
    const a = latest.current;
    const item = libraryOf(a.state.doc).find((i) => i.id === id);
    if (dialog || !item) return;
    const form: FormDialog = {
      kind: 'duplicate',
      name: suggestedDuplicateName(a.state.doc, id),
      type: symbolKindOf(item),
      kinds: symbolKindList(a.hatchOn(), symbolKindOf(item)),
      ok: (o) => {
        const now = latest.current;
        const result = duplicateSymbol(now.state.doc, id, o, nowSeconds());
        if (!result) return setDialog(null);
        // Vazio não faz nada (a janela fica); repetido avisa por cima e a janela fica com o que foi digitado.
        if ('refused' in result) return result.refused === 'taken' ? warnTaken(o.name, { ...form, name: o.name, type: o.type }) : undefined;
        setDialog(null);
        commit('library.duplicate', result.doc);
        setLibrarySelected([result.id]);
      },
      // Cancel e Esc só fecham: sem passo (e, ao contrário do Convert, sem descartar o Refazer).
      cancel: () => setDialog(null),
    };
    setDialog(form);
  };

  /** As janelas Bitmap Properties e Sound Properties: o formulário, o OK (regra do core) e a leitura de arquivo do Update e do Import... (mediaSourceActions). */
  const openMedia = (media: Exclude<MediaItem, FontItem | VideoItem>) => {
    const documentQuality = publishSettingsOf(latest.current.state.doc).jpegQuality;
    const deps = (tell: (text: string) => Promise<void>) => ({ documentPath: latest.current.documentPath, tell });
    if (media.kind === 'bitmap') {
      const bitmapDialog: BitmapDialogState = {
        kind: 'media',
        item: media,
        form: bitmapPropertiesForm(media),
        documentQuality,
        ok: (form) => {
          const result = applyBitmapProperties(latest.current.state.doc, media.id, form);
          if ('invalid' in result) return result.invalid === 'range' ? QUALITY_RANGE_TEXT : QUALITY_INTEGER_TEXT;
          // Nome repetido avisa por cima (a janela fica com o que foi digitado); vazio não faz nada (a regra da Library, diferença aceita do original).
          if ('refused' in result) return result.refused === 'taken' ? nameTakenText(form.name) : null;
          setDialog(null);
          // Todo OK grava a linha e marca o documento, mesmo sem mudança (como o original).
          commit('bitmap.properties', result.doc);
          return null;
        },
        cancel: () => setDialog(null),
        update: (form, tell) => updateBitmap(media, form, deps(tell)),
        importFile: (form, tell) => importBitmap(form, deps(tell)),
        inspect: (form) => inspectBitmap(media, form, publishSettingsOf(latest.current.state.doc)),
      };
      setDialog(bitmapDialog);
      return;
    }
    const soundDialog: SoundDialogState = {
      kind: 'media',
      item: media,
      form: soundPropertiesForm(media),
      audioEvent: publishSettingsOf(latest.current.state.doc).audioEvent,
      ok: (form) => {
        const result = applySoundProperties(latest.current.state.doc, media.id, form);
        if ('refused' in result) return result.refused === 'taken' ? nameTakenText(form.name) : null;
        setDialog(null);
        commit('sound.properties', result.doc);
        return null;
      },
      cancel: () => setDialog(null),
      update: (form, tell) => updateSound(media.sourcePath, form, deps(tell)),
      importFile: (form, tell) => importSound(form, deps(tell)),
    };
    setDialog(soundDialog);
  };

  /** A janela Font Symbol Properties (New Font... e o duplo clique no ícone do item): o OK é do core; o passo é "Create New Font Symbol" ou "Modify Library Item". */
  const openFontDialog = (initial: FontSymbolDialog, folder: string | undefined) => {
    const ctx = latest.current.fonts();
    setDialog({
      kind: 'fontSymbol',
      dialog: initial,
      catalog: ctx.env.catalog,
      english: ctx.english,
      ok: (d) => {
        const now = latest.current;
        const result = confirmFontSymbolDialog(now.state.doc, d, now.fonts().env.catalog, folder, nowSeconds());
        if ('refused' in result) return result.refused;
        setDialog(null);
        commit(result.step, result.doc);
        setLibrarySelected([result.id]);
        return null;
      },
      cancel: () => setDialog(null),
    });
  };
  const openNewFont = () => {
    const a = latest.current;
    if (dialog) return;
    const ctx = a.fonts();
    const folder = newItemFolder(a.state.doc, selectedRef.current);
    openFontDialog(openNewFontDialog(a.state.doc, ctx.attrs, ctx.env, folder), folder);
  };
  const openFontItem = (item: FontItem) => openFontDialog(openFontItemDialog(item), item.folder);

  const openSymbolProperties = (ids: readonly string[]) => {
    const a = latest.current;
    const id = ids[0];
    // Dois ou mais itens (a pasta conta): a janela de vários.
    const target = dialog ? null : multiPropertiesTarget(a.state.doc, ids);
    if (target) {
      const view = { documentQuality: publishSettingsOf(a.state.doc).jpegQuality, audioEvent: publishSettingsOf(a.state.doc).audioEvent, kinds: symbolKindList(a.hatchOn()) };
      setDialog(
        multiPropertiesDialog(target, view, {
          doc: () => latest.current.state.doc,
          show: (doc) => latest.current.setState({ ...latest.current.state, doc }),
          commit,
          rewriteHistory: (f) => latest.current.rewriteHistory(f),
          close: () => setDialog(null),
        }),
      );
      return;
    }
    // Bitmap e som abrem a janela de propriedades dele, editável: o OK grava "Bitmap Properties" ou "Sound Properties"; Cancel, Update, Import... e Test não gravam.
    const media = ids.length === 1 && id !== undefined ? (a.state.doc.media ?? []).find((m) => m.id === id) : undefined;
    if (!dialog && media) {
      // O vídeo embutido não abre janela: o Properties dele fica inerte até quem o mostra.
      if (media.kind === 'video') return;
      if (media.kind === 'font') openFontItem(media);
      else openMedia(media);
      return;
    }
    const item = ids.length === 1 && id !== undefined ? libraryOf(a.state.doc).find((i) => i.id === id) : undefined;
    if (dialog || !item || !id) return;
    const form: FormDialog = {
      kind: 'properties',
      name: item.name,
      type: symbolKindOf(item),
      kinds: symbolKindList(a.hatchOn(), symbolKindOf(item)),
      ok: (o) => {
        const now = latest.current;
        const result = setSymbolProperties(now.state.doc, id, o);
        // Sem mudança (o mesmo nome e tipo): fecha sem passo.
        if (!result) return setDialog(null);
        if ('refused' in result) return result.refused === 'taken' ? warnTaken(o.name, { ...form, name: o.name, type: o.type }) : undefined;
        setDialog(null);
        commit('library.properties', result.doc);
      },
      cancel: () => setDialog(null),
    };
    setDialog(form);
  };

  // ---- Renomear, pastas e apagar ----

  const renameItem = (id: string, name: string) => {
    const a = latest.current;
    const result = renameLibraryItem(a.state.doc, id, name);
    if (!result) return;
    if ('refused' in result) {
      if (result.refused === 'taken') setDialog({ kind: 'nameTaken', text: nameTakenText(name), ok: () => setDialog(null), behind: null });
      return;
    }
    commit('library.rename', result.doc);
  };

  const newFolder = (): string | null => {
    const a = latest.current;
    const made = createLibraryFolder(a.state.doc, newItemFolder(a.state.doc, selectedRef.current));
    commit('library.newFolder', made.doc);
    setLibrarySelected([made.id]);
    return made.id;
  };

  const setExpanded = (ids: readonly string[] | 'all', expanded: boolean) => {
    const a = latest.current;
    const next = ids === 'all' ? setAllFoldersExpanded(a.state.doc, expanded) : setFoldersExpanded(a.state.doc, ids, expanded);
    if (!next) return;
    commit('library.expand', next);
    // Fechar uma pasta tira da seleção os itens que somem da lista.
    setLibrarySelected(visibleSelection(libraryRows(next, sortRef.current, searchRef.current).map((r) => r.id), selectedRef.current));
  };

  const toggleFolder = (id: string) => {
    const entry = findLibraryEntry(latest.current.state.doc, id);
    if (entry?.kind === 'folder') setExpanded([id], !entry.folder.expanded);
  };

  const deleteItems = (ids: readonly string[], action: 'library.delete' | 'library.cut' = 'library.delete') => {
    const a = latest.current;
    const probe = deleteLibraryItems(a.state.doc, ids);
    if (!probe) return;
    a.endNudge();
    const s = prepared(a.state);
    a.checkpoint(action);
    const result = deleteLibraryItems(s.doc, ids)!;
    const selection = selectionAfterSymbolDelete(s.doc, s.selection, result.symbols);
    const next: FramesStageState = { ...s, doc: result.doc, parked: stillParked(s, result.doc), selection };
    if (!a.onSymbolsDeleted?.(next, s.doc, result.symbols)) a.setState(next);
    setLibrarySelected([]);
  };

  /**
   * Select Unused Items. O original grava "Select Unused Library Items" (seleção) e, se abriu pasta, "Expand Library Folder(s)"; o Flush não grava
   * linha de seleção (regra do History) e grava só o passo da pasta aberta. Sem item sem uso: nada selecionado, sem aviso e sem passo.
   */
  const selectUnused = () => {
    const a = latest.current;
    const plan = selectUnusedPlan(a.state.doc, sortRef.current, searchRef.current);
    if (plan.opened) commit('library.expand', plan.opened);
    setLibrarySelected(plan.select);
  };

  // ---- Mover ----

  /** Os movimentos em si: um passo Move Library Item por item (o documento de antes de cada um vai no checkpoint), os movidos ficam selecionados. */
  const performMoves = (ids: readonly string[], target: string | undefined, choice: 'keep' | 'replace', created?: { doc: Doc }) => {
    const a = latest.current;
    const replacing = choice === 'replace' && moveConflicts(a.state.doc, ids, target).length > 0;
    a.endNudge();
    const s = replacing ? prepared(a.state) : a.state;
    let doc = created?.doc ?? s.doc;
    const moved: string[] = [];
    for (const id of inRowOrder(doc, ids)) {
      const result = moveLibraryItem(doc, id, target, choice);
      if (!result) continue;
      a.checkpoint('library.move', { doc });
      doc = result.doc;
      moved.push(id);
    }
    // A pasta nova do Move to... fica mesmo que nada tenha entrado nela.
    if (moved.length === 0 && !created) return;
    a.setState({ ...s, doc, ...(replacing ? { parked: stillParked(s, doc) } : {}) });
    if (moved.length) setLibrarySelected(moved);
  };

  const moveItems = (ids: readonly string[], target: string | null) => {
    const a = latest.current;
    const to = target ?? undefined;
    const doc = a.state.doc;
    // Nada a mover (já está lá, para dentro de si ou de uma filha): sem janela e sem mudança. Soltar de volta na área vazia da lista, com todos já na raiz, o
    // original ainda grava uma linha Move Library Item por item (o documento fica como está).
    if (!ids.some((id) => moveLibraryItem(doc, id, to) !== null)) {
      if (target === null && libraryDropStaysAtRoot(doc, ids)) {
        a.endNudge();
        for (let k = 0; k < ids.length; k++) a.checkpoint('library.move');
      }
      return;
    }
    if (moveConflicts(doc, ids, to).length === 0) return performMoves(ids, to, 'keep');
    setDialog({
      kind: 'conflict',
      ok: (choice) => {
        setDialog(null);
        performMoves(ids, to, choice);
      },
      cancel: () => setDialog(null),
    });
  };

  const openMoveTo = (ids: readonly string[]) => {
    const a = latest.current;
    if (dialog || ids.length === 0) return;
    const doc = a.state.doc;
    const parent = newItemFolder(doc, ids);
    const move: Extract<SymbolDialogState, { kind: 'moveTo' }> = {
      kind: 'moveTo',
      option: moveToOption.current,
      newName: suggestedFolderName(doc, parent),
      folders: libraryFolderTree(doc),
      ok: (choice) => {
        const now = latest.current;
        if (choice.option === 'existing') {
          moveToOption.current = 'existing';
          setDialog(null);
          if (choice.folder !== null) moveItems(ids, choice.folder);
          return;
        }
        const verdict = checkLibraryName(now.state.doc, parent, choice.name);
        if (verdict === 'empty') return;
        if (verdict === 'taken') return warnTaken(choice.name, { ...move, option: 'new', newName: choice.name });
        moveToOption.current = 'new';
        setDialog(null);
        // Create New Folder e depois um Move Library Item por item, cada um com o documento de antes.
        const made = createLibraryFolder(now.state.doc, parent, choice.name);
        now.endNudge();
        now.checkpoint('library.newFolder');
        performMoves(ids, made.id, 'keep', { doc: made.doc });
      },
      cancel: () => setDialog(null),
    };
    setDialog(move);
  };

  return {
    openConvert,
    dialog,
    librarySelected,
    selectLibraryItems: setLibrarySelected,
    librarySort,
    sortLibraryBy: (column) => setLibrarySort((s) => nextLibrarySort(s, column)),
    librarySearch,
    setLibrarySearch: setSearch,
    renameItem,
    deleteItems,
    selectUnused,
    openDuplicate,
    openSymbolProperties,
    openNewFont,
    newFolder,
    toggleFolder,
    setFoldersExpanded: setExpanded,
    moveItems,
    openMoveTo,
    afterHistory: (before, after) => setLibrarySelected(librarySelectionAfter(libraryEntries(before), libraryEntries(after), selectedRef.current)),
    showDialog: setDialog,
    rememberedType: { get: () => convertTypeShown(remembered.current.type, latest.current.hatchOn()), set: (type) => (remembered.current = { ...remembered.current, type }) },
    kindList: (current) => symbolKindList(latest.current.hatchOn(), current),
    discardRedo: () => latest.current.discardRedo(),
    stash: () => ({ selected: selectedRef.current, search: searchRef.current }),
    restore: (state) => {
      setDialog(null);
      setLibrarySelected(state.selected);
      setSearch(state.search);
    },
    reset: () => {
      setDialog(null);
      setLibrarySelected([]);
      setSearch('');
    },
  };
}
