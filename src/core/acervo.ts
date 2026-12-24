// A regra pura. Chave e id de cada arquivo, argumentos,
// leitura e escrita do arquivo de resultados, plano (presentes, ausentes, --only), resumo do documento (contagens por cena, camada e item da Library), o que mudou, a miniatura
// 160x90 do quadro 1, o relatório, o acervo seguinte e o código de saída.
// SEM `import` de valor (só tipo): o script de acervo o carrega direto pelo Node (que apaga os tipos), como o de bench faz com o bench.ts; por isso nada de enum,
// namespace nem propriedade de parâmetro. Sem DOM, Node nem `crypto`: o sha-256 dos arquivos vem do script.
import type { Doc, GroupElement, Layer, Timeline } from './document';
import type { OmittedNotice } from './fla/omitted';
import type { RgbaImage } from './png';
import type { Shape } from './shape';

export const ACERVO_FORMAT = 'flush-acervo';
export const ACERVO_VERSION = 1;
export const THUMB_WIDTH = 160;
export const THUMB_HEIGHT = 90;
/** Diferença por canal acima da qual um pixel da miniatura conta como mudado; um pixel já muda o resultado. */
export const THUMB_TOLERANCE = 8;
/** Quantas mudanças de um arquivo vão no texto do relatório (o report.json tem todas). */
const REPORT_CHANGES_MAX = 50;
/** A profundidade das pastas da Library que o resumo segue (defesa contra ciclo). */
const FOLDER_DEPTH_MAX = 100;
/** Os 4 px transparentes entre as três miniaturas da folha. */
const SHEET_GAP = 4;

// ---- Tipos ----

/** Contagens de um conteúdo (camada, cena, símbolo). No arquivo os zeros não vão (lidos como 0). */
export interface AcervoCounts {
  /** Linhas que não são pasta. */
  readonly layers: number;
  readonly layerFolders: number;
  /** Camada: o fim do último keyframe; timeline: o maior das camadas. */
  readonly frames: number;
  readonly keyframes: number;
  /** Keyframes com tween diferente de 'none'. */
  readonly tweens: number;
  /** Formas com pelo menos uma aresta: o desenho solto de cada keyframe e o de cada grupo ou Drawing Object. */
  readonly shapes: number;
  readonly edges: number;
  readonly groups: number;
  readonly drawingObjects: number;
  /** Não desce no conteúdo (é o do símbolo, contado na Library). */
  readonly instances: number;
  /** Instâncias de bitmap. */
  readonly bitmaps: number;
  /** Instâncias de vídeo embutido. */
  readonly videos: number;
  readonly texts: number;
}
export interface AcervoLayer {
  readonly name: string;
  readonly type: string;
  readonly counts: AcervoCounts;
}
export interface AcervoScene {
  readonly name: string;
  readonly counts: AcervoCounts;
  readonly layers: readonly AcervoLayer[];
}
export type AcervoLibraryKind = 'movieClip' | 'button' | 'graphic' | 'bitmap' | 'sound' | 'font' | 'video';
export interface AcervoLibraryItem {
  /** As pastas da Library, uma barra e o nome. */
  readonly path: string;
  readonly kind: AcervoLibraryKind;
  /** Só símbolos: a timeline dele. */
  readonly counts?: AcervoCounts;
}
export interface AcervoSummary {
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
  readonly backgroundColor: string;
  /** A soma das cenas e das timelines dos símbolos (os quadros também somam). */
  readonly totals: AcervoCounts;
  readonly scenes: readonly AcervoScene[];
  /** Ordenada por caminho e tipo (código de caractere, não locale). */
  readonly library: readonly AcervoLibraryItem[];
  readonly libraryFolders: number;
}

export type AcervoOutcome =
  | { readonly kind: 'ok'; readonly nflHash: string; readonly omitted: string | null; readonly missingFonts: readonly string[]; readonly summary: AcervoSummary }
  | { readonly kind: 'error'; readonly error: string };

/** Uma entrada */
export interface AcervoEntry {
  readonly key: string;
  readonly id: string;
  readonly folder: string;
  readonly name: string;
  readonly flaBytes: number;
  /** sha-256 hex do .fla. */
  readonly flaHash: string;
  readonly outcome: AcervoOutcome;
}
export interface AcervoFile {
  readonly format: typeof ACERVO_FORMAT;
  readonly version: number;
  readonly entries: readonly AcervoEntry[];
}
export const EMPTY_ACERVO: AcervoFile = { format: ACERVO_FORMAT, version: ACERVO_VERSION, entries: [] };

/** O resultado de agora: a entrada mais os tempos (que não são guardados: mudariam a cada rodada). */
export interface AcervoResult extends AcervoEntry {
  readonly openMs: number;
  readonly ms: number;
}

export interface AcervoArgs {
  readonly update: boolean;
  readonly only: string | null;
}
export interface AcervoPresent {
  readonly folder: string;
  readonly name: string;
  readonly path: string;
  readonly bytes: number;
  readonly hash: string;
}
export interface AcervoTarget extends AcervoPresent {
  readonly key: string;
  readonly id: string;
}
export interface AcervoPlan {
  readonly targets: readonly AcervoTarget[];
  readonly missing: readonly AcervoEntry[];
}

/** O que a janela devolve (run.json, gravado pelo main). */
export type AcervoRawOutcome =
  | { readonly kind: 'ok'; readonly omitted: string | null; readonly missingFonts: readonly string[]; readonly summary: AcervoSummary }
  | { readonly kind: 'error'; readonly error: string };
export interface AcervoRawResult {
  readonly key: string;
  readonly id: string;
  readonly openMs: number;
  readonly ms: number;
  readonly outcome: AcervoRawOutcome;
}
export interface AcervoRunFile {
  readonly results: readonly AcervoRawResult[];
}

export type AcervoArea = 'fla' | 'open' | 'document' | 'scenes' | 'layers' | 'frames' | 'shapes' | 'library' | 'nfl' | 'thumbnail';
export interface AcervoChange {
  readonly area: AcervoArea;
  readonly text: string;
}

/** A miniatura de uma chave com resultado ok dos dois lados: `stored: false` = o PNG guardado não existe. */
export interface AcervoThumb {
  readonly stored: boolean;
  readonly differing: number;
}
export type AcervoStatus = 'same' | 'changed' | 'added' | 'missing' | 'failed';
export interface AcervoRow {
  readonly key: string;
  readonly id: string;
  readonly folder: string;
  readonly name: string;
  readonly status: AcervoStatus;
  readonly changes: readonly AcervoChange[];
  /** null em 'missing' e 'failed'. */
  readonly result: AcervoResult | null;
  /** null em 'added'. */
  readonly stored: AcervoEntry | null;
}
export interface AcervoReport {
  readonly rows: readonly AcervoRow[];
  readonly counts: Readonly<Record<AcervoStatus, number>>;
}
export interface AcervoUpdate {
  readonly file: AcervoFile;
  /** Ids cuja new/<id>.png vai para<id>.png. */
  readonly copyThumbs: readonly string[];
  /** Ids cuja<id>.png sai (o resultado aceito virou erro). */
  readonly removeThumbs: readonly string[];
}

// ---- Texto ----

/** Código de caractere, não locale: o mesmo resultado em qualquer máquina. */
const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const byKey = (a: { readonly key: string }, b: { readonly key: string }): number => compareText(a.key, b.key);
/** 345088 → "345.088". */
const thousands = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const quoted = (text: string | null): string => `«${text ?? '(nenhum)'}»`;

/** A pasta com barras normais e sem barra no fim. */
const normalFolder = (folder: string): string => folder.replace(/\\/g, '/').replace(/\/+$/, '');

/** `<pasta>/<nome>` com a pasta em barras normais e sem barra no fim. */
export function acervoKey(folder: string, name: string): string {
  return `${normalFolder(folder)}/${name}`;
}

/** FNV-1a de 32 bits sobre os bytes UTF-8, em 8 dígitos hexadecimais. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * O nome da miniatura: o nome do .fla sem extensão, em minúsculas, sem acento, só [a-z0-9-] (até 60), mais o FNV-1a de 32 bits da pasta (normalizada, em minúsculas):
 * dois arquivos com o mesmo nome em pastas diferentes não dividem a miniatura.
 */
export function acervoId(folder: string, name: string): string {
  const slug = name
    .replace(/\.fla$/i, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return `${slug || 'arquivo'}-${fnv1a(normalFolder(folder).toLowerCase())}`;
}

/** `--update`, `--only <texto>` (ou `--only=<texto>`; parte do nome, sem diferenciar maiúsculas); qualquer outro argumento volta como texto de erro. */
export function parseAcervoArgs(argv: readonly string[]): AcervoArgs | string {
  let update = false;
  let only: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--update') update = true;
    else if (arg === '--only' || arg.startsWith('--only=')) {
      const value = arg === '--only' ? argv[++i] : arg.slice('--only='.length);
      if (value === undefined || value === '' || value.startsWith('--')) return '--only pede um pedaço do nome do arquivo (ex.: --only "aula")';
      only = value;
    } else return `argumento desconhecido: ${arg} (use --update ou --only <texto>)`;
  }
  return { update, only };
}

// ---- Resumo do documento ----

const COUNT_KEYS = ['layers', 'layerFolders', 'frames', 'keyframes', 'tweens', 'shapes', 'edges', 'groups', 'drawingObjects', 'instances', 'bitmaps', 'videos', 'texts'] as const;
type CountKey = (typeof COUNT_KEYS)[number];
type MutableCounts = Record<CountKey, number>;

const zeroCounts = (): MutableCounts => ({ layers: 0, layerFolders: 0, frames: 0, keyframes: 0, tweens: 0, shapes: 0, edges: 0, groups: 0, drawingObjects: 0, instances: 0, bitmaps: 0, videos: 0, texts: 0 });

function addShape(into: MutableCounts, shape: Shape): void {
  if (shape.edges.length === 0) return;
  into.shapes++;
  into.edges += shape.edges.length;
}

/** O desenho solto e os elementos de um nível, descendo nos grupos e nos Drawing Objects (pilha própria: o aninhamento de um .fla não estoura a recursão). */
function addContent(into: MutableCounts, shape: Shape, elements: readonly GroupElement[]): void {
  addShape(into, shape);
  const pending: GroupElement[] = [...elements];
  for (let e = pending.pop(); e !== undefined; e = pending.pop()) {
    // A instância, o bitmap e o texto são GroupElement com o conteúdo de outro lugar: não descem.
    if (e.instance !== undefined) into.instances++;
    else if (e.bitmap !== undefined) into.bitmaps++;
    else if (e.video !== undefined) into.videos++;
    else if (e.text !== undefined) into.texts++;
    else {
      if (e.drawingObject) into.drawingObjects++;
      else into.groups++;
      addShape(into, e.shape);
      for (const child of e.elements) pending.push(child);
    }
  }
}

function layerCounts(layer: Layer): MutableCounts {
  const c = zeroCounts();
  if (layer.layerType === 'folder') {
    c.layerFolders = 1;
    return c;
  }
  c.layers = 1;
  const last = layer.keyframes.at(-1);
  c.frames = last ? last.start + last.duration : 0;
  c.keyframes = layer.keyframes.length;
  for (const k of layer.keyframes) {
    if (k.tween !== 'none') c.tweens++;
    addContent(c, k.shape, k.elements);
  }
  return c;
}

/** A soma das contagens; `frames` soma ou toma o maior, conforme `framesAdd` (o total do documento soma, a cena toma o da camada mais longa). */
function sumCounts(list: readonly AcervoCounts[], framesAdd: boolean): MutableCounts {
  const total = zeroCounts();
  for (const c of list) {
    for (const k of COUNT_KEYS) {
      if (k === 'frames') total.frames = framesAdd ? total.frames + c.frames : Math.max(total.frames, c.frames);
      else total[k] += c[k];
    }
  }
  return total;
}

const timelineCounts = (t: Timeline): MutableCounts => sumCounts(t.layers.map(layerCounts), false);

/** O resumo do documento aberto: o que o relatório compara. Só lê. */
export function acervoSummary(doc: Doc): AcervoSummary {
  // Num documento de telas, cada tela (em pré-ordem) é uma "cena" do resumo, com o nome dela.
  const sceneTimelines: readonly Timeline[] = doc.screens ? doc.screens.screens.map((s) => ({ ...(s.timeline ?? doc.timelines[0]!), name: s.name })) : doc.timelines;
  const scenes: AcervoScene[] = sceneTimelines.map((t) => ({
    name: t.name,
    counts: timelineCounts(t),
    layers: t.layers.map((l) => ({ name: l.name, type: l.layerType, counts: layerCounts(l) })),
  }));

  const folders = new Map((doc.libraryFolders ?? []).map((f) => [f.id, f]));
  const pathOf = (folderId: string | undefined, name: string): string => {
    const parts = [name];
    let id = folderId;
    for (let depth = 0; id !== undefined && depth < FOLDER_DEPTH_MAX; depth++) {
      const folder = folders.get(id);
      if (!folder) break;
      parts.unshift(folder.name);
      id = folder.folder;
    }
    return parts.join('/');
  };

  const library: AcervoLibraryItem[] = [];
  const symbolCounts: AcervoCounts[] = [];
  for (const s of doc.library ?? []) {
    const counts = timelineCounts(s.timeline);
    symbolCounts.push(counts);
    library.push({ path: pathOf(s.folder, s.name), kind: s.symbolType, counts });
  }
  for (const m of doc.media ?? []) library.push({ path: pathOf(m.folder, m.name), kind: m.kind });
  library.sort((a, b) => compareText(a.path, b.path) || compareText(a.kind, b.kind));

  return {
    width: doc.width,
    height: doc.height,
    frameRate: doc.frameRate,
    backgroundColor: doc.backgroundColor,
    totals: sumCounts([...scenes.map((s) => s.counts), ...symbolCounts], true),
    scenes,
    library,
    libraryFolders: doc.libraryFolders?.length ?? 0,
  };
}

/** O texto do aviso do que ficou de fora (o texto e os grupos, como a janela mostra), ou null. */
export function acervoOmittedText(notice: OmittedNotice | null | undefined): string | null {
  if (!notice) return null;
  const groups = notice.groups.map((g) => `${g.heading} ${g.items.join('; ')}`).join('. ');
  return groups === '' ? notice.text : `${notice.text} ${groups}`;
}

// ---- Leitura e escrita do acervo ----

const fail = (path: string, what: string): never => {
  throw new Error(`${path}: ${what}`);
};
type Json = Record<string, unknown>;
const asObject = (v: unknown, path: string): Json => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : fail(path, 'esperava um objeto'));
const asList = (v: unknown, path: string): unknown[] => (Array.isArray(v) ? v : fail(path, 'esperava uma lista'));
const asText = (v: unknown, path: string): string => (typeof v === 'string' ? v : fail(path, 'esperava um texto'));
const asCount = (v: unknown, path: string): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : fail(path, 'esperava um inteiro maior ou igual a 0'));
const asPositive = (v: unknown, path: string): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : fail(path, 'esperava um número maior que 0'));
const LIBRARY_KINDS: readonly AcervoLibraryKind[] = ['movieClip', 'button', 'graphic', 'bitmap', 'sound', 'font', 'video'];

function readCounts(v: unknown, path: string): AcervoCounts {
  const o = asObject(v, path);
  for (const k of Object.keys(o)) if (!(COUNT_KEYS as readonly string[]).includes(k)) fail(`${path}.${k}`, 'campo desconhecido');
  const c = zeroCounts();
  for (const k of COUNT_KEYS) if (o[k] !== undefined) c[k] = asCount(o[k], `${path}.${k}`);
  return c;
}

function readSummary(v: unknown, path: string): AcervoSummary {
  const o = asObject(v, path);
  const scenes = asList(o.scenes, `${path}.scenes`).map((s, i): AcervoScene => {
    const sp = `${path}.scenes[${i}]`;
    const so = asObject(s, sp);
    return {
      name: asText(so.name, `${sp}.name`),
      counts: readCounts(so.counts, `${sp}.counts`),
      layers: asList(so.layers, `${sp}.layers`).map((l, j): AcervoLayer => {
        const lp = `${sp}.layers[${j}]`;
        const lo = asObject(l, lp);
        return { name: asText(lo.name, `${lp}.name`), type: asText(lo.type, `${lp}.type`), counts: readCounts(lo.counts, `${lp}.counts`) };
      }),
    };
  });
  const library = asList(o.library, `${path}.library`).map((item, i): AcervoLibraryItem => {
    const ip = `${path}.library[${i}]`;
    const io = asObject(item, ip);
    const kind = asText(io.kind, `${ip}.kind`);
    if (!(LIBRARY_KINDS as readonly string[]).includes(kind)) fail(`${ip}.kind`, `tipo desconhecido «${kind}»`);
    return { path: asText(io.path, `${ip}.path`), kind: kind as AcervoLibraryKind, ...(io.counts !== undefined ? { counts: readCounts(io.counts, `${ip}.counts`) } : {}) };
  });
  return {
    width: asPositive(o.width, `${path}.width`),
    height: asPositive(o.height, `${path}.height`),
    frameRate: asPositive(o.frameRate, `${path}.frameRate`),
    backgroundColor: asText(o.backgroundColor, `${path}.backgroundColor`),
    totals: readCounts(o.totals, `${path}.totals`),
    scenes,
    library,
    libraryFolders: asCount(o.libraryFolders, `${path}.libraryFolders`),
  };
}

function readOutcome(v: unknown, path: string): AcervoOutcome {
  const o = asObject(v, path);
  if (o.kind === 'error') return { kind: 'error', error: asText(o.error, `${path}.error`) };
  if (o.kind !== 'ok') return fail(`${path}.kind`, 'esperava "ok" ou "error"');
  return {
    kind: 'ok',
    nflHash: asText(o.nflHash, `${path}.nflHash`),
    omitted: o.omitted === null ? null : asText(o.omitted, `${path}.omitted`),
    missingFonts: asList(o.missingFonts, `${path}.missingFonts`).map((f, i) => asText(f, `${path}.missingFonts[${i}]`)),
    summary: readSummary(o.summary, `${path}.summary`),
  };
}

/** Confere formato, versão (maior que ACERVO_VERSION é erro) e cada campo; texto de erro em português com o caminho do campo. Nunca lança. */
export function parseAcervoFile(text: string): AcervoFile | string {
  try {
    let root: unknown;
    try {
      root = JSON.parse(text);
    } catch (error) {
      return `não é um JSON válido (${error instanceof Error ? error.message : String(error)})`;
    }
    const o = asObject(root, '(raiz)');
    if (o.format !== ACERVO_FORMAT) return fail('format', `formato desconhecido (esperava "${ACERVO_FORMAT}")`);
    const version = o.version;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return fail('version', 'esperava um inteiro maior ou igual a 1');
    if (version > ACERVO_VERSION) return fail('version', `versão ${version} é maior que a conhecida (${ACERVO_VERSION}); atualize o Flush`);
    const keys = new Set<string>();
    const ids = new Set<string>();
    const entries = asList(o.entries, 'entries').map((e, i): AcervoEntry => {
      const path = `entries[${i}]`;
      const eo = asObject(e, path);
      const entry: AcervoEntry = {
        key: asText(eo.key, `${path}.key`),
        id: asText(eo.id, `${path}.id`),
        folder: asText(eo.folder, `${path}.folder`),
        name: asText(eo.name, `${path}.name`),
        flaBytes: asCount(eo.flaBytes, `${path}.flaBytes`),
        flaHash: asText(eo.flaHash, `${path}.flaHash`),
        outcome: readOutcome(eo.outcome, `${path}.outcome`),
      };
      if (keys.has(entry.key)) fail(`${path}.key`, `chave repetida (${entry.key})`);
      if (ids.has(entry.id)) fail(`${path}.id`, `id repetido (${entry.id}): a miniatura de um passaria por cima da do outro`);
      keys.add(entry.key);
      ids.add(entry.id);
      return entry;
    });
    return { format: ACERVO_FORMAT, version, entries: entries.sort(byKey) };
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Os zeros não vão para o arquivo (e voltam lidos como 0). */
function countsJson(c: AcervoCounts): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of COUNT_KEYS) if (c[k] !== 0) out[k] = c[k];
  return out;
}

function outcomeJson(o: AcervoOutcome): unknown {
  if (o.kind === 'error') return { kind: 'error', error: o.error };
  const s = o.summary;
  return {
    kind: 'ok',
    nflHash: o.nflHash,
    omitted: o.omitted,
    missingFonts: [...o.missingFonts],
    summary: {
      width: s.width,
      height: s.height,
      frameRate: s.frameRate,
      backgroundColor: s.backgroundColor,
      totals: countsJson(s.totals),
      scenes: s.scenes.map((sc) => ({ name: sc.name, counts: countsJson(sc.counts), layers: sc.layers.map((l) => ({ name: l.name, type: l.type, counts: countsJson(l.counts) })) })),
      library: s.library.map((i) => ({ path: i.path, kind: i.kind, ...(i.counts ? { counts: countsJson(i.counts) } : {}) })),
      libraryFolders: s.libraryFolders,
    },
  };
}

/** JSON com 2 espaços e '\n' no fim, as entradas por `key` e as contagens sem os zeros: parse(serialize(f)) = f. */
export function serializeAcervoFile(file: AcervoFile): string {
  const entries = [...file.entries].sort(byKey).map((e) => ({
    key: e.key,
    id: e.id,
    folder: e.folder,
    name: e.name,
    flaBytes: e.flaBytes,
    flaHash: e.flaHash,
    outcome: outcomeJson(e.outcome),
  }));
  return `${JSON.stringify({ format: file.format, version: file.version, entries }, null, 2)}\n`;
}

// ---- Plano ----

/**
 * Os presentes que passam no `only` (sem chave repetida: o primeiro fica; `ignoreCase` no Windows), por chave; e os guardados que passam no `only` e não estão presentes.
 * Se o guardado tem a chave com outra caixa (Windows), a chave e o id guardados valem: o arquivo não vira entrada duplicada.
 */
export function planAcervo(stored: AcervoFile, present: readonly AcervoPresent[], only: string | null, ignoreCase: boolean): AcervoPlan {
  const normal = (key: string): string => (ignoreCase ? key.toLowerCase() : key);
  const needle = only === null ? null : only.toLowerCase();
  const wanted = (name: string): boolean => needle === null || name.toLowerCase().includes(needle);
  const storedBy = new Map(stored.entries.map((e) => [normal(e.key), e]));
  const seen = new Set<string>();
  const targets: AcervoTarget[] = [];
  for (const p of present) {
    const key = acervoKey(p.folder, p.name);
    const n = normal(key);
    if (seen.has(n)) continue;
    seen.add(n);
    if (!wanted(p.name)) continue;
    const kept = storedBy.get(n);
    targets.push({ ...p, key: kept?.key ?? key, id: kept?.id ?? acervoId(p.folder, p.name) });
  }
  const missing = stored.entries.filter((e) => wanted(e.name) && !seen.has(normal(e.key)));
  return { targets: targets.sort(byKey), missing: missing.sort(byKey) };
}

/** Junta o alvo, o resultado da janela e o hash do .nfl gravado (null num erro). Um ok sem o .nfl é erro do script, não do arquivo: lança. */
export function acervoResult(target: AcervoTarget, raw: AcervoRawResult, nflHash: string | null): AcervoResult {
  let outcome: AcervoOutcome;
  if (raw.outcome.kind === 'error') outcome = { kind: 'error', error: raw.outcome.error };
  else {
    if (nflHash === null) throw new Error(`a janela não gravou o .nfl de ${target.key}`);
    outcome = { kind: 'ok', nflHash, omitted: raw.outcome.omitted, missingFonts: raw.outcome.missingFonts, summary: raw.outcome.summary };
  }
  return { key: target.key, id: target.id, folder: target.folder, name: target.name, flaBytes: target.bytes, flaHash: target.hash, outcome, openMs: raw.openMs, ms: raw.ms };
}

// ---- O que mudou ----

const COUNT_LABELS: Readonly<Record<CountKey, string>> = {
  layers: 'camadas',
  layerFolders: 'pastas',
  frames: 'quadros',
  keyframes: 'keyframes',
  tweens: 'tweens',
  shapes: 'formas',
  edges: 'arestas',
  groups: 'grupos',
  drawingObjects: 'Drawing Objects',
  instances: 'instâncias',
  bitmaps: 'bitmaps',
  videos: 'vídeos',
  texts: 'textos',
};
const FRAME_FIELDS: readonly CountKey[] = ['frames', 'keyframes', 'tweens'];
const SHAPE_FIELDS: readonly CountKey[] = ['shapes', 'edges', 'groups', 'drawingObjects', 'instances', 'bitmaps', 'videos', 'texts'];

/** "quadros 35 → 34, keyframes 3 → 2" para os campos de `fields` que diferem; '' se nenhum. */
function countsDiff(before: AcervoCounts, after: AcervoCounts, fields: readonly CountKey[]): string {
  return fields
    .filter((k) => before[k] !== after[k])
    .map((k) => `${COUNT_LABELS[k]} ${before[k]} → ${after[k]}`)
    .join(', ');
}

interface Pairing<T> {
  readonly pairs: readonly { readonly before: T; readonly after: T }[];
  readonly left: readonly T[];
  readonly entered: readonly T[];
  /** Os pareados saíram numa ordem diferente. */
  readonly reordered: boolean;
}

/** Pareia as duas listas pela chave e pela ocorrência dela (o segundo "Fundo" de um lado é o segundo do outro). */
function pairUp<T>(before: readonly T[], after: readonly T[], keyOf: (item: T) => string): Pairing<T> {
  const occurrences = (list: readonly T[]): string[] => {
    const seen = new Map<string, number>();
    return list.map((item) => {
      const key = keyOf(item);
      const n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      return `${key}\u0000${n}`;
    });
  };
  const beforeKeys = occurrences(before);
  const afterKeys = occurrences(after);
  const afterAt = new Map(afterKeys.map((k, i) => [k, i]));
  const beforeSet = new Set(beforeKeys);
  const pairs: { before: T; after: T }[] = [];
  const left: T[] = [];
  beforeKeys.forEach((k, i) => {
    const j = afterAt.get(k);
    if (j === undefined) left.push(before[i]!);
    else pairs.push({ before: before[i]!, after: after[j]! });
  });
  const entered = after.filter((_, j) => !beforeSet.has(afterKeys[j]!));
  const commonBefore = beforeKeys.filter((k) => afterAt.has(k));
  const commonAfter = afterKeys.filter((k) => beforeSet.has(k));
  return { pairs, left, entered, reordered: commonBefore.some((k, i) => k !== commonAfter[i]) };
}

const listText = (list: readonly string[], none: string): string => (list.length === 0 ? none : list.join(', '));

/** O que mudou entre o guardado e o de agora (fora a miniatura, que o compareAcervo mede). Vazio = igual. */
export function acervoChanges(before: AcervoEntry, after: AcervoEntry): AcervoChange[] {
  const out: AcervoChange[] = [];
  const add = (area: AcervoArea, text: string): void => void out.push({ area, text });
  if (before.flaHash !== after.flaHash) add('fla', `o .fla mudou no disco (${thousands(before.flaBytes)} → ${thousands(after.flaBytes)} bytes)`);

  const b = before.outcome;
  const a = after.outcome;
  if (b.kind === 'error' || a.kind === 'error') {
    if (b.kind === 'ok' && a.kind === 'error') add('open', `abria e agora dá erro: ${quoted(a.error)}`);
    else if (b.kind === 'error' && a.kind === 'ok') add('open', `dava erro e agora abre (era: ${quoted(b.error)})`);
    else if (b.kind === 'error' && a.kind === 'error' && b.error !== a.error) add('open', `o erro mudou: ${quoted(b.error)} → ${quoted(a.error)}`);
    return out;
  }

  if (b.omitted !== a.omitted) add('open', `aviso do que ficou de fora: ${quoted(b.omitted)} → ${quoted(a.omitted)}`);
  if (b.missingFonts.join('\u0000') !== a.missingFonts.join('\u0000')) add('open', `fontes ausentes: ${listText(b.missingFonts, '(nenhuma)')} → ${listText(a.missingFonts, '(nenhuma)')}`);

  const was = b.summary;
  const now = a.summary;
  if (was.width !== now.width || was.height !== now.height) add('document', `palco ${was.width}×${was.height} → ${now.width}×${now.height}`);
  if (was.frameRate !== now.frameRate) add('document', `fps ${was.frameRate} → ${now.frameRate}`);
  if (was.backgroundColor !== now.backgroundColor) add('document', `fundo ${was.backgroundColor} → ${now.backgroundColor}`);

  const scenes = pairUp(was.scenes, now.scenes, (s) => s.name);
  if (scenes.left.length > 0 || scenes.entered.length > 0) {
    const names = [...scenes.left.map((s) => `saiu '${s.name}'`), ...scenes.entered.map((s) => `entrou '${s.name}'`)];
    add('scenes', `cenas ${was.scenes.length} → ${now.scenes.length}; ${names.join('; ')}`);
  }

  // As camadas das cenas pareadas, uma área por vez (layers, frames, shapes), na ordem das cenas.
  const layerChanges: string[] = [];
  const frameChanges: string[] = [];
  const shapeChanges: string[] = [];
  for (const { before: sb, after: sa } of scenes.pairs) {
    const layers = pairUp(sb.layers, sa.layers, (l) => l.name);
    const own: string[] = [];
    for (const l of layers.left) own.push(`${sb.name}: saiu '${l.name}' (${l.type})`);
    for (const l of layers.entered) own.push(`${sb.name}: entrou '${l.name}' (${l.type})`);
    for (const p of layers.pairs) if (p.before.type !== p.after.type) own.push(`${sb.name} › '${p.before.name}': tipo ${p.before.type} → ${p.after.type}`);
    if (layers.reordered) own.push(`${sb.name}: a ordem das camadas mudou`);
    // As contagens da cena são o que sobra quando nenhuma camada explica a diferença.
    if (own.length === 0) {
      const diff = countsDiff(sb.counts, sa.counts, ['layers', 'layerFolders']);
      if (diff !== '') own.push(`${sb.name}: ${diff}`);
    }
    layerChanges.push(...own);
    // Uma camada que entra ou sai leva as formas dela: o total da cena mostra o que o desenho ganhou ou perdeu (as camadas pareadas contam pelas próprias linhas, logo abaixo).
    if (layers.left.length > 0 || layers.entered.length > 0) {
      const content = countsDiff(sb.counts, sa.counts, SHAPE_FIELDS);
      if (content !== '') shapeChanges.push(`${sb.name}: ${content}`);
    }
    for (const p of layers.pairs) {
      const frames = countsDiff(p.before.counts, p.after.counts, FRAME_FIELDS);
      if (frames !== '') frameChanges.push(`${sb.name} › '${p.before.name}': ${frames}`);
      const shapes = countsDiff(p.before.counts, p.after.counts, SHAPE_FIELDS);
      if (shapes !== '') shapeChanges.push(`${sb.name} › '${p.before.name}': ${shapes}`);
    }
  }
  for (const text of layerChanges) add('layers', text);
  for (const text of frameChanges) add('frames', text);
  for (const text of shapeChanges) add('shapes', text);

  const library = pairUp(was.library, now.library, (i) => i.path);
  for (const i of library.left) add('library', `saiu '${i.path}' (${i.kind})`);
  for (const i of library.entered) add('library', `entrou '${i.path}' (${i.kind})`);
  for (const p of library.pairs) {
    if (p.before.kind !== p.after.kind) add('library', `'${p.before.path}': tipo ${p.before.kind} → ${p.after.kind}`);
    if (p.before.counts && p.after.counts) {
      const diff = countsDiff(p.before.counts, p.after.counts, COUNT_KEYS);
      if (diff !== '') add('library', `Library › '${p.before.path}': ${diff}`);
    }
  }
  if (was.libraryFolders !== now.libraryFolders) add('library', `pastas da Library ${was.libraryFolders} → ${now.libraryFolders}`);

  if (b.nflHash !== a.nflHash) add('nfl', `o hash do .nfl mudou (${b.nflHash.slice(0, 8)} → ${a.nflHash.slice(0, 8)})`);
  return out;
}

// ---- Miniatura ----

/**
 * O palco recortado reduzido para caber em 160×90: escala = min(160/w, 90/h) (a conta é feita em inteiros, sem o erro de ponto flutuante de 22,5 virar 22,4999), centrado,
 * e cada pixel é a média por área exata da região de origem, com o alfa pré-multiplicado. Fora da área, transparente.
 */
export function fitThumbnail(stage: RgbaImage): RgbaImage {
  const out = new Uint8Array(THUMB_WIDTH * THUMB_HEIGHT * 4);
  const { width: w, height: h } = stage;
  if (w < 1 || h < 1) return { width: THUMB_WIDTH, height: THUMB_HEIGHT, data: out };
  const heightLimited = w * THUMB_HEIGHT <= h * THUMB_WIDTH;
  const tw = Math.max(1, Math.round(heightLimited ? (w * THUMB_HEIGHT) / h : THUMB_WIDTH));
  const th = Math.max(1, Math.round(heightLimited ? THUMB_HEIGHT : (h * THUMB_WIDTH) / w));
  const x0 = Math.floor((THUMB_WIDTH - tw) / 2);
  const y0 = Math.floor((THUMB_HEIGHT - th) / 2);
  const src = stage.data;
  for (let ty = 0; ty < th; ty++) {
    const top = (ty * h) / th;
    const bottom = ((ty + 1) * h) / th;
    for (let tx = 0; tx < tw; tx++) {
      const left = (tx * w) / tw;
      const right = ((tx + 1) * w) / tw;
      let weight = 0;
      let alpha = 0;
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let y = Math.floor(top); y < Math.min(h, Math.ceil(bottom)); y++) {
        const wy = Math.min(bottom, y + 1) - Math.max(top, y);
        for (let x = Math.floor(left); x < Math.min(w, Math.ceil(right)); x++) {
          const wgt = (Math.min(right, x + 1) - Math.max(left, x)) * wy;
          const i = (y * w + x) * 4;
          const a = src[i + 3]! * wgt;
          weight += wgt;
          alpha += a;
          red += src[i]! * a;
          green += src[i + 1]! * a;
          blue += src[i + 2]! * a;
        }
      }
      if (weight <= 0) continue;
      const o = ((y0 + ty) * THUMB_WIDTH + x0 + tx) * 4;
      out[o + 3] = Math.round(alpha / weight);
      if (alpha > 0) {
        out[o] = Math.round(red / alpha);
        out[o + 1] = Math.round(green / alpha);
        out[o + 2] = Math.round(blue / alpha);
      }
    }
  }
  return { width: THUMB_WIDTH, height: THUMB_HEIGHT, data: out };
}

/** Um pixel conta como mudado se algum canal difere em mais de THUMB_TOLERANCE; transparente dos dois lados é igual, qualquer que seja a cor por baixo. */
function pixelsDiffer(a: Uint8Array, ai: number, b: Uint8Array, bi: number): boolean {
  if (a[ai + 3] === 0 && b[bi + 3] === 0) return false;
  for (let k = 0; k < 4; k++) if (Math.abs(a[ai + k]! - b[bi + k]!) > THUMB_TOLERANCE) return true;
  return false;
}

/** Quantos pixels mudaram; tamanhos diferentes contam todos os pixels da maior. */
export function compareThumbnails(stored: RgbaImage, fresh: RgbaImage): number {
  if (stored.width !== fresh.width || stored.height !== fresh.height) return Math.max(stored.width * stored.height, fresh.width * fresh.height);
  let differing = 0;
  for (let i = 0; i < stored.width * stored.height; i++) if (pixelsDiffer(stored.data, i * 4, fresh.data, i * 4)) differing++;
  return differing;
}

const SHEET_WIDTH = 3 * THUMB_WIDTH + 2 * SHEET_GAP;
const NO_PIXEL = new Uint8Array(4);

/**
 * A folha guardada | nova | diferença (488×90, as três de 160 com 4 px transparentes entre elas). A diferença pinta de vermelho opaco os pixels que contam e mostra a nova com
 * alfa/4 no resto; o lado ausente é transparente e, sem um dos lados, não há diferença a mostrar.
 */
export function thumbnailSheet(stored: RgbaImage | null, fresh: RgbaImage | null): RgbaImage {
  const out = new Uint8Array(SHEET_WIDTH * THUMB_HEIGHT * 4);
  const offsetOf = (img: RgbaImage, x: number, y: number): number => (x < img.width && y < img.height ? (y * img.width + x) * 4 : -1);
  const copyTo = (img: RgbaImage, column: number): void => {
    for (let y = 0; y < THUMB_HEIGHT; y++) {
      for (let x = 0; x < THUMB_WIDTH; x++) {
        const from = offsetOf(img, x, y);
        if (from >= 0) out.set(img.data.subarray(from, from + 4), (y * SHEET_WIDTH + column + x) * 4);
      }
    }
  };
  if (stored) copyTo(stored, 0);
  if (fresh) copyTo(fresh, THUMB_WIDTH + SHEET_GAP);
  if (stored && fresh) {
    const column = 2 * (THUMB_WIDTH + SHEET_GAP);
    for (let y = 0; y < THUMB_HEIGHT; y++) {
      for (let x = 0; x < THUMB_WIDTH; x++) {
        const s = offsetOf(stored, x, y);
        const f = offsetOf(fresh, x, y);
        const to = (y * SHEET_WIDTH + column + x) * 4;
        const differs = pixelsDiffer(s >= 0 ? stored.data : NO_PIXEL, Math.max(s, 0), f >= 0 ? fresh.data : NO_PIXEL, Math.max(f, 0));
        if (differs) out.set([255, 0, 0, 255], to);
        else if (f >= 0) out.set([fresh.data[f]!, fresh.data[f + 1]!, fresh.data[f + 2]!, Math.round(fresh.data[f + 3]! / 4)], to);
      }
    }
  }
  return { width: SHEET_WIDTH, height: THUMB_HEIGHT, data: out };
}

// ---- Relatório ----

/** Alvo sem resultado → 'failed'; com resultado e sem guardado → 'added'; com os dois → 'same' ou 'changed' (acervoChanges mais a miniatura); plan.missing → 'missing'. Linhas por chave. */
export function compareAcervo(stored: AcervoFile, plan: AcervoPlan, results: readonly AcervoResult[], thumbs: ReadonlyMap<string, AcervoThumb>): AcervoReport {
  const storedBy = new Map(stored.entries.map((e) => [e.key, e]));
  const resultBy = new Map(results.map((r) => [r.key, r]));
  const rows: AcervoRow[] = [];
  for (const t of plan.targets) {
    const base = { key: t.key, id: t.id, folder: t.folder, name: t.name };
    const before = storedBy.get(t.key) ?? null;
    const result = resultBy.get(t.key) ?? null;
    if (result === null) {
      rows.push({ ...base, status: 'failed', changes: [{ area: 'open', text: 'a janela não devolveu o resultado deste arquivo' }], result: null, stored: before });
    } else if (before === null) {
      rows.push({ ...base, status: 'added', changes: [], result, stored: null });
    } else {
      const changes = acervoChanges(before, result);
      const thumb = before.outcome.kind === 'ok' && result.outcome.kind === 'ok' ? thumbs.get(t.key) : undefined;
      if (thumb && !thumb.stored) changes.push({ area: 'thumbnail', text: 'a miniatura guardada não existe' });
      else if (thumb && thumb.differing > 0) changes.push({ area: 'thumbnail', text: `a miniatura mudou (${thumb.differing} pixels acima de ${THUMB_TOLERANCE})` });
      rows.push({ ...base, status: changes.length === 0 ? 'same' : 'changed', changes, result, stored: before });
    }
  }
  for (const e of plan.missing) rows.push({ key: e.key, id: e.id, folder: e.folder, name: e.name, status: 'missing', changes: [], result: null, stored: e });
  rows.sort(byKey);
  const counts: Record<AcervoStatus, number> = { same: 0, changed: 0, added: 0, missing: 0, failed: 0 };
  for (const r of rows) counts[r.status]++;
  return { rows, counts };
}

/** A linha 'changed' em que algum dos lados tem miniatura ganha a folha diff/<id>.png (o relatório a cita e o script a grava). */
export function acervoSheetWanted(row: AcervoRow): boolean {
  return row.status === 'changed' && (row.stored?.outcome.kind === 'ok' || row.result?.outcome.kind === 'ok');
}

const STATUS_TEXT: Readonly<Record<AcervoStatus, string>> = { same: 'igual', changed: 'mudou', added: 'novo', missing: 'ausente', failed: 'sem resultado' };
const cell = (text: string): string => text.replace(/\|/g, '\\|');

/** A linha dos totais do relatório e do console: "10 arquivos: 7 iguais, 1 mudaram, 2 novos, 0 ausentes, 0 sem resultado". */
export function acervoTotalsLine(report: AcervoReport): string {
  const c = report.counts;
  return `${report.rows.length} arquivos: ${c.same} iguais, ${c.changed} mudaram, ${c.added} novos, ${c.missing} ausentes, ${c.failed} sem resultado`;
}

/** O relatório em Markdown: título, totais, a tabela, os avisos e as mudanças (até 50 por arquivo no texto). */
export function acervoReportText(report: AcervoReport, update: boolean): string {
  const lines: string[] = ['# Acervo dos .fla reais', '', acervoTotalsLine(report), ''];
  if (update) lines.push('as mudanças foram aceitas', '');
  lines.push('| Arquivo | Pasta | Resultado | Camadas | Quadros | Itens da Library | Abrir (ms) | Total (ms) | Situação |', '|---|---|---|---|---|---|---|---|---|');
  for (const row of report.rows) {
    const entry = row.status === 'failed' ? null : (row.result ?? row.stored);
    const summary = entry && entry.outcome.kind === 'ok' ? entry.outcome.summary : null;
    const cells = [
      cell(row.name),
      cell(row.folder),
      entry ? (entry.outcome.kind === 'ok' ? 'ok' : 'erro') : '-',
      summary ? String(summary.totals.layers) : '-',
      summary ? String(summary.totals.frames) : '-',
      summary ? String(summary.library.length) : '-',
      row.result ? thousands(row.result.openMs) : '-',
      row.result ? thousands(row.result.ms) : '-',
      STATUS_TEXT[row.status],
    ];
    lines.push(`| ${cells.join(' | ')} |`);
  }
  lines.push('');

  const notices = report.rows.flatMap((r) => (r.status === 'missing' ? [`ausente nesta máquina (pulado): ${r.key}`] : r.status === 'added' ? [`novo no acervo: ${r.key}`] : []));
  if (notices.length > 0) lines.push('## Avisos', '', ...notices.map((n) => `- ${n}`), '');

  const changed = report.rows.filter((r) => r.status === 'changed' || r.status === 'failed');
  if (changed.length > 0) {
    lines.push('## Mudanças', '');
    for (const row of changed) {
      lines.push(`### ${row.name} (${row.folder})`, '');
      if (acervoSheetWanted(row)) lines.push(`miniaturas (guardada | nova | diferença): diff/${row.id}.png`, '');
      for (const change of row.changes.slice(0, REPORT_CHANGES_MAX)) lines.push(`- ${change.area}: ${change.text}`);
      if (row.changes.length > REPORT_CHANGES_MAX) lines.push(`… e mais ${row.changes.length - REPORT_CHANGES_MAX}`);
      lines.push('');
    }
  }
  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

/**
 * O acervo seguinte: 'added' entra sempre; 'changed' só com update; 'same', 'missing', 'failed' e os fora do `only` ficam como estavam. As miniaturas seguem o mesmo critério:
 * a nova copia quando o resultado aceito é ok; a guardada sai quando o resultado aceito virou erro e antes havia uma.
 */
export function nextAcervo(stored: AcervoFile, report: AcervoReport, update: boolean): AcervoUpdate {
  const entries = new Map(stored.entries.map((e) => [e.key, e]));
  const copyThumbs: string[] = [];
  const removeThumbs: string[] = [];
  for (const row of report.rows) {
    const accepted = row.status === 'added' || (row.status === 'changed' && update);
    if (!accepted || row.result === null) continue;
    const { key, id, folder, name, flaBytes, flaHash, outcome } = row.result;
    entries.set(row.key, { key, id, folder, name, flaBytes, flaHash, outcome });
    if (outcome.kind === 'ok') copyThumbs.push(row.id);
    else if (row.stored?.outcome.kind === 'ok') removeThumbs.push(row.id);
  }
  return { file: { format: stored.format, version: stored.version, entries: [...entries.values()].sort(byKey) }, copyThumbs, removeThumbs };
}

/** 1 se há 'failed', ou 'changed' sem update; senão 0 (ausente e novo nunca falham). */
export function acervoExitCode(report: AcervoReport, update: boolean): 0 | 1 {
  return report.counts.failed > 0 || (report.counts.changed > 0 && !update) ? 1 : 0;
}
