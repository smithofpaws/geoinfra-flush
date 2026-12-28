import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, net, protocol, screen, shell, WebContentsView, webContents, type WebContents } from 'electron';
import { spawn } from 'node:child_process';
import { connect as netConnect, createServer as createNetServer, type Server as NetServer } from 'node:net';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { homedir, totalmem } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { APP_ID, APP_NAME, USER_DATA_FOLDER } from '../core/packaging';
import { userDataDir } from './userData';
import { ICON_ICO, iconHicolorPath } from '../core/appIcon';
import { windowsDocumentIcon } from '../core/fileAssociation';
import { argumentPaths, type OpenRequest } from '../core/launchFiles';
import { composeGifFrames, readGif } from '../core/gif';
import { SWATCH_OPEN_FILTERS } from '../core/swatchFiles';
import { activeShortcutSet, electronAccelerator, keyName, parseShortcutPrefs, testMovieKeys } from '../core/shortcuts';
import { movieLinkHref } from '../core/testMovieControl';
import { firstExistingDir, folderStartDirs, parseFolderPref } from '../core/extraOptions';
import { IMPORT_FILTERS, MEDIA_SOURCE_FILTERS, parseImportDir, serializeImportDir } from '../core/importMedia';
import { gifFrameMeans, gifStructureDifferences, gifTimelineFrames, overBackground } from '../core/gifCompare';
import { parseHex } from '../core/color';
import { decodePng, type RgbaImage } from '../core/png';
import { compareRecording, mixExpected, soundBursts, type ExpectedSound, type VisitSound, type WavSource, audibleFrom, slideVisitSounds, arrivalCuts, fromFirstTurn, shiftLateStart, pageOpening, type OpeningTurn, type PageOpening } from '../core/soundCheck';
import { HTML_MOVIE_SCRIPT_ID, scriptSafeJson } from '../core/htmlCanvas/page';
import { SOUND_LEAD } from '../core/soundClock';
import { mcpExpectation } from '../core/mcp/expectation';
import { PAGE_CONTEXT_COUNTER, PAGE_OPENING_LOG, PAGE_SOUND_PROBE } from './pageSoundProbe';
import { parseWav, soundRateCode } from '../core/soundImport';
import { SOUND_RATE_HZ } from '../core/sound';
import { measureStageRings, stageBorderProblems, stageCornerSheet, type PixelBox } from '../core/stageBorder';
import { contrastRatio, iconToneProblems, iconToneSet, iconToneStats, type IconRgb, type IconToneRule, type IconToneSetId } from '../core/uiIcons';
import { TAB_ROLE_TOKEN, tabStripProblems, tabStripRuns, type TabStripRole } from '../core/tabStrip';
import { doubleClickSpread, dotProblems, dotStats, type DotRgb, type DotRule } from '../core/selectionDots';
import { pixelRectOf, textBackdropProblems, textBackdropStats, type BackdropShot, type Rgb, type TextBackdropKind } from '../core/textBackdrop';
import { testMovieBounds } from '../core/publish';
import { slidesWindowKey, testMovieMenus, type MagnificationMark, type TestMovieCommand, type TestMovieMenu, type TestMovieMenuItem, type TestMovieState } from '../core/testMovieControl';
import { PREVIEW_FOLDER, previewHref } from '../core/publishPreview';
import { previewServer } from './previewServer';
import { htmlServer } from './htmlServer';
import { createMcpServer } from './mcpServer';
import { createRecoveryStore, type RecoveryStore } from './recoveryStore';
import { recoverySessionId, type RecoveryNowResult, type RecoveryWriteRequest } from '../core/autoRecovery';
import { writeAtomic, writeAtomicSync, writeFailure } from './atomicWrite';
import { LIBRARY_OPEN_FILTERS, OPEN_FILTERS, SAVE_AS_FILTERS } from '../core/session';
import { writeFileChecked } from './checkedWrite';
import { mcpCallDeadline, mcpDeadlineText } from '../core/mcp/fileTools';
import type { McpToolResult } from '../core/mcp/protocol';
import { MCP_PORT_RANGE } from '../core/mcp/settings';
import { parseRecent, serializeRecent } from '../core/recent';
import { launchArgument } from '../core/welcome';
import { CLI_EXIT, cliHelpText, cliMissingInputText, cliUsageError, mergeParams, parseCommandLine, type CliExportArgs } from '../core/cli/args';
import type { CliJob } from '../core/cli/exportPlan';
import { writeFailureText } from '../core/mcp/files';
import { exitAfterFlush, runCli, writeAndExit } from './cli';
import { cliSessionDir, cliSessionRoot, staleCliSessions } from './cliSession';
import { effectiveTheme, interfaceScaleOf, runInterfaceScale, runThemePref, themePrefOf, parsePreferences } from '../core/preferences';
import { FACTORY_INTERFACE_SCALE, minWindowSizeOf, viewPoint, parseInterfaceScale, testMovieContentSize, titleBarHeightOf, viewRect, zoomFactorOf, type InterfaceScale } from '../core/interfaceScale';
import { WINDOW_CHROME, parseThemePref, type ThemePref, type UiTheme } from '../core/uiTheme';
import { edgeGapProblem, type LayoutEdge } from '../core/layoutCompare';
import { MEDIA_DIALOG_LAYOUTS, mediaDialogProblems, type MeasuredMediaDialog } from '../core/mediaDialogLayout';
import { associateNfl } from './association';
import { readXflFolder } from './xflFolder';
import { pickSystemColor } from './systemColor';
import { clientToScreen, osMouse } from './osMouse';
import type { PrintRequest, PrintResult, ReadBinaryResult, ReadResult, TestMovieOpen, WriteResult } from './api';
import { invalidateUserFonts, listAllFonts, listLoadedFonts, readCatalogFont, setHiddenFontFamilies, setUserFontsDir, userFontsDir } from './fonts';
import { loadUserFontFile, storeUserFonts } from './userFonts';
import { FONT_FILE_FILTERS, USER_FONTS_FOLDER, checkFontFile, fontFileSizeProblem, type FontFilePick, type FontLoadResult } from '../core/text/userFonts';
import { substituteVars } from '../core/bench';
import { COLLECTOR_SCRIPT, PAGE_ENV_SCRIPT, beginScript, endScript, phaseOf, type RawPhase } from './perfCollect';
import type { PerfEnv, PerfPhase, PerfRun } from '../core/perf';
import type { StressParams } from '../core/bench';
import { COMPARISON_FILE, comparisonMode, loadComparison, type ComparisonHost, type ComparisonMode } from './comparisonHost';
import { mimeOf, pngOf } from './imageFiles';
import { runAcervoAction, type AcervoActionSpec } from './acervoAction';
import type { PackageArch, PackagePlatform } from '../core/packaging';
import { parseWaitPid, updateMode, updateOffText, type UpdateCheckReply, type UpdateEnvironment, type UpdateMode, type UpdateNotice, type UpdateNoticeAnswer } from '../core/update';
import { linuxTarget, simulatedTarget, windowsTarget, type LinuxTarget, type WindowsTarget } from '../core/updateSwap';
import { createUpdater, type UpdateSnapshot, type Updater } from './updater';
import { createUpdateNet } from './updateNet';
import { nodeUpdateFiles } from './updateFiles';

// A linha de comando que exporta uma figura sem janela (--export, --set, --params, --frame) ou que só mostra a ajuda: decidida antes de tudo (da trava de instância, do
// ready, de qualquer janela). Sem nenhuma dessas chaves a partida é a de sempre e os argumentos são arquivos a abrir.
const cliCommand = parseCommandLine(process.argv.slice(process.defaultApp ? 2 : 1));
/** Exportar pela linha de comando: janela escondida, sem trava, sem recuperação, sem MCP, sem atualizador e sem gravar preferência. */
const cliMode = () => cliCommand.kind === 'export';
/** Ajuda e argumento errado não abrem nada: escrevem e saem. */
const cliTerminal = cliCommand.kind === 'help' || cliCommand.kind === 'invalid';
if (cliCommand.kind === 'help') writeAndExit(process.stdout, cliHelpText(), CLI_EXIT.written);
else if (cliCommand.kind === 'invalid') writeAndExit(process.stderr, `${cliUsageError(cliCommand.message)}\n`, CLI_EXIT.usage);
// O stdout da exportação só leva a linha do arquivo gravado: o que o main escreve no console vai ao stderr.
if (cliMode()) console.log = console.info = console.debug = (...args: unknown[]) => console.error(...args);

// Modo: 1 px CSS = 1 px do print, qualquer que seja a escala do Windows.
if (process.env.FLUSH_LAYOUT) app.commandLine.appendSwitch('force-device-scale-factor', '1');

// Só para medida: simula a escala de tela alta (2 e 3). O pacote não liga a chave por conta própria.
const measureScale = Number(process.env.FLUSH_SCALE);
if (!process.env.FLUSH_LAYOUT && Number.isFinite(measureScale) && measureScale > 0 && measureScale <= 4) app.commandLine.appendSwitch('force-device-scale-factor', String(measureScale));

// O Ruffle busca o .wasm com `fetch`, que não lê file://: a página do Test Movie é servida por um esquema próprio que serve out/renderer.
protocol.registerSchemesAsPrivileged([{ scheme: 'flush-app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// A versão reaberta pelo atualizador espera o processo antigo sumir antes de pedir a trava de instância (senão a trava, ainda do antigo,
// a faria sair). No máximo 15 s; o processo antigo é o que acabou de fechar a janela, então é rápido.
{
  const waitPid = parseWaitPid(process.env);
  if (waitPid !== null) {
    const pause = new Int32Array(new SharedArrayBuffer(4));
    for (let waited = 0; waited < 15_000; waited += 100) {
      try {
        process.kill(waitPid, 0);
      } catch {
        break;
      }
      Atomics.wait(pause, 0, 0, 100);
    }
  }
  delete process.env.FLUSH_UPDATE_WAIT_PID;
}

/** Modos de lote (screenshot, compare, layout, swf-check e a sonda) rodam com o Flush do usuário aberto: sem a trava de instância. */
const batchMode = () => !!(process.env.FLUSH_COMPARE || process.env.FLUSH_LAYOUT || process.env.FLUSH_SWF_CHECK || process.env.FLUSH_PROBE || (process.env.FLUSH_SCREENSHOT && !process.env.FLUSH_ACTIONS));

// Identidade do programa. a pasta de dados é <appData>/flush (nunca o nome do app: no Linux "Flush" seria outra pasta), decidida antes de o Chromium
// abrir o perfil. O lote usa uma pasta descartável e o e2e o FLUSH_USER_DATA do roteiro: nenhum lê nem suja a do usuário.
app.setName(APP_NAME);
app.setPath('userData', userDataDir({ override: process.env.FLUSH_USER_DATA, batch: batchMode(), appData: app.getPath('appData'), temp: app.getPath('temp') }));
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
// O perfil do Chromium da exportação pela linha de comando é descartável e de cada processo (não disputa o do Flush aberto nem o de outra execução em paralelo); a pasta de dados
// do usuário segue a de sempre (lê as fontes carregadas, a Font Mapping e as opções lembradas).
if (cliMode()) {
  // O stderr só leva o que o programa avisa: o Chromium (placa de vídeo, cache) escreve ali os erros dele, que a pessoa não pode tratar.
  app.commandLine.appendSwitch('log-level', '3');
  const sessionTemp = process.env.FLUSH_TEMP ?? app.getPath('temp');
  app.setPath('sessionData', cliSessionDir(sessionTemp, process.pid));
  void staleCliSessions(cliSessionRoot(sessionTemp), (pid) => {
    if (pid === process.pid) return true;
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === 'EPERM';
    }
  });
}

/** O ícone das janelas: no Windows empacotado é o do próprio Flush.exe (undefined); fora dele, a cópia do ícone em icone/. */
function windowIcon(): string | undefined {
  if (process.platform === 'win32') return app.isPackaged ? undefined : join(app.getAppPath(), ...ICON_ICO.split('/'));
  return join(app.isPackaged ? process.resourcesPath : app.getAppPath(), ...iconHicolorPath(256).split('/'));
}

// Os arquivos do argumento (o duplo clique é só o executável com o caminho). Instância única, como o original: a segunda execução
// entrega os caminhos à primeira e termina.
const launchPaths = batchMode() || cliMode() || cliTerminal ? [] : argumentPaths(process.argv, process.defaultApp ? 2 : 1).map((p) => resolve(process.cwd(), p));
const gotInstanceLock = batchMode() || cliMode() || cliTerminal ? true : app.requestSingleInstanceLock({ files: launchPaths });
if (!gotInstanceLock) {
  console.log(`O ${APP_NAME} já está aberto: o pedido foi entregue a ele.`);
  app.quit();
}

// As cópias do Auto-Recovery. O lote roda com o Flush do usuário aberto e sem a trava: veria as cópias vivas dela como queda, então não tem
// pasta. No e2e vale o FLUSH_USER_DATA do roteiro, como o resto. Sem a trava (segunda execução) este processo termina e não cria nada.
const recoveryStore: RecoveryStore | null =
  batchMode() || cliMode() || cliTerminal || !gotInstanceLock ? null : createRecoveryStore({ dir: join(app.getPath('userData'), 'recovery'), session: recoverySessionId(Date.now(), Math.random()), now: () => Date.now() });
/** O renderer caiu (render-process-gone): as cópias ficam para a próxima abertura, o will-quit não as apaga. */
let rendererGone = false;

/** Automação = lote ou e2e sem a ação `startup` (que liga FLUSH_HONOR_ON_LAUNCH): nasce com o Untitled-1, como nas versões anteriores. */
const automationLaunch = () => (batchMode() || !!process.env.FLUSH_ACTIONS) && !process.env.FLUSH_HONOR_ON_LAUNCH;

/** Lote e e2e partem com as caixas "Hide features unavailable", "Show theme switcher" e "Stroke hinting on by default" desmarcadas (a interface do original), salvo o roteiro com startup.honorHideUnavailable. */
const originalInterfaceLaunch = () => (batchMode() || e2eMode()) && !process.env.FLUSH_HONOR_HIDE_UNAVAILABLE;

const recentPath = () => join(app.getPath('userData'), 'recent-files.json');
const layoutPath = () => join(app.getPath('userData'), 'panel-layout.json');
// A Spelling Setup e o dicionário pessoal (preferências do programa); os dicionários embutidos ficam em resources/dictionaries (no pacote, ao lado do app.asar).
const spellingSetupPath = () => join(app.getPath('userData'), 'spelling-setup.json');
const personalDictionaryPath = () => join(app.getPath('userData'), 'personal-dictionary.txt');
const dictionariesDir = () => (app.isPackaged ? join(process.resourcesPath, 'dictionaries') : join(app.getAppPath(), 'resources', 'dictionaries'));
// O padrão do Save as Default do Swatches (os bytes de um .clr), preferência do programa.
const swatchesDefaultPath = () => join(app.getPath('userData'), 'swatches-default.clr');
const filterPresetsPath = () => join(app.getPath('userData'), 'filter-presets.json');
const exportPrefsPath = () => join(app.getPath('userData'), 'export-image.json');
const alignPrefsPath = () => join(app.getPath('userData'), 'align.json');
const newDocPrefsPath = () => join(app.getPath('userData'), 'new-document.json');
// Os documentos que estavam abertos ao sair (On launch = Last Documents Open), preferência do programa.
const lastDocumentsPath = () => join(app.getPath('userData'), 'last-documents.json');
const optimizePrefsPath = () => join(app.getPath('userData'), 'optimize-curves.json');
const expandSoftenPrefsPath = () => join(app.getPath('userData'), 'expand-soften.json');
const infoPrefsPath = () => join(app.getPath('userData'), 'info-panel.json');
const colorPanelPrefsPath = () => join(app.getPath('userData'), 'color-panel.json');
const fontMappingPath = () => join(app.getPath('userData'), 'font-mapping.json');
const documentPrefsPath = () => join(app.getPath('userData'), 'document-prefs.json');
// Edit > Preferences, preferência do programa.
const preferencesPath = () => join(app.getPath('userData'), 'preferences.json');
const viewPrefsPath = () => join(app.getPath('userData'), 'view.json');
// A largura da coluna das camadas da Timeline (a alça da barra de baixo) é do programa e volta igual ao reabrir.
const timelinePrefsPath = () => join(app.getPath('userData'), 'timeline.json');
// Window > Toolbars (visibilidade das três barras e o lugar da Main e da Controller): do programa, não do workspace.
const toolbarPrefsPath = () => join(app.getPath('userData'), 'toolbars.json');
const toolsPanelPath = () => join(app.getPath('userData'), 'tools-panel.json');
// Edit > Keyboard Shortcuts, o conjunto escolhido e os do usuário (preferência do programa).
const shortcutsPath = () => join(app.getPath('userData'), 'keyboard-shortcuts.json');
/** O último texto de atalhos que o renderer mandou (guardado também com o arquivo desligado: a janela do Test Movie do e2e usa o conjunto do roteiro). */
let shortcutsText: string | null = null;
// A última pasta de onde se importou (a mesma para Import to Stage e Import to Library).
const importPrefsPath = () => join(app.getPath('userData'), 'import.json');
// A pasta do último arquivo aberto pelo Open, Open Recent e Open External Library (mesmo formato do import.json).
const openFolderPath = () => join(app.getPath('userData'), 'open-folder.json');
// `npm run screenshot` sem userData próprio parte do layout padrão e não suja o do usuário.
const layoutFileOff = () => (!!process.env.FLUSH_SCREENSHOT || !!process.env.FLUSH_COMPARE || !!process.env.FLUSH_LAYOUT) && !process.env.FLUSH_USER_DATA;
/** Gravar preferência: desligado como a leitura (layoutFileOff) e também na exportação pela linha de comando, que só lê o que a pessoa configurou. */
const prefsWriteOff = () => layoutFileOff() || cliMode();
// As fontes que o usuário carregou pela Font Mapping ficam em <userData>/fonts (desligada sem userData próprio, como as preferências).
setUserFontsDir(layoutFileOff() ? null : join(app.getPath('userData'), USER_FONTS_FOLDER));

/**
 * Modo e2e (FLUSH_ACTIONS): os diálogos de arquivo não abrem; cada um tira a próxima resposta da
 * fila do seu tipo. Diálogo com a fila vazia, ou resposta que sobra no fim, falha o roteiro.
 */
const e2eMode = () => !!process.env.FLUSH_ACTIONS;
// `expectDir` e `expectName` conferem a pasta e o nome com que a janela abriria ({system} = o sistema escolhe, {documents} = Documentos).
interface DialogAnswer {
  path: string | null;
  expectDir?: string;
  expectName?: string;
  /** Os nomes dos tipos que a janela do Save As lista, na ordem. */
  expectFilters?: string[];
}
type DialogKind = 'open' | 'save' | 'folder';
const dialogAnswers: Record<DialogKind, DialogAnswer[]> = { open: [], save: [], folder: [] };
// As respostas da janela do Import no e2e (ação `dialog: "import"`): os caminhos escolhidos (null = Cancel) e o que a janela tem de mostrar ao abrir.
const importAnswers: { paths: string[] | null; expectTitle?: string; expectDir?: string }[] = [];
// Respostas da janela de cores do sistema no e2e (ação `colorDialog`); `initial` confere a cor com que ela abriu.
const colorAnswers: { answer: string | null; initial?: string }[] = [];
// Respostas da janela de impressão no e2e (ação `printDialog`): imprime em PDF (e confere folhas, papel e a 1ª folha) ou cancela.
interface PrintAnswer {
  answer: 'print' | 'cancel';
  pdf?: string;
  pages?: number;
  media?: [number, number];
  firstPage?: string;
}
const printAnswers: PrintAnswer[] = [];
let e2eFailed = false;
/** O que o roteiro reprovou e as fontes do Windows que faltaram aqui: vão no arquivo de resultado (FLUSH_E2E_RESULT) que o runner lê. */
const e2eFailures: string[] = [];
const e2eMissingFonts = new Set<string>();
const e2eFail = (message: string) => {
  e2eFailed = true;
  e2eFailures.push(message);
  console.log(`e2e: ${message}`);
};
/** O roteiro para aqui sem reprovar: o que vem depois não se mede nesta máquina (saída 77, a não ser que já tenha falhado). */
class E2eSkip extends Error {}
/** O motivo do pulo; null = o roteiro foi até o fim. */
let e2eSkipped: string | null = null;
/** O programa não abriu a janela Font Mapping (missingFontsProbe.ts): a saída do roteiro diz que fontes faltaram. */
function noteMissingFonts(message: string): void {
  const found = /^e2e-missing-fonts (.*)$/.exec(message);
  if (!found) return;
  const { fileName, missing } = JSON.parse(found[1]!) as { fileName: string; missing: string[] };
  for (const name of missing) e2eMissingFonts.add(name);
  console.log(`e2e: faltam nesta máquina ${missing.join(', ')} (${fileName}): a janela Font Mapping não abriu`);
}
/** As famílias de `families` que o catálogo de fontes (o do sistema e as carregadas) não tem. */
async function absentFontFamilies(families: readonly string[]): Promise<string[]> {
  const have = new Set((await listAllFonts()).map((f) => f.family.toLowerCase()));
  return families.filter((f) => !have.has(f.toLowerCase()));
}
/** true quando um AudioContext da página do documento não anda em 2 s: a máquina não tem saída de som. */
async function noSoundOutput(main: WebContents): Promise<boolean> {
  return (await main.executeJavaScript(
    `(async () => { const c = new AudioContext(); const t = performance.now(); void c.resume(); while (c.currentTime === 0 && performance.now() - t < 2000) await new Promise((r) => setTimeout(r, 50)); const still = c.currentTime === 0; void c.close(); return still; })()`,
    true,
  )) as boolean;
}
/** `dir`: a pasta com que a janela abriria (null = o sistema escolhe; undefined = a janela não informa); `name`: o nome sugerido. */
function nextAnswer(kind: DialogKind, dir?: string | null, name?: string, filters?: readonly string[]): string | null {
  const answer = dialogAnswers[kind].shift();
  if (answer === undefined) {
    e2eFail(`o diálogo ${kind} abriu sem resposta na fila`);
    return null;
  }
  if (answer.expectDir !== undefined) {
    const want = answer.expectDir;
    if (dir === undefined) e2eFail(`o diálogo ${kind} não informa a pasta, mas o roteiro espera "${want}"`);
    else if (want === '{system}') {
      if (dir !== null) e2eFail(`o diálogo ${kind} abriria na pasta "${dir}", esperado a escolha do sistema`);
    } else if (dir === null || resolve(dir) !== resolve(want === '{documents}' ? app.getPath('documents') : want)) {
      e2eFail(`o diálogo ${kind} abriria na pasta "${dir}", esperado "${want}"`);
    }
  }
  if (answer.expectName !== undefined && answer.expectName !== name) e2eFail(`o diálogo ${kind} sugeriu o nome "${name}", esperado "${answer.expectName}"`);
  if (answer.expectFilters !== undefined && JSON.stringify(answer.expectFilters) !== JSON.stringify(filters ?? [])) e2eFail(`o diálogo ${kind} lista os tipos ${JSON.stringify(filters ?? [])}, esperado ${JSON.stringify(answer.expectFilters)}`);
  return answer.path;
}

let allowClose = false;
let mainWindow: BrowserWindow | null = null;

// ---------- Tema da interface ----------

/** A escolha efetiva da execução: a do preferences.json com as regras da caixa do Flush (themePrefOf) e do lote (runThemePref: screenshot, compare, layout, swf-check e sonda ficam no Dark). */
let themePref: ThemePref = 'dark';
/** O tema mostrado e as cores da moldura aplicadas por último: a barra de título não tem leitor, então a ação e2e `expectTheme` as confere por aqui. */
let appliedTheme: UiTheme = 'dark';
let appliedChrome = WINDOW_CHROME.dark;
/** A escala da interface aplicada (zoom da página, altura da barra de título, mínimo da janela) e a última altura posta no titleBarOverlay (a ação e2e `expectInterfaceScale` as confere). */
let appliedScale: InterfaceScale = FACTORY_INTERFACE_SCALE;
let appliedTitleBarHeight = titleBarHeightOf(FACTORY_INTERFACE_SCALE);
/** O tema do sistema simulado no e2e (o roteiro parte com o sistema escuro e a ação `systemTheme` o muda); fora do e2e o sistema de verdade é o nativeTheme. */
let simulatedSystemDark = true;

/** A escolha de uma execução a partir do texto do preferences.json (sem userData próprio no screenshot, compare e layout não há arquivo: fábrica). */
function themePrefOfStorage(): ThemePref {
  let text: string | null = null;
  if (!layoutFileOff()) {
    try {
      text = readFileSync(preferencesPath(), 'utf8');
    } catch {
      text = null;
    }
  }
  return runThemePref(themePrefOf(parsePreferences(text)), batchMode());
}

/** A escala da partida a partir do preferences.json (caixa do Flush e lote como no tema); o roteiro e2e e o lote partem de 100%. */
function interfaceScaleOfStorage(): InterfaceScale {
  let text: string | null = null;
  if (!layoutFileOff()) {
    try {
      text = readFileSync(preferencesPath(), 'utf8');
    } catch {
      text = null;
    }
  }
  return runInterfaceScale(interfaceScaleOf(parsePreferences(text)), batchMode() || e2eMode());
}

/** O mínimo da janela principal na escala, preso à área de trabalho da tela onde ela está. */
function minimumSizeFor(s: InterfaceScale, win: BrowserWindow | null): { w: number; h: number } {
  const display = win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
  return minWindowSizeOf(s, { w: display.workAreaSize.width, h: display.workAreaSize.height });
}

/** Troca a escala ao vivo: zoom da página, barra de título, tamanho mínimo e o Test Movie aberto. Devolve a escala aplicada. */
function applyInterfaceScale(s: InterfaceScale): InterfaceScale {
  appliedScale = s;
  const f = zoomFactorOf(s);
  const win = mainWindow;
  if (win && !win.isDestroyed()) {
    win.webContents.setZoomFactor(f);
    appliedTitleBarHeight = titleBarHeightOf(s);
    win.setTitleBarOverlay({ color: appliedChrome.titleBar, symbolColor: appliedChrome.titleSymbol, height: appliedTitleBarHeight });
    const min = minimumSizeFor(s, win);
    win.setMinimumSize(min.w, min.h);
  }
  const movie = testMovie;
  if (movie && !movie.contents.isDestroyed()) {
    movie.contents.setZoomFactor(f);
    if (movie.win && !movie.win.isDestroyed()) movie.win.setContentSize(...sizeTuple(testMovieContentSize(movie.request, s)));
  }
  return s;
}
const sizeTuple = (z: { width: number; height: number }): [number, number] => [z.width, z.height];

/**
 * Põe a escolha no nativeTheme (menus, barras de rolagem e janelas do sistema seguem) e devolve o tema mostrado. No e2e o "sistema" é o simulado e o nativeTheme segue o tema
 * efetivo, para a máquina do usuário não vazar no roteiro; fora dele, 'system' deixa o nativeTheme seguir o sistema de verdade.
 */
function settleTheme(): UiTheme {
  if (e2eMode()) {
    const theme = effectiveTheme(themePref, simulatedSystemDark);
    nativeTheme.themeSource = theme;
    return theme;
  }
  nativeTheme.themeSource = themePref;
  return effectiveTheme(themePref, nativeTheme.shouldUseDarkColors);
}

/** A moldura da janela principal (barra de título e fundo) no tema; vale também para a janela que ainda vai nascer (createWindow lê appliedChrome). */
function applyWindowChrome(theme: UiTheme): void {
  appliedTheme = theme;
  appliedChrome = WINDOW_CHROME[theme];
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  appliedTitleBarHeight = titleBarHeightOf(appliedScale);
  win.setTitleBarOverlay({ color: appliedChrome.titleBar, symbolColor: appliedChrome.titleSymbol, height: appliedTitleBarHeight });
  win.setBackgroundColor(appliedChrome.background);
}

/** A escolha das Preferences (o OK) ou a da partida: aplica e devolve o tema mostrado. */
function applyThemePref(pref: ThemePref): UiTheme {
  themePref = runThemePref(pref, batchMode());
  const theme = settleTheme();
  if (theme !== appliedTheme) applyWindowChrome(theme);
  return theme;
}

/** O sistema mudou de tema (o evento `updated` do nativeTheme; no e2e, a ação `systemTheme`): com Use system setting a interface troca ao vivo. O evento também chega quando o próprio main troca o themeSource: só age se o tema efetivo mudou. */
function onSystemThemeUpdated(): void {
  if (themePref !== 'system') return;
  const theme = settleTheme();
  if (theme === appliedTheme) return;
  applyWindowChrome(theme);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('theme:changed', theme);
}
nativeTheme.on('updated', () => {
  if (!e2eMode()) onSystemThemeUpdated();
});

// ---------- Servidor MCP ----------

/** O renderer registrou o ouvinte das chamadas (mcp:ready); some a cada carga da página. */
let mcpRendererReady = false;
let mcpCallId = 0;
const mcpPending = new Map<number, { resolve: (r: McpToolResult) => void; timer: NodeJS.Timeout }>();
const mcpError = (text: string): McpToolResult => ({ content: [{ type: 'text', text }], isError: true });
/** Responde todas as chamadas que esperam (a página recarregou: a resposta não virá). */
function mcpFailPending(text: string) {
  for (const [id, p] of mcpPending) {
    clearTimeout(p.timer);
    p.resolve(mcpError(text));
    mcpPending.delete(id);
  }
}
const mcpServer = createMcpServer({
  version: app.getVersion(),
  // Leva a chamada ao renderer, que lê o documento aberto; o prazo é de 30 s (10 minutos nas ferramentas de arquivo).
  callTool: (name, args) =>
    new Promise<McpToolResult>((resolve) => {
      const win = mainWindow;
      if (!mcpRendererReady || !win || win.isDestroyed()) return resolve(mcpError(`${APP_NAME} is not ready.`));
      const id = ++mcpCallId;
      const timer = setTimeout(() => {
        mcpPending.delete(id);
        resolve(mcpError(mcpDeadlineText(name)));
      }, mcpCallDeadline(name));
      mcpPending.set(id, { resolve, timer });
      win.webContents.send('mcp:call', { id, name, args });
    }),
  onStatus: (status) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('mcp:status', status);
  },
});
/** As portas que a ação holdPort ocupa até o fim do roteiro. */
const heldPorts: NetServer[] = [];

// ---------- Pedidos de abrir arquivo ----------

/** Pedidos que esperam o renderer ligar o ouvinte (a partida) e depois de um reload. */
const pendingOpen: OpenRequest[] = [];
let rendererReady = false;
/** Ms do início do processo até o primeiro `app:open-ready` (null se o sistema não informa a criação do processo). */
let launchMs: number | null = null;
let secondInstances = 0;

function deliver(request: OpenRequest) {
  pendingOpen.push(request);
  flushOpenRequests();
}
function flushOpenRequests() {
  if (!rendererReady || !mainWindow || mainWindow.isDestroyed()) return;
  for (const request of pendingOpen.splice(0)) mainWindow.webContents.send('app:open-request', request);
}
/** Traz a janela para a frente, saindo do minimizado; no e2e sem roubar o foco (como o Test Movie `quiet`). */
function bringToFront(win: BrowserWindow) {
  if (win.isMinimized()) win.restore();
  if (e2eMode()) win.showInactive();
  else {
    win.show();
    win.focus();
  }
}

// ---------- Test Movie ----------

/** A caixa da área do palco na janela principal, em px de conteúdo (Open test movie in tabs). */
interface TestMovieTabBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** Ver o tipo da ação `expectBrowserPreview`. */
interface BrowserPreviewAction {
  expectBrowserPreview: string;
  screenshot: string;
  size?: [number, number];
  timeout?: number;
  expect?: 'loaded' | 'failed';
  swap?: { from: string; as: string };
  language?: string;
  block?: string[];
  rightClick?: [number, number];
  playerTexts?: { contains?: string[]; lacks?: string[] };
}
/**
 * O que o Test Movie abre: o SWF no Ruffle (`bytes`, com as fontes de dispositivo e o mapa _sans/_serif/_typewriter) ou a página de uma apresentação (`page`). Com `tab` (Open test movie in tabs) o filme
 * abre numa vista sobre a área do palco da janela principal, não numa janela.
 */
type TestMovieRequest = TestMovieOpen;
interface TestMovieWindow {
  /** A janela própria (null no modo aba). */
  win: BrowserWindow | null;
  /** A vista sobre a área do palco (null no modo janela). */
  view: WebContentsView | null;
  /** O webContents da página do filme (da janela ou da vista): captura e teclado simulado. */
  contents: WebContents;
  request: TestMovieRequest;
  /** O último estado que a página mandou (null antes de o filme carregar) e o menu que dele saiu (o `expectTestMovieMenu` confere este descritor). */
  state: TestMovieState | null;
  menus: readonly TestMovieMenu[];
  /** O descritor em JSON do menu montado na janela: só reconstruir quando muda, para não fechar um menu aberto a cada quadro. */
  menuJson: string;
  ready: Promise<void>;
  markReady(): void;
  /** Fecha o filme (Ctrl+W na página, o fechar da aba ou da janela). */
  close(): void;
  /** Uma apresentação: o número da página servida em flush-app://slides/<n>/index.html (null = SWF no Ruffle). */
  slidesId: number | null;
  /** Só a aba de uma apresentação: onde a vista fica no palco e se a tela cheia a faz cobrir a janela principal (a caixa do palco só vale de novo ao sair dela). */
  tab: TestMovieTabBox | null;
  fullScreen: boolean;
  /** A janela principal foi posta em tela cheia por nós (o Electron não o fez sozinho): volta ao sair. */
  forcedFullScreen: boolean;
}
let testMovie: TestMovieWindow | null = null;
/** O contador das páginas de apresentação servidas da memória: cada abertura tem o seu endereço, e a página de uma janela já fechada não é servida. */
let slidesPages = 0;
/** A marca da Magnification do último Test Movie, lembrada na sessão do programa (a de fábrica é 100%, o estado em que o original abriu). */
let rememberedMagnification: MagnificationMark = '100%';
/** e2e: o próximo Test Movie grava o som (`recordSound: "testMovie"`). */
let recordMovieSound = false;

/** O descritor do menu vira menu do Electron; o clique chega à página como comando (o Close é do main). Aceleradores só mostrados: quem age é a tecla na página. */
function movieMenuItem(entry: TestMovieWindow, item: TestMovieMenuItem): Electron.MenuItemConstructorOptions {
  if (item.kind === 'separator') return { type: 'separator' };
  const accelerator = menuAccelerator(item.accelerator);
  const base: Electron.MenuItemConstructorOptions = {
    id: item.id,
    label: item.label,
    enabled: item.enabled,
    ...(accelerator ? { accelerator, registerAccelerator: false } : {}),
  };
  if (item.submenu) return { ...base, submenu: item.submenu.map((i) => movieMenuItem(entry, i)) };
  if (item.checked !== undefined) {
    base.type = 'checkbox';
    base.checked = item.checked;
  }
  const command = item.command;
  if (!command) return base;
  return {
    ...base,
    click: () => {
      if (command.kind === 'close') return entry.close();
      sendMovieCommand(entry, command);
      // O Electron troca a marca sozinho ao clicar; o menu volta ao estado do filme até a página responder.
      entry.menuJson = '';
      refreshMovieMenu(entry);
    },
  };
}

/** O item do descritor pelo id, em qualquer menu ou submenu. */
function findMovieMenuItem(menus: readonly TestMovieMenu[], id: string): Extract<TestMovieMenuItem, { kind: 'item' }> | undefined {
  const walk = (items: readonly TestMovieMenuItem[]): Extract<TestMovieMenuItem, { kind: 'item' }> | undefined => {
    for (const item of items) {
      if (item.kind !== 'item') continue;
      if (item.id === id) return item;
      const inner = item.submenu ? walk(item.submenu) : undefined;
      if (inner) return inner;
    }
    return undefined;
  };
  for (const m of menus) {
    const hit = walk(m.items);
    if (hit) return hit;
  }
  return undefined;
}

function sendMovieCommand(entry: TestMovieWindow, cmd: TestMovieCommand): void {
  if (!entry.contents.isDestroyed()) entry.contents.send('testMovie:command', cmd);
}

/** Monta o menu da janela a partir do estado; o modo aba não tem menu nativo (as teclas valem igual). */
function refreshMovieMenu(entry: TestMovieWindow): void {
  // A janela de uma apresentação não tem menu (View e Control do Test Movie ficam de fora).
  if (entry.slidesId !== null) return;
  entry.menus = testMovieMenus(entry.state, movieShortcutSet());
  const json = JSON.stringify(entry.menus);
  if (json === entry.menuJson) return;
  entry.menuJson = json;
  const win = entry.win;
  if (!win || win.isDestroyed()) return;
  win.setMenu(Menu.buildFromTemplate(entry.menus.map((m) => ({ label: m.label, submenu: m.items.map((i) => movieMenuItem(entry, i)) }))));
}

/** O conjunto de atalhos de agora (o último texto recebido do renderer; sem ele, o de fábrica). */
const movieShortcutSet = () => activeShortcutSet(parseShortcutPrefs(shortcutsText));
/** A tecla vira acelerador do menu da janela do filme; o que o Electron não entende fica sem acelerador (nunca derruba a janela). */
function menuAccelerator(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const accelerator = electronAccelerator(name).replace(/^Ctrl\+/, 'CmdOrCtrl+');
  const key = /(?:^|\+)(F(?:[1-9]|1\d|2[0-4])|[A-Z0-9]|Enter|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|Space|[=,.;'/`[\]\\-])$/;
  return /^(?:(?:CmdOrCtrl|Ctrl|Alt|Shift)\+)*[^+]+$/.test(accelerator) && key.test(accelerator) ? accelerator : undefined;
}

/** O filme em aba. A vista usa a mesma página e o mesmo preload da janela; fechar tira a vista e avisa o renderer (a aba .swf some). */
/**
 * O clique num link do filme sai do programa, como no player do original: o Ruffle navega pelo window.open ou pela própria página (_self); os dois são interceptados e o
 * endereço (só http, https e mailto absolutos) vai ao navegador padrão. Nenhuma janela nova e a página do filme nunca navega.
 */
function guardMovieLinks(contents: WebContents): void {
  const open = (url: string): void => {
    const href = movieLinkHref(url);
    if (!href) return;
    if (e2eMode()) browserOpens.push(href);
    else void shell.openExternal(href);
  };
  contents.setWindowOpenHandler(({ url }) => {
    open(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e, url) => {
    e.preventDefault();
    open(url);
  });
}

/** O que a página de uma apresentação executa para ligar e desligar a tela cheia: o mesmo alterna da tecla F dela (a recusa do navegador é engolida). */
const TOGGLE_FULLSCREEN_JS = '(() => { try { const r = document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.(); void Promise.resolve(r).catch(() => undefined); } catch { /* sem a API */ } })()';

/** O Exit do programa pedido de dentro de uma janela do filme (Ctrl+Q): a pergunta é do renderer da janela principal. */
function requestAppExit(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  bringToFront(mainWindow);
  mainWindow.webContents.send('app:exit-requested');
}

/** A vista de uma aba cobre a janela principal inteira enquanto a tela cheia da página está ligada. */
function coverMainWindow(main: BrowserWindow, view: WebContentsView): void {
  const { width, height } = main.getContentBounds();
  view.setBounds({ x: 0, y: 0, width, height });
}

/**
 * As teclas da janela de uma apresentação, antes da página (before-input-event): Close e Exit pelo conjunto de atalhos e Ctrl+F, a tela cheia (slidesWindowKey, do core). O resto
 * (Right, Space, Left, Home, End, F, o clique) é da página. A tecla tratada aqui não chega a ela.
 */
function slidesKeys(entry: TestMovieWindow): void {
  entry.contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const name = keyName({ key: input.key, code: input.code, ctrl: input.control, alt: input.alt, shift: input.shift, meta: input.meta });
    const action = slidesWindowKey(name, testMovieKeys(movieShortcutSet()));
    if (action === null) return;
    event.preventDefault();
    if (action === 'close') entry.close();
    else if (action === 'exit') {
      // Sem repetir com a tecla segurada, como a página do Test Movie.
      if (!input.isAutoRepeat) requestAppExit();
    } else if (!entry.contents.isDestroyed()) void entry.contents.executeJavaScript(TOGGLE_FULLSCREEN_JS, true).catch(() => undefined);
  });
}

/**
 * A janela de uma apresentação fica pronta (o `ready` que o captureTestMovie espera) quando o player da página diz que abriu o filme (ou deu erro) e dois quadros de desenho depois; o teto é de
 * 30 s, e a janela fechada no meio também a dá por pronta (ninguém mais espera).
 */
async function slidesReady(entry: TestMovieWindow): Promise<void> {
  const contents = entry.contents;
  const limit = Date.now() + 30000;
  try {
    while (!contents.isDestroyed() && Date.now() < limit) {
      const up = await contents.executeJavaScript("window.CanvasPlayer ? window.CanvasPlayer.ready === true || typeof window.CanvasPlayer.error === 'string' : false");
      if (up === true) {
        // A janela escondida não desenha: o respiro de 1 s evita esperar para sempre.
        await Promise.race([contents.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))'), new Promise((r) => setTimeout(r, 1000))]);
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  } catch {
    // a página fechou no meio
  }
  entry.markReady();
}

/** Carrega a página da apresentação (servida da memória pelo protocolo) com as teclas da janela ligadas; o chamador espera o primeiro desenho (slidesReady) depois de mostrar a janela. */
async function loadSlides(entry: TestMovieWindow): Promise<void> {
  slidesKeys(entry);
  // e2e: a saída da apresentação abre sem gesto, então a sonda entra antes do código da página.
  if (recordMovieSound) {
    entry.contents.setAudioMuted(true);
    await entry.contents.loadURL('about:blank');
    entry.contents.debugger.attach();
    await entry.contents.debugger.sendCommand('Page.enable');
    await entry.contents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_SOUND_PROBE });
  }
  await entry.contents.loadURL(`flush-app://slides/${entry.slidesId}/index.html`);
}

async function openTestMovieTab(request: TestMovieRequest, tab: TestMovieTabBox): Promise<void> {
  const main = mainWindow;
  if (!main || main.isDestroyed()) return;
  const slides = 'page' in request;
  // A página de uma apresentação não usa a ponte: sem preload.
  const view = new WebContentsView({ webPreferences: slides ? { contextIsolation: true, sandbox: true } : { contextIsolation: true, sandbox: true, preload: join(import.meta.dirname, 'preload.cjs') } });
  view.setBackgroundColor(request.background);
  let markReady = () => {};
  const ready = new Promise<void>((r) => (markReady = r));
  let closed = false;
  const entry: TestMovieWindow = {
    win: null,
    view,
    contents: view.webContents,
    request,
    state: null,
    menus: [],
    menuJson: '',
    ready,
    markReady,
    slidesId: slides ? ++slidesPages : null,
    tab,
    fullScreen: false,
    forcedFullScreen: false,
    close() {
      if (closed) return;
      closed = true;
      if (testMovie === entry) testMovie = null;
      if (!main.isDestroyed()) {
        if (entry.forcedFullScreen) main.setFullScreen(false);
        main.contentView.removeChildView(view);
        main.webContents.send('testMovie:closed');
        // A vista tinha o foco do teclado; sem devolvê-lo à janela principal, o clique seguinte num campo não seleciona o texto.
        main.webContents.focus();
      }
      if (!view.webContents.isDestroyed()) view.webContents.close();
    },
  };
  testMovie = entry;
  guardMovieLinks(view.webContents);
  main.contentView.addChildView(view);
  view.setBounds(viewRect(tab, zoomFactorOf(appliedScale)));
  if (slides) {
    // A tela cheia da página (F, Ctrl+F): a vista cobre a janela principal inteira (o Electron só põe em tela cheia uma janela própria); ao sair volta à caixa do palco.
    view.webContents.on('enter-html-full-screen', () => {
      if (main.isDestroyed()) return;
      entry.fullScreen = true;
      if (!main.isFullScreen()) {
        entry.forcedFullScreen = true;
        main.setFullScreen(true);
      }
      coverMainWindow(main, view);
    });
    view.webContents.on('leave-html-full-screen', () => {
      entry.fullScreen = false;
      if (main.isDestroyed()) return;
      if (entry.forcedFullScreen) {
        entry.forcedFullScreen = false;
        main.setFullScreen(false);
      }
      view.setBounds(viewRect(entry.tab ?? tab, zoomFactorOf(appliedScale)));
    });
    // A janela principal muda de tamanho ao entrar na tela cheia (e ao sair): enquanto a página está em tela cheia a vista a acompanha.
    const follow = () => {
      if (entry.fullScreen && !main.isDestroyed() && !view.webContents.isDestroyed()) coverMainWindow(main, view);
    };
    main.on('resize', follow);
    main.on('enter-full-screen', follow);
    view.webContents.once('destroyed', () => {
      main.removeListener('resize', follow);
      main.removeListener('enter-full-screen', follow);
    });
    await loadSlides(entry);
  } else await loadPage(view.webContents, 'testmovie');
  view.webContents.setZoomFactor(zoomFactorOf(appliedScale));
  // O Ctrl+W da página (e o teclado do filme) precisam do foco na vista.
  if (!e2eMode() && !main.isDestroyed()) view.webContents.focus();
  if (slides) void slidesReady(entry);
}

/** A janela do Test Movie (decisão 12): moldura nativa, área do tamanho do documento, título `<nome>.swf`, centrada na janela principal, menus File, View e Control (só o Close age). A de uma apresentação não tem menu nem preload. */
/** Os bytes que a próxima abertura do Test Movie toca no lugar dos do pedido (ação `nextTestMovieBytes` do e2e; vale uma vez). */
let nextTestMovieBytes: Uint8Array | null = null;

async function openTestMovie(asked: TestMovieRequest): Promise<void> {
  let request = asked;
  if (e2eMode() && nextTestMovieBytes && 'bytes' in asked) {
    request = { ...asked, bytes: nextTestMovieBytes };
    nextTestMovieBytes = null;
  }
  const previous = testMovie;
  testMovie = null;
  if (previous?.win) previous.win.destroy();
  else previous?.close();
  if (request.tab) return openTestMovieTab(request, request.tab);
  const slides = 'page' in request;
  const quiet = e2eMode() || !!process.env.FLUSH_SWF_CHECK;
  const content = testMovieContentSize(request, appliedScale);
  const win = new BrowserWindow({
    width: content.width,
    height: content.height,
    useContentSize: true,
    title: request.title,
    backgroundColor: request.background,
    icon: windowIcon(),
    show: false,
    resizable: true,
    minimizable: true,
    webPreferences: slides ? { contextIsolation: true, sandbox: true } : { contextIsolation: true, sandbox: true, preload: join(import.meta.dirname, 'preload.cjs') },
  });
  let markReady = () => {};
  const ready = new Promise<void>((r) => (markReady = r));
  const entry: TestMovieWindow = {
    win,
    view: null,
    contents: win.webContents,
    request,
    state: null,
    menus: [],
    menuJson: '',
    ready,
    markReady,
    close: () => win.close(),
    slidesId: slides ? ++slidesPages : null,
    tab: null,
    fullScreen: false,
    forcedFullScreen: false,
  };
  testMovie = entry;
  guardMovieLinks(win.webContents);
  // O título é o do arquivo, não o da página.
  win.on('page-title-updated', (e) => e.preventDefault());
  // Os menus File, View e Control vêm do core (testMovieMenus) com as teclas do conjunto escolhido em Edit > Keyboard Shortcuts; antes de o filme carregar só o Close age. A apresentação não tem menu.
  if (slides) win.setMenu(null);
  else refreshMovieMenu(entry);
  win.on('closed', () => {
    if (testMovie === entry) testMovie = null;
    // Fechar a janela devolve o foco à principal; e avisa, como a aba, que o filme parou (o adiantamento do palco volta).
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.focus();
      mainWindow.webContents.send('testMovie:closed');
    }
  });
  if (slides) await loadSlides(entry);
  else await loadPage(win, 'testmovie');
  win.webContents.setZoomFactor(zoomFactorOf(appliedScale));
  if (mainWindow && !mainWindow.isDestroyed()) {
    const at = testMovieBounds(mainWindow.getBounds(), win.getBounds());
    win.setPosition(at.x, at.y);
  }
  if (quiet) win.showInactive();
  else win.show();
  if (slides) void slidesReady(entry);
}

/** Os endereços que a prévia HTML abriria no navegador do sistema (no e2e não abre: o roteiro os confere e os abre numa janela própria). */
const browserOpens: string[] = [];

/** A pasta do Ruffle que o servidor da prévia serve: a do build/pacote; no dev, a da dependência. */
function ruffleDir(): string {
  const built = join(import.meta.dirname, '../renderer/ruffle');
  return existsSync(built) ? built : join(app.getAppPath(), 'node_modules/@ruffle-rs/ruffle');
}

/**
 * A impressão do e2e: o PDF das folhas (printToPDF, o tamanho de página do CSS) vai para `answer.pdf`; confere o número de folhas (`/Count`) e o papel da 1ª folha
 * (`/MediaBox`, ±1 pt) e, com `firstPage`, mostra a janela sem foco no tamanho da 1ª folha (pt × 4/3 px) e grava a captura. Cada diferença falha o roteiro.
 */
async function printToPdfAnswer(win: BrowserWindow, r: PrintRequest, answer: PrintAnswer): Promise<PrintResult> {
  const pdf = await win.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } });
  if (answer.pdf) {
    await mkdir(dirname(answer.pdf), { recursive: true });
    await writeAtomic(answer.pdf, pdf);
  }
  const text = pdf.toString('latin1');
  if (answer.pages !== undefined) {
    const count = /\/Type\s*\/Pages[^>]*?\/Count\s+(\d+)/.exec(text) ?? /\/Count\s+(\d+)/.exec(text);
    const got = count ? Number(count[1]) : NaN;
    if (got !== answer.pages) e2eFail(`printDialog: o PDF tem ${got} folha(s), esperado ${answer.pages}`);
  }
  if (answer.media) {
    const m = /\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(text);
    const size = m ? [Number(m[3]) - Number(m[1]), Number(m[4]) - Number(m[2])] : [NaN, NaN];
    if (!(Math.abs(size[0]! - answer.media[0]) <= 1 && Math.abs(size[1]! - answer.media[1]) <= 1)) e2eFail(`printDialog: o papel do PDF é ${size.map((v) => v.toFixed(2)).join(' x ')} pt, esperado ${answer.media.join(' x ')}`);
  }
  if (answer.firstPage) {
    win.setContentSize(Math.round((r.paper.width * 4) / 3), Math.round((r.paper.height * 4) / 3));
    win.showInactive();
    await new Promise((done) => setTimeout(done, 400));
    const image = await win.webContents.capturePage();
    await mkdir(dirname(answer.firstPage), { recursive: true });
    await writeAtomic(answer.firstPage, image.toPNG());
  }
  return { printed: true };
}

function registerIpc() {
  // A pasta com que o Open e o Open External Library abrem: null = o sistema escolhe (opção desligada); senão a primeira candidata que existe, ou Documentos.
  const lerOpenFolder = (): string | null => {
    if (layoutFileOff()) return null;
    try {
      return parseImportDir(readFileSync(openFolderPath(), 'utf8'));
    } catch {
      return null;
    }
  };
  const openStartDir = (folder: unknown): string | null => {
    const dirs = folderStartDirs(parseFolderPref(folder), lerOpenFolder());
    return dirs === null ? null : firstExistingDir(dirs, existsSync, app.getPath('documents'));
  };
  ipcMain.handle('file:open-dialog', async (e, folder?: unknown) => {
    const dir = openStartDir(folder);
    if (e2eMode()) return nextAnswer('open', dir, undefined, OPEN_FILTERS.map((f) => f.name));
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: OPEN_FILTERS.map(({ name, extensions }) => ({ name, extensions: [...extensions] })), ...(dir !== null ? { defaultPath: dir } : {}) });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  // O arquivo aberto pelo programa (Open, Open Recent, Open External Library): a pasta dele vira a "última usada" do Open (sempre, com a caixa marcada ou não).
  ipcMain.on('folders:remember-open', (_e, filePath: unknown) => {
    if (prefsWriteOff() || typeof filePath !== 'string' || filePath === '') return;
    try {
      mkdirSync(dirname(openFolderPath()), { recursive: true });
      writeAtomicSync(openFolderPath(), serializeImportDir(dirname(filePath)));
    } catch (err) {
      console.log(`open: não gravou a pasta: ${(err as Error).message}`);
    }
  });
  // O Browse... da página Flush das Preferences: escolhe uma pasta; null = Cancel.
  ipcMain.handle('file:folder-dialog', async (e, current: unknown): Promise<string | null> => {
    const start = typeof current === 'string' && current !== '' && existsSync(current) ? current : null;
    if (e2eMode()) return nextAnswer('folder', start);
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const r = await dialog.showOpenDialog(win, { title: 'Select Folder', properties: ['openDirectory'], ...(start !== null ? { defaultPath: start } : {}) });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  // File > Import > Open External Library: a janela "Open as Library" com os tipos do File > Open; no e2e, a próxima resposta da fila 'open'.
  ipcMain.handle('file:external-library-dialog', async (e, folder?: unknown) => {
    const dir = openStartDir(folder);
    if (e2eMode()) return nextAnswer('open', dir);
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const r = await dialog.showOpenDialog(win, { title: 'Open as Library', properties: ['openFile'], filters: LIBRARY_OPEN_FILTERS.map(({ name, extensions }) => ({ name, extensions: [...extensions] })), ...(dir !== null ? { defaultPath: dir } : {}) });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  // Add Colors e Replace Colors do Swatches; no e2e, a próxima resposta da fila 'open'.
  ipcMain.handle('file:swatch-open-dialog', async (e) => {
    if (e2eMode()) return nextAnswer('open');
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const r = await dialog.showOpenDialog(win, { title: 'Import Color Swatch', properties: ['openFile'], filters: SWATCH_OPEN_FILTERS.map((f) => ({ name: f.name, extensions: [...f.extensions] })) });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  ipcMain.handle('swatches:get-default', (): Uint8Array | null => {
    if (layoutFileOff()) return null;
    try {
      return new Uint8Array(readFileSync(swatchesDefaultPath()));
    } catch {
      return null;
    }
  });
  ipcMain.on('swatches:set-default', (_e, bytes: Uint8Array) => {
    if (prefsWriteOff() || !(bytes instanceof Uint8Array)) return;
    try {
      mkdirSync(dirname(swatchesDefaultPath()), { recursive: true });
      writeAtomicSync(swatchesDefaultPath(), bytes);
    } catch (err) {
      console.log(`swatches: não gravou o padrão: ${(err as Error).message}`);
    }
  });
  // Import to Stage e Import to Library. A pasta é uma só para os dois (import.json); no e2e, a janela confere o título e a pasta com que abriria.
  const importDir = (): string | null => {
    if (layoutFileOff()) return null;
    try {
      return parseImportDir(readFileSync(importPrefsPath(), 'utf8'));
    } catch {
      return null;
    }
  };
  const rememberImportDir = (dir: string): void => {
    if (prefsWriteOff()) return;
    try {
      mkdirSync(dirname(importPrefsPath()), { recursive: true });
      writeAtomicSync(importPrefsPath(), serializeImportDir(dir));
    } catch (err) {
      console.log(`import: não gravou a pasta: ${(err as Error).message}`);
    }
  };
  ipcMain.handle('file:import-dialog', async (e, title: 'Import' | 'Import to Library' | 'Import Bitmap' | 'Import Sound'): Promise<string[] | null> => {
    const dir = importDir();
    let picked: string[] | null;
    if (e2eMode()) {
      const answer = importAnswers.shift();
      if (!answer) {
        e2eFail('a janela do Import abriu sem resposta na fila');
        return null;
      }
      if (answer.expectTitle !== undefined && answer.expectTitle !== title) e2eFail(`a janela do Import abriu com o título "${title}", esperado "${answer.expectTitle}"`);
      if (answer.expectDir !== undefined && (dir === null || resolve(dir) !== resolve(answer.expectDir))) e2eFail(`a janela do Import abriria na pasta "${dir}", esperado "${answer.expectDir}"`);
      picked = answer.paths;
    } else {
      const win = BrowserWindow.fromWebContents(e.sender)!;
      // O Update e o Import... das janelas de propriedades escolhem um arquivo só, com os tipos da mídia.
      const single = title === 'Import Bitmap' || title === 'Import Sound';
      const filters = title === 'Import Bitmap' ? MEDIA_SOURCE_FILTERS.bitmap : title === 'Import Sound' ? MEDIA_SOURCE_FILTERS.sound : IMPORT_FILTERS;
      const r = await dialog.showOpenDialog(win, {
        title,
        properties: single ? ['openFile'] : ['openFile', 'multiSelections'],
        ...(dir && existsSync(dir) ? { defaultPath: dir } : {}),
        filters: filters.map((f) => ({ name: f.name, extensions: [...f.extensions] })),
      });
      picked = r.canceled ? null : r.filePaths;
    }
    if (!picked || picked.length === 0) return null;
    rememberImportDir(dirname(picked[0]!));
    return picked;
  });
  ipcMain.handle('file:import-read', async (_e, path: string, maxBytes?: number) => {
    try {
      const info = await stat(path);
      // Com teto (o .dxf), o arquivo grande demais é recusado sem ser lido.
      if (typeof maxBytes === 'number' && info.size > maxBytes) return { ok: false as const, message: 'O arquivo passa do tamanho máximo.', tooLarge: true as const };
      const bytes = await readFile(path);
      return { ok: true as const, bytes: new Uint8Array(bytes), modified: Math.floor(info.mtimeMs / 1000) };
    } catch (err) {
      return { ok: false as const, message: (err as Error).message };
    }
  });
  ipcMain.handle('file:list-dir', async (_e, dir: string): Promise<string[]> => {
    try {
      return (await readdir(dir, { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name);
    } catch {
      return [];
    }
  });
  ipcMain.handle('file:save-dialog', async (e, suggestedPath: string) => {
    if (e2eMode()) return nextAnswer('save', undefined, basename(suggestedPath), SAVE_AS_FILTERS.map((f) => f.name));
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const defaultPath = isAbsolute(suggestedPath) ? suggestedPath : join(app.getPath('documents'), suggestedPath);
    const r = await dialog.showSaveDialog(win, { defaultPath, filters: SAVE_AS_FILTERS.map(({ name, extensions }) => ({ name, extensions: [...extensions] })) });
    return r.canceled ? null : (r.filePath ?? null);
  });
  // Export Image: janela de arquivo com o título e os tipos do original; no e2e, a próxima resposta da fila 'save'.
  // Com `dirs` (as pastas candidatas das opções do Flush) a janela abre na primeira que existe, senão em Documentos, com o nome sugerido de sempre; sem `dirs`, o caminho de hoje.
  ipcMain.handle('file:export-dialog', async (e, defaultPath: string, filters: { name: string; extensions: string[] }[], title?: string, dirs?: unknown) => {
    const candidates = Array.isArray(dirs) ? dirs.filter((d): d is string => typeof d === 'string' && d !== '') : null;
    const path = candidates ? join(firstExistingDir(candidates, existsSync, app.getPath('documents')), basename(defaultPath)) : isAbsolute(defaultPath) ? defaultPath : join(app.getPath('documents'), defaultPath);
    if (e2eMode()) return nextAnswer('save', dirname(path), basename(path), Array.isArray(filters) ? filters.map((f) => f.name) : undefined);
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const r = await dialog.showSaveDialog(win, { title: title === 'Export Movie' || title === 'Export Color Swatch' || title === 'Export Set as HTML' || title === 'Export HTML Canvas' ? title : 'Export Image', defaultPath: path, filters });
    return r.canceled ? null : (r.filePath ?? null);
  });
  // Test Movie e Publish de um documento nunca salvo gravam o Untitled-N na pasta temporária (no e2e, a do roteiro).
  ipcMain.handle('app:temp-dir', () => process.env.FLUSH_TEMP ?? app.getPath('temp'));
  ipcMain.handle('testMovie:open', (_e, request: TestMovieRequest) => openTestMovie(request));
  // Só a página do Ruffle pergunta; a de uma apresentação não usa a ponte (sem preload).
  ipcMain.handle('testMovie:data', (e) => {
    if (!testMovie || !('bytes' in testMovie.request)) return null;
    // e2e: a janela do filme é emudecida antes de o player existir, e só ela (o volume e o dispositivo do sistema não são tocados).
    if (recordMovieSound) e.sender.setAudioMuted(true);
    return { ...testMovie.request, keys: testMovieKeys(movieShortcutSet()), remembered: rememberedMagnification, ...(recordMovieSound ? { recordSound: true as const } : {}) };
  });
  // O estado do filme depois de cada comando: guarda a Magnification lembrada e reconstrói o menu da janela só se mudou.
  ipcMain.on('testMovie:state', (e, state: TestMovieState) => {
    const entry = testMovie;
    if (!entry || entry.contents !== e.sender || !state || typeof state !== 'object') return;
    entry.state = state;
    if (state.remembered === '100%' || state.remembered === 'showAll') rememberedMagnification = state.remembered;
    refreshMovieMenu(entry);
  });
  ipcMain.on('testMovie:ready', () => testMovie?.markReady());
  ipcMain.on('testMovie:close', () => testMovie?.close());
  // A aba .swf acompanha a área do palco (redimensionar) e some ao trocar para a aba do documento.
  ipcMain.on('testMovie:set-tab', (_e, state: { bounds?: TestMovieTabBox; visible?: boolean }) => {
    const view = testMovie?.view;
    if (!view || view.webContents.isDestroyed() || !state || typeof state !== 'object') return;
    const b = state.bounds;
    if (b && [b.x, b.y, b.width, b.height].every((n) => Number.isFinite(n))) {
      const box = { x: b.x, y: b.y, width: Math.max(1, b.width), height: Math.max(1, b.height) };
      if (testMovie) testMovie.tab = box;
      // Em tela cheia a vista cobre a janela principal: a caixa do palco só vale de novo ao sair dela.
      if (!testMovie?.fullScreen) view.setBounds(viewRect(box, zoomFactorOf(appliedScale)));
    }
    if (typeof state.visible === 'boolean') {
      view.setVisible(state.visible);
      if (state.visible && !e2eMode()) view.webContents.focus();
    }
  });
  ipcMain.handle('file:write-binary', async (_e, path: string, bytes: Uint8Array): Promise<WriteResult> => {
    try {
      // A prévia HTML grava a cópia numa pasta temporária que ainda não existe.
      await mkdir(dirname(path), { recursive: true });
      await writeAtomic(path, bytes);
      return { ok: true };
    } catch (err) {
      return writeFailure(path, err);
    }
  });
  // A gravação do MCP (absoluto, pasta existente, sem sobrescrever sem overwrite, temporário + rename). Nunca rejeita.
  ipcMain.handle('file:write-checked', async (_e, path: unknown, data: unknown, overwrite: unknown) => {
    if (typeof path !== 'string' || !(typeof data === 'string' || data instanceof Uint8Array)) return { ok: false, code: 'other', message: 'Invalid write request.' };
    return writeFileChecked(path, data, { overwrite: overwrite === true });
  });
  ipcMain.handle('file:read',async (_e, path: string): Promise<ReadResult> => {
    try {
      return { ok: true, text: await readFile(path, 'utf8') };
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      return { ok: false, missing: e.code === 'ENOENT', message: e.message };
    }
  });
  ipcMain.handle('file:read-binary', async (_e, path: string): Promise<ReadBinaryResult> => {
    try {
      return { ok: true, bytes: new Uint8Array(await readFile(path)) };
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      return { ok: false, missing: e.code === 'ENOENT', message: e.message };
    }
  });
  // A pasta de um .xfl (o XFL descompactado), lida aqui porque só o main tem o sistema de arquivos.
  ipcMain.handle('file:read-xfl-folder', (_e, path: string) => readXflFolder(path));
  ipcMain.handle('file:write', async (_e, path: string, text: string): Promise<WriteResult> => {
    try {
      await writeAtomic(path, text);
      return { ok: true };
    } catch (err) {
      return writeFailure(path, err);
    }
  });
  // A partida pergunta se esta carga da página começa com arquivos do argumento (só a primeira; um `reload` refaz a partida sem eles).
  let launchAsked = false;
  ipcMain.handle('launch:get', () => {
    const startupFiles = !launchAsked && launchPaths.length > 0;
    launchAsked = true;
    return { startupFiles };
  });
  // Last-documents.json, o mesmo par do preferences.json (desligado sem userData próprio).
  ipcMain.handle('lastDocuments:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(lastDocumentsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('lastDocuments:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(lastDocumentsPath()), { recursive: true });
      writeAtomicSync(lastDocumentsPath(), text);
    } catch (err) {
      console.log(`lastDocuments: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Para cada caminho, se é um arquivo que existe (a tela inicial e o Last Documents Open pulam os ausentes). Nunca rejeita.
  ipcMain.handle('files:exist', async (_e, paths: unknown) => {
    if (!Array.isArray(paths)) return [];
    return Promise.all(
      paths.map(async (p) => {
        try {
          return typeof p === 'string' && (await stat(p)).isFile();
        } catch {
          return false;
        }
      }),
    );
  });
  ipcMain.handle('recent:get', async () => {
    try {
      return parseRecent(await readFile(recentPath(), 'utf8'));
    } catch {
      return [];
    }
  });
  ipcMain.handle('recent:set', async (_e, list: string[]) => {
    if (cliMode()) return;
    await mkdir(dirname(recentPath()), { recursive: true });
    await writeAtomic(recentPath(), serializeRecent(list));
  });
  // Layout dos painéis: preferência do programa. A escrita é síncrona e atômica (arquivo temporário + rename): o `send` chega
  // antes do `window:close` mandado depois, então o arquivo já está gravado quando a janela fecha.
  ipcMain.handle('layout:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(layoutPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('layout:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(layoutPath()), { recursive: true });
      writeAtomicSync(layoutPath(), text);
    } catch (err) {
      console.log(`layout: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Ortografia: os dicionários embutidos, a Spelling Setup e o dicionário pessoal.
  ipcMain.handle('spelling:list', async (): Promise<string[]> => {
    try {
      const ids: string[] = [];
      for (const d of await readdir(dictionariesDir(), { withFileTypes: true })) {
        if (d.isDirectory() && existsSync(join(dictionariesDir(), d.name, `${d.name}.aff`)) && existsSync(join(dictionariesDir(), d.name, `${d.name}.dic`))) ids.push(d.name);
      }
      return ids;
    } catch {
      return [];
    }
  });
  ipcMain.handle('spelling:load', async (_e, id: string): Promise<{ aff: string; dic: string } | null> => {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_]+$/.test(id)) return null;
    try {
      const [aff, dic] = await Promise.all([readFile(join(dictionariesDir(), id, `${id}.aff`)), readFile(join(dictionariesDir(), id, `${id}.dic`))]);
      // O SET do .aff diz o conjunto de caracteres (UTF-8 ou ISO8859-n, windows-125x).
      const set = /^\s*SET\s+(\S+)/m.exec(aff.toString('latin1', 0, 4096))?.[1] ?? 'UTF-8';
      const label = /^utf-?8$/i.test(set) ? 'utf-8' : set.replace(/^ISO8859-/i, 'iso-8859-').toLowerCase();
      let decoder: TextDecoder;
      try {
        decoder = new TextDecoder(label);
      } catch {
        decoder = new TextDecoder('utf-8');
      }
      return { aff: decoder.decode(aff), dic: decoder.decode(dic) };
    } catch {
      return null;
    }
  });
  ipcMain.handle('spelling:setup-get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(spellingSetupPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('spelling:setup-set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(spellingSetupPath()), { recursive: true });
      writeAtomicSync(spellingSetupPath(), text);
    } catch (err) {
      console.log(`spelling: não gravou a Setup: ${(err as Error).message}`);
    }
  });
  ipcMain.handle('spelling:personal-default', () => personalDictionaryPath());
  // Arquivo faltando (apagado entre duas sessões): nada é avisado, um dicionário vazio é criado.
  ipcMain.handle('spelling:personal-read', (_e, path: string): string => {
    // Screenshot, compare e layout sem userData próprio: nada de arquivo (não mexe nos dados reais do usuário).
    if (prefsWriteOff() || typeof path !== 'string' || path === '') return '';
    try {
      return readFileSync(path, 'utf8');
    } catch {
      try {
        mkdirSync(dirname(path), { recursive: true });
        writeAtomicSync(path, '');
      } catch {
        /* sem permissão: o dicionário fica vazio na memória */
      }
      return '';
    }
  });
  ipcMain.on('spelling:personal-write', (_e, path: string, text: string) => {
    if (prefsWriteOff() || typeof path !== 'string' || path === '' || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeAtomicSync(path, text);
    } catch (err) {
      console.log(`spelling: não gravou o dicionário pessoal: ${(err as Error).message}`);
    }
  });
  ipcMain.handle('spelling:personal-browse', async (e, current: string): Promise<string | null> => {
    if (e2eMode()) return nextAnswer('open');
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const r = await dialog.showOpenDialog(win, {
      title: 'Personal Dictionary',
      defaultPath: typeof current === 'string' && current !== '' ? current : undefined,
      properties: ['openFile'],
      filters: [{ name: 'Text files (*.txt)', extensions: ['txt'] }, { name: 'All files', extensions: ['*'] }],
    });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  // Presets de filtros: preferência do programa, como o layout (desligado no screenshot, compare e layout sem userData próprio).
  ipcMain.handle('filterPresets:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(filterPresetsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('filterPresets:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(filterPresetsPath()), { recursive: true });
      writeAtomicSync(filterPresetsPath(), text);
    } catch (err) {
      console.log(`filterPresets: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Preferência do Export Image: pasta, formato e opções da última exportação; como o layout, desligada sem userData próprio.
  ipcMain.handle('exportPrefs:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(exportPrefsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('exportPrefs:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(exportPrefsPath()), { recursive: true });
      writeAtomicSync(exportPrefsPath(), text);
    } catch (err) {
      console.log(`exportPrefs: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Preferência do Align: o To stage é do programa, não do documento; como o export-image.json, desligada sem userData próprio.
  ipcMain.handle('alignPrefs:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(alignPrefsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('alignPrefs:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(alignPrefsPath()), { recursive: true });
      writeAtomicSync(alignPrefsPath(), text);
    } catch (err) {
      console.log(`alignPrefs: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Preferência da janela New Document: a aba e a escolha de cada aba do último documento criado pela janela; o mesmo par do alignPrefs.
  ipcMain.handle('newDocPrefs:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(newDocPrefsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('newDocPrefs:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(newDocPrefsPath()), { recursive: true });
      writeAtomicSync(newDocPrefsPath(), text);
    } catch (err) {
      console.log(`newDocPrefs: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Preferência da janela Optimize Curves: as caixas lembradas do último OK são do programa e sobrevivem a fechá-lo; o mesmo par do alignPrefs.
  ipcMain.handle('optimizePrefs:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(optimizePrefsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('optimizePrefs:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(optimizePrefsPath()), { recursive: true });
      writeAtomicSync(optimizePrefsPath(), text);
    } catch (err) {
      console.log(`optimizePrefs: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Preferência das janelas Expand Fill e Soften Fill Edges: os campos lembrados do último OK são do programa e sobrevivem a fechá-lo; o mesmo par do optimizePrefs.
  ipcMain.handle('expandSoftenPrefs:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(expandSoftenPrefsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('expandSoftenPrefs:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(expandSoftenPrefsPath()), { recursive: true });
      writeAtomicSync(expandSoftenPrefsPath(), text);
    } catch (err) {
      console.log(`expandSoftenPrefs: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Preferência do painel Info: o modo do botão de registro é do programa, não do documento; o mesmo par do alignPrefs, desligado sem userData próprio.
  ipcMain.handle('infoPrefs:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(infoPrefsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('infoPrefs:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(infoPrefsPath()), { recursive: true });
      writeAtomicSync(infoPrefsPath(), text);
    } catch (err) {
      console.log(`infoPrefs: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // As fontes do sistema e a Font Mapping lembrada (preferência do programa, como o color-panel.json).
  ipcMain.handle('fonts:list', () => listAllFonts());
  // Load Font File... da Font Mapping. O main lê e confere o arquivo (a interface não trava); só o que ele devolveu aqui pode ser guardado pelo OK.
  const pickedFontFiles = new Set<string>();
  ipcMain.handle('fonts:pick-file', async (e): Promise<FontFilePick | null> => {
    let name = '';
    try {
      let path: string | null;
      if (e2eMode()) path = nextAnswer('open', undefined, undefined, FONT_FILE_FILTERS.map((f) => f.name));
      else {
        const win = BrowserWindow.fromWebContents(e.sender)!;
        const r = await dialog.showOpenDialog(win, { title: 'Load Font File', properties: ['openFile'], filters: FONT_FILE_FILTERS.map((f) => ({ name: f.name, extensions: [...f.extensions] })) });
        path = r.canceled ? null : (r.filePaths[0] ?? null);
      }
      if (path === null || path === '') return null;
      name = basename(path);
      const info = await stat(path);
      const sizeProblem = info.isFile() ? fontFileSizeProblem(info.size) : 'invalid';
      if (sizeProblem) return { ok: false, name, problem: sizeProblem };
      const checked = checkFontFile(new Uint8Array(await readFile(path)), path);
      if (!checked.ok) return { ok: false, name, problem: checked.problem };
      pickedFontFiles.add(path);
      return { ok: true, path, name, faces: checked.faces };
    } catch {
      return { ok: false, name, problem: 'invalid' };
    }
  });
  ipcMain.handle('fonts:store', async (_e, paths: unknown) => {
    const asked = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string') : [];
    const allowed = asked.filter((p) => pickedFontFiles.has(p));
    const refused = asked.filter((p) => !pickedFontFiles.has(p)).map((path) => ({ path, message: 'The file was not chosen with Load Font File.' }));
    const dir = userFontsDir();
    if (dir === null) return { stored: [], removed: [], failed: [...allowed.map((path) => ({ path, message: 'The font folder is not available.' })), ...refused] };
    const r = await storeUserFonts(dir, allowed, await listLoadedFonts());
    invalidateUserFonts();
    return { ...r, failed: [...r.failed, ...refused] };
  });
  // load_font do MCP: o caminho vem do cliente da porta local do MCP, não da janela de abrir. O main só aceita arquivo regular de até 64 MiB, só grava o que o
  // checkFontFile aceita e nunca devolve bytes nem texto do arquivo.
  ipcMain.handle('fonts:load', async (_e, path: unknown): Promise<FontLoadResult> => {
    if (typeof path !== 'string' || path === '') return { ok: false, name: '', problem: 'invalid' };
    const r = await loadUserFontFile(userFontsDir(), path, await listLoadedFonts());
    if (r.ok) invalidateUserFonts();
    return r;
  });
  ipcMain.handle('fonts:list-loaded', () => listLoadedFonts());
  ipcMain.handle('fonts:read', (_e, file: string) => readCatalogFont(file));
  ipcMain.handle('fontMapping:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(fontMappingPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('fontMapping:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(fontMappingPath()), { recursive: true });
      writeAtomicSync(fontMappingPath(), text);
    } catch (err) {
      console.log(`fontMapping: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Preferência do painel Color: o modo RGB/HSB é do programa, não do documento; o mesmo par do infoPrefs, desligado sem userData próprio.
  ipcMain.handle('colorPanelPrefs:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(colorPanelPrefsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('colorPanelPrefs:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(colorPanelPrefsPath()), { recursive: true });
      writeAtomicSync(colorPanelPrefsPath(), text);
    } catch (err) {
      console.log(`colorPanelPrefs: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Preferência do View: o último Preview Mode escolhido é do programa (o documento novo começa com ele); o mesmo par do alignPrefs, desligado sem userData próprio.
  ipcMain.handle('viewPrefs:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(viewPrefsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('viewPrefs:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(viewPrefsPath()), { recursive: true });
      writeAtomicSync(viewPrefsPath(), text);
    } catch (err) {
      console.log(`viewPrefs: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Preferência da Timeline: a largura da coluna das camadas; o mesmo par do viewPrefs, desligado sem userData próprio.
  ipcMain.handle('timelinePrefs:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(timelinePrefsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('timelinePrefs:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(timelinePrefsPath()), { recursive: true });
      writeAtomicSync(timelinePrefsPath(), text);
    } catch (err) {
      console.log(`timelinePrefs: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Barras (Window > Toolbars): o mesmo par do timelinePrefs, desligado sem userData próprio.
  ipcMain.handle('toolbarPrefs:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(toolbarPrefsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('toolbarPrefs:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(toolbarPrefsPath()), { recursive: true });
      writeAtomicSync(toolbarPrefsPath(), text);
    } catch (err) {
      console.log(`toolbarPrefs: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Lugares do Tools (Edit > Customize Tools Panel): o mesmo par do toolbarPrefs, desligado sem userData próprio.
  ipcMain.handle('toolsPanel:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(toolsPanelPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('toolsPanel:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(toolsPanelPath()), { recursive: true });
      writeAtomicSync(toolsPanelPath(), text);
    } catch (err) {
      console.log(`toolsPanel: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Atalhos de teclado (Edit > Keyboard Shortcuts): o mesmo par do toolsPanel, desligado sem userData próprio; o texto recebido fica em memória.
  ipcMain.handle('shortcuts:get', () => {
    if (layoutFileOff()) return null;
    try {
      const text = readFileSync(shortcutsPath(), 'utf8');
      shortcutsText = text;
      return text;
    } catch {
      return null;
    }
  });
  ipcMain.on('shortcuts:set', (_e, text: string) => {
    if (typeof text !== 'string') return;
    shortcutsText = text;
    if (prefsWriteOff()) return;
    try {
      mkdirSync(dirname(shortcutsPath()), { recursive: true });
      writeAtomicSync(shortcutsPath(), text);
    } catch (err) {
      console.log(`shortcuts: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Preferências (Edit > Preferences): do programa, como no original; o mesmo par do timelinePrefs, desligado sem userData próprio.
  ipcMain.handle('prefs:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(preferencesPath(), 'utf8');
    } catch {
      return null;
    }
  });
  // O tema da interface (Preferences > Flush > Theme). A escolha já chega com a regra da caixa do Flush; devolve o tema mostrado.
  ipcMain.handle('theme:set', (_e, pref: unknown) => {
    const valid = parseThemePref(pref);
    return valid === null ? appliedTheme : applyThemePref(valid);
  });
  // A escala da interface (Preferences > Flush > Interface scale). A escolha já chega com a regra da caixa do Flush; devolve a escala aplicada.
  ipcMain.handle('ui:scale', (_e, s: unknown) => {
    const v = parseInterfaceScale(s);
    return v === null ? appliedScale : applyInterfaceScale(v);
  });
  ipcMain.on('prefs:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(preferencesPath()), { recursive: true });
      writeAtomicSync(preferencesPath(), text);
      updater?.preferencesChanged();
    } catch (err) {
      console.log(`preferences: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  // Help > Updates... e o aviso de atualização. Sem atualizador (lote) ou com ele desligado, a resposta é a frase do motivo.
  ipcMain.handle('update:check', async (): Promise<UpdateCheckReply> => (updater ? await updater.checkNow() : { kind: 'error', message: updateOffText('automation') }));
  ipcMain.handle('update:get-notice', (): UpdateNotice | null => updater?.notice() ?? null);
  ipcMain.on('update:answer', (_e, answer: unknown) => {
    if (answer === 'restart' || answer === 'later' || answer === 'open-release' || answer === 'close') updater?.answer(answer as UpdateNoticeAnswer);
  });
  // Preferência do documento novo e das seções do Properties: do programa, como no original; o mesmo par do alignPrefs, desligado sem userData próprio.
  ipcMain.handle('documentPrefs:get', () => {
    if (layoutFileOff()) return null;
    try {
      return readFileSync(documentPrefsPath(), 'utf8');
    } catch {
      return null;
    }
  });
  ipcMain.on('documentPrefs:set', (_e, text: string) => {
    if (prefsWriteOff() || typeof text !== 'string') return;
    try {
      mkdirSync(dirname(documentPrefsPath()), { recursive: true });
      writeAtomicSync(documentPrefsPath(), text);
    } catch (err) {
      console.log(`documentPrefs: não gravou o arquivo: ${(err as Error).message}`);
    }
  });
  ipcMain.on('app:open-ready', () => {
    // A partida medida, do nascimento do processo à primeira vez que a página fica pronta.
    if (launchMs === null) {
      const born = process.getCreationTime();
      launchMs = born ? Date.now() - born : null;
    }
    rendererReady = true;
    flushOpenRequests();
  });
  // A exportação pela linha de comando: a janela escondida pede o trabalho e devolve o resultado (o main grava e sai).
  ipcMain.handle('cli:job', () => cliJob);
  ipcMain.on('cli:done', (_e, outcome: unknown) => cliDone?.(outcome));
  // O servidor MCP. Os modos de lote não abrem a porta (rodam com o Flush do usuário aberto).
  ipcMain.handle('mcp:configure', async (_e, config: unknown) => {
    if (batchMode() || cliMode()) return { state: 'off' };
    const port = typeof config === 'object' && config !== null ? (config as { port?: unknown }).port : null;
    const valid = typeof port === 'number' && Number.isInteger(port) && port >= MCP_PORT_RANGE.min && port <= MCP_PORT_RANGE.max;
    return mcpServer.configure(valid ? { port } : null);
  });
  ipcMain.on('mcp:ready', () => {
    mcpRendererReady = true;
  });
  ipcMain.on('mcp:result', (_e, id: unknown, result: unknown) => {
    const pending = typeof id === 'number' ? mcpPending.get(id) : undefined;
    if (!pending) return;
    mcpPending.delete(id as number);
    clearTimeout(pending.timer);
    const valid = typeof result === 'object' && result !== null && Array.isArray((result as McpToolResult).content);
    pending.resolve(valid ? (result as McpToolResult) : mcpError(`${APP_NAME} returned an invalid result.`));
  });
  // Auto-Recovery. Sem o store (lote) nada grava nem lista; os argumentos vêm do renderer e são conferidos aqui.
  ipcMain.handle('recovery:write', async (_e, req: unknown) => {
    const r = req as Partial<RecoveryWriteRequest> | null;
    const valid =
      !!recoveryStore &&
      typeof r === 'object' &&
      r !== null &&
      typeof r.docId === 'number' &&
      Number.isInteger(r.docId) &&
      r.docId >= 0 &&
      typeof r.text === 'string' &&
      typeof r.name === 'string' &&
      (r.originalPath === null || typeof r.originalPath === 'string') &&
      (r.replaces === undefined || typeof r.replaces === 'string');
    if (!valid || !recoveryStore) return { ok: false, message: 'Auto-Recovery is not available.' };
    return recoveryStore.write(r as RecoveryWriteRequest);
  });
  ipcMain.handle('recovery:remove', async (_e, docId: unknown) => {
    if (recoveryStore && typeof docId === 'number' && Number.isInteger(docId) && docId >= 0) await recoveryStore.remove(docId);
  });
  ipcMain.handle('recovery:list', async () => (recoveryStore ? await recoveryStore.list() : []));
  ipcMain.handle('recovery:discard', async (_e, keys: unknown) => {
    if (recoveryStore && Array.isArray(keys)) await recoveryStore.discard(keys.filter((k): k is string => typeof k === 'string'));
  });
  ipcMain.on('recovery:end-session', (e) => {
    recoveryStore?.endSessionSync();
    e.returnValue = null;
  });
  ipcMain.on('recovery:now-done', (_e, id: unknown, result: unknown) => {
    const resolve = typeof id === 'number' ? recoveryNowWaiting.get(id) : undefined;
    if (!resolve) return;
    recoveryNowWaiting.delete(id as number);
    resolve(result as RecoveryNowResult);
  });
  ipcMain.handle('app:associate-nfl', () => {
    const exe = process.platform === 'linux' && process.env.APPIMAGE ? process.env.APPIMAGE : process.execPath;
    const resources = app.isPackaged ? process.resourcesPath : app.getAppPath();
    return associateNfl({
      platform: process.platform,
      target: { executable: exe, args: process.defaultApp ? [app.getAppPath()] : [] },
      tempDirs: [app.getPath('temp')],
      windowsIcon: windowsDocumentIcon({ packaged: app.isPackaged, execPath: process.execPath, appPath: app.getAppPath() }),
      iconRoot: resources,
      home: homedir(),
      ...(process.env.XDG_DATA_HOME ? { dataHome: process.env.XDG_DATA_HOME } : {}),
      ...(process.env.XDG_CONFIG_HOME ? { configHome: process.env.XDG_CONFIG_HOME } : {}),
      ...(e2eMode() ? { dryRunDir: join(process.env.FLUSH_TEMP ?? app.getPath('temp'), 'association') } : {}),
    });
  });
  // A área de transferência do sistema (o preload é sandbox e não alcança o módulo `clipboard`). Ler devolve o texto puro; escrever '' limpa.
  ipcMain.handle('clipboard:read-text', async (): Promise<string> => await clipboard.readText());
  // A imagem que outro programa copiou: os bytes do 'image/png' do primeiro item que o tem e os tipos dele (o Chromium monta o PNG de um bitmap sozinho). Nunca rejeita.
  ipcMain.handle('clipboard:read-image', async (): Promise<{ png: Uint8Array; types: string[] } | null> => {
    try {
      for (const item of await clipboard.read()) {
        if (!item.types.includes('image/png')) continue;
        const blob = await item.getType('image/png');
        return { png: new Uint8Array(await blob.arrayBuffer()), types: [...item.types] };
      }
    } catch {
      /* sem imagem legível */
    }
    return null;
  });
  ipcMain.handle('clipboard:has-image', async (): Promise<boolean> => {
    try {
      return await clipboard.has('image/png');
    } catch {
      return false;
    }
  });
  ipcMain.on('clipboard:write-text', (_e, text: unknown) => {
    if (typeof text !== 'string') return;
    if (text === '') clipboard.clear();
    else clipboard.writeText(text);
  });
  // O botão System color picker. No e2e a janela não abre: a resposta sai da fila `colorAnswers`, depois de conferir a cor inicial.
  ipcMain.handle('color:system-picker', async (e, initial: unknown): Promise<string | null> => {
    const color = typeof initial === 'string' ? initial : '#ffffff';
    if (e2eMode()) {
      const next = colorAnswers.shift();
      if (!next) {
        e2eFail('a janela de cores do sistema abriu sem resposta na fila');
        return null;
      }
      if (next.initial !== undefined && next.initial.toLowerCase() !== color.toLowerCase()) e2eFail(`a janela de cores abriu com ${color}, esperado ${next.initial}`);
      return next.answer;
    }
    return pickSystemColor(process.platform, color, BrowserWindow.fromWebContents(e.sender));
  });

  // File > Print. O HTML das folhas (printHtml) vai para uma pasta temporária e abre numa janela escondida; `webContents.print` mostra a janela de impressão do
  // sistema. No e2e a janela não abre: a resposta sai da fila `printAnswers` e imprimir é um PDF (printToPDF) conferido (folhas, papel e a 1ª folha).
  ipcMain.handle('print:run', async (e, request: unknown): Promise<PrintResult> => {
    try {
      const r = request as PrintRequest;
      if (!r || typeof r.html !== 'string' || !r.paper || !(r.paper.width > 0) || !(r.paper.height > 0)) return { printed: false, message: 'Pedido de impressão inválido.' };
      const e2e = e2eMode();
      let answer: PrintAnswer | undefined;
      if (e2e) {
        answer = printAnswers.shift();
        if (!answer) {
          e2eFail('a janela de impressão abriu sem resposta na fila');
          return { printed: false };
        }
        if (answer.answer === 'cancel') return { printed: false };
      }
      const dir = join(process.env.FLUSH_TEMP ?? app.getPath('temp'), 'flush-print');
      await mkdir(dir, { recursive: true });
      const file = join(dir, 'print.html');
      await writeAtomic(file, r.html);
      const parent = BrowserWindow.fromWebContents(e.sender) ?? undefined;
      const win = new BrowserWindow({ show: false, ...(parent ? { parent } : {}), width: 800, height: 600, webPreferences: { sandbox: true, javascript: false, contextIsolation: true } });
      try {
        await win.loadFile(file);
        if (answer) return await printToPdfAnswer(win, r, answer);
        const micron = (pt: number) => Math.round((pt * 25400) / 72);
        const portrait = { width: Math.min(r.paper.width, r.paper.height), height: Math.max(r.paper.width, r.paper.height) };
        return await new Promise<PrintResult>((done) => {
          win.webContents.print(
            { silent: false, printBackground: true, margins: { marginType: 'none' }, pageSize: { width: micron(portrait.width), height: micron(portrait.height) }, landscape: r.paper.width > r.paper.height },
            (success, reason) => {
              if (success) done({ printed: true });
              else if (!reason || /cancel/i.test(reason)) done({ printed: false });
              else done({ printed: false, message: reason });
            },
          );
        });
      } finally {
        if (!win.isDestroyed()) win.destroy();
      }
    } catch (err) {
      return { printed: false, message: (err as Error).message };
    }
  });
  // A prévia HTML: a cópia (dentro de <temp>/flush-preview) sai por um servidor local; no e2e só anota o endereço.
  ipcMain.handle('app:open-preview', async (_e, htmlPath: string): Promise<WriteResult> => {
    try {
      const previewRoot = join(process.env.FLUSH_TEMP ?? app.getPath('temp'), PREVIEW_FOLDER);
      const rel = relative(previewRoot, String(htmlPath));
      if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return { ok: false, message: 'A prévia fica fora da pasta temporária.' };
      const { port } = await previewServer(previewRoot, ruffleDir());
      const href = previewHref(port, rel.split(sep));
      if (e2eMode()) browserOpens.push(href);
      else await shell.openExternal(href);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: (err as Error).message };
    }
  });
  // O Ctrl+Q da página do Test Movie: o Exit do programa (a pergunta é do renderer da janela principal).
  ipcMain.on('app:exit', () => requestAppExit());
  ipcMain.on('window:close', (e, options: unknown) => {
    // O Restart now passa pelo fechamento normal; o main só anota que a versão nova deve abrir depois da troca.
    if ((options as { restartForUpdate?: unknown } | null | undefined)?.restartForUpdate === true) updater?.armRestart();
    allowClose = true;
    BrowserWindow.fromWebContents(e.sender)?.close();
  });
}

async function loadPage(win: BrowserWindow | WebContents, page: 'index' | 'compare' | 'testmovie', query?: Record<string, string>) {
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) {
    const url = new URL(`${page}.html`, devUrl);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    await win.loadURL(url.href);
  } else if (page === 'testmovie') await win.loadURL(`flush-app://app/${page}.html`);
  else await win.loadFile(join(import.meta.dirname, `../renderer/${page}.html`), query ? { query } : undefined);
}

async function createWindow() {
  const screenshotPath = process.env.FLUSH_SCREENSHOT;
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: minimumSizeFor(appliedScale, null).w,
    minHeight: minimumSizeFor(appliedScale, null).h,
    title: APP_NAME,
    backgroundColor: appliedChrome.background,
    icon: windowIcon(),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: appliedChrome.titleBar, symbolColor: appliedChrome.titleSymbol, height: titleBarHeightOf(appliedScale) },
    show: !screenshotPath,
    // A janela já nasce sabendo se é automação (screenshot, compare, e2e sem `startup`: On launch = New Document fixo) ou partida de verdade.
    webPreferences: { contextIsolation: true, sandbox: true, zoomFactor: zoomFactorOf(appliedScale), preload: join(import.meta.dirname, 'preload.cjs'), additionalArguments: [launchArgument({ automation: automationLaunch(), totalMemory: totalmem(), theme: appliedTheme, ...(originalInterfaceLaunch() ? { originalInterface: true as const } : {}) })] },
  });
  mainWindow = win;
  if (e2eMode()) win.webContents.on('console-message', (event) => noteMissingFonts(event.message));
  win.webContents.on('render-process-gone', () => {
    rendererGone = true;
  });
  // Rede de segurança do soltar: um arquivo solto fora dos ouvintes do renderer nunca troca a página pelo arquivo (file://). Só a própria página (a recarga) navega.
  win.webContents.on('will-navigate', (e, url) => {
    const bare = (u: string): string => u.split(/[?#]/)[0]!;
    if (bare(url) !== bare(win.webContents.getURL())) e.preventDefault();
  });
  // A carga da página (o `reload` do e2e) não pode voltar ao fator da criação.
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(zoomFactorOf(appliedScale)));
  // O ouvinte do renderer some a cada carga da página (o `reload` do e2e): os pedidos esperam o próximo `app:open-ready`.
  win.webContents.on('did-start-loading', () => {
    // O iframe escondido do decodificador de vídeo também dispara o evento: só a carga da página principal tira os ouvintes.
    if (!win.webContents.isLoadingMainFrame()) return;
    rendererReady = false;
    mcpRendererReady = false;
    mcpFailPending(`${APP_NAME} is not ready.`);
  });
  // Fechar a janela passa pela pergunta de alterações não salvas, que é do renderer.
  win.on('close', (e) => {
    if (allowClose || win.webContents.isLoadingMainFrame() || win.webContents.isCrashed()) return;
    e.preventDefault();
    win.webContents.send('window:close-requested');
  });
  // Fechar a principal (o Exit ou o X) fecha também o Test Movie, em janela ou em aba: o programa termina.
  win.on('closed', () => {
    const movie = testMovie;
    testMovie = null;
    if (movie?.win && !movie.win.isDestroyed()) movie.win.destroy();
    else if (movie?.view && !movie.view.webContents.isDestroyed()) movie.view.webContents.close();
    // Com um pacote pronto, fechar o programa instala (o ajudante do Windows ou a renomeação do AppImage); antes do finishExpectedExit, que confere a intenção.
    updateIntent = updater?.applyOnExit() ?? 'none';
    if (exitExpectation) finishExpectedExit();
  });
  // Em modo e2e a página leva `?e2e` (a sonda da chave do caminho guardado, drawCacheProbe.ts, só existe assim).
  await loadPage(win, 'index', e2eMode() ? { e2e: '1' } : undefined);
  // O atualizador começa depois da carga da página (o 1º ciclo ainda espera 10 s): não atrasa a janela.
  updater?.start();
  // A partida por um arquivo: o pedido espera o renderer ligar o ouvinte (app:open-ready).
  if (launchPaths.length > 0) deliver({ paths: launchPaths, startup: true });

  if (screenshotPath) {
    // Dá tempo para fontes e layout assentarem antes de capturar.
    await new Promise((r) => setTimeout(r, 500));
    if (process.env.FLUSH_ACTIONS) {
      // O Chromium entrega eventos de mouse junto com os quadros de desenho, que uma janela oculta
      // não produz; a janela aparece sem roubar o foco enquanto as ações rodam.
      win.showInactive();
      // Um erro de ação (clickOn sem alvo, waitFor que estoura...) falha o roteiro na hora: sem o catch a rejeição fica sem tratamento e a janela
      // continua aberta até o tempo-limite de quem a lançou (15 a 26 minutos nos roteiros de exportação).
      try {
        await playActions(win, JSON.parse(process.env.FLUSH_ACTIONS));
      } catch (error) {
        if (error instanceof E2eSkip) {
          e2eSkipped = error.message;
          console.log(`e2e: pulado daqui em diante: ${e2eSkipped}`);
        } else e2eFail(error instanceof Error ? error.message : String(error));
      }
    }
    const image = await win.webContents.capturePage();
    await mkdir(dirname(screenshotPath), { recursive: true });
    await writeAtomic(screenshotPath, image.toPNG());
    const leftover = dialogAnswers.open.length + dialogAnswers.save.length + dialogAnswers.folder.length + importAnswers.length + colorAnswers.length + printAnswers.length;
    // Num roteiro pulado no meio sobram as respostas do que não rodou.
    if (leftover > 0 && e2eSkipped === null) e2eFail(`sobraram ${leftover} respostas de diálogo na fila`);
    // O adiantamento para antes de a janela fechar: um quadro no meio da leitura de pixel (síncrona) quando a GPU é desligada vira o erro "GPU state invalid" na saída.
    // O script roda entre duas tarefas da página, então depois dele nenhum quadro está em andamento.
    await win.webContents.executeJavaScript('window.probeFrameCache?.prefetch(false)').catch(() => undefined);
    allowClose = true;
    if (process.env.FLUSH_E2E_RESULT) await writeAtomic(process.env.FLUSH_E2E_RESULT, Buffer.from(`${JSON.stringify({ failures: e2eFailures, missingFonts: [...e2eMissingFonts], skipped: e2eSkipped }, null, 2)}\n`));
    if (e2eFailed) app.exit(1);
    else if (e2eSkipped !== null) app.exit(77);
    else app.quit();
  }
}

type StagePoint = [number, number];

/** Ação simulada na interface. Pontos em coordenadas do palco. */
type Action =
  // `repeat`: depois do aperto, mais `repeat` keydowns de repetição do teclado (tecla segurada), e só então o soltar.
  // `holdMs`: depois do aperto (e dos `repeat`), espera esse tempo com a tecla apertada e só então solta: a seta do raio da Rectangle conta tempo de tecla, não keydown.
  // `hold`: a tecla fica apertada (as repetições de `repeat` vão antes), sem o keyUp, até um `{ keyUp }` com a mesma tecla. Control, Shift e Alt segurados assim vão junto, como
  // modificador, nas teclas e nos movimentos do mouse (`move`, `screenshot` com `cursorAt` e `expectCursorSettles`) seguintes; o keyDown deles já leva o próprio.
  | { key: string; ctrl?: boolean; shift?: boolean; alt?: boolean; repeat?: number; holdMs?: number; hold?: boolean; window?: 'test' }
  // Solta a tecla que um `key` com `hold` deixou apertada; sem ela apertada, o roteiro para (throw).
  | { keyUp: string }
  // O cursor sob o mouse, onde o roteiro o deixou por último, já é o de depois de o mouse andar. O runner lê sem mexer, anda 1 px para a direita e volta, com os
  // modificadores segurados, e lê de novo. Leituras diferentes reprovam o roteiro. `cursorIncludes` e `cursorExcludes` conferem a leitura de antes de mexer.
  | { expectCursorSettles: true; cursorIncludes?: string; cursorExcludes?: string }
  // Espera o primeiro quadro do Test Movie, captura a página dele em `captureTestMovie` (caminho absoluto) e copia para `copyTo`.
  | { captureTestMovie: string; copyTo?: string }
  // A janela do Test Movie tem o título, a área e a posição centrada na principal (±1 px); null = nenhuma janela.
  // `tab: true` confere o filme em aba (a vista existe, o título do arquivo e nenhuma janela nova).
  // `content` pode faltar (o estresse-exportar-swf mede também o Aula 02, de outro tamanho): confere só o título. `kind` confere o que a janela (ou a aba) mostra: 'slides' = a página de uma
  // apresentação, 'swf' = o Ruffle.
  | { expectTestMovie: { title: string; content?: [number, number]; centered?: boolean; kind?: 'slides' | 'swf' } | { tab: true; title: string; kind?: 'slides' | 'swf' } | null }
  // Clica o item do menu da janela do filme pelo id do descritor (testMovieMenus); `expectTestMovieMenu` confere o último descritor montado.
  | { testMovieMenu: string }
  | { expectTestMovieMenu: Record<string, { label?: string; enabled?: boolean; checked?: boolean }> }
  // Executa o programa de novo com os caminhos (o duplo clique de um arquivo com o Flush aberto): o processo novo tem de sair com 0 em `timeout` ms
  // (padrão 15000), o `second-instance` tem de chegar e nenhuma janela nova pode abrir.
  | { launch: string[]; timeout?: number }
  // A linha de comando que exporta sem janela: roda o programa de novo com os argumentos (texto; o roteiro e2e resolve {file}, {fixture, as} e {missing} em caminhos),
  // com o env do e2e menos o que o faria virar automação (FLUSH_ACTIONS, FLUSH_SCREENSHOT, FLUSH_PROBE, ELECTRON_RUN_AS_NODE, FLUSH_HONOR_*; ficam FLUSH_USER_DATA e FLUSH_TEMP:
  // o processo novo lê as mesmas preferências) e FLUSH_CLI_PROBE em `probeFile`. `code` (padrão 0) é a saída; `stdoutLine` uma linha inteira do stdout; `stdout`/`stderr` trechos que têm de
  // aparecer e `stderrLacks` os que não; `probe` os campos da sonda (shown, lock, exportPath, kind, welcome). Confere sempre que o second-instance não chegou e que o número de
  // janelas não mudou (este processo é o "outro Flush aberto", com a trava). `log` grava código, stdout e stderr; `cwd` e `timeout` (padrão 120000 ms).
  | { cli: string[]; code?: number; stdoutLine?: string; stdout?: string[]; stderr?: string[]; stderrLacks?: string[]; probe?: Record<string, unknown>; probeFile?: string; cwd?: string; log?: string; timeout?: number }
  // Roda (o cliente do SDK oficial) contra a porta; `out` recebe as respostas; código ≠ 0 falha o roteiro.
  // 'files', 'files-save' e 'files-long' (arquivos e exportação). `background`: o cliente inicia e o roteiro segue (o processo fica guardado pelo nome do passo);
  // `mcpClientWait` espera esse processo (código ≠ 0 falha). Sem `timeout`, o do cliente em segundo plano é de 10 minutos (o prazo das ferramentas de arquivo).
  // 'worker-export', 'worker-long', 'worker-queue' e 'bench-export' (as exportações do MCP no Worker); `tag` (FLUSH_MCP_TAG) é o sufixo dos arquivos que o passo grava,
  // para o mesmo passo rodar com o Worker desligado ("hoje") e ligado e o roteiro comparar os arquivos.
  // 'hostile' (pedidos que têm de dar erro, pelo HTTP de verdade: o documento não muda) e 'hostile-limit' (no limite de 10.000 caracteres, tem de dar certo e responder rápido).
  // 'svg' (import_svg pelo caminho e pelo texto, no palco e na Library, e as recusas).
  // 'images' (import_image: um PNG e um JPEG num slide, a captura logo depois, a mesma imagem em outro slide, as recusas e a página exportada).
  // 'fonts' (list_fonts e load_font com a fonte de teste, add_text, exportações e o .nfl e o .fla gravados e reabertos; `tag` 'carrega' para no load_font e 'usa' continua dele num documento novo) e
  // 'fonts-user' (um .fla aberto, load_font, add_text e export_image).
  | { mcpClient: 'all' | 'selection' | 'draw' | 'rect-radius' | 'oval-arcs' | 'recovery' | 'timeline' | 'files' | 'files-save' | 'files-long' | 'mid-edit' | 'mid-drag' | 'worker-export' | 'worker-long' | 'worker-queue' | 'bench-export' | 'hostile' | 'hostile-limit' | 'svg' | 'html' | 'html-silent' | 'fonts' | 'fonts-user' | 'close-setup' | 'close-back' | 'close-front' | 'close-dirty' | 'close-last' | 'slides' | 'slides-reopen' | 'images' | 'video' | 'video-back'; port: number; out: string; timeout?: number; background?: true; layer?: number; tag?: string }
  | { mcpClientWait: string; timeout?: number }
  // Os dois arquivos têm os mesmos bytes; senão falha com o primeiro índice diferente (ou os tamanhos).
  | { expectSameBytes: [string, string] }
  // O runner ocupa a porta em 127.0.0.1 até o fim do roteiro (o Flush acha a porta em uso).
  | { holdPort: number }
  // Conecta (TCP) em 127.0.0.1:<porta> e confere se há (listening) ou não alguém ouvindo; espera até 3 s pela troca.
  | { expectPort: number; listening: boolean }
  // Minimiza a janela principal.
  | { minimize: true }
  // A cópia de recuperação de todo documento com asterisco, na hora (planRecovery com force), esperando as gravações. Falha se o número de cópias ≠ `expectCopies` ou
  // alguma passou de `maxMs` na thread da interface; empurra a fase `auto-recovery` (a maior) em perfPhases.
  | { autoRecoveryNow: { maxMs?: number; expectCopies?: number } }
  // O processo morre como numa queda (app.exit na hora, sem will-quit, sem leave() e sem final.png): as cópias ficam. Última ação do roteiro.
  | { simulateCrash: true }
  // O texto já composto entra na página como as teclas mortas o entregam (insertText); `compose` + `commit` simulam o IME (composição e confirmação).
  | { typeText: string }
  | { compose: string; commit: string }
  // Põe e confere o texto puro da área de transferência do sistema (o que outro programa copiaria ou receberia).
  | { setClip: string }
  | { expectClip: string }
  // Põe imagem na área de transferência do sistema por (Windows): `set` (pasta de formatos gravados, -Set, com `only` opcional) ou `png` + `make` (-Png -Make).
  // Caminhos relativos à raiz do app. Falha o roteiro se o script sai com código diferente de 0 ou fora do Windows.
  | { clipImage: { set?: string; only?: string[]; png?: string; make?: string[] } }
  // Confere se a área de transferência do sistema tem (true) ou não (false) imagem.
  | { expectClipImage: boolean }
  // O primeiro elemento do seletor tem o atributo `name` com o valor `value` (null = o atributo não existe).
  | { expectAttribute: string; name: string; value: string | null }
  // Distância em px CSS da borda `edge` do primeiro elemento de `expectGap` à borda `toEdge` do primeiro de `to` (to menos from): `px` ±`tolerance` (padrão 0,5) e/ou `min`. Falta de um dos elementos reprova o roteiro.
  | { expectGap: string; edge: LayoutEdge; to: string; toEdge: LayoutEdge; px?: number; min?: number; tolerance?: number }
  // Guarda o valor numérico do atributo do primeiro elemento do seletor sob o nome `as` e depois o compara com o de agora: `is` 'above' (agora é maior) ou 'same' (igual).
  // A barra de progresso da exportação (data-done) só anda com a exportação andando.
  | { noteAttribute: string; name: string; as: string }
  | { expectAttributeVs: string; name: string; note: string; is: 'above' | 'same'; tolerance?: number }
  // Nenhum pedido a http, https, ws ou wss desde o começo do roteiro (o app roda de file://, então qualquer um é rede); falha o roteiro listando os endereços vistos.
  | { expectNoNetwork: true }
  // Espera até `timeout` ms (padrão 2000) que: data-theme da raiz = tema, getComputedStyle(raiz).colorScheme = tema, o tema efetivo do main = tema, o último titleBarOverlay
  // aplicado = WINDOW_CHROME[tema], o fundo da janela = o de WINDOW_CHROME[tema] e nativeTheme.shouldUseDarkColors = (tema === 'dark'); `pref` confere a escolha que o main recebeu. Falha o roteiro com os valores lidos.
  | { expectTheme: UiTheme; pref?: ThemePref; timeout?: number }
  /** A escala da interface aplicada: zoom da página, altura da barra de título, mínimo da janela, devicePixelRatio, Test Movie com o mesmo zoom e as outras páginas em 1; com `fits`, a página não rola e os grupos de painéis cabem na janela. */
  | { expectInterfaceScale: InterfaceScale; fits?: boolean; timeout?: number }
  /** O canto de cima à esquerda do primeiro elemento do seletor cai a `tolerance` px CSS (padrão 2) do ponto do palco (o menu de contexto abre no ponteiro). */
  | { expectNear: string; stage: StagePoint; tolerance?: number }
  // Só no e2e: o tema do sistema muda (o que o Windows faria), pelo mesmo caminho do nativeTheme 'updated'; espera dois requestAnimationFrame. O e2e começa com o sistema escuro.
  | { systemTheme: UiTheme }
  // Esconde (true) ou mostra (false) texto e ícones da página (um <style id="e2e-hide-ink">: color e -webkit-text-fill-color transparentes, text-shadow e caret, em *, ::before e ::after;
  // svg e img com visibility: hidden; canvas fica) e espera dois requestAnimationFrame. A máscara do tema claro é a diferença das duas capturas.
  | { hideInk: boolean }
  // A janela inteira com a moldura nativa (PrintWindow -Hwnd): 'main' ou 'test' (o Test Movie em janela). `out` vai para a pasta do roteiro (o script de e2e resolve
  // como o `screenshot`). Fora do Windows, ou sem a janela, falha o roteiro.
  | { osCapture: 'main' | 'test'; out: string }
  // O ícone que a janela principal tem de verdade (WM_GETICON, pequeno e grande) contra o `ico` (relativo à raiz do app) carregado como o Electron o carrega
  //. `expectWindowIcon` é o prefixo dos PNG gravados na pasta do roteiro. Só no Windows; falha o roteiro se o script sair diferente de 0.
  | { expectWindowIcon: string; ico: string; tolerance?: number }
  // O título da janela principal e se está minimizada.
  | { expectWindow: { title?: string; minimized?: boolean; maximized?: boolean; timeout?: number } }
  // Clique com o mouse do sistema (cursor de verdade, passa pelo hit-test do Windows: a área de arrastar da barra) no ponto `at`
  // (fração x, y; padrão o centro) do primeiro elemento do seletor (com `text`, o que contém o texto). `double`: duplo clique.
  | { osClick: string; text?: string; at?: [number, number]; double?: boolean }
  // Arraste com o mouse do sistema a partir do ponto `at` do elemento, andando `by` px (DIP) em `steps` passos (padrão 12).
  // `moves`: true = a janela tem de ter andado `by` (±2 px em x e y); false = não pode ter andado.
  | { osDrag: string; text?: string; at?: [number, number]; by: [number, number]; steps?: number; moves?: boolean }
  /** Os rótulos das `.document-tab` de documento (com asterisco), na ordem da barra, e o da `.active` (diferente falha o roteiro). */
  | { expectTabs: string[]; current?: string }
  // Mede o painel contra um cada caixa de `panelLocal` (e dos `buttons`) tem de estar, em relação à caixa de `root` (o seletor da moldura do painel),
  // no elemento [data-layout="<prefix>.<chave>"] a `tolerance` px (padrão 2) em x, y, largura e altura; `prefix` padrão "scene". O roteiro falha em cada diferença.
  | { expectBoxes: string; root: string; tolerance?: number; prefix?: string }
  // Os textos (textContent, sem espaço nas pontas) de todos os elementos do seletor, na ordem do documento, têm de ser `texts`. Serve para a lista de um <select>: o popup
  // nativo não sai no capturePage nem no PrintWindow.
  | { expectTexts: string; texts: string[] }
  // O arquivo gravado (aceita `*` no nome) existe com a assinatura (os 3 primeiros bytes) e os textos dados, ou `absent` não existe.
  // `lastByte` = o valor do último byte do arquivo (o trailer 0x3B = 59 de um GIF fechado).
  | { expectFile: string; signature?: string; contains?: string[]; lacks?: string[]; absent?: true; lastByte?: number }
  // O Worker de exportação pela sonda (window.probeExport): `exportWorker` liga (true) ou desliga (false) o Worker; desligado, o GIF sai pelo caminho de antes
  // `expectExport` confere a última exportação: espera até `timeout` ms (10 s sem ele) por `runs` exportações já
  // registradas (uma sem `runs`) e, com `workersAlive`, pelos Workers que terminam; confere o caminho, completa, os quadros (número ou [mínimo, máximo]) e, com
  // `sameFramesAs` (-2 = a penúltima), os mesmos hashes de quadro na mesma ordem. `exportHash` liga (true, de fábrica na sonda) ou desliga (false) o hash dos quadros: o roteiro
  // que mede o tempo (estresse-exportar) o desliga, porque o hash entra no tempo dos dois caminhos e diluiria a razão Worker/hoje.
  | { exportWorker: boolean }
  // false = o vídeo sai como numa máquina sem encoder de áudio (a sonda do Worker de exportação).
  | { exportAudio: boolean }
  | { exportHash: boolean }
  // `window` = o título da última janela de progresso aberta ("Exporting SWF Movie", "Publishing", "Exporting"); `windows` = quantas janelas de progresso abriram até agora (o aviso de
  // tamanho do Export Image não abre nenhuma); `origin` ('ui' ou 'mcp') e `kind` ('gif', 'mp4', 'webm', 'swf', 'png', 'jpeg', 'svg' ou 'dxf') da última exportação; `queued` = a última só começou
  // (marks.begun) depois de a penúltima terminar (marks.done): a fila de uma exportação de cada vez; `workerSpawned` = a última criou (true) ou não (false) o Worker (marks.spawned): o Yes dado
  // na fila passa pela vez dele sem fontes e sem Worker.
  | { expectExport: { path?: 'worker' | 'main'; complete?: boolean; frames?: number | [number, number]; sameFramesAs?: number; workersAlive?: number; runs?: number; timeout?: number; window?: string; windows?: number; origin?: 'ui' | 'mcp'; kind?: string; queued?: boolean; workerSpawned?: boolean; videoDecodes?: number | [number, number] } }
  // Apaga um arquivo: o arquivo que sumiu por fora.
  | { deleteFile: string }
  // Cria uma pasta: a "pasta nova" do Save As, que o diálogo do e2e não cria.
  | { makeDir: string }
  // Copia um arquivo na hora da ação: o arquivo de origem trocado por fora, antes do Update.
  // No roteiro, `{ fixture, as }` copia uma fixture e `{ file, as }` copia outro arquivo de <pasta do roteiro>/files (a saída de uma exportação, guardada antes de a seguinte a trocar).
  | { copyFile: { from: string; to: string } }
  // Arma a espera do Exit: quando a janela principal fechar, não pode sobrar janela (a do Test Movie) e, com `layoutSaved`, o panel-layout.json tem de existir;
  // então o programa sai (sem final.png). Se as ações acabarem sem a janela fechar (3 s), falha. Fica ANTES do gesto que fecha.
  | { expectExit: { layoutSaved?: boolean; update?: 'restart' | 'later' | 'none' } }
  // Um ciclo automático do atualizador (e espera o segundo plano do Updates... assentar); com o atualizador desligado não faz nada.
  | { updateCycle: true }
  // Confere só os campos dados do estado do atualizador (UpdateSnapshot).
  | { expectUpdate: Partial<UpdateSnapshot> }
  // Espera (até `timeout` ms, padrão 20000) o endereço novo da prévia HTML que termine em /<nome codificado>, abre-o numa janela própria (sem foco, `size` padrão 600 x 450),
  // espera o Ruffle carregar (readyState 2) e dois quadros, captura em `screenshot` e fecha.
  // `expect` 'loaded' (padrão, readyState 2) ou 'failed' (o player tem #panic no shadow root); `swap`: depois de o endereço aparecer e antes do loadURL, grava `from` como
  // <pasta do .html da prévia>/<as>; `language`: pelo CDP, o idioma do navegador da página (a ação falha
  // se navigator.languages[0] não for este); `block`: pelo CDP, as URLs bloqueadas (ex.: ["*.wasm"]); `rightClick`: o botão direito de verdade neste ponto, esperando o menu do player
  // aparecer; `playerTexts`: o texto visível do player (`contains` exige cada trecho, `lacks` recusa cada trecho, sem diferenciar maiúsculas).
  | BrowserPreviewAction
  // A próxima abertura do Test Movie toca estes bytes no lugar dos do pedido (só no e2e; vale uma vez). O script resolve a fixture, ou "files:<arquivo>" de <pasta do roteiro>/files.
  | { nextTestMovieBytes: string }
  // O player da página do Test Movie: failed (#panic presente ou não), menuVisible (#context-menu-overlay sem .hidden e com visibility visível), contains/lacks como em playerTexts.
  | { expectTestMoviePlayer: { failed?: boolean; menuVisible?: boolean; contains?: string[]; lacks?: string[] } }
  // `right` aperta, anda e solta com o botão direito (o menu de contexto do palco abre ao soltar).
  // `middle`: o botão do meio (movimentos sempre com o botão do meio apertado); não vale com `right`.
  | { drag: [StagePoint, StagePoint]; pressed?: boolean; right?: boolean; middle?: boolean; shift?: boolean; ctrl?: boolean; alt?: boolean; window?: 'test' }
  // Arraste passando pelos pontos dados (lápis, pincel e Free Transform), com o botão apertado o tempo todo.
  // `hold`: não solta o botão no fim (para capturar a tela no meio do arraste); `{ up: true }` solta no último ponto.
  // `altFrom`: índice do ponto do caminho a partir do qual os movimentos levam o Alt (o botão desceu sem Alt: o Alt da Pen
  // no meio do arraste); sem ele, o `alt` vale desde o aperto. `altUntil`: o aperto e os movimentos até o ponto de índice menor que
  // ele levam o Alt, os seguintes e o soltar não (o Alt solto antes de soltar o botão).
  // `middle`: o botão do meio em vez do esquerdo; com `hold` fica apertado ao lado do esquerdo e `{ up: true, middle: true }` o solta.
  | { path: StagePoint[]; pressed?: boolean; middle?: boolean; shift?: boolean; ctrl?: boolean; alt?: boolean; hold?: boolean; altFrom?: number; altUntil?: number }
  | { up: true; middle?: boolean }
  // Espera `wait` ms sem mandar evento (a reprodução anda sozinha).
  | { wait: number }
  // Move o mouse sem apertar botão (o elástico do Polygon Mode do Lasso).
  | { move: StagePoint }
  // Clique num elemento da interface (seletor CSS; com `text`, o primeiro que contém esse texto), no centro da caixa dele ou em `at` (fração x, y da caixa).
  // `double`: duplo clique; `right`: botão direito (abre o menu de contexto); `shift`, `ctrl` e `alt`: o modificador apertado.
  | { clickOn: string; text?: string; double?: boolean; right?: boolean; shift?: boolean; ctrl?: boolean; alt?: boolean; at?: [number, number] }
  // Põe o mouse (sem apertar) no centro do elemento (com `text`, o primeiro que contém o texto; `at` = fração da caixa) e espera um tick: o estado :hover.
  | { hoverOn: string; text?: string; at?: [number, number] }
  // Arraste de um elemento a outro (a Timeline: arrastar uma camada, e o olho, o cadeado e o contorno pela coluna): aperta no centro do primeiro elemento
  // que casa com `dragFrom` (com `fromText`), anda em `steps` passos (padrão 5) com o botão apertado até a fração `at` (padrão o centro) do que casa com
  // `to` (com `toText`) e solta. `hold`: não solta (para capturar o indicador); `{ up: true }` solta depois. `fromAt`: a fração (x, y) da caixa de
  // onde o aperto começa (padrão o centro): as células da grade de quadros são fatias da linha.
  // Escolhe a opção `value` de um <select> (seletor CSS) sem abrir a lista nativa, que não recebe o teclado simulado; dispara o mesmo `change` da escolha na lista.
  | { selectOn: string; value: string }
  | { dragFrom: string; fromText?: string; fromAt?: [number, number]; to: string; toText?: string; at?: [number, number]; steps?: number; hold?: boolean; ctrl?: boolean; shift?: boolean; alt?: boolean }
  // Arraste dentro de um elemento da interface (o slider de espessura do Properties): aperta em `from` e solta em `to`, os dois como fração
  // (0 a 1, x e y) da caixa do primeiro elemento que casa com o seletor; anda em `steps` passos (padrão 5), com o botão apertado.
  | { dragOn: string; from: [number, number]; to: [number, number]; steps?: number }
  // Variante de `dragOn` em pixels da janela: aperta na fração `from` da caixa e anda `by` px; `hold` não solta (solta com `{ up: true }`).
  | { dragOn: string; from: [number, number]; by: [number, number]; steps?: number; hold?: boolean }
  // Recarrega a página (o layout é lido de novo do arquivo) e espera ela assentar.
  | { reload: true }
  // Esconde as famílias de fonte dadas do catálogo (e dos arquivos que o renderer pode ler) até o próximo pedido; com o `reload` a página lê o catálogo de novo.
  // É a máquina sem a fonte das fontes embutidas. `[]` volta tudo.
  | { hideFonts: string[] }
  // Se alguma família não está no catálogo, o roteiro para aqui: imprime `why` e as que faltam e sai com 77 (com 1 se já tinha falhado). Pode vir no meio: o que vem antes é conferido.
  | { needsFonts: string[]; why: string }
  // Roda `do` só quando a família falta (a troca de uma fonte que a máquina não tem por outra); com ela instalada, nada.
  | { ifMissingFont: string; do: Action[] }
  // Muda o tamanho da janela (px de conteúdo) e espera 300 ms.
  | { windowSize: [number, number] }
  // O cursor no ponto `at` (fração x, y; padrão o centro) da caixa do primeiro elemento do seletor: diferente de `cursor`, o roteiro falha.
  // `cursorIncludes` confere só um pedaço do cursor calculado (o final `x y, default` dos cursores desenhados pelo programa, que são url("data:…")).
  | { expectCursor: string; at?: [number, number]; cursor?: string; cursorIncludes?: string }
  // `right`: o botão direito, que abre o menu de contexto do palco; com um arraste preso (`path` com `hold`) é o botão direito no meio do arraste.
  // `middle`: o botão do meio; com `hold` aperta e fica (o `up` com `middle` solta).
  | { click: StagePoint; double?: boolean; right?: boolean; middle?: boolean; hold?: boolean; shift?: boolean; ctrl?: boolean; alt?: boolean; window?: 'test' }
  // O endereço que o clique num link do filme entregaria ao navegador (http, https, mailto); null = nenhum endereço novo em `timeout` ms (padrão 1500).
  | { expectBrowserOpen: string | null; timeout?: number }
  // Resposta do próximo diálogo de arquivo.
  // `folder` é o Browse... das Preferences; `expectDir` ({system}, {documents} ou um caminho) e `expectName` (só no Export) falham o roteiro se a janela abrisse noutra pasta ou com outro nome.
  | { dialog: 'open' | 'save' | 'folder'; path?: string; cancel?: boolean; expectDir?: string; expectName?: string; expectFilters?: string[] }
  // A resposta da próxima janela do Import (resolve `fixture` em `paths`): os arquivos escolhidos, `cancel` = Cancel; `expectTitle` e `expectDir`
  // (a pasta lembrada com que a janela abriria) falham o roteiro se forem outros.
  | { dialog: 'import'; paths?: string[]; cancel?: boolean; expectTitle?: 'Import' | 'Import to Library' | 'Import Bitmap' | 'Import Sound'; expectDir?: string }
  // A resposta da próxima janela de cores do sistema ('#rrggbb' = OK, null = Cancel); `initial` falha o roteiro se ela abrir com outra cor.
  | { colorDialog: string | null; initial?: string }
  // A resposta da próxima janela de impressão: `cancel` não imprime; `print` imprime em PDF (resolve `pdf` em <roteiro>/files e `firstPage` na pasta do
  // roteiro): `pages` = o /Count do PDF, `media` = o /MediaBox da 1ª folha em pt (±1), `firstPage` = a captura da 1ª folha. Falha o roteiro se algo difere.
  | { printDialog: 'print' | 'cancel'; pdf?: string; pages?: number; media?: [number, number]; firstPage?: string }
  // Pede para fechar a janela, como o X: passa pela pergunta de alterações não salvas.
  | { closeWindow: true }
  // Uma linha de texto no roteiro (não faz nada): separa os casos e diz o que cada um prova.
  | { comment: string }
  // Injeta na página o coletor de desempenho: carimbos de requestAnimationFrame, o rastro [ms, quadro] lido de `.timeline-status.current` a cada rAF em que o
  // texto muda e um PerformanceObserver de 'long-animation-frame' (duração, renderStart e os 5 scripts mais longos). Tudo no relógio performance.now() da página.
  | { perfStart: true }
  // Abre (perfBegin) e fecha (perfEnd) a fase `name`. O perfEnd espera a página assentar (dois rAF e um setTimeout 0) antes de carimbar o fim e guarda ms e os
  // long-animation-frames da fase; `frames` (gesto e reprodução) acrescenta o frameTimeStats dos carimbos e `playback` o playbackStats do rastro (e liga `frames`).
  // Com `maxSkipped`, falha o roteiro se skipped.length passa dele (e imprime os perdidos).
  | { perfBegin: string }
  // `paint` grava na fase os tempos do desenho do palco com documento novo desde o perfBegin (count, mean, max e as decisões: edit, full, cached...), lidos de window.probeStagePaint.
  // `exportSpan` grava na fase `exportMs` = a soma de done − start das exportações que a sonda registrou desde o perfBegin (o tempo da exportação, sem a janela de arquivo e o OK do gesto).
  | { perfEnd: string; frames?: boolean; playback?: { fps: number; first: number; last: number }; maxSkipped?: number; paint?: boolean; exportSpan?: boolean }
  // Grava em <roteiro>/files/<arquivo> o PerfRun: kind pelo app.isPackaged, scale pelo FLUSH_SCALE ou 1, launchMs, env e as fases.
  | { perfReport: string }
  // O documento do caso de estresse. `generate`: grava serializeDocument(stressDocument(generate)) em `path`
  // (writeAtomic); depois, nos dois casos, põe `path` na fila de respostas da janela Open.
  // `generate: 'borda'` grava serializeDocument(cullEdgeDocument()), o documento dos casos de borda do pulo fora da vista.
  | { stressDoc: { path: string; generate: StressParams | 'borda' | null } }
  // O acervo dos .fla reais: abre cada arquivo pela sonda do renderer (window.probeAcervo) e grava o .nfl, o palco e a janela de cada um em `dir`, mais o run.json.
  // Sonda ausente, tempo estourado num arquivo ou exceção do próprio main falham o roteiro.
  | { acervo: AcervoActionSpec }
  // Liga (true) ou desliga (false) o caminho guardado e o pulo fora da vista pela sonda do palco (window.probeDrawCache) e espera o palco desenhar de novo
  // (dois requestAnimationFrame). Ligar com ele já ligado só redesenha.
  | { stageCache: boolean }
  // Os vídeos embutidos (window.probeVideo): `videoHold` segura (true) e solta os pedidos ao decodificador; `videoReset` zera a contagem de desenhos sem o quadro certo;
  // `videoFail` faz o quadro [mídia, índice a partir de 0] falhar; `waitVideo` espera não haver quadro pedido (até 30 s); `expectVideo` confere os desenhos sem o quadro certo e os bytes guardados.
  | { videoHold: boolean }
  | { videoReset: true }
  | { videoFail: readonly [string, number] }
  | { waitVideo: true }
  | { expectVideo: { maxStale?: number; maxBytes?: number; maxDecodes?: number } }
  // Troca o teto de memória das imagens de vídeo da janela (o do Worker das exportações é dele).
  | { videoBudget: number }
  // Troca o teto de memória do Desfazer (bytes do modelo de undoMemory.ts) pela sonda window.probeUndoCeiling; null volta ao de fábrica. Espera o palco assentar (dois requestAnimationFrame).
  | { undoCeiling: number | null }
  // Confere a sonda: removed (linhas tiradas pelo teto) número ou [mínimo, máximo], warnings (avisos no Output) exato, withinCeiling (a soma cabe no teto ou só sobram passos atuais) e stepMaxFraction (todo passo medido <= f vezes o Snapshot inteiro).
  | { expectUndoMemory: { removed?: number | [number, number]; warnings?: number; withinCeiling?: true; stepMaxFraction?: number } }
  // O canvas do palco (.stage-paint) por toDataURL('image/png'), gravado em `stageCanvas` e copiado para `copyTo`.
  // `stageBox` recorta o canvas na caixa do palco (dataset.stageBox, a mesma do acervo): o PNG fica do tamanho do documento e se compara com o recorte do palco do original.
  // `crop` [x0, y0, x1, y1] (com `stageBox`) recorta ainda a janela do documento em pixels do palco (vale a 100%): o PNG sai do tamanho do recorte, o mesmo dos recortes do original.
  | { stageCanvas: string; copyTo: string; stageBox?: true; crop?: readonly [number, number, number, number] }
  // Zera os contadores do caminho guardado.
  | { drawCacheReset: true }
  // Confere os contadores da sonda: número = exato, [mínimo, máximo] = faixa; falha o roteiro com os valores lidos.
  | { expectDrawCache: Partial<Record<'fillPathsBuilt' | 'strokePathsBuilt' | 'skipped', number | [number, number]>> }
  // Liga (true) ou desliga (false) o desenho do palco em camadas pela sonda (window.probeStagePaint) e espera o palco desenhar de novo (dois requestAnimationFrame).
  // Desligado, todo quadro é o desenho inteiro com os auxílios logo depois (o caminho das versões anteriores).
  | { stageLayers: boolean }
  // Zera os contadores do desenho em camadas.
  | { stagePaintReset: true }
  // O cache de quadros pela sonda (window.probeFrameCache). `frameCache`: liga (true) ou desliga (false) e espera dois requestAnimationFrame (desligado, o
  // caminho das versões anteriores: nem leitura, nem gravação, nem adiantamento); `framePrefetch`: liga e desliga só o adiantamento; `frameCacheClear`: solta todas as imagens
  // sem redesenhar; `frameCacheRedraw`: o palco desenha de novo o mesmo quadro (espera dois rAF); `frameCacheReset`: zera os contadores.
  | { frameCache: boolean }
  | { framePrefetch: boolean }
  | { frameCacheClear: true }
  | { frameCacheRedraw: true }
  | { frameCacheReset: true }
  // Confere os contadores do cache (espera dois requestAnimationFrame antes): número = exato, [mínimo, máximo] = faixa; `prefetch` é o estado do adiantamento (um ou vários
  // aceitos). Imprime sempre os valores lidos e falha o roteiro com eles.
  | { expectFrameCache: Partial<Record<'hits' | 'misses' | 'stores' | 'refused' | 'evictions' | 'prefetchDraws' | 'prefetchHits' | 'prefetchAborts' | 'prefetchPerTaskMax' | 'prefetchMinIdleMs' | 'entries' | 'owners' | 'usedBytes' | 'budget', number | [number, number]>> & { prefetch?: string | string[] } }
  // A mediana do ms das fases perfBegin/perfEnd cujo nome começa por `phases` menos a das que começam por `than`; falha se passar de `maxMs`.
  | { expectPerfMedian: { phases: string; than: string; maxMs: number } }
  // Confere os contadores (espera dois requestAnimationFrame antes): número = exato, [mínimo, máximo] = faixa; imprime sempre os valores lidos e falha o roteiro com eles.
  // `editPasses`, `belowBuilds`, `editMisses` e `pairBuilds` (a construção pôs uma imagem parada de cima em par, por haver texto acima do que anda) também; `lastEditMiss` (texto ou null) e `belowReady` (booleano) são comparados por igualdade.
  | { expectStagePaint: Partial<Record<'documentDraws' | 'stillBuilds' | 'pairBuilds' | 'movePasses' | 'aidPasses' | 'fallbacks' | 'stillImages' | 'editPasses' | 'belowBuilds' | 'editMisses', number | [number, number]>> & { lastEditMiss?: string | null; belowReady?: boolean } }
  // Com um arraste preso (`hold`), move o mouse por cada ponto com o botão apertado (4 passos entre pontos, um tick entre eles, como o `path`) e atualiza o ponto do `up`.
  | { moveHeld: StagePoint[] }
  // Gira a roda do mouse no ponto (com o botão apertado se há arraste preso) e espera dois requestAnimationFrame.
  | { wheel: StagePoint; deltaX?: number; deltaY: number }
  // Troca a escala de tela da janela (enableDeviceEmulation com esse deviceScaleFactor, no tamanho atual) ou volta ao normal (null); espera dois requestAnimationFrame e imprime o devicePixelRatio lido.
  | { deviceScale: number | null }
  // Espera (de 50 em 50 ms) até um elemento casar com o seletor (com `text`: contém o texto, como o clickOn; com `equals`: o texto aparado é igual);
  // `absent`: até nenhum casar. Falha o roteiro passado `timeout` ms (padrão 30000).
  | { waitFor: string; text?: string; equals?: string; absent?: true; timeout?: number }
  // Espera o arquivo existir com o tamanho parado em duas leituras seguidas (50 ms); falha passado `timeout` (padrão 120000).
  | { waitForFile: string; timeout?: number }
  // Arrasta arquivos (relativos ao repositório) até o ponto `at` do palco (padrão o centro) ou o centro de `on` (+ `text`) pela sonda window.probeDrop: `phase` 'over' só
  // entra e fica sobre o ponto (realce, cursor), 'drop' (padrão) entra e solta; `dropLeave` sai. `expectEffect` confere o dropEffect do último dragover; diferente falha o roteiro.
  // Volta depois do despacho (o roteiro segue com `wait`/`waitFor` para os avisos).
  | { dropFiles: string[]; at?: [number, number]; on?: string; text?: string; phase?: 'over' | 'drop'; expectEffect?: 'move' | 'copy' | 'none' }
  | { dropLeave: true }
  // Aperta no centro do elemento (com `text`, o primeiro que contém o texto), espera `ms` (padrão 450) com o botão apertado, procura
  // `releaseOn` (com `releaseText`), a lista que só abre segurando (primitivos e Spray Brush), move até o centro dele com o
  // botão apertado e solta ali.
  | { holdOn: string; text?: string; ms?: number; releaseOn: string; releaseText?: string }
  // `clip`: recorta a captura pela união das caixas de todos os elementos que casam com os seletores, mais `pad` px (padrão 4), dentro da
  // janela. Sem `clip`, a janela inteira.
  // `minSize` [largura, altura] em px CSS: falha o roteiro se o recorte (`clip`) sai menor (o seletor achou só um pedaço).
  // `cursorAt`: move o mouse a esse ponto do palco e grava um recorte de `cursorSize` × `cursorSize` px CSS (padrão 48) centrado nele, com o desenho do cursor de
  // agora por cima, no ponto ativo (o capturePage não mostra o cursor do sistema). Só serve a cursor desenhado pelo programa (url("data:…") x y): o de palavra-chave
  // (default, text…) falha o roteiro. Não se usa com `clip`.
  // `settle`: ms de espera antes da captura (padrão 150); 0 pega a tela logo depois da ação anterior, para o que dura pouco (uma transição de 312 ms).
  | { screenshot: string; clip?: string | string[]; pad?: number; minSize?: [number, number]; cursorAt?: StagePoint; cursorSize?: number; settle?: number }
  // `sampleRing`: acompanha por esse tanto de ms, quadro a quadro, a tela do retângulo pontilhado de entrar e sair da edição no lugar (`.edit-transition`) e imprime, a cada mudança, o instante,
  // a direção (`data-transition`), o retângulo aceso [esquerda, cima, direita, baixo] em px da tela e quantos pixels acesos. Vai logo depois do gesto que começa a transição: a captura da janela
  // chega ~250 ms depois, tarde para uma transição de 312 ms. `minRects` reprova o roteiro se viu menos retângulos diferentes que isso.
  // `screenshot`: grava o palco do 5º retângulo visto (o retrato parado mais o retângulo que inverte, compostos pela própria página, sem a moldura da janela).
  | { sampleRing: number; minRects?: number; screenshot?: string }
  // Mede a borda do palco na janela: `pasteboard` = anéis 1..3 na cor de --pasteboard e o anel 0 no fundo do documento; `off` = anel 1 em --pasteboard-off-edge e 2..3 em
  // --pasteboard-off. `screenshot` grava a folha dos quatro cantos ampliados. Falha o roteiro com cada diferença (stageBorderProblems) e imprime a contagem dos anéis.
  | { expectStageBorder: 'pasteboard' | 'off'; screenshot?: string }
  // Começa a gravar a saída de som da página (window.probeSound), com a janela muda para nada sair no alto-falante. Vai antes de qualquer som.
  // 'testMovie': vale para o próximo Test Movie, que grava desde o começo do filme; o `expectSound` leva `in: 'testMovie'`.
  // 'page': a página aberta por `htmlCanvas`, antes do primeiro gesto; o `expectSound` leva `in: 'page'`.
  | { recordSound: true | 'testMovie' | 'page' }
  // A tecla de verdade (sendInputEvent) na página aberta por `htmlCanvas`.
  | { htmlCanvasKey: string }
  // `has`: a página tem som; `on`: a saída dele está aberta. Com `on: false`, confere também que nenhum AudioContext nasceu.
  | { expectPageSound: { has?: boolean; on?: boolean } }
  // Para a gravação e a compara com os sons esperados (soundCheck.ts); `files` = o nome usado em `sounds` e o .wav dele; grava a gravação em `save`.
  // `playhead`: o quadro na tela fica a no máximo `maxOff` do quadro do som ouvido (`first` = o quadro do instante 0, `last` = onde a reprodução para);
  // `minSkipped` = ao menos tantos quadros pulados.
  | { expectSound: ExpectSound }
  // Ocupa a thread da página por tantos ms em cada quadro de animação (o desenho lento); 0 desliga.
  | { slowDraw: number }
  // Mede a janela Bitmap Properties ou Sound Properties aberta (tamanho, centro na vista, caixa de cada parte, texto que transborda, redimensionar) e confere com a tabela do core.
  | { expectDialogLayout: keyof typeof MEDIA_DIALOG_LAYOUTS; tolerance?: number }
  // Mede cada svg que casa com `selector` (visível, caixa maior que zero; num elemento que não é svg, os svg de dentro) na captura da janela em pixels de dispositivo, sem reamostrar:
  // `maxColors` = máximo de cores dentro da caixa (fundo incluído); `ink` = a tinta cheia e, com `fraction` (padrão 1), todo pixel diferente do fundo é essa fração dela sobre o
  // fundo (±2); `background` o fundo (padrão: a cor mais comum no anel de 1 px da caixa); `checker` só pixels de x + y par; `min` (padrão 1) o mínimo de ícones achados. `ink` e
  // `background` são '#rrggbb' ou nome de token ('--icon-ink'), lidos na página. Imprime por ícone o data-layout do ancestral mais próximo, a caixa e as cores; falha o roteiro
  // com cada problema de iconToneProblems.
  // `palette` ('#rrggbb' ou token) = todo pixel desenhado é uma dessas cores (±2): o desenho de poucas tintas, como o cursor do slider.
  // `tones` (um ou mais iconToneSet: 'gray' ou 'hue:<matiz>') soma ao `palette` as cores lisas e aos `ramps` os degradês que o desenho declara; `ramps` = degradês extras, cada um uma
  // lista de '#rrggbb' ou token da parada clara à escura (o pixel vale a ±3 de um segmento entre duas paradas). Com `fraction`, as cores e os degradês valem apagados por ela.
  // `contour` ('#rrggbb' ou token) = a tinta do contorno tem de aparecer em `contourMin` (padrão 1) pixels ou mais. `minContrast` = o contraste de pico (o do contorno) contra o fundo
  // de cada ícone no mínimo esse número, ou o contraste que o token dá contra o mesmo fundo ('--text' = mais forte que o texto ali). `chroma` = quantos pixels têm cor (croma de 40 ou
  // mais): `min` e `max`. Imprime também o contraste de pico, os pixels de contorno e os de cor de cada ícone.
  | { expectIconTones: { selector: string | string[]; maxColors?: number; ink?: string; fraction?: number; background?: string; checker?: boolean; palette?: string[]; min?: number; tones?: IconToneSetId | IconToneSetId[]; ramps?: string[][]; contour?: string; contourMin?: number; minContrast?: number | string; chroma?: { min?: number; max?: number } } }
  // Mede cada faixa de abas que casa com `strip` (visível) na captura da janela: larguras, aba da frente (.active) e do mouse (data-state="hover") lidas do DOM, corridas de
  // tabStripRuns, cores de TAB_ROLE_TOKEN lidas na página; `labels` confere a tinta do rótulo de cada aba (padrão minContrast 1,8, minInk 10); `min` = faixas esperadas (padrão 1).
  // Falha com cada frase de tabStripProblems e se a aba do DOM começa fora da coluna do plano. Exige devicePixelRatio 1.
  | { expectTabStrip: { strip: string; labels?: boolean | { minContrast?: number; minInk?: number }; min?: number } }
  // Pixels da captura da janela em pontos `at` (px CSS a partir do canto da caixa do primeiro elemento do seletor) contra '#rrggbb' ou token, ±tolerance (padrão 2). Exige devicePixelRatio 1.
  | { expectPixels: { selector: string; points: { at: [number, number]; color: string; tolerance?: number }[] } }
  // Os pontos do destaque do preenchimento entre capturas do palco do mesmo zoom (arquivos do stageCanvas com stageBox, na pasta de arquivos do roteiro): `none` sem seleção,
  // `click` com um clique no preenchimento e, opcional, `dbl` com o duplo clique (a diferença do clique só até 3 px dos traços). Cores '#rrggbb'; `fills` como o palco os pinta sem
  // seleção; `background` padrão '#ffffff'; `tolerance` padrão 2 (entre as duas capturas; contorno, fundo e miolo contam só pela cor exata); `changed` = [mínimo, máximo] de pixels mudados no clique. Falha o roteiro com cada problema de dotProblems e imprime as contagens.
  | { expectFillDots: { none: string; click: string; dbl?: string; stroke: string | null; fills: string[]; background?: string; tolerance?: number; changed?: [number, number] } }
  // O texto sobre o cinza nas capturas da vista (`screenshot` com `clip` ".stage-paint" e `pad` 0, "shot:<nome>"), cada uma com o cinza dela ('#rrggbb' ou token, lido na página na hora da
  // conferência): a vista não muda entre as capturas e a conferência. Cada caixa: `at` = [left, top, largura, altura] em coordenadas do documento (levadas a pixels pela caixa do palco
  // pintado e pela escala do zoom; floor em cima, ceil embaixo), `dx` = distância em unidades do documento até o mesmo campo no palco (sem `dx` só se conta o branco), `kind` 'glyphs' (só as
  // letras sobre o cinza) ou 'opaque' (o fundo do campo é do original). `tolerance` (padrão 3) é o teto do twinError. Falha o roteiro com cada frase de textBackdropProblems e imprime as contagens.
  | { expectTextBackdrop: { shots: [string, string][]; boxes: { name: string; at: [number, number, number, number]; dx?: number; kind: TextBackdropKind }[]; tolerance?: number } }
  // Troca tokens do :root ao vivo (document.documentElement.style.setProperty) e espera dois requestAnimationFrame. Falha o roteiro se um nome não começa com "--" ou não existe
  // no :root (getPropertyValue vazio antes da troca). Não repinta canvas: o roteiro faz o gesto que o redesenha (o canvas lê o token na hora do desenho, uiColor).
  | { cssVars: Record<string, string> }
  // Compara o arquivo `a` (o que o Flush gravou: PNG, JPEG ou SVG) com a referência `b` (PNG ou JPEG) pela página de compare, numa janela escondida; grava o composto
  // (referência | arquivo | diferenças) em `screenshot` e falha o roteiro se os tamanhos diferem, se há mais de `max` pixels (padrão 0) fora de `tolerance` (só miolo), de `all`
  // (todos) ou de `smooth` (só lisos), ou se a diferença média por canal passa de `maxMean`.
  | { compareImages: [string, string]; screenshot: string; tolerance?: number; all?: number; smooth?: number; max?: number; maxMean?: number; gifFrame?: number }
  // Toca o .swf que o Flush gravou (um arquivo de <pasta do roteiro>/files) no Ruffle numa janela de `size` px de conteúdo sobre `background` ('#rrggbb') e grava em `screenshot` a captura da página
  // depois do primeiro quadro (o mesmo desenho do Test Movie), para o `compareImages` contra o palco ou contra a captura do Export Image. Falha o roteiro se o Ruffle não desenha o primeiro quadro em 30 s.
  | { swfShot: string; size: [number, number]; background: string; screenshot: string }
  // A página do Export HTML Canvas numa janela à parte. `htmlCanvas`: o arquivo ("http:<nome>" serve a pasta files em http://127.0.0.1) ou "close". `size` = o tamanho
  // da área útil (px CSS), `dpr` = a densidade da tela (enableDeviceEmulation), `screenshot` grava a captura da página. Espera `CanvasPlayer.ready`.
  | { htmlCanvas: string; size?: [number, number]; dpr?: number; screenshot?: string; timeout?: number; files?: string; show?: boolean }
  // Abre `count` vezes a página `file` (de <pasta do roteiro>/files), uma janela nova à mostra, muda e com exigência de gesto por vez, sem gravador: espera de 0,3 a 0,4 s, manda a tecla `key`
  // (ou, com `auto`, abre sem gesto uma cópia com `auto` nos dados de som, como o Test Movie), olha por `look` ms e mede a abertura do som (soundCheck.ts, pageOpening). Grava cada uma em `report`,
  // imprime o resumo e falha o roteiro se o som ficou mais de `maxOff` ms fora em alguma ou se alguma não abriu.
  | { htmlCanvasOpenings: { file: string; count: number; key?: string; auto?: boolean; look: number; maxOff: number; report: string } }
  // Confere o layout da página aberta: a caixa do canvas (Fit to window = o palco inteiro com a proporção, centrado; senão 100%), o tamanho da tela de desenho = CSS × devicePixelRatio e o fundo do body = `background`.
  | { expectHtmlLayout: { fit: boolean; background: string; stage: [number, number] } }
  // O quadro da página (renderFrame) contra o do Export Image do documento da frente (sonda probeHtmlCanvas), quadro a quadro e em cada escala; falha se algum canal passa de `maxChannel`
  // (padrão 2) ou a média passa de `maxMean` (padrão 0,01). `report` (na pasta do roteiro) guarda a diferença por quadro; `side` grava (página | Export Image | diferença ×16) dos quadros pedidos.
  // `in: 'testMovie'` compara a página da janela (ou da aba) do Test Movie, que tem de ser uma apresentação, no lugar da aberta por `htmlCanvas`. `slides.captures` é a pasta (em files) com um PNG
  // por nome de slide, comparado com o canvas da página.
  | { htmlCanvasCompare: { scales: number[]; frames?: number[]; slides?: { ticks: number[]; captures?: string }; report: string; maxChannel?: number; maxMean?: number; side?: { frames: number[]; name: string }; dir: string; in?: 'page' | 'testMovie' } }
  // Uma apresentação aberta por `htmlCanvas` com `show: true` (a janela visível e com foco: o teclado de sendInputEvent e a tela cheia pedem foco): manda a tecla (`key`, no nome do Electron: Right, Left, Space, Home, End, Down, Enter,
  // Escape, F) ou o clique (`click`, num ponto do palco em px), espera o próximo desenho (a parada desenhada = a parada atual e ao menos um tique, no máximo 3 s) e confere o nome da tela parada (`expect`), o texto do canto
  // (`number`; null = a página não tem o canto) e a tela cheia (`fullscreen`); `screenshot` grava a captura da página. `in: 'testMovie'` age na página da janela (ou da aba) do Test Movie, que tem de ser uma
  // apresentação (a tecla e o clique vão a ela, sem abrir outra janela). `layout: 'fit'` confere, depois do desenho, que o canvas tem a proporção do palco e está centrado na área: um par de lados encosta e sobra o mesmo
  // dos dois lados do outro (±1 px).
  | { htmlSlide: { key?: string; click?: [number, number]; expect?: string; number?: string | null; fullscreen?: boolean; screenshot?: string; in?: 'page' | 'testMovie'; layout?: 'fit'; firstFrame?: number } }
  // O ponteiro de verdade (sendInputEvent) na página aberta, num ponto em px do palco: `expectOver` confere o Button sob ele, `down` aperta, `screenshot` captura, e `compare` confere o quadro da página com o do Export
  // Image com aquele Button no estado dado (a sonda monta o elemento por buttonStateElement).
  | { htmlCanvasPointer: { at: [number, number]; down?: boolean; release?: boolean; expectOver?: string | null; expectDown?: string | null; screenshot?: string; compare?: { layer: number; index: number; state: 'over' | 'down'; maxChannel?: number } } }
  // Rola a página aberta (window.scrollTo, em px CSS) e falha se ela não chegou lá (palco maior que a janela e sem Fit to window; com Fit o corpo não rola). O htmlCanvasPointer seguinte
  // acha o canvas pela caixa real na janela, então o ponteiro de verdade passa pela conta com rolagem da página.
  | { htmlScroll: [number, number] }
  // O GIF gravado (caminho em <roteiro>/files) e a referência lidos pelo readGif: falha se gifStructureDifferences não é vazio (boxTolerance padrão 2,
  // table padrão true) ou se algum gifFrameMeans passa de maxMean (sobre `background`, padrão o branco). Grava em `screenshot` o quadro composto `frame` (padrão 1, da linha
  // do tempo) dos dois lado a lado e, ao lado do gravado, <gravado>.f01.png: o quadro 1 composto dele (o compareImages confere que o Chromium lê o arquivo igual).
  // `structure: false` pula gifStructureDifferences e fica só com as médias por quadro e a captura (o exemplo do usuário tem outra paleta e outro número de quadros de propósito).
  | { compareGif: [string, string]; fps: number; frameCount: number; background?: string; maxMean?: number; boxTolerance?: number | null; table?: boolean; structure?: boolean; screenshot: string; frame?: number }
  // Falha se `document.querySelector(seletor)` acha algo (ex.: ".modal" depois de abrir um .fla: nenhum aviso).
  | { expectAbsent: string }
  // O vídeo gravado (caminho em <roteiro>/files) contra o documento `nfl` pela página de compare numa janela escondida (window.runVideoCompare).
  // Falha se o contêiner não é o de `format`, se o tamanho do arquivo e o do <video> não são os do videoMovieOf, se o número de quadros não é `frames` (ou fora de
  // `minFrames`..`maxFrames`), se o fps do arquivo não é `fps`, se a duração do arquivo ou do <video> difere de quadros / fps por mais de 1 ms, se o VideoDecoder não devolve
  // todos os quadros, se o primeiro não é chave ou se a média de algum quadro comparado passa de `maxMean`. Grava `screenshot` (o composto do quadro `frame`, padrão 1) e
  // <gravado>.fNNN.png (o quadro decodificado); imprime a média de cada quadro e a menor, a média e a maior.
  // `sound`: false = o arquivo não pode ter faixa de som; um objeto = decodifica o arquivo inteiro e compara com a mistura do documento até o último quadro do arquivo:
  // canais, comprimento (± 2 amostras), atraso (até `maxLag` amostras de 44,1 kHz) e erro RMS dividido pelo RMS da mistura (até `maxError`). Com `sync`, toca o arquivo
  // (ganho 0) e a hora em que o segundo som começa tem de estar a até `maxMs` da apresentação do quadro `frame`.
  | { compareVideo: string; nfl: string; format: 'mp4' | 'webm'; size: [number, number]; fps: number; frames?: number; minFrames?: number; maxFrames?: number; sample?: number[]; maxMean: number; screenshot: string; frame?: number; secondsPerSlide?: number; sound?: false | { channels: 1 | 2; maxError: number; maxLag: number; sync?: { frame: number; maxMs: number } } };

/** A ação compareGif (ver Action). */
async function compareGifAction(a: Extract<Action, { compareGif: [string, string] }>) {
  const [oursPath, refPath] = a.compareGif;
  try {
    const ours = readGif(new Uint8Array(await readFile(oursPath)));
    const refGif = readGif(new Uint8Array(await readFile(refPath)));
    const bg = a.background ?? '#ffffff';
    const diffs = a.structure === false ? [] : gifStructureDifferences(ours, refGif, { boxTolerance: a.boxTolerance === undefined ? 2 : a.boxTolerance, ...(a.table !== undefined ? { table: a.table } : {}) });
    const means = gifFrameMeans(ours, refGif, a.frameCount, a.fps, bg);
    const worst = Math.max(...means);
    const composed = [composeGifFrames(ours), composeGifFrames(refGif)];
    const shown = [ours, refGif].map((g, i) => overBackground(composed[i]![gifTimelineFrames(g, a.frameCount, a.fps)[(a.frame ?? 1) - 1] ?? 0]!, bg));
    // Lado a lado: a referência | o arquivo.
    const [l, r] = [shown[1]!, shown[0]!];
    const both = new Uint8Array(l.width * 2 * l.height * 4);
    for (let y = 0; y < l.height; y++) {
      both.set(l.data.subarray(y * l.width * 4, (y + 1) * l.width * 4), y * l.width * 8);
      both.set(r.data.subarray(y * r.width * 4, (y + 1) * r.width * 4), y * l.width * 8 + l.width * 4);
    }
    await mkdir(dirname(a.screenshot), { recursive: true });
    await writeAtomic(a.screenshot, pngOf({ width: l.width * 2, height: l.height, data: both }));
    await writeAtomic(`${oursPath}.f01.png`, pngOf(composed[0]![0]!));
    if (diffs.length) e2eFail(`compareGif: ${diffs.join('; ')}`);
    if (a.maxMean !== undefined && worst > a.maxMean) e2eFail(`compareGif: diferença média ${worst.toFixed(3)} num quadro (máximo ${a.maxMean})`);
    console.log(`compareGif ${oursPath}: ${ours.frames.length} quadros, média por quadro até ${worst.toFixed(3)}`);
  } catch (err) {
    e2eFail(`compareGif: ${(err as Error).message}`);
  }
}

/** A ação compareVideo (ver Action). */
async function compareVideoAction(a: Extract<Action, { compareVideo: string }>) {
  // Tocar o arquivo pede quadros apresentados: numa janela só escondida o requestVideoFrameCallback quase não dispara.
  const played = a.sound && a.sound.sync ? { offscreen: true, autoplayPolicy: 'no-user-gesture-required' as const, backgroundThrottling: false } : {};
  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true, ...played } });
  try {
    const bytes = await readFile(a.compareVideo);
    await loadPage(win, 'compare');
    const frame = a.frame ?? 1;
    const input = { video: bytes.toString('base64'), nfl: await readFile(a.nfl, 'utf8'), nflName: a.nfl, format: a.format, size: a.size, sample: a.sample ?? null, frame, ...(a.secondsPerSlide !== undefined ? { secondsPerSlide: a.secondsPerSlide } : {}), ...(a.sound ? { sound: a.sound } : {}) };
    const r = await win.webContents.executeJavaScript(`window.runVideoCompare(${JSON.stringify(input)})`);
    await mkdir(dirname(a.screenshot), { recursive: true });
    await writeAtomic(a.screenshot, Buffer.from(r.composite.split(',')[1], 'base64'));
    await writeAtomic(`${a.compareVideo}.f${String(frame).padStart(3, '0')}.png`, Buffer.from(r.framePng.split(',')[1], 'base64'));
    const n = r.info.frames as number;
    const expected = n / a.fps;
    const fails: string[] = [];
    if (r.info.container !== a.format) fails.push(`contêiner ${r.info.container}, esperado ${a.format}`);
    if (r.info.width !== r.movie.width || r.info.height !== r.movie.height) fails.push(`arquivo ${r.info.width}x${r.info.height}, esperado ${r.movie.width}x${r.movie.height}`);
    if ('error' in r.media) fails.push(`o <video> do Chromium: ${r.media.error}`);
    else {
      if (r.media.width !== r.movie.width || r.media.height !== r.movie.height) fails.push(`o <video> vê ${r.media.width}x${r.media.height}, esperado ${r.movie.width}x${r.movie.height}`);
      // Com som, o <video> dá a duração da faixa mais longa, que passa da imagem por até um pacote de áudio.
      if (Math.abs(r.media.duration - expected) > (r.info.sound ? 0.03 : 0.001)) fails.push(`o <video> dá ${r.media.duration} s, esperado ${expected} s`);
    }
    if (a.frames !== undefined && n !== a.frames) fails.push(`${n} quadros, esperado ${a.frames}`);
    if (a.minFrames !== undefined && n < a.minFrames) fails.push(`${n} quadros, no mínimo ${a.minFrames}`);
    if (a.maxFrames !== undefined && n > a.maxFrames) fails.push(`${n} quadros, no máximo ${a.maxFrames}`);
    if (Math.abs(r.info.fps - a.fps) > 0.001) fails.push(`fps ${r.info.fps}, esperado ${a.fps}`);
    if (Math.abs(r.info.durationSeconds - expected) > 0.001) fails.push(`duração ${r.info.durationSeconds} s, esperado ${expected} s`);
    if (r.decoded !== n) fails.push(`o VideoDecoder devolveu ${r.decoded} de ${n} quadros`);
    if (r.info.keyFrames[0] !== 0) fails.push('o primeiro quadro não é chave');
    if (a.sound === false && r.info.sound) fails.push('o arquivo tem faixa de som');
    if (a.sound) {
      const h = r.heard;
      if (!h) fails.push('o arquivo não tem faixa de som');
      else {
        console.log(`compareVideo ${a.compareVideo}: som ${h.channels} canal(is), ${h.length} amostras (mistura ${h.expected}), atraso ${h.lag}, erro ${h.error.toFixed(4)}${h.syncMs === null ? '' : `, sincronia ${h.syncMs.toFixed(1)} ms`}`);
        if (h.channels !== a.sound.channels) fails.push(`${h.channels} canais, esperado ${a.sound.channels}`);
        if (Math.abs(h.length - h.expected) > 2) fails.push(`som com ${h.length} amostras, esperado ${h.expected}`);
        if (Math.abs(h.lag) > a.sound.maxLag) fails.push(`som atrasado ${h.lag} amostras`);
        if (h.error > a.sound.maxError) fails.push(`erro do som ${h.error.toFixed(4)} (máximo ${a.sound.maxError})`);
        if (a.sound.sync && Math.abs(h.syncMs) > a.sound.sync.maxMs) fails.push(`som a ${h.syncMs.toFixed(1)} ms do quadro ${a.sound.sync.frame}`);
      }
    }
    const means = (r.means as (number | null)[]).filter((m): m is number => m !== null);
    if (means.length === 0) fails.push('nenhum quadro foi comparado');
    const worst = Math.max(...means);
    if (worst > a.maxMean) fails.push(`diferença média ${worst.toFixed(3)} num quadro (máximo ${a.maxMean})`);
    console.log(`compareVideo ${a.compareVideo}: ${r.info.container} ${r.info.width}x${r.info.height}, ${n} quadros a ${r.info.fps} fps (${r.info.durationSeconds.toFixed(4)} s), média por quadro: ${means.map((m) => m.toFixed(2)).join(' ')}; menor ${Math.min(...means).toFixed(3)}, média ${(means.reduce((x, y) => x + y, 0) / means.length).toFixed(3)}, maior ${worst.toFixed(3)}`);
    if (fails.length) e2eFail(`compareVideo: ${fails.join('; ')}`);
  } catch (err) {
    e2eFail(`compareVideo: ${(err as Error).message}`);
  } finally {
    win.destroy();
  }
}

/** A ação launch (ver Action). */
async function launchAction(a: Extract<Action, { launch: string[] }>) {
  const env = { ...process.env };
  delete env.FLUSH_ACTIONS;
  delete env.FLUSH_SCREENSHOT;
  delete env.ELECTRON_RUN_AS_NODE;
  const before = secondInstances;
  const windows = BrowserWindow.getAllWindows().length;
  const args = [...(process.defaultApp ? [app.getAppPath()] : []), ...a.launch];
  const code = await new Promise<number | null>((done) => {
    const child = spawn(process.execPath, args, { env, stdio: 'ignore', cwd: process.cwd(), windowsHide: true });
    const timer = setTimeout(() => {
      child.kill();
      done(null);
    }, a.timeout ?? 15000);
    child.on('exit', (c) => {
      clearTimeout(timer);
      done(c);
    });
    child.on('error', () => {
      clearTimeout(timer);
      done(null);
    });
  });
  if (code !== 0) e2eFail(`launch: o processo novo não saiu com 0 (${code === null ? 'não saiu a tempo' : code})`);
  // O second-instance chega por um canal do sistema: pode vir um instante depois do exit.
  for (let i = 0; i < 20 && secondInstances === before; i++) await new Promise((r) => setTimeout(r, 100));
  if (secondInstances === before) e2eFail('launch: o second-instance não chegou');
  if (BrowserWindow.getAllWindows().length !== windows) e2eFail('launch: apareceu outra janela');
  // Dá tempo de o renderer ler o arquivo e trocar o documento antes da próxima ação.
  await new Promise((r) => setTimeout(r, 600));
}

/** A ação cli (ver Action). */
async function cliAction(a: Extract<Action, { cli: string[] }>) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('FLUSH_HONOR_')) delete env[key];
  for (const key of ['FLUSH_ACTIONS', 'FLUSH_SCREENSHOT', 'FLUSH_PROBE', 'ELECTRON_RUN_AS_NODE']) delete env[key];
  if (a.probeFile) {
    await rm(a.probeFile, { force: true });
    env.FLUSH_CLI_PROBE = a.probeFile;
  }
  const before = secondInstances;
  const windows = BrowserWindow.getAllWindows().length;
  const args = [...(process.defaultApp ? [app.getAppPath()] : []), ...a.cli];
  const ran = await new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'], cwd: a.cwd ?? process.cwd(), windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    const timer = setTimeout(() => {
      child.kill();
      done({ code: null, stdout, stderr });
    }, a.timeout ?? 120000);
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ code, stdout, stderr });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      done({ code: null, stdout, stderr: stderr + String(err) });
    });
  });
  if (a.log) {
    await mkdir(dirname(a.log), { recursive: true });
    await writeAtomic(a.log, `código: ${ran.code}\nargumentos: ${JSON.stringify(a.cli)}\n--- stdout ---\n${ran.stdout}\n--- stderr ---\n${ran.stderr}\n`);
  }
  const fails: string[] = [];
  const want = a.code ?? 0;
  if (ran.code !== want) fails.push(`saiu com ${ran.code === null ? 'nada (não saiu a tempo)' : ran.code}, esperado ${want}`);
  const lines = ran.stdout.split(/\r?\n/);
  const same = (x: string, y: string) => (process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y);
  if (a.stdoutLine !== undefined && !lines.some((l) => same(l, a.stdoutLine!))) fails.push(`o stdout não tem a linha "${a.stdoutLine}" (${JSON.stringify(ran.stdout)})`);
  for (const text of a.stdout ?? []) if (!ran.stdout.includes(text)) fails.push(`o stdout não tem "${text}"`);
  for (const text of a.stderr ?? []) if (!ran.stderr.includes(text)) fails.push(`o stderr não tem "${text}" (${JSON.stringify(ran.stderr)})`);
  for (const text of a.stderrLacks ?? []) if (ran.stderr.includes(text)) fails.push(`o stderr tem "${text}"`);
  if (a.probe) {
    let probe: Record<string, unknown> = {};
    try {
      probe = JSON.parse(readFileSync(a.probeFile ?? '', 'utf8')) as Record<string, unknown>;
    } catch {
      fails.push('a sonda não foi gravada');
    }
    for (const [key, value] of Object.entries(a.probe)) if (JSON.stringify(probe[key]) !== JSON.stringify(value)) fails.push(`sonda ${key} = ${JSON.stringify(probe[key])}, esperado ${JSON.stringify(value)}`);
  }
  // O second-instance (se viesse) chega por um canal do sistema, um instante depois da saída.
  await new Promise((r) => setTimeout(r, 300));
  if (secondInstances !== before) fails.push('o second-instance chegou: o processo da linha de comando pediu a trava');
  if (BrowserWindow.getAllWindows().length !== windows) fails.push('apareceu outra janela neste processo');
  if (fails.length) e2eFail(`cli ${JSON.stringify(a.cli)}: ${fails.join('; ')}`);
}

/** Os pedidos de cópia forçada esperando o renderer (recovery:now-done), por id. */
const recoveryNowWaiting = new Map<number, (r: RecoveryNowResult) => void>();
let recoveryNowSeq = 0;
/** Manda o renderer copiar já todo documento com asterisco e espera o resultado (null = não respondeu em 30 s). */
function recoveryNowRequest(wc: WebContents): Promise<RecoveryNowResult | null> {
  const id = ++recoveryNowSeq;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      recoveryNowWaiting.delete(id);
      resolve(null);
    }, 30000);
    recoveryNowWaiting.set(id, (r) => {
      clearTimeout(timer);
      resolve(r);
    });
    wc.send('recovery:now', id);
  });
}

/** Os clientes em segundo plano (mcpClient com background), pelo nome do passo: o que o mcpClientWait espera. */
const mcpBackground = new Map<string, Promise<{ code: number | null; stderr: string }>>();

/** A ação mcpClient (ver Action): o cliente de teste roda no Node do próprio Electron (ELECTRON_RUN_AS_NODE). */
async function mcpClientAction(a: Extract<Action, { mcpClient: string }>) {
  const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  delete env.FLUSH_ACTIONS;
  delete env.FLUSH_SCREENSHOT;
  env.FLUSH_MCP_EXPECT = JSON.stringify(mcpExpectation(app.getVersion()));
  // `layer` (mid-edit e mid-drag): o índice da camada em que o retângulo do MCP entra (FLUSH_MCP_LAYER); sem ele, a atual.
  if (a.layer !== undefined) env.FLUSH_MCP_LAYER = String(a.layer);
  else delete env.FLUSH_MCP_LAYER;
  // O sufixo dos arquivos dos passos worker-* e bench-export.
  if (a.tag !== undefined) env.FLUSH_MCP_TAG = a.tag;
  else delete env.FLUSH_MCP_TAG;
  const script = join(app.getAppPath(), 'tools', 'mcp-client.mjs');
  const url = `http://127.0.0.1:${a.port}/mcp`;
  let stderr = '';
  const running = new Promise<{ code: number | null; stderr: string }>((finish) => {
    const done = (code: number | null) => finish({ code, stderr });
    const child = spawn(process.execPath, [script, url, a.out, a.mcpClient], { env, stdio: ['ignore', 'inherit', 'pipe'], cwd: app.getAppPath(), windowsHide: true });
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    const timer = setTimeout(() => {
      child.kill();
      done(null);
    }, a.timeout ?? (a.background ? 600000 : 90000));
    child.on('exit', (c) => {
      clearTimeout(timer);
      done(c);
    });
    child.on('error', (err) => {
      stderr += err.message;
      clearTimeout(timer);
      done(null);
    });
  });
  if (a.background) {
    mcpBackground.set(a.mcpClient, running);
    return;
  }
  const { code } = await running;
  if (code !== 0) e2eFail(`mcpClient ${a.mcpClient}: ${code === null ? 'não terminou a tempo' : `saiu com ${code}`}: ${stderr.slice(-1500)}`);
}

/** A ação mcpClientWait: espera o cliente em segundo plano do passo e falha se saiu com código ≠ 0 ou não terminou em `timeout` ms (padrão 600000). */
async function mcpClientWaitAction(step: string, timeout = 600000) {
  const running = mcpBackground.get(step);
  if (!running) return e2eFail(`mcpClientWait: nenhum cliente em segundo plano chamado "${step}"`);
  mcpBackground.delete(step);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>((r) => (timer = setTimeout(() => r('late'), timeout)));
  const result = await Promise.race([running, late]);
  clearTimeout(timer);
  if (result === 'late') return e2eFail(`mcpClientWait: "${step}" não terminou em ${timeout} ms`);
  if (result.code !== 0) e2eFail(`mcpClientWait ${step}: ${result.code === null ? 'não terminou a tempo' : `saiu com ${result.code}`}: ${result.stderr.slice(-1500)}`);
}

/** Roda `script` na página; sem window.probeDrawCache (página sem `?e2e`) falha o roteiro com mensagem clara e devolve null. */
async function drawCacheProbeAction(wc: WebContents, script: string, name: string): Promise<unknown> {
  const has = await wc.executeJavaScript('!!window.probeDrawCache');
  if (!has) {
    e2eFail(`${name}: a página não tem window.probeDrawCache (só existe em modo e2e, com ?e2e na URL)`);
    return null;
  }
  return wc.executeJavaScript(script);
}

/** As ações dos vídeos embutidos (ver Action), pela sonda window.probeVideo. */
async function videoProbeAction(wc: WebContents, a: Extract<Action, { videoHold: boolean } | { videoReset: true } | { videoFail: readonly [string, number] } | { videoBudget: number } | { waitVideo: true } | { expectVideo: object }>) {
  const run = async (script: string): Promise<unknown> => {
    if (!(await wc.executeJavaScript('!!window.probeVideo'))) {
      e2eFail('vídeo: a página não tem window.probeVideo (só existe em modo e2e, com ?e2e na URL)');
      return null;
    }
    return wc.executeJavaScript(script);
  };
  const stats = async () => (await run('window.probeVideo.stats()')) as { stale: number; bytes: number; pending: number; decodes: number } | null;
  if ('videoHold' in a) await run(`window.probeVideo.hold(${a.videoHold ? 'true' : 'false'})`);
  else if ('videoReset' in a) await run('window.probeVideo.reset()');
  else if ('videoFail' in a) await run(`window.probeVideo.fail(${JSON.stringify(a.videoFail[0])}, ${Number(a.videoFail[1])})`);
  else if ('videoBudget' in a) await run(`window.probeVideo.budget(${Number(a.videoBudget)})`);
  else if ('waitVideo' in a) {
    const until = Date.now() + 30000;
    for (;;) {
      await sleep(100);
      const got = await stats();
      if (!got || got.pending === 0) return;
      if (Date.now() > until) return e2eFail(`waitVideo: ${got.pending} quadro(s) ainda pedidos depois de 30 s`);
    }
  } else {
    const got = await stats();
    if (!got) return;
    const { maxStale, maxBytes, maxDecodes } = a.expectVideo as { maxStale?: number; maxBytes?: number; maxDecodes?: number };
    if (maxStale !== undefined && got.stale > maxStale) e2eFail(`expectVideo: ${got.stale} desenho(s) sem o quadro certo, máximo ${maxStale}`);
    if (maxBytes !== undefined && got.bytes > maxBytes) e2eFail(`expectVideo: ${got.bytes} bytes guardados, máximo ${maxBytes}`);
    if (maxDecodes !== undefined && got.decodes > maxDecodes) e2eFail(`expectVideo: ${got.decodes} imagem(ns) decodificada(s), máximo ${maxDecodes}`);
    console.log(`expectVideo: ${JSON.stringify(got)}`);
  }
}

/** Roda `script` na página; sem window.probeUndoCeiling (página sem `?e2e`) falha o roteiro com mensagem clara e devolve null. */
async function undoCeilingProbeAction(wc: WebContents, script: string, name: string): Promise<unknown> {
  const has = await wc.executeJavaScript('!!window.probeUndoCeiling');
  if (!has) {
    e2eFail(`${name}: a página não tem window.probeUndoCeiling (só existe em modo e2e, com ?e2e na URL)`);
    return null;
  }
  return wc.executeJavaScript(script);
}

/** Roda `script` na página; sem window.probeStagePaint (página sem `?e2e`) falha o roteiro com mensagem clara e devolve null. */
async function stagePaintProbeAction(wc: WebContents, script: string, name: string): Promise<unknown> {
  const has = await wc.executeJavaScript('!!window.probeStagePaint');
  if (!has) {
    e2eFail(`${name}: a página não tem window.probeStagePaint (só existe em modo e2e, com ?e2e na URL)`);
    return null;
  }
  return wc.executeJavaScript(script);
}

/** Roda `script` na página; sem window.probeFrameCache (página sem `?e2e`) falha o roteiro com mensagem clara e devolve null. */
async function frameCacheProbeAction(wc: WebContents, script: string, name: string): Promise<unknown> {
  const has = await wc.executeJavaScript('!!window.probeFrameCache');
  if (!has) {
    e2eFail(`${name}: a página não tem window.probeFrameCache (só existe em modo e2e, com ?e2e na URL)`);
    return null;
  }
  return wc.executeJavaScript(script);
}

/** Quantas exportações a sonda tinha registrado no perfBegin de cada fase (o exportSpan do perfEnd soma as seguintes). */
const exportRunsAtBegin = new Map<string, number>();

/** Os valores que o noteAttribute guardou, por nome. */
const attributeNotes = new Map<string, number>();

/** Roda `script` na página; sem window.probeExport (página sem `?e2e`) falha o roteiro com mensagem clara e devolve null. */
async function exportProbeAction(wc: WebContents, script: string, name: string): Promise<unknown> {
  const has = await wc.executeJavaScript('!!window.probeExport');
  if (!has) {
    e2eFail(`${name}: a página não tem window.probeExport (só existe em modo e2e, com ?e2e na URL)`);
    return null;
  }
  return wc.executeJavaScript(script);
}

interface ExportProbeRead {
  runs: { path: string; kind: string; origin: 'ui' | 'mcp'; frames: number; complete: boolean; bytes: number; frameHashes: string[]; marks?: Record<string, number>; videoDecodes?: number }[];
  workersStarted: number;
  workersTerminated: number;
  workersAlive: number;
  windows: string[];
}

/** A ação expectExport (ver Action). */
async function expectExportAction(wc: WebContents, want: Extract<Action, { expectExport: unknown }>['expectExport']): Promise<void> {
  const deadline = Date.now() + (want.timeout ?? 10_000);
  let got: ExportProbeRead | null = null;
  for (;;) {
    got = (await exportProbeAction(wc, 'window.probeExport.stats()', 'expectExport')) as ExportProbeRead | null;
    if (!got) return;
    if (got.runs.length >= (want.runs ?? 1) && (want.workersAlive === undefined || got.workersAlive === want.workersAlive)) break;
    if (Date.now() > deadline) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const last = got.runs.at(-1);
  const summary = `${got.runs.length} exportação(ões); última: ${last ? `${last.kind} (${last.origin}) pelo ${last.path}, ${last.frames} quadros, completa ${last.complete}, ${last.bytes} bytes, ${last.frameHashes.length} hashes` : 'nenhuma'}; Workers: ${got.workersStarted} criados, ${got.workersTerminated} terminados, ${got.workersAlive} vivos; janelas de progresso: ${got.windows.length ? got.windows.map((w) => `"${w}"`).join(', ') : 'nenhuma'}${last?.videoDecodes === undefined ? '' : `; ${last.videoDecodes} imagens de vídeo decodificadas`}`;
  console.log(`expectExport: ${summary}`);
  // Os instantes da última exportação, em ms desde o começo dela (o custo fixo do Worker).
  const t0 = last?.marks?.start;
  if (last?.marks && t0 !== undefined) {
    console.log(`expectExport marcas (ms): ${Object.entries(last.marks).filter(([name]) => name !== 'start').map(([name, at]) => `${name} ${Math.round(at - t0)}`).join(', ')}`);
  }
  // As janelas de progresso valem também sem exportação registrada (o aviso de tamanho do Export Image não abre nenhuma).
  if (want.windows !== undefined && got.windows.length !== want.windows) e2eFail(`expectExport: ${got.windows.length} janela(s) de progresso abriram, esperado ${want.windows} (${summary})`);
  if (want.window !== undefined && got.windows.at(-1) !== want.window) e2eFail(`expectExport: a última janela de progresso foi "${got.windows.at(-1) ?? 'nenhuma'}", esperado "${want.window}" (${summary})`);
  if (!last) return e2eFail(`expectExport: nenhuma exportação registrada (${summary})`);
  if (want.origin !== undefined && last.origin !== want.origin) e2eFail(`expectExport: a origem foi ${last.origin}, esperado ${want.origin} (${summary})`);
  if (want.kind !== undefined && last.kind !== want.kind) e2eFail(`expectExport: o tipo foi ${last.kind}, esperado ${want.kind} (${summary})`);
  if (want.queued !== undefined) {
    const before = got.runs.at(-2);
    const begun = last.marks?.begun;
    const finished = before?.marks?.done;
    if (begun === undefined || finished === undefined) e2eFail(`expectExport: queued pede a vez (marks.begun) da última e o fim (marks.done) da penúltima (${summary})`);
    else if ((begun >= finished) !== want.queued) e2eFail(`expectExport: a última começou ${Math.round(begun - finished)} ms depois do fim da penúltima, esperado queued ${want.queued} (${summary})`);
  }
  if (want.workerSpawned !== undefined && (last.marks?.spawned !== undefined) !== want.workerSpawned) e2eFail(`expectExport: a última ${last.marks?.spawned !== undefined ? 'criou' : 'não criou'} o Worker, esperado workerSpawned ${want.workerSpawned} (${summary})`);
  if (want.path !== undefined && last.path !== want.path) e2eFail(`expectExport: o caminho foi ${last.path}, esperado ${want.path} (${summary})`);
  if (want.complete !== undefined && last.complete !== want.complete) e2eFail(`expectExport: completa é ${last.complete}, esperado ${want.complete} (${summary})`);
  if (want.frames !== undefined) {
    const [lo, hi] = Array.isArray(want.frames) ? want.frames : [want.frames, want.frames];
    if (!(last.frames >= lo && last.frames <= hi)) e2eFail(`expectExport: ${last.frames} quadros, esperado ${Array.isArray(want.frames) ? `de ${lo} a ${hi}` : lo} (${summary})`);
  }
  if (want.videoDecodes !== undefined) {
    const [lo, hi] = Array.isArray(want.videoDecodes) ? want.videoDecodes : [want.videoDecodes, want.videoDecodes];
    const n = last.videoDecodes;
    if (n === undefined || n < lo || n > hi) e2eFail(`expectExport: ${n ?? 'nenhuma'} imagem(ns) de vídeo decodificada(s), esperado de ${lo} a ${hi} (${summary})`);
  }
  if (want.workersAlive !== undefined && got.workersAlive !== want.workersAlive) e2eFail(`expectExport: ${got.workersAlive} Workers vivos, esperado ${want.workersAlive} (${summary})`);
  if (want.sameFramesAs !== undefined) {
    const other = got.runs.at(want.sameFramesAs);
    if (!other) e2eFail(`expectExport: sameFramesAs ${want.sameFramesAs}: não há essa exportação (${summary})`);
    else if (last.frameHashes.length === 0) e2eFail(`expectExport: sameFramesAs: a última exportação não guardou hashes de quadro (${summary})`);
    else if (other.frameHashes.length !== last.frameHashes.length) e2eFail(`expectExport: sameFramesAs: ${last.frameHashes.length} quadros contra ${other.frameHashes.length} (${summary})`);
    else {
      const at = last.frameHashes.findIndex((h, i) => h !== other.frameHashes[i]);
      if (at >= 0) e2eFail(`expectExport: sameFramesAs: o quadro ${at + 1} difere (${last.frameHashes[at]} contra ${other.frameHashes[at]}; ${other.path} contra ${last.path})`);
    }
  }
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length === 0 ? NaN : s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

const TWO_FRAMES = 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))';

/** A ação expectSameBytes. */
async function expectSameBytesAction([first, second]: [string, string]) {
  const [a, b] = await Promise.all([readFile(first).catch(() => null), readFile(second).catch(() => null)]);
  if (!a || !b) return e2eFail(`expectSameBytes: ${!a ? first : second} não existe`);
  if (a.length !== b.length) return e2eFail(`expectSameBytes: ${basename(first)} tem ${a.length} bytes e ${basename(second)} tem ${b.length}`);
  const at = a.findIndex((v, i) => v !== b[i]);
  if (at >= 0) e2eFail(`expectSameBytes: ${basename(first)} e ${basename(second)} diferem no byte ${at} (${a[at]} contra ${b[at]})`);
}

/** A ação holdPort. */
async function holdPortAction(port: number) {
  await new Promise<void>((done) => {
    const held = createNetServer();
    held.on('error', (err) => {
      e2eFail(`holdPort ${port}: ${err.message}`);
      done();
    });
    held.listen(port, '127.0.0.1', () => {
      held.unref();
      heldPorts.push(held);
      done();
    });
  });
}

/** A ação expectPort. */
async function expectPortAction(port: number, listening: boolean) {
  const probe = () =>
    new Promise<boolean>((done) => {
      const socket = netConnect({ host: '127.0.0.1', port });
      socket.setTimeout(1000);
      socket.on('connect', () => {
        socket.destroy();
        done(true);
      });
      socket.on('error', () => done(false));
      socket.on('timeout', () => {
        socket.destroy();
        done(false);
      });
    });
  const until = Date.now() + 3000;
  let got = await probe();
  while (got !== listening && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 100));
    got = await probe();
  }
  if (got !== listening) e2eFail(`expectPort ${port}: ${got ? 'há alguém ouvindo' : 'ninguém ouvindo'}, esperado ${listening ? 'ouvindo' : 'fechada'}`);
}


// ---- a página do Export HTML Canvas no roteiro e2e ----

/** A janela da página aberta por `htmlCanvas` (uma de cada vez). */
let htmlPage: BrowserWindow | null = null;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A página das ações `htmlSlide` e `htmlCanvasCompare`: a aberta por `htmlCanvas` ou a da janela (ou da aba) do Test Movie, que tem de ser uma apresentação. `win` é a janela que a contém (a principal, na aba).
 * null (e o roteiro falha) se não há.
 */
function htmlSlidesTarget(where: 'page' | 'testMovie' = 'page'): { wc: WebContents; win: BrowserWindow } | null {
  if (where === 'testMovie') {
    const entry = testMovie;
    if (!entry || entry.contents.isDestroyed() || entry.slidesId === null) {
      e2eFail('a janela do Test Movie não está aberta numa apresentação (Ctrl+Enter numa apresentação antes)');
      return null;
    }
    const win = entry.win ?? mainWindow;
    return win && !win.isDestroyed() ? { wc: entry.contents, win } : null;
  }
  if (!htmlPage || htmlPage.isDestroyed()) {
    e2eFail('a página do Export HTML Canvas não está aberta (htmlCanvas antes)');
    return null;
  }
  return { wc: htmlPage.webContents, win: htmlPage };
}

/** O resultado de `executeJavaScript` na página aberta (ou na do Test Movie, com `where`); falha o roteiro (e devolve null) se não há página. */
async function onHtmlPage<T>(code: string, where: 'page' | 'testMovie' = 'page'): Promise<T | null> {
  const target = htmlSlidesTarget(where);
  return target ? ((await target.wc.executeJavaScript(code)) as T) : null;
}

/**
 * Uma janela nova para a página exportada `file` ("http:<caminho>" serve a pasta `files` em http://127.0.0.1), muda, com os `scripts` antes do código da página. `gesture`: a saída de som só abre
 * depois de um gesto, como num navegador (o padrão do Electron não tem a exigência).
 */
async function openPageWindow(file: string, o: { size: [number, number]; show?: boolean; gesture: boolean; scripts: readonly string[]; files?: string; ready: (win: BrowserWindow) => void }): Promise<BrowserWindow> {
  const [width, height] = o.size;
  const win = new BrowserWindow({ show: false, useContentSize: true, width, height, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, autoplayPolicy: o.gesture ? 'document-user-activation-required' : 'no-user-gesture-required' } });
  o.ready(win);
  // A janela muda para nada sair no alto-falante: a gravação é tirada antes da saída.
  win.webContents.setAudioMuted(true);
  await win.loadURL('about:blank');
  win.webContents.debugger.attach();
  await win.webContents.debugger.sendCommand('Page.enable');
  for (const source of o.scripts) await win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source });
  if (o.show) {
    win.show();
    win.focus();
  }
  if (file.startsWith('http:')) {
    const { port } = await htmlServer(o.files ?? dirname(file.slice(5)));
    await win.loadURL(`http://127.0.0.1:${port}/${encodeURIComponent(file.slice(5).split(/[\\/]/).pop()!)}`);
  } else await win.loadFile(file);
  return win;
}

/** Espera `CanvasPlayer.ready`. */
async function pageReady(win: BrowserWindow, timeout: number): Promise<void> {
  const limit = Date.now() + timeout;
  for (;;) {
    const status = (await win.webContents.executeJavaScript('window.CanvasPlayer ? (window.CanvasPlayer.ready ? "ready" : "error:" + window.CanvasPlayer.error) : "wait"')) as string;
    if (status === 'ready') return;
    if (status.startsWith('error:')) throw new Error(`a página não abriu o filme: ${status.slice(6)}`);
    if (Date.now() > limit) throw new Error('CanvasPlayer.ready não veio no prazo');
    await sleep(50);
  }
}

async function htmlCanvasAction(a: Extract<Action, { htmlCanvas: string }>) {
  if (htmlPage && !htmlPage.isDestroyed()) htmlPage.destroy();
  htmlPage = null;
  if (a.htmlCanvas === 'close') return;
  const [w, h] = a.size ?? [800, 600];
  try {
    // O contador entra antes do código da página.
    const win = await openPageWindow(a.htmlCanvas, { size: [w, h], show: a.show, gesture: true, scripts: [PAGE_CONTEXT_COUNTER], files: a.files, ready: (created) => (htmlPage = created) });
    if (a.dpr !== undefined) {
      win.webContents.enableDeviceEmulation({ screenPosition: 'desktop', screenSize: { width: w, height: h }, viewPosition: { x: 0, y: 0 }, deviceScaleFactor: a.dpr, viewSize: { width: w, height: h }, scale: 1 });
      await win.webContents.executeJavaScript("window.dispatchEvent(new Event('resize'))");
    }
    await pageReady(win, a.timeout ?? 30000);
    await sleep(150);
    console.log(`htmlCanvas ${a.htmlCanvas}: pronta, ${await win.webContents.executeJavaScript('JSON.stringify(window.CanvasPlayer.layout())')}`);
    if (a.screenshot) {
      const image = await win.webContents.capturePage();
      if (image.isEmpty()) throw new Error('a captura da página veio vazia');
      await mkdir(dirname(a.screenshot), { recursive: true });
      await writeAtomic(a.screenshot, image.toPNG());
    }
  } catch (err) {
    e2eFail(`htmlCanvas: ${(err as Error).message}`);
  }
}

/** A cópia da página que abre a saída de som sem esperar um gesto, como a do Test Movie. */
async function autoSoundCopy(file: string): Promise<string> {
  const html = await readFile(file, 'utf8');
  const data = new RegExp(`(<script type="application/json" id="${HTML_MOVIE_SCRIPT_ID}">)(.*?)(</script>)`, 's');
  if (!data.test(html)) throw new Error(`${file} não tem os dados do filme`);
  const copy = file.replace(/\.html$/, '-auto.html');
  await writeAtomic(
    copy,
    html.replace(data, (_, open: string, json: string, close: string) => {
      const movie = JSON.parse(json) as { sound?: { auto?: true } };
      if (!movie.sound) throw new Error(`${file} não tem som`);
      movie.sound.auto = true;
      return `${open}${scriptSafeJson(movie)}${close}`;
    }),
  );
  return copy;
}

async function htmlCanvasOpeningsAction(main: WebContents, a: Extract<Action, { htmlCanvasOpenings: unknown }>['htmlCanvasOpenings']) {
  const file = a.auto ? await autoSoundCopy(a.file) : a.file;
  const openings: (PageOpening | null)[] = [];
  for (let n = 0; n < a.count; n++) {
    let win: BrowserWindow | null = null;
    try {
      win = await openPageWindow(file, { size: [800, 600], show: true, gesture: !a.auto, scripts: [PAGE_OPENING_LOG], ready: (created) => (win = created) });
      await pageReady(win, 30000);
      if (!a.auto) {
        // Uma espera sorteada: o gesto cai em pontos diferentes do passo da saída.
        await sleep(300 + Math.random() * 100);
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: a.key ?? 'A' });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: a.key ?? 'A' });
      }
      await sleep(a.look);
      const log = (await win.webContents.executeJavaScript('window.__nfOpening')) as { key: number | null; created: number | null; turns: OpeningTurn[] };
      const gesture = a.auto ? log.created : log.key;
      openings.push(gesture === null ? null : pageOpening(gesture, log.turns));
    } catch (err) {
      e2eFail(`htmlCanvasOpenings: ${(err as Error).message}`);
      return;
    } finally {
      win?.destroy();
    }
  }
  await mkdir(dirname(a.report), { recursive: true });
  await writeAtomic(a.report, JSON.stringify(openings, null, 1));
  const measured = openings.filter((o): o is PageOpening => o !== null);
  const failed = openings.length - measured.length;
  if (failed > 0 && (await noSoundOutput(main))) throw new E2eSkip('sem saída de som');
  if (failed > 0) e2eFail(`htmlCanvasOpenings: ${failed} abertura(s) sem som aberto ou sem leitura firme`);
  if (measured.length === 0) return;
  const sorted = (values: number[]) => values.sort((x, y) => x - y);
  const at = (values: readonly number[], share: number) => values[Math.min(values.length - 1, Math.floor(values.length * share))]!;
  const off = sorted(measured.map((o) => o.off));
  const wait = sorted(measured.map((o) => o.wait));
  const out = off.filter((v) => Math.abs(v) > a.maxOff).length;
  console.log(
    `htmlCanvasOpenings: ${openings.length} aberturas: fora mín/p50/máx ${[off[0]!, at(off, 0.5), at(off, 1)].map((v) => v.toFixed(2)).join('/')} ms; ${out} acima de ${a.maxOff} ms; ` +
      `gesto ao som mín/p50/p95/máx ${[wait[0]!, at(wait, 0.5), at(wait, 0.95), at(wait, 1)].map((v) => v.toFixed(0)).join('/')} ms; ${measured.reduce((n, o) => n + o.redone, 0)} refeitas`,
  );
  if (out > 0) e2eFail(`htmlCanvasOpenings: ${out} abertura(s) com o som mais de ${a.maxOff} ms fora`);
}

/** O layout da página contra a regra: a caixa do canvas, a tela de desenho em px do dispositivo e o fundo do corpo. */
async function expectHtmlLayoutAction(a: Extract<Action, { expectHtmlLayout: unknown }>['expectHtmlLayout']) {
  const got = await onHtmlPage<{ layout: Record<string, number>; box: { width: number; height: number; left: number; top: number }; canvas: [number, number]; dpr: number; view: [number, number]; body: string }>(
    `(() => { const c = document.getElementById('nf-stage'); const r = c.getBoundingClientRect(); return { layout: window.CanvasPlayer.layout(), box: { width: r.width, height: r.height, left: r.left, top: r.top }, canvas: [c.width, c.height], dpr: window.devicePixelRatio, view: [document.documentElement.clientWidth, document.documentElement.clientHeight], body: getComputedStyle(document.body).backgroundColor }; })()`,
  );
  if (!got) return;
  const [sw, sh] = a.stage;
  const near = (x: number, y: number, what: string) => {
    if (Math.abs(x - y) > 0.51) e2eFail(`expectHtmlLayout: ${what} = ${x}, esperado ${y}`);
  };
  const k = a.fit ? Math.min(got.view[0] / sw, got.view[1] / sh) : 1;
  // A tela de desenho é o palco na escala k × dpr, e a caixa CSS é a tela dividida pela densidade.
  near(got.canvas[0], sw * k * got.dpr, 'largura da tela de desenho');
  near(got.canvas[1], sh * k * got.dpr, 'altura da tela de desenho');
  near(got.box.width, got.canvas[0] / got.dpr, 'largura da caixa CSS');
  near(got.box.height, got.canvas[1] / got.dpr, 'altura da caixa CSS');
  if (a.fit) {
    near(got.box.left, (got.view[0] - got.box.width) / 2, 'canvas centrado na horizontal');
    near(got.box.top, (got.view[1] - got.box.height) / 2, 'canvas centrado na vertical');
    // Fit to window: o palco inteiro cabe e um dos lados encosta na janela.
    if (got.box.width > got.view[0] + 0.51 || got.box.height > got.view[1] + 0.51) e2eFail('expectHtmlLayout: o canvas passou da janela');
    if (Math.min(got.view[0] - got.box.width, got.view[1] - got.box.height) > 1.01) e2eFail('expectHtmlLayout: nenhum lado do canvas encosta na janela');
  }
  const m = /rgba?\((\d+), (\d+), (\d+)/.exec(got.body);
  const hex = m ? `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : got.body;
  if (hex !== a.background.toLowerCase()) e2eFail(`expectHtmlLayout: o fundo do corpo é ${hex}, esperado ${a.background}`);
  console.log(`expectHtmlLayout: canvas ${got.canvas.join('x')} (CSS ${got.box.width}x${got.box.height} em ${got.box.left},${got.box.top}), dpr ${got.dpr}, fundo ${hex}`);
}

/** O quadro da página (renderFrame) e o do Export Image (sonda) como RGBA. */
const decodeFrame = (r: { width: number; height: number; rgba: string }): RgbaImage => ({ width: r.width, height: r.height, data: new Uint8Array(Buffer.from(r.rgba, 'base64')) });

interface FrameDiff {
  readonly differing: number;
  readonly maxChannel: number;
  readonly mean: number;
  readonly diff: RgbaImage;
}

function diffImages(a: RgbaImage, b: RgbaImage): FrameDiff {
  const out = new Uint8Array(a.width * a.height * 4);
  let differing = 0;
  let maxChannel = 0;
  let sum = 0;
  for (let i = 0; i < a.width * a.height; i++) {
    let pixel = 0;
    for (let c = 0; c < 4; c++) {
      const d = Math.abs(a.data[i * 4 + c]! - b.data[i * 4 + c]!);
      if (d > pixel) pixel = d;
      sum += d;
    }
    if (pixel > 0) differing++;
    maxChannel = Math.max(maxChannel, pixel);
    // A diferença ampliada 16 vezes, em tons de cinza sobre preto.
    const v = Math.min(255, pixel * 16);
    out.set([v, v, v, 255], i * 4);
  }
  return { differing, maxChannel, mean: sum / (a.width * a.height * 4), diff: { width: a.width, height: a.height, data: out } };
}

function sideBySide(a: RgbaImage, b: RgbaImage, c: RgbaImage): RgbaImage {
  const gap = 8;
  const width = a.width * 3 + gap * 2;
  const data = new Uint8Array(width * a.height * 4).fill(128);
  [a, b, c].forEach((img, k) => {
    for (let y = 0; y < img.height; y++) data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), (y * width + k * (a.width + gap)) * 4);
  });
  return { width, height: a.height, data };
}

async function htmlCanvasCompareAction(main: WebContents, a: Extract<Action, { htmlCanvasCompare: unknown }>['htmlCanvasCompare']) {
  const where = a.in ?? 'page';
  const total = await onHtmlPage<number>('window.CanvasPlayer.state().total', where);
  if (total === null) return;
  // Numa apresentação (`slides`): cada parada × tique (a página renderSlide, a sonda slide); senão cada quadro do filme.
  const stopNames = a.slides ? await main.executeJavaScript('window.probeHtmlCanvas.slides().stops') as string[] : [];
  const stops = stopNames.length;
  const frames = a.slides ? a.slides.ticks : a.frames ?? Array.from({ length: total }, (_, k) => k);
  const maxChannel = a.maxChannel ?? 2;
  const maxMean = a.maxMean ?? 0.01;
  const rows: { frame: number; stop?: number; scale: number; width: number; height: number; differing: number; maxChannel: number; mean: number }[] = [];
  try {
    for (const scale of a.scales) {
      for (let stop = 0; stop < (a.slides ? stops : 1); stop++) {
        for (const k of frames) {
          const what = a.slides ? `parada ${stop}, tique ${k}` : `quadro ${k}`;
          const page = decodeFrame(
            JSON.parse((await onHtmlPage<string>(a.slides ? `JSON.stringify(window.CanvasPlayer.renderSlide({ stop: ${stop}, tick: ${k}, scale: ${scale}, clips: 'first' }))` : `JSON.stringify(window.CanvasPlayer.renderFrame({ movieFrame: ${k}, scale: ${scale}, clips: 'first' }))`, where))!),
          );
          const refFrame = decodeFrame(
            JSON.parse((await main.executeJavaScript(a.slides ? `JSON.stringify(window.probeHtmlCanvas.slide({ stop: ${stop}, tick: ${k}, scale: ${scale} }))` : `JSON.stringify(window.probeHtmlCanvas.frame({ movieFrame: ${k}, scale: ${scale} }))`)) as string),
          );
          if (page.width !== refFrame.width || page.height !== refFrame.height) {
            e2eFail(`htmlCanvasCompare: ${what} a ${scale}x: a página tem ${page.width}x${page.height} e o Export Image ${refFrame.width}x${refFrame.height}`);
            continue;
          }
          const d = diffImages(page, refFrame);
          rows.push({ frame: k, ...(a.slides ? { stop } : {}), scale, width: page.width, height: page.height, differing: d.differing, maxChannel: d.maxChannel, mean: d.mean });
          if (d.maxChannel > maxChannel || d.mean > maxMean) e2eFail(`htmlCanvasCompare: ${what} a ${scale}x: ${d.differing} pixels diferentes, canal até ${d.maxChannel} (máximo ${maxChannel}), média ${d.mean.toFixed(4)} (máximo ${maxMean})`);
          // `captures`: o PNG que o MCP deu para o slide desta parada é o canvas da página, na escala 1: `<slide>.png` no tique 0 e, se existir, `<slide>-f<quadro>.png` no tique quadro − 1.
          const captured = a.slides?.captures && scale === 1 ? join(a.slides.captures, k === 0 ? `${stopNames[stop]}.png` : `${stopNames[stop]}-f${k + 1}.png`) : null;
          if (captured && (k === 0 || existsSync(captured))) {
            const shot = decodePng(new Uint8Array(await readFile(captured)), (b) => new Uint8Array(inflateSync(b)));
            if (shot.width !== page.width || shot.height !== page.height) e2eFail(`htmlCanvasCompare: ${what}: a captura tem ${shot.width}x${shot.height} e a página ${page.width}x${page.height}`);
            else {
              const c = diffImages(page, shot);
              if (c.maxChannel > maxChannel || c.mean > maxMean) e2eFail(`htmlCanvasCompare: ${what}: a captura de ${stopNames[stop]} tem ${c.differing} pixels diferentes da página, canal até ${c.maxChannel}`);
              else console.log(`htmlCanvasCompare: captura de ${stopNames[stop]} contra a página, pior canal ${c.maxChannel}`);
            }
          }
          if (a.side && a.side.frames.includes(k)) {
            const part = a.slides ? `-p${stop + 1}-t${String(k).padStart(2, '0')}` : `-f${String(k + 1).padStart(2, '0')}`;
            const file = join(a.dir, `${a.side.name}${part}${scale === 1 ? '' : `-x${scale}`}.png`);
            await mkdir(dirname(file), { recursive: true });
            await writeAtomic(file, pngOf(sideBySide(page, refFrame, d.diff)));
          }
        }
      }
    }
  } catch (err) {
    e2eFail(`htmlCanvasCompare: ${(err as Error).message}`);
  }
  await mkdir(a.dir, { recursive: true });
  await writeAtomic(join(a.dir, a.report), Buffer.from(`${JSON.stringify({ frames: frames.length, scales: a.scales, maxChannel, maxMean, rows }, null, 2)}\n`));
  const worst = rows.reduce((m, r) => Math.max(m, r.maxChannel), 0);
  console.log(`htmlCanvasCompare: ${rows.length} quadros comparados, pior canal ${worst}, ${rows.reduce((n, r) => n + r.differing, 0)} pixels diferentes no total`);
}

/** A tecla ou o clique de verdade numa apresentação aberta com `show`, a espera do desenho seguinte e as conferências (ver Action). */
async function htmlSlideAction(a: Extract<Action, { htmlSlide: unknown }>['htmlSlide']) {
  const where = a.in ?? 'page';
  const target = htmlSlidesTarget(where);
  if (!target) return;
  type SlideState = { slides?: { stop: number; screen: string; count: number; tick: number; painted: number; number: string | null; fullscreen: boolean; firstFrames: Record<string, number> } };
  const { wc, win: page } = target;
  if (!page.isVisible()) {
    e2eFail('htmlSlide: a janela da página está escondida (abra com "show": true: o teclado e a tela cheia pedem foco)');
    return;
  }
  page.focus();
  wc.focus();
  const before = await onHtmlPage<SlideState>('window.CanvasPlayer.state()', where);
  if (!before?.slides) {
    e2eFail('htmlSlide: a página aberta não é uma apresentação');
    return;
  }
  // A entrada chega à página depois de alguns ms: ela conta o que recebeu, e o passo só lê o desenho seguinte quando a contagem sobe.
  const COUNT = "(() => { if (window.__nfInput === undefined) { window.__nfInput = 0; for (const t of ['keydown', 'mousedown']) window.addEventListener(t, () => void window.__nfInput++, true); } return window.__nfInput; })()";
  // Em tela cheia o Esc fica com o navegador: a página não recebe a tecla.
  const counted = (a.key !== undefined && !(a.key === 'Escape' && before.slides.fullscreen)) || a.click !== undefined;
  const received = counted ? ((await wc.executeJavaScript(COUNT)) as number) : 0;
  if (a.key !== undefined) {
    wc.sendInputEvent({ type: 'keyDown', keyCode: a.key });
    wc.sendInputEvent({ type: 'keyUp', keyCode: a.key });
  }
  if (a.click) {
    // O ponto do palco em px CSS da janela da página (como o htmlCanvasPointer: a caixa do canvas vem do navegador).
    const layout = await onHtmlPage<{ scale: number; left: number; top: number; dpr: number }>(
      "(() => { const r = document.getElementById('nf-stage').getBoundingClientRect(); const l = window.CanvasPlayer.layout(); return { scale: l.scale, dpr: l.dpr, left: r.left, top: r.top }; })()",
      where,
    );
    if (!layout) return;
    const x = Math.round(layout.left + (a.click[0] * layout.scale) / layout.dpr);
    const y = Math.round(layout.top + (a.click[1] * layout.scale) / layout.dpr);
    await sendHtmlPointer(wc, 'mouseMove', x, y);
    await sendHtmlPointer(wc, 'mouseDown', x, y);
    await sendHtmlPointer(wc, 'mouseUp', x, y);
  }
  // O próximo desenho: a parada desenhada é a atual e passou ao menos um tique (a página repinta no tique seguinte à tecla), no máximo 3 s.
  if (counted) {
    const arrive = Date.now() + 1000;
    while (((await wc.executeJavaScript(COUNT)) as number) === received) {
      if (Date.now() > arrive) {
        e2eFail(`htmlSlide: ${a.key !== undefined ? `a tecla ${a.key}` : 'o clique'} não chegou à página`);
        break;
      }
      await sleep(5);
    }
    before.slides = (await onHtmlPage<SlideState>('window.CanvasPlayer.state()', where))!.slides!;
  }
  const limit = Date.now() + 3000;
  let now = before.slides;
  for (;;) {
    now = (await onHtmlPage<SlideState>('window.CanvasPlayer.state()', where))!.slides!;
    if ((now.painted === now.stop && now.tick > before.slides.tick) || Date.now() > limit) break;
    await sleep(20);
  }
  if (a.expect !== undefined && now.screen !== a.expect) e2eFail(`htmlSlide: a tela parada é ${now.screen}, esperado ${a.expect}`);
  if (now.painted !== now.stop) e2eFail(`htmlSlide: o slide desenhado é o da parada ${now.painted} e a atual é a ${now.stop}`);
  if (a.firstFrame !== undefined && now.firstFrames[now.stop] !== a.firstFrame) e2eFail(`htmlSlide: a tela ${now.screen} apareceu no quadro ${now.firstFrames[now.stop]}, esperado ${a.firstFrame}`);
  if (a.number !== undefined && now.number !== a.number) e2eFail(`htmlSlide: o canto mostra ${JSON.stringify(now.number)}, esperado ${JSON.stringify(a.number)}`);
  // A tela cheia vem do navegador (o Electron a entrega depois de um instante e o Esc sai por ele): espera até o prazo.
  if (a.fullscreen !== undefined) {
    while (now.fullscreen !== a.fullscreen && Date.now() < limit + 2000) {
      await sleep(50);
      now = (await onHtmlPage<SlideState>('window.CanvasPlayer.state()', where))!.slides!;
    }
    if (now.fullscreen !== a.fullscreen) e2eFail(`htmlSlide: a tela cheia está ${now.fullscreen ? 'ligada' : 'desligada'}, esperado ${a.fullscreen ? 'ligada' : 'desligada'}`);
  }
  if (a.layout === 'fit') await expectFitLayout(wc);
  if (a.screenshot) {
    await sleep(100);
    const image = await wc.capturePage();
    if (image.isEmpty()) e2eFail('htmlSlide: a captura da página veio vazia');
    else {
      await mkdir(dirname(a.screenshot), { recursive: true });
      await writeAtomic(a.screenshot, image.toPNG());
    }
  }
  console.log(`htmlSlide: parada ${now.stop + 1} de ${now.count} (${now.screen}), canto ${JSON.stringify(now.number)}, tela cheia ${now.fullscreen}`);
}

/**
 * Fit to window numa janela de qualquer tamanho (a do Test Movie em tela cheia, 1920 x 1080 contra 550 x 400): o canvas tem a proporção do palco dos dados da página e está centrado na área útil
 * (CSS): um par de lados encosta e sobra o mesmo dos dois lados do outro, com 1 px de folga. Falha o roteiro com a diferença.
 */
async function expectFitLayout(wc: WebContents): Promise<void> {
  // Depois do desenho e do resize: dá um instante para a página refazer o layout (a tela cheia chega depois do evento).
  await sleep(200);
  const got = (await wc.executeJavaScript(
    `(() => { const c = document.getElementById('nf-stage'); const r = c.getBoundingClientRect(); const data = JSON.parse(document.getElementById('nf-movie').textContent); return { stage: [data.width, data.height], box: { width: r.width, height: r.height, left: r.left, top: r.top }, view: [document.documentElement.clientWidth, document.documentElement.clientHeight] }; })()`,
  )) as { stage: [number, number]; box: { width: number; height: number; left: number; top: number }; view: [number, number] };
  const { box, view, stage } = got;
  const problems: string[] = [];
  if (Math.abs(box.width - (box.height * stage[0]) / stage[1]) > 1.01) problems.push(`a proporção do canvas é ${box.width}x${box.height}, o palco é ${stage.join('x')}`);
  if (box.width > view[0] + 1.01 || box.height > view[1] + 1.01) problems.push(`o canvas ${box.width}x${box.height} passou da área ${view.join('x')}`);
  const spareX = view[0] - box.width;
  const spareY = view[1] - box.height;
  if (Math.min(spareX, spareY) > 1.01) problems.push(`nenhum par de lados encosta (sobram ${spareX} e ${spareY})`);
  if (Math.abs(box.left - spareX / 2) > 1.01) problems.push(`sobra ${box.left} à esquerda e ${spareX - box.left} à direita`);
  if (Math.abs(box.top - spareY / 2) > 1.01) problems.push(`sobra ${box.top} em cima e ${spareY - box.top} embaixo`);
  if (problems.length > 0) e2eFail(`htmlSlide layout fit: ${problems.join('; ')}`);
  else console.log(`htmlSlide layout fit: canvas ${box.width}x${box.height} em ${box.left},${box.top} na área ${view.join('x')}`);
}

/**
 * Manda o evento de mouse de verdade para a página e espera o evento de ponteiro correspondente chegar nela (a janela escondida entrega no ritmo dos quadros dela: medido ~1 s com a página rolada, e um
 * tempo fixo deixava o estado de antes). Um ponto igual ao de antes pode não gerar evento, então a espera tem fim e quem confere é o expect do roteiro.
 */
async function sendHtmlPointer(wc: WebContents, type: 'mouseMove' | 'mouseDown' | 'mouseUp', x: number, y: number) {
  const seen = { mouseMove: 'pointermove', mouseDown: 'pointerdown', mouseUp: 'pointerup' }[type];
  await wc.executeJavaScript("(() => { if (!window.__nfSeen) { window.__nfSeen = { pointermove: 0, pointerdown: 0, pointerup: 0 }; for (const t of Object.keys(window.__nfSeen)) document.addEventListener(t, () => { window.__nfSeen[t]++; }, true); } })()");
  const before = (await wc.executeJavaScript(`window.__nfSeen.${seen}`)) as number;
  const sentAt = Date.now();
  if (type === 'mouseMove') wc.sendInputEvent({ type, x, y });
  else wc.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 });
  while (Date.now() - sentAt < 3000 && ((await wc.executeJavaScript(`window.__nfSeen.${seen}`)) as number) === before) await sleep(20);
  await sleep(120);
}

async function htmlCanvasPointerAction(main: WebContents, a: Extract<Action, { htmlCanvasPointer: unknown }>['htmlCanvasPointer']) {
  const page = htmlPage;
  // A caixa do canvas vem do navegador (getBoundingClientRect: já na janela, com a rolagem), não da conta da página: é a prova independente de htmlCanvasPoint.
  const layout = await onHtmlPage<{ scale: number; left: number; top: number; dpr: number }>(
    "(() => { const r = document.getElementById('nf-stage').getBoundingClientRect(); const l = window.CanvasPlayer.layout(); return { scale: l.scale, dpr: l.dpr, left: r.left, top: r.top }; })()",
  );
  if (!page || !layout) return;
  // O ponto do palco em px CSS da janela da página (a inversa de htmlCanvasPoint).
  const x = Math.round(layout.left + (a.at[0] * layout.scale) / layout.dpr);
  const y = Math.round(layout.top + (a.at[1] * layout.scale) / layout.dpr);
  const wc = page.webContents;
  await sendHtmlPointer(wc, 'mouseMove', x, y);
  if (a.down) await sendHtmlPointer(wc, 'mouseDown', x, y);
  const state = await onHtmlPage<{ movieFrame: number; over: string | null; down: string | null }>('window.CanvasPlayer.state()');
  if (!state) return;
  if (a.expectOver !== undefined && state.over !== a.expectOver) e2eFail(`htmlCanvasPointer: o Button sob o ponteiro é ${state.over}, esperado ${a.expectOver}`);
  if (a.expectDown !== undefined && state.down !== a.expectDown) e2eFail(`htmlCanvasPointer: o aperto é ${state.down}, esperado ${a.expectDown}`);
  if (a.screenshot) {
    await sleep(100);
    const image = await wc.capturePage();
    await mkdir(dirname(a.screenshot), { recursive: true });
    await writeAtomic(a.screenshot, image.toPNG());
  }
  if (a.compare) {
    const c = a.compare;
    const pointer = `{ at: [${a.at[0]}, ${a.at[1]}]${a.down ? ', down: true' : ''} }`;
    const mine = decodeFrame(JSON.parse((await onHtmlPage<string>(`JSON.stringify(window.CanvasPlayer.renderFrame({ movieFrame: ${state.movieFrame}, scale: 1, clips: 'first', pointer: ${pointer} }))`))!));
    const refFrame = decodeFrame(JSON.parse((await main.executeJavaScript(`JSON.stringify(window.probeHtmlCanvas.frame({ movieFrame: ${state.movieFrame}, scale: 1, button: { layer: ${c.layer}, index: ${c.index}, state: '${c.state}' } }))`)) as string));
    const d = diffImages(mine, refFrame);
    if (d.maxChannel > (c.maxChannel ?? 2)) e2eFail(`htmlCanvasPointer: o Button em ${c.state}: ${d.differing} pixels diferentes, canal até ${d.maxChannel}`);
    console.log(`htmlCanvasPointer: ${c.state}, ${d.differing} pixels diferentes, canal até ${d.maxChannel}`);
  }
  if (a.release) await sendHtmlPointer(wc, 'mouseUp', x, y);
}

async function htmlScrollAction(to: [number, number]) {
  const now = await onHtmlPage<[number, number]>(`(() => { window.scrollTo(${to[0]}, ${to[1]}); return [window.scrollX, window.scrollY]; })()`);
  if (!now) return;
  if (Math.abs(now[0] - to[0]) > 0.51 || Math.abs(now[1] - to[1]) > 0.51) e2eFail(`htmlScroll: a página está em ${now.join(',')}, esperado ${to.join(',')} (o palco cabe na janela, ou o corpo não rola)`);
  console.log(`htmlScroll: a página rolou para ${now.join(',')}`);
}

/** A ação swfShot (ver Action): o mesmo testMovieShot do arnês de comparação, sobre o arquivo gravado pelo roteiro. */
async function swfShotAction(a: Extract<Action, { swfShot: string }>) {
  try {
    const png = await testMovieShot(await readFile(a.swfShot), a.size[0], a.size[1], a.background);
    await mkdir(dirname(a.screenshot), { recursive: true });
    await writeAtomic(a.screenshot, png);
    console.log(`swfShot ${basename(a.swfShot)}: ${png.length} bytes`);
  } catch (err) {
    e2eFail(`swfShot: ${(err as Error).message}`);
  }
}

/** A ação compareImages (ver Action). */
async function compareImagesAction(a: Extract<Action, { compareImages: [string, string] }>) {
  const [given, refImage] = a.compareImages;
  let ours = given;
  // `gifFrame`: o quadro (de 1) do GIF gravado, composto como um tocador o mostra, vai para <gif>.fNNN.png e é ele que se compara.
  if (a.gifFrame !== undefined) {
    const composed = composeGifFrames(readGif(new Uint8Array(await readFile(given))))[a.gifFrame - 1];
    if (!composed) return e2eFail(`compareImages: ${given} não tem o quadro ${a.gifFrame}`);
    ours = `${given}.f${String(a.gifFrame).padStart(3, '0')}.png`;
    await writeAtomic(ours, pngOf(overBackground(composed, '#ffffff')));
  }
  const url = async (path: string) => `data:${mimeOf(path)};base64,${(await readFile(path)).toString('base64')}`;
  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true } });
  try {
    await loadPage(win, 'compare');
    const input = { name: 'compare', refPng: await url(refImage), ours: await url(ours), ...(a.tolerance !== undefined ? { tolerance: a.tolerance } : {}), ...(a.all !== undefined ? { all: a.all } : {}), ...(a.smooth !== undefined ? { smooth: a.smooth } : {}) };
    const [r] = await win.webContents.executeJavaScript(`window.runCompare(${JSON.stringify([input])})`);
    await mkdir(dirname(a.screenshot), { recursive: true });
    await writeAtomic(a.screenshot, Buffer.from(r.composite.split(',')[1], 'base64'));
    if (r.ourSize) e2eFail(`compareImages: o arquivo tem ${r.ourSize.join('x')} e a referência ${r.width}x${r.height}`);
    else if (r.mismatched > (a.max ?? 0)) e2eFail(`compareImages: ${r.mismatched} pixels diferentes (máximo ${a.max ?? 0}) entre ${ours} e ${refImage}`);
    if (a.maxMean !== undefined && r.mean > a.maxMean) e2eFail(`compareImages: diferença média ${r.mean.toFixed(3)} (máximo ${a.maxMean})`);
    console.log(`compareImages ${ours}: ${r.mismatched} px, média ${r.mean.toFixed(3)}${r.alphaMismatched !== undefined ? `, alfa ${r.alphaMismatched}` : ''}`);
  } catch (err) {
    e2eFail(`compareImages: ${(err as Error).message}`);
  } finally {
    win.destroy();
  }
}

/** A ação expectDialogLayout (ver Action): mede a janela no DOM e deixa a conferência para `mediaDialogProblems`. */
async function expectDialogLayoutAction(wc: Electron.WebContents, a: Extract<Action, { expectDialogLayout: unknown }>) {
  const name = a.expectDialogLayout;
  await new Promise((r) => setTimeout(r, 300));
  const measured = (await wc.executeJavaScript(`(() => {
    const outer = document.querySelector('[data-dialog=${MEDIA_DIALOG_LAYOUTS[name].dataDialog ?? name}]');
    const client = outer && outer.querySelector('.media-client');
    if (!outer || !client) return null;
    const box = (r) => ({ x: r.left, y: r.top, w: r.width, h: r.height });
    const parts = [];
    for (const el of outer.querySelectorAll('[data-layout^="media."]')) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width <= 0 || r.height <= 0 || style.visibility === 'hidden') continue;
      const tag = el.tagName;
      const measure = tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'CANVAS';
      parts.push({ part: el.dataset.layout.slice(6), box: box(r), overflowX: measure ? el.scrollWidth - el.clientWidth : 0, overflowY: measure ? el.scrollHeight - el.clientHeight : 0 });
    }
    const o = outer.getBoundingClientRect();
    const resizeAt = (x, y) => { const e = document.elementFromPoint(x, y); return !!e && getComputedStyle(e).cursor.includes('resize'); };
    const resizable = getComputedStyle(outer).resize !== 'none' || resizeAt(o.right - 1, o.bottom - 1) || resizeAt(o.right - 1, o.top + o.height / 2) || resizeAt(o.left + o.width / 2, o.bottom - 1);
    return { viewport: { w: window.innerWidth, h: window.innerHeight }, outer: box(o), client: box(client.getBoundingClientRect()), resizable, parts };
  })()`)) as MeasuredMediaDialog | null;
  if (!measured) return e2eFail(`expectDialogLayout: a janela ${name} não está aberta`);
  const problems = mediaDialogProblems(MEDIA_DIALOG_LAYOUTS[name], measured, a.tolerance ?? 1);
  for (const p of problems) e2eFail(`expectDialogLayout ${name}: ${p}`);
  console.log(`expectDialogLayout ${name}: janela ${measured.outer.w}x${measured.outer.h}, ${measured.parts.length} parte(s), ${problems.length} problema(s)`);
}

/** O som da página exportada como ela o diz: os instantes do contexto de áudio. */
interface PageSoundTimes {
  origin: number;
  since: number;
  lead: number;
  fps: number;
  total: number;
  visits?: { at: number; from: number }[];
  /** A diferença em vigor entre os relógios (s). */
  offset?: number;
}

interface ExpectSound {
  /** A gravação é a da janela do Test Movie ou a da página exportada, não a da página do documento. */
  in?: 'testMovie' | 'page';
  /** Só com `in: 'page'`: `sounds` são os de uma volta do filme, repetidos `count` vezes a cada `seconds`. */
  lap?: { seconds: number; count: number };
  /** Ausente = não compara as amostras. */
  sounds?: VisitSound[];
  /** Quantos trechos separados por silêncio a gravação tem [mín, máx]: o que repete em instantes que o gesto decide. */
  bursts?: [number, number];
  files?: Record<string, string>;
  save?: string;
  playhead?: { fps: number; first: number; last?: number; maxOff: number };
  minSkipped?: number;
  /** Trechos [de, até] (s) fora da comparação: o corte dado por um gesto. */
  ignore?: [number, number][];
}

/** A espera ocupada vai num setTimeout depois do quadro de animação: a reprodução e o React já trocaram o quadro quando a thread é ocupada. */
const SLOW_DRAW_JS = (ms: number) => `(() => {
  window.__nfSlow = ${Number(ms)};
  if (window.__nfSlowOn || !window.__nfSlow) return;
  window.__nfSlowOn = true;
  const loop = () => setTimeout(() => {
    const end = performance.now() + window.__nfSlow;
    while (performance.now() < end);
    if (window.__nfSlow) requestAnimationFrame(loop);
    else window.__nfSlowOn = false;
  }, 0);
  requestAnimationFrame(loop);
})()`;

/** 16 bits estéreo. */
function wavBytes(left: Float32Array, right: Float32Array, rateHz: number): Buffer {
  const out = Buffer.alloc(44 + left.length * 4);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + left.length * 4, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(2, 22);
  out.writeUInt32LE(rateHz, 24);
  out.writeUInt32LE(rateHz * 4, 28);
  out.writeUInt16LE(4, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(left.length * 4, 40);
  const clamp = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 32767);
  for (let i = 0; i < left.length; i++) {
    out.writeInt16LE(clamp(left[i]!), 44 + i * 4);
    out.writeInt16LE(clamp(right[i]!), 46 + i * 4);
  }
  return out;
}

async function expectSoundAction(wc: Electron.WebContents, want: ExpectSound) {
  let source = wc;
  let page: PageSoundTimes | null = null;
  const PAGE_SOUND_STATE =
    "(() => { const s = window.CanvasPlayer.state(); return s.sound && s.sound.on ? { origin: s.sound.origin, since: s.sound.since, lead: s.sound.lead, offset: s.sound.offset, visits: s.sound.visits, total: s.total, fps: JSON.parse(document.getElementById('nf-movie').textContent).frameRate } : null; })()";
  if (want.in === 'page') {
    if (want.playhead || want.minSkipped !== undefined) return e2eFail('expectSound: playhead e minSkipped não valem com in: page');
    if (!htmlPage || htmlPage.isDestroyed()) return e2eFail('expectSound: a página do Export HTML Canvas não está aberta');
    source = htmlPage.webContents;
    page = (await source.executeJavaScript(PAGE_SOUND_STATE)) as PageSoundTimes | null;
    if (!page) {
      if (await noSoundOutput(wc)) throw new E2eSkip('sem saída de som');
      return e2eFail('expectSound: o som da página não abriu');
    }
  }
  if (want.in === 'testMovie') {
    recordMovieSound = false;
    // O quadro na tela do filme não é medido.
    if (want.playhead || want.minSkipped !== undefined) return e2eFail('expectSound: playhead e minSkipped não valem com in: testMovie');
    if (!testMovie?.contents) return e2eFail('expectSound: não há Test Movie aberto');
    source = testMovie.contents;
    // Uma apresentação é a página do player: os instantes saem dela.
    if (testMovie.slidesId !== null) {
      page = (await source.executeJavaScript(PAGE_SOUND_STATE)) as PageSoundTimes | null;
      if (!page) {
        if (await noSoundOutput(wc)) throw new E2eSkip('sem saída de som');
        return e2eFail('expectSound: o som da apresentação não abriu');
      }
    }
  }
  const rec = (await source.executeJavaScript('window.probeSound.stop()').catch(async (error: unknown) => {
    if (await noSoundOutput(wc)) throw new E2eSkip('sem saída de som');
    throw error;
  })) as { rateHz: number; startTime: number; left: string; right: string; lost: [number, number][]; shown: [number, number][]; latency?: number; difference?: number | null; marked?: number | null; firstTurn?: number | null; slack?: number | null; step?: number };
  const floats = (text: string) => {
    const bytes = new Uint8Array(Buffer.from(text, 'base64'));
    return new Float32Array(bytes.buffer, 0, bytes.length / 4);
  };
  const recorded = [floats(rec.left), floats(rec.right)] as const;
  if ((want.sounds?.length || want.bursts) && soundBursts(recorded, rec.rateHz) === 0 && (await noSoundOutput(wc))) throw new E2eSkip('sem saída de som');
  if (rec.lost.length) console.log(`expectSound: ${rec.lost.reduce((n, [a, b]) => n + b - a, 0)} amostra(s) perdida(s) na gravação`);
  if (want.save) await writeAtomic(want.save, wavBytes(recorded[0], recorded[1], rec.rateHz));
  if (want.bursts) {
    const count = soundBursts(recorded, rec.rateHz);
    console.log(`expectSound: ${count} trecho(s) de som`);
    if (count < want.bursts[0] || count > want.bursts[1]) e2eFail(`expectSound: ${count} trecho(s) de som, esperado de ${want.bursts[0]} a ${want.bursts[1]}`);
  }
  if (!want.sounds) return;
  const files = new Map<string, WavSource>();
  for (const [name, path] of Object.entries(want.files ?? {})) {
    const wav = parseWav(new Uint8Array(await readFile(path)));
    if (!wav) return e2eFail(`expectSound: ${path} não é um WAV`);
    files.set(name, wav);
  }
  if (page?.offset !== undefined && rec.difference != null) {
    // A da abertura também: os sons marcados com ela não mudam quando a página a troca.
    for (const offset of [rec.marked ?? page.offset, page.offset]) {
      const off = (offset - rec.difference) * 1000;
      console.log(`expectSound: a diferença dos relógios na página está a ${off.toFixed(2)} ms da medida na gravação`);
      if (Math.abs(off) > 5) e2eFail(`expectSound: a página ligou os relógios ${off.toFixed(1)} ms fora`);
    }
  }
  const lap = want.lap;
  const origin0 = page?.origin ?? 0;
  const visits = page?.visits?.map((v) => ({ at: v.at - origin0, from: v.from - origin0 }));
  if (visits) console.log(`expectSound: chegadas (imagem/som, s) ${visits.map((v) => `${v.at.toFixed(3)}/${v.from.toFixed(3)}`).join(' ')}`);
  const since = page ? page.since - page.origin : 0;
  let cuts: readonly (readonly [number, number])[] = [];
  if (visits) {
    const arrivals = arrivalCuts(visits, since, { latency: rec.latency ?? 0, lead: page!.lead });
    console.log(`expectSound: atraso da saída ${(rec.latency ?? 0).toFixed(3)} s, corte até ${arrivals.limit.toFixed(3)} s depois da imagem`);
    if (arrivals.slow) throw new E2eSkip(`a saída de som é lenta demais para medir (atraso de ${(rec.latency ?? 0).toFixed(3)} s)`);
    if (arrivals.problem) e2eFail(`expectSound: ${arrivals.problem}`);
    cuts = arrivals.cuts;
  }
  if (page && rec.slack != null) {
    const ms = (s: number): string => (s * 1000).toFixed(1);
    console.log(`expectSound: antecedência ${ms(page.lead)} ms; menor folga ${ms(rec.slack)} ms; passo ${ms(rec.step ?? 0)} ms`);
    // Numa saída lenta, um som de slide pedido a menos de um passo do instante marcado pode perder o começo.
    if (visits && page.lead > SOUND_LEAD && rec.slack < (rec.step ?? 0) - 0.0001) e2eFail(`expectSound: um som foi pedido ${ms(rec.slack)} ms antes do instante marcado, menos que o passo de ${ms(rec.step ?? 0)} ms da saída`);
  }
  const fileRate = (file: string): number => SOUND_RATE_HZ[soundRateCode(files.get(file)!.rateHz)];
  /** O que se espera ouvir, com o som da primeira imagem começando `delay` s depois da origem. */
  const soundsAt = (delay: number): readonly ExpectedSound[] => {
    const list: readonly ExpectedSound[] = lap
      ? Array.from({ length: lap.count }, (_, k) => want.sounds!.map((s) => ({ ...s, at: s.at + k * lap.seconds }))).flat()
      : slideVisitSounds(visits ? fromFirstTurn(want.sounds!, delay) : want.sounds!, visits ?? [], page?.lead);
    if (!page) return list;
    // A saída só abre no gesto: o que já tinha passado não se ouve. O motor começa o som que entra no meio numa amostra inteira do arquivo: a
    // agenda esperada arredonda o ponto do mesmo jeito.
    return audibleFrom(list, since).map((s) => (s.at !== since ? s : { ...s, from: Math.round(s.from * fileRate(s.file)) / fileRate(s.file) }));
  };
  const near = visits && page ? Math.round((page.origin - rec.startTime) * rec.rateHz) : undefined;
  const compare = (delay: number, shift: number) => {
    const list = soundsAt(delay);
    const expected = mixExpected(shiftLateStart(list, shift, rec.rateHz), files, rec.rateHz);
    // Os começos e fins são os do som inteiro: a emenda do trecho deslocado não ganha a folga deles.
    return { sounds: list, result: compareRecording(recorded, expected, rec.rateHz, list.flatMap((s) => [s.at, s.at + s.seconds]), [...(want.ignore ?? []), ...cuts], rec.lost, near) };
  };
  let found = compare(0, 0);
  if (!found.result.ok && visits && page) {
    // O atraso que a medida explica, e só ele: a amostra inteira do som que entrou atrasado e a primeira volta da página (±12 amostras: o relógio oscila).
    const most = Math.max(0, ...found.sounds.filter((s) => s.late).map((s) => Math.ceil(rec.rateHz / (2 * fileRate(s.file)))));
    const shifts = [0, ...Array.from({ length: most }, (_, k) => [k + 1, -(k + 1)]).flat()];
    const first = rec.firstTurn == null ? 0 : rec.firstTurn - page.origin;
    const delays = [0, ...(first > 0 && first <= 0.02 ? [0, ...Array.from({ length: 12 }, (_, k) => [k + 1, -(k + 1)]).flat()].map((k) => first + k / rec.rateHz) : [])];
    search: for (const delay of delays) {
      for (const shift of shifts) {
        if (delay === 0 && shift === 0) continue;
        const tried = compare(delay, shift);
        if (!tried.result.ok) continue;
        found = tried;
        console.log(`expectSound: casa com o som da primeira imagem ${(delay * 1000).toFixed(2)} ms depois da origem e o som atrasado deslocado de ${shift} amostra(s)`);
        break search;
      }
    }
  }
  const { sounds, result } = found;
  console.log(`expectSound: ${want.sounds.length} som(ns), ${(recorded[0].length / rec.rateHz).toFixed(2)} s gravados, deslocamento ${result.offsetSamples}, pior janela ${(result.worstWindowError * 100).toFixed(2)}% aos ${result.worstWindowAt.toFixed(3)} s`);
  if (!result.ok) e2eFail(`expectSound: ${result.problem}`);
  const origin = rec.startTime + result.offsetSamples / rec.rateHz;
  const end = origin + Math.max(0, ...sounds.map((s) => s.at + s.seconds));
  if (page) {
    const late = (origin - page.origin) * 1000;
    console.log(`expectSound: o som gravado começa a ${late.toFixed(1)} ms do instante que a página diz`);
    if (Math.abs(late) > 5) e2eFail(`expectSound: o som saiu ${late.toFixed(1)} ms fora do instante do filme`);
    // Numa apresentação não há quadro do filme para conferir contra o som.
    if (visits) return;
    const { fps, total } = page;
    const seen = rec.shown.filter(([t]) => t >= page.since && t < end);
    const off = seen.map(([t, frame]) => {
      const heard = Math.floor((t - origin) * fps) % total;
      const d = Math.abs(frame - heard);
      return Math.min(d, total - d);
    });
    console.log(`expectSound: ${seen.length} trocas de quadro, pior distância do som ${Math.max(0, ...off)}`);
    if (total > 1 && (seen.length === 0 || off.some((d) => d > 1))) e2eFail('expectSound: o quadro na tela fugiu do som');
  }
  const during = rec.shown.filter(([t]) => t >= origin && t < end);
  if (want.playhead) {
    const { fps, first, last, maxOff } = want.playhead;
    const off = during.map(([t, frame]) => Math.abs(frame - Math.min(last ?? Infinity, first + Math.floor((t - origin) * fps))));
    console.log(`expectSound: ${during.length} trocas de quadro, pior distância do som ${Math.max(0, ...off)}`);
    if (during.length === 0 || off.some((d) => d > maxOff)) e2eFail(`expectSound: o quadro na tela fugiu do som (${during.map(([t, f]) => `${f}@${(t - origin).toFixed(2)}`).join(' ')})`);
  }
  if (want.minSkipped !== undefined) {
    const seen = new Set(during.map(([, f]) => f));
    const skipped = seen.size ? Math.max(...seen) - Math.min(...seen) + 1 - seen.size : 0;
    console.log(`expectSound: ${skipped} quadros pulados`);
    if (skipped < want.minSkipped) e2eFail(`expectSound: ${skipped} quadros pulados, esperado ao menos ${want.minSkipped}`);
  }
}

/** A ação expectStageBorder (ver Action): captura a janela em pixels de dispositivo e mede os anéis em volta do palco pintado na .stage-paint. */
async function expectStageBorderAction(wc: Electron.WebContents, a: Extract<Action, { expectStageBorder: 'pasteboard' | 'off' }>) {
  await new Promise((r) => setTimeout(r, 300));
  const info = (await wc.executeJavaScript(`(() => {
    const paint = document.querySelector('.stage-paint');
    if (!paint || !paint.dataset.stageBox) return null;
    const dpr = window.devicePixelRatio || 1;
    const r = paint.getBoundingClientRect();
    // Qualquer cor CSS vira #rrggbb pela própria tela (o token pode estar em outro formato).
    const norm = (value) => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = '#000000'; c.fillStyle = value.trim(); return c.fillStyle; };
    const css = getComputedStyle(document.documentElement);
    return {
      dpr, view: [Math.round(r.left * dpr), Math.round(r.top * dpr), paint.width, paint.height], box: paint.dataset.stageBox.split(' ').map(Number),
      background: norm(paint.dataset.stageBackground), pasteboard: norm(css.getPropertyValue('--pasteboard')), off: norm(css.getPropertyValue('--pasteboard-off')), offEdge: norm(css.getPropertyValue('--pasteboard-off-edge')),
    };
  })()`)) as { dpr: number; view: number[]; box: number[]; background: string; pasteboard: string; off: string; offEdge: string } | null;
  if (!info) return e2eFail('expectStageBorder: a .stage-paint não tem o palco pintado');
  const image = decodePng(new Uint8Array((await wc.capturePage()).toPNG({ scaleFactor: info.dpr })), (b) => new Uint8Array(inflateSync(b)));
  const view: PixelBox = { x: info.view[0]!, y: info.view[1]!, w: info.view[2]!, h: info.view[3]! };
  const stage: PixelBox = { x: view.x + info.box[0]!, y: view.y + info.box[1]!, w: info.box[2]!, h: info.box[3]! };
  const rings = a.expectStageBorder === 'pasteboard' ? [info.pasteboard, info.pasteboard, info.pasteboard] : [info.offEdge, info.off, info.off];
  const problems = stageBorderProblems(image, stage, view, { inside: info.background, rings });
  for (const p of problems) e2eFail(`expectStageBorder (${a.expectStageBorder}): ${p}`);
  const m = measureStageRings(image, stage, view, 3);
  console.log(`expectStageBorder ${a.expectStageBorder}: palco ${stage.x},${stage.y} ${stage.w}x${stage.h}, lados ${m.sides.join('/') || '-'}, anel 0 ${JSON.stringify(m.inside)}, anéis ${JSON.stringify(m.rings)}`);
  if (a.screenshot) {
    const sheet = stageCornerSheet(image, stage, 16, 8);
    await mkdir(dirname(a.screenshot), { recursive: true });
    await writeAtomic(a.screenshot, pngOf(sheet));
  }
}

/** A captura da janela em pixels de dispositivo, sem reamostrar (com a Interface scale o devicePixelRatio inclui o zoom, a captura não). Null, com o roteiro falhado, se o tamanho não bate com o da janela. */
async function captureWindowPixels(wc: Electron.WebContents, who: string): Promise<RgbaImage | null> {
  const win = BrowserWindow.fromWebContents(wc);
  const display = (win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay()).scaleFactor;
  const image = decodePng(new Uint8Array((await wc.capturePage()).toPNG({ scaleFactor: display })), (b) => new Uint8Array(inflateSync(b)));
  if (win) {
    const content = win.getContentBounds();
    if (Math.abs(image.width - Math.round(content.width * display)) > 2 || Math.abs(image.height - Math.round(content.height * display)) > 2) {
      e2eFail(`${who}: a captura tem ${image.width}x${image.height} e a janela ${Math.round(content.width * display)}x${Math.round(content.height * display)} px de dispositivo`);
      return null;
    }
  }
  return image;
}

/** A ação expectIconTones (ver Action): mede, na captura da janela, as cores de cada ícone que casa com o seletor. */
async function expectIconTonesAction(wc: Electron.WebContents, a: Extract<Action, { expectIconTones: unknown }>['expectIconTones']) {
  await new Promise((r) => setTimeout(r, 300));
  const selectors = Array.isArray(a.selector) ? a.selector : [a.selector];
  // Os conjuntos de tons declarados viram nomes de token (lidos na página, como o resto) somados à paleta e aos degradês pedidos.
  const sets = (a.tones === undefined ? [] : Array.isArray(a.tones) ? a.tones : [a.tones]).map(iconToneSet);
  const paletteNames = [...(a.palette ?? []), ...sets.flatMap((t) => t.palette)];
  const rampNames = [...(a.ramps ?? []), ...sets.flatMap((t) => t.ramps)];
  const contrastToken = typeof a.minContrast === 'string' ? a.minContrast : null;
  const found = (await wc.executeJavaScript(`(() => {
    const dpr = window.devicePixelRatio || 1;
    // Qualquer cor CSS ou token vira #rrggbb pela própria tela.
    const css = getComputedStyle(document.documentElement);
    const norm = (value) => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = '#000000'; c.fillStyle = (value.startsWith('--') ? css.getPropertyValue(value) : value).trim(); return c.fillStyle; };
    const icons = [];
    const seen = new Set();
    for (const selector of ${JSON.stringify(selectors)}) {
      for (const el of document.querySelectorAll(selector)) {
        for (const svg of el.tagName.toLowerCase() === 'svg' ? [el] : el.querySelectorAll('svg')) {
          if (seen.has(svg)) continue;
          seen.add(svg);
          const r = svg.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0 || getComputedStyle(svg).visibility === 'hidden') continue;
          const x = Math.round(r.left * dpr), y = Math.round(r.top * dpr);
          icons.push({ selector, layout: svg.closest('[data-layout]')?.getAttribute('data-layout') ?? '-', x, y, w: Math.round(r.right * dpr) - x, h: Math.round(r.bottom * dpr) - y });
        }
      }
    }
    return { dpr, icons, ink: ${JSON.stringify(a.ink ?? null)} === null ? null : norm(${JSON.stringify(a.ink ?? '')}), background: ${JSON.stringify(a.background ?? null)} === null ? null : norm(${JSON.stringify(a.background ?? '')}), palette: ${JSON.stringify(paletteNames)}.map(norm), ramps: ${JSON.stringify(rampNames)}.map((ramp) => ramp.map(norm)), contour: ${JSON.stringify(a.contour ?? null)} === null ? null : norm(${JSON.stringify(a.contour ?? '')}), contrastInk: ${JSON.stringify(contrastToken)} === null ? null : norm(${JSON.stringify(contrastToken ?? '')}) };
  })()`)) as { dpr: number; icons: { selector: string; layout: string; x: number; y: number; w: number; h: number }[]; ink: string | null; background: string | null; palette: string[]; ramps: string[][]; contour: string | null; contrastInk: string | null };
  const image = await captureWindowPixels(wc, 'expectIconTones');
  if (!image) return;
  if (found.icons.length < (a.min ?? 1)) return e2eFail(`expectIconTones: ${found.icons.length} ícone(s) em ${selectors.join(', ')}, esperado ao menos ${a.min ?? 1}`);
  const rgb = (hex: string): IconRgb => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  const rule: IconToneRule = {
    ...(a.maxColors !== undefined ? { maxColors: a.maxColors } : {}),
    ...(found.ink ? { ink: rgb(found.ink) } : {}),
    ...(a.fraction !== undefined ? { fraction: a.fraction } : {}),
    ...(found.background ? { background: rgb(found.background) } : {}),
    ...(a.checker ? { checker: true } : {}),
    ...(found.palette.length ? { palette: found.palette.map(rgb) } : {}),
    ...(found.ramps.length ? { ramps: found.ramps.map((ramp) => ramp.map(rgb)) } : {}),
    ...(found.contour ? { contour: rgb(found.contour) } : {}),
    ...(a.contourMin !== undefined ? { contourMin: a.contourMin } : {}),
    ...(a.chroma ? { chroma: a.chroma } : {}),
  };
  for (const icon of found.icons) {
    const stats = iconToneStats(image, { x: icon.x, y: icon.y, w: icon.w, h: icon.h }, rule);
    const name = `${icon.selector} [${icon.layout}] ${icon.x},${icon.y} ${icon.w}x${icon.h}`;
    // O contraste mínimo é o número, ou o do token contra o fundo achado deste ícone.
    const minContrast = found.contrastInk ? contrastRatio(rgb(found.contrastInk), rgb(stats.background)) : typeof a.minContrast === 'number' ? a.minContrast : undefined;
    const iconRule: IconToneRule = minContrast === undefined ? rule : { ...rule, minContrast };
    for (const problem of iconToneProblems(name, stats, iconRule)) e2eFail(`expectIconTones: ${problem}`);
    console.log(`expectIconTones ${name}: fundo ${stats.background}, ${stats.drawn} pixel(s) desenhado(s), contraste de pico ${stats.peakContrast.toFixed(2)}:1, ${stats.contourPixels} de contorno, ${stats.chromaPixels} com cor, cores ${JSON.stringify(stats.colors)}`);
  }
}

/** A ação expectTabStrip (ver Action): mede, na captura da janela, cada faixa de abas visível que casa com o seletor contra a regra da faixa (tabStripRuns). */
async function expectTabStripAction(wc: Electron.WebContents, a: Extract<Action, { expectTabStrip: unknown }>['expectTabStrip']) {
  await new Promise((r) => setTimeout(r, 300));
  const found = (await wc.executeJavaScript(`(() => {
    const dpr = window.devicePixelRatio || 1;
    // Qualquer cor CSS ou token vira #rrggbb pela própria tela.
    const css = getComputedStyle(document.documentElement);
    const norm = (value) => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = '#000000'; c.fillStyle = css.getPropertyValue(value).trim(); return c.fillStyle; };
    const colors = {};
    for (const [role, token] of Object.entries(${JSON.stringify(TAB_ROLE_TOKEN)})) colors[role] = norm(token);
    const strips = [];
    for (const el of document.querySelectorAll(${JSON.stringify(a.strip)})) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width <= 0 || r.height <= 0 || style.visibility === 'hidden' || r.right <= 0 || r.bottom <= 0 || r.left >= window.innerWidth || r.top >= window.innerHeight) continue;
      const left = Math.round(r.left), top = Math.round(r.top);
      // O que fica depois das abas (o botão de menu do painel, o × do quadro do ícone) não é da faixa de abas.
      const after = [...el.querySelectorAll('.panel-menu, .panel-flyout-close')].map((b) => Math.round(b.getBoundingClientRect().left) - left);
      const tabs = [...el.querySelectorAll('.panel-tab')].map((t) => {
        const tr = t.getBoundingClientRect();
        return { label: t.textContent.trim(), left: Math.round(tr.left) - left, right: Math.round(tr.right) - left, front: t.classList.contains('active'), hover: t.dataset.state === 'hover' };
      });
      strips.push({ group: el.closest('[data-group]')?.getAttribute('data-group') ?? '-', x: left, y: top, w: Math.round(r.right) - left, h: Math.round(r.bottom) - top, until: Math.min(Math.round(r.right) - left, ...after), tabs });
    }
    return { dpr, colors, strips };
  })()`)) as {
    dpr: number;
    colors: Record<TabStripRole, string>;
    strips: { group: string; x: number; y: number; w: number; h: number; until: number; tabs: { label: string; left: number; right: number; front: boolean; hover: boolean }[] }[];
  };
  if (found.dpr !== 1) return e2eFail(`expectTabStrip: devicePixelRatio ${found.dpr}, a medida pede 1`);
  const min = a.min ?? 1;
  if (found.strips.length < min) return e2eFail(`expectTabStrip: ${found.strips.length} faixa(s) em ${a.strip}, esperado ao menos ${min}`);
  const image = await captureWindowPixels(wc, 'expectTabStrip');
  if (!image) return;
  const rgb = (hex: string): IconRgb => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  const colors = Object.fromEntries(Object.entries(found.colors).map(([role, hex]) => [role, rgb(hex)])) as Record<TabStripRole, IconRgb>;
  const labelRule = a.labels ? (a.labels === true ? {} : a.labels) : null;
  for (const strip of found.strips) {
    const name = `faixa ${strip.group} ${strip.x},${strip.y} ${strip.w}x${strip.h}`;
    const widths = strip.tabs.map((t) => t.right - t.left);
    const front = strip.tabs.findIndex((t) => t.front);
    const hoverIndex = strip.tabs.findIndex((t) => t.hover);
    const runs = tabStripRuns(widths, front, hoverIndex < 0 ? null : hoverIndex, strip.w);
    // A aba do DOM começa na coluna que o plano dá a ela (o escuro de 1 px entre as abas é a margem; depois da aba da frente a aba seguinte encosta).
    strip.tabs.forEach((t, i) => {
      const own = runs.find((r) => r.tab === i);
      if (own && own.x0 !== t.left) e2eFail(`expectTabStrip: ${name}: a aba ${t.label} começa na coluna ${t.left} e o plano põe a 1ª coluna dela em ${own.x0}`);
    });
    const problems = tabStripProblems(image, { x: strip.x, y: strip.y, w: strip.w, h: strip.h }, runs, {
      colors,
      until: strip.until,
      ...(labelRule ? { labels: { names: strip.tabs.map((t) => t.label), minContrast: labelRule.minContrast ?? 1.8, minInk: labelRule.minInk ?? 10 } } : {}),
    });
    for (const problem of problems) e2eFail(`expectTabStrip: ${name}: ${problem}`);
    console.log(`expectTabStrip ${name}: frente ${strip.tabs[front]?.label ?? '-'}, mouse ${strip.tabs[hoverIndex]?.label ?? '-'}, abas ${strip.tabs.map((t) => `${t.label} ${t.left}-${t.right}`).join(', ')}, ${problems.length} problema(s)`);
  }
}

/** A ação expectPixels (ver Action): confere a cor de pontos da captura da janela, medidos a partir do canto do elemento. */
async function expectPixelsAction(wc: Electron.WebContents, a: Extract<Action, { expectPixels: unknown }>['expectPixels']) {
  await new Promise((r) => setTimeout(r, 300));
  const found = (await wc.executeJavaScript(`(() => {
    const dpr = window.devicePixelRatio || 1;
    const css = getComputedStyle(document.documentElement);
    const norm = (value) => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = '#000000'; c.fillStyle = (value.startsWith('--') ? css.getPropertyValue(value) : value).trim(); return c.fillStyle; };
    const el = document.querySelector(${JSON.stringify(a.selector)});
    if (!el) return { dpr, box: null, colors: [] };
    const r = el.getBoundingClientRect();
    return { dpr, box: { x: Math.round(r.left), y: Math.round(r.top) }, colors: ${JSON.stringify(a.points.map((p) => p.color))}.map(norm) };
  })()`)) as { dpr: number; box: { x: number; y: number } | null; colors: string[] };
  if (found.dpr !== 1) return e2eFail(`expectPixels: devicePixelRatio ${found.dpr}, a medida pede 1`);
  if (!found.box) return e2eFail(`expectPixels: nada em ${a.selector}`);
  const image = await captureWindowPixels(wc, 'expectPixels');
  if (!image) return;
  a.points.forEach((p, i) => {
    const x = found.box!.x + p.at[0];
    const y = found.box!.y + p.at[1];
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return e2eFail(`expectPixels: ${a.selector} +${p.at[0]},${p.at[1]} (${x},${y}) cai fora da captura de ${image.width}x${image.height}`);
    const k = (y * image.width + x) * 4;
    const want = found.colors[i]!;
    const tolerance = p.tolerance ?? 2;
    const channels = [0, 1, 2].map((c) => image.data[k + c]!);
    const wrong = channels.some((v, c) => Math.abs(v - parseInt(want.slice(1 + 2 * c, 3 + 2 * c), 16)) > tolerance);
    const got = '#' + channels.map((v) => v.toString(16).padStart(2, '0')).join('');
    if (wrong) e2eFail(`expectPixels: ${a.selector} +${p.at[0]},${p.at[1]} (${x},${y}): ${got}, esperado ${want} (${p.color}) ±${tolerance}`);
    console.log(`expectPixels ${a.selector} +${p.at[0]},${p.at[1]}: ${got}${wrong ? ' (fora)' : ''}`);
  });
}

/** A ação expectFillDots (ver Action): mede os pontos do destaque do preenchimento nas capturas do palco com a regra do original (contorno, fundo e miolo intactos, duas fases da grade). */
async function expectFillDotsAction(a: Extract<Action, { expectFillDots: unknown }>) {
  const spec = a.expectFillDots;
  const load = async (path: string): Promise<RgbaImage> => decodePng(new Uint8Array(await readFile(path)), (b) => new Uint8Array(inflateSync(b)));
  const rgb = (hex: string): DotRgb => {
    const c = parseHex(hex);
    if (!c) throw new Error(`cor "${hex}" inválida`);
    return [c.r, c.g, c.b];
  };
  try {
    const rule: DotRule = {
      stroke: spec.stroke === null ? null : rgb(spec.stroke),
      fills: spec.fills.map(rgb),
      background: rgb(spec.background ?? '#ffffff'),
      tolerance: spec.tolerance ?? 2,
    };
    const none = await load(spec.none);
    const click = await load(spec.click);
    const stats = dotStats(none, click, rule);
    const spread = spec.dbl ? doubleClickSpread(none, click, await load(spec.dbl), rule, 3) : undefined;
    const problems = dotProblems(stats, { ...(spread !== undefined ? { spread } : {}), ...(spec.changed ? { changed: spec.changed } : {}) });
    for (const p of problems) e2eFail(`expectFillDots (${basename(spec.click)}): ${p}`);
    console.log(
      `expectFillDots ${basename(spec.click)}: ${stats.changed} pixels mudados (inteiros ${stats.whole}, parte do preenchimento ${stats.fillShare}, parte do composto ${stats.composedShare}, outros ${stats.other}), contorno mudado ${stats.strokeChanged}, fundo mudado ${stats.backgroundChanged}, miolo fora ${stats.interiorOff}, fora da grade ${stats.offGrid}, fases ${JSON.stringify(stats.phases)}${spread !== undefined ? `, duplo clique longe do traço ${spread}` : ''}`,
    );
  } catch (err) {
    e2eFail(`expectFillDots: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** A ação expectTextBackdrop (ver Action): mede o texto sobre o cinza nas capturas do palco com a regra do original (só as letras; o fundo branco só onde o original o tem). */
async function expectTextBackdropAction(wc: Electron.WebContents, a: Extract<Action, { expectTextBackdrop: unknown }>) {
  const spec = a.expectTextBackdrop;
  try {
    const view = (await wc.executeJavaScript(`(() => {
      const paint = document.querySelector('.stage-paint');
      const stage = document.querySelector('.stage');
      if (!paint || !paint.dataset.stageBox || !stage) return null;
      // Qualquer cor CSS (um token, por exemplo) vira #rrggbb pela própria tela.
      const norm = (value) => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = '#000000'; c.fillStyle = value.trim(); return c.fillStyle; };
      const css = getComputedStyle(document.documentElement);
      const color = (v) => norm(v.startsWith('--') ? css.getPropertyValue(v) : v);
      return { box: paint.dataset.stageBox.split(' ').map(Number), width: paint.width, zoom: Number(stage.dataset.scale) * (window.devicePixelRatio || 1), grays: ${JSON.stringify(spec.shots.map((s) => s[1]))}.map(color) };
    })()`)) as { box: number[]; width: number; zoom: number; grays: string[] } | null;
    if (!view) return e2eFail('expectTextBackdrop: a .stage-paint não tem o palco pintado');
    const shots: BackdropShot[] = [];
    for (const [i, [path]] of spec.shots.entries()) {
      const c = parseHex(view.grays[i]!);
      if (!c) throw new Error(`o cinza "${spec.shots[i]![1]}" não virou uma cor`);
      const image = decodePng(new Uint8Array(await readFile(path)), (b) => new Uint8Array(inflateSync(b)));
      shots.push({ image, gray: [c.r, c.g, c.b] as Rgb });
    }
    const first = shots[0]!.image;
    if (shots.some((s) => s.image.width !== first.width || s.image.height !== first.height)) throw new Error('as capturas têm tamanhos diferentes');
    // A captura é a vista inteira em pixels de dispositivo: o canto (0, 0) do documento cai onde o palco foi pintado e cada unidade vale o zoom em pixels.
    const k = first.width / view.width;
    const origin: readonly [number, number] = [view.box[0]! * k, view.box[1]! * k];
    const scale = view.zoom * k;
    for (const box of spec.boxes) {
      const stats = textBackdropStats(shots, pixelRectOf(box.at, origin, scale), box.dx === undefined ? null : Math.round(box.dx * scale));
      for (const p of textBackdropProblems(stats, box.kind, spec.tolerance)) e2eFail(`expectTextBackdrop (${box.name}): ${p}`);
      console.log(`expectTextBackdrop ${box.name}: ${JSON.stringify(stats)}`);
    }
  } catch (err) {
    e2eFail(`expectTextBackdrop: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Reproduz teclas, cliques e arrastes com eventos de entrada reais, para testar a interface. */
/** O Exit esperado pelo roteiro (`expectExit`); null = nenhum. */
let exitExpectation: { layoutSaved?: boolean; update?: 'restart' | 'later' | 'none' } | null = null;

/** A principal fechou com o Exit armado: não sobra janela, o layout está gravado se pedido, e o programa sai (sem o final.png). */
function finishExpectedExit() {
  const want = exitExpectation!;
  exitExpectation = null;
  const left = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed());
  if (left.length > 0) e2eFail(`expectExit: sobrou ${left.length} janela(s) depois de fechar a principal`);
  if (want.layoutSaved && !existsSync(layoutPath())) e2eFail('expectExit: o panel-layout.json não foi gravado');
  if (want.update !== undefined && want.update !== updateIntent) e2eFail(`expectExit: a atualização ficou em '${updateIntent}', esperado '${want.update}'`);
  app.exit(e2eFailed ? 1 : 0);
}

/** O texto visível do player (innerText de cada filho do shadow root com display e visibility visíveis), para o seletor do player dado. */
const PLAYER_TEXTS_JS = (selector: string) => `(() => {
  const p = document.querySelector(${JSON.stringify(selector)});
  const root = p && p.shadowRoot;
  if (!root) return '';
  return Array.from(root.children).filter((el) => { const s = getComputedStyle(el); return s.display !== 'none' && s.visibility !== 'hidden'; }).map((el) => el.innerText || '').join('\\n');
})()`;
const PLAYER_FAILED_JS = (selector: string) => `(() => { const p = document.querySelector(${JSON.stringify(selector)}); return !!(p && p.shadowRoot && p.shadowRoot.getElementById('panic')); })()`;
const PLAYER_MENU_JS = (selector: string) => `(() => {
  const p = document.querySelector(${JSON.stringify(selector)});
  const o = p && p.shadowRoot && p.shadowRoot.getElementById('context-menu-overlay');
  return !!o && !o.classList.contains('hidden') && getComputedStyle(o).visibility === 'visible';
})()`;

/** Confere o texto visível do player contra `contains` e `lacks` (sem diferenciar maiúsculas); devolve o texto para a mensagem. */
function checkPlayerTexts(label: string, text: string, want: { contains?: string[]; lacks?: string[] }): void {
  for (const piece of want.contains ?? []) if (!text.toLowerCase().includes(piece.toLowerCase())) e2eFail(`${label}: o texto do player não tem "${piece}": ${JSON.stringify(text)}`);
  for (const piece of want.lacks ?? []) if (text.toLowerCase().includes(piece.toLowerCase())) e2eFail(`${label}: o texto do player tem "${piece}": ${JSON.stringify(text)}`);
}

/** Ver o tipo da ação `expectTestMoviePlayer`. */
async function expectTestMoviePlayerAction(want: { failed?: boolean; menuVisible?: boolean; contains?: string[]; lacks?: string[] }) {
  if (!testMovie) return e2eFail('expectTestMoviePlayer: a janela do Test Movie não está aberta');
  await Promise.race([testMovie.ready, new Promise((_r, rej) => setTimeout(() => rej(new Error('expectTestMoviePlayer: o Test Movie não desenhou o primeiro quadro')), 20000))]);
  const wc = testMovie.contents;
  const player = '#movie > *';
  await new Promise((r) => setTimeout(r, 250));
  if (want.failed !== undefined) {
    const limit = Date.now() + 5000;
    let failed = !!(await wc.executeJavaScript(PLAYER_FAILED_JS(player)));
    while (failed !== want.failed && Date.now() < limit) {
      await new Promise((r) => setTimeout(r, 100));
      failed = !!(await wc.executeJavaScript(PLAYER_FAILED_JS(player)));
    }
    if (failed !== want.failed) e2eFail(`expectTestMoviePlayer: failed é ${failed}, esperado ${want.failed}`);
  }
  if (want.menuVisible !== undefined) {
    const visible = !!(await wc.executeJavaScript(PLAYER_MENU_JS(player)));
    if (visible !== want.menuVisible) e2eFail(`expectTestMoviePlayer: menuVisible é ${visible}, esperado ${want.menuVisible}`);
  }
  if (want.contains || want.lacks) checkPlayerTexts('expectTestMoviePlayer', String(await wc.executeJavaScript(PLAYER_TEXTS_JS(player))), want);
}

/** Ver o tipo da ação `expectBrowserPreview`: o que o navegador mostraria, numa janela própria. */
async function expectBrowserPreviewAction(action: BrowserPreviewAction) {
  const suffix = `/${encodeURIComponent(action.expectBrowserPreview)}`;
  const limit = Date.now() + (action.timeout ?? 20000);
  let href: string | undefined;
  while (!(href = browserOpens.find((h) => h.endsWith(suffix)))) {
    if (Date.now() > limit) return e2eFail(`expectBrowserPreview: nenhum endereço novo terminando em ${suffix}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  browserOpens.splice(browserOpens.indexOf(href), 1);
  if (action.swap) {
    // A pasta do .html da prévia (o endereço é /<chave>/<nome>.html) recebe o arquivo trocado.
    const parts = new URL(href).pathname.split('/').filter(Boolean).slice(0, -1).map(decodeURIComponent);
    const folder = join(process.env.FLUSH_TEMP ?? app.getPath('temp'), PREVIEW_FOLDER, ...parts);
    await writeAtomic(join(folder, action.swap.as), await readFile(action.swap.from));
  }
  const [width, height] = action.size ?? [600, 450];
  const page = new BrowserWindow({
    width,
    height,
    useContentSize: true,
    show: false,
    // Com idioma próprio a janela usa uma partição só dela (o idioma não vaza para o programa).
    webPreferences: { contextIsolation: true, sandbox: true, ...(action.language ? { partition: 'e2e-preview-language' } : {}) },
  });
  const wc = page.webContents;
  const player = 'ruffle-object, ruffle-embed';
  try {
    if (action.language || action.block) {
      const dbg = wc.debugger;
      if (!dbg.isAttached()) dbg.attach('1.3');
      // O CDP só responde depois da 1ª navegação (sem ela o sendCommand pendura).
      await page.loadURL("about:blank");
      if (action.language) {
        wc.session.setUserAgent(wc.getUserAgent(), action.language);
        await dbg.sendCommand('Emulation.setUserAgentOverride', { userAgent: wc.getUserAgent(), acceptLanguage: action.language });
      }
      if (action.block) {
        await dbg.sendCommand('Network.enable');
        try {
          await dbg.sendCommand('Network.setBlockedURLs', { urls: action.block });
        } catch {
          await dbg.sendCommand('Network.setBlockedURLs', { urlPatterns: action.block.map((urlPattern) => ({ urlPattern, block: true })) });
        }
      }
    }
    await page.loadURL(href);
    if (action.language) {
      const got = String(await wc.executeJavaScript('navigator.languages[0]'));
      if (got !== action.language) return e2eFail(`expectBrowserPreview: language: navigator.languages[0] é "${got}", esperado "${action.language}" (nem o CDP nem a sessão mudaram o idioma)`);
    }
    page.showInactive();
    const failing = action.expect === 'failed';
    const ready = failing ? PLAYER_FAILED_JS(player) : `(() => { const p = document.querySelector(${JSON.stringify(player)}); return !!p && p.readyState === 2; })()`;
    while (!(await wc.executeJavaScript(ready))) {
      if (Date.now() > limit) return e2eFail(failing ? 'expectBrowserPreview: o player não mostrou o painel de falha' : 'expectBrowserPreview: o Ruffle não carregou o filme');
      await new Promise((r) => setTimeout(r, 100));
    }
    await wc.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
    if (action.rightClick) {
      const [x, y] = action.rightClick;
      sendView(wc, { type: 'mouseMove', x, y });
      await new Promise((r) => setTimeout(r, 120));
      sendView(wc, { type: 'mouseDown', x, y, button: 'right', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 80));
      sendView(wc, { type: 'mouseUp', x, y, button: 'right', clickCount: 1 });
      while (!(await wc.executeJavaScript(PLAYER_MENU_JS(player)))) {
        if (Date.now() > limit) return e2eFail('expectBrowserPreview: o menu do player não abriu com o botão direito');
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    await new Promise((r) => setTimeout(r, 400));
    if (action.playerTexts) checkPlayerTexts('expectBrowserPreview', String(await wc.executeJavaScript(PLAYER_TEXTS_JS(player))), action.playerTexts);
    await mkdir(dirname(action.screenshot), { recursive: true });
    await writeAtomic(action.screenshot, (await wc.capturePage()).toPNG());
  } finally {
    if (wc.debugger.isAttached()) wc.debugger.detach();
    page.destroy();
  }
}

/** O último ponto do mouse (px CSS, antes do zoom da página) que o `sendView` mandou a cada página: o `expectCursorSettles` lê o cursor onde o roteiro deixou o mouse. */
const lastMousePoint = new WeakMap<WebContents, { x: number; y: number }>();

/**
 * Manda o evento de entrada para a página. Os roteiros dão pontos em px CSS (como `getBoundingClientRect`); o `sendInputEvent` quer px da vista, que valem
 * o ponto × o fator do zoom da página (a Interface scale). Com zoom 1 (o e2e parte de 100%) nada muda.
 */
function sendView(c: WebContents, e: Parameters<WebContents['sendInputEvent']>[0]): void {
  if (e.type === 'mouseMove' || e.type === 'mouseDown' || e.type === 'mouseUp') lastMousePoint.set(c, { x: e.x, y: e.y });
  const f = c.getZoomFactor();
  if (f !== 1 && 'x' in e && typeof e.x === 'number' && typeof e.y === 'number') {
    const p = viewPoint({ x: e.x, y: e.y }, f);
    c.sendInputEvent({ ...e, x: p.x, y: p.y });
  } else c.sendInputEvent(e);
}

async function playActions(win: BrowserWindow, actions: Action[]) {
  const wc = win.webContents;
  // Os endereços de rede pedidos desde o começo do roteiro (a ação expectNoNetwork os confere); só se o roteiro a usa, para não tomar o único ouvinte da sessão à toa.
  const networkSeen: string[] = [];
  if (actions.some((a) => 'expectNoNetwork' in a)) {
    win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, callback) => {
      networkSeen.push(details.url);
      callback({});
    });
  }
  // Sem foco de página o Chromium não dispara blur nem focus nos campos: o roteiro precisa que a página esteja focada, como com o usuário.
  wc.focus();
  const tick = () => new Promise((r) => setTimeout(r, 40));
  const stageToClient = async () => {
    const box = await wc.executeJavaScript(
      `(() => { const c = document.querySelector('.stage'); const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, scale: Number(c.dataset.scale) || r.width / 550 }; })()`,
    );
    return ([x, y]: StagePoint) => ({ x: Math.round(box.x + x * box.scale), y: Math.round(box.y + y * box.scale) });
  };
  /** O ponto (em pixels da janela) na fração `at` (x, y; padrão o centro) da caixa do primeiro elemento que casa com o seletor e, se `text` vier, contém o texto; null se não há. */
  const pointIn = (selector: string, text?: string, at: [number, number] = [0.5, 0.5]): Promise<{ x: number; y: number } | null> =>
    wc.executeJavaScript(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text ?? '')}));
      if (!el) return null;
      // Rola o elemento para a vista (como o usuário faria): listas com rolagem própria, como a de FILTERS.
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width * ${at[0]}), y: Math.round(r.top + r.height * ${at[1]}) };
    })()`);
  /** Centro do primeiro elemento que casa com o seletor (e o texto); null se não há. */
  const centerOf = (selector: string, text?: string) => pointIn(selector, text);
  /** União das caixas de todos os elementos que casam com os seletores, mais `pad`, dentro da janela (o recorte da captura). */
  const clipRect = async (selectors: string[], pad: number) => {
    const box = await wc.executeJavaScript(`(() => {
      const boxes = ${JSON.stringify(selectors)}.flatMap((s) => [...document.querySelectorAll(s)].map((e) => e.getBoundingClientRect()));
      if (boxes.length === 0) return null;
      return {
        left: Math.min(...boxes.map((r) => r.left)), top: Math.min(...boxes.map((r) => r.top)),
        right: Math.max(...boxes.map((r) => r.right)), bottom: Math.max(...boxes.map((r) => r.bottom)),
        width: window.innerWidth, height: window.innerHeight,
      };
    })()`);
    if (!box) throw new Error(`screenshot clip: nada em ${selectors.join(', ')}`);
    // Sem arredondar aqui: o arredondamento para fora é do viewRect, em px da vista. Com escala 200% um palco em y 100,5 CSS é o pixel 201 da vista,
    // e subir para o inteiro CSS antes de multiplicar traria uma linha a mais em cada ponta. O 1e-3 absorve o ruído de ponto flutuante.
    const snap = (n: number) => Math.round(n * 1000) / 1000;
    const x = Math.max(0, snap(box.left - pad));
    const y = Math.max(0, snap(box.top - pad));
    return { x, y, width: Math.min(box.width, snap(box.right + pad)) - x, height: Math.min(box.height, snap(box.bottom + pad)) - y };
  };
  type Modifier = 'control' | 'shift' | 'alt' | 'isautorepeat' | 'leftbuttondown' | 'middlebuttondown';
  const modifiersOf = (a: { ctrl?: boolean; shift?: boolean; alt?: boolean }): Modifier[] => [
    ...(a.ctrl ? ['control' as const] : []),
    ...(a.shift ? ['shift' as const] : []),
    ...(a.alt ? ['alt' as const] : []),
  ];
  /** O arraste com o botão preso (`hold`): onde está o mouse e com quais modificadores. */
  let held: { at: { x: number; y: number }; modifiers: Modifier[] } | null = null;
  /** O botão do meio preso ao lado do esquerdo (ou sozinho): `path` e `click` com `middle` e `hold`; `{ up: true, middle: true }` o solta. */
  let heldMiddle: { at: { x: number; y: number }; modifiers: Modifier[] } | null = null;
  /** Os botões presos que o Chromium precisa saber nos movimentos e nos soltares de um acorde; vazio sem o meio envolvido, para não mudar os roteiros de hoje. */
  const chordButtons = (): ('leftbuttondown' | 'middlebuttondown')[] => (heldMiddle ? [...(held ? ['leftbuttondown' as const] : []), 'middlebuttondown' as const] : []);
  /** As teclas que um `key` com `hold` deixou apertadas e o `keyUp` ainda não soltou, cada uma com o modificador que vale (Control, Shift e Alt) ou null. */
  const heldKeys = new Map<string, Modifier | null>();
  const modifierOfKey = (key: string): Modifier | null => new Map<string, Modifier>([['control', 'control'], ['shift', 'shift'], ['alt', 'alt']]).get(key.toLowerCase()) ?? null;
  /** Os modificadores das teclas seguradas: vão junto nas teclas e nos movimentos do mouse que o roteiro manda enquanto elas estão apertadas. */
  const heldModifiers = (): Modifier[] => [...new Set([...heldKeys.values()].filter((m): m is Modifier => m !== null))];
  // As fases medidas pelo roteiro (perfBegin/perfEnd), na ordem, para o perfReport.
  const perfPhases: PerfPhase[] = [];
  // As variáveis de edição do documento de estresse gerado ({midLayer}, {bucketPoint}, {editStroke}) só se conhecem depois de gerá-lo: trocam-se nas ações seguintes.
  let editVars: Record<string, unknown> | null = null;
  // O `ifMissingFont` põe as ações dele logo depois de si.
  const queue = [...actions];
  for (let next = 0; next < queue.length; next++) {
    const original = queue[next]!;
    const action: Action = editVars ? substituteVars<Action>(original, editVars) : original;
    if ('comment' in action) {
      continue;
    } else if ('perfStart' in action) {
      await wc.executeJavaScript(COLLECTOR_SCRIPT);
    } else if ('stressDoc' in action) {
      if (action.stressDoc.generate) {
        // O gerador só carrega quando o roteiro o pede: o programa de verdade nunca o usa.
        const [{ stressDocument, cullEdgeDocument, stressEditVars }, { serializeDocument }] = await Promise.all([import('../core/stress'), import('../core/nfl')]);
        await mkdir(dirname(action.stressDoc.path), { recursive: true });
        const generate: StressParams | 'borda' = action.stressDoc.generate;
        const generated: ReturnType<typeof stressDocument> = generate === 'borda' ? cullEdgeDocument() : stressDocument(generate);
        if (generate !== 'borda') editVars = { ...stressEditVars(generated) };
        await writeAtomic(action.stressDoc.path, serializeDocument(generated));
      }
      dialogAnswers.open.push({ path: action.stressDoc.path });
    } else if ('acervo' in action) {
      for (const failure of await runAcervoAction(wc, action.acervo)) e2eFail(`acervo: ${failure}`);
    } else if ('stageCache' in action) {
      await drawCacheProbeAction(wc, `window.probeDrawCache.set(${action.stageCache ? 'true' : 'false'})`, 'stageCache');
      await wc.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
    } else if ('undoCeiling' in action) {
      await undoCeilingProbeAction(wc, `window.probeUndoCeiling.set(${action.undoCeiling === null ? 'null' : String(action.undoCeiling)})`, 'undoCeiling');
      await wc.executeJavaScript(TWO_FRAMES);
    } else if ('expectUndoMemory' in action) {
      await wc.executeJavaScript(TWO_FRAMES);
      const got = (await undoCeilingProbeAction(wc, 'window.probeUndoCeiling.stats()', 'expectUndoMemory')) as { ceiling: number; total: number; documentBytes: number; steps: number[]; removed: number; warnings: number; onlyCurrentSteps: boolean } | null;
      if (got) {
        const want = action.expectUndoMemory;
        const read = JSON.stringify(got);
        if (want.removed !== undefined) {
          const [lo, hi] = Array.isArray(want.removed) ? want.removed : [want.removed, want.removed];
          if (!(got.removed >= lo && got.removed <= hi)) e2eFail(`expectUndoMemory: removed é ${got.removed}, esperado ${Array.isArray(want.removed) ? `de ${lo} a ${hi}` : lo} (lido: ${read})`);
        }
        if (want.warnings !== undefined && got.warnings !== want.warnings) e2eFail(`expectUndoMemory: warnings é ${got.warnings}, esperado ${want.warnings} (lido: ${read})`);
        if (want.withinCeiling && !(got.total <= got.ceiling || got.onlyCurrentSteps)) e2eFail(`expectUndoMemory: a soma ${got.total} passa do teto ${got.ceiling} e ainda há passos a tirar (lido: ${read})`);
        if (want.stepMaxFraction !== undefined) {
          const worst = Math.max(0, ...got.steps);
          if (worst > want.stepMaxFraction * got.documentBytes) e2eFail(`expectUndoMemory: o maior passo (${worst}) passa de ${want.stepMaxFraction} do Snapshot (${got.documentBytes}) (lido: ${read})`);
        }
      }
    } else if ('stageCanvas' in action) {
      const cropJson = JSON.stringify(action.crop ?? null);
      const cropped = `(() => { const p = document.querySelector('.stage-paint'); const [x, y, w, h] = (p.dataset.stageBox || '0 0 0 0').split(' ').map((v) => Math.round(Number(v))); const r = ${cropJson}; const [x0, y0, x1, y1] = r || [0, 0, w, h]; const c = document.createElement('canvas'); c.width = x1 - x0; c.height = y1 - y0; c.getContext('2d').drawImage(p, x + x0, y + y0, x1 - x0, y1 - y0, 0, 0, x1 - x0, y1 - y0); return c.toDataURL('image/png'); })()`;
      const url = (await drawCacheProbeAction(wc, action.stageBox ? cropped : `document.querySelector('.stage-paint').toDataURL('image/png')`, 'stageCanvas')) as string | null;
      if (!url) e2eFail('stageCanvas: o canvas .stage-paint não existe');
      else {
        const png = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
        await mkdir(dirname(action.stageCanvas), { recursive: true });
        await writeAtomic(action.stageCanvas, png);
        await writeAtomic(action.copyTo, png);
      }
    } else if ('videoHold' in action || 'videoReset' in action || 'videoFail' in action || 'videoBudget' in action || 'waitVideo' in action || 'expectVideo' in action) {
      await videoProbeAction(wc, action);
    } else if ('drawCacheReset' in action) {
      await drawCacheProbeAction(wc, 'window.probeDrawCache.reset()', 'drawCacheReset');
    } else if ('expectDrawCache' in action) {
      const got = (await drawCacheProbeAction(wc, 'window.probeDrawCache.stats()', 'expectDrawCache')) as Record<string, number> | null;
      if (got) {
        for (const [key, want] of Object.entries(action.expectDrawCache)) {
          const value = got[key]!;
          const [lo, hi] = Array.isArray(want) ? want : [want, want];
          if (!(value >= lo && value <= hi)) e2eFail(`expectDrawCache: ${key} é ${value}, esperado ${Array.isArray(want) ? `de ${lo} a ${hi}` : lo} (lido: ${JSON.stringify(got)})`);
        }
      }
    } else if ('stageLayers' in action) {
      await stagePaintProbeAction(wc, `window.probeStagePaint.set(${action.stageLayers ? 'true' : 'false'})`, 'stageLayers');
      await wc.executeJavaScript(TWO_FRAMES);
    } else if ('stagePaintReset' in action) {
      await stagePaintProbeAction(wc, 'window.probeStagePaint.reset()', 'stagePaintReset');
    } else if ('expectStagePaint' in action) {
      await wc.executeJavaScript(TWO_FRAMES);
      const got = (await stagePaintProbeAction(wc, 'window.probeStagePaint.stats()', 'expectStagePaint')) as Record<string, number> | null;
      if (got) {
        console.log(`expectStagePaint: ${JSON.stringify(got)}`);
        for (const [key, wanted] of Object.entries(action.expectStagePaint)) {
          if (key === 'lastEditMiss' || key === 'belowReady') {
            const read = (got as Record<string, unknown>)[key];
            if (read !== wanted) e2eFail(`expectStagePaint: ${key} é ${JSON.stringify(read)}, esperado ${JSON.stringify(wanted)} (lido: ${JSON.stringify(got)})`);
            continue;
          }
          const want = wanted as number | [number, number];
          const value = got[key]!;
          const [lo, hi] = Array.isArray(want) ? want : [want, want];
          if (!(value >= lo && value <= hi)) e2eFail(`expectStagePaint: ${key} é ${value}, esperado ${Array.isArray(want) ? `de ${lo} a ${hi}` : lo} (lido: ${JSON.stringify(got)})`);
        }
      }
    } else if ('frameCache' in action) {
      await frameCacheProbeAction(wc, `window.probeFrameCache.set(${action.frameCache ? 'true' : 'false'})`, 'frameCache');
      await wc.executeJavaScript(TWO_FRAMES);
    } else if ('framePrefetch' in action) {
      await frameCacheProbeAction(wc, `window.probeFrameCache.prefetch(${action.framePrefetch ? 'true' : 'false'})`, 'framePrefetch');
    } else if ('frameCacheClear' in action) {
      await frameCacheProbeAction(wc, 'window.probeFrameCache.clear()', 'frameCacheClear');
    } else if ('frameCacheRedraw' in action) {
      await frameCacheProbeAction(wc, 'window.probeFrameCache.redraw()', 'frameCacheRedraw');
      await wc.executeJavaScript(TWO_FRAMES);
    } else if ('frameCacheReset' in action) {
      await frameCacheProbeAction(wc, 'window.probeFrameCache.reset()', 'frameCacheReset');
    } else if ('expectFrameCache' in action) {
      await wc.executeJavaScript(TWO_FRAMES);
      const got = (await frameCacheProbeAction(wc, 'window.probeFrameCache.stats()', 'expectFrameCache')) as Record<string, number | string> | null;
      if (got) {
        console.log(`expectFrameCache: ${JSON.stringify(got)}`);
        for (const [key, want] of Object.entries(action.expectFrameCache)) {
          if (key === 'prefetch') {
            const ok = Array.isArray(want) ? want : [want];
            if (!ok.includes(got.prefetch as string)) e2eFail(`expectFrameCache: prefetch é ${String(got.prefetch)}, esperado ${ok.join(' ou ')} (lido: ${JSON.stringify(got)})`);
            continue;
          }
          const value = got[key] as number;
          const [lo, hi] = (Array.isArray(want) ? want : [want, want]) as [number, number];
          if (!(value >= lo && value <= hi)) e2eFail(`expectFrameCache: ${key} é ${value}, esperado ${Array.isArray(want) ? `de ${lo} a ${hi}` : lo} (lido: ${JSON.stringify(got)})`);
        }
      }
    } else if ('expectPerfMedian' in action) {
      const { phases, than, maxMs } = action.expectPerfMedian;
      const pick = (prefix: string) => perfPhases.filter((p) => p.name.startsWith(prefix)).map((p) => p.ms);
      const a = pick(phases);
      const b = pick(than);
      if (a.length === 0 || b.length === 0) e2eFail(`expectPerfMedian: sem fases "${a.length === 0 ? phases : than}"`);
      else {
        const diff = median(a) - median(b);
        console.log(`expectPerfMedian: mediana ${phases} ${median(a).toFixed(2)} ms, ${than} ${median(b).toFixed(2)} ms, diferença ${diff.toFixed(2)} ms (máximo ${maxMs})`);
        if (!(diff <= maxMs)) e2eFail(`expectPerfMedian: ${phases} passa ${diff.toFixed(2)} ms de ${than} (máximo ${maxMs} ms)`);
      }
    } else if ('moveHeld' in action) {
      const base = held ?? heldMiddle;
      if (!base) throw new Error('moveHeld: nenhum arraste com o botão preso (hold)');
      const toClient = await stageToClient();
      let at: { x: number; y: number } = base.at;
      for (const b of action.moveHeld.map(toClient)) {
        const a = at;
        for (let k = 1; k <= 4; k++) {
          await tick();
          sendView(wc, { type: 'mouseMove', x: Math.round(a.x + ((b.x - a.x) * k) / 4), y: Math.round(a.y + ((b.y - a.y) * k) / 4), button: heldMiddle && !held ? 'middle' : 'left', modifiers: [...base.modifiers, ...(heldMiddle ? chordButtons() : ['leftbuttondown' as const])] });
        }
        at = { x: Math.round(b.x), y: Math.round(b.y) };
      }
      if (held) held = { at, modifiers: held.modifiers };
      if (heldMiddle) heldMiddle = { at, modifiers: heldMiddle.modifiers };
    } else if ('wheel' in action) {
      const p = (await stageToClient())(action.wheel);
      sendView(wc, { type: 'mouseWheel', x: Math.round(p.x), y: Math.round(p.y), deltaX: action.deltaX ?? 0, deltaY: action.deltaY, modifiers: held ? [...held.modifiers, 'leftbuttondown', ...chordButtons().filter((b) => b !== 'leftbuttondown')] : [] });
      await wc.executeJavaScript(TWO_FRAMES);
    } else if ('deviceScale' in action) {
      if (action.deviceScale === null) wc.disableDeviceEmulation();
      else {
        const [w = 0, h = 0] = win.getContentSize();
        wc.enableDeviceEmulation({ screenPosition: 'desktop', screenSize: { width: w, height: h }, viewPosition: { x: 0, y: 0 }, deviceScaleFactor: action.deviceScale, viewSize: { width: w, height: h }, scale: 1 });
      }
      // A emulação troca o devicePixelRatio sem avisar a página (nem matchMedia nem resize); numa troca de tela de verdade o `matchMedia` avisa. O roteiro avisa pelo `resize`.
      await wc.executeJavaScript("window.dispatchEvent(new Event('resize'))");
      await wc.executeJavaScript(TWO_FRAMES);
      console.log(`deviceScale: devicePixelRatio ${await wc.executeJavaScript('window.devicePixelRatio')}`);
    } else if ('perfBegin' in action) {
      await wc.executeJavaScript(beginScript(action.perfBegin));
      // Quantas exportações a sonda já registrou: o exportSpan do perfEnd soma só as que vieram depois.
      exportRunsAtBegin.set(action.perfBegin, ((await wc.executeJavaScript('window.probeExport ? window.probeExport.stats().runs.length : 0')) as number) ?? 0);
    } else if ('perfEnd' in action) {
      const raw = (await wc.executeJavaScript(endScript(action.perfEnd))) as RawPhase | null;
      if (!raw) e2eFail(`perfEnd: a fase ${action.perfEnd} não foi aberta`);
      else {
        const phase = phaseOf(action.perfEnd, raw, { ...(action.frames ? { frames: true } : {}), ...(action.playback ? { playback: action.playback } : {}) });
        if (action.paint) {
          const paints = (await wc.executeJavaScript(
            `(() => { const st = window.__nfPerf; const b = st ? st.marks[${JSON.stringify(action.perfEnd)}] : undefined; const probe = window.probeStagePaint; if (!probe || b === undefined) return []; return probe.stats().docPaints.filter((p) => p.t >= b).map((p) => ({ ms: p.ms, decision: p.decision })); })()`,
          )) as { ms: number; decision: string }[];
          const decisions: Record<string, number> = {};
          for (const q of paints) decisions[q.decision] = (decisions[q.decision] ?? 0) + 1;
          phase.paint = { count: paints.length, mean: paints.length ? paints.reduce((a, q) => a + q.ms, 0) / paints.length : 0, max: paints.reduce((a, q) => Math.max(a, q.ms), 0), decisions };
          console.log(`perfEnd ${action.perfEnd}: paint ${JSON.stringify(phase.paint)}`);
        }
        if (action.exportSpan) {
          const runs = (await exportProbeAction(wc, 'window.probeExport.stats().runs', 'perfEnd exportSpan')) as ExportProbeRead['runs'] | null;
          const mine = (runs ?? []).slice(exportRunsAtBegin.get(action.perfEnd) ?? 0);
          if (mine.length === 0) e2eFail(`perfEnd: a fase ${action.perfEnd} não registrou exportação (exportSpan)`);
          phase.exportMs = mine.reduce((sum, r) => sum + ((r.marks?.done ?? 0) - (r.marks?.start ?? 0)), 0);
          console.log(`perfEnd ${action.perfEnd}: exportMs ${Math.round(phase.exportMs)} (${mine.length} exportação(ões): ${mine.map((r) => `${r.kind} ${r.origin}`).join(', ')})`);
        }
        perfPhases.push(phase);
        if (action.maxSkipped !== undefined && phase.playback && phase.playback.skipped.length > action.maxSkipped) {
          e2eFail(`perfEnd: ${action.perfEnd} perdeu ${phase.playback.skipped.length} quadro(s) (máximo ${action.maxSkipped}): ${phase.playback.skipped.join(', ')}`);
        }
      }
    } else if ('perfReport' in action) {
      const page = (await wc.executeJavaScript(PAGE_ENV_SCRIPT)) as Pick<PerfEnv, 'devicePixelRatio' | 'stagePixels' | 'window'>;
      const report: PerfRun = { kind: app.isPackaged ? 'package' : 'dev', scale: measureScale > 0 ? measureScale : 1, launchMs: launchMs ?? 0, env: { ...(await processEnv()), ...page }, phases: perfPhases };
      await mkdir(dirname(action.perfReport), { recursive: true });
      await writeAtomic(action.perfReport, JSON.stringify(report, null, 2));
    } else if ('waitFor' in action) {
      const deadline = Date.now() + (action.timeout ?? 30000);
      const probe = `(() => {
        const els = [...document.querySelectorAll(${JSON.stringify(action.waitFor)})];
        return els.some((e) => ${action.text !== undefined ? `e.textContent.includes(${JSON.stringify(action.text)})` : 'true'} && ${action.equals !== undefined ? `e.textContent.trim() === ${JSON.stringify(String(action.equals))}` : 'true'});
      })()`;
      for (;;) {
        const found = (await wc.executeJavaScript(probe)) as boolean;
        if (found !== !!action.absent) break;
        if (Date.now() > deadline) {
          e2eFail(`waitFor: ${action.waitFor} ${action.text ?? action.equals ?? ''} ${action.absent ? 'não saiu' : 'não apareceu'} em ${action.timeout ?? 30000} ms`);
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
    } else if ('waitForFile' in action) {
      const deadline = Date.now() + (action.timeout ?? 120000);
      let last = -1;
      for (;;) {
        const size = existsSync(action.waitForFile) ? statSync(action.waitForFile).size : -1;
        if (size > 0 && size === last) break;
        last = size;
        if (Date.now() > deadline) {
          e2eFail(`waitForFile: ${action.waitForFile} não ficou pronto em ${action.timeout ?? 120000} ms`);
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
    } else if ('deleteFile' in action) {
      await rm(action.deleteFile, { force: true });
    } else if ('makeDir' in action) {
      await mkdir(action.makeDir, { recursive: true });
    } else if ('copyFile' in action) {
      await mkdir(dirname(action.copyFile.to), { recursive: true });
      await writeAtomic(action.copyFile.to, await readFile(action.copyFile.from));
    } else if ('updateCycle' in action) {
      if (!updater) e2eFail('updateCycle: não há atualizador neste modo');
      else {
        await updater.cycle();
        await updater.whenIdle();
      }
    } else if ('expectUpdate' in action) {
      if (!updater) e2eFail('expectUpdate: não há atualizador neste modo');
      else {
        const snap = updater.snapshot() as unknown as Record<string, unknown>;
        for (const [k, want] of Object.entries(action.expectUpdate)) {
          if (JSON.stringify(snap[k]) !== JSON.stringify(want)) e2eFail(`expectUpdate: ${k} é ${JSON.stringify(snap[k])}, esperado ${JSON.stringify(want)}`);
        }
      }
    } else if ('expectExit' in action) {
      exitExpectation = action.expectExit;
    } else if ('expectBrowserPreview' in action) {
      await expectBrowserPreviewAction(action);
    } else if ('nextTestMovieBytes' in action) {
      nextTestMovieBytes = await readFile(action.nextTestMovieBytes);
    } else if ('expectTestMoviePlayer' in action) {
      await expectTestMoviePlayerAction(action.expectTestMoviePlayer);
    } else if ('compareImages' in action) {
      await compareImagesAction(action);
    } else if ('swfShot' in action) {
      await swfShotAction(action);
    } else if ('htmlCanvas' in action) {
      await htmlCanvasAction(action);
    } else if ('htmlCanvasOpenings' in action) {
      await htmlCanvasOpeningsAction(wc, action.htmlCanvasOpenings);
    } else if ('expectHtmlLayout' in action) {
      await expectHtmlLayoutAction(action.expectHtmlLayout);
    } else if ('htmlCanvasCompare' in action) {
      await htmlCanvasCompareAction(wc, action.htmlCanvasCompare);
    } else if ('htmlCanvasPointer' in action) {
      await htmlCanvasPointerAction(wc, action.htmlCanvasPointer);
    } else if ('htmlSlide' in action) {
      await htmlSlideAction(action.htmlSlide);
    } else if ('htmlScroll' in action) {
      await htmlScrollAction(action.htmlScroll);
    } else if ('cssVars' in action) {
      const refused = (await wc.executeJavaScript(`(() => {
        const root = document.documentElement;
        const css = getComputedStyle(root);
        const refused = [];
        for (const [name, value] of Object.entries(${JSON.stringify(action.cssVars)})) {
          if (!name.startsWith('--') || !css.getPropertyValue(name).trim()) refused.push(name);
          else root.style.setProperty(name, value);
        }
        return refused;
      })()`)) as string[];
      for (const name of refused) e2eFail(`cssVars: "${name}" não começa com "--" ou não existe no :root`);
      await wc.executeJavaScript(TWO_FRAMES);
      console.log(`cssVars: ${Object.keys(action.cssVars).length - refused.length} token(s) trocado(s) no :root`);
    } else if ('htmlCanvasKey' in action) {
      const page = htmlSlidesTarget();
      if (page) {
        page.wc.sendInputEvent({ type: 'keyDown', keyCode: action.htmlCanvasKey });
        page.wc.sendInputEvent({ type: 'keyUp', keyCode: action.htmlCanvasKey });
        await sleep(100);
      }
    } else if ('expectPageSound' in action) {
      const want = action.expectPageSound;
      const got = await onHtmlPage<{ has: boolean; on: boolean; contexts: number }>(
        '(() => { const s = window.CanvasPlayer.state().sound; return { has: !!s, on: !!(s && s.on), contexts: window.__nfContexts }; })()',
      );
      if (got) {
        if (want.has !== undefined && got.has !== want.has) e2eFail(`expectPageSound: a página ${got.has ? 'tem' : 'não tem'} som`);
        if (want.on !== undefined && got.on !== want.on) e2eFail(`expectPageSound: a saída ${got.on ? 'está' : 'não está'} aberta`);
        if (want.on === false && got.contexts !== 0) e2eFail(`expectPageSound: ${got.contexts} AudioContext antes do gesto`);
        console.log(`expectPageSound: has ${got.has}, on ${got.on}, contextos ${got.contexts}`);
      }
    } else if ('recordSound' in action && action.recordSound === 'page') {
      const page = htmlSlidesTarget();
      if (page) await page.wc.executeJavaScript(PAGE_SOUND_PROBE);
    } else if ('recordSound' in action) {
      recordMovieSound = action.recordSound === 'testMovie';
      if (!recordMovieSound) {
        wc.setAudioMuted(true);
        await wc.executeJavaScript('window.probeSound.start()').catch(async (error: unknown) => {
          if (await noSoundOutput(wc)) throw new E2eSkip('sem saída de som');
          throw error;
        });
      }
    } else if ('expectSound' in action) {
      await expectSoundAction(wc, action.expectSound);
    } else if ('slowDraw' in action) {
      await wc.executeJavaScript(SLOW_DRAW_JS(action.slowDraw));
    } else if ('expectStageBorder' in action) {
      await expectStageBorderAction(wc, action);
    } else if ('expectDialogLayout' in action) {
      await expectDialogLayoutAction(wc, action);
    } else if ('expectIconTones' in action) {
      await expectIconTonesAction(wc, action.expectIconTones);
    } else if ('expectTabStrip' in action) {
      await expectTabStripAction(wc, action.expectTabStrip);
    } else if ('expectPixels' in action) {
      await expectPixelsAction(wc, action.expectPixels);
    } else if ('expectFillDots' in action) {
      await expectFillDotsAction(action);
    } else if ('expectTextBackdrop' in action) {
      await expectTextBackdropAction(wc, action);
    } else if ('compareGif' in action) {
      await compareGifAction(action);
    } else if ('compareVideo' in action) {
      await compareVideoAction(action);
    } else if ('printDialog' in action) {
      printAnswers.push({ answer: action.printDialog, ...(action.pdf ? { pdf: action.pdf } : {}), ...(action.pages !== undefined ? { pages: action.pages } : {}), ...(action.media ? { media: action.media } : {}), ...(action.firstPage ? { firstPage: action.firstPage } : {}) });
    } else if ('colorDialog' in action) {
      colorAnswers.push({ answer: action.colorDialog, ...(action.initial !== undefined ? { initial: action.initial } : {}) });
    } else if ('dialog' in action && action.dialog === 'import') {
      importAnswers.push({ paths: action.cancel ? null : (action.paths ?? []), ...(action.expectTitle ? { expectTitle: action.expectTitle } : {}), ...(action.expectDir ? { expectDir: action.expectDir } : {}) });
    } else if ('dialog' in action) {
      dialogAnswers[action.dialog].push({ path: action.cancel ? null : (action.path ?? null), ...(action.expectDir !== undefined ? { expectDir: action.expectDir } : {}), ...(action.expectName !== undefined ? { expectName: action.expectName } : {}), ...(action.expectFilters !== undefined ? { expectFilters: action.expectFilters } : {}) });
    } else if ('captureTestMovie' in action) {
      if (!testMovie) throw new Error('captureTestMovie: a janela do Test Movie não está aberta');
      await Promise.race([testMovie.ready, new Promise((_r, rej) => setTimeout(() => rej(new Error('captureTestMovie: o Test Movie não desenhou o primeiro quadro')), 20000))]);
      await new Promise((r) => setTimeout(r, 250));
      const png = (await testMovie.contents.capturePage()).toPNG();
      await mkdir(dirname(action.captureTestMovie), { recursive: true });
      await writeAtomic(action.captureTestMovie, png);
      if (action.copyTo) await writeAtomic(action.copyTo, png);
    } else if ('expectTestMovie' in action) {
      const want = action.expectTestMovie;
      // O que a janela (ou a aba) mostra: a página de uma apresentação ou o filme no Ruffle.
      const shown = testMovie ? (testMovie.slidesId !== null ? 'slides' : 'swf') : null;
      if (want === null) {
        if (testMovie) e2eFail('expectTestMovie: a janela do Test Movie continua aberta');
      } else if (!testMovie) e2eFail('expectTestMovie: a janela do Test Movie não está aberta');
      else if ('tab' in want) {
        if (!testMovie.view) e2eFail('expectTestMovie: o filme abriu numa janela, esperado numa aba');
        else if (testMovie.request.title !== want.title) e2eFail(`expectTestMovie: título "${testMovie.request.title}", esperado "${want.title}"`);
        if (want.kind !== undefined && want.kind !== shown) e2eFail(`expectTestMovie: o Test Movie mostra ${shown}, esperado ${want.kind}`);
        const others = BrowserWindow.getAllWindows().filter((w) => w !== mainWindow).length;
        if (others > 0) e2eFail(`expectTestMovie: ${others} janela(s) nova(s) abriram, esperado nenhuma`);
      } else {
        const w = testMovie.win;
        if (!w) {
          e2eFail('expectTestMovie: o filme abriu numa aba, esperado numa janela');
          continue;
        }
        const [cw, ch] = w.getContentSize();
        if (w.getTitle() !== want.title) e2eFail(`expectTestMovie: título "${w.getTitle()}", esperado "${want.title}"`);
        if (want.content && (cw !== want.content[0] || ch !== want.content[1])) e2eFail(`expectTestMovie: área ${cw}x${ch}, esperado ${want.content.join('x')}`);
        if (want.kind !== undefined && want.kind !== shown) e2eFail(`expectTestMovie: o Test Movie mostra ${shown}, esperado ${want.kind}`);
        if (want.centered && mainWindow) {
          const at = testMovieBounds(mainWindow.getBounds(), w.getBounds());
          const b = w.getBounds();
          if (Math.abs(at.x - b.x) > 1 || Math.abs(at.y - b.y) > 1) e2eFail(`expectTestMovie: janela em ${b.x},${b.y}, centrada seria ${at.x},${at.y}`);
        }
      }
    } else if ('testMovieMenu' in action) {
      if (!testMovie) throw new Error('testMovieMenu: a janela do Test Movie não está aberta');
      const hit = findMovieMenuItem(testMovie.menus, action.testMovieMenu);
      if (!hit || !hit.enabled || !hit.command) throw new Error(`testMovieMenu: o item "${action.testMovieMenu}" não existe ou está cinza`);
      if (hit.command.kind === 'close') testMovie.close();
      else {
        sendMovieCommand(testMovie, hit.command);
        await new Promise((r) => setTimeout(r, 300));
      }
    } else if ('expectTestMovieMenu' in action) {
      if (!testMovie) {
        e2eFail('expectTestMovieMenu: a janela do Test Movie não está aberta');
        continue;
      }
      for (const [id, want] of Object.entries(action.expectTestMovieMenu)) {
        const hit = findMovieMenuItem(testMovie.menus, id);
        if (!hit) e2eFail(`expectTestMovieMenu: o item "${id}" não existe`);
        else {
          if (want.label !== undefined && hit.label.replace('&', '') !== want.label) e2eFail(`expectTestMovieMenu: "${id}" tem o rótulo "${hit.label}", esperado "${want.label}"`);
          if (want.enabled !== undefined && hit.enabled !== want.enabled) e2eFail(`expectTestMovieMenu: "${id}" enabled ${hit.enabled}, esperado ${want.enabled}`);
          if (want.checked !== undefined && (hit.checked ?? false) !== want.checked) e2eFail(`expectTestMovieMenu: "${id}" checked ${hit.checked ?? false}, esperado ${want.checked}`);
        }
      }
    } else if ('expectBoxes' in action) {
      const ref = JSON.parse(await readFile(action.expectBoxes, 'utf8')) as { panelLocal: Record<string, unknown> };
      const prefix = action.prefix ?? 'scene';
      const tolerance = action.tolerance ?? 2;
      const boxes: Record<string, number[]> = {};
      for (const [key, value] of Object.entries(ref.panelLocal)) {
        if (Array.isArray(value) && value.length === 4 && value.every((n) => typeof n === 'number')) boxes[key] = value as number[];
        else if (key === 'buttons' && Array.isArray(value)) for (const b of value as { id: string; box: number[] }[]) boxes[b.id] = b.box;
      }
      const found = (await wc.executeJavaScript(`(() => {
        const root = document.querySelector(${JSON.stringify(action.root)});
        if (!root) return null;
        const r = root.getBoundingClientRect();
        const out = {};
        for (const key of ${JSON.stringify(Object.keys(boxes))}) {
          const e = document.querySelector('[data-layout="' + ${JSON.stringify(prefix)} + '.' + key + '"]');
          if (e) { const b = e.getBoundingClientRect(); out[key] = [b.left - r.left, b.top - r.top, b.width, b.height]; }
        }
        return out;
      })()`)) as Record<string, number[]> | null;
      if (!found) e2eFail(`expectBoxes: nada em ${action.root}`);
      else {
        // Só as caixas que a interface já marca com data-layout contam; titleBarLine e o botão do menu do painel não têm elemento próprio.
        const required = ['titleBar', 'tabStrip', 'list', 'firstRow', 'rowIcon', 'footer', 'addScene', 'duplicateScene', 'deleteScene', 'horizontalScrollbar'].filter((k) => k in boxes);
        for (const key of required) if (!(key in found)) e2eFail(`expectBoxes: sem data-layout "${prefix}.${key}"`);
        for (const [key, mine] of Object.entries(found)) {
          const want = boxes[key]!;
          if (mine.some((v, i) => Math.abs(v - want[i]!) > tolerance)) e2eFail(`expectBoxes: ${key} em [${mine.map((v) => Math.round(v * 10) / 10).join(', ')}], esperado [${want.join(', ')}] (±${tolerance})`);
        }
      }
    } else if ('expectTexts' in action) {
      const found = (await wc.executeJavaScript(`Array.from(document.querySelectorAll(${JSON.stringify(action.expectTexts)})).map((e) => (e.textContent || '').trim())`)) as string[];
      if (JSON.stringify(found) !== JSON.stringify(action.texts)) e2eFail(`expectTexts: ${action.expectTexts} tem ${JSON.stringify(found)}, esperado ${JSON.stringify(action.texts)}`);
    } else if ('expectFile' in action) {
      const dir = dirname(action.expectFile);
      const base = action.expectFile.slice(dir.length + 1);
      const escaped = base.replace(/[.+?^${}()|[\]\\]/g, (c) => `\\${c}`);
      const pattern = new RegExp(`^${escaped.replace(/\*/g, '.*')}$`);
      const names = existsSync(dir) ? (await readdir(dir)).filter((n) => pattern.test(n)) : [];
      if (action.absent) {
        if (names.length) e2eFail(`expectFile: ${names[0]} existe e não devia`);
      } else if (!names.length) e2eFail(`expectFile: nenhum arquivo ${action.expectFile}`);
      else {
        const bytes = await readFile(join(dir, names[0]!));
        if (action.signature && bytes.toString('latin1', 0, action.signature.length) !== action.signature) e2eFail(`expectFile: ${names[0]} começa com ${bytes.toString('latin1', 0, 3)}, esperado ${action.signature}`);
        // O .reg do Windows é UTF-16 LE com BOM.
        const text = bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.toString('utf16le', 2) : bytes.toString('utf8');
        for (const needle of action.contains ?? []) if (!text.includes(needle)) e2eFail(`expectFile: ${names[0]} não contém ${needle}`);
        for (const needle of action.lacks ?? []) if (text.includes(needle)) e2eFail(`expectFile: ${names[0]} contém ${needle}`);
        if (action.lastByte !== undefined && bytes.at(-1) !== action.lastByte) e2eFail(`expectFile: ${names[0]} termina em ${bytes.at(-1)}, esperado ${action.lastByte}`);
      }
    } else if ('typeText' in action) {
      // O valor que veio de uma variável do roteiro (um número) também se digita.
      await win.webContents.insertText(String(action.typeText));
      await new Promise((r) => setTimeout(r, 60));
    } else if ('compose' in action) {
      // O IME de verdade não existe na máquina: o protocolo do Chromium monta a composição e a confirmação.
      const dbg = win.webContents.debugger;
      if (!dbg.isAttached()) dbg.attach('1.3');
      await dbg.sendCommand('Input.imeSetComposition', { text: action.compose, selectionStart: action.compose.length, selectionEnd: action.compose.length });
      await new Promise((r) => setTimeout(r, 80));
      await dbg.sendCommand('Input.insertText', { text: action.commit });
      await new Promise((r) => setTimeout(r, 60));
    } else if ('setClip' in action) {
      await clipboard.writeText(action.setClip);
    } else if ('expectClip' in action) {
      const got = await clipboard.readText();
      const lf = (t: string) => t.replace(/\r\n/g, '\n');
      if (lf(got) !== lf(action.expectClip)) e2eFail(`área de transferência: ${JSON.stringify(got)}, esperado ${JSON.stringify(action.expectClip)}`);
    } else if ('clipImage' in action) {
      const c = action.clipImage;
      if (process.platform !== 'win32') e2eFail('clipImage: só no Windows');
      else {
        const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(app.getAppPath(), 'tools', 'clip-image.ps1')];
        if (c.set !== undefined) args.push('-Set', resolve(process.cwd(), c.set), ...(c.only?.length ? ['-Only', c.only.join(',')] : []));
        else if (c.png !== undefined && c.make?.length) args.push('-Png', resolve(process.cwd(), c.png), '-Make', c.make.join(','));
        else e2eFail('clipImage: precisa de set ou de png + make');
        if (args.length > 6) {
          const code = await new Promise<number | null>((resolveCode) => {
            const child = spawn('powershell.exe', args, { stdio: 'ignore', windowsHide: true });
            child.on('error', () => resolveCode(null));
            child.on('exit', resolveCode);
          });
          if (code !== 0) e2eFail(`clipImage: o script saiu com ${code}`);
        }
      }
    } else if ('expectClipImage' in action) {
      const has = await clipboard.has('image/png');
      if (has !== action.expectClipImage) e2eFail(`expectClipImage: a área de transferência ${has ? 'tem' : 'não tem'} imagem, esperado ${action.expectClipImage}`);
    } else if ('launch' in action) {
      await launchAction(action);
    } else if ('cli' in action) {
      await cliAction(action);
    } else if ('autoRecoveryNow' in action) {
      const result = await recoveryNowRequest(wc);
      const want = action.autoRecoveryNow;
      if (!result) e2eFail('autoRecoveryNow: o renderer não respondeu');
      else {
        // Uma cópia por documento com asterisco (`wrote` falso = o texto não mudou desde a última, que já está no disco).
        if (want.expectCopies !== undefined && result.copies.length !== want.expectCopies) e2eFail(`autoRecoveryNow: ${result.copies.length} cópia(s), esperado ${want.expectCopies}`);
        const worst = result.copies.reduce((m, c) => Math.max(m, c.ms), 0);
        if (want.maxMs !== undefined && worst > want.maxMs) e2eFail(`autoRecoveryNow: a cópia tomou ${worst.toFixed(1)} ms da thread da interface (máximo ${want.maxMs})`);
        perfPhases.push({ name: 'auto-recovery', ms: worst });
      }
    } else if ('simulateCrash' in action) {
      app.exit(e2eFailed ? 1 : 0);
    } else if ('mcpClient' in action) {
      await mcpClientAction(action);
    } else if ('mcpClientWait' in action) {
      await mcpClientWaitAction(action.mcpClientWait, action.timeout);
    } else if ('exportWorker' in action) {
      await exportProbeAction(wc, `window.probeExport.set({ worker: ${action.exportWorker ? 'true' : 'false'} })`, 'exportWorker');
    } else if ('exportAudio' in action) {
      await exportProbeAction(wc, `window.probeExport.set({ audio: ${action.exportAudio ? 'true' : 'false'} })`, 'exportAudio');
    } else if ('exportHash' in action) {
      await exportProbeAction(wc, `window.probeExport.set({ hash: ${action.exportHash ? 'true' : 'false'} })`, 'exportHash');
    } else if ('expectExport' in action) {
      await expectExportAction(wc, action.expectExport);
    } else if ('expectSameBytes' in action) {
      await expectSameBytesAction(action.expectSameBytes);
    } else if ('holdPort' in action) {
      await holdPortAction(action.holdPort);
    } else if ('expectPort' in action) {
      await expectPortAction(action.expectPort, action.listening);
    } else if ('minimize' in action) {
      win.minimize();
      await new Promise((r) => setTimeout(r, 200));
    } else if ('expectWindow' in action) {
      const want = action.expectWindow;
      const windowProblem = (): string | null => {
        if (want.title !== undefined && win.getTitle() !== want.title) return `título "${win.getTitle()}", esperado "${want.title}"`;
        if (want.minimized !== undefined && win.isMinimized() !== want.minimized) return `minimizada = ${win.isMinimized()}, esperado ${want.minimized}`;
        if (want.maximized !== undefined && win.isMaximized() !== want.maximized) return `maximizada = ${win.isMaximized()}, esperado ${want.maximized}`;
        return null;
      };
      // Com `timeout` repete de 50 em 50 ms (o sistema maximiza e restaura depois do clique).
      const windowUntil = Date.now() + (want.timeout ?? 0);
      while (windowProblem() !== null && Date.now() < windowUntil) await new Promise((r) => setTimeout(r, 50));
      const problem = windowProblem();
      if (problem !== null) e2eFail(`expectWindow: ${problem}`);
    } else if ('expectTheme' in action) {
      const want = action.expectTheme;
      const chrome = WINDOW_CHROME[want];
      const themeProblem = async (): Promise<string | null> => {
        const page = (await wc.executeJavaScript(`({ attr: document.documentElement.dataset.theme ?? null, scheme: getComputedStyle(document.documentElement).colorScheme })`)) as { attr: string | null; scheme: string };
        const problems: string[] = [];
        if (page.attr !== want) problems.push(`data-theme "${page.attr}"`);
        if (page.scheme !== want) problems.push(`color-scheme "${page.scheme}"`);
        if (appliedTheme !== want) problems.push(`tema do main "${appliedTheme}"`);
        if (appliedChrome !== chrome) problems.push(`titleBarOverlay ${JSON.stringify(appliedChrome)}`);
        const background = win.getBackgroundColor().toLowerCase();
        if (background !== chrome.background) problems.push(`fundo da janela ${background}`);
        if (nativeTheme.shouldUseDarkColors !== (want === 'dark')) problems.push(`nativeTheme.shouldUseDarkColors ${nativeTheme.shouldUseDarkColors}`);
        if (action.pref !== undefined && themePref !== action.pref) problems.push(`escolha do main "${themePref}"`);
        return problems.length === 0 ? null : problems.join(', ');
      };
      const themeUntil = Date.now() + (action.timeout ?? 2000);
      let problem = await themeProblem();
      while (problem !== null && Date.now() < themeUntil) {
        await new Promise((r) => setTimeout(r, 50));
        problem = await themeProblem();
      }
      if (problem !== null) e2eFail(`expectTheme: esperado "${want}"${action.pref !== undefined ? ` (escolha "${action.pref}")` : ''}; lido: ${problem}`);
    } else if ('expectInterfaceScale' in action) {
      const want = action.expectInterfaceScale;
      const f = zoomFactorOf(want);
      const scaleProblem = async (): Promise<string | null> => {
        const problems: string[] = [];
        if (appliedScale !== want) problems.push(`escala do main ${appliedScale}`);
        if (Math.abs(wc.getZoomFactor() - f) > 0.001) problems.push(`zoom da página ${wc.getZoomFactor()}`);
        if (appliedTitleBarHeight !== titleBarHeightOf(want)) problems.push(`altura do titleBarOverlay ${appliedTitleBarHeight}`);
        const min = minimumSizeFor(want, win);
        const [mw = 0, mh = 0] = win.getMinimumSize();
        if (mw !== min.w || mh !== min.h) problems.push(`tamanho mínimo ${mw}x${mh}, esperado ${min.w}x${min.h}`);
        const dpr = Number(await wc.executeJavaScript('window.devicePixelRatio'));
        const wantDpr = screen.getDisplayMatching(win.getBounds()).scaleFactor * f;
        if (Math.abs(dpr - wantDpr) > 0.01) problems.push(`devicePixelRatio ${dpr}, esperado ${wantDpr}`);
        const movie = testMovie;
        if (movie && !movie.contents.isDestroyed() && Math.abs(movie.contents.getZoomFactor() - f) > 0.001) problems.push(`zoom do Test Movie ${movie.contents.getZoomFactor()}`);
        for (const other of webContents.getAllWebContents()) {
          if (other === wc || other === movie?.contents || other.isDestroyed() || other.getType() !== 'window' && other.getType() !== 'webview' && other.getType() !== 'browserView') continue;
          if (Math.abs(other.getZoomFactor() - 1) > 0.001) problems.push(`zoom ${other.getZoomFactor()} vazou para ${other.getURL()}`);
        }
        if (action.fits) {
          const fit = (await wc.executeJavaScript(`(() => {
            const de = document.documentElement;
            const out = [];
            if (de.scrollWidth > window.innerWidth) out.push('a página rola na horizontal (' + de.scrollWidth + ' > ' + window.innerWidth + ')');
            if (de.scrollHeight > window.innerHeight) out.push('a página rola na vertical (' + de.scrollHeight + ' > ' + window.innerHeight + ')');
            for (const g of document.querySelectorAll('.dock-group')) {
              const r = g.getBoundingClientRect();
              if (r.width === 0 && r.height === 0) continue;
              if (r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1) out.push('grupo de painéis fora da janela (' + Math.round(r.right) + ',' + Math.round(r.bottom) + ')');
            }
            return out;
          })()`)) as string[];
          problems.push(...fit);
        }
        return problems.length === 0 ? null : problems.join(', ');
      };
      const scaleUntil = Date.now() + (action.timeout ?? 2000);
      let scaleIssue = await scaleProblem();
      while (scaleIssue !== null && Date.now() < scaleUntil) {
        await new Promise((r) => setTimeout(r, 50));
        scaleIssue = await scaleProblem();
      }
      if (scaleIssue !== null) e2eFail(`expectInterfaceScale: esperado ${want}%; lido: ${scaleIssue}`);
    } else if ('expectNear' in action) {
      const want = (await stageToClient())(action.stage);
      const at = (await wc.executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(action.expectNear)}); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`)) as { left: number; top: number; right: number; bottom: number } | null;
      const tolerance = action.tolerance ?? 2;
      // O menu abre no ponto, mas vira para cima ou para a esquerda quando não cabe (popupPlacement): o ponto fica sobre uma das bordas verticais e dentro da altura da caixa.
      if (!at) e2eFail(`expectNear: nada em ${action.expectNear}`);
      else if ((Math.abs(at.left - want.x) > tolerance && Math.abs(at.right - want.x) > tolerance) || want.y < at.top - tolerance || want.y > at.bottom + tolerance) e2eFail(`expectNear: ${action.expectNear} em ${Math.round(at.left)},${Math.round(at.top)}-${Math.round(at.right)},${Math.round(at.bottom)}; esperado com o ponto ${want.x},${want.y} numa borda lateral (±${tolerance})`);
    } else if ('systemTheme' in action) {
      if (!e2eMode()) throw new Error('systemTheme: só no e2e');
      simulatedSystemDark = action.systemTheme === 'dark';
      onSystemThemeUpdated();
      await wc.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    } else if ('hideInk' in action) {
      // Sem o texto e sem os ícones, o que sobra de uma captura é cor de fundo: a diferença para a captura com tinta é a máscara
      const css = '*, *::before, *::after { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; caret-color: transparent !important; } svg, img { visibility: hidden !important; }';
      await wc.executeJavaScript(`(() => { document.getElementById('e2e-hide-ink')?.remove(); if (${action.hideInk}) { const s = document.createElement('style'); s.id = 'e2e-hide-ink'; s.textContent = ${JSON.stringify(css)}; document.head.append(s); } })()`);
      await wc.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    } else if ('osCapture' in action) {
      const target = action.osCapture === 'test' ? (testMovie?.win ?? null) : win;
      if (process.platform !== 'win32') e2eFail('osCapture: só no Windows');
      else if (!target || target.isDestroyed()) e2eFail(`osCapture: não há janela "${action.osCapture}"`);
      else {
        await new Promise((r) => setTimeout(r, 300));
        const handle = target.getNativeWindowHandle();
        const hwnd = handle.length >= 8 ? handle.readBigUInt64LE(0).toString() : String(handle.readUInt32LE(0));
        await mkdir(dirname(action.out), { recursive: true });
        const code = await new Promise<number | null>((resolveCode) => {
          const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(app.getAppPath(), 'tools', 'capture-window.ps1'), '-Out', action.out, '-Hwnd', hwnd], { stdio: 'ignore' });
          child.on('error', () => resolveCode(null));
          child.on('exit', resolveCode);
        });
        if (code !== 0 || !existsSync(action.out)) e2eFail(`osCapture: a captura da janela "${action.osCapture}" falhou (saída ${code})`);
      }
    } else if ('expectWindowIcon' in action) {
      if (process.platform !== 'win32') e2eFail('expectWindowIcon: só no Windows');
      else if (win.isDestroyed()) e2eFail('expectWindowIcon: não há janela principal');
      else {
        await new Promise((r) => setTimeout(r, 300));
        const handle = win.getNativeWindowHandle();
        const hwnd = handle.length >= 8 ? handle.readBigUInt64LE(0).toString() : String(handle.readUInt32LE(0));
        await mkdir(dirname(action.expectWindowIcon), { recursive: true });
        const script = join(app.getAppPath(), 'tools', 'window-icon.ps1');
        const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Hwnd', hwnd, '-Ico', join(app.getAppPath(), ...action.ico.split('/')), '-Out', action.expectWindowIcon, '-Tolerance', String(action.tolerance ?? 0)];
        const result = await new Promise<{ code: number | null; text: string }>((resolveRun) => {
          const child = spawn('powershell.exe', args, { stdio: ['ignore', 'pipe', 'pipe'] });
          let text = '';
          child.stdout.on('data', (d) => (text += String(d)));
          child.stderr.on('data', (d) => (text += String(d)));
          child.on('error', (err) => resolveRun({ code: null, text: err.message }));
          child.on('exit', (code) => resolveRun({ code, text }));
        });
        if (result.code !== 0) e2eFail(`expectWindowIcon: o ícone da janela não é o de ${action.ico} (saída ${result.code}): ${result.text.trim()}`);
      }
    } else if ('osClick' in action || 'osDrag' in action) {
      const name = 'osClick' in action ? 'osClick' : 'osDrag';
      const sel = 'osClick' in action ? action.osClick : action.osDrag;
      const p = await pointIn(sel, action.text, action.at);
      if (!p) e2eFail(`${name}: ${sel} não existe`);
      else {
        const from = clientToScreen(win.getContentBounds(), wc.getZoomFactor(), p);
        const before = win.getPosition() as [number, number];
        try {
          if ('osClick' in action) await osMouse(win, { kind: 'click', at: from, double: action.double });
          else await osMouse(win, { kind: 'drag', from, to: { x: from.x + action.by[0], y: from.y + action.by[1] }, steps: action.steps ?? 12 });
        } catch (err) {
          e2eFail(`${name}: ${(err as Error).message}`);
        }
        await new Promise((r) => setTimeout(r, 150));
        if ('osDrag' in action && action.moves !== undefined) {
          const want = { x: before[0] + action.by[0], y: before[1] + action.by[1] };
          // o sistema consome o primeiro passo para iniciar o arraste da janela: tolera um passo
          const tol = 2 + Math.ceil(Math.max(Math.abs(action.by[0]), Math.abs(action.by[1])) / (action.steps ?? 12));
          const ok = () => {
            const [x = 0, y = 0] = win.getPosition();
            return action.moves ? Math.abs(x - want.x) <= tol && Math.abs(y - want.y) <= tol : x === before[0] && y === before[1];
          };
          const dragUntil = Date.now() + 1000;
          while (!ok() && Date.now() < dragUntil) await new Promise((r) => setTimeout(r, 50));
          if (!ok()) e2eFail(`osDrag: a janela ${action.moves ? 'não andou' : 'andou'} (de ${before} para ${win.getPosition()}, esperado ${action.moves ? `${want.x},${want.y}` : 'ficar parada'})`);
        }
      }
    } else if ('expectTabs' in action) {
      const found = (await wc.executeJavaScript(
        `({ tabs: [...document.querySelectorAll('.document-tabs .document-tab:not(.movie-tab)')].map((t) => t.querySelector(':scope > span')?.textContent ?? ''), current: document.querySelector('.document-tabs .document-tab.active:not(.movie-tab)')?.querySelector(':scope > span')?.textContent ?? null })`,
      )) as { tabs: string[]; current: string | null };
      if (JSON.stringify(found.tabs) !== JSON.stringify(action.expectTabs)) e2eFail(`expectTabs: abas ${JSON.stringify(found.tabs)}, esperado ${JSON.stringify(action.expectTabs)}`);
      if (action.current !== undefined && found.current !== action.current) e2eFail(`expectTabs: a da frente é ${JSON.stringify(found.current)}, esperado ${JSON.stringify(action.current)}`);
    } else if ('closeWindow' in action) {
      win.close();
    } else if ('sampleRing' in action) {
      const sampled = (await wc.executeJavaScript(`new Promise((resolve) => {
        const ring = document.querySelector('.edit-transition');
        const rows = [];
        let shot = null;
        const compose = () => {
          const pb = document.querySelector('.pasteboard');
          const hold = document.querySelector('.edit-transition-hold');
          const pr = pb.getBoundingClientRect();
          const out = document.createElement('canvas');
          out.width = ring.width;
          out.height = ring.height;
          const c = out.getContext('2d');
          c.fillStyle = getComputedStyle(pb).backgroundColor;
          c.fillRect(0, 0, out.width, out.height);
          if (hold.width > 1) { const hr = hold.getBoundingClientRect(); c.drawImage(hold, hr.left - pr.left, hr.top - pr.top, hr.width, hr.height); }
          c.globalCompositeOperation = 'difference';
          c.drawImage(ring, 0, 0);
          return out.toDataURL('image/png');
        };
        const t0 = performance.now();
        let seen = '';
        const tick = () => {
          const t = Math.round(performance.now() - t0);
          const dir = ring ? ring.dataset.transition : 'none';
          let rect = null;
          let lit = 0;
          if (ring && dir !== 'none') {
            const w = ring.width;
            const h = ring.height;
            const d = ring.getContext('2d').getImageData(0, 0, w, h).data;
            let l = w, tp = h, r = -1, b = -1;
            for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 0) { lit++; if (x < l) l = x; if (x > r) r = x; if (y < tp) tp = y; if (y > b) b = y; }
            if (lit > 0) rect = [l, tp, r, b];
          }
          const key = dir + JSON.stringify(rect);
          if (key !== seen) { seen = key; rows.push({ t, dir, rect, lit }); if (rect && rows.filter((r) => r.rect).length === 5) shot = compose(); }
          if (t < ${action.sampleRing}) requestAnimationFrame(tick); else resolve({ rows, shot });
        };
        tick();
      })`)) as { rows: { t: number; dir: string; rect: [number, number, number, number] | null; lit: number }[]; shot: string | null };
      const rows = sampled.rows;
      if (action.screenshot !== undefined) {
        if (!sampled.shot) e2eFail('sampleRing: menos de 5 retângulos, sem palco para gravar');
        else {
          await mkdir(dirname(action.screenshot), { recursive: true });
          await writeAtomic(action.screenshot, Buffer.from(sampled.shot.slice(sampled.shot.indexOf(',') + 1), 'base64'));
        }
      }
      console.log(`sampleRing: ${rows.length} mudanças\n${rows.map((r) => `  ${String(r.t).padStart(4)} ms ${r.dir} ${r.rect ? JSON.stringify(r.rect) : '-'} ${r.lit} px`).join('\n')}`);
      const rects = rows.filter((r) => r.rect !== null).length;
      if (action.minRects !== undefined && rects < action.minRects) e2eFail(`sampleRing: ${rects} retângulos diferentes, esperado ao menos ${action.minRects}`);
    } else if ('wait' in action) {
      await new Promise((r) => setTimeout(r, action.wait));
    } else if ('screenshot' in action && action.cursorAt !== undefined) {
      if (action.clip !== undefined) throw new Error('screenshot: cursorAt não se usa com clip');
      const at = (await stageToClient())(action.cursorAt);
      sendView(wc, { type: 'mouseMove', ...at, modifiers: heldModifiers() });
      await tick();
      await tick();
      const cursor = String(await wc.executeJavaScript(`getComputedStyle(document.elementFromPoint(${at.x}, ${at.y})).cursor`));
      const drawn = /url\("(.+?)"\)\s+(-?[\d.]+)\s+(-?[\d.]+)/.exec(cursor);
      if (!drawn) return void e2eFail(`screenshot ${action.screenshot}: o cursor em ${action.cursorAt} é "${cursor}", e só o desenhado pelo programa (url) entra na captura`);
      const [, url, hotX, hotY] = drawn;
      const size = action.cursorSize ?? 48;
      // O desenho entra na página como <img> fixo, sem pegar o mouse, com o canto de cima à esquerda em (ponto - ponto ativo).
      await wc.executeJavaScript(`(async () => {
        const img = document.createElement('img');
        img.id = 'e2e-cursor-shot';
        img.style.cssText = 'position: fixed; left: ${at.x - Number(hotX)}px; top: ${at.y - Number(hotY)}px; pointer-events: none; z-index: 2147483647';
        img.src = ${JSON.stringify(url)};
        document.body.appendChild(img);
        await img.decode();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      })()`);
      try {
        const image = await wc.capturePage(viewRect({ x: Math.max(0, at.x - size / 2), y: Math.max(0, at.y - size / 2), width: size, height: size }, wc.getZoomFactor()));
        await mkdir(dirname(action.screenshot), { recursive: true });
        await writeAtomic(action.screenshot, image.toPNG());
      } finally {
        await wc.executeJavaScript(`document.getElementById('e2e-cursor-shot')?.remove()`);
      }
    } else if ('screenshot' in action) {
      await new Promise((r) => setTimeout(r, action.settle ?? 150));
      const clip = action.clip === undefined ? null : await clipRect(Array.isArray(action.clip) ? action.clip : [action.clip], action.pad ?? 4);
      if (action.minSize && clip && (clip.width < action.minSize[0] || clip.height < action.minSize[1])) {
        e2eFail(`screenshot ${action.screenshot}: o recorte tem ${Math.round(clip.width)}x${Math.round(clip.height)} px, esperado ao menos ${action.minSize[0]}x${action.minSize[1]}`);
      }
      // O recorte vem em px CSS; o capturePage(rect) é em px da vista.
      const image = await (clip ? wc.capturePage(viewRect({ x: clip.x, y: clip.y, width: clip.width, height: clip.height }, wc.getZoomFactor())) : wc.capturePage());
      await mkdir(dirname(action.screenshot), { recursive: true });
      await writeAtomic(action.screenshot, image.toPNG());
    } else if ('dropFiles' in action) {
      const has = await wc.executeJavaScript('!!window.probeDrop');
      if (!has) return void e2eFail('dropFiles: a página não tem window.probeDrop (só existe em modo e2e, com ?e2e na URL)');
      const at = action.on ? await centerOf(action.on, action.text) : (await stageToClient())(action.at ?? [275, 200]);
      if (!at) throw new Error(`dropFiles: nada em ${action.on} ${action.text ?? ''}`);
      const paths = action.dropFiles.map((f) => resolve(process.cwd(), f));
      const effect = await wc.executeJavaScript(`window.probeDrop.${action.phase === 'over' ? 'over' : 'drop'}(${JSON.stringify(paths)}, ${at.x}, ${at.y})`);
      if (action.expectEffect !== undefined && effect !== action.expectEffect) e2eFail(`dropFiles: o cursor do soltar é "${effect}", esperado "${action.expectEffect}"`);
    } else if ('dropLeave' in action) {
      await wc.executeJavaScript('window.probeDrop?.leave()');
    } else if ('holdOn' in action) {
      const from = await centerOf(action.holdOn, action.text);
      if (!from) throw new Error(`holdOn: nada em ${action.holdOn} ${action.text ?? ''}`);
      sendView(wc, { type: 'mouseDown', ...from, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, action.ms ?? 450));
      const to = await centerOf(action.releaseOn, action.releaseText);
      if (!to) throw new Error(`holdOn: a lista ${action.releaseOn} ${action.releaseText ?? ''} não abriu`);
      // Com `leftbuttondown` o Chromium sabe que o botão segue apertado (ver dragOn).
      for (let i = 1; i <= 4; i++) {
        await tick();
        sendView(wc, { type: 'mouseMove', x: Math.round(from.x + ((to.x - from.x) * i) / 4), y: Math.round(from.y + ((to.y - from.y) * i) / 4), button: 'left', modifiers: ['leftbuttondown'] });
      }
      sendView(wc, { type: 'mouseUp', ...to, button: 'left', clickCount: 1 });
    } else if ('key' in action) {
      const inMovie = action.window === 'test';
      const wc = inMovie && testMovie ? testMovie.contents : win.webContents;
      const typed = action.key.length === 1 && !action.ctrl;
      // O Ruffle só aceita o teclado com a página em foco (sem isso o caret aparece e o texto não entra) e a maiúscula vem do Shift: o keydown real leva a tecla sem `char`.
      // Com `hold` o keyDown de Control, Shift ou Alt leva o modificador dele, como o do teclado de verdade; as teclas já seguradas também vão junto.
      const own = action.hold ? modifierOfKey(action.key) : null;
      const modifiers: Modifier[] = [...new Set<Modifier>([...modifiersOf(!action.shift && inMovie && typed && /^[A-Z]$/.test(action.key) ? { ...action, shift: true } : action), ...heldModifiers(), ...(own ? [own] : [])])];
      if (inMovie) wc.focus();
      sendView(wc, { type: 'keyDown', keyCode: action.key, modifiers });
      if (typed) sendView(wc, { type: 'char', keyCode: action.key, modifiers });
      // A tecla segurada: o Chromium marca cada keydown seguinte com isAutoRepeat, que chega à página como KeyboardEvent.repeat.
      const again: Modifier[] = [...modifiers, 'isautorepeat'];
      for (let n = 0; n < (action.repeat ?? 0); n++) {
        sendView(wc, { type: 'keyDown', keyCode: action.key, modifiers: again });
        if (typed) sendView(wc, { type: 'char', keyCode: action.key, modifiers: again });
      }
      if (action.holdMs) await new Promise((r) => setTimeout(r, action.holdMs));
      if (action.hold) heldKeys.set(action.key, own);
      else sendView(wc, { type: 'keyUp', keyCode: action.key, modifiers });
      // O Ruffle trata o teclado a cada quadro: um respiro entre as teclas digitadas no filme.
      if (inMovie && typed) await new Promise((r) => setTimeout(r, 60));
    } else if ('keyUp' in action) {
      if (!heldKeys.has(action.keyUp)) throw new Error(`keyUp: a tecla ${action.keyUp} não está apertada (um key com hold a aperta antes)`);
      heldKeys.delete(action.keyUp);
      // O keyUp de Control, Shift ou Alt já sai sem o modificador dele; ficam os das outras teclas seguradas.
      sendView(wc, { type: 'keyUp', keyCode: action.keyUp, modifiers: heldModifiers() });
    } else if ('expectCursorSettles' in action) {
      const at = lastMousePoint.get(wc);
      if (!at) throw new Error('expectCursorSettles: o mouse ainda não foi movido (move, click...)');
      const modifiers = heldModifiers();
      const read = async () => String(await wc.executeJavaScript(`getComputedStyle(document.elementFromPoint(${at.x}, ${at.y})).cursor`));
      await tick();
      const before = await read();
      sendView(wc, { type: 'mouseMove', x: at.x + 1, y: at.y, modifiers });
      await tick();
      sendView(wc, { type: 'mouseMove', x: at.x, y: at.y, modifiers });
      await tick();
      const after = await read();
      if (before !== after) e2eFail(`expectCursorSettles: o cursor só se acertou com o movimento: ${before} → ${after}`);
      if (action.cursorIncludes !== undefined && !before.includes(action.cursorIncludes)) e2eFail(`expectCursorSettles: o cursor é ${before}, esperado com ${action.cursorIncludes}`);
      if (action.cursorExcludes !== undefined && before.includes(action.cursorExcludes)) e2eFail(`expectCursorSettles: o cursor é ${before}, esperado sem ${action.cursorExcludes}`);
    } else if ('expectBrowserOpen' in action) {
      const want = action.expectBrowserOpen;
      const limit = Date.now() + (action.timeout ?? (want === null ? 1500 : 10000));
      while (Date.now() < limit && (want === null ? browserOpens.length === 0 : !browserOpens.includes(want))) await new Promise((r) => setTimeout(r, 100));
      if (want === null) {
        if (browserOpens.length) e2eFail(`expectBrowserOpen: abriu ${JSON.stringify(browserOpens)}, esperado nenhum`);
      } else if (!browserOpens.includes(want)) e2eFail(`expectBrowserOpen: ${JSON.stringify(browserOpens)}, esperado ${want}`);
      else browserOpens.splice(browserOpens.indexOf(want), 1);
    } else if ('click' in action && action.window === 'test') {
      // O clique na área do filme (px do cliente da página do Test Movie). com `right`, o botão direito de verdade (a página o engole).
      if (!testMovie) throw new Error('click: a janela do Test Movie não está aberta');
      const [x, y] = action.click;
      const button = action.right ? 'right' : 'left';
      const twc = testMovie.contents;
      // O Ruffle acha o objeto sob o mouse a cada quadro: sem o movimento antes e um respiro entre apertar e soltar, o clique cai no objeto do gesto anterior.
      sendView(twc, { type: 'mouseMove', x, y });
      await new Promise((r) => setTimeout(r, 120));
      for (let n = 1; n <= (action.double ? 2 : 1); n++) {
        sendView(twc, { type: 'mouseDown', x, y, button, clickCount: n });
        await new Promise((r) => setTimeout(r, 80));
        sendView(twc, { type: 'mouseUp', x, y, button, clickCount: n });
        await new Promise((r) => setTimeout(r, 120));
      }
    } else if ('drag' in action && action.window === 'test') {
      if (!testMovie) throw new Error('drag: a janela do Test Movie não está aberta');
      const twc = testMovie.contents;
      const [from, to] = action.drag;
      sendView(twc, { type: 'mouseDown', x: from[0], y: from[1], button: 'left', clickCount: 1 });
      for (let i = 1; i <= 5; i++) {
        await tick();
        sendView(twc, { type: 'mouseMove', x: Math.round(from[0] + ((to[0] - from[0]) * i) / 5), y: Math.round(from[1] + ((to[1] - from[1]) * i) / 5), button: 'left', modifiers: ['leftbuttondown'] });
      }
      sendView(twc, { type: 'mouseUp', x: to[0], y: to[1], button: 'left', clickCount: 1 });
    } else if ('click' in action) {
      const p = (await stageToClient())(action.click);
      const modifiers = modifiersOf(action);
      if (action.middle && action.right) throw new Error('click: middle não vale com right');
      const button = action.middle ? 'middle' : action.right ? 'right' : 'left';
      // Com o esquerdo preso, o Chromium só trata o meio como acorde se os eventos dizem que o esquerdo segue apertado.
      const withLeft: Modifier[] = action.middle && held ? [...modifiers, 'leftbuttondown'] : modifiers;
      for (let n = 1; n <= (action.double ? 2 : 1); n++) {
        sendView(wc, { type: 'mouseDown', ...p, button, clickCount: n, modifiers: withLeft });
        if (action.middle && action.hold) {
          heldMiddle = { at: { x: Math.round(p.x), y: Math.round(p.y) }, modifiers };
          break;
        }
        sendView(wc, { type: 'mouseUp', ...p, button, clickCount: n, modifiers: withLeft });
        await tick();
      }
    } else if ('hoverOn' in action) {
      const p = await pointIn(action.hoverOn, action.text, action.at);
      if (!p) throw new Error(`hoverOn: nada em ${action.hoverOn} ${action.text ?? ''}`);
      sendView(wc, { type: 'mouseMove', ...p });
      await tick();
      await tick();
    } else if ('clickOn' in action) {
      const p = await pointIn(action.clickOn, action.text, action.at);
      if (!p) throw new Error(`clickOn: nada em ${action.clickOn} ${action.text ?? ''}`);
      const button = action.right ? 'right' : 'left';
      const modifiers = modifiersOf(action);
      for (let n = 1; n <= (action.double ? 2 : 1); n++) {
        sendView(wc, { type: 'mouseDown', ...p, button, clickCount: n, modifiers });
        sendView(wc, { type: 'mouseUp', ...p, button, clickCount: n, modifiers });
        await tick();
      }
    } else if ('selectOn' in action) {
      const ok = await wc.executeJavaScript(`(() => {
        const el = document.querySelector(${JSON.stringify(action.selectOn)});
        if (!el) return false;
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(action.value)});
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      if (!ok) throw new Error(`selectOn: nada em ${action.selectOn}`);
      await tick();
    } else if ('dragFrom' in action) {
      const from = await pointIn(action.dragFrom, action.fromText, action.fromAt);
      const to = await pointIn(action.to, action.toText, action.at);
      if (!from || !to) throw new Error(`dragFrom: nada em ${from ? action.to : action.dragFrom} ${(from ? action.toText : action.fromText) ?? ''}`);
      const modifiers = modifiersOf(action);
      const steps = action.steps ?? 5;
      sendView(wc, { type: 'mouseDown', ...from, button: 'left', clickCount: 1, modifiers });
      for (let i = 1; i <= steps; i++) {
        await tick();
        // Com `leftbuttondown` o Chromium sabe que o botão segue apertado (ver dragOn).
        sendView(wc, { type: 'mouseMove', x: Math.round(from.x + ((to.x - from.x) * i) / steps), y: Math.round(from.y + ((to.y - from.y) * i) / steps), button: 'left', modifiers: [...modifiers, 'leftbuttondown'] });
      }
      if (action.hold) held = { at: to, modifiers };
      else sendView(wc, { type: 'mouseUp', ...to, button: 'left', clickCount: 1, modifiers });
    } else if ('hideFonts' in action) {
      setHiddenFontFamilies(action.hideFonts);
      // A página também sabe, para a janela Font Mapping abrir pelas escondidas de propósito (vale depois do `reload`).
      await wc.executeJavaScript(`window.sessionStorage.setItem('e2e.hiddenFonts', ${JSON.stringify(JSON.stringify(action.hideFonts))})`);
    } else if ('needsFonts' in action) {
      const absent = await absentFontFamilies(action.needsFonts);
      if (absent.length) throw new E2eSkip(`${action.why} (faltam ${absent.join(', ')})`);
    } else if ('ifMissingFont' in action) {
      if ((await absentFontFamilies([action.ifMissingFont])).length) queue.splice(next + 1, 0, ...action.do);
    } else if ('reload' in action) {
      const loaded = new Promise<void>((r) => wc.once('did-finish-load', () => r()));
      wc.reload();
      await loaded;
      wc.focus();
      await new Promise((r) => setTimeout(r, 500));
    } else if ('windowSize' in action) {
      win.setContentSize(action.windowSize[0], action.windowSize[1]);
      await new Promise((r) => setTimeout(r, 300));
    } else if ('expectNoNetwork' in action) {
      if (networkSeen.length > 0) e2eFail(`expectNoNetwork: pedidos de rede: ${networkSeen.join(', ')}`);
    } else if ('expectAbsent' in action) {
      const found = await wc.executeJavaScript(`!!document.querySelector(${JSON.stringify(action.expectAbsent)})`);
      if (found) e2eFail(`expectAbsent: ${action.expectAbsent} existe e não devia`);
    } else if ('expectAttribute' in action) {
      const got = await wc.executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(action.expectAttribute)}); return el ? { value: el.getAttribute(${JSON.stringify(action.name)}) } : null; })()`);
      if (!got) throw new Error(`expectAttribute: nada em ${action.expectAttribute}`);
      if (got.value !== action.value) e2eFail(`atributo ${action.name} em ${action.expectAttribute}: ${JSON.stringify(got.value)}, esperado ${JSON.stringify(action.value)}`);
    } else if ('expectGap' in action) {
      const box = (selector: string) =>
        wc.executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`) as Promise<PixelBox | null>;
      const from = await box(action.expectGap);
      const to = await box(action.to);
      if (!from) e2eFail(`expectGap: nada em ${action.expectGap}`);
      else if (!to) e2eFail(`expectGap: nada em ${action.to}`);
      else {
        const problem = edgeGapProblem(from, action.edge, to, action.toEdge, { px: action.px, min: action.min, tolerance: action.tolerance });
        if (problem !== null) e2eFail(`expectGap: ${action.expectGap} (${action.edge}) até ${action.to} (${action.toEdge}): ${problem}`);
      }
    } else if ('noteAttribute' in action || 'expectAttributeVs' in action) {
      const selector = 'noteAttribute' in action ? action.noteAttribute : action.expectAttributeVs;
      const raw = await wc.executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el ? el.getAttribute(${JSON.stringify(action.name)}) : null; })()`);
      const value = raw === null ? NaN : Number(raw);
      if (Number.isNaN(value)) throw new Error(`${'noteAttribute' in action ? 'noteAttribute' : 'expectAttributeVs'}: ${selector} não tem o atributo numérico ${action.name} (${String(raw)})`);
      if ('noteAttribute' in action) attributeNotes.set(action.as, value);
      else {
        const before = attributeNotes.get(action.note);
        if (before === undefined) throw new Error(`expectAttributeVs: nenhuma nota "${action.note}" (use noteAttribute antes)`);
        if (action.is === 'same' ? Math.abs(value - before) > (action.tolerance ?? 0) : !(value > before)) e2eFail(`atributo ${action.name} em ${selector}: ${value}, esperado ${action.is === 'same' ? `igual a (±${action.tolerance ?? 0})` : 'maior que'} ${before} (nota "${action.note}")`);
      }
    } else if ('expectCursor' in action) {
      const p = await pointIn(action.expectCursor, undefined, action.at);
      if (!p) throw new Error(`expectCursor: nada em ${action.expectCursor}`);
      const got = await wc.executeJavaScript(`getComputedStyle(document.elementFromPoint(${p.x}, ${p.y})).cursor`);
      if (action.cursor !== undefined && got !== action.cursor) e2eFail(`cursor em ${action.expectCursor}: ${got}, esperado ${action.cursor}`);
      if (action.cursorIncludes !== undefined && !String(got).includes(action.cursorIncludes)) e2eFail(`cursor em ${action.expectCursor}: ${got}, esperado com ${action.cursorIncludes}`);
    } else if ('dragOn' in action) {
      const box = await wc.executeJavaScript(
        `(() => { const el = document.querySelector(${JSON.stringify(action.dragOn)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`,
      );
      if (!box) throw new Error(`dragOn: nada em ${action.dragOn}`);
      const at = ([fx, fy]: [number, number]) => ({ x: Math.round(box.x + box.w * fx), y: Math.round(box.y + box.h * fy) });
      const from = at(action.from);
      const to = 'by' in action ? { x: from.x + action.by[0], y: from.y + action.by[1] } : at(action.to);
      const steps = action.steps ?? 5;
      sendView(wc, { type: 'mouseDown', ...from, button: 'left', clickCount: 1 });
      for (let i = 1; i <= steps; i++) {
        await tick();
        // Com `leftbuttondown` o Chromium sabe que o botão segue apertado; sem ele o mouseMove solta a captura do ponteiro e o arraste morre no 1º passo.
        sendView(wc, { type: 'mouseMove', x: Math.round(from.x + ((to.x - from.x) * i) / steps), y: Math.round(from.y + ((to.y - from.y) * i) / steps), button: 'left', modifiers: ['leftbuttondown'] });
      }
      if ('by' in action && action.hold) held = { at: to, modifiers: [] };
      else sendView(wc, { type: 'mouseUp', ...to, button: 'left', clickCount: 1 });
    } else if ('up' in action && action.middle) {
      if (!heldMiddle) throw new Error('up: nenhum botão do meio preso (hold)');
      sendView(wc, { type: 'mouseUp', ...heldMiddle.at, button: 'middle', clickCount: 1, modifiers: [...heldMiddle.modifiers, ...(held ? ['leftbuttondown' as const] : [])] });
      heldMiddle = null;
    } else if ('up' in action) {
      if (!held) throw new Error('up: nenhum arraste com o botão preso (hold)');
      sendView(wc, { type: 'mouseUp', ...held.at, button: 'left', clickCount: 1, modifiers: [...held.modifiers, ...(heldMiddle ? ['middlebuttondown' as const] : [])] });
      held = null;
    } else if ('move' in action) {
      const p = (await stageToClient())(action.move);
      sendView(wc, { type: 'mouseMove', ...p, modifiers: heldModifiers() });
    } else if ('path' in action) {
      const toClient = await stageToClient();
      const pts = action.path.map(toClient);
      // Com `altFrom`, o movimento até o ponto i leva o Alt se i >= altFrom; o botão desce sem ele. Com `altUntil`, só se i < altUntil.
      const altAt = (i: number) => (action.altFrom === undefined ? !!action.alt : i >= action.altFrom) && (action.altUntil === undefined || i < action.altUntil);
      // `pressed` (como no drag) leva o botão apertado nos movimentos: sem ele o Chromium solta a captura do ponteiro e o soltar de um traço todo no cinza não chega ao canvas.
      const modifiersAt = (i: number) => modifiersOf({ ...action, alt: altAt(i) });
      // Com `middle` o botão é o do meio e os movimentos sempre dizem que ele segue apertado (e o esquerdo, se há um preso).
      const pathButton = action.middle ? 'middle' : 'left';
      const downMods = (i: number): Modifier[] => (action.middle ? [...modifiersAt(i), ...(held ? ['leftbuttondown' as const] : [])] : modifiersAt(i));
      const moveMods = (i: number): Modifier[] =>
        action.middle ? [...modifiersAt(i), ...(held ? ['leftbuttondown' as const] : []), 'middlebuttondown'] : action.pressed ? [...modifiersAt(i), 'leftbuttondown'] : modifiersAt(i);
      sendView(wc, { type: 'mouseDown', ...pts[0]!, button: pathButton, clickCount: 1, modifiers: downMods(0) });
      for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1]!, pts[i]!];
        for (let k = 1; k <= 4; k++) {
          await tick();
          sendView(wc, { type: 'mouseMove', x: Math.round(a.x + ((b.x - a.x) * k) / 4), y: Math.round(a.y + ((b.y - a.y) * k) / 4), button: pathButton, modifiers: moveMods(i) });
        }
      }
      const modifiers = modifiersAt(pts.length - 1);
      if (action.middle && action.hold) heldMiddle = { at: pts.at(-1)!, modifiers };
      else if (action.middle) sendView(wc, { type: 'mouseUp', ...pts.at(-1)!, button: 'middle', clickCount: 1, modifiers: downMods(pts.length - 1) });
      else if (action.hold) held = { at: pts.at(-1)!, modifiers };
      else sendView(wc, { type: 'mouseUp', ...pts.at(-1)!, button: 'left', clickCount: 1, modifiers });
    } else {
      const toClient = await stageToClient();
      const modifiers = modifiersOf(action);
      const [from, to] = action.drag.map(toClient) as [{ x: number; y: number }, { x: number; y: number }];
      // Com `right` o botão apertado o tempo todo é o direito (os movimentos o dizem ao Chromium, como o `leftbuttondown`).
      if (action.middle && action.right) throw new Error('drag: middle não vale com right');
      const button = action.middle ? 'middle' : action.right ? 'right' : 'left';
      sendView(wc, { type: 'mouseDown', ...from, button, clickCount: 1, modifiers });
      for (let i = 1; i <= 5; i++) {
        await tick();
        const p = { x: Math.round(from.x + ((to.x - from.x) * i) / 5), y: Math.round(from.y + ((to.y - from.y) * i) / 5) };
        // `pressed`: o Chromium sabe que o botão segue apertado (ver dragOn); sem isso a captura do ponteiro morre no 1º passo e um arraste que sai do elemento não solta nele.
        sendView(wc, { type: 'mouseMove', ...p, button, modifiers: action.middle ? [...modifiers, 'middlebuttondown'] : action.right ? [...modifiers, 'rightbuttondown'] : action.pressed ? [...modifiers, 'leftbuttondown'] : modifiers });
      }
      sendView(wc, { type: 'mouseUp', ...to, button, clickCount: 1, modifiers });
    }
    await tick();
  }
  // Tecla segurada que o roteiro não soltou: solta e reprova, para nenhum estado escondido passar ao roteiro seguinte.
  if (heldKeys.size > 0) {
    const left = [...heldKeys.keys()];
    for (const key of left) {
      heldKeys.delete(key);
      sendView(wc, { type: 'keyUp', keyCode: key, modifiers: heldModifiers() });
    }
    e2eFail(`o roteiro terminou com tecla segurada (falta o keyUp): ${left.join(', ')}`);
  }
  // Botão do meio preso que o roteiro não soltou: solta e reprova, como as teclas seguradas.
  if (heldMiddle) {
    sendView(wc, { type: 'mouseUp', ...heldMiddle.at, button: 'middle', clickCount: 1, modifiers: heldMiddle.modifiers });
    heldMiddle = null;
    e2eFail('o roteiro terminou com o botão do meio preso (falta o up com middle)');
  }
  if (exitExpectation) {
    // O gesto de fechar já foi feito: dá até 3 s para a janela principal fechar (finishExpectedExit sai do programa).
    await new Promise((r) => setTimeout(r, 3000));
    e2eFail('expectExit: o programa não fechou');
    exitExpectation = null;
  }
  await new Promise((r) => setTimeout(r, 200));
}

/** Toca os bytes do SWF na janela do Test Movie (Ruffle), espera o primeiro quadro e devolve o PNG da página (o swf-check do arnês de comparação). */
async function testMovieShot(bytes: Uint8Array, width: number, height: number, background: string): Promise<Buffer> {
  await openTestMovie({ bytes, title: 'swf-check.swf', width, height, background });
  const shown = testMovie!;
  await Promise.race([shown.ready, new Promise((_r, rej) => setTimeout(() => rej(new Error('swf-check: o Ruffle não desenhou o primeiro quadro')), 30000))]);
  await new Promise((r) => setTimeout(r, 400));
  const png = (await shown.contents.capturePage()).toPNG();
  shown.win!.destroy();
  return png;
}

/**
 * Compare, layout e swf-check vivem no arnês de comparação (src/main/comparison/, só no repositório privado), carregado de out/main/comparison.js.
 * Sem ele o programa sai 1 com a frase de comparisonUnavailable, antes de qualquer janela.
 */
async function runComparison(mode: ComparisonMode): Promise<void> {
  const loaded = await loadComparison(join(import.meta.dirname, COMPARISON_FILE), mode);
  if (typeof loaded === 'string') {
    console.error(loaded);
    return app.exit(1);
  }
  const host: ComparisonHost = {
    preload: join(import.meta.dirname, 'preload.cjs'),
    loadPage,
    playActions: (win, actions) => playActions(win, actions as Action[]),
    windowIcon,
    allowClose: () => {
      allowClose = true;
    },
    testMovieShot,
  };
  try {
    const code = await (mode.kind === 'compare' ? loaded.runCompare(mode.dir, host) : mode.kind === 'layout' ? loaded.runLayout(mode.dir, mode.only, host) : loaded.runSwfCheck(mode.dir, mode.phase, host));
    allowClose = true;
    if (code === 0) app.quit();
    else app.exit(code);
  } catch (err) {
    console.log(`${mode.kind}: ${err instanceof Error ? err.message : String(err)}`);
    app.exit(1);
  }
}

// A sonda grava o que o programa sabe de si (nome, pasta de dados, se é o pacote, arquitetura) e sai, sem janela nem trava.
async function writeProbe(file: string) {
  const icon = windowIcon();
  const info = { ...(await processEnv()), name: app.getName(), userData: join(app.getPath('appData'), USER_DATA_FOLDER), runUserData: app.getPath('userData'), packaged: app.isPackaged, arch: process.arch, execPath: process.execPath, appUserModelId: process.platform === 'win32' ? APP_ID : null, windowIcon: icon ?? null, windowIconExists: icon ? existsSync(icon) : null };
  writeAtomicSync(file, JSON.stringify(info, null, 2));
  app.exit(0);
}

/** O que o processo principal sabe do ambiente (versões, chaves, escala e GPU): a sonda e o perfReport usam os mesmos campos do PerfEnv. */
async function processEnv(): Promise<Omit<PerfEnv, 'devicePixelRatio' | 'stagePixels' | 'window'>> {
  let gpuDevices: string[] = [];
  try {
    const info = (await app.getGPUInfo('basic')) as { gpuDevice?: { vendorId?: number; deviceId?: number; active?: boolean }[] };
    gpuDevices = (info.gpuDevice ?? []).map((g) => `${(g.vendorId ?? 0).toString(16)}:${(g.deviceId ?? 0).toString(16)}${g.active ? ' active' : ''}`);
  } catch {
    // Sem a informação da GPU o campo fica vazio: a medida segue.
  }
  return {
    packaged: app.isPackaged,
    execPath: process.execPath,
    electron: process.versions.electron ?? '',
    chrome: process.versions.chrome ?? '',
    arch: process.arch,
    scaleFactor: screen.getPrimaryDisplay().scaleFactor,
    switches: process.argv.filter((a) => a.startsWith('--')),
    gpu: { ...(app.getGPUFeatureStatus() as unknown as Record<string, string>) },
    gpuDevices,
  };
}

/** O trabalho da exportação pela linha de comando que a janela escondida lê (cli:job) e o que ela devolve (cli:done). */
let cliJob: CliJob | null = null;
let cliDone: ((outcome: unknown) => void) | null = null;

/** O erro de antes da janela: escreve no stderr e sai com o código. */
async function cliFail(text: string, code: number = CLI_EXIT.failed): Promise<never> {
  await new Promise<void>((done) => process.stderr.write(`${text}\n`, () => done()));
  return exitAfterFlush(code);
}

/**
 * Exporta pela linha de comando: confere o que dá para conferir sem janela (os --params, o documento, a pasta da saída), monta o trabalho com os caminhos absolutos (o cwd é daqui)
 * e entrega à janela escondida (runCli); a janela abre o documento, troca os textos e exporta pelo mesmo Worker da interface, e o main grava o arquivo.
 */
async function runCliMode(args: CliExportArgs): Promise<never> {
  const cwd = process.cwd();
  const texts = new Map<string, string>();
  for (const source of args.sources) {
    if (source.kind !== 'file') continue;
    try {
      texts.set(source.path, (await readFile(resolve(cwd, source.path), 'utf8')));
    } catch (err) {
      return cliFail(`Error: cannot read "${source.path}": ${(err as Error).message}`);
    }
  }
  const merged = mergeParams(args.sources, texts);
  if (!merged.ok) return cliFail(`Error: ${merged.message}`);
  const input = resolve(cwd, args.input);
  const output = resolve(cwd, args.output);
  let isFile = false;
  try {
    isFile = (await stat(input)).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) return cliFail(cliMissingInputText(args.input));
  let folderOk = false;
  try {
    folderOk = (await stat(dirname(output))).isDirectory();
  } catch {
    folderOk = false;
  }
  if (!folderOk) return cliFail(`Error: ${writeFailureText(output, 'export', { code: 'noFolder', message: '' })}`);
  cliJob = { input, output, format: args.format, params: [...merged.params], frame: args.frame };
  const done = new Promise<unknown>((resolveDone) => {
    cliDone = resolveDone;
  });
  return runCli(cliJob, {
    done,
    preload: join(import.meta.dirname, 'preload.cjs'),
    loadPage: (win) => loadPage(win, 'index'),
    launchArgument: launchArgument({ automation: true, cli: true, totalMemory: totalmem(), theme: appliedTheme }),
    icon: windowIcon(),
    probeFile: process.env.FLUSH_CLI_PROBE,
  });
}

/** O atualizador desta execução (null no lote e antes de startup) e a intenção de troca do último fechamento. */
let updater: Updater | null = null;
let updateIntent: 'restart' | 'later' | 'none' = 'none';

/** A pasta do programa (Windows: ela e a de cima; Linux: a do AppImage) aceita gravação? Um arquivo de teste criado e apagado. */
async function targetWritable(target: WindowsTarget | LinuxTarget, simulate: boolean): Promise<boolean> {
  const dirs = target.kind === 'win' ? [target.install, dirname(target.install)] : [dirname(target.appImage)];
  const files = nodeUpdateFiles();
  for (const dir of dirs) {
    try {
      if (simulate) await mkdir(dir, { recursive: true });
      const probe = join(dir, `.flush-write-test-${process.pid}`);
      await writeAtomic(probe, '');
      await files.rm(probe);
    } catch {
      return false;
    }
  }
  return true;
}

function makeUpdater(): Updater {
  const appImage = process.platform === 'linux' && process.env.APPIMAGE && existsSync(process.env.APPIMAGE) ? process.env.APPIMAGE : null;
  const env: UpdateEnvironment = {
    packaged: app.isPackaged,
    platform: process.platform,
    execPath: process.execPath,
    appImage,
    batch: batchMode(),
    e2e: e2eMode(),
    server: process.env.FLUSH_UPDATE_SERVER,
    tempDirs: [app.getPath('temp')],
    ignoreCase: process.platform === 'win32',
  };
  let mode: UpdateMode = updateMode(env);
  const platform: PackagePlatform = process.platform === 'win32' ? 'win' : 'linux';
  const arch: PackageArch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const unsupported = (process.platform !== 'win32' && process.platform !== 'linux') || (process.arch !== 'x64' && process.arch !== 'arm64');
  const tempDir = process.env.FLUSH_TEMP ?? app.getPath('temp');
  let target: WindowsTarget | LinuxTarget = simulatedTarget(platform, tempDir, platform === 'win' ? '\\' : '/');
  if (unsupported) mode = { kind: 'off', reason: 'platform' };
  else if (mode.kind === 'live' && mode.apply === 'real') {
    const real = platform === 'win' ? windowsTarget(process.execPath) : appImage ? linuxTarget(appImage) : null;
    if (real) target = real;
    else mode = { kind: 'off', reason: platform === 'win' ? 'layout' : 'not-appimage' };
  }
  const live = mode.kind === 'live' ? mode : null;
  // Com o servidor de teste, uma linha JSON por evento em FLUSH_UPDATE_LOG (só aí; fora disso o atualizador só escreve no console).
  const logFile = live?.endpoint.kind === 'test' ? process.env.FLUSH_UPDATE_LOG : undefined;
  const lines: string[] = [];
  const log = (event: string, data?: Record<string, unknown>) => {
    if (logFile) {
      lines.push(JSON.stringify({ event, ...data }));
      try {
        mkdirSync(dirname(logFile), { recursive: true });
        writeAtomicSync(logFile, `${lines.join('\n')}\n`);
      } catch {
        // o log de teste não derruba o programa
      }
    } else if (event === 'failed' || event === 'mode') console.log(`update: ${event} ${JSON.stringify(data ?? {})}`);
  };
  const offNet = { getText: () => Promise.reject(new Error('atualizador desligado')), download: () => Promise.reject(new Error('atualizador desligado')) };
  return createUpdater({
    mode,
    current: app.getVersion(),
    platform,
    arch,
    updatesDir: join(app.getPath('userData'), 'updates'),
    target,
    pid: process.pid,
    env: process.env,
    net: live ? createUpdateNet(live.endpoint, app.getVersion(), () => undefined) : offNet,
    readPrefs: () => {
      if (layoutFileOff()) return null;
      try {
        return readFileSync(preferencesPath(), 'utf8');
      } catch {
        return null;
      }
    },
    writable: (t) => targetWritable(t, live?.apply === 'simulate'),
    files: nodeUpdateFiles(),
    spawnDetached: (file, args, childEnv, cwd) => {
      // No Windows o PowerShell 5.1 não roda o script sob `detached` (DETACHED_PROCESS, sem console) e, sem ele, morre junto com o pai que sai logo:
      // um cmd.exe desanexado é quem abre o PowerShell (que ganha o próprio console, escondido pelo -WindowStyle Hidden) e sobrevive ao fim do programa.
      const win = process.platform === 'win32';
      const child = win
        ? spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', file, ...args], { detached: true, stdio: 'ignore', windowsHide: true, env: childEnv, cwd })
        : spawn(file, [...args], { detached: true, stdio: 'ignore', windowsHide: true, env: childEnv, cwd });
      child.on('error', (err) => console.log(`update: não abriu ${file}: ${err.message}`));
      child.unref();
    },
    timers: {
      set: (ms, fn) => {
        const handle = setTimeout(fn, ms);
        handle.unref();
        return handle;
      },
      clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    },
    notify: (notice) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:notice', notice);
    },
    openExternal: (url) => void shell.openExternal(url),
    log,
    systemRoot: process.env.SystemRoot ?? 'C:\\Windows',
  });
}

// Sem a trava este processo termina: o `second-instance` e o `whenReady` só valem no processo que ficou.
if (gotInstanceLock && !cliTerminal) {
  app.on('second-instance', (_e, _argv, _cwd, data) => {
    secondInstances++;
    const files = (data as { files?: unknown } | null)?.files;
    const paths = Array.isArray(files) ? files.filter((f): f is string => typeof f === 'string' && f.length > 0) : [];
    if (mainWindow && !mainWindow.isDestroyed()) bringToFront(mainWindow);
    if (paths.length > 0) deliver({ paths, startup: false });
  });
  app.whenReady().then(startup);
}

function startup() {
  registerIpc();
  // O tema da partida antes de qualquer janela (a principal nasce com a moldura e o argumento dele; o lote fica no Dark).
  applyThemePref(themePrefOfStorage());
  // A escala da partida é do main (o renderer só manda a que o OK muda); o lote e o e2e partem de 100%.
  appliedScale = interfaceScaleOfStorage();
  appliedTitleBarHeight = titleBarHeightOf(appliedScale);
  if (process.env.FLUSH_PROBE) return void writeProbe(process.env.FLUSH_PROBE);
  // Serve out/renderer ao Ruffle (o fetch do .wasm); nada fora dessa pasta.
  protocol.handle('flush-app', (req) => {
    const url = new URL(req.url);
    // A página de uma apresentação no Test Movie vem da memória (flush-app://slides/<n>/index.html): só a da abertura de agora; as outras (e qualquer outro caminho) não existem.
    if (url.hostname === 'slides') {
      const entry = testMovie;
      const match = /^\/(\d+)\/index\.html$/.exec(url.pathname);
      if (!entry || !match || entry.slidesId !== Number(match[1]) || !('page' in entry.request)) return new Response('not found', { status: 404 });
      return new Response(new Blob([entry.request.page as BlobPart], { type: 'text/html; charset=utf-8' }), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
    const root = join(import.meta.dirname, '../renderer');
    const file = join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root + sep)) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });
  if (cliCommand.kind === 'export') return runCliMode(cliCommand.args);
  const mode = comparisonMode(process.env);
  if (mode) return runComparison(mode);
  // O atualizador só existe no processo que tem a trava de instância (a pasta updates/ mora na pasta de dados) e fora do lote.
  if (!batchMode() && !cliMode()) updater = makeUpdater();
  return createWindow();
}
// Na exportação pela linha de comando a saída é do runCli (app.exit com o código): fechar a janela por fora não pode virar um app.quit() com saída 0.
app.on('window-all-closed', () => {
  if (!cliMode()) app.quit();
});
app.on('before-quit', () => mcpServer.close());
// Saída normal não deixa cópia (o leave() do renderer já encerrou a sessão; este é o caminho do X sem passar por ele). Queda do renderer: ficam.
app.on('will-quit', () => {
  if (!rendererGone) recoveryStore?.endSessionSync();
});
