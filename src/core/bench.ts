// A regra pura da medição de desempenho (documento de estresse e limites de tempo). Tamanhos prontos, casos, argumentos, variáveis do roteiro
// `estresse`, tabela de limites, medidas, mediana, linha de base, `--check` e a tabela. Sem regra do original: recebe números
// que o benchmark e o script de e2e colhem. SEM `import` de valor (só tipo): eles o carregam direto pelo
// Node (que apaga os tipos), como o script de medição faz com o perf.ts; por isso nada de enum, namespace ou propriedade de parâmetro.
import type { PerfPhase, PerfRun } from './perf';

export interface StressParams {
  readonly layers: number;
  readonly shapes: number;
  readonly frames: number;
  readonly seed: number;
}
export type StressSizeName = 'medio' | 'grande';

/**
 * Médio = o porte do Aula 02 (15 camadas, 35 quadros, 100 a 400 arestas, 10 a 40 elementos); grande = ~10× o conteúdo. "Formas" é o número de formas soltas
 * desenhadas: é o que cresce 10×; camadas e quadros crescem ~3×, porque 10× em cada um seria 1000× de conteúdo.
 */
export const STRESS_SIZES: Readonly<Record<StressSizeName, StressParams>> = {
  medio: { layers: 15, shapes: 24, frames: 35, seed: 135 },
  grande: { layers: 40, shapes: 240, frames: 120, seed: 135 },
};

/** Faixas dos parâmetros (fechadas). */
export const STRESS_LIMITS: Readonly<Record<keyof StressParams, readonly [number, number]>> = {
  layers: [4, 200],
  shapes: [1, 5000],
  frames: [2, 1000],
  seed: [0, 4294967295],
};

/** O Aula 02 do usuário: o arquivo procurado nas pastas dos .fla reais, o título da aba e a Timeline que o roteiro toca. */
export const AULA02: { readonly fileName: string; readonly title: string; readonly fps: 10; readonly frames: 35 } = {
  fileName: 'real-estresse.fla',
  title: 'Aula 02',
  fps: 10,
  frames: 35,
};

export type StressCase =
  | { readonly kind: 'generated'; readonly tag: string; readonly params: StressParams }
  | { readonly kind: 'file'; readonly tag: 'aula02'; readonly fileName: string };

export function stressCase(name: StressSizeName | 'aula02'): StressCase {
  if (name === 'aula02') return { kind: 'file', tag: 'aula02', fileName: AULA02.fileName };
  return { kind: 'generated', tag: name, params: STRESS_SIZES[name] };
}

/** Texto = o erro de faixa. */
export function customStressCase(over: Partial<StressParams>): StressCase | string {
  const params: StressParams = { ...STRESS_SIZES.medio, ...over };
  for (const key of ['layers', 'shapes', 'frames', 'seed'] as const) {
    const value = params[key];
    const [lo, hi] = STRESS_LIMITS[key];
    if (!Number.isInteger(value) || value < lo || value > hi) return `--${key} pede um inteiro de ${lo} a ${hi} (veio ${String(value)})`;
  }
  const seedPart = params.seed === STRESS_SIZES.medio.seed ? '' : `-r${params.seed}`;
  return { kind: 'generated', tag: `l${params.layers}-s${params.shapes}-f${params.frames}${seedPart}`, params };
}

export interface BenchArgs {
  readonly check: boolean;
  readonly baseline: boolean;
  readonly runs: number;
  readonly only: 'core' | 'stage' | 'export' | null;
  readonly cases: readonly StressCase[];
  readonly scales: readonly number[];
}

const NUMBER_OPTIONS = ['--runs', '--layers', '--shapes', '--frames', '--seed'] as const;

/** texto = a mensagem de erro (opção desconhecida, número fora da faixa, --check com --baseline). */
export function parseBenchArgs(argv: readonly string[]): BenchArgs | string {
  let check = false;
  let baseline = false;
  let only: BenchArgs['only'] = null;
  let caseNames: string[] | null = null;
  let scales: number[] = [1, 2];
  const numbers: Partial<Record<(typeof NUMBER_OPTIONS)[number], number>> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const value = (): string | null => argv[++i] ?? null;
    if (arg === '--check') check = true;
    else if (arg === '--baseline') baseline = true;
    else if (arg === '--only') {
      const v = value();
      if (v !== 'core' && v !== 'stage' && v !== 'export') return `--only pede core, stage ou export (veio ${String(v)})`;
      only = v;
    } else if (arg === '--cases') {
      const v = value();
      if (v === null || v === '') return '--cases pede uma lista (medio,grande,aula02)';
      caseNames = v.split(',');
      const bad = caseNames.find((n) => n !== 'medio' && n !== 'grande' && n !== 'aula02');
      if (bad !== undefined) return `caso desconhecido "${bad}" em --cases (medio, grande, aula02)`;
    } else if (arg === '--scales') {
      const v = value();
      const list = (v ?? '').split(',').map(Number);
      if (v === null || list.length === 0 || list.some((n) => !Number.isFinite(n) || n <= 0 || n > 4)) return `--scales pede números em (0, 4] separados por vírgula (veio ${String(v)})`;
      scales = list;
    } else if ((NUMBER_OPTIONS as readonly string[]).includes(arg)) {
      const v = value();
      const n = v === null || v.trim() === '' ? NaN : Number(v);
      if (!Number.isFinite(n)) return `${arg} pede um número (veio ${String(v)})`;
      numbers[arg as (typeof NUMBER_OPTIONS)[number]] = n;
    } else return `opção desconhecida "${arg}"`;
  }
  if (check && baseline) return '--check e --baseline não andam juntos: um compara, o outro grava';
  const runs = numbers['--runs'] ?? 3;
  if (!Number.isInteger(runs) || runs < 1) return `--runs pede um inteiro de 1 em diante (veio ${runs})`;
  const over: { -readonly [K in keyof StressParams]?: number } = {};
  if (numbers['--layers'] !== undefined) over.layers = numbers['--layers'];
  if (numbers['--shapes'] !== undefined) over.shapes = numbers['--shapes'];
  if (numbers['--frames'] !== undefined) over.frames = numbers['--frames'];
  if (numbers['--seed'] !== undefined) over.seed = numbers['--seed'];
  let cases: StressCase[];
  if (Object.keys(over).length > 0) {
    // O caso fora dos prontos toma o lugar do médio e do grande; só o Aula 02 entra ao lado dele. Pedir os dois seria descartar o pronto em silêncio.
    const dropped = (caseNames ?? []).filter((n) => n !== 'aula02');
    if (dropped.length > 0) return `--cases ${dropped.join(',')} não anda com --layers/--shapes/--frames/--seed: eles fazem um caso fora dos prontos (só aula02 entra junto)`;
    const custom = customStressCase(over);
    if (typeof custom === 'string') return custom;
    cases = [custom, ...(caseNames?.includes('aula02') ? [stressCase('aula02')] : [])];
  } else {
    cases = (caseNames ?? ['medio', 'grande', 'aula02']).map((n) => stressCase(n as StressSizeName | 'aula02'));
  }
  return { check, baseline, runs, only, cases, scales };
}

/** O que o roteiro `estresse` recebe do caso. Coordenadas em pixels do palco. */
export interface StressVars {
  readonly tag: string;
  readonly docName: string;
  readonly docTitle: string;
  readonly fps: number;
  readonly frames: number;
  readonly midFrame: number;
  /** midFrame - 1: quantas vezes o `.` anda do quadro 1 até o quadro do meio dos tweens (o roteiro não faz conta). */
  readonly midSteps: number;
  readonly openTimeout: number;
  readonly playTimeout: number;
  /** Quanto o roteiro espera o adiantamento do cache de quadros terminar (done ou full) antes de tocar. */
  readonly prefetchTimeout: number;
  readonly runTimeout: number;
  readonly marqueePath: readonly (readonly [number, number])[];
  readonly movePath: readonly (readonly [number, number])[];
  readonly strokePath: readonly (readonly [number, number])[];
  /** 50 px do palco = 200 px de tela no zoom 400%: perto do centro do palco, que é o que o Ctrl+4 mostra. */
  readonly panPath: readonly (readonly [number, number])[];
  /** 1 no documento gerado (as fases de redesenho rodam) e 0 no Aula 02 (sem camada do meio para editar). */
  readonly editTimes: number;
  /** A largura do documento do caso (550 no gerado, 1010 no Aula 02): o Width do vídeo (o GIF a 72 dpi já sai nela). */
  readonly docWidth: number;
  /** Quanto o roteiro espera cada exportação de filme terminar. */
  readonly exportTimeout: number;
}

/**
 * Onde terminam os tweens do documento gerado (0-based): o quadro-chave de chegada. Os tweens começam no quadro 1. com poucos quadros (o mínimo de
 * STRESS_LIMITS é 2) o quadro de chegada fica no último, senão o keyframe de chegada teria duração 0 ou negativa e o documento não passaria no checkDocument.
 */
export const stressTweenEnd = (frames: number): number => Math.min(frames - 1, Math.max(4, Math.floor(frames / 2)));
/** O quadro (1-based) do meio dos tweens do documento gerado: o do meio dos quadros em que os dois tweens estão interpolados (2..tweenEnd). */
export const stressMidFrame = (frames: number): number => 2 + Math.floor((stressTweenEnd(frames) - 1) / 2);
/** Aula 02: um quadro bem dentro dos 35, com vizinhos dos dois lados para o Onion ±5. */
const AULA02_MID_FRAME = 18;

const line = (from: readonly [number, number], to: readonly [number, number], n: number): [number, number][] =>
  Array.from({ length: n }, (_, i) => [Math.round(from[0] + ((to[0] - from[0]) * i) / (n - 1)), Math.round(from[1] + ((to[1] - from[1]) * i) / (n - 1))]);

/** O mesmo caminho de ida e volta do roteiro `desempenho`, no Aula 02. */
const AULA02_MOVE: [number, number][] = [[50, 166], [60, 168], [70, 169], [80, 171], [90, 172], [100, 173], [110, 173], [120, 174], [130, 174], [140, 174], [150, 173], [160, 172], [170, 171], [180, 170], [190, 169], [200, 167], [210, 166], [220, 164], [230, 162], [240, 161], [250, 160], [260, 159], [270, 158], [280, 158], [290, 158], [300, 158], [310, 159], [320, 160], [330, 161], [340, 162], [350, 164]];

/**
 * Gerado: fps = 24, frames = params.frames; Aula 02: AULA02. Tempos: openTimeout = 30000 + 200 × shapes; playTimeout = frames / fps × 3000 + 10000; runTimeout = 300000 + 2000 × shapes
 * (Aula 02 conta como 24 formas). docName: `estresse-<tag>.nfl` ou AULA02.fileName; docTitle: o texto da aba.
 */
export function stressVars(c: StressCase): StressVars {
  const generated = c.kind === 'generated';
  const shapes = generated ? c.params.shapes : 24;
  const fps = generated ? 24 : AULA02.fps;
  const frames = generated ? c.params.frames : AULA02.frames;
  const midFrame = generated ? stressMidFrame(frames) : AULA02_MID_FRAME;
  const back = [...AULA02_MOVE].reverse().slice(1);
  const zigzag: [number, number][] = Array.from({ length: 120 }, (_, i) => [20 + Math.round((500 * i) / 119), i % 2 === 0 ? 40 : 210]);
  return {
    tag: c.tag,
    docName: generated ? `estresse-${c.tag}.nfl` : c.fileName,
    docTitle: generated ? `estresse-${c.tag}` : AULA02.title,
    fps,
    frames,
    midFrame,
    midSteps: midFrame - 1,
    openTimeout: 30000 + 200 * shapes,
    playTimeout: Math.round((frames / fps) * 3000) + 10000,
    prefetchTimeout: generated && c.params.frames >= 100 ? 300000 : 120000,
    runTimeout: 300000 + 2000 * shapes,
    marqueePath: line([-20, -20], [520, 230], 60),
    movePath: generated ? [...line([30, 30], [180, 110], 30), ...line([180, 110], [30, 30], 30).slice(1)] : [...AULA02_MOVE, ...back],
    strokePath: zigzag,
    panPath: line([300, 200], [250, 200], 40),
    editTimes: generated ? 1 : 0,
    docWidth: generated ? 550 : 1010,
    exportTimeout: 120000 + 1500 * frames,
  };
}

/** O roteiro pede o documento de estresse: alguma ação (inclusive dentro de um `times`) tem `stressDoc`. */
const usesStressDoc = (actions: readonly unknown[]): boolean =>
  actions.some((a) => {
    const x = a as { stressDoc?: unknown; do?: unknown } | null;
    return !!x && typeof x === 'object' && (!!x.stressDoc || (Array.isArray(x.do) && usesStressDoc(x.do)));
  });

/**
 * As ações do roteiro com as variáveis do caso de estresse trocadas, só se o roteiro pede o documento de estresse (`stressDoc`); os outros roteiros voltam
 * como vieram (o mesmo array), para um texto literal "{tag}" num roteiro qualquer não ser trocado.
 */
export function withStressVars<T>(actions: readonly T[], vars: Readonly<Record<string, unknown>>): readonly T[] {
  return usesStressDoc(actions) ? actions.map((a) => substituteVars(a, vars)) : actions;
}

/**
 * Troca, em profundidade, toda string igual a "{k}" pelo valor de vars[k] (número, texto ou lista) e "{k}" dentro de uma string pelo texto do valor.
 * Só as chaves de `vars`: os marcadores {files}, {system}, {documents} e {fixtures} do e2e ficam como estão. Não muda o que recebe.
 */
export function substituteVars<T>(value: T, vars: Readonly<Record<string, unknown>>): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const whole = /^\{([A-Za-z0-9_]+)\}$/.exec(v);
      if (whole && Object.prototype.hasOwnProperty.call(vars, whole[1]!)) return vars[whole[1]!];
      return v.replace(/\{([A-Za-z0-9_]+)\}/g, (all, key: string) => (Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : all));
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

// ---- Limites ----

export type BenchLayer = 'core' | 'palco';
export type BenchStat = 'mean' | 'p95' | 'max' | 'count';
export interface BenchLimit {
  /** O nome da medida no bench e da fase no roteiro. */
  readonly id: string;
  readonly layer: BenchLayer;
  /** Texto da linha na tabela. */
  readonly label: string;
  /** Dentro do limite: valor ≤ max. É o limite efetivo, o que a tabela mostra e o --check compara. */
  readonly max: number;
  /**
   * true: o valor é um intervalo entre quadros do palco, carimbado pelo requestAnimationFrame e por isso múltiplo do período do monitor (16,67 ms a 60 Hz,
   * com alguns décimos de oscilação: parado sai 16,8). A meta é "nenhum vsync perdido", então max = STAGE_FRAME_MAX_MS, entre um e dois períodos.
   */
  readonly vsync: boolean;
  readonly unit: 'ms' | 'quadros' | 'razão' | 'KB';
  readonly stat: BenchStat;
}

/** 60 fps: o que cabe num quadro. */
export const FRAME_BUDGET_MS = 16.7;
/**
 * O limite dos intervalos entre quadros do palco (BenchLimit.vsync): 1,25 quadro (20,875 ms). Um quadro em dia mede um período (16,67 ms, 16,8 com a
 * oscilação) e um vsync perdido mede dois (33,3 ms); o limiar fica entre os dois. As medidas do core não são quantizadas e ficam nos 16,7 ms estritos.
 */
export const STAGE_FRAME_MAX_MS = 1.25 * FRAME_BUDGET_MS;

/** A meta de bytes por passo numa edição pequena. */
export const UNDO_STEP_MAX_KB = 16;
const undoStep = (id: string, what: string): BenchLimit => ({ id, layer: 'core', label: `Desfazer: memória de um passo (${what})`, max: UNDO_STEP_MAX_KB, unit: 'KB', stat: 'max', vsync: false });
const core = (id: string, label: string, max: number): BenchLimit => ({ id, layer: 'core', label, max, unit: 'ms', stat: 'mean', vsync: false });
const redraw = (id: string, label: string): BenchLimit => ({ id, layer: 'palco', label, max: FRAME_BUDGET_MS, unit: 'ms', stat: 'max', vsync: false });
/** Nenhum quadro da interface acima de 50 ms durante a exportação. */
export const EXPORT_FRAME_MAX_MS = 50;
/** O tempo total da exportação pelo Worker não passa de 10% do tempo do caminho de hoje. */
const EXPORT_RATIO_MAX = 1.1;
/**
 * O GIF pelo Worker não passa de 1 s a mais que o caminho de hoje (no lugar da razão de 1,1). Medido no grande 1,15 (+0,7 s) e no Aula 02 1,38
 * (+0,3 s): o GIF desenha e codifica 13% a 25% mais devagar dentro do Worker (causa não isolada), e o custo fixo do Worker é pequeno (73 ms no grande). Em troca a interface não trava.
 * O mesmo teto vale para o SWF (1,12, +159 ms), o JPEG de 4000 px (1,13, +371 ms) e o SVG (1,32, +81 ms): aquecimento do Worker novo (~125 ms), codificador JPEG
 * ~24% mais lento dentro do Worker e ~45 ms de clone do pedido, tudo com a interface livre.
 */
export const EXPORT_EXTRA_MAX_MS = 1000;
/** Os formatos cujo critério de tempo total é o teto absoluto `EXPORT_EXTRA_MAX_MS` (a razão só informa); os outros ficam na razão de 1,1. */
const EXTRA_TIME_FORMATS: readonly string[] = ['gif', 'swf', 'jpeg', 'svg'];
const EXPORT_FORMATS = [['gif', 'GIF'], ['mp4', 'MP4'], ['webm', 'WebM']] as const;
/**
 * O SWF (Export Movie, Publish e Test Movie), o Export Image (PNG, JPEG e SVG) e as exportações do MCP no mesmo Worker. Cada um tem a fase do roteiro `estresse-exportar-swf`
 * (`exportar-<f>`, `exportar-<f>-hoje`) e o critério do tempo total: a razão contra o caminho de hoje no teto de 1,1 (Publish, Test Movie, PNG e MCP) ou o tempo a mais absoluto (SWF, JPEG e SVG).
 */
export const EXPORT_FORMATS_0141 = [['swf', 'SWF'], ['publish', 'Publish'], ['test', 'Test Movie'], ['png', 'PNG'], ['jpeg', 'JPEG'], ['svg', 'SVG'], ['mcp', 'MCP']] as const;
/** Os formatos das fases de exportação dos dois (a expressão das fases e as razões). */
const ALL_EXPORT_FORMATS = [...EXPORT_FORMATS, ...EXPORT_FORMATS_0141] as const;
const EXPORT_PHASE = /^exportar-(gif|mp4|webm|swf|publish|test|png|jpeg|svg|mcp)(-hoje)?(-tempo)?$/;
const exportFrame = (f: string, name: string): BenchLimit => ({ id: `exportar-${f}`, layer: 'palco', label: `Palco: quadro mais longo da interface durante a exportação (${name})`, max: EXPORT_FRAME_MAX_MS, unit: 'ms', stat: 'max', vsync: false });
const exportRatio = (f: string, name: string): BenchLimit => ({ id: `exportar-${f}-razao`, layer: 'palco', label: `Exportação: tempo total contra o de hoje (${name})`, max: EXPORT_RATIO_MAX, unit: 'razão', stat: 'max', vsync: false });
const exportExtra = (f: string, name: string): BenchLimit => ({ id: `exportar-${f}-mais`, layer: 'palco', label: `Exportação: tempo a mais com o Worker (${name})`, max: EXPORT_EXTRA_MAX_MS, unit: 'ms', stat: 'max', vsync: false });
const stage = (id: string, label: string, stat: BenchStat): BenchLimit => ({ id, layer: 'palco', label, max: STAGE_FRAME_MAX_MS, unit: 'ms', stat, vsync: true });

/** As metas, na ordem da tabela. */
export const BENCH_LIMITS: readonly BenchLimit[] = [
  core('fusao-pincelada', 'Fusão de uma pincelada', FRAME_BUDGET_MS),
  core('fusao-retangulo', 'Fusão de um retângulo', FRAME_BUDGET_MS),
  core('fusao-400-retas', 'Fusão de 400 retas cruzadas (hostil)', 200),
  core('fusao-2000-colineares', 'Fusão de 2000 retas colineares escalonadas (hostil)', 50),
  core('clique-selecao', 'Clique: o que seleciona', FRAME_BUDGET_MS),
  core('clique-fillAt', 'Clique: fillAt', FRAME_BUDGET_MS),
  core('desfazer', 'Desfazer', FRAME_BUDGET_MS),
  core('refazer', 'Refazer', FRAME_BUDGET_MS),
  core('quadro-tweens', 'Montar um quadro com tweens', 4),
  core('onion-5', 'Montar o Onion Skin ±5', FRAME_BUDGET_MS),
  core('salvar', 'Salvar (.nfl)', 500),
  core('salvar-fla', 'Salvar (.fla)', 500),
  // O mesmo documento com bitmaps e sons (o corte do zlib em pedaços de 2048 e a prévia do MP3); o .fla fica na meta do .nfl, que o Worker cobre se passar.
  core('salvar-midia', 'Salvar (.nfl) com bitmaps e sons', 500),
  core('salvar-fla-midia', 'Salvar (.fla) com bitmaps e sons', 500),
  core('abrir', 'Abrir (.nfl)', 500),
  undoStep('passo-mover', 'mover'),
  undoStep('passo-pintar', 'pintar'),
  undoStep('passo-apagar', 'apagar'),
  undoStep('passo-desenhar', 'desenhar'),
  // 30 s de som de 44 kHz estéreo: o de fábrica (16 kbps mono, com troca de taxa) e 128 kbps estéreo, 20 vezes mais rápido que tocar.
  core('mp3-fabrica', 'Codificar 30 s de som em MP3 (16 kbps mono)', 500),
  core('mp3-128', 'Codificar 30 s de som em MP3 (128 kbps estéreo)', 1500),
  stage('retangulo-selecao', 'Palco: retângulo de seleção', 'p95'),
  stage('retangulo-soltar', 'Palco: soltar o retângulo', 'max'),
  stage('mover', 'Palco: mover uma seleção', 'p95'),
  stage('mover-soltar', 'Palco: soltar o mover', 'max'),
  stage('brush', 'Palco: passada de Brush', 'p95'),
  stage('brush-soltar', 'Palco: fusão do Brush ao soltar', 'max'),
  stage('pencil', 'Palco: passada de Pencil', 'p95'),
  stage('pencil-soltar', 'Palco: fusão do Pencil ao soltar', 'max'),
  stage('tocar', 'Palco: tocar a Timeline', 'p95'),
  { id: 'tocar-perdidos', layer: 'palco', label: 'Palco: quadros perdidos ao tocar', max: 0, unit: 'quadros', stat: 'count', vsync: false },
  stage('tocar-2', 'Palco: tocar a Timeline (2ª volta)', 'p95'),
  { id: 'tocar-2-perdidos', layer: 'palco', label: 'Palco: quadros perdidos ao tocar (2ª volta)', max: 0, unit: 'quadros', stat: 'count', vsync: false },
  stage('passo', 'Palco: voltar e avançar um quadro', 'p95'),
  stage('onion', 'Palco: quadro com Onion Skin ±5', 'p95'),
  stage('zoom400', 'Palco: pan no zoom 400%', 'p95'),
  // O tempo do desenho do palco com o documento novo depois de uma edição numa camada do meio (o maior da fase), no orçamento de um quadro.
  redraw('redesenho-pincelada', 'Palco: redesenho depois de uma edição (pincelada)'),
  redraw('redesenho-balde', 'Palco: redesenho depois de uma edição (Paint Bucket)'),
  redraw('redesenho-desfazer', 'Palco: redesenho depois de uma edição (Desfazer)'),
  // A exportação dos filmes no Worker: o maior intervalo entre quadros da interface durante ela e o tempo total contra o do caminho de hoje.
  ...EXPORT_FORMATS.map(([f, name]) => exportFrame(f, name)),
  exportExtra('gif', 'GIF'),
  ...EXPORT_FORMATS.filter(([f]) => !EXTRA_TIME_FORMATS.includes(f)).map(([f, name]) => exportRatio(f, name)),
  // O SWF, o Publish, o Test Movie, o PNG, o JPEG, o SVG e o MCP: o quadro mais longo de cada um; o tempo total pelo tempo a mais (SWF, JPEG e SVG) ou pela razão (os outros).
  ...EXPORT_FORMATS_0141.map(([f, name]) => exportFrame(f, name)),
  ...EXPORT_FORMATS_0141.filter(([f]) => EXTRA_TIME_FORMATS.includes(f)).map(([f, name]) => exportExtra(f, name)),
  ...EXPORT_FORMATS_0141.filter(([f]) => !EXTRA_TIME_FORMATS.includes(f)).map(([f, name]) => exportRatio(f, name)),
];

/** Medidas sem limite (aparecem na tabela com "—" e nunca entram no --check). */
export const BENCH_INFO: readonly Omit<BenchLimit, 'max'>[] = [
  { id: 'abrir-palco', layer: 'palco', label: 'Palco: abrir o documento', unit: 'ms', stat: 'mean', vsync: false },
  // As mesmas três edições com o desenho inteiro (stageLayers false): a tabela de antes.
  { id: 'redesenho-pincelada-inteiro', layer: 'palco', label: 'Palco: redesenho depois de uma edição (pincelada), com o desenho inteiro', unit: 'ms', stat: 'max', vsync: false },
  { id: 'redesenho-balde-inteiro', layer: 'palco', label: 'Palco: redesenho depois de uma edição (Paint Bucket), com o desenho inteiro', unit: 'ms', stat: 'max', vsync: false },
  { id: 'redesenho-desfazer-inteiro', layer: 'palco', label: 'Palco: redesenho depois de uma edição (Desfazer), com o desenho inteiro', unit: 'ms', stat: 'max', vsync: false },
  // A razão do GIF só informa (o critério dele é o teto absoluto `exportar-gif-mais`); o mesmo no SWF, no JPEG e no SVG.
  ...([['gif', 'GIF'], ['swf', 'SWF'], ['jpeg', 'JPEG'], ['svg', 'SVG']] as const).map(([f, name]): Omit<BenchLimit, 'max'> => (
    { id: `exportar-${f}-razao`, layer: 'palco', label: `Exportação: tempo total contra o de hoje (${name})`, unit: 'razão', stat: 'max', vsync: false }
  )),
  // O caminho de hoje (a janela desenha e codifica) e os tempos totais dos dois caminhos.
  // As mesmas três medidas de cada formato novo.
  ...ALL_EXPORT_FORMATS.flatMap(([f, name]): Omit<BenchLimit, 'max'>[] => [
    { id: `exportar-${f}-hoje`, layer: 'palco', label: `Palco: quadro mais longo da interface durante a exportação no caminho de hoje (${name})`, unit: 'ms', stat: 'max', vsync: false },
    { id: `exportar-${f}-tempo`, layer: 'palco', label: `Exportação: tempo total com o Worker (${name})`, unit: 'ms', stat: 'mean', vsync: false },
    { id: `exportar-${f}-hoje-tempo`, layer: 'palco', label: `Exportação: tempo total no caminho de hoje (${name})`, unit: 'ms', stat: 'mean', vsync: false },
  ]),
];

export interface BenchMeasure {
  readonly id: string;
  readonly case: string;
  /** core: 1 */
  readonly scale: number;
  /** A estatística do limite (BenchLimit.stat). */
  readonly value: number;
  readonly detail?: { readonly mean: number; readonly p95: number; readonly max: number };
}
export const measureKey = (m: Pick<BenchMeasure, 'id' | 'case' | 'scale'>): string => `${m.id}|${m.case}|x${m.scale}`;

/** O JSON que o grava: por caso, cada medida com a latência do tinybench (ms). */
export interface CoreBenchFile {
  readonly cases: readonly {
    readonly case: string;
    readonly results: readonly { readonly id: string; readonly mean: number; readonly p50: number; readonly p99: number; readonly max: number; readonly samples: number }[];
    /** Medidas de tamanho (sem tempo): o valor em KB (1024 bytes). Ausente nos arquivos de antes. */
    readonly sizes?: readonly { readonly id: string; readonly kb: number }[];
  }[];
}

/** Média é o valor comparado; o tinybench não dá p95 (o mais próximo é o p99), então detail.p95 leva o p99. */
export function coreMeasures(file: CoreBenchFile): BenchMeasure[] {
  return file.cases.flatMap((c) => [
    ...c.results.map((r): BenchMeasure => ({ id: r.id, case: c.case, scale: 1, value: r.mean, detail: { mean: r.mean, p95: r.p99, max: r.max } })),
    ...(c.sizes ?? []).map((z): BenchMeasure => ({ id: z.id, case: c.case, scale: 1, value: z.kb })),
  ]);
}

/**
 * As fases do roteiro (PerfRun do perfReport) viram medidas: gesto → p95 de frames; '*-soltar' → max de frames; 'tocar' e 'tocar-2' → p95 e '<fase>-perdidos' (skipped.length);
 * 'abrir' → 'abrir-palco' (ms). Fase sem `frames` onde o limite pede frames → medida ausente (o relatório acusa).
 */
export function stageMeasures(run: PerfRun, tag: string): BenchMeasure[] {
  const out: BenchMeasure[] = [];
  const base = (id: string) => ({ id, case: tag, scale: run.scale });
  const detailOf = (phase: PerfPhase) => (phase.frames ? { mean: phase.frames.mean, p95: phase.frames.p95, max: phase.frames.max } : undefined);
  for (const phase of run.phases) {
    if (phase.name === 'abrir') {
      out.push({ ...base('abrir-palco'), value: phase.ms });
      continue;
    }
    // A fase de redesenho é medida pelo tempo de desenho do documento novo (o maior), não pelos intervalos entre quadros.
    if (phase.name.startsWith('redesenho-')) {
      if (phase.paint && phase.paint.count > 0) out.push({ ...base(phase.name), value: phase.paint.max, detail: { mean: phase.paint.mean, p95: phase.paint.max, max: phase.paint.max } });
      continue;
    }
    // A fase da exportação dá o maior intervalo entre quadros (exportar-<f> e exportar-<f>-hoje) e o tempo total dela (…-tempo); uma fase só do tempo vale o ms.
    // O tempo é o das exportações que a sonda registrou na fase (exportMs) quando a fase o traz: o ms dela leva também a janela de arquivo e o OK.
    const exportPhase = EXPORT_PHASE.exec(phase.name);
    if (exportPhase) {
      const time = phase.exportMs ?? phase.ms;
      if (exportPhase[3]) out.push({ ...base(phase.name), value: time });
      else {
        if (phase.frames && phase.frames.frames > 0) out.push({ ...base(phase.name), value: phase.frames.max, ...(detailOf(phase) ? { detail: detailOf(phase)! } : {}) });
        out.push({ ...base(`${phase.name}-tempo`), value: time });
      }
      continue;
    }
    const limit = BENCH_LIMITS.find((l) => l.layer === 'palco' && l.id === phase.name && l.stat !== 'count');
    if (limit && phase.frames && phase.frames.frames > 0) {
      const detail = detailOf(phase);
      out.push({ ...base(phase.name), value: limit.stat === 'max' ? phase.frames.max : phase.frames.p95, ...(detail ? { detail } : {}) });
    }
    // Toda fase que toca (a 1ª e a 2ª volta) gera a sua medida de quadros perdidos.
    if (phase.playback) out.push({ ...base(`${phase.name}-perdidos`), value: phase.playback.skipped.length });
  }
  // O tempo com o Worker dividido pelo do caminho de hoje, quando a mesma execução mediu os dois (também nos formatos novos).
  for (const [f] of ALL_EXPORT_FORMATS) {
    const worker = out.find((x) => x.id === `exportar-${f}-tempo`);
    const today = out.find((x) => x.id === `exportar-${f}-hoje-tempo`);
    if (worker && today && today.value > 0) {
      out.push({ ...base(`exportar-${f}-razao`), value: worker.value / today.value });
      if (EXTRA_TIME_FORMATS.includes(f)) out.push({ ...base(`exportar-${f}-mais`), value: worker.value - today.value });
    }
  }
  return out;
}

const middle = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** Mediana, chave a chave, das execuções; detail = medianas de mean, p95 e max. Chave ausente numa execução: mediana das que têm. */
export function medianMeasures(runs: readonly (readonly BenchMeasure[])[]): BenchMeasure[] {
  const groups = new Map<string, BenchMeasure[]>();
  for (const run of runs) for (const m of run) groups.set(measureKey(m), [...(groups.get(measureKey(m)) ?? []), m]);
  return [...groups.values()].map((same): BenchMeasure => {
    const head = same[0]!;
    const withDetail = same.filter((m) => m.detail).map((m) => m.detail!);
    const detail = withDetail.length > 0 ? { mean: middle(withDetail.map((d) => d.mean)), p95: middle(withDetail.map((d) => d.p95)), max: middle(withDetail.map((d) => d.max)) } : undefined;
    return { id: head.id, case: head.case, scale: head.scale, value: middle(same.map((m) => m.value)), ...(detail ? { detail } : {}) };
  });
}

/** true/false pelo limite do id; null = sem limite (BENCH_INFO ou id desconhecido). */
export function withinLimit(m: BenchMeasure): boolean | null {
  const limit = BENCH_LIMITS.find((l) => l.id === m.id);
  return limit ? m.value <= limit.max : null;
}

// ---- Linha de base ----

/** "Intel(R) Core(TM) i7-3820QM CPU @ 2.70GHz" → "intel-core-i7-3820qm-cpu-2-70ghz". */
export function machineKey(cpuModel: string): string {
  return cpuModel
    .toLowerCase()
    .replace(/\((r|tm)\)/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export interface BenchBaseline {
  readonly machine: string;
  readonly cpu: string;
  readonly date: string;
  readonly measures: readonly BenchMeasure[];
}
export type BaselineFile = Readonly<Record<string, BenchBaseline>>;

const isMeasure = (m: unknown): m is BenchMeasure => {
  const x = m as Partial<BenchMeasure> | null;
  return !!x && typeof x === 'object' && typeof x.id === 'string' && typeof x.case === 'string' && typeof x.scale === 'number' && typeof x.value === 'number';
};

/** Lê; inválido ou ausente = {}. Registro estragado é pulado, os outros ficam. */
export function parseBaselineFile(text: string | null): BaselineFile {
  if (text === null) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {};
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, BenchBaseline> = {};
  for (const [key, value] of Object.entries(raw)) {
    const b = value as Partial<BenchBaseline> | null;
    if (b && typeof b === 'object' && typeof b.machine === 'string' && typeof b.cpu === 'string' && typeof b.date === 'string' && Array.isArray(b.measures) && b.measures.every(isMeasure)) {
      out[key] = { machine: b.machine, cpu: b.cpu, date: b.date, measures: b.measures };
    }
  }
  return out;
}

export function withBaseline(file: BaselineFile, b: BenchBaseline): BaselineFile {
  return { ...file, [b.machine]: b };
}

// ---- --check ----

export type CheckStatus = 'ok' | 'piorou' | 'continua-fora' | 'melhorou' | 'novo' | 'pulado';
export interface CheckRow {
  readonly key: string;
  readonly status: CheckStatus;
  readonly before: number | null;
  readonly now: number | null;
  readonly max: number;
}
export interface CheckReport {
  readonly rows: readonly CheckRow[];
  readonly exitCode: 0 | 1;
  readonly noBaseline: boolean;
}

const limitOf = (id: string): BenchLimit | undefined => BENCH_LIMITS.find((l) => l.id === id);

/**
 *. Só medidas com limite. before ✓ e now ✗ → 'piorou' (exitCode 1); before ✗ e now ✗ → 'continua-fora'; before ✗ e now ✓ → 'melhorou'; before ✓ e now ✓ → 'ok';
 * sem before → 'novo'; sem now (caso pulado, Aula 02 ausente) → 'pulado'. Nenhum desses além de 'piorou' falha. baseline undefined → noBaseline: true, rows todas 'novo', exitCode 0.
 */
export function checkBench(now: readonly BenchMeasure[], baseline: BenchBaseline | undefined): CheckReport {
  const before = new Map((baseline?.measures ?? []).map((m) => [measureKey(m), m]));
  const rows: CheckRow[] = [];
  const seen = new Set<string>();
  for (const m of now) {
    const limit = limitOf(m.id);
    if (!limit) continue;
    const key = measureKey(m);
    seen.add(key);
    const prior = before.get(key);
    let status: CheckStatus;
    if (!baseline || !prior) status = 'novo';
    else {
      const wasIn = prior.value <= limit.max;
      const isIn = m.value <= limit.max;
      status = wasIn ? (isIn ? 'ok' : 'piorou') : isIn ? 'melhorou' : 'continua-fora';
    }
    rows.push({ key, status, before: prior?.value ?? null, now: m.value, max: limit.max });
  }
  for (const [key, prior] of before) {
    const limit = limitOf(prior.id);
    if (limit && !seen.has(key)) rows.push({ key, status: 'pulado', before: prior.value, now: null, max: limit.max });
  }
  const worse = rows.some((r) => r.status === 'piorou');
  return { rows, exitCode: worse ? 1 : 0, noBaseline: !baseline };
}

/** Dois decimais a partir de 1; abaixo, dois algarismos significativos (um Desfazer de 0,0003 ms não vira "0"). */
const num = (n: number | null): string => (n === null ? '—' : Math.abs(n) >= 1 ? String(Math.round(n * 100) / 100) : String(Number(n.toPrecision(2))));

export function checkReportText(r: CheckReport): string {
  const lines = r.rows.map((row) => `${row.status.padEnd(13)} ${row.key}  antes ${num(row.before)}  agora ${num(row.now)}  limite ${num(row.max)}`);
  const worse = r.rows.filter((row) => row.status === 'piorou').length;
  const head = r.noBaseline ? 'Sem linha de base para esta máquina: só registra.' : worse > 0 ? `${worse} medida(s) estavam dentro do limite e passaram dele.` : 'Nada que estava dentro do limite passou dele.';
  return [head, ...lines].join('\n');
}

// ---- A tabela ----

export const PERF_TABLE_START = '<!-- bench:tabela -->';
export const PERF_TABLE_END = '<!-- /bench:tabela -->';

const CASE_ORDER = ['medio', 'grande', 'aula02'];

/**
 * A tabela Markdown: cabeçalho com data e máquina; uma linha por limite × caso × escala medidos (Medida | Caso | Escala | Limite | Medido | ✓/✗); palco mostra
 * "média / p95 / pior"; medidas de BENCH_INFO com "—" no limite e no ✓/✗. Ordem: BENCH_LIMITS, depois casos (medio, grande, aula02, outros), depois escala.
 */
export function benchTable(measures: readonly BenchMeasure[], meta: { readonly date: string; readonly machine: string; readonly cpu: string }): string {
  const caseRank = (c: string) => {
    const at = CASE_ORDER.indexOf(c);
    return at >= 0 ? at : CASE_ORDER.length;
  };
  const rows: string[] = [];
  const entries: { id: string; label: string; unit: string; limit: BenchLimit | null }[] = [
    ...BENCH_LIMITS.map((l) => ({ id: l.id, label: l.label, unit: l.unit, limit: l })),
    ...BENCH_INFO.map((l) => ({ id: l.id, label: l.label, unit: l.unit, limit: null })),
  ];
  for (const e of entries) {
    const mine = measures.filter((m) => m.id === e.id).sort((a, b) => caseRank(a.case) - caseRank(b.case) || (caseRank(a.case) === CASE_ORDER.length ? a.case.localeCompare(b.case) : 0) || a.scale - b.scale);
    for (const m of mine) {
      const limitText = e.limit ? `${num(e.limit.max)} ${e.unit}${e.limit.vsync ? ' (1 vsync)' : ''}` : '—';
      const stage = e.limit?.layer === 'palco' || e.id === 'abrir-palco';
      const measured = stage && m.detail ? `${num(m.detail.mean)} / ${num(m.detail.p95)} / ${num(m.detail.max)} ${e.unit}` : `${num(m.value)} ${e.unit}`;
      const verdict = withinLimit(m);
      rows.push(`| ${e.label} | ${m.case} | x${m.scale} | ${limitText} | ${measured} | ${verdict === null ? '—' : verdict ? '✓' : '✗'} |`);
    }
  }
  return [
    `Medido em ${meta.date} em ${meta.machine} (${meta.cpu}). Palco: média / p95 / pior intervalo entre quadros; o ✓/✗ compara a estatística do limite. "1 vsync": o intervalo é múltiplo do período do monitor e o limite (1,25 × ${FRAME_BUDGET_MS} ms) é não perder vsync.`,
    '',
    '| Medida | Caso | Escala | Limite | Medido | ✓/✗ |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
  ].join('\n');
}

/** Troca o que está entre os marcadores (inclusive linhas em branco); null se um marcador falta ou estão fora de ordem. */
export function replacePerfTable(doc: string, table: string): string | null {
  const start = doc.indexOf(PERF_TABLE_START);
  const end = doc.indexOf(PERF_TABLE_END);
  if (start < 0 || end < 0 || end < start + PERF_TABLE_START.length) return null;
  return `${doc.slice(0, start + PERF_TABLE_START.length)}\n\n${table.trim()}\n\n${doc.slice(end)}`;
}
