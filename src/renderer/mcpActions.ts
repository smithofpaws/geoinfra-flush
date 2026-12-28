// O servidor MCP no renderer: monta o McpWorld (os documentos abertos como o App os guarda), roda a ferramenta do core, desenha a captura
// do palco e guarda o estado do servidor. Nenhuma regra mora aqui (src/core/mcp/); nada daqui muda o documento, o Desfazer nem o History.
import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { bytesToBase64 } from '../core/base64';
import type { OpenDocuments } from '../core/openDocuments';
import type { ExtraPrefs } from '../core/extraOptions';
import { planCapture } from '../core/mcp/capture';
import { editResult, type McpEdit, type McpDxfRead, type McpEditEnv, type McpImportFile, type McpSvgFile, type McpSvgRead } from '../core/mcp/edit';
import { dxfPathProblem } from '../core/mcp/importDxf';
import { svgPathProblem } from '../core/mcp/importSvg';
import { readMcpImage, type McpImageIo } from '../core/mcp/importImage';
import { classifyImportFile } from '../core/importMedia';
import { DXF_MAX_BYTES, readDxf, readDxfBytes } from '../core/dxf/dxfImport';
import { dxfTextFaces } from '../core/dxf/dxfPlacement';
import { MCP_EDIT_TOOLS, isEditTool } from '../core/mcp/editTools';
import { timelineResult, type McpTimelineEdit } from '../core/mcp/timeline';
import { MCP_TIMELINE_TOOLS, isTimelineTool } from '../core/mcp/timelineTools';
import { MCP_FILE_TOOLS, isFileTool, mcpCallDeadline, mcpDeadlineText } from '../core/mcp/fileTools';
import { fileDoneResult, runFileTool, type McpFileDone, type McpFileEnv } from '../core/mcp/files';
import { MCP_FONT_TOOLS, isFontTool } from '../core/mcp/fontTools';
import { fontToolResult, runFontTool, type McpFontEnv } from '../core/mcp/fonts';
import { FACTORY_EXPORT_PREFS, parseExportPrefs } from '../core/exportDialog';
import type { DocumentPropertiesChange } from '../core/documentProperties';
import { mcpExportHtml, mcpExportImage, mcpExportMovie } from './mcpFiles';
import { videoFormatsAvailable } from './videoEncode';
import { MCP_BUSY_TEXT } from '../core/mcp/edit';
import type { McpToolResult } from '../core/mcp/protocol';
import { outcomeResult, runReadTool } from '../core/mcp/read';
import { mcpListenConfig, type McpServerStatus } from '../core/mcp/settings';
import { MCP_READ_TOOLS, checkToolArguments } from '../core/mcp/tools';
import { savedDoc, type McpOutcome, type McpOpenDocument, type McpWorld } from '../core/mcp/world';
import type { TextToolAttributes } from '../core/text/textTool';
import { exportPngOfPlan, exportPngOfSlide } from './exportImage';
import { ensureBitmaps } from './bitmapCache';
import { decode } from './importActions';
import { slideResult, type McpSlideEdit } from '../core/mcp/slides';
import { MCP_SLIDE_TOOLS, isSlideTool } from '../core/mcp/slideTools';
import type { NewDocumentRequest } from '../core/newDocument';
import { readSvg, readSvgBytes } from '../core/svg/svgImport';
import { svgTextFaces } from '../core/svg/svgTextPlacement';
import { ensureFontFaces, ensureFonts, ensureRunFont, fontEnvironment, loadedFontCatalog, refreshFontCatalog } from './fontCache';
import { APP_NAME } from '../core/packaging';

/** O que o renderer lê antes da chamada de edição (arquivos e leituras de SVG e DXF), para o env da ferramenta. */
export type McpPreRead = Pick<McpEditEnv, 'svgFile' | 'svgRead' | 'dxfFile' | 'dxfRead' | 'imageRead'>;

/** A E/S do import_image: o arquivo pelo main e os pixels pelo mesmo decodificador do Import, com todos os quadros. */
const imageIo: McpImageIo = {
  read: (path, maxBytes) => window.host.readImportFile(path, maxBytes),
  decode: async (file) => {
    const made = await decode({ ...file, cls: classifyImportFile(file.name, file.bytes) }, false, 'library');
    if (made === 'skipped' || made.kind !== 'image') throw new Error('não é imagem');
    return made;
  },
};

export interface McpActionsDeps {
  /** O McpWorld de agora: documentTabs + parked(id).editor + a foto estável do da frente. */
  world(): McpWorld;
  /** O App roda runEditTool com o estado e o McpEditEnv de agora e, se ok, aplica (applyMcpEdit). null = não é de edição. */
  edit(name: string, args: Readonly<Record<string, unknown>>, pre?: McpPreRead): McpOutcome<McpEdit> | null;
  /** Os atributos de add_text com a barra de agora, para carregar a fonte antes (ensureRunFont). */
  textAttrs(args: Readonly<Record<string, unknown>>): McpOutcome<TextToolAttributes>;
  /** O App roda runTimelineTool com o estado de agora e, se ok, aplica ('state' e 'document', applyMcpTimeline). null = não é da Timeline. */
  timeline(name: string, args: Readonly<Record<string, unknown>>): McpOutcome<McpTimelineEdit> | null;
  /** O App roda runSlideTool com o estado de agora e, se ok, aplica como o gesto do Screen Outline. null = não é de slides. */
  slides(name: string, args: Readonly<Record<string, unknown>>): McpOutcome<McpSlideEdit> | null;
  /** O goToScene do App (Edit Scene: sem passo, sem parar a reprodução). */
  goToScene(index: number): void;
  /** Control > Play (parado, o toggle) e Stop (o halt); isPlaying lê a reprodução na hora (o ref). */
  play(): void;
  stop(): void;
  isPlaying(): boolean;
  /** Os arquivos: o estado do programa de agora (janela, arraste, texto, ação de arquivo), New, Open e Save sem janela (fileActions.mcp). */
  files: {
    env(): Pick<McpFileEnv, 'busy' | 'fileBusy' | 'platform' | 'exporting' | 'slideNumber'>;
    newDocument(change: DocumentPropertiesChange, request: NewDocumentRequest): number;
    open(path: string, alreadyOpen: number | null): Promise<McpOutcome<McpFileDone>>;
    save(id: number, path: string, overwrite: boolean): Promise<McpOutcome<McpFileDone>>;
    close(id: number, discard: boolean): McpOutcome<McpFileDone>;
    /** Soma linhas ao Output e o traz para a frente (a Export HTML Canvas). */
    output(lines: readonly string[]): void;
  };
}

/** O McpWorld a partir das abas: o da frente pela foto (a de antes do arraste), senão pelo estado de agora; os de trás pelo estado guardado. */
export function buildMcpWorld(
  tabs: OpenDocuments,
  snapshot: McpOpenDocument | null,
  live: McpOpenDocument | null,
  parked: (id: number) => { readonly file: McpOpenDocument['file']; readonly editor: McpOpenDocument['editor'] } | undefined,
): McpWorld {
  const documents: McpOpenDocument[] = [];
  for (const id of tabs.tabs) {
    if (snapshot?.id === id) documents.push(snapshot);
    else if (live?.id === id) documents.push(live);
    else {
      const session = parked(id);
      if (session) documents.push({ id, file: session.file, editor: session.editor });
    }
  }
  return { documents, front: tabs.current };
}

/**
 * A foto estável do documento da frente: regravada a cada renderização, menos com um botão do mouse apertado. O `pointerdown` em fase de captura
 * roda antes dos handlers do React, então a foto é a de antes do gesto; ao soltar (ou perder o foco) volta a acompanhar. Um pedido no meio de um
 * arraste lê, portanto, o estado de antes dele.
 */
export function useMcpFrontSnapshot(live: McpOpenDocument | null): { readonly current: McpOpenDocument | null; readonly dragging: () => boolean } {
  const snapshot = useRef<McpOpenDocument | null>(live);
  const latest = useRef<McpOpenDocument | null>(live);
  const frozen = useRef(false);
  latest.current = live;
  if (!frozen.current) snapshot.current = live;
  useEffect(() => {
    const freeze = () => {
      frozen.current = true;
    };
    const release = () => {
      if (!frozen.current) return;
      frozen.current = false;
      snapshot.current = latest.current;
    };
    window.addEventListener('pointerdown', freeze, true);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('pointerdown', freeze, true);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('blur', release);
    };
  }, []);
  // O mesmo objeto a cada renderização; `current` lê a foto de agora e `dragging` diz se o ponteiro está apertado (o MCP não edita no meio de um arraste).
  return useMemo(() => ({ get current() { return snapshot.current; }, dragging: () => frozen.current }), []);
}

const errorResult = (text: string): McpToolResult => ({ content: [{ type: 'text', text }], isError: true });

/**
 * Uma chamada de ferramenta: as de leitura saem do core; capture_stage planeja no core e desenha aqui; as de edição rodam dentro de flushSync (o React
 * renderiza na hora, então o documento e o estado que a próxima chamada da fila lê já são os novos, e o palco mostra o resultado).
 */
async function callTool(deps: { readonly current: McpActionsDeps }, name: string, args: Readonly<Record<string, unknown>>): Promise<McpToolResult> {
  if (isEditTool(name)) return callEditTool(deps, name, args);
  if (isTimelineTool(name)) return callTimelineTool(deps, name, args);
  if (isFileTool(name)) return callFileTool(deps, name, args);
  if (isFontTool(name)) return callFontTool(deps, name, args);
  if (isSlideTool(name)) return callSlideTool(deps, name, args);
  const world = deps.current.world();
  if (name === 'capture_stage') {
    const def = MCP_READ_TOOLS.find((t) => t.name === name)!;
    const bad = checkToolArguments(def, args);
    if (bad !== null) return errorResult(bad);
    const plan = planCapture(world, args);
    if (!plan.ok) return errorResult(plan.message);
    const { source, plan: image, frame, timeline, slide } = plan.value;
    // Um bitmap recém-importado ainda pode estar decodificando: sem a espera a captura sai sem ele. Só o documento da frente: os bitmaps à mão são os dele.
    const front = world.documents.find((d) => d.id === world.front);
    if (front && (args.document === undefined || args.document === world.front)) await ensureBitmaps(savedDoc(front.editor));
    const png = slide ? await exportPngOfSlide(slide, image, source.background) : await exportPngOfPlan(source, image);
    return {
      content: [{ type: 'image', data: bytesToBase64(png), mimeType: 'image/png' }],
      structuredContent: { width: image.width, height: image.height, frame, timeline },
    };
  }
  const outcome = runReadTool(world, name, args);
  return outcome === null ? errorResult(`Unknown tool: ${name}`) : outcomeResult(outcome);
}

async function callEditTool(deps: { readonly current: McpActionsDeps }, name: string, args: Readonly<Record<string, unknown>>): Promise<McpToolResult> {
  const def = MCP_EDIT_TOOLS.find((t) => t.name === name)!;
  const bad = checkToolArguments(def, args);
  if (bad !== null) return errorResult(bad);
  if (name === 'add_text') {
    // O campo mede a fonte carregada: lê o catálogo e o arquivo da face antes de criar (a fonte que não existe é erro da ferramenta, depois).
    await loadedFontCatalog();
    const attrs = deps.current.textAttrs(args);
    if (attrs.ok) await ensureRunFont(attrs.value);
  }
  // O arquivo do import_svg é conferido (caminho absoluto, sem nome reservado no Windows) e lido antes da chamada, como a fonte do add_text; nenhum caminho que não passou é aberto.
  let svgFile: McpSvgFile | undefined;
  if (name === 'import_svg' && typeof args.path === 'string') {
    const path = args.path;
    svgFile = svgPathProblem(path, window.host.platform) ?? undefined;
    if (!svgFile) {
      const read = await window.host.readImportFile(path);
      svgFile = read.ok ? { path, bytes: read.bytes } : { path, failure: 'unreadable', message: read.message };
    }
  }
  // O texto do SVG mede com os arquivos das fontes: o SVG é lido antes da chamada (uma leitura só: a ferramenta usa a mesma), as faces dos trechos são carregadas e só então vem o plano.
  let svgRead: McpSvgRead | undefined;
  if (name === 'import_svg' && (args.svg === undefined) !== (args.path === undefined)) {
    const source = typeof args.svg === 'string' ? args.svg : svgFile && 'bytes' in svgFile ? svgFile.bytes : undefined;
    if (source !== undefined) {
      const read = typeof source === 'string' ? readSvg(source) : readSvgBytes(source);
      await loadedFontCatalog();
      const faces = read.ok ? svgTextFaces(read.drawing, fontEnvironment()) : [];
      if (faces.length > 0) await ensureFontFaces(faces);
      svgRead = { source, read };
    }
  }
  // O mesmo para o import_dxf: o caminho é conferido e lido (com o teto de tamanho), o DXF é lido uma vez e as faces dos textos são carregadas antes do plano.
  let dxfFile: McpImportFile | undefined;
  if (name === 'import_dxf' && typeof args.path === 'string') {
    const path = args.path;
    dxfFile = dxfPathProblem(path, window.host.platform) ?? undefined;
    if (!dxfFile) {
      const read = await window.host.readImportFile(path, DXF_MAX_BYTES);
      dxfFile = read.ok ? { path, bytes: read.bytes } : { path, failure: 'unreadable', message: read.message };
    }
  }
  let dxfRead: McpDxfRead | undefined;
  if (name === 'import_dxf' && (args.dxf === undefined) !== (args.path === undefined)) {
    const source = typeof args.dxf === 'string' ? args.dxf : dxfFile && 'bytes' in dxfFile ? dxfFile.bytes : undefined;
    if (source !== undefined) {
      const read = typeof source === 'string' ? readDxf(source) : readDxfBytes(source);
      await loadedFontCatalog();
      const faces = read.ok ? dxfTextFaces(read.drawing, fontEnvironment()) : [];
      if (faces.length > 0) await ensureFontFaces(faces);
      dxfRead = { source, read };
    }
  }
  // A imagem do import_image é conferida, lida e decodificada antes da chamada; nenhum outro arquivo é olhado.
  const imageRead = name === 'import_image' ? await readMcpImage(args, window.host.platform, imageIo) : undefined;
  const pre: McpPreRead = { ...(svgFile ? { svgFile } : {}), ...(svgRead ? { svgRead } : {}), ...(dxfFile ? { dxfFile } : {}), ...(dxfRead ? { dxfRead } : {}), ...(imageRead ? { imageRead } : {}) };
  let out: McpOutcome<McpEdit> | null = null;
  flushSync(() => {
    out = deps.current.edit(name, args, pre);
  });
  const done = out as McpOutcome<McpEdit> | null;
  return done === null ? errorResult(`Unknown tool: ${name}`) : editResult(done, deps.current.world());
}

/**
 * Uma ferramenta da Timeline. O core pede o que o renderer resolve em duas fases: `stopFirst` (a Timeline toca: para e chama de novo, como o gesto
 * 'stopThenAct'), `scene` (troca de cena e chama de novo, no quadro pedido) e `playback` (liga ou para a reprodução). O resto o App já aplicou dentro do flushSync.
 */
async function callTimelineTool(deps: { readonly current: McpActionsDeps }, name: string, args: Readonly<Record<string, unknown>>): Promise<McpToolResult> {
  const def = MCP_TIMELINE_TOOLS.find((t) => t.name === name)!;
  const bad = checkToolArguments(def, args);
  if (bad !== null) return errorResult(bad);
  const run = (a: Readonly<Record<string, unknown>>): McpOutcome<McpTimelineEdit> | null => {
    let out: McpOutcome<McpTimelineEdit> | null = null;
    flushSync(() => {
      out = deps.current.timeline(name, a);
    });
    return out;
  };
  let out = run(args);
  if (out?.ok && out.value.kind === 'stopFirst') {
    deps.current.stop();
    out = run(args);
    if (out?.ok && out.value.kind === 'stopFirst') return errorResult(MCP_BUSY_TEXT.playing);
  }
  if (out?.ok && out.value.kind === 'scene') {
    const { scene, frame } = out.value;
    flushSync(() => deps.current.goToScene(scene));
    out = run({ ...(args.document !== undefined ? { document: args.document } : {}), frame });
  }
  if (out?.ok && out.value.kind === 'playback') {
    if (out.value.play) {
      flushSync(() => deps.current.play());
      if (!deps.current.isPlaying()) return errorResult('Nothing to play: the timeline has one frame.');
    } else flushSync(() => deps.current.stop());
  }
  return out === null ? errorResult(`Unknown tool: ${name}`) : timelineResult(out, deps.current.world(), deps.current.isPlaying());
}

/** Uma ferramenta dos slides: o App aplica dentro do flushSync; com a Timeline tocando o core pede `stopFirst` (para e chama de novo). */
async function callSlideTool(deps: { readonly current: McpActionsDeps }, name: string, args: Readonly<Record<string, unknown>>): Promise<McpToolResult> {
  const def = MCP_SLIDE_TOOLS.find((t) => t.name === name)!;
  const bad = checkToolArguments(def, args);
  if (bad !== null) return errorResult(bad);
  const run = (): McpOutcome<McpSlideEdit> | null => {
    let out: McpOutcome<McpSlideEdit> | null = null;
    flushSync(() => {
      out = deps.current.slides(name, args);
    });
    return out;
  };
  let out = run();
  if (out?.ok && out.value.kind === 'stopFirst') {
    deps.current.stop();
    out = run();
  }
  return out === null ? errorResult(`Unknown tool: ${name}`) : slideResult(out, deps.current.world());
}

/**
 * Uma ferramenta de arquivo. As opções lembradas (as que a janela de exportação abriria agora) e os formatos de vídeo são assíncronos: são lidos antes e a
 * regra do core os recebe prontos. O plano volta do core e daqui só se executa (nenhuma janela, nenhum passo de Desfazer).
 */
async function callFileTool(deps: { readonly current: McpActionsDeps }, name: string, args: Readonly<Record<string, unknown>>): Promise<McpToolResult> {
  const def = MCP_FILE_TOOLS.find((t) => t.name === name)!;
  const bad = checkToolArguments(def, args);
  if (bad !== null) return errorResult(bad);
  const isExport = name === 'export_image' || name === 'export_movie' || name === 'export_html';
  const exportPrefs = isExport ? parseExportPrefs(await window.host.getExportPrefs()) : FACTORY_EXPORT_PREFS;
  const videoFormats = name === 'export_movie' ? await videoFormatsAvailable() : [];
  // O estado do programa só depois das esperas: uma janela aberta nesse meio tempo conta.
  const env: McpFileEnv = { ...deps.current.files.env(), exportPrefs, videoFormats };
  const outcome = runFileTool(deps.current.world(), env, name, args);
  if (outcome === null) return errorResult(`Unknown tool: ${name}`);
  if (!outcome.ok) return errorResult(outcome.message);
  const plan = outcome.value;
  let done: McpOutcome<McpFileDone>;
  switch (plan.kind) {
    case 'new': {
      let id = 0;
      flushSync(() => {
        id = deps.current.files.newDocument(plan.change, plan.request);
      });
      done = { ok: true, value: { document: id } };
      break;
    }
    case 'open':
      done = await deps.current.files.open(plan.path, plan.alreadyOpen);
      break;
    case 'save':
      done = await deps.current.files.save(plan.document, plan.path, plan.overwrite);
      break;
    case 'close':
      // O React renderiza na hora: o mundo de depois (o da frente novo, ou vazio) já vale no fileDoneResult.
      {
        let closed: McpOutcome<McpFileDone> = { ok: true, value: {} };
        flushSync(() => {
          closed = deps.current.files.close(plan.document, plan.discard);
        });
        done = closed;
      }
      break;
    case 'image':
      done = await mcpExportImage(plan);
      // A hachura que passou do teto de densidade ficou vazia no arquivo: a linha vai ao Output da interface.
      if (done.ok && done.value.output) deps.current.files.output(done.value.output);
      break;
    case 'movie':
      done = await mcpExportMovie(plan);
      if (done.ok && done.value.output) deps.current.files.output(done.value.output);
      break;
    case 'html':
      done = await mcpExportHtml(plan);
      // As linhas da exportação vão ao Output da interface (como o import_svg).
      if (done.ok && done.value.output) deps.current.files.output(done.value.output);
      break;
  }
  return fileDoneResult(plan, done, deps.current.world());
}

/**
 * Uma ferramenta de fonte. O catálogo do programa e as faces carregadas são lidos antes (a regra do core os recebe prontos); o load_font é executado no main, que confere e guarda o
 * arquivo. Com ok, o catálogo é lido de novo (o palco, o Properties e o Text > Font redesenham) e as faces que o documento da frente pede e que faltavam são lidas: o texto que caía na
 * substituta passa a desenhar com a fonte carregada. Nenhuma regra mora aqui e nada disto é passo de Desfazer.
 */
async function callFontTool(deps: { readonly current: McpActionsDeps }, name: string, args: Readonly<Record<string, unknown>>): Promise<McpToolResult> {
  const def = MCP_FONT_TOOLS.find((t) => t.name === name)!;
  const bad = checkToolArguments(def, args);
  if (bad !== null) return errorResult(bad);
  const catalog = await loadedFontCatalog();
  const loaded = await window.host.listLoadedFonts();
  // O estado do programa só depois das esperas: uma janela aberta nesse meio tempo conta.
  const state = deps.current.files.env();
  const env: McpFontEnv = { busy: state.busy, fileBusy: state.fileBusy, platform: state.platform, catalog, loaded };
  const outcome = runFontTool(env, name, args);
  if (outcome === null) return errorResult(`Unknown tool: ${name}`);
  if (!outcome.ok) return errorResult(outcome.message);
  const plan = outcome.value;
  if (plan.kind === 'list') return fontToolResult(plan);
  const done = await window.host.loadFontFile(plan.path);
  if (done.ok) {
    await refreshFontCatalog([done.stored, ...done.removed]);
    const world = deps.current.world();
    const front = world.documents.find((d) => d.id === world.front);
    if (front) await ensureFonts(savedDoc(front.editor));
  }
  return fontToolResult(plan, done);
}

/**
 * Liga o servidor às preferências (abre, fecha ou troca a porta, só depois de as preferências chegarem: senão a 7450 de fábrica abriria por um
 * instante) e responde às chamadas, uma por vez, na ordem de chegada. `status` é o estado de agora do servidor (não o do rascunho da janela).
 */
export function useMcpActions(deps: McpActionsDeps, prefs: ExtraPrefs, prefsLoaded: boolean): { readonly status: McpServerStatus } {
  const [status, setStatus] = useState<McpServerStatus>({ state: 'off' });
  const latest = useRef(deps);
  latest.current = deps;

  useEffect(() => {
    const api = window.host;
    if (!api?.onMcpCall) return;
    let queue: Promise<void> = Promise.resolve();
    const offStatus = api.onMcpStatus?.(setStatus);
    const offCall = api.onMcpCall((call) => {
      queue = queue.then(async () => {
        // O main já responde "did not answer" no prazo da ferramenta (30 s; 10 minutos nas de arquivo); o mesmo prazo aqui faz a fila andar se uma
        // chamada nunca terminar (a resposta atrasada que chegar depois é ignorada pelo main, que não tem mais o id pendente).
        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<McpToolResult>((resolve) => {
          timer = setTimeout(() => resolve(errorResult(mcpDeadlineText(call.name))), mcpCallDeadline(call.name));
        });
        let result: McpToolResult;
        try {
          result = await Promise.race([callTool(latest, call.name, call.args), deadline]);
        } catch (err) {
          result = errorResult(`${APP_NAME} could not run ${call.name}: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          clearTimeout(timer);
        }
        api.mcpReply(call.id, result);
      });
    });
    return () => {
      offStatus?.();
      offCall();
    };
  }, []);

  const port = mcpListenConfig(prefs)?.port ?? null;
  useEffect(() => {
    if (!prefsLoaded) return;
    let alive = true;
    void window.host?.mcpConfigure?.(port === null ? null : { port }).then((s) => {
      if (alive) setStatus(s);
    });
    return () => {
      alive = false;
    };
  }, [prefsLoaded, port]);

  return { status };
}
