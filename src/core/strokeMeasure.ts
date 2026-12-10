// Medidas de um traço desenhado (Ragged, Stipple, Hatched), para comparar o Flush com o original por números
// com tolerância em vez de pixel a pixel (o desenho tem parte aleatória). Lê um PNG e as retas, ovais e retângulos da cena
// (os "steps" do JSON ['line', [[x,y],[x,y]], {t}], ['oval'|'rect', [l,t,r,b], {t}]) e
// mede cada traço:
// - ink: tinta total em px² (soma da cobertura de cada pixel, 0 a 1) e inkPerLength = ink / comprimento do caminho;
// - largura: quantis da distância com sinal de cada pixel de tinta à linha do centro, pesados pela cobertura (q01 e q99:
//   até onde a tinta vai de cada lado; reta: + é para baixo; oval e retângulo: + é para fora);
// - marcas ao longo do caminho: o perfil da tinta por pixel de comprimento; trechos com tinta separados por vãos
//   (perfil < 0,05) são marcas (marks, e markSpacing = distância média entre os centros de marcas seguidas);
// - blobs: manchas ligadas (8 vizinhos) de pixels com cobertura >= 0,5 (blobSpacing = comprimento / blobs);
// - ondas: o centro da tinta de cada pixel de comprimento, suavizado em 5 px; turns conta as voltas (máximo e mínimo
//   alternados com mais de 0,3 px de diferença) e waveSpacing = 2 x trecho / voltas.
// Cada pixel de tinta vai para o caminho mais perto (até 30 px). Cobertura: o alfa do PNG; numa imagem sem
// transparência, 1 - (menor canal / 255) (traço escuro sobre branco).
// aggregate junta traços (a faixa de uma espessura): tinta / comprimento, halfWidth (98% da tinta fica a essa distância da
// linha do centro) e o comprimento total dividido pelo número de marcas, de manchas e de meias-ondas.
// Só `import type` de outros módulos: o roda este arquivo com o type stripping do Node, que não resolve import sem extensão.
import type { RgbaImage } from './png';
import type { RoughKind } from './roughParams';

/** Um passo da cena do original: ['line', [[x,y],[x,y]], {t}], ['oval'|'rect', [l,t,r,b], {t}]. */
export type MeasureStep = [string, unknown, { t: number } & Record<string, unknown>];
type Step = MeasureStep;
export interface StrokeMeasure {
  step: number;
  kind: 'line' | 'oval' | 'rect';
  t: number;
  length: number;
  ink: number;
  inkPerLength: number;
  q01: number;
  q50: number;
  q99: number;
  marks: number;
  markSpacing: number | null;
  blobs: number;
  blobSpacing: number | null;
  turns: number;
  waveSpacing: number | null;
  /** Tinta por distância à linha do centro, sem sinal, em faixas de 0,25 px (para juntar traços em aggregate). */
  absHist: number[];
}

/** Medidas de um grupo de traços juntos (a faixa de uma espessura: duas retas, um oval e um retângulo). */
export interface GroupMeasure {
  length: number;
  inkPerLength: number;
  /** Até onde a tinta vai da linha do centro: quantil de 98% da distância sem sinal, pesada pela cobertura. */
  halfWidth: number;
  /** Comprimento / número de marcas, de manchas e (x 2) de voltas. */
  markSpacing: number | null;
  blobSpacing: number | null;
  waveSpacing: number | null;
}

export function aggregate(ms: StrokeMeasure[]): GroupMeasure {
  const length = ms.reduce((a, m) => a + m.length, 0);
  const ink = ms.reduce((a, m) => a + m.ink, 0);
  const hist = new Array<number>(ms[0]?.absHist.length ?? 0).fill(0);
  for (const m of ms) m.absHist.forEach((v, i) => { hist[i] = hist[i]! + v; });
  const total = hist.reduce((a, b) => a + b, 0);
  let acc = 0, halfWidth = 0;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i]!;
    if (acc >= 0.98 * total) { halfWidth = (i + 1) * 0.25; break; }
  }
  const marks = ms.reduce((a, m) => a + m.marks, 0);
  const blobs = ms.reduce((a, m) => a + m.blobs, 0);
  const turns = ms.reduce((a, m) => a + m.turns, 0);
  return {
    length: r3(length),
    inkPerLength: r3(ink / length),
    halfWidth,
    markSpacing: marks ? r3(length / marks) : null,
    blobSpacing: blobs ? r3(length / blobs) : null,
    waveSpacing: turns ? r3((2 * length) / turns) : null,
  };
}

interface PathModel {
  kind: 'line' | 'oval' | 'rect';
  closed: boolean;
  length: number;
  pts: [number, number][];
  cum: number[];
  box: [number, number, number, number];
  inside: (x: number, y: number) => boolean;
}

const BAND = 30;

function polyModel(kind: PathModel['kind'], pts: [number, number][], closed: boolean, inside: PathModel['inside']): PathModel {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { kind, closed, length: cum[cum.length - 1]!, pts, cum, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], inside };
}

function modelOf(step: Step): PathModel | null {
  const [kind, g] = step;
  if (kind === 'line') {
    const [[x0, y0], [x1, y1]] = g as [[number, number], [number, number]];
    return polyModel('line', [[x0, y0], [x1, y1]], false, () => false);
  }
  if (kind === 'rect') {
    const [l, t, r, b] = g as number[];
    return polyModel('rect', [[l!, t!], [r!, t!], [r!, b!], [l!, b!], [l!, t!]], true, (x, y) => x > l! && x < r! && y > t! && y < b!);
  }
  if (kind === 'oval') {
    const [l, t, r, b] = g as number[];
    const cx = (l! + r!) / 2, cy = (t! + b!) / 2, rx = (r! - l!) / 2, ry = (b! - t!) / 2;
    const pts: [number, number][] = [];
    const n = 1024;
    // Da ponta direita, no sentido horário da tela (y para baixo).
    for (let i = 0; i <= n; i++) {
      const a = (2 * Math.PI * i) / n;
      pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
    }
    return polyModel('oval', pts, true, (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1);
  }
  return null;
}

// Ponto do caminho mais perto de (x, y): parâmetro de comprimento s e distância sem sinal.
function nearest(m: PathModel, x: number, y: number): { s: number; dist: number; side: number } {
  let best = Infinity, bs = 0, side = 0;
  for (let i = 1; i < m.pts.length; i++) {
    const [ax, ay] = m.pts[i - 1]!;
    const [bx, by] = m.pts[i]!;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let u = len2 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
    u = Math.max(0, Math.min(1, u));
    const px = ax + u * dx, py = ay + u * dy;
    const d = Math.hypot(x - px, y - py);
    if (d < best) {
      best = d;
      bs = m.cum[i - 1]! + u * Math.sqrt(len2);
      side = dx * (y - ay) - dy * (x - ax);
    }
  }
  return { s: bs, dist: best, side };
}

function coverageOf(img: RgbaImage): Float32Array {
  const n = img.width * img.height;
  const cov = new Float32Array(n);
  let transparent = false;
  for (let i = 0; i < n; i++) if (img.data[i * 4 + 3]! < 255) { transparent = true; break; }
  for (let i = 0; i < n; i++) {
    const d = img.data;
    cov[i] = transparent ? d[i * 4 + 3]! / 255 : 1 - Math.min(d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!) / 255;
  }
  return cov;
}

function weightedQuantile(vals: number[], w: number[], q: number): number {
  const idx = vals.map((_, i) => i).sort((a, b) => vals[a]! - vals[b]!);
  const total = w.reduce((a, b) => a + b, 0);
  let acc = 0;
  for (const i of idx) {
    acc += w[i]!;
    if (acc >= q * total) return vals[i]!;
  }
  return vals[idx[idx.length - 1]!] ?? 0;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function measureStrokes(img: RgbaImage, steps: Step[]): StrokeMeasure[] {
  const cov = coverageOf(img);
  const models: { step: number; m: PathModel; t: number }[] = [];
  steps.forEach((s, i) => {
    const m = modelOf(s);
    if (m) models.push({ step: i, m, t: s[2].t });
  });
  // Pixels de tinta de cada caminho.
  const own: { x: number; y: number; c: number; s: number; d: number }[][] = models.map(() => []);
  const owner = new Int32Array(img.width * img.height).fill(-1);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const c = cov[y * img.width + x]!;
      if (c <= 0) continue;
      const px = x + 0.5, py = y + 0.5;
      let bestK = -1, best = BAND, bestN = null as ReturnType<typeof nearest> | null;
      for (let k = 0; k < models.length; k++) {
        const b = models[k]!.m.box;
        if (px < b[0] - BAND || px > b[2] + BAND || py < b[1] - BAND || py > b[3] + BAND) continue;
        const n = nearest(models[k]!.m, px, py);
        if (n.dist < best) { best = n.dist; bestK = k; bestN = n; }
      }
      if (bestK < 0 || !bestN) continue;
      const m = models[bestK]!.m;
      const sign = m.closed ? (m.inside(px, py) ? -1 : 1) : Math.sign(bestN.side) || 1;
      own[bestK]!.push({ x, y, c, s: bestN.s, d: sign * bestN.dist });
      owner[y * img.width + x] = bestK;
    }
  }
  return models.map(({ step, m, t }, k) => {
    const pix = own[k]!;
    const ink = pix.reduce((a, p) => a + p.c, 0);
    const ds = pix.map((p) => p.d);
    const ws = pix.map((p) => p.c);
    // Perfil ao longo do caminho, um pixel de comprimento por posição.
    const nb = Math.max(1, Math.ceil(m.length));
    const prof = new Float64Array(nb);
    const cen = new Float64Array(nb);
    for (const p of pix) {
      const b = Math.min(nb - 1, Math.max(0, Math.floor(p.s)));
      prof[b] = prof[b]! + p.c;
      cen[b] = cen[b]! + p.c * p.d;
    }
    // Marcas: trechos com tinta separados por vãos (posição com menos de 0,05 de tinta ou de 35% da mediana das posições
    // com tinta: entre dois pedaços de pontas redondas o vão não fica vazio).
    const filled = Array.from(prof).filter((v) => v >= 0.05).sort((a, b) => a - b);
    const median = filled.length ? filled[Math.floor(filled.length / 2)]! : 0;
    const GAP = Math.max(0.05, 0.35 * median);
    const runs: { a: number; b: number; w: number; cs: number }[] = [];
    let cur: { a: number; b: number; w: number; cs: number } | null = null;
    for (let b = 0; b < nb; b++) {
      if (prof[b]! >= GAP) {
        if (!cur) cur = { a: b, b, w: 0, cs: 0 };
        cur.b = b;
        cur.w += prof[b]!;
        cur.cs += prof[b]! * (b + 0.5);
      } else if (cur) { runs.push(cur); cur = null; }
    }
    if (cur) runs.push(cur);
    // No caminho fechado, a marca que passa pelo começo é uma só.
    if (m.closed && runs.length > 1 && runs[0]!.a === 0 && runs[runs.length - 1]!.b === nb - 1) {
      const last = runs.pop()!;
      const first = runs[0]!;
      first.cs = first.cs + last.cs - last.w * nb;
      first.w += last.w;
    }
    const centers = runs.map((r) => r.cs / r.w).sort((a, b) => a - b);
    let markSpacing: number | null = null;
    if (centers.length > 1) {
      if (m.closed) markSpacing = m.length / centers.length;
      else markSpacing = (centers[centers.length - 1]! - centers[0]!) / (centers.length - 1);
    }
    // Manchas ligadas de pixels com cobertura >= 0,5.
    const seen = new Uint8Array(img.width * img.height);
    let blobs = 0;
    for (const p of pix) {
      const i0 = p.y * img.width + p.x;
      if (p.c < 0.5 || seen[i0]) continue;
      blobs++;
      const stack = [i0];
      seen[i0] = 1;
      while (stack.length) {
        const i = stack.pop()!;
        const x = i % img.width, y = (i - x) / img.width;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= img.width || yy >= img.height) continue;
          const j = yy * img.width + xx;
          if (seen[j] || owner[j] !== k || cov[j]! < 0.5) continue;
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    // Ondas: centro da tinta em cada posição, suavizado em 5 px (só posições com tinta).
    const sm: (number | null)[] = [];
    for (let b = 0; b < nb; b++) {
      let w = 0, c = 0;
      for (let o = -2; o <= 2; o++) {
        let bb = b + o;
        if (m.closed) bb = (bb + nb) % nb;
        if (bb < 0 || bb >= nb || prof[bb]! < 0.05) continue;
        w += prof[bb]!;
        c += cen[bb]!;
      }
      sm.push(w > 0 ? c / w : null);
    }
    const H = 0.3;
    // Voltas: depois de andar mais de H para um lado, cada recuo de mais de H a partir do extremo é uma volta.
    let turns = 0, dir = 0, lo = Infinity, hi = -Infinity, ext = 0, first = -1, lastTurn = -1;
    for (let b = 0; b < nb; b++) {
      const v = sm[b];
      if (v === null || v === undefined) continue;
      if (first < 0) first = b;
      if (dir === 0) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
        if (v - lo > H) { dir = 1; ext = v; } else if (hi - v > H) { dir = -1; ext = v; }
        continue;
      }
      if (dir > 0) {
        if (v > ext) ext = v;
        else if (v < ext - H) { turns++; lastTurn = b; dir = -1; ext = v; }
      } else if (v < ext) ext = v;
      else if (v > ext + H) { turns++; lastTurn = b; dir = 1; ext = v; }
    }
    const span = lastTurn > first ? lastTurn - first : 0;
    const absHist = new Array<number>(BAND * 4).fill(0);
    for (const p of pix) {
      const k = Math.min(BAND * 4 - 1, Math.floor(Math.abs(p.d) * 4));
      absHist[k] = absHist[k]! + p.c;
    }
    return {
      step,
      kind: m.kind,
      t,
      length: r3(m.length),
      ink: r3(ink),
      inkPerLength: r3(ink / m.length),
      q01: r3(pix.length ? weightedQuantile(ds, ws, 0.01) : 0),
      q50: r3(pix.length ? weightedQuantile(ds, ws, 0.5) : 0),
      q99: r3(pix.length ? weightedQuantile(ds, ws, 0.99) : 0),
      marks: runs.length,
      markSpacing: markSpacing === null ? null : r3(markSpacing),
      blobs,
      blobSpacing: blobs ? r3(m.length / blobs) : null,
      turns,
      waveSpacing: turns > 1 ? r3((2 * span) / (turns - 1)) : null,
      absHist: absHist.map(r3),
    };
  });
}

/** As faixas da espessura t (duas retas, um oval e um retângulo, na ordem dos passos): 1 na cena de medida, 3 na de variação. */
export function bandsOf(ms: readonly StrokeMeasure[], t: number): StrokeMeasure[][] {
  const of = (k: string) => ms.filter((m) => m.t === t && m.kind === k);
  const lines = of('line');
  const ovals = of('oval');
  const rects = of('rect');
  const n = Math.min(Math.floor(lines.length / 2), ovals.length, rects.length);
  const out: StrokeMeasure[][] = [];
  for (let i = 0; i < n; i++) out.push([...lines.slice(i * 2, i * 2 + 2), ovals[i]!, rects[i]!]);
  return out;
}

export type MeasureKey = 'inkPerLength' | 'halfWidth' | 'markSpacing' | 'blobSpacing' | 'waveSpacing';
/** As medidas que contam para cada estilo. */
export const COUNTED_MEASURES: { readonly [K in RoughKind]: readonly MeasureKey[] } = {
  ragged: ['inkPerLength', 'halfWidth', 'waveSpacing', 'markSpacing'],
  stipple: ['inkPerLength', 'halfWidth', 'blobSpacing'],
  hatched: ['inkPerLength', 'halfWidth', 'markSpacing'],
};

/** Critério: |nosso − o original| ≤ tolerância × o original; halfWidth: ≤ tolerância em px. O original null: não conta. */
export function withinTolerance(key: MeasureKey, ours: number | null, ref: number | null, tolerance: number): boolean {
  if (ref === null) return true;
  if (ours === null) return false;
  return Math.abs(ours - ref) <= (key === 'halfWidth' ? tolerance : tolerance * Math.abs(ref)) + 1e-9;
}
