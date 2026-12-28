// A fiação do File > Import com o App: abre a janela de arquivo (main), lê os arquivos, decodifica pelo Chromium (importDecode.ts; o .svg e o .dxf não passam por ele), pergunta a
// sequência numerada e o nome repetido, roda planImport (core/importMedia.ts) e põe o resultado como um passo de Desfazer. Nenhuma regra mora aqui: o que
// cada importação faz está e é testado no core. Precedente: stageClipboardActions.ts.
import { useRef } from 'react';
import type { Point } from '../core/geometry';
import {
  classifyImportFile,
  dxfImportedFile,
  fileNameOf,
  gifFrameDelays,
  IMPORT_CONFLICT_TEXT,
  IMPORT_DIALOG_TITLES,
  IMPORT_READ_PROBLEMS,
  IMPORT_SEQUENCE_QUESTION,
  IMPORT_UNKNOWN_ERROR,
  importReadLimit,
  planImport,
  rgbaToLossless,
  sequenceOf,
  sortImportPaths,
  svgImportedFile,
  type ImportClass,
  type ImportedFile,
  type ImportedFrame,
  type ImportPlan,
  type ImportState,
} from '../core/importMedia';
import { dxfTextFaces } from '../core/dxf/dxfPlacement';
import { readDxfBytes } from '../core/dxf/dxfImport';
import { dropKindOf } from '../core/fileDrop';
import { mp3Info, soundFromMp3, soundFromWav } from '../core/soundImport';
import { readSvgBytes } from '../core/svg/svgImport';
import { svgTextFaces } from '../core/svg/svgTextPlacement';
import type { LibraryConflictChoice } from '../core/stageClipboard';
import type { SymbolDialogState } from './components/SymbolDialogs';
import { ensureFontFaces, fontEnvironment, loadedFontCatalog } from './fontCache';
import { decodeImage, deflate } from './importDecode';
import { decodeMp3 } from './mp3Decode';

type StepPlan = Extract<ImportPlan, { kind: 'step' }>;

interface Args {
  /** O documento das ferramentas, a seleção, a camada e o quadro atuais do palco (o de agora: lido de novo depois de cada espera). */
  state: ImportState;
  /** O App grava `checkpoint(plan.action)` (estado de antes) quando `record`, põe o documento, a seleção e, se não null, o quadro atual do plano. `record` é sempre true, salvo o soltar que criou o documento (sem passo, só marca `*`). */
  apply: (plan: StepPlan, record: boolean) => void;
  /** Import to Stage habilita (importToStageEnabled, com a reprodução): desabilitado, o Ctrl+R e o item não fazem nada. */
  stageEnabled: () => boolean;
  /** StageApi.viewCenter: o centro da vista para o lugar dos arquivos que não são PNG. */
  viewCenter: () => Point | null;
  showDialog: (dialog: SymbolDialogState | null) => void;
  endNudge: () => void;
  /** Para a reprodução no quadro da tela: o Import to Library a para quando termina. */
  haltPlayback: () => void;
  fps: number;
  /** As linhas do Output da leitura dos arquivos (o que o .svg não trouxe por inteiro); o App as soma ao painel e o traz para a frente. */
  output: (lines: readonly string[]) => void;
}

export interface ImportActions {
  /** Resolve com os ids dos itens que a importação pôs na Library (vazio se nada entrou: cancelou, falhou ou o conflito foi cancelado); o Type Bitmap do Color escolhe entre eles. */
  run: (target: 'stage' | 'library') => Promise<readonly string[]>;
  /**
   * Um arquivo solto. Lê e classifica como o menu (arquivo não aceito na Library → IMPORT_READ_PROBLEMS sem ler); sem janela de arquivo, sem sortImportPaths, sem a
   * pergunta da sequência; planImport com { drop: true }. Resolve quando termina, inclusive depois da resposta do Resolve Library Conflict e do OK do aviso.
   * `create` (soltar sem documento): chamado depois de o arquivo ler e decodificar e antes do plano (a aba nova já é a da frente); o plano leva { origin: true } e não grava
   * passo. Arquivo que não dá para ler: aviso, `create` não é chamado e nenhum documento nasce. Devolve se `create` foi chamado.
   */
  dropped: (path: string, target: 'stage' | 'library', create?: () => void) => Promise<boolean>;
}

export interface Loaded {
  readonly name: string;
  readonly path: string;
  readonly bytes: Uint8Array;
  /** Ausente nos bytes que não vêm de um arquivo. */
  readonly modified?: number;
  readonly cls: ImportClass;
  /** O main recusou o arquivo sem lê-lo (passa do teto de bytes do formato): vira arquivo pulado, com o aviso do Import. */
  readonly tooLarge?: true;
}

/** O aviso do original que o arquivo ou a decodificação dispararam; nada muda. */
export class ImportFailure extends Error {}

const nowSeconds = (): number => Math.floor(Date.now() / 1000);
const dirOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')));

export async function load(path: string): Promise<Loaded> {
  const name = fileNameOf(path);
  const r = await window.host.readImportFile(path, importReadLimit(name));
  if (!r.ok) {
    if (r.tooLarge) return { name, path, bytes: new Uint8Array(0), modified: 0, cls: classifyImportFile(name, new Uint8Array(0)), tooLarge: true };
    throw new ImportFailure(IMPORT_UNKNOWN_ERROR);
  }
  return { name, path, bytes: r.bytes, modified: r.modified, cls: classifyImportFile(name, r.bytes) };
}

/** Decodifica um arquivo já classificado como imagem ou som; um WAV recusado (24 bits, 6 canais) é 'skipped'. */
export async function decode(f: Loaded, inScope: boolean, target: 'stage' | 'library'): Promise<ImportedFile | 'skipped'> {
  const cls = f.cls;
  const common = { name: f.name, path: f.path, ...(f.modified !== undefined ? { modified: f.modified } : {}) };
  if (cls.kind === 'image') {
    const delays = cls.format === 'gif' ? gifFrameDelays(f.bytes) : [];
    // No grupo editado só entra o primeiro quadro, como um GIF comum; o decodificador compõe os outros quadros.
    const animated = delays.length > 1 && !(target === 'stage' && inScope);
    const images = await decodeImage(f.bytes, cls.format, animated);
    if (images.length === 0) throw new ImportFailure(IMPORT_UNKNOWN_ERROR);
    const frames: ImportedFrame[] = await Promise.all(
      images.map(async (img) => {
        if (cls.format === 'jpeg') return { width: img.width, height: img.height, data: { format: 'jpeg' as const, bytes: f.bytes } };
        const { raw, hasAlpha } = rgbaToLossless(img);
        return { width: img.width, height: img.height, data: { format: 'lossless' as const, hasAlpha, zlib: await deflate(raw) } };
      }),
    );
    return { kind: 'image', ...common, format: cls.format, frames, ...(cls.format === 'gif' ? { delays: frames.map((_, i) => delays[i] ?? 0) } : {}) };
  }
  if (cls.kind !== 'sound') throw new ImportFailure(IMPORT_UNKNOWN_ERROR);
  if (cls.format === 'wav') {
    const sound = soundFromWav(f.bytes);
    return sound ? { kind: 'sound', ...common, sound } : 'skipped';
  }
  const info = mp3Info(f.bytes);
  if (!info) throw new ImportFailure(IMPORT_UNKNOWN_ERROR);
  const pcm = await decodeMp3(f.bytes, info.rateHz, info.channels, info.sampleCount);
  const sound = soundFromMp3(f.bytes, pcm);
  if (!sound) throw new ImportFailure(IMPORT_UNKNOWN_ERROR);
  return { kind: 'sound', ...common, sound };
}

export function useImport(args: Args): ImportActions {
  // Os OKs das janelas chegam depois do evento que as abriu: sempre o estado de agora.
  const latest = useRef(args);
  latest.current = args;
  const busy = useRef(false);

  /** O aviso com OK; a promessa resolve no OK (o soltar espera por ela, o menu a ignora). */
  const warn = (text: string): Promise<void> =>
    new Promise((resolve) => {
      latest.current.showDialog({
        kind: 'warning',
        text,
        ok: () => {
          latest.current.showDialog(null);
          resolve();
        },
      });
    });

  /** Pergunta a sequência (Yes, No, Cancel; Yes é o padrão e Esc é Cancel). */
  const askSequence = (): Promise<'yes' | 'no' | 'cancel'> =>
    new Promise((resolve) => {
      const close = (answer: 'yes' | 'no' | 'cancel') => {
        latest.current.showDialog(null);
        resolve(answer);
      };
      latest.current.showDialog({ kind: 'ask3', text: IMPORT_SEQUENCE_QUESTION, yes: () => close('yes'), no: () => close('no'), cancel: () => close('cancel') });
    });

  /** O plano, com a janela do Resolve Library Conflict se um nome já existe (uma vez para a importação inteira). */
  /** `drop` = o soltar (planImport com drop e, se criou o documento, origin; esse não grava passo). A promessa resolve depois do conflito e do OK do aviso. */
  const plan = async (target: 'stage' | 'library', files: ImportedFile[], sequence: boolean, skipped: number, choice?: LibraryConflictChoice, drop?: { readonly origin: boolean }): Promise<readonly string[]> => {
    const a = latest.current;
    const dropOptions = drop ? { drop: true, ...(drop.origin ? { origin: true } : {}) } : {};
    const center = drop?.origin ? null : a.viewCenter();
    const out = planImport(a.state, files, { target, center, sequence, now: nowSeconds(), fps: a.fps, ...dropOptions, ...(choice ? { choice } : {}) });
    if (!out) {
      if (skipped > 0) await warn(IMPORT_READ_PROBLEMS);
      return [];
    }
    if (out.kind === 'conflict') {
      // Nada muda e nenhum passo é gravado até o OK; o Cancel não importa nada.
      return await new Promise<readonly string[]>((resolve) => {
        a.showDialog({
          kind: 'conflict',
          text: IMPORT_CONFLICT_TEXT,
          ok: (picked) => {
            a.showDialog(null);
            void plan(target, files, sequence, skipped, picked, drop).then(resolve);
          },
          cancel: () => {
            a.showDialog(null);
            resolve([]);
          },
        });
      });
    }
    a.endNudge();
    // Como no original, a reprodução continua com a janela aberta e para quando o Import to Library termina.
    if (target === 'library') a.haltPlayback();
    const before = new Set((a.state.view.media ?? []).map((m) => m.id));
    a.apply(out, !drop?.origin);
    if (skipped > 0) await warn(IMPORT_READ_PROBLEMS);
    return (out.doc.media ?? []).filter((m) => !before.has(m.id)).map((m) => m.id);
  };

  /** Decodifica um arquivo lido; as linhas do Output do .svg vão em `lines`. */
  const decodeLoaded = async (f: Loaded, target: 'stage' | 'library', lines: string[]): Promise<ImportedFile | 'skipped'> => {
    // O .svg é lido pelo core (sem o Chromium); o arquivo malformado é pulado como o que não deu para ler, e as linhas do Output dizem o porquê.
    if (f.cls.kind === 'svg') {
      // O texto mede com os arquivos das fontes: lê o SVG, carrega as faces que os trechos pedem e só então coloca (nada de fonte vai para o Desfazer).
      const parsed = readSvgBytes(f.bytes);
      await loadedFontCatalog();
      const faces = parsed.ok ? svgTextFaces(parsed.drawing, fontEnvironment()) : [];
      const fonts = faces.length > 0 ? await ensureFontFaces(faces) : fontEnvironment();
      const read = svgImportedFile(f.name, f.path, f.modified, parsed, fonts);
      lines.push(...read.output);
      return read.file ?? 'skipped';
    }
    // O .dxf também é lido pelo core; o texto mede com a face de cada trecho (a da fonte do estilo ou, se ela falta, a que a Font Mapping dá), carregadas antes da colocação. O arquivo ilegível ou grande demais é pulado.
    if (f.cls.kind === 'dxf') {
      if (f.tooLarge) return 'skipped';
      const read = readDxfBytes(f.bytes);
      await loadedFontCatalog();
      const faces = read.ok ? dxfTextFaces(read.drawing, fontEnvironment()) : [];
      const fonts = faces.length > 0 ? await ensureFontFaces(faces) : fontEnvironment();
      const made = dxfImportedFile(f.name, f.path, f.modified, read, fonts);
      lines.push(...made.output);
      return made.file ?? 'skipped';
    }
    return decode(f, latest.current.state.inScope, target);
  };

  const run = async (target: 'stage' | 'library'): Promise<readonly string[]> => {
    if (busy.current) return [];
    if (target === 'stage' && !latest.current.stageEnabled()) return [];
    busy.current = true;
    // O plano segue depois de soltar a trava (a janela do conflito e o aviso esperam o OK); quem pede os ids espera por ele.
    let made: Promise<readonly string[]> = Promise.resolve([]);
    try {
      const picked = await window.host.showImportDialog(IMPORT_DIALOG_TITLES[target]);
      if (!picked || picked.length === 0) return [];
      let loaded = await Promise.all(sortImportPaths(picked).map(load));
      // Imagem ilegível em qualquer arquivo cancela a importação inteira; formato não aceito é pulado (diferença aceita do original).
      if (loaded.some((f) => f.cls.kind === 'unreadable')) throw new ImportFailure(IMPORT_UNKNOWN_ERROR);
      let skipped = loaded.filter((f) => f.cls.kind === 'unsupported').length;
      loaded = loaded.filter((f) => f.cls.kind === 'image' || f.cls.kind === 'sound' || f.cls.kind === 'svg' || f.cls.kind === 'dxf');
      if (loaded.length === 0) throw new ImportFailure(IMPORT_READ_PROBLEMS);
      // Sequência numerada: só com um arquivo escolhido, no Import to Stage e fora da edição no lugar de um grupo.
      let sequence = false;
      if (target === 'stage' && loaded.length === 1 && loaded[0]!.cls.kind === 'image' && !latest.current.state.inScope) {
        const chosen = loaded[0]!;
        const siblings = await window.host.listDirectory(dirOf(chosen.path));
        const names = sequenceOf(chosen.name, siblings);
        if (names) {
          const answer = await askSequence();
          if (answer === 'cancel') return [];
          if (answer === 'yes') {
            const dir = dirOf(chosen.path);
            const rest = await Promise.all(names.slice(1).map((n) => load(`${dir}${chosen.path.includes('\\') ? '\\' : '/'}${n}`)));
            if (rest.some((f) => f.cls.kind !== 'image')) throw new ImportFailure(IMPORT_UNKNOWN_ERROR);
            loaded = [chosen, ...rest];
            sequence = true;
          }
        }
      }
      const decoded: ImportedFile[] = [];
      const lines: string[] = [];
      for (const f of loaded) {
        const d = await decodeLoaded(f, target, lines);
        if (d === 'skipped') skipped++;
        else decoded.push(d);
      }
      latest.current.output(lines);
      if (decoded.length === 0) throw new ImportFailure(IMPORT_READ_PROBLEMS);
      made = plan(target, decoded, sequence, skipped);
    } catch (err) {
      // Nada muda e nenhuma linha vai para o History.
      void warn(err instanceof ImportFailure ? err.message : IMPORT_UNKNOWN_ERROR);
    } finally {
      busy.current = false;
    }
    return made;
  };

  const dropped = async (path: string, target: 'stage' | 'library', create?: () => void): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    let created = false;
    try {
      // Na Library todo arquivo é import e o que não é mídia dá o aviso do Import sem ser lido (o .fla e o .txt soltos na Library).
      if (target === 'library' && dropKindOf(path) !== 'media') {
        await warn(IMPORT_READ_PROBLEMS);
        return false;
      }
      const f = await load(path);
      if (f.cls.kind === 'unreadable') throw new ImportFailure(IMPORT_UNKNOWN_ERROR);
      if (f.cls.kind !== 'image' && f.cls.kind !== 'sound' && f.cls.kind !== 'svg' && f.cls.kind !== 'dxf') throw new ImportFailure(IMPORT_READ_PROBLEMS);
      const lines: string[] = [];
      const d = await decodeLoaded(f, target, lines);
      latest.current.output(lines);
      if (d === 'skipped') throw new ImportFailure(IMPORT_READ_PROBLEMS);
      // Sem documento: a aba nasce só agora que o arquivo deu certo; o estado do plano é lido de novo (a aba nova já é a da frente).
      if (create) {
        create();
        created = true;
      }
      await plan(target, [d], false, 0, undefined, { origin: created });
    } catch (err) {
      // Nada muda e nenhuma linha vai para o History; o aviso fecha no OK e só então o próximo arquivo do soltar segue.
      await warn(err instanceof ImportFailure ? err.message : IMPORT_UNKNOWN_ERROR);
    } finally {
      busy.current = false;
    }
    return created;
  };

  return { run, dropped };
}
