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
import { emptyHistory, endMerge, record, undo, undoneSteps, type History } from '../history';
import { stepRecord, type StepAction } from '../historyPanel';
import { keepCounters, singleLayer } from '../layers';
import { parseDocument, serializeDocument } from '../nfl';
import { savedDocumentOf, type DocumentEditorState } from '../openDocuments';
import { beginPlayback, endPlayback } from '../playback';
import type { ReplayOp } from '../replayOp';
import { DEFAULT_TOOLBAR, type ToolbarPaint } from '../repaint';
import { sceneView, unSceneView } from '../scenes';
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
import { isEditTool } from './editTools';
import { fileDoneResult, runFileTool, type McpFileEnv } from './files';
import { isFileTool } from './fileTools';
import { fontToolResult, runFontTool, type McpFontEnv } from './fonts';
import { isFontTool } from './fontTools';
import { dxfPathProblem } from './importDxf';
import { svgPathProblem } from './importSvg';
import type { McpToolResult } from './protocol';
import { outcomeResult, runReadTool } from './read';
import { runTimelineTool, timelineResult, type McpTimelineEdit } from './timeline';
import { isTimelineTool } from './timelineTools';
import { MCP_READ_TOOLS, checkToolArguments } from './tools';
import { editorFramesState, editorView, okOutcome, type McpOutcome, type McpWorld } from './world';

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
  /** Ctrl+Z até o começo como o App.restore (keepTweenSymbols dos passos com keepsLibrary e keepCounters do presente). */
  undoAll(): { readonly restored: Doc; readonly start: Doc; readonly steps: number };
}

/** Sem o corte do Preferences > Undo levels (100): a sequência longa desfaz todos os passos. */
const HARNESS_UNDO_LIMIT = 1_000_000;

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

  const world = (): McpWorld => ({ documents: [{ id: 1, file, editor }], front: 1 });

  /** App.checkpoint: grava o estado de antes como um passo e marca o documento. */
  const checkpoint = (action: StepAction, before: DocumentEditorState, replay?: readonly ReplayOp[]): void => {
    history = record(history, before, { ...stepRecord(action), ...(replay ? { replay } : {}) });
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

  // ---- As seis portas ----

  function callEdit(name: string, args: Readonly<Record<string, unknown>>, busy: McpBusy | null): McpHarnessCall {
    // mcpActions.callEditTool: o arquivo do import_svg é conferido e lido antes da chamada.
    const svgFile: McpSvgFile | undefined = name === 'import_svg' && typeof args.path === 'string' ? (svgPathProblem(args.path, platform) ?? (svgFiles[args.path] ? { path: args.path, bytes: svgFiles[args.path]! } : { path: args.path, failure: 'unreadable' as const })) : undefined;
    const dxfFile: McpImportFile | undefined = name === 'import_dxf' && typeof args.path === 'string' ? (dxfPathProblem(args.path, platform) ?? (dxfFiles[args.path] ? { path: args.path, bytes: dxfFiles[args.path]! } : { path: args.path, failure: 'unreadable' as const })) : undefined;
    const out = runEditTool(world(), { toolbar, objectDrawing, textAttrs, fonts, contactSensitive, now, busy, ...(svgFile ? { svgFile } : {}), ...(opts.svgRead && name === 'import_svg' ? { svgRead: opts.svgRead } : {}), ...(dxfFile ? { dxfFile } : {}), ...(opts.dxfRead && name === 'import_dxf' ? { dxfRead: opts.dxfRead } : {}) }, name, args) as McpOutcome<McpEdit>;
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
      if (name === 'capture_stage') return callCapture(args);
      const outcome = runReadTool(world(), name, args);
      return { result: outcome === null ? errorResult(`Unknown tool: ${name}`) : outcomeResult(outcome), step: null, recorded: null };
    },
    editor: () => editor,
    world,
    saved: () => savedDocumentOf(editor),
    playing: () => playing,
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
