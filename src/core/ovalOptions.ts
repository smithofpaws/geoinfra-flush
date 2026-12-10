// Oval Options do Properties da ferramenta Oval: Start angle, End angle, Inner radius, Close path e Reset,
// e a geometria da oval com elas (fatia, arco aberto, anel, setor de anel). Estado do programa na sessão (como as opções da
// Rectangle e do Brush): fora do documento e do Desfazer.
import { curveSeg, halfDownTwips, lineSeg, reverse, samePoint, type Point, type Segment } from './geometry';
import { ovalShape, type Edge, type Fill, type Rect, type Shape, type Stroke } from './shape';
import type { ToolId } from './tools';

export interface OvalOptions {
  /** 0 a 360, duas casas. */
  readonly startAngle: number;
  /** 0 a 360, duas casas. */
  readonly endAngle: number;
  /** 0 a 99 (porcentagem), duas casas. */
  readonly innerRadius: number;
  readonly closePath: boolean;
}
export type OvalField = 'startAngle' | 'endAngle' | 'innerRadius';
/** Ordem do Properties. */
export const OVAL_FIELDS: readonly OvalField[] = ['startAngle', 'endAngle', 'innerRadius'];
export const OVAL_FIELD_LABELS: Readonly<Record<OvalField, string>> = {
  startAngle: 'Start angle:',
  endAngle: 'End angle:',
  innerRadius: 'Inner radius:',
};
export const OVAL_FIELD_MAX: Readonly<Record<OvalField, number>> = { startAngle: 360, endAngle: 360, innerRadius: 99 };
export const DEFAULT_OVAL_OPTIONS: OvalOptions = { startAngle: 0, endAngle: 0, innerRadius: 0, closePath: true };
/** As ferramentas cujo Properties mostra a seção (só a Oval; a Oval Primitive está fora do escopo). */
export const OVAL_OPTIONS_TOOLS: ReadonlySet<ToolId> = new Set<ToolId>(['oval']);

/** Duas casas, meio para cima no decimal (2.555 → 2.56): o produto em binário fica em 255.49999…, daí o toPrecision. */
const round2 = (n: number): number => Math.round(Number((n * 100).toPrecision(12))) / 100;

/** Número → valor do campo: arredondado a duas casas e depois cortado em 0..máximo (359.999 → 360, 99.5 → 99). */
export function ovalFieldValue(field: OvalField, n: number): number {
  const v = Math.max(0, Math.min(OVAL_FIELD_MAX[field], round2(n)));
  return v === 0 ? 0 : v;
}

/** Texto do campo → valor; texto que não é número e campo vazio valem 0. Aceita vírgula decimal. */
export function parseOvalField(field: OvalField, text: string): number {
  const s = text.trim().replace(',', '.');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return 0;
  return ovalFieldValue(field, Number(s));
}

/** O texto do campo: duas casas. */
export function formatOvalField(v: number): string {
  return (v === 0 ? 0 : v).toFixed(2);
}

export function setOvalField(o: OvalOptions, field: OvalField, value: number): OvalOptions {
  return { ...o, [field]: ovalFieldValue(field, value) };
}

export function setOvalClosePath(o: OvalOptions, closePath: boolean): OvalOptions {
  return { ...o, closePath };
}

/** Reset: 0, 0, 0 e Close path marcada. */
export function resetOvalOptions(): OvalOptions {
  return { ...DEFAULT_OVAL_OPTIONS };
}

/** Largura útil do trilho dos sliders, em px (360° ≈ 106 px). */
export const OVAL_SLIDER_PX = 106;

/** Pixel do trilho (cortado em 0..106) → valor do campo: px × máximo / 106, duas casas. */
export function ovalSliderValue(field: OvalField, px: number): number {
  const p = Math.max(0, Math.min(OVAL_SLIDER_PX, px));
  return ovalFieldValue(field, (p * OVAL_FIELD_MAX[field]) / OVAL_SLIDER_PX);
}

/** Onde fica o polegar: round(valor / máximo × 106). */
export function ovalSliderPx(o: OvalOptions, field: OvalField): number {
  return Math.round((o[field] / OVAL_FIELD_MAX[field]) * OVAL_SLIDER_PX);
}

/** O vão do arco em graus: (End − Start) módulo 360, com 0 virando 360 (a volta inteira a partir do Start). */
export function ovalSpan(o: OvalOptions): number {
  const d = round2((((o.endAngle - o.startAngle) % 360) + 360) % 360);
  return d === 0 || d === 360 ? 360 : d;
}

/** n = ⌈vão / 45°⌉ quadráticas iguais (1 a 8). */
export function ovalPieceCount(spanDeg: number): number {
  return Math.max(1, Math.min(8, Math.ceil(spanDeg / 45 - 1e-9)));
}

/** Volta inteira a partir de 0° sem buraco: a oval de sempre (o Close path não importa). */
export function isPlainOval(o: OvalOptions): boolean {
  return o.startAngle === 0 && ovalSpan(o) === 360 && o.innerRadius === 0;
}

const RAD = Math.PI / 180;
/** cos e sen a 3 casas: a generalização do 0,707 do ovalShape (conferido contra as cenas de API). */
const r3 = (x: number): number => Math.round(x * 1000) / 1000;

/**
 * A forma da ferramenta Oval com as opções. `rect` em pixels do palco. O ângulo é o paramétrico da elipse
 * (0° na ponta direita, crescendo no sentido horário da tela); o arco do Start ao End sai em ⌈vão / 45°⌉ pedaços iguais, uma
 * quadrática cada, com o controle no cruzamento das tangentes; pontas com cos e sen a 3 casas, tudo em twips com meio twip para
 * baixo. Sentido horário com o preenchimento à direita (anel: o laço de dentro também horário, preenchimento à esquerda).
 * Close path desligado: só os arcos, com o traço e sem preenchimento (sem traço, null). Fatia de 180° sem buraco: uma reta só
 * do End ao Start. Volta inteira a partir de 0° sem buraco: o `ovalShape`. Não aplica Shift, Alt nem limite de tamanho.
 */
export function ovalArcShape(rect: Rect, o: OvalOptions, fill: Fill | null, stroke: Stroke | null): Shape | null {
  if (isPlainOval(o)) return ovalShape(rect, fill, stroke);
  const span = ovalSpan(o);
  const full = span === 360;
  const open = !full && !o.closePath;
  if (open && !stroke) return null;
  const hole = o.innerRadius > 0;
  const cx = rect.left + rect.right;
  const cy = rect.top + rect.bottom;
  const a = Math.abs(rect.right - rect.left) * 10;
  const b = Math.abs(rect.bottom - rect.top) * 10;
  const n = ovalPieceCount(span);
  const step = span / n;
  const snap = (x: number, y: number): Point => [halfDownTwips(x) / 20, halfDownTwips(y) / 20];
  const ends = (k: number): Point[] =>
    Array.from({ length: n + 1 }, (_, i) => {
      const t = (o.startAngle + (i === n && full ? 0 : i * step)) * RAD;
      return snap(cx * 10 + k * a * r3(Math.cos(t)), cy * 10 + k * b * r3(Math.sin(t)));
    });
  const arcs = (k: number): Segment[] => {
    const p = ends(k);
    const h = (step / 2) * RAD;
    return p.slice(0, n).map((from, i) => {
      const m = (o.startAngle + i * step + step / 2) * RAD;
      return curveSeg(from, snap(cx * 10 + (k * a * Math.cos(m)) / Math.cos(h), cy * 10 + (k * b * Math.sin(m)) / Math.cos(h)), p[i + 1]!);
    });
  };
  const outer = arcs(1);
  const inner = hole ? arcs(o.innerRadius / 100) : [];
  const edges: Edge[] = [];
  const add = (seg: Segment, left: Fill | null, right: Fill | null): void => {
    if (seg.line && samePoint(seg.a, seg.b)) return;
    edges.push({ seg, left, right, stroke });
  };
  if (open) {
    for (const s of [...outer, ...inner]) add(s, null, null);
  } else if (full) {
    for (const s of outer) add(s, null, fill);
    for (const s of inner) add(s, fill, null);
  } else {
    for (const s of outer) add(s, null, fill);
    const first = outer[0]!.a;
    const last = outer[n - 1]!.b;
    if (hole) {
      const inFirst = inner[0]!.a;
      const inLast = inner[n - 1]!.b;
      add(lineSeg(last, inLast), null, fill);
      for (const s of [...inner].reverse()) add(reverse(s), null, fill);
      add(lineSeg(inFirst, first), null, fill);
    } else if (span === 180) {
      add(lineSeg(last, first), null, fill);
    } else {
      const centre = snap(cx * 10, cy * 10);
      add(lineSeg(last, centre), null, fill);
      add(lineSeg(centre, first), null, fill);
    }
  }
  return { edges };
}
