// Ponte entre o renderer (sandbox) e o processo principal. Só tipos: o preload e o renderer a
// importam com `import type`, então nada daqui vai para o bundle.

import type { FolderPref } from '../core/extraOptions';
import type { OpenRequest } from '../core/launchFiles';
import type { FontFaceInfo } from '../core/text/sfnt';
import type { FontFilePick, FontLoadResult } from '../core/text/userFonts';
import type { MagnificationMark, TestMovieCommand, TestMovieState } from '../core/testMovieControl';
import type { TestMovieKeys } from '../core/shortcuts';
import type { McpToolResult } from '../core/mcp/protocol';
import type { McpServerStatus } from '../core/mcp/settings';
import type { CliJob, CliOutcome } from '../core/cli/exportPlan';
import type { RecoveryListing, RecoveryNowResult, RecoveryWriteRequest, RecoveryWriteResult } from '../core/autoRecovery';
import type { CheckedWriteResult } from './checkedWrite';
import type { ReadXflFolderResult } from './xflFolder';
import type { ThemePref, UiTheme } from '../core/uiTheme';
import type { UpdateCheckReply, UpdateNotice, UpdateNoticeAnswer } from '../core/update';

export type ReadResult = { ok: true; text: string } | { ok: false; missing: boolean; message: string };
export type ReadBinaryResult = { ok: true; bytes: Uint8Array } | { ok: false; missing: boolean; message: string };
/** `readOnly`: a gravação falhou por permissão e o arquivo existe sem o bit de escrita (o atributo de só leitura); o Save All o trata como o original. */
export type WriteResult = { ok: true } | { ok: false; message: string; readOnly?: boolean; /** o arquivo existe e é gravável, mas outro programa o segura (EBUSY, EPERM com o bit de escrita). */ inUse?: boolean };

/** O que File > Print entrega ao processo principal: o HTML de `printHtml` e o papel (cada folha). */
/** O pedido do Test Movie: a janela (ou a aba) e o que ela toca, os bytes de um SWF ou a página de uma apresentação. */
export type TestMovieOpen = {
  title: string;
  width: number;
  height: number;
  background: string;
  tab?: { x: number; y: number; width: number; height: number };
} & (
  | {
      bytes: Uint8Array;
      deviceFonts?: readonly { readonly family: string; readonly style: string; readonly bytes: Uint8Array }[];
      defaultFonts?: { readonly sans: readonly string[]; readonly serif: readonly string[]; readonly typewriter: readonly string[] };
    }
  | { page: Uint8Array }
);

export interface PrintRequest {
  /** printHtml(...) */
  readonly html: string;
  /** O papel orientado em pt (o tamanho de cada folha). */
  readonly paper: { readonly width: number; readonly height: number };
  readonly pageCount: number;
  /** Título do HTML/da tarefa de impressão (o nome do documento). */
  readonly title: string;
}
/** `printed: false` sem mensagem = Cancel (ou o sistema cancelou o trabalho); com mensagem, a impressão falhou. */
export type PrintResult = { readonly printed: true } | { readonly printed: false; readonly message?: string };

export interface HostApi {
  /** process.platform */
  platform: string;
  /** Diálogo Open do sistema; null = cancelado. */
  showOpenDialog(folder?: FolderPref | null): Promise<string | null>;
  /** A janela "Open as Library" (File > Import > Open External Library) com os filtros do Open; null = cancelado. No e2e, a próxima resposta da fila 'open'. */
  showExternalLibraryDialog(folder?: FolderPref | null): Promise<string | null>;
  /** Diálogo Save As do sistema; null = cancelado. `suggestedPath` pode ser só um nome de arquivo. */
  showSaveDialog(suggestedPath: string): Promise<string | null>;
  /**
   * A janela de abrir do Import (título "Import" ou "Import to Library", IMPORT_FILTERS com All Formats proposto, seleção múltipla, a pasta de import.json);
   * grava a pasta do primeiro escolhido. null = cancelado. No e2e, a próxima resposta da fila 'import' (que confere o título e a pasta).
   */
  /** 'Import Bitmap' e 'Import Sound' são o Update e o Import... das janelas de propriedades: um arquivo só, com os tipos da mídia (MEDIA_SOURCE_FILTERS). */
  showImportDialog(title: 'Import' | 'Import to Library' | 'Import Bitmap' | 'Import Sound'): Promise<string[] | null>;
  /**
   * Os bytes e a data de modificação (segundos desde 1970) de um arquivo a importar. Nunca rejeita. Com `maxBytes`, o `stat` vem antes e o arquivo maior que o teto é recusado sem ser
   * lido (`tooLarge: true`); sem ele, como sempre.
   */
  readImportFile(path: string, maxBytes?: number): Promise<{ ok: true; bytes: Uint8Array; modified: number } | { ok: false; message: string; tooLarge?: true }>;
  /** Os nomes dos arquivos (sem subpastas) de uma pasta, para a sequência numerada; [] se não lê. Nunca rejeita. */
  listDirectory(dir: string): Promise<string[]>;
  /** O caminho de cada arquivo solto (webUtils.getPathForFile; '' para um File que não veio do disco). */
  droppedPaths(files: readonly File[]): string[];
  /** Janela de salvar com o título "Export Image" e os filtros dados (o primeiro vem selecionado); null = cancelado. No e2e, a próxima resposta da fila 'save'. */
  showExportDialog(defaultPath: string, filters: { name: string; extensions: string[] }[], title?: 'Export Image' | 'Export Movie' | 'Export Color Swatch' | 'Export Set as HTML' | 'Export HTML Canvas', dirs?: readonly string[]): Promise<string | null>;
  /** Browse... da página Flush das Preferences: escolhe uma pasta (openDirectory); null = Cancel. */
  showFolderDialog(current: string | null): Promise<string | null>;
  /** O arquivo aberto pelo programa (Open, Open Recent, Open External Library, arrastar): o main grava a pasta dele em open-folder.json. */
  rememberOpenFolder(filePath: string): void;
  /** A janela "Import Color Swatch" (Add Colors e Replace Colors) com os tipos do original; o caminho escolhido ou null. No e2e, a próxima resposta da fila 'open'. */
  showSwatchOpenDialog(): Promise<string | null>;
  /** Os bytes de swatches-default.clr (o padrão do Save as Default, preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getDefaultSwatches(): Promise<Uint8Array | null>;
  /** Grava swatches-default.clr (síncrono no main, arquivo temporário + rename). */
  setDefaultSwatches(bytes: Uint8Array): void;
  /** Grava bytes. Nunca rejeita. */
  writeBinaryFile(path: string, bytes: Uint8Array): Promise<WriteResult>;
  /** A gravação do MCP (writeFileChecked no main): absoluto, pasta existente, sem sobrescrever sem overwrite, temporário + rename. Nunca rejeita. */
  writeFileChecked(path: string, data: Uint8Array | string, overwrite: boolean): Promise<CheckedWriteResult>;
  /** O texto de export-image.json (a preferência do Export Image); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getExportPrefs(): Promise<string | null>;
  /** Grava export-image.json (síncrono no main, arquivo temporário + rename). */
  setExportPrefs(text: string): void;
  /** O texto de optimize-curves.json (as caixas da janela Optimize Curves, preferência do programa que sobrevive a fechar o programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getOptimizePrefs(): Promise<string | null>;
  /** Grava optimize-curves.json (síncrono no main, arquivo temporário + rename). */
  setOptimizePrefs(text: string): void;
  /** O texto de expand-soften.json (as janelas Expand Fill e Soften Fill Edges, preferência do programa que sobrevive a fechar o programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getExpandSoftenPrefs(): Promise<string | null>;
  /** Grava expand-soften.json (síncrono no main, arquivo temporário + rename). */
  setExpandSoftenPrefs(text: string): void;
  /** O texto de align.json (o To stage do painel Align, preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getAlignPrefs(): Promise<string | null>;
  /** Grava align.json (síncrono no main, arquivo temporário + rename). */
  setAlignPrefs(text: string): void;
  /** O texto de new-document.json (aba e escolhas lembradas da janela New Document, preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getNewDocumentPrefs(): Promise<string | null>;
  /** Grava new-document.json (síncrono no main, arquivo temporário + rename). */
  setNewDocumentPrefs(text: string): void;
  /** O texto de info-panel.json (o modo do botão de registro do painel Info, preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getInfoPrefs(): Promise<string | null>;
  /** Grava info-panel.json (síncrono no main, arquivo temporário + rename). */
  setInfoPrefs(text: string): void;
  /** O texto de color-panel.json (o modo RGB/HSB do Color, preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getColorPanelPrefs(): Promise<string | null>;
  /** Grava color-panel.json (síncrono no main, arquivo temporário + rename). */
  setColorPanelPrefs(text: string): void;
  /** As faces das fontes do sistema (lidas uma vez por sessão; Windows: %WINDIR%\Fonts e as do usuário; Linux: fc-list ou as pastas do fontconfig). Nunca rejeita. */
  listFonts(): Promise<readonly FontFaceInfo[]>;
  /** Load Font File...: janela de abrir com FONT_FILE_FILTERS; lê e confere no main. null = Cancel. Nunca rejeita. */
  pickFontFile(): Promise<FontFilePick | null>;
  /** OK da Font Mapping: guarda em <userData>/fonts só caminhos devolvidos por pickFontFile. Nunca rejeita. */
  storeUserFonts(paths: readonly string[]): Promise<{ readonly stored: readonly string[]; readonly removed: readonly string[]; readonly failed: readonly { readonly path: string; readonly message: string }[] }>;
  /** load_font do MCP: o main confere o arquivo do caminho (regular, até 64 MiB, fonte de verdade) e o guarda em <userData>/fonts; com ok, o catálogo das carregadas é lido de novo. Nunca rejeita e nunca devolve bytes. */
  loadFontFile(path: string): Promise<FontLoadResult>;
  /** As faces de <userData>/fonts (as carregadas), para o list_fonts dizer a origem de cada família. Nunca rejeita. */
  listLoadedFonts(): Promise<readonly FontFaceInfo[]>;
  /** Os bytes de um arquivo que está no catálogo (outro caminho → null). Nunca rejeita. */
  readFontFile(file: string): Promise<Uint8Array | null>;
  /** O texto (os mapeamentos lembrados da Font Mapping, preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getFontMapping(): Promise<string | null>;
  /** Grava (síncrono no main, arquivo temporário + rename). */
  setFontMapping(text: string): void;
  /** O texto de document-prefs.json (o padrão do documento novo e as seções do Properties, preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getDocumentPrefs(): Promise<string | null>;
  /** Grava document-prefs.json (síncrono no main, arquivo temporário + rename). */
  setDocumentPrefs(text: string): void;
  /** O argumento `--flush-launch=` da janela (o preload o lê de process.argv); null se não veio. Síncrono. */
  launchArgument: string | null;
  /** Se esta carga da página começa com arquivos do argumento (true só na primeira vez que a janela pergunta; o os entrega como hoje). */
  getLaunchState(): Promise<{ startupFiles: boolean }>;
  /** O texto de last-documents.json (os documentos abertos ao sair, On launch = Last Documents Open); null se não existe (ou sem userData próprio). Nunca rejeita. */
  getLastDocuments(): Promise<string | null>;
  /** Grava last-documents.json (síncrono no main, arquivo temporário + rename; desligado sem userData próprio). */
  setLastDocuments(text: string): void;
  /** Para cada caminho, se é um arquivo que existe. Nunca rejeita. */
  pathsExist(paths: readonly string[]): Promise<boolean[]>;
  /** O texto de preferences.json (Edit > Preferences: Undo levels, opções de seleção, cores de destaque, caixas da Pen; preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getPreferences(): Promise<string | null>;
  /** Grava preferences.json (síncrono no main, arquivo temporário + rename). */
  setPreferences(text: string): void;
  /** O texto de view.json (o último Preview Mode escolhido, preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getViewPrefs(): Promise<string | null>;
  /** Grava view.json (síncrono no main, arquivo temporário + rename). */
  setViewPrefs(text: string): void;
  /** O texto de timeline.json (a largura da coluna das camadas da Timeline, preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getTimelinePrefs(): Promise<string | null>;
  /** Grava timeline.json (síncrono no main, arquivo temporário + rename). */
  setTimelinePrefs(text: string): void;
  /** O texto de toolbars.json (Window > Toolbars, preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getToolbarPrefs(): Promise<string | null>;
  /** Grava toolbars.json (síncrono no main, arquivo temporário + rename). */
  setToolbarPrefs(text: string): void;
  /** O texto de keyboard-shortcuts.json (o conjunto de atalhos escolhido e os do usuário, Edit > Keyboard Shortcuts; preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getShortcuts(): Promise<string | null>;
  /** Grava keyboard-shortcuts.json (síncrono no main, arquivo temporário + rename); o main também guarda o texto para a janela do Test Movie. */
  setShortcuts(text: string): void;
  /** O texto de tools-panel.json (os lugares do Tools, Edit > Customize Tools Panel; preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getToolsPanel(): Promise<string | null>;
  /** Grava tools-panel.json (síncrono no main, arquivo temporário + rename). */
  setToolsPanel(text: string): void;
  /** Os ids dos dicionários de ortografia que existem (os que têm .aff e .dic em resources/dictionaries). Nunca rejeita. */
  listDictionaries(): Promise<string[]>;
  /** O .aff e o .dic de um dicionário, decodificados pelo SET do .aff (UTF-8 ou ISO8859-n); null = não existe ou não leu. Nunca rejeita. */
  loadDictionary(id: string): Promise<{ aff: string; dic: string } | null>;
  /** O texto de spelling-setup.json (a Spelling Setup, preferência do programa); null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getSpellingSetup(): Promise<string | null>;
  /** Grava spelling-setup.json (síncrono no main, arquivo temporário + rename). */
  setSpellingSetup(text: string): void;
  /** O caminho padrão do dicionário pessoal (userData/personal-dictionary.txt). */
  personalDictionaryDefaultPath(): Promise<string>;
  /** O texto do dicionário pessoal; arquivo faltando: cria vazio e devolve '' (sem aviso). Nunca rejeita. */
  readPersonalDictionary(path: string): Promise<string>;
  /** Regrava o dicionário pessoal (síncrono no main). */
  writePersonalDictionary(path: string, text: string): void;
  /** A janela Open do sistema (Text files e All files) para escolher o arquivo do dicionário pessoal; null no Cancel. No e2e, a próxima resposta da fila `open`. Nunca rejeita. */
  browsePersonalDictionary(current: string): Promise<string | null>;
  /** A pasta temporária do sistema (FLUSH_TEMP no e2e): onde o Publish e o Test Movie de um documento nunca salvo gravam o Untitled-N. */
  getTempDir(): Promise<string>;
  /**
   * Abre (ou troca) a janela do Test Movie: título `<nome>.swf`, área do tamanho do documento, centrada na janela principal; com `tab`, em vez da janela uma vista sobre a área do palco.
   * Com `bytes` a janela toca o SWF no Ruffle; com `page` (uma apresentação) ela mostra a página do player, servida da memória, sem preload e sem menu.
   */
  openTestMovie(request: TestMovieOpen): Promise<void>;
  /** Com o filme em aba (Open test movie in tabs): a caixa da área do palco (px de conteúdo da janela principal) e se a vista aparece (a aba .swf na frente). */
  setTestMovieTab(state: { bounds?: { x: number; y: number; width: number; height: number }; visible?: boolean }): void;
  /** O filme em aba fechou (Ctrl+W dentro dele): a aba .swf some. Devolve a função que desliga. */
  onTestMovieClosed(listener: () => void): () => void;
  /** Só a página do Test Movie: o filme que a janela toca (null se não há). */
  testMovieData(): Promise<{ bytes: Uint8Array; width: number; height: number; background: string; keys: TestMovieKeys; /** a marca da Magnification do último Test Movie da sessão. */ remembered: MagnificationMark; /** só do e2e: gravar a saída de som do filme. */ recordSound?: true; deviceFonts?: readonly { readonly family: string; readonly style: string; readonly bytes: Uint8Array }[]; defaultFonts?: { readonly sans: readonly string[]; readonly serif: readonly string[]; readonly typewriter: readonly string[] } } | null>;
  /** Só a página do Test Movie: o estado depois de cada comando; o main monta o menu da janela com ele. */
  testMovieState(state: TestMovieState): void;
  /** Só a página do Test Movie: um item do menu da janela foi clicado. Devolve a função que desliga. */
  onTestMovieCommand(listener: (cmd: TestMovieCommand) => void): () => void;
  /** Só a página do Test Movie: avisa que o primeiro quadro já foi desenhado. */
  testMovieReady(): void;
  /** Só a página do Test Movie: Ctrl+W (fecha a janela e volta ao documento). */
  closeTestMovie(): void;
  /** UTF-8; `missing` = o arquivo não existe. Nunca rejeita. */
  readFile(path: string): Promise<ReadResult>;
  /** Os bytes de um arquivo (o .fla do original é binário); `missing` = o arquivo não existe. Nunca rejeita. */
  readBinaryFile(path: string): Promise<ReadBinaryResult>;
  /** A pasta de um `.xfl` (o XFL descompactado): a lista dos arquivos com os bytes só do DOMDocument.xml. Nunca rejeita. */
  readXflFolder(path: string): Promise<ReadXflFolderResult>;
  /** UTF-8. Nunca rejeita. */
  writeFile(path: string, text: string): Promise<WriteResult>;
  getRecentFiles(): Promise<string[]>;
  setRecentFiles(list: string[]): Promise<void>;
  /** O texto de panel-layout.json; null se não existe (ou no modo screenshot sem FLUSH_USER_DATA). Nunca rejeita. */
  getWorkspaceLayout(): Promise<string | null>;
  /** Grava panel-layout.json (síncrono no main: arquivo temporário + rename). */
  setWorkspaceLayout(text: string): void;
  /** O texto de filter-presets.json (os Presets de filtros, preferência do programa); null se não existe. Nunca rejeita. */
  getFilterPresets(): Promise<string | null>;
  /** Grava filter-presets.json (síncrono no main, arquivo temporário + rename). */
  setFilterPresets(text: string): void;
  /** Abre a cópia da prévia HTML (`htmlPath` dentro de <temp>/flush-preview) no navegador do sistema, pelo servidor local. No e2e não abre: anota o endereço. Nunca rejeita. */
  openPreview(htmlPath: string): Promise<WriteResult>;
  /** O Ctrl+Q da janela (ou aba) do Test Movie pediu o Exit; devolve a função que desliga. */
  onExitRequested(listener: () => void): () => void;
  /** Só a página do Test Movie: Ctrl+Q (o Exit do programa). */
  requestExit(): void;
  /** O usuário pediu para fechar a janela; o renderer decide. Devolve a função que desliga. */
  onCloseRequested(listener: () => void): () => void;
  /** Fecha a janela de verdade (depois da pergunta). `restartForUpdate` (o Restart now do aviso) pede que a versão nova abra depois da troca. */
  closeWindow(options?: { restartForUpdate?: boolean }): void;
  /** Help > Updates...: confere na hora, mesmo com a conferência automática desligada. Nunca rejeita. */
  checkForUpdates(): Promise<UpdateCheckReply>;
  /** O aviso de atualização de agora (null = nenhum). */
  getUpdateNotice(): Promise<UpdateNotice | null>;
  /** O aviso mudou (apareceu ou foi fechado). Devolve a função que desliga. */
  onUpdateNotice(listener: (notice: UpdateNotice | null) => void): () => void;
  /** Um botão do aviso (Later, Open release page, Close); o Restart now vai por closeWindow. */
  answerUpdateNotice(answer: UpdateNoticeAnswer): void;
  /** Pedidos de abrir (o argumento da partida e cada segunda execução). Registrar avisa o main que o renderer está pronto (ele manda os que esperavam). Devolve a função que desliga. */
  onOpenRequest(listener: (request: OpenRequest) => void): () => void;
  /** Help > Associate .nfl Files.... Nunca rejeita. */
  associateNflFiles(): Promise<{ ok: boolean; message: string }>;
  /** A janela de cores do sistema com a cor inicial; '#rrggbb' no OK, null no Cancel. No e2e, a próxima resposta da fila `colorDialog`. Nunca rejeita. */
  pickSystemColor(initial: string): Promise<string | null>;
  /** File > Print: abre a janela de impressão do sistema para as folhas do HTML. No e2e, a próxima resposta da fila `printDialog` (imprime em PDF ou cancela). Nunca rejeita. */
  print(request: PrintRequest): Promise<PrintResult>;
  /** O texto puro da área de transferência do sistema (o que outro programa copiou). Nunca rejeita. */
  readClipboardText(): Promise<string>;
  /** A imagem da área de transferência do sistema: os bytes do tipo 'image/png' do primeiro ClipboardItem que o tem e os tipos desse item. null sem imagem. Nunca rejeita. */
  readClipboardImage(): Promise<{ readonly png: Uint8Array; readonly types: readonly string[] } | null>;
  /** Clipboard.has('image/png'). Nunca rejeita (false no erro). */
  hasClipboardImage(): Promise<boolean>;
  /** Põe texto puro na área de transferência do sistema; '' a limpa. */
  writeClipboardText(text: string): void;
  /** Abre (porta) ou fecha (null) o servidor MCP e devolve o estado. Nos modos de lote não abre: devolve 'off'. Nunca rejeita. */
  /** A escolha de Preferences > Flush > Theme (já com a regra da caixa do Flush): o main põe o nativeTheme, a barra de título e o fundo da janela e devolve o tema mostrado. Nunca rejeita. */
  setThemePref(pref: ThemePref): Promise<UiTheme>;
  /** Aplica a escala da interface (já com a regra da caixa do Flush) e devolve a escala aplicada; valor inválido não muda nada e devolve a de agora. */
  setInterfaceScale(scale: number): Promise<number>;
  /** O tema mudou sem o renderer pedir (o sistema trocou com Use system setting). Devolve o desligar. */
  onThemeChanged(listener: (theme: UiTheme) => void): () => void;
  mcpConfigure(config: { port: number } | null): Promise<McpServerStatus>;
  /** O trabalho da exportação pela linha de comando (só a janela escondida desse modo o recebe); null em qualquer outra janela. Nunca rejeita. */
  cliJob(): Promise<CliJob | null>;
  /** A janela escondida devolve o resultado da exportação (bytes e avisos, ou a falha): o main grava o arquivo, escreve no stdout/stderr e sai. */
  cliDone(outcome: CliOutcome): void;
  /** O estado do servidor MCP mudou (abriu, fechou, porta ocupada). Devolve a função que desliga. */
  onMcpStatus(listener: (status: McpServerStatus) => void): () => void;
  /** Um cliente MCP chamou uma ferramenta. Registrar avisa o main que o renderer está pronto. Responda cada `id` com mcpReply. Devolve a função que desliga. */
  onMcpCall(listener: (call: { id: number; name: string; args: Record<string, unknown> }) => void): () => void;
  /** A resposta de uma chamada MCP. */
  mcpReply(id: number, result: McpToolResult): void;
  /** Grava a cópia de recuperação de um documento (o main grava por writeAtomic em userData/recovery). Nunca rejeita. */
  recoveryWrite(req: RecoveryWriteRequest): Promise<RecoveryWriteResult>;
  /** Apaga a cópia desta sessão do documento (Save, Revert, fechar...). */
  recoveryRemove(docId: number): Promise<void>;
  /** As cópias de outras sessões (uma queda ou um Later), com os textos lidos. [] sem pasta. */
  recoveryList(): Promise<RecoveryListing[]>;
  /** Apaga as cópias das chaves (Discard, ou as restauradas com o Auto-Recovery desligado). */
  recoveryDiscard(keys: readonly string[]): Promise<void>;
  /** Saída normal: apaga as cópias desta sessão (síncrono, antes de a janela fechar). */
  recoveryEndSession(): void;
  /** Só e2e: o main pede a cópia forçada (ação autoRecoveryNow); responder com recoveryNowDone. */
  onRecoveryNow(listener: (id: number) => void): () => void;
  recoveryNowDone(id: number, result: RecoveryNowResult): void;
}
