// Ações do menu File: New, Open, Open Recent, Close, Exit, Save, Save As e a pergunta de alterações não salvas. Nenhuma é passo de Desfazer: New e Open
// abrem uma aba nova (openDocument no App), Close tira a aba e Save não mexe no histórico. A regra mora em src/core (nfl, session, recent,
// openDocuments); aqui só se liga ao sistema. vários documentos abertos, cada Save e cada pergunta fala de um documento (DocumentTarget).

import { planOpenExternal } from '../core/libraryPanels';
import type { FolderPref } from '../core/extraOptions';
import { ensureBitmaps } from './bitmapCache';
import { withDecodedMp3 } from './importDecode';
import { collectEmbeddedFonts, ensureFonts, hiddenFontMappings, refreshFontCatalog, setFontMapping } from './fontCache';
import { editFontMappingPlan, fontMappingRows, missingFonts, openFontMappingAction, rememberFontMapping, replaceFontMapping, withTrueFamilies, type FontMappingDialogPlan, type FontMappingRow } from '../core/text/fonts';
import { resolveFontItems } from '../core/text/fontSymbol';
import { cancelLoadedRows, fontStoreFailureText, fontsToStore, revertRowsOf, type FontFilePick } from '../core/text/userFonts';
import { resolveTexts } from '../core/text/layout';
import type { FontFaceInfo } from '../core/text/sfnt';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { MCP_FILE_BUSY_TEXT, mcpUnsavedText, writeFailureText, type McpFileDone } from '../core/mcp/files';
import { failOutcome, okOutcome, type McpOutcome } from '../core/mcp/world';
import type { DocumentPropertiesChange } from '../core/documentProperties';
import { createDocument, FACTORY_DOCUMENT_DEFAULTS, type DocumentDefaults, type Doc } from '../core/document';
import { directNewRequest, FACTORY_NEW_DOCUMENT_MEMORY, newDocumentFrom, newDocumentOpening, openNewDocumentDialog, type NewDocumentDialogState, type NewDocumentOpening, type NewDocumentMemory, type NewDocumentRequest, type NewDocumentStep } from '../core/newDocument';
import { importFla, type FlaImportResult, type FlaOpenView } from '../core/fla/import';
import { flaFailureText } from '../core/fla/tree';
import { openArgumentFiles, type OpenRequest } from '../core/launchFiles';
import { omittedNotice, type OmittedNotice } from '../core/fla/omitted';
import { primitiveOutputLines } from '../core/fla/primitives';
import { importXflFolder, xflContainerFailure } from '../core/xfl/import';
import { flaSaveNotice } from '../core/fla/write/omissions';
import { flaTreeFromDocument } from '../core/fla/write/fromDocument';
import { hatchOutputLines, type HatchConversionReport } from '../core/hatchConvert';
import { writeFlaTree } from '../core/fla/write/writeFla';
import { parseDocument, serializeDocument } from '../core/nfl';
import { closeAllDocuments, revertEnabled, saveAllDocuments, type SaveOutcome } from '../core/fileCommands';
import { closeOne, closeWindowDocuments, exitDocuments, planOpen, saveAsBlocked, type CloseIo, type OpenDocuments, type OpenVia, type SwitchVia } from '../core/openDocuments';
import { addRecent, removeRecent } from '../core/recent';
import { restorePlan, type RecoveryRow } from '../core/autoRecovery';
import { lastDocumentsOf, reopenPaths, serializeLastDocuments, welcomeTemplateMemory } from '../core/welcome';
import { ensureSaveExtension, fileNameOf, saveFormatOf, importedFile, isFlaPath, isXflPath, markSaved, openedFile, suggestedFileName, untitledFile, untitledName, type DocumentFile } from '../core/session';

/** Um documento aberto, da frente ou de trás, como o Save e a pergunta o enxergam. */
export interface DocumentTarget {
  readonly id: number;
  file(): DocumentFile;
  /** O documento como o Save o grava (savedDocumentOf do estado guardado, ou o da frente). */
  saved(): Doc;
  setFile(file: DocumentFile): void;
}

export interface FileActionsDeps {
  /** A opção efetiva da pasta do Open (null = como o original: o sistema escolhe). */
  openFolder?(): FolderPref | null;
  /** Abre uma aba nova no fim, que vira a da frente; `view` (o .fla aberto) começa na camada e no quadro atuais do arquivo; `opening` (o New da apresentação) pede Fit in Window e o painel "Screen". */
  openDocument(doc: Doc, file: DocumentFile, view?: FlaOpenView, opening?: NewDocumentOpening): void;
  /** Traz o documento `id` para a frente (o já aberto). */
  activate(id: number, via: SwitchVia): void;
  target(id: number): DocumentTarget;
  /** As abas de agora (na hora, não a da última renderização) e o arquivo de cada uma. */
  documents(): { docs: OpenDocuments; open: readonly { id: number; file: DocumentFile }[] };
  /** Tira a aba (todas as vistas) sem perguntar; false = era o último (quem chama decide: Untitled novo no Close, janela fechada no X). */
  removeDocument(id: number): boolean;
  /** As abas são vistas: as abas de agora (ids de vista), o documento de uma vista e quantas vistas o documento tem. */
  views: { tabs(): OpenDocuments; docOf(view: number): number; count(doc: number): number };
  /** Tira a vista `view` sem perguntar (há outra vista do documento); false = era a última aba. */
  removeView(view: number): boolean;
  nextUntitled(): number;
  /** Chamado antes de fechar a janela de verdade (grava o layout dos painéis que ainda está pendente). */
  beforeClose?(): void;
  /** O Untitled-1 da partida sai (se ainda intocado) quando o programa começa por um arquivo, e o contador volta (untitledCounterAfterStartupOpen). */
  releaseStartupUntitled?(): void;
  /** O padrão do documento novo (Make Default e o último fps); ausente = o de fábrica. */
  newDocumentDefaults?(): DocumentDefaults;
  /** As Libraries externas abertas (o caminho de cada uma) e abrir mais uma: a Library do arquivo num painel próprio, sem aba nem Open Recent. */
  externalLibraries?: { paths(): readonly { path: string }[]; open(doc: Doc, path: string): void };
  /** O documento novo começa com o último Preview Mode escolhido (preferência do programa); ausente = o de fábrica. */
  newDocumentView?(doc: Doc): Doc;
  /** Preferences > Text > Show for missing fonts; ausente = ligada (a janela Font Mapping abre com a fonte que falta). */
  showForMissingFonts?(missing: readonly string[], fileName: string): boolean;
  /** Linhas para o painel Output (as notas do arquivo aberto, como os primitivos que viraram Drawing Object). */
  output?(lines: readonly string[]): void;
  /** Show font names in English (Preferences > Text): os nomes das listas da janela Font Mapping. */
  fontNamesInEnglish?(): boolean;
  /** A caixa "Enable Flush specific options" (Preferences): só com ela a Font Mapping tem o botão Load Font File...; ausente = desmarcada. */
  extrasEnabled?(): boolean;
  /** O que a janela New Document lembra (ausente = fábrica) e gravar o que ela devolveu ao criar. */
  newDocumentMemory?(): NewDocumentMemory;
  rememberNewDocument?(m: NewDocumentMemory): void;
  /** O último documento saiu: o App põe a sessão vazia na frente e entra no estado sem documento (homeAfterClosingLast). Substitui o Untitled novo do Close. */
  enterHome?(lastName: string): void;
  /** Sem documento agora (Exit e o X fecham direto; documents() já devolve NO_DOCUMENTS). */
  noDocument?(): boolean;
  /** A partida ainda não decidiu (BOOTING: a reabertura do Last Documents Open pode estar em andamento); sair agora não regrava a lista. */
  booting?(): boolean;
  /** A fila do argumento da partida esvaziou: com o App ainda sem documento (o arquivo não abriu) a área fica como depois de fechar o último. */
  afterStartupArguments?(): void;
  /** A fase de recuperação da partida ainda não acabou: a fila do argumento (e do segundo lançamento) espera. */
  startupHold?(): boolean;
  /** O contador do Untitled (restorePlan o lê e devolve o novo). */
  untitledCounter?: { get(): number; set(n: number): void };
}

/** O arquivo lido sem janela e sem aba (a linha de comando): o documento pronto, o que o .fla deixou de fora, as fontes que faltam e as linhas do Output da abertura. */
export interface QuietFile {
  readonly doc: Doc;
  readonly notice: OmittedNotice | null;
  readonly missingFonts: readonly string[];
  readonly output: readonly string[];
}

export type Prompt =
  | { kind: 'unsaved'; name: string; answer(a: 'save' | 'dontSave' | 'cancel'): void }
  | { kind: 'message'; text: string; close(): void }
  /** A janela "Revert?" (REVERT_PROMPT). */
  | { kind: 'revert'; answer(a: 'revert' | 'cancel'): void }
  /** O aviso do que ficou de fora ao abrir um .fla: o texto e os grupos com as listas. */
  | { kind: 'notice'; text: string; groups: OmittedNotice['groups']; close(): void }
  /** O aviso do que o .fla gravado leva de fora; Cancel não grava (conta como cancelar no Save All e no fechar). */
  | { kind: 'saveNotice'; text: string; groups: OmittedNotice['groups']; answer(a: 'ok' | 'cancel'): void }
  /** A janela Font Mapping ao abrir um arquivo cuja fonte falta (as linhas voltam por `close`; OK e Cancel fazem o mesmo). */
  | { kind: 'fontMapping'; fileName: string; rows: readonly FontMappingRow[]; catalog: readonly FontFaceInfo[]; close(rows: readonly FontMappingRow[], answer: 'ok' | 'cancel'): void; plan?: FontMappingDialogPlan; english?: boolean; onLoadFont?: () => Promise<FontFilePick | null> }
  /** A janela New Document (o estado é do core; `answer` recebe o passo de criar ou cancelar). */
  | { kind: 'newDocument'; state: NewDocumentDialogState; previewBackground: string; answer(step: Extract<NewDocumentStep, { kind: 'create' | 'cancel' }>): void };

export interface FileActions {
  prompt: Prompt | null;
  recent: string[];
  /**
   * File > New... e Ctrl+N: abre a janela New Document (flushSync, para a tecla seguinte já cair nela); OK, Enter e duplo clique criam com startUntitled(request), Cancel e Esc nada (sem gastar número do Untitled).
   * Opts vem da tela inicial (Create from Template): grava welcomeTemplateMemory já na abertura (mesmo cancelando, o Ctrl+N seguinte abre na Templates) e abre a janela com ela.
   */
  newDocument(opts?: { readonly category: string }): Promise<void>;
  /** Create New da tela: startUntitled({}, request) direto, sem janela e sem mexer na memória. */
  createFromWelcome(request: NewDocumentRequest): Promise<void>;
  /** Clique num recente da tela: arquivo que não existe → nada (sem aviso; a lista e o Open Recent ficam); senão o mesmo Open Recent. */
  openFromWelcome(path: string): Promise<void>;
  /** On launch = Last Documents Open: os que existem, na ordem, cada um pelo Open (o último fica na frente); o que sumiu é pulado em silêncio. */
  reopenLastDocuments(paths: readonly string[]): Promise<void>;
  /** Barra Main > New: cria direto com o tipo da General lembrado, sem janela e sem gravar a memória. */
  newDocumentDirect(): Promise<void>;
  open(): Promise<void>;
  openRecent(path: string): Promise<void>;
  /** Close, Ctrl+W e o × de uma aba (vista): uma vista com outra do mesmo documento aberta fecha sem perguntar; a última pergunta só se alterado; sem id, a da frente. A última aba leva ao estado sem documento (antes deixava um Untitled novo). */
  close(view?: number): Promise<void>;
  /** File > Exit (Ctrl+Q): pergunta pelos alterados na ordem de abertura, sem fechar nada; sem Cancel, grava os documentos abertos (last-documents.json) e fecha a janela; sem documento fecha direto. */
  exit(): Promise<void>;
  /** Edit > Font Mapping...: a janela do documento da frente (OK grava o mapeamento lembrado; Cancel não muda nada). Não é passo de Desfazer nem marca o documento. */
  editFontMapping(): Promise<void>;
  /** File > Close All (Ctrl+Alt+W): closeAllDocuments com a pergunta do Close; no fim, o estado sem documento. */
  closeAll(): Promise<void>;
  /** File > Save All: saveAllDocuments; o Save que devolve 'readOnly' sem aviso. */
  saveAll(): Promise<void>;
  /** File > Revert: só com revertEnabled; a janela Revert?; lê o arquivo como o Open (load); falha → a mensagem do Open e nada muda; senão abre o lido numa aba nova no fim e tira a antiga sem perguntar. */
  revert(): Promise<void>;
  save(): Promise<boolean>;
  saveAs(): Promise<boolean>;
  /** O X da janela: fecha um documento por vez (o da frente, as da esquerda, as da direita); Cancel para no meio e os fechados continuam fechados. devolve true se a janela vai fechar (Cancel ou ocupado = false); `restartForUpdate` é o Restart now do aviso de atualização. */
  requestWindowClose(options?: { restartForUpdate?: boolean }): Promise<boolean>;
  /** Abre um pedido do argumento ou de uma segunda execução (openArgumentFiles); espera a ação de arquivo em andamento e qualquer janela modal (.modal-backdrop) e tenta de novo a cada 250 ms. Não é passo de Desfazer: abrir zera o histórico como o Open. */
  openFromArgument(request: OpenRequest): void;
  /** File > Import > Open External Library (Ctrl+Shift+O): a janela "Open as Library", o aviso de já aberta, a leitura como o Open e o painel da Library do arquivo. */
  openExternalLibrary(): Promise<void>;
  /** Um aviso de texto com OK (os erros de arquivo; também os avisos da exportação). */
  tell(text: string): Promise<void>;
  /**
   * RestorePlan, cada documento pelo caminho do Open a partir do documento já lido (fontes e Font Mapping como o Open), numa aba nova no fim, com `*`; devolve
   * [{ id, key }] na ordem. Não mexe no Open Recent nem no histórico (começa vazio).
   */
  restoreRecovered(rows: readonly RecoveryRow[]): Promise<readonly { id: number; key: string }[]>;
  /** `.fla`/`.nfl` solto: planOpen(..., 'argument') → o já aberto só vem para a frente (sem aviso); senão load + show (aviso do Open se não abre; Open Recent). Não é passo de Desfazer nem muda a última pasta do Open. Ignorado (resolve) com outra ação de arquivo em andamento. */
  /** true se o arquivo ficou aberto (já aberto conta); false se falhou ou foi ignorado. */
  openDropped(path: string): Promise<boolean>;
  /** Soltar mídia sem documento: um Untitled novo (padrões da General lembrada) dentro de flushSync, para a aba nova já ser a da frente quando o import roda. */
  newForDrop(): void;
  /** O mesmo Open sem janela, sem aba e sem Open Recent (a linha de comando): a falha volta em `failed`; a Font Mapping não abre. */
  loadQuiet(path: string): Promise<QuietFile | { failed: string }>;
  /** O que o MCP pede, sem janela. Nenhum é passo de Desfazer. */
  mcp: {
    /** Uma ação de arquivo rodando (busy) ou um aviso, pergunta ou janela do sistema aberta (prompt). */
    busy(): boolean;
    /** startUntitled com { ...newDocumentDefaults(), ...change }; devolve o id do documento novo (o da frente). */
    newDocument(change: DocumentPropertiesChange, request: NewDocumentRequest): number;
    /** rememberOpenFolder(path); alreadyOpen → activate(id, 'open'); senão loadQuiet(path) e a aba nova (openDocument + Open Recent), sem aviso do .fla. Segura `busy` até o fim. */
    open(path: string, alreadyOpen: number | null): Promise<McpOutcome<McpFileDone>>;
    /** documentText(target(id).saved()) → writeFileChecked(path, text, overwrite); ok → setFile(markSaved) + Open Recent; falha → writeFailureText(path, 'save', r). Segura `busy`. */
    save(id: number, path: string, overwrite: boolean): Promise<McpOutcome<McpFileDone>>;
    /** Fecha o documento `id` como o File > Close depois do No (closeIo('home').close: o último leva ao estado sem documento), sem janela. Síncrono. */
    close(id: number, discard: boolean): McpOutcome<McpFileDone>;
  };
}

/**
 * O texto que o Save grava (serializeDocument + as fontes embutidas com Embed fonts); o Save da interface, o MCP e a cópia do Auto-Recovery chamam.
 * `fontsWait` soma o tempo esperando o disco das fontes, que não é da thread da interface: a medida da cópia o desconta.
 */
export async function documentText(saved: Doc, fontsWait?: { ms: number }): Promise<string> {
  if (!saved.embedFonts) return serializeDocument(saved);
  const t0 = performance.now();
  const fonts = await collectEmbeddedFonts(saved);
  if (fontsWait) fontsWait.ms += performance.now() - t0;
  return serializeDocument(saved, fonts);
}

export function useFileActions(deps: FileActionsDeps): FileActions {
  // As ações de arquivo atravessam várias renderizações (perguntas, diálogos): chamam sempre as versões mais recentes das deps.
  const latestDeps = useRef(deps);
  latestDeps.current = deps;
  const d = () => latestDeps.current;
  const api = window.host;
  const ignoreCase = api.platform === 'win32';
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const promptOpen = useRef(false);
  const [recent, setRecentState] = useState<string[]>([]);
  const recentRef = useRef<string[]>([]);

  const updateRecent = (change: (list: string[]) => string[]) => {
    recentRef.current = change(recentRef.current);
    setRecentState(recentRef.current);
    void api.setRecentFiles(recentRef.current);
  };

  // A lista gravada entra por baixo do que já foi aberto ou salvo enquanto ela carregava.
  useEffect(() => {
    void api.getRecentFiles().then((saved) => {
      let list = saved;
      for (const p of [...recentRef.current].reverse()) list = addRecent(list, p, ignoreCase);
      recentRef.current = list;
      setRecentState(list);
    });
  }, []);

  const ask = (name: string) =>
    new Promise<'save' | 'dontSave' | 'cancel'>((resolve) => {
      promptOpen.current = true;
      setPrompt({
        kind: 'unsaved',
        name,
        answer: (a) => {
          promptOpen.current = false;
          setPrompt(null);
          resolve(a);
        },
      });
    });

  const askRevert = () =>
    new Promise<'revert' | 'cancel'>((resolve) => {
      promptOpen.current = true;
      setPrompt({
        kind: 'revert',
        answer: (a) => {
          promptOpen.current = false;
          setPrompt(null);
          resolve(a);
        },
      });
    });

  const tell = (text: string) =>
    new Promise<void>((resolve) => {
      promptOpen.current = true;
      setPrompt({
        kind: 'message',
        text,
        close: () => {
          promptOpen.current = false;
          setPrompt(null);
          resolve();
        },
      });
    });

  const askNewDocument = (memory: NewDocumentMemory) =>
    new Promise<Extract<NewDocumentStep, { kind: 'create' | 'cancel' }>>((resolve) => {
      promptOpen.current = true;
      flushSync(() =>
        setPrompt({
          kind: 'newDocument',
          state: openNewDocumentDialog(memory),
          previewBackground: (d().newDocumentDefaults?.() ?? FACTORY_DOCUMENT_DEFAULTS).backgroundColor,
          answer: (step) => {
            promptOpen.current = false;
            setPrompt(null);
            resolve(step);
          },
        }),
      );
    });

  /** Load Font File... só existe com a caixa do Flush marcada (e a ponte); a janela de abrir e a leitura do arquivo são do main. */
  const loadFontFile = (): (() => Promise<FontFilePick | null>) | undefined => {
    const pick = window.host?.pickFontFile;
    return d().extrasEnabled?.() && pick ? () => pick() : undefined;
  };

  const askFontMapping = (fileName: string, rows: readonly FontMappingRow[], catalog: readonly FontFaceInfo[]) =>
    new Promise<{ rows: readonly FontMappingRow[]; answer: 'ok' | 'cancel' }>((resolve) => {
      promptOpen.current = true;
      setPrompt({
        kind: 'fontMapping',
        fileName,
        rows,
        catalog,
        onLoadFont: loadFontFile(),
        close: (chosen, answer) => {
          promptOpen.current = false;
          setPrompt(null);
          resolve({ rows: chosen, answer });
        },
      });
    });

  /**
   * O OK da Font Mapping com fontes carregadas: guarda os arquivos que as linhas finais usam (<userData>/fonts), lê o catálogo de novo e devolve as linhas (a que
   * falhou ao guardar volta ao valor inicial) com o ambiente novo; o aviso de falha sai depois, por `tell`, quando quem chamou terminar.
   */
  async function settleLoadedFonts(doc: Doc, initial: readonly FontMappingRow[], rows: readonly FontMappingRow[]) {
    const paths = fontsToStore(rows);
    if (paths.length === 0) return { rows, env: await ensureFonts(doc), warnings: [] as string[] };
    const stored = await window.host?.storeUserFonts?.(paths);
    const failed = stored ? stored.failed : paths.map((path) => ({ path, message: 'The font folder is not available.' }));
    await refreshFontCatalog([...(stored?.stored ?? []), ...(stored?.removed ?? [])]);
    const warnings = failed.map((f) => fontStoreFailureText(fileNameOf(f.path), f.message));
    return { rows: failed.length > 0 ? revertRowsOf(initial, rows, failed.map((f) => f.path)) : rows, env: await ensureFonts(doc), warnings };
  }

  /** Edit > Font Mapping...: com documento aberto a janela é a do documento da frente (as fontes que faltam nele); sem documento, a da lista guardada (o Flush sempre tem um). */
  async function editFontMapping(): Promise<void> {
    if (promptOpen.current) return;
    // Sem documento a janela é a global e não há aba da frente para ler (o target lançaria): vale um documento vazio só para o ambiente.
    const none = d().noDocument?.() ?? false;
    const target = none ? null : d().target(frontId());
    const doc = target ? target.saved() : createDocument();
    const fileName = target ? target.file().name : '';
    const env = await ensureFonts(doc);
    const plan = editFontMappingPlan(none ? null : { doc, fileName }, env, hiddenFontMappings());
    const answer = await new Promise<{ rows: readonly FontMappingRow[]; answer: 'ok' | 'cancel' }>((resolve) => {
      promptOpen.current = true;
      setPrompt({
        kind: 'fontMapping',
        fileName,
        rows: plan.rows,
        catalog: env.catalog,
        plan,
        english: d().fontNamesInEnglish?.() ?? false,
        onLoadFont: loadFontFile(),
        close: (rows, a) => {
          promptOpen.current = false;
          setPrompt(null);
          resolve({ rows, answer: a });
        },
      });
    });
    if (answer.answer !== 'ok' || !plan.okEnabled) return;
    const settled = await settleLoadedFonts(doc, plan.rows, answer.rows);
    const { env: now } = settled;
    setFontMapping(plan.mode === 'global' ? replaceFontMapping(settled.rows, now.catalog) : rememberFontMapping(now.mapping, settled.rows, now.catalog), settled.rows);
    for (const text of settled.warnings) await tell(text);
  }

  /**
   * O texto do documento que abre: as fontes lidas, a janela Font Mapping se algum PostScript falta (antes da aba, como o original), o mapeamento
   * lembrado, a família verdadeira e a área dos Static recalculada. Nada disso é passo de Desfazer nem marca o documento.
   */
  async function prepareText(doc: Doc, name: string, quiet = false): Promise<{ doc: Doc; missing: readonly string[] }> {
    let env = await ensureFonts(doc);
    let missing = missingFonts(doc, env.catalog);
    const warnings: string[] = [];
    // Sem Show for missing fonts a janela não abre: vale o mapeamento lembrado ou a padrão, e a fonte nova que falta não entra na lista guardada.
    // O MCP abre sem janela nenhuma: é o mesmo caminho da preferência desligada (as que faltam voltam ao cliente).
    if (openFontMappingAction(missing, quiet ? false : (d().showForMissingFonts?.(missing, name) ?? true)) === 'dialog') {
      const initial = fontMappingRows(missing, env.mapping, env.catalog);
      const answer = await askFontMapping(name, initial, env.catalog);
      // Ao abrir OK e Cancel fazem o mesmo (o original), menos o que os Load Font File... trouxeram: o Cancel os desfaz e nada é guardado; o OK guarda os arquivos.
      let rows = answer.answer === 'cancel' ? cancelLoadedRows(initial, answer.rows) : answer.rows;
      if (answer.answer === 'ok') {
        const settled = await settleLoadedFonts(doc, initial, rows);
        rows = settled.rows;
        env = settled.env;
        warnings.push(...settled.warnings);
      }
      setFontMapping(rememberFontMapping(env.mapping, rows, env.catalog), rows);
      missing = missing.filter((ps) => !rows.some((r) => r.missing === ps && r.loaded?.exact));
    }
    // O símbolo de fonte lido do .fla só diz "negrito = estilo ou Faux": o estilo e as Faux saem da face do catálogo (sem passo de Desfazer).
    const opened = resolveFontItems(withTrueFamilies(doc, env.catalog), env.catalog);
    env = await ensureFonts(opened);
    // O ambiente DESTE documento (com as embutidas dele): fontEnvironment() é o da aba da frente, que ainda não é o que abre.
    for (const text of warnings) await tell(text);
    return { doc: resolveTexts(opened, env), missing };
  }

  /** O aviso do Save em .fla com o que fica de fora; false = Cancel (nada é gravado). */
  const askSaveNotice = (notice: OmittedNotice) =>
    new Promise<boolean>((resolve) => {
      promptOpen.current = true;
      setPrompt({
        kind: 'saveNotice',
        text: notice.text,
        groups: notice.groups,
        answer: (a) => {
          promptOpen.current = false;
          setPrompt(null);
          resolve(a === 'ok');
        },
      });
    });

  const tellOmitted = (notice: OmittedNotice) =>
    new Promise<void>((resolve) => {
      promptOpen.current = true;
      setPrompt({
        kind: 'notice',
        text: notice.text,
        groups: notice.groups,
        close: () => {
          promptOpen.current = false;
          setPrompt(null);
          resolve();
        },
      });
    });

  /**
   * Grava o documento `t` em `path`; erro mostra a mensagem e deixa o arquivo como estava (com asterisco). `readOnlyQuiet` (só o Save All): o arquivo só leitura
   * não avisa nada, devolve 'readOnly' (o Save All o manda ao Save As, como o original).
   */
  async function writeOutcome(t: DocumentTarget, path: string, readOnlyQuiet = false): Promise<SaveOutcome> {
    // Com Embed fonts ligado o Save junta o arquivo de cada face usada (o que a regra de core/text/embeddedFonts.ts manda embutir).
    const saved = t.saved();
    let result;
    let hatch: HatchConversionReport | undefined;
    if (saveFormatOf(path) === 'fla') {
      // O .fla do original não leva tudo (bitmap, texto, filtros...): o aviso diz o que fica de fora e Cancel não grava. A hachura vira formas (a conversão é uma cópia: o documento aberto não muda).
      let bytes: Uint8Array;
      try {
        const { tree, omissions, hatch: converted } = flaTreeFromDocument(saved);
        hatch = converted;
        const notice = flaSaveNotice(fileNameOf(path), omissions);
        if (notice && !(await askSaveNotice(notice))) return 'failed';
        bytes = writeFlaTree(tree, saved.name);
      } catch (e) {
        await tell(`Could not save "${fileNameOf(path)}". ${(e as Error).message}`);
        return 'failed';
      }
      result = await api.writeBinaryFile(path, bytes);
    } else result = await api.writeFile(path, await documentText(saved));
    if (!result.ok) {
      if (readOnlyQuiet && result.readOnly) return 'readOnly';
      await tell(result.inUse ? `Could not save "${fileNameOf(path)}". The file is open in another program.` : `Could not save "${fileNameOf(path)}". ${result.message}`);
      return 'failed';
    }
    t.setFile(markSaved(t.file(), path));
    updateRecent((list) => addRecent(list, path, ignoreCase));
    // A hachura que passou do teto de densidade ficou vazia no arquivo: o Output diz.
    if (hatch) d().output?.(hatchOutputLines(fileNameOf(path), hatch));
    return 'saved';
  }
  const writeTo = async (t: DocumentTarget, path: string): Promise<boolean> => (await writeOutcome(t, path)) === 'saved';

  /** Save As do documento `id`; o caminho de outro documento aberto é recusado depois do diálogo (save-as-onto-open-document). */
  async function saveAsTarget(id: number): Promise<boolean> {
    const t = d().target(id);
    const file = t.file();
    const dir = file.path ? file.path.slice(0, Math.max(file.path.lastIndexOf('/'), file.path.lastIndexOf('\\')) + 1) : '';
    const chosen = await api.showSaveDialog(dir + suggestedFileName(file));
    if (chosen === null) return false;
    const path = ensureSaveExtension(chosen);
    const refused = saveAsBlocked(d().documents().open, path, id, ignoreCase);
    if (refused !== null) {
      await tell(refused);
      return false;
    }
    return writeTo(t, path);
  }

  /** Save do documento `id` (da frente ou de trás): sem caminho vira Save As. */
  const saveTarget = (id: number): Promise<boolean> => {
    const { path } = d().target(id).file();
    return path === null ? saveAsTarget(id) : writeTo(d().target(id), path);
  };
  /** O Save do Save All: o mesmo Save, mas o arquivo só leitura devolve 'readOnly' sem aviso. */
  async function saveForSaveAll(id: number): Promise<SaveOutcome> {
    const { path } = d().target(id).file();
    if (path === null) return (await saveAsTarget(id)) ? 'saved' : 'failed';
    return writeOutcome(d().target(id), path, true);
  }
  const frontId = () => d().documents().docs.current;
  const frontView = () => d().views.tabs().current;

  /** Um documento lido e montado, pronto para abrir numa aba nova (load) ou já aberto (show). */
  interface Loaded {
    doc: Doc;
    file: DocumentFile;
    view?: FlaOpenView;
    notice: OmittedNotice | null;
    /** Os PostScripts que faltam no catálogo (o MCP os devolve; a interface mostrou a janela Font Mapping). */
    missingFonts: readonly string[];
    /** As linhas do Output do arquivo aberto ([] = nenhuma). */
    output: readonly string[];
  }

  /**
   * O resultado de uma importação (.fla do original, XFL zip ou pasta XFL) vira o documento: bitmaps, texto, o arquivo de origem e o aviso do que ficou de fora.
   * O estrago avisa como o original (com o caminho inteiro; nada abre e a aba de antes continua) e devolve null.
   */
  async function finishImport(result: FlaImportResult, path: string, report: (text: string) => Promise<void>, quiet: boolean): Promise<Loaded | null> {
    const name = fileNameOf(path);
    if (!result.ok) {
      await report(flaFailureText(result.error, path, name));
      return null;
    }
    // Os bitmaps decodificados antes de pôr o documento na tela (o roteiro e2e e o compare não veem palco sem bitmap).
    await ensureBitmaps(result.doc);
    // O .fla traz o MP3 e só uma prévia de onda; o PCM do documento é o decodificado pelo Chromium (como no Import), antes de virar aba (não é passo de Desfazer).
    const prepared = await prepareText(await withDecodedMp3(result.doc), name, quiet);
    return { doc: prepared.doc, file: importedFile(path), view: result.view, notice: omittedNotice(name, result.omitted), missingFonts: prepared.missing, output: primitiveOutputLines(name, result.primitives) };
  }

  /** O arquivo que não leu: avisa e, se sumiu, tira do Open Recent. */
  async function unreadable(path: string, message: string, missing: boolean, report: (text: string) => Promise<void>): Promise<null> {
    await report(`Could not open "${fileNameOf(path)}". ${message}`);
    if (missing) updateRecent((list) => removeRecent(list, path, ignoreCase));
    return null;
  }

  /** Um .fla do original (ou o .fla zip do CS5 em diante): lê os bytes e monta o documento. O .fla nunca é gravado (o documento não tem caminho). null = falhou (o aviso já foi dado). */
  async function loadFla(path: string, report: (text: string) => Promise<void>, quiet: boolean): Promise<Loaded | null> {
    const read = await api.readBinaryFile(path);
    if (!read.ok) return unreadable(path, read.message, read.missing, report);
    return finishImport(importFla(read.bytes, fileNameOf(path)), path, report, quiet);
  }

  /**
   * Um .xfl. O .xfl que é um zip abre como o .fla do CS5 (o original faz o mesmo); o marcador de 9 bytes de uma pasta XFL manda ler a pasta (o main lista e traz o
   * DOMDocument.xml) e o core monta o documento igual ao do zip.
   */
  async function loadXfl(path: string, report: (text: string) => Promise<void>, quiet: boolean): Promise<Loaded | null> {
    const read = await api.readBinaryFile(path);
    if (!read.ok) return unreadable(path, read.message, read.missing, report);
    const name = fileNameOf(path);
    if (read.bytes[0] === 0x50 && read.bytes[1] === 0x4b) return finishImport(importFla(read.bytes, name), path, report, quiet);
    const folder = await api.readXflFolder(path);
    if (!folder.ok && folder.problem === undefined) return unreadable(path, folder.message, folder.missing, report);
    return finishImport(folder.ok ? importXflFolder(folder.files, name) : xflContainerFailure(folder.problem!), path, report, quiet);
  }

  /** Lê e monta o documento (.nfl ou .fla) sem trocar nada; falha avisa com OK e devolve null. */
  async function loadWith(path: string, report: (text: string) => Promise<void>, quiet: boolean): Promise<Loaded | null> {
    if (isFlaPath(path)) return loadFla(path, report, quiet);
    if (isXflPath(path)) return loadXfl(path, report, quiet);
    const read = await api.readFile(path);
    if (!read.ok) {
      await report(`Could not open "${fileNameOf(path)}". ${read.message}`);
      if (read.missing) updateRecent((list) => removeRecent(list, path, ignoreCase));
      return null;
    }
    const parsed = parseDocument(read.text, fileNameOf(path));
    if (!parsed.ok) {
      await report(parsed.error.message);
      return null;
    }
    await ensureBitmaps(parsed.doc);
    const prepared = await prepareText(parsed.doc, fileNameOf(path), quiet);
    return { doc: prepared.doc, file: openedFile(path), notice: null, missingFonts: prepared.missing, output: [] };
  }
  const load = (path: string): Promise<Loaded | null> => loadWith(path, tell, false);
  /** O mesmo Open sem janela: a mensagem de cada falha volta em `failed` (o Open Recent tira o arquivo que sumiu como hoje) e a Font Mapping não abre. */
  async function loadQuiet(path: string): Promise<Loaded | { failed: string }> {
    let failed: string | null = null;
    const loaded = await loadWith(
      path,
      async (text) => {
        failed ??= text;
      },
      true,
    );
    return loaded ?? { failed: failed ?? `Could not open "${fileNameOf(path)}".` };
  }

  /** Abre o documento numa aba nova (a da frente), põe no Open Recent e mostra o aviso do .fla, se houver (a aba nova já é a da frente quando o aviso aparece). */
  async function show(loaded: Loaded, path: string) {
    d().openDocument(loaded.doc, loaded.file, loaded.view);
    updateRecent((list) => addRecent(list, path, ignoreCase));
    d().output?.(loaded.output);
    if (loaded.notice) await tellOmitted(loaded.notice);
  }

  /** Open e Open Recent: o arquivo já aberto não é lido de novo (planOpen): o Open avisa com OK e depois traz a aba; o Open Recent vai direto; nenhum mexe no Open Recent. */
  async function openPath(path: string, via: OpenVia) {
    // A pasta do arquivo aberto pelo Open ou pelo Open Recent vira a "última usada" do Open (o argumento de linha de comando não passa por aqui).
    window.host.rememberOpenFolder(path);
    const plan = planOpen(d().documents().open, path, via, ignoreCase);
    if (plan.kind === 'alreadyOpen') {
      if (plan.notice !== null) await tell(plan.notice);
      d().activate(plan.id, 'open');
      return;
    }
    const loaded = await load(path);
    if (loaded) await show(loaded, path);
  }

  /** Documento vazio com os padrões do original e o próximo Untitled-N (New e Close da última aba), numa aba nova. */
  function startUntitled(change: DocumentPropertiesChange = {}, request: NewDocumentRequest = { kind: 'general', script: 3 }) {
    // O número do Untitled só se gasta aqui, ao criar: Esc e Cancel na janela New Document não gastam.
    const n = d().nextUntitled();
    // O New do MCP junta os campos dados (já conferidos como o Document Properties) ao padrão do documento.
    const fresh = newDocumentFrom(request, untitledName(n), { ...(d().newDocumentDefaults?.() ?? FACTORY_DOCUMENT_DEFAULTS), ...documentDefaultsOf(change) });
    const view = d().newDocumentView;
    // A apresentação nasce alterada (asterisco), em Fit in Window e com o painel "Screen"; os outros tipos, como sempre.
    const opening = newDocumentOpening(request);
    d().openDocument(view ? view(fresh) : fresh, opening.dirty ? { ...untitledFile(n), dirty: true } : untitledFile(n), undefined, opening);
  }

  /** As perguntas e o fechamento dos documentos: o nome na pergunta é o do documento (a aba da frente não muda), o Save grava o dele. */
  const closeIo = (afterLast: 'home' | 'window'): CloseIo => ({
    isDirty: (id) => d().target(id).file().dirty,
    ask: (id) => ask(d().target(id).file().name),
    save: saveTarget,
    close: (id) => {
      // Fechar a última aba pelo Close leva ao estado sem documento (a tela inicial só com On launch = Welcome Screen), sem criar Untitled; no X da janela fechar a última fecha a janela.
      if (afterLast === 'home' && d().documents().docs.tabs.length === 1) d().enterHome?.(d().target(id).file().name);
      d().removeDocument(id);
    },
  });

  /** Os documentos salvos abertos agora, na ordem de abertura (o Exit e o X gravam antes de fechar abas). */
  const openNow = (): string[] => lastDocumentsOf(d().documents().docs, (id) => d().target(id).file());
  /** O programa vai fechar: grava os documentos abertos (On launch = Last Documents Open) e fecha a janela. */
  const leave = (paths: readonly string[], restartForUpdate = false) => {
    if (!d().booting?.()) api.setLastDocuments(serializeLastDocuments(paths));
    // Saída normal não deixa cópia de recuperação (síncrono: o finishExpectedExit do e2e sai por app.exit, que pula o will-quit).
    api.recoveryEndSession();
    d().beforeClose?.();
    api.closeWindow(restartForUpdate ? { restartForUpdate: true } : undefined);
  };

  // Uma ação de arquivo por vez: um segundo atalho enquanto a primeira ainda espera uma pergunta ou um
  // diálogo empilharia outra pergunta por cima e a primeira nunca terminaria.
  const busy = useRef(false);
  const exclusive = <A extends unknown[], R>(run: (...args: A) => Promise<R>, ignored: R) =>
    async (...args: A): Promise<R> => {
      if (busy.current || promptOpen.current) return ignored;
      busy.current = true;
      try {
        return await run(...args);
      } finally {
        busy.current = false;
      }
    };

  // Pedidos de abrir arquivo (argumento da partida, segunda execução): um depois do outro, esperando ação de arquivo e janela modal.
  const argumentQueue = useRef<OpenRequest[]>([]);
  const draining = useRef(false);
  // O laço atravessa várias renderizações: chama sempre as versões mais recentes.
  const argumentIo = useRef({ load, show });
  argumentIo.current = { load, show };
  async function drainArgumentQueue() {
    if (draining.current) return;
    draining.current = true;
    try {
      while (argumentQueue.current.length > 0) {
        while (busy.current || promptOpen.current || d().startupHold?.() || document.querySelector('.modal-backdrop')) await new Promise((r) => setTimeout(r, 250));
        const request = argumentQueue.current.shift()!;
        busy.current = true;
        try {
          await openArgumentFiles(request, {
            // O já aberto (também o .fla, pelo caminho de origem) só vem para a frente, sem ler nem avisar.
            openWith: (path) => {
              const plan = planOpen(d().documents().open, path, 'argument', ignoreCase);
              return plan.kind === 'alreadyOpen' ? plan.id : null;
            },
            activate: (id) => d().activate(id, 'open'),
            load: (path) => argumentIo.current.load(path),
            show: (loaded, path) => argumentIo.current.show(loaded, path),
            releaseStartupUntitled: () => d().releaseStartupUntitled?.(),
          });
        } finally {
          busy.current = false;
        }
      }
    } finally {
      draining.current = false;
    }
    // A fila da partida acabou e nenhum arquivo abriu: a área fica como depois de fechar o último.
    d().afterStartupArguments?.();
  }

  /** As três ações do MCP: sem janela, recusadas se outra ação de arquivo roda (a regra do core confere antes; aqui é a garantia contra a corrida). */
  const mcp: FileActions['mcp'] = {
    busy: () => busy.current || promptOpen.current || draining.current || argumentQueue.current.length > 0,
    close(id, discard) {
      if (mcp.busy()) return failOutcome(MCP_FILE_BUSY_TEXT);
      const file = d().target(id).file();
      if (file.dirty && !discard) return failOutcome(mcpUnsavedText(file.name));
      closeIo('home').close(id);
      return okOutcome({ document: id });
    },
    newDocument(change, request) {
      startUntitled(change, request);
      return d().documents().docs.current;
    },
    async open(path, alreadyOpen) {
      if (mcp.busy()) return failOutcome(MCP_FILE_BUSY_TEXT);
      busy.current = true;
      try {
        // A pasta do arquivo aberto vira a "última usada" do Open, como pelo Open da interface.
        api.rememberOpenFolder(path);
        if (alreadyOpen !== null) {
          flushSync(() => d().activate(alreadyOpen, 'open'));
          return okOutcome({ document: alreadyOpen });
        }
        const loaded = await loadQuiet(path);
        if ('failed' in loaded) return failOutcome(loaded.failed);
        flushSync(() => d().openDocument(loaded.doc, loaded.file, loaded.view));
        updateRecent((list) => addRecent(list, path, ignoreCase));
        d().output?.(loaded.output);
        return okOutcome({ document: frontId(), file: loaded.file, omitted: loaded.notice, missingFonts: loaded.missingFonts });
      } finally {
        busy.current = false;
      }
    },
    async save(id, path, overwrite) {
      if (mcp.busy()) return failOutcome(MCP_FILE_BUSY_TEXT);
      busy.current = true;
      try {
        const saved = d().target(id).saved();
        let data: string | Uint8Array;
        let omitted: OmittedNotice | null = null;
        let hatch: HatchConversionReport | undefined;
        if (saveFormatOf(path) === 'fla') {
          // Sem janela; o que o .fla leva de fora volta no resultado.
          try {
            const { tree, omissions, hatch: converted } = flaTreeFromDocument(saved);
            hatch = converted;
            omitted = flaSaveNotice(fileNameOf(path), omissions);
            data = writeFlaTree(tree, saved.name);
          } catch (e) {
            return failOutcome(`Could not save "${fileNameOf(path)}". ${(e as Error).message}`);
          }
        } else data = await documentText(saved);
        const written = await api.writeFileChecked(path, data, overwrite);
        if (!written.ok) return failOutcome(writeFailureText(path, 'save', written));
        const t = d().target(id);
        flushSync(() => t.setFile(markSaved(t.file(), path)));
        updateRecent((list) => addRecent(list, path, ignoreCase));
        if (hatch) d().output?.(hatchOutputLines(fileNameOf(path), hatch));
        return okOutcome({ document: id, bytes: typeof data === 'string' ? new TextEncoder().encode(data).length : data.length, ...(saveFormatOf(path) === 'fla' ? { omitted } : {}) });
      } finally {
        busy.current = false;
      }
    },
  };

  /** Abre os documentos restaurados (uma aba nova no fim cada um, com o asterisco) e devolve o id de cada um com a chave da cópia que o originou. */
  async function restoreRecovered(rows: readonly RecoveryRow[]): Promise<readonly { id: number; key: string }[]> {
    const counter = d().untitledCounter;
    const plan = restorePlan(rows, counter?.get() ?? 0, ignoreCase);
    counter?.set(plan.untitledCounter);
    const opened: { id: number; key: string }[] = [];
    for (const f of plan.files) {
      // Como o Open: os bitmaps decodificados e as fontes (a janela Font Mapping, se uma falta) antes da aba.
      await ensureBitmaps(f.doc);
      const prepared = await prepareText(f.doc, f.file.name);
      flushSync(() => d().openDocument(prepared.doc, f.file));
      opened.push({ id: frontId(), key: f.key });
    }
    return opened;
  }

  const actions: FileActions = {
    loadQuiet,
    mcp,
    restoreRecovered,
    prompt,
    openFromArgument(request) {
      argumentQueue.current.push(request);
      void drainArgumentQueue();
    },
    recent,
    tell,
    newDocument: exclusive(async (opts?: { readonly category: string }) => {
      let memory = d().newDocumentMemory?.() ?? FACTORY_NEW_DOCUMENT_MEMORY;
      if (opts) {
        memory = welcomeTemplateMemory(memory, opts.category);
        d().rememberNewDocument?.(memory);
      }
      const step = await askNewDocument(memory);
      if (step.kind !== 'create') return;
      d().rememberNewDocument?.(step.memory);
      startUntitled({}, step.request);
    }, undefined),
    newDocumentDirect: exclusive(async () => startUntitled({}, directNewRequest(d().newDocumentMemory?.() ?? FACTORY_NEW_DOCUMENT_MEMORY)), undefined),
    createFromWelcome: exclusive(async (request: NewDocumentRequest) => startUntitled({}, request), undefined),
    openFromWelcome: exclusive(async (path: string) => {
      const [exists] = await api.pathsExist([path]);
      if (exists) await openPath(path, 'openRecent');
    }, undefined),
    reopenLastDocuments: exclusive(async (paths: readonly string[]) => {
      const present = await api.pathsExist(paths);
      for (const path of reopenPaths(paths, (p) => present[paths.indexOf(p)] === true)) {
        const loaded = await load(path);
        if (loaded) await show(loaded, path);
      }
    }, undefined),
    open: exclusive(async () => {
      const path = await api.showOpenDialog(d().openFolder?.() ?? null);
      if (path !== null) await openPath(path, 'open');
    }, undefined),
    openRecent: exclusive((path: string) => openPath(path, 'openRecent'), undefined),
    openDropped: exclusive(async (path: string) => {
      const plan = planOpen(d().documents().open, path, 'argument', ignoreCase);
      if (plan.kind === 'alreadyOpen') {
        await d().activate(plan.id, 'open');
        return true;
      }
      const loaded = await load(path);
      if (!loaded) return false;
      await show(loaded, path);
      return true;
    }, false),
    newForDrop() {
      flushSync(() => startUntitled({}, directNewRequest(d().newDocumentMemory?.() ?? FACTORY_NEW_DOCUMENT_MEMORY)));
    },
    openExternalLibrary: exclusive(async () => {
      const ext = d().externalLibraries;
      if (!ext) return;
      const path = await api.showExternalLibraryDialog(d().openFolder?.() ?? null);
      if (path === null) return;
      api.rememberOpenFolder(path);
      // Já aberta: o aviso (só OK) e mais nada; o arquivo nunca é gravado e nenhuma aba nasce.
      const plan = planOpenExternal(ext.paths(), path, ignoreCase);
      if (plan.kind === 'alreadyOpen') return tell(plan.notice);
      const loaded = await load(path);
      if (!loaded) return;
      ext.open(loaded.doc, path);
      d().output?.(loaded.output);
      if (loaded.notice) await tellOmitted(loaded.notice);
    }, undefined),
    close: exclusive(async (view?: number) => {
      const v = view ?? frontView();
      const doc = d().views.docOf(v);
      // Com outra vista do documento aberta fecha sem perguntar, e sem fechar o documento.
      if (d().views.count(doc) > 1) return void d().removeView(v);
      await closeOne(doc, closeIo('home'));
    }, undefined),
    exit: exclusive(async () => {
      // Sem documento sai direto (grava a lista vazia); com documentos grava os abertos (Untitled fora) antes de a pergunta fechar qualquer coisa.
      if (d().noDocument?.()) return leave([]);
      const { close: _close, ...io } = closeIo('window');
      const open = openNow();
      if (await exitDocuments(d().documents().docs, io)) leave(open);
    }, undefined),
    editFontMapping,
    closeAll: exclusive(async () => void (await closeAllDocuments(d().documents().docs, closeIo('home'))), undefined),
    saveAll: exclusive(
      async () =>
        void (await saveAllDocuments(d().documents().docs, {
          isDirty: (id) => d().target(id).file().dirty,
          save: saveForSaveAll,
          // O Save As sugere o nome e a pasta do próprio arquivo (saveAsTarget parte do caminho do documento).
          saveAsSameName: saveAsTarget,
        })),
      undefined,
    ),
    revert: exclusive(async () => {
      const id = frontId();
      const file = d().target(id).file();
      if (!revertEnabled(file)) return;
      if ((await askRevert()) === 'cancel') return;
      // Reabre como o Open (o documento novo no fim, na frente, com o histórico vazio) e tira o antigo sem perguntar; não usa o openPath (ele acharia o próprio arquivo já aberto).
      const loaded = await load(file.path!);
      if (!loaded) return;
      d().openDocument(loaded.doc, loaded.file, loaded.view);
      d().removeDocument(id);
    }, undefined),
    save: exclusive(() => saveTarget(frontId()), false),
    saveAs: exclusive(() => saveAsTarget(frontId()), false),
    requestWindowClose: exclusive(async (options?: { restartForUpdate?: boolean }) => {
      // O X fecha vista por vista; só a última vista de cada documento alterado pergunta (avaliado na hora).
      const restart = options?.restartForUpdate === true;
      if (d().noDocument?.()) {
        leave([], restart);
        return true;
      }
      const open = openNow();
      const windowIo: CloseIo = {
        isDirty: (view) => d().views.count(d().views.docOf(view)) <= 1 && d().target(d().views.docOf(view)).file().dirty,
        ask: (view) => ask(d().target(d().views.docOf(view)).file().name),
        save: (view) => saveTarget(d().views.docOf(view)),
        close: (view) => void d().removeView(view),
      };
      if (!(await closeWindowDocuments(d().views.tabs(), windowIo))) return false;
      leave(open, restart);
      return true;
    }, false),
  };

  // O pedido de fechar a janela chega de fora do React: chama sempre a versão mais recente.
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => api.onCloseRequested(() => void latest.current.requestWindowClose()), []);
  // O Ctrl+Q da janela do Test Movie pede o Exit do programa.
  useEffect(() => api.onExitRequested(() => void latest.current.exit()), []);

  return actions;
}

/** Os campos do DocumentPropertiesChange que o documento novo leva (tamanho, frame rate e fundo); os outros são da janela Document Properties. */
function documentDefaultsOf(change: DocumentPropertiesChange): Partial<DocumentDefaults> {
  return {
    ...(change.width !== undefined ? { width: change.width } : {}),
    ...(change.height !== undefined ? { height: change.height } : {}),
    ...(change.frameRate !== undefined ? { frameRate: change.frameRate } : {}),
    ...(change.backgroundColor !== undefined ? { backgroundColor: change.backgroundColor } : {}),
  };
}
