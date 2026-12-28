// O MCP rodado e aplicado como o renderer e o App fazem, no core, para os testes e a rodada longa (`npm run mcp-fuzz`) acharem argumento hostil
// sem abrir janela. Repete o que o `mcpActions.callTool` e o `App.applyMcpEdit`/`applyMcpTimeline`/`restore` fazem (o nome da função de lá vem em cada trecho); juntar
// os dois num despacho comum seria refatorar código que funciona, e o e2e prova o caminho real. Só os testes e o script usam este módulo. Puro.
import { checkDocument, documentDamagedText, SAVED_DOCUMENT_RULES } from '../checkDocument';
import { deepFreeze } from '../deepFreeze';
import type { Doc } from '../document';
import { applyDocumentProperties } from '../documentProperties';
import { documentDifference } from '../documentDiff';
import { FACTORY_EXPORT_PREFS } from '../exportDialog';
import { stageSpanCells, type FramesStageState } from '../frames';
import { composeGifFrames, readGif } from '../gif';
import { imageHeader, type ImageFormat } from '../imageFile';
import { gifFrameDelays, rgbaToLossless, type ImportedImage } from '../importMedia';
import { inflateRaw } from '../inflate';
import { decodePng, type RgbaImage } from '../png';
import { zlibStored } from '../zlibStore';
import { emptyHistory, endMerge, record, undo, undoneSteps, type History } from '../history';
import { stepRecord, type StepAction } from '../historyPanel';
import { keepCounters, singleLayer } from '../layers';
import { parseDocument, serializeDocument } from '../nfl';
import { savedDocumentOf, type DocumentEditorState } from '../openDocuments';
import { beginPlayback, endPlayback } from '../playback';
import type { ReplayOp } from '../replayOp';
import { DEFAULT_TOOLBAR, type ToolbarPaint } from '../repaint';
import { sceneView, unSceneView } from '../scenes';
import { renameScreen, revealScreens, type ScreenEdit } from '../screenEdit';
import { enterScreen, initialScreenSession, leaveScreen, type ScreenLeave } from '../screens';
import { currentScreen, screenById, switchScreen } from '../screenTree';
import { mainKeyFrame } from '../selection';
import { markChanged, untitledFile } from '../session';
import { unSymbolView } from '../symbolEdit';
import { TEXT_TOOL_FACTORY, type TextToolAttributes } from '../text/textTool';
import type { FontEnvironment } from '../text/fonts';
import type { FontFaceInfo } from '../text/sfnt';
import { preferUserFaces, type FontLoadResult } from '../text/userFonts';
import { keepTweenSymbols } from '../tweenFrames';
import { planCapture } from './capture';
import { MCP_BUSY_TEXT, editResult, runEditTool, type McpBusy, type McpEdit, type McpDxfRead, type McpImportFile, type McpSvgFile, type McpSvgRead } from './edit';
import { MCP_EDIT_TOOLS, isEditTool } from './editTools';
import { fileDoneResult, runFileTool, type McpFileEnv } from './files';
import { isFileTool } from './fileTools';
import { fontToolResult, runFontTool, type McpFontEnv } from './fonts';
import { isFontTool } from './fontTools';
import { runSlideTool, slideResult } from './slides';
import { isSlideTool } from './slideTools';
import { dxfPathProblem } from './importDxf';
import { checkImageFile, damagedImageText, imageReadFailureText, imageSourceOf } from './importImage';
import { svgPathProblem } from './importSvg';
import type { McpToolResult } from './protocol';
import { outcomeResult, runReadTool } from './read';
import { runTimelineTool, timelineResult, type McpTimelineEdit } from './timeline';
import { isTimelineTool } from './timelineTools';
import { MCP_READ_TOOLS, checkToolArguments } from './tools';
import { editorFramesState, editorView, failOutcome, okOutcome, type McpOutcome, type McpWorld } from './world';

export interface McpHarnessOptions {
  readonly fonts: FontEnvironment;
  /** DEFAULT_TOOLBAR. */
  readonly toolbar?: ToolbarPaint;
  /** TEXT_TOOL_FACTORY com a 1ª face de `fonts`. */
  readonly textAttrs?: TextToolAttributes;
  /** false. */
  readonly objectDrawing?: boolean;
  /** true. */
  readonly contactSensitive?: boolean;
  /** 1000. */
  readonly now?: number;
  /** 'win32'. */
  readonly platform?: string;
  /** Os arquivos .svg que o import_svg pode ler, por caminho (o renderer os lê por IPC); sem o caminho aqui, a leitura falha. Nenhum. */
  readonly svgFiles?: Readonly<Record<string, Uint8Array>>;
  /** A leitura do SVG que o renderer faz antes da chamada (McpEditEnv.svgRead), passada a toda chamada de import_svg. Nenhuma. */
  readonly svgRead?: McpSvgRead;
  /** Os arquivos .dxf que o import_dxf pode ler, por caminho (como svgFiles). Nenhum. */
  readonly dxfFiles?: Readonly<Record<string, Uint8Array>>;
  /** A leitura do DXF que o renderer faz antes da chamada (McpEditEnv.dxfRead), passada a toda chamada de import_dxf. Nenhuma. */
  readonly dxfRead?: McpDxfRead;
  /** Os arquivos de imagem que o import_image pode ler, por caminho (como svgFiles). Nenhum. */
  readonly imageFiles?: Readonly<Record<string, Uint8Array>>;
  /** Os quadros da imagem como o Chromium os daria. Padrão: o PNG e o GIF pelo core; JPEG e BMP, um quadro do tamanho do cabeçalho (os pixels não são conferidos aqui). */
  readonly decodeImage?: (bytes: Uint8Array, format: ImageFormat, allFrames: boolean) => RgbaImage[];
  /** A compressão dos pixels sem perda. Padrão: zlib sem comprimir. */
  readonly deflate?: (raw: Uint8Array) => Uint8Array;
  /** As faces de <userData>/fonts no começo (as que o list_fonts diz carregadas). Nenhuma. */
  readonly loadedFonts?: readonly FontFaceInfo[];
  /** O que o main responde ao load_font (o renderer chama loadFontFile). Padrão: ok sem faces, com o arquivo guardado = o caminho (o plano aceito, sem E/S, como as de arquivo). */
  readonly fontLoad?: (path: string) => FontLoadResult;
  /** Congela fundo cada estado do editor antes de cada chamada (os Uint8Array ficam): mutação vira TypeError (invariante 1). Padrão true. */
  readonly freeze?: boolean;
}

export interface McpHarnessCall {
  /** O McpToolResult como o renderer montaria (editResult, timelineResult, outcomeResult, fileDoneResult; a captura sem os bytes do PNG). */
  readonly result: McpToolResult;
  /** O passo gravado; null = nenhum. */
  readonly step: StepAction | null;
  /** O estado que o checkpoint gravou (o `before`); null sem passo. */
  readonly recorded: DocumentEditorState | null;
}

export interface McpHarness {
  /**
   * Uma chamada como o mcpActions.callTool: leitura (runReadTool), capture_stage (checkToolArguments + planCapture), edição (runEditTool, aplicado
   * como o App.applyMcpEdit), Timeline (runTimelineTool, aplicado como o App.applyMcpTimeline, com o stopFirst e o playback do callTimelineTool),
   * arquivo (runFileTool: o plano não é executado, sem E/S), fonte (runFontTool: o load_font passa pelo `fontLoad` e o catálogo vale na chamada seguinte). `busy` = o mcpBusyNow; 'playing' vem sozinho com a reprodução ligada. Não pega
   * exceção do core (quem chama conta como defeito).
   */
  call(name: string, args: Readonly<Record<string, unknown>>, busy?: Exclude<McpBusy, 'playing'> | null): McpHarnessCall;
  editor(): DocumentEditorState;
  /** { documents: [{ id: 1, file: untitledFile(1), editor }], front: 1 }. */
  world(): McpWorld;
  /** savedDocumentOf(editor()). */
  saved(): Doc;
  playing(): boolean;
  /** Um Ctrl+Z, com a tela do passo (planScreenHistoryStep); devolve o passo desfeito, null sem nada a desfazer. */
  undo(): StepAction | null;
  /** Ctrl+Z até o começo como o App.restore (keepTweenSymbols dos passos com keepsLibrary e keepCounters do presente). */
  undoAll(): { readonly restored: Doc; readonly start: Doc; readonly steps: number };
}

/** Sem o corte do Preferences > Undo levels (100): a sequência longa desfaz todos os passos. */
const HARNESS_UNDO_LIMIT = 1_000_000;

function decodeInCore(bytes: Uint8Array, format: ImageFormat, allFrames: boolean): RgbaImage[] {
  const { width, height } = imageHeader(bytes)!;
  // O teto da saída: as linhas com o byte do filtro, com folga para as passadas do Adam7.
  if (format === 'png') return [decodePng(bytes, (zlib) => inflateRaw(zlib.subarray(2), (width * 4 + 1) * height * 2))];
  if (format === 'gif') {
    const frames = composeGifFrames(readGif(bytes));
    return allFrames ? frames : frames.slice(0, 1);
  }
  return [{ width, height, data: new Uint8Array(width * height * 4) }];
}

/** O readMcpImage sem espera: a mesma ordem e as mesmas recusas, com os arquivos da memória. */
function readImageNow(args: Readonly<Record<string, unknown>>, platform: string, opts: McpHarnessOptions): McpOutcome<ImportedImage> {
  const source = imageSourceOf(args, platform);
  if (!source.ok) return source;
  const { name, path } = source.value;
  const bytes = source.value.bytes ?? opts.imageFiles?.[path];
  if (!bytes) return failOutcome(imageReadFailureText(name, 'The file does not exist.'));
  const checked = checkImageFile(name, bytes);
  if (!checked.ok) return checked;
  const { format } = checked.value;
  try {
    const delays = format === 'gif' ? gifFrameDelays(bytes) : [];
    const images = (opts.decodeImage ?? decodeInCore)(bytes, format, delays.length > 1);
    if (images.length === 0) return failOutcome(damagedImageText(name));
    const frames = images.map((img) => {
      if (format === 'jpeg') return { width: img.width, height: img.height, data: { format: 'jpeg' as const, bytes } };
      const { raw, hasAlpha } = rgbaToLossless(img);
      return { width: img.width, height: img.height, data: { format: 'lossless' as const, hasAlpha, zlib: (opts.deflate ?? zlibStored)(raw) } };
    });
    // Como o renderer: os bytes do `data` não têm data de arquivo.
    const modified = source.value.bytes ? {} : { modified: opts.now ?? 1000 };
    return okOutcome({ kind: 'image', name, path, ...modified, format, frames, ...(format === 'gif' ? { delays: frames.map((_, i) => delays[i] ?? 0) } : {}) });
  } catch {
    return failOutcome(damagedImageText(name));
  }
}

const errorResult = (text: string): McpToolResult => ({ content: [{ type: 'text', text }], isError: true });

/** O documento de `view` (a vista do editor) de volta no documento de verdade: a lente de símbolo e a de cena desfeitas (setDoc → setRootDoc do App). */
const realFromView = (ed: DocumentEditorState, view: Doc): Doc =>
  unSceneView(unSymbolView(sceneView(ed.real, ed.scenes.current), ed.symbolLevels, view), ed.scenes.current);

/** O nome do arquivo do caminho (o texto depois do último separador). */
const fileNameOfPath = (path: string): string => path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);

export function createMcpHarness(start: DocumentEditorState, opts: McpHarnessOptions): McpHarness {
  // O catálogo muda com o load_font (o refreshFontCatalog do renderer): o add_text seguinte vê a família.
  let fonts = opts.fonts;
  let loaded: readonly FontFaceInfo[] = opts.loadedFonts ?? [];
  const fontLoad = opts.fontLoad ?? ((path: string): FontLoadResult => ({ ok: true, name: fileNameOfPath(path), stored: path, removed: [], faces: [] }));
  const toolbar = opts.toolbar ?? DEFAULT_TOOLBAR;
  const textAttrs = opts.textAttrs ?? { ...TEXT_TOOL_FACTORY, face: fonts.catalog[0]?.family ?? TEXT_TOOL_FACTORY.face };
  const objectDrawing = opts.objectDrawing ?? false;
  const contactSensitive = opts.contactSensitive ?? true;
  const now = opts.now ?? 1000;
  const platform = opts.platform ?? 'win32';
  const svgFiles = opts.svgFiles ?? {};
  const dxfFiles = opts.dxfFiles ?? {};
  const freeze = opts.freeze ?? true;

  let editor = start;
  let history = emptyHistory<DocumentEditorState>(HARNESS_UNDO_LIMIT);
  let file = untitledFile(1);
  let playing = false;
  // O passo do histórico só guarda o nome da linha; o undo() devolve a ação.
  const actions: StepAction[] = [];

  const world = (): McpWorld => ({ documents: [{ id: 1, file, editor }], front: 1 });

  /** App.checkpoint: grava o estado de antes como um passo e marca o documento. */
  const checkpoint = (action: StepAction, before: DocumentEditorState, replay?: readonly ReplayOp[]): void => {
    history = record(history, before, { ...stepRecord(action), ...(replay ? { replay } : {}) });
    actions.push(action);
    file = markChanged(file);
  };

  // ---- Edição (App.applyMcpEdit) ----

  function applyEdit(e: McpEdit): DocumentEditorState | null {
    const cur = editor;
    // endNudge: a soma das setas termina.
    history = endMerge(history);
    // O checkpoint do App lê o estado da renderização de antes: a Pen em construção ainda está lá (setPen(null) vem depois).
    let recorded: DocumentEditorState | null = null;
    if (e.action) {
      recorded = e.committed ? { ...cur, real: realFromView(cur, e.committed), stage: { ...cur.stage, selection: null } } : cur;
      checkpoint(e.action, recorded, e.replay);
    }
    const oldView = editorView(cur);
    const real = e.view !== oldView ? realFromView(cur, e.view) : cur.real;
    let stage = cur.stage;
    if (stage.pen) stage = { ...stage, pen: null };
    // selectOnStage: a seleção e, com algo selecionado na cena, o trecho dele na Timeline (sem o Edit Multiple Frames, só se não há células).
    stage = { ...stage, selection: e.selection };
    if (e.selection && !stage.scope) stage = { ...stage, cells: stage.cells ?? stageSpanCells(oldView.timelines[0]!, e.selection.layer, mainKeyFrame(e.selection)) };
    if (e.current !== null) stage = { ...stage, layers: singleLayer(e.current) };
    if (e.clearCells) stage = { ...stage, cells: null };
    editor = { ...cur, real, stage };
    return recorded;
  }

  // ---- Timeline (App.applyMcpTimeline) ----

  /** setFramesState: o documento (pela lente) e o estado do palco de uma vez. */
  const setFramesState = (next: FramesStageState): void => {
    const { doc, ...stage } = next;
    editor = { ...editor, real: realFromView(editor, doc), stage };
  };

  function applyTimeline(e: McpTimelineEdit): { readonly action: StepAction | null; readonly recorded: DocumentEditorState | null } {
    const cur = editor;
    if (e.kind === 'document') {
      // applyDocProps: Modify FLA Document grava sem parar a reprodução e aplica na raiz (setRootDoc).
      history = endMerge(history);
      checkpoint('document.modify', cur);
      editor = { ...cur, real: unSceneView(applyDocumentProperties(sceneView(cur.real, cur.scenes.current), e.change), cur.scenes.current) };
      return { action: 'document.modify', recorded: cur };
    }
    if (e.kind !== 'state') return { action: null, recorded: null };
    history = endMerge(history);
    let recorded: DocumentEditorState | null = null;
    if (e.action) {
      const b = e.before;
      recorded = { ...cur, real: realFromView(cur, b.doc), stage: { ...cur.stage, selection: b.selection, subselection: b.subselection, pen: b.pen, layers: b.layers, frame: b.frame, cells: b.cells } };
      checkpoint(e.action, recorded);
    }
    setFramesState(e.after);
    return { action: e.action, recorded };
  }

  // ---- Slides (App.mcpSlides) ----

  /** App.pickScreen e App.runScreenEdit: sai da tela (leaveScreen), aplica na que fica atual e entra nela (enterScreen); as mães recolhidas se abrem. */
  function enterSlide(left: ScreenLeave, next: Doc, forget: string | null): void {
    const session = editor.screens ?? initialScreenSession();
    const memory = new Map(left.memory);
    if (forget !== null) memory.delete(forget);
    const collapsed = revealScreens(next, session.collapsed, [currentScreen(next)!.id]);
    const scenes = new Map(left.scenes);
    scenes.delete(editor.scenes.ids[editor.scenes.current]!);
    editor = { ...editor, real: next, sceneMemory: scenes, symbolLevels: [], symbolMemory: left.symbols, stage: enterScreen(next, editor.scenes, memory), screens: { ...session, picked: true, choice: null, memory, collapsed } };
  }

  function leaveSlide(): ScreenLeave {
    const root = sceneView(editor.real, editor.scenes.current);
    const session = { root, levels: editor.symbolLevels, state: editorFramesState(editor), memory: editor.symbolMemory };
    return leaveScreen(session, editor.scenes, editor.sceneMemory, (editor.screens ?? initialScreenSession()).memory);
  }

  function callSlide(name: string, args: Readonly<Record<string, unknown>>, busy: McpBusy | null): McpHarnessCall {
    const env = (b: McpBusy | null) => ({ busy: b, fileBusy: false });
    let out = runSlideTool(world(), env(busy), name, args)!;
    if (out.ok && out.value.kind === 'stopFirst') {
      playing = false;
      out = runSlideTool(world(), env(null), name, args)!;
    }
    let step: StepAction | null = null;
    let recorded: DocumentEditorState | null = null;
    if (out.ok) {
      const e = out.value;
      if (e.kind === 'select') {
        const session = editor.screens ?? initialScreenSession();
        if (currentScreen(editor.real)!.id === e.id && editor.symbolLevels.length === 0) {
          const collapsed = revealScreens(editor.real, session.collapsed, [e.id]);
          if (collapsed !== session.collapsed || !session.picked || session.choice) editor = { ...editor, screens: { ...session, picked: true, choice: null, collapsed } };
        } else {
          playing = false;
          const left = leaveSlide();
          enterSlide(left, switchScreen(left.real, e.id), null);
        }
      } else if (e.kind === 'rename') {
        const renamed = renameScreen(editor.real, e.edit.id, screenById(e.edit.doc, e.edit.id)!.name) as ScreenEdit;
        recorded = editor;
        step = renamed.action;
        history = endMerge(history);
        checkpoint(step, recorded);
        editor = { ...editor, real: renamed.doc };
      } else if (e.kind === 'tree') {
        playing = false;
        recorded = editor;
        step = e.action;
        history = endMerge(history);
        checkpoint(step, recorded);
        const left = leaveSlide();
        const edit = e.make(left.real)!;
        enterSlide(left, edit.doc, e.inserted ? edit.id : null);
      }
    }
    return { result: slideResult(out, world()), step, recorded };
  }

  // ---- As sete portas ----

  function callEdit(name: string, args: Readonly<Record<string, unknown>>, busy: McpBusy | null): McpHarnessCall {
    // mcpActions.callEditTool: o arquivo do import_svg é conferido e lido antes da chamada.
    const svgFile: McpSvgFile | undefined = name === 'import_svg' && typeof args.path === 'string' ? (svgPathProblem(args.path, platform) ?? (svgFiles[args.path] ? { path: args.path, bytes: svgFiles[args.path]! } : { path: args.path, failure: 'unreadable' as const })) : undefined;
    const dxfFile: McpImportFile | undefined = name === 'import_dxf' && typeof args.path === 'string' ? (dxfPathProblem(args.path, platform) ?? (dxfFiles[args.path] ? { path: args.path, bytes: dxfFiles[args.path]! } : { path: args.path, failure: 'unreadable' as const })) : undefined;
    // Como o renderer: os argumentos são conferidos antes de qualquer leitura.
    const imageRead = name === 'import_image' && checkToolArguments(MCP_EDIT_TOOLS.find((t) => t.name === name)!, args) === null ? readImageNow(args, platform, opts) : undefined;
    const out = runEditTool(world(), { ...(imageRead ? { imageRead } : {}), toolbar, objectDrawing, textAttrs, fonts, contactSensitive, now, busy, ...(svgFile ? { svgFile } : {}), ...(opts.svgRead && name === 'import_svg' ? { svgRead: opts.svgRead } : {}), ...(dxfFile ? { dxfFile } : {}), ...(opts.dxfRead && name === 'import_dxf' ? { dxfRead: opts.dxfRead } : {}) }, name, args) as McpOutcome<McpEdit>;
    let step: StepAction | null = null;
    let recorded: DocumentEditorState | null = null;
    if (out.ok) {
      recorded = applyEdit(out.value);
      step = out.value.action;
    }
    return { result: editResult(out, world()), step, recorded };
  }

  function callTimeline(name: string, args: Readonly<Record<string, unknown>>, busy: McpBusy | null): McpHarnessCall {
    const env = (b: McpBusy | null) => ({ busy: b, now });
    let out = runTimelineTool(world(), env(busy), name, args)!;
    // callTimelineTool: a Timeline toca → para e chama de novo (o gesto 'stopThenAct').
    if (out.ok && out.value.kind === 'stopFirst') {
      playing = false;
      out = runTimelineTool(world(), env(null), name, args)!;
      if (out.ok && out.value.kind === 'stopFirst') return { result: errorResult(MCP_BUSY_TEXT.playing), step: null, recorded: null };
    }
    if (out.ok && out.value.kind === 'scene') throw new Error('scene não suportado no harness');
    let step: StepAction | null = null;
    let recorded: DocumentEditorState | null = null;
    if (out.ok) {
      if (out.value.kind === 'playback') {
        if (out.value.play) {
          if (!playing) {
            const begun = beginPlayback(editorFramesState(editor), now);
            if (begun) {
              setFramesState(begun.state);
              playing = true;
            }
          }
          if (!playing) return { result: errorResult('Nothing to play: the timeline has one frame.'), step: null, recorded: null };
        } else if (playing) {
          setFramesState(endPlayback(editorFramesState(editor), editor.stage.frame));
          playing = false;
        }
      } else {
        const applied = applyTimeline(out.value);
        step = applied.action;
        recorded = applied.recorded;
      }
    }
    return { result: timelineResult(out, world(), playing), step, recorded };
  }

  function callFile(name: string, args: Readonly<Record<string, unknown>>, busy: McpBusy | null): McpHarnessCall {
    const env: McpFileEnv = { busy, fileBusy: false, platform, exporting: false, exportPrefs: FACTORY_EXPORT_PREFS, videoFormats: ['mp4', 'webm'], slideNumber: false };
    const outcome = runFileTool(world(), env, name, args)!;
    // O plano não é executado: nenhuma janela, nenhum arquivo, nenhum passo de Desfazer.
    const result = outcome.ok ? fileDoneResult(outcome.value, okOutcome({}), world()) : errorResult(outcome.message);
    return { result, step: null, recorded: null };
  }

  function callFont(name: string, args: Readonly<Record<string, unknown>>, busy: McpBusy | null): McpHarnessCall {
    // mcpActions.callFontTool: a regra confere o pedido; o load_font vai ao main (fontLoad) e, com ok, o catálogo e as carregadas passam a ter as faces novas na frente.
    const env: McpFontEnv = { busy, fileBusy: false, platform, catalog: fonts.catalog, loaded };
    const outcome = runFontTool(env, name, args)!;
    if (!outcome.ok) return { result: errorResult(outcome.message), step: null, recorded: null };
    if (outcome.value.kind === 'list') return { result: fontToolResult(outcome.value), step: null, recorded: null };
    const done = fontLoad(outcome.value.path);
    if (done.ok) {
      loaded = preferUserFaces(done.faces, loaded);
      fonts = { ...fonts, catalog: preferUserFaces(done.faces, fonts.catalog) };
    }
    return { result: fontToolResult(outcome.value, done), step: null, recorded: null };
  }

  function callCapture(args: Readonly<Record<string, unknown>>): McpHarnessCall {
    const bad = checkToolArguments(MCP_READ_TOOLS.find((t) => t.name === 'capture_stage')!, args);
    if (bad !== null) return { result: errorResult(bad), step: null, recorded: null };
    const plan = planCapture(world(), args);
    if (!plan.ok) return { result: errorResult(plan.message), step: null, recorded: null };
    const { plan: image, frame, timeline } = plan.value;
    // Sem os bytes do PNG: quem desenha é o renderer.
    const result: McpToolResult = { content: [{ type: 'image', data: '', mimeType: 'image/png' }], structuredContent: { width: image.width, height: image.height, frame, timeline } };
    return { result, step: null, recorded: null };
  }

  return {
    call(name, args, busy = null) {
      if (freeze) deepFreeze(editor);
      // mcpBusyNow: janela > arraste > texto em edição > reprodução.
      const effective: McpBusy | null = busy ?? (playing ? 'playing' : null);
      if (isEditTool(name)) return callEdit(name, args, effective);
      if (isTimelineTool(name)) return callTimeline(name, args, effective);
      if (isFileTool(name)) return callFile(name, args, effective);
      if (isFontTool(name)) return callFont(name, args, effective);
      if (isSlideTool(name)) return callSlide(name, args, effective);
      if (name === 'capture_stage') return callCapture(args);
      const outcome = runReadTool(world(), name, args);
      return { result: outcome === null ? errorResult(`Unknown tool: ${name}`) : outcomeResult(outcome), step: null, recorded: null };
    },
    editor: () => editor,
    world,
    saved: () => savedDocumentOf(editor),
    playing: () => playing,
    undo() {
      playing = false;
      const result = undo(history, editor);
      if (!result) return null;
      const undone = undoneSteps(history, result.history, result.present);
      const kept = keepTweenSymbols(result.present.real, undone.map((u) => ({ before: u.before.real, after: u.after.real, ...(u.step.keepsLibrary ? { keepsLibrary: true as const } : {}) })));
      editor = { ...result.present, real: keepCounters(editor.real, kept) };
      history = result.history;
      return actions.pop() ?? null;
    },
    undoAll() {
      playing = false;
      let present = editor;
      let h: History<DocumentEditorState> = history;
      let steps = 0;
      let last: { readonly before: Doc; readonly after: Doc; readonly keepsLibrary?: true; readonly present: Doc } | null = null;
      for (;;) {
        const result = undo(h, present);
        if (!result) break;
        // App.withKeptSymbols: o Desfazer do Create Classic Tween deixa os símbolos "Tween N" na Library.
        const undone = undoneSteps(h, result.history, result.present).map((u) => ({ before: u.before.real, after: u.after.real, ...(u.step.keepsLibrary ? { keepsLibrary: true as const } : {}) }));
        const kept = keepTweenSymbols(result.present.real, undone);
        // App.withScenes: os contadores de nome das camadas ficam com o máximo.
        last = { ...undone[0]!, present: present.real };
        present = { ...result.present, real: keepCounters(present.real, kept) };
        h = result.history;
        steps++;
      }
      // O começo com os mesmos keep do último Desfazer (o passo mais antigo): é ele que devolve o estado do começo.
      let begin = savedDocumentOf(start);
      if (last) begin = keepCounters(last.present, keepTweenSymbols(begin, [{ before: last.before, after: last.after, ...(last.keepsLibrary ? { keepsLibrary: true as const } : {}) }]));
      return { restored: savedDocumentOf(present), start: begin, steps };
    },
  };
}

/**
 * checkDocument(doc, 10, SAVED_DOCUMENT_RULES) → serializeDocument → parseDocument(texto, doc.name) → documentDifference(reaberto, doc, 'exact').
 * null = grava e reabre igual; senão o texto do problema.
 */
export function savedDocumentProblem(doc: Doc): string | null {
  const [problem] = checkDocument(doc, 1, SAVED_DOCUMENT_RULES);
  if (problem) return documentDamagedText(problem);
  const read = parseDocument(serializeDocument(doc), doc.name);
  if (!read.ok) return `o arquivo gravado não reabre: ${read.error.message}`;
  const difference = documentDifference(read.doc, doc, 'exact');
  return difference === null ? null : `o arquivo reaberto difere do gravado: ${difference}`;
}
