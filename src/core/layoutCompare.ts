// Comparação do layout do Flush com as caixas como o original.
// Puro: recebe as caixas medidas no DOM e devolve o relatório; quem mede é o renderer (layoutProbe.ts) e quem
// lê os arquivos é o processo principal ou o teste. Precedente: refCompare.ts.

/** Caixa em pixels (CSS do Flush ou da janela do original): canto de cima à esquerda, largura e altura. */
export interface PixelBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export type LayoutMethod = 'hwnd' | 'ink' | 'box';
/** Uma caixa<print>.boxes.json. */
export interface ReferenceBox extends PixelBox {
  readonly id: string;
  readonly kind: string;
  readonly method: LayoutMethod;
  readonly text?: string;
}
export type LayoutEdge = 'left' | 'top' | 'right' | 'bottom';
export type TextAnchor = 'left' | 'right' | 'center';
/** Como a caixa é comparada: as quatro bordas, só o centro (ícones) ou texto (topo, base e a borda de alinhamento). */
export type LayoutRule = { readonly kind: 'box' } | { readonly kind: 'center' } | { readonly kind: 'text'; readonly anchor: TextAnchor };
export interface MeasuredFont {
  readonly family: string;
  readonly px: number;
  readonly weight: number;
}
/** O que o probe mediu para um id: a caixa do elemento (ou da parte, da área cliente, da barra de rolagem) e, se houver texto, a dos glifos e a fonte. */
export interface MeasuredBox {
  readonly id: string;
  readonly box: PixelBox;
  readonly glyph?: PixelBox;
  readonly font?: MeasuredFont;
}
/** Algo visível dentro de um root que o original não tem: id que não está no print (fora das famílias) ou controle/texto sem data-layout. */
export interface ExtraItem {
  readonly root: string;
  readonly id?: string;
  readonly tag: string;
  readonly text?: string;
  readonly box: PixelBox;
}
export interface FontRule {
  readonly match: string;
  readonly face: string;
  readonly px: number;
  readonly weight: number;
}
export interface AcceptedDifference {
  readonly id: string;
  readonly reason: string;
  readonly skip?: boolean;
  readonly edges?: readonly LayoutEdge[];
  readonly shift?: readonly [number, number];
  readonly shiftBy?: { readonly id: string; readonly edge: LayoutEdge };
}
export interface LayoutPrint {
  readonly name: string;
  readonly actions: readonly unknown[];
  readonly roots: readonly string[];
}
export interface LayoutEvidence {
  readonly name: string;
  readonly print: string;
  readonly crop?: string;
}
export interface LayoutConfig {
  readonly origin: readonly [number, number];
  readonly window: { readonly w: number; readonly h: number };
  readonly tolerance: number;
  readonly prints: readonly LayoutPrint[];
  /** Regex de ids `ink` medidos como texto além de kind label (os valores do Transform). */
  readonly text: readonly string[];
  /** Regex de ids `ink` de kind button medidos pela caixa (molduras). */
  readonly frames: readonly string[];
  readonly anchors: readonly { readonly match: string; readonly anchor: TextAnchor }[];
  /** A primeira regra que casa vale. */
  readonly fonts: readonly FontRule[];
  /** Regex de ids repetidos que nunca são "sobrando" (régua, células do Swatches). */
  readonly families: readonly string[];
  readonly accepted: readonly AcceptedDifference[];
  readonly evidence: readonly LayoutEvidence[];
}
export type LayoutStatus = 'ok' | 'over' | 'missing' | 'font' | 'accepted';
export interface LayoutRow {
  readonly id: string;
  readonly kind: string;
  readonly method: LayoutMethod;
  readonly area: string;
  readonly rule: LayoutRule;
  /** Já na origem do Flush (e andada pela aceita, se houver). */
  readonly ref: PixelBox;
  /** A caixa usada (glifos no texto). */
  readonly ours: PixelBox | null;
  /** Flush − o original de cada borda comparada. */
  readonly delta: Readonly<Partial<Record<LayoutEdge | 'cx' | 'cy', number>>>;
  readonly worst: number;
  readonly status: LayoutStatus;
  /** Motivo da aceita, fonte esperada × medida. */
  readonly note?: string;
}
export interface LayoutReport {
  readonly print: string;
  readonly rows: readonly LayoutRow[];
  readonly extra: readonly ExtraItem[];
  readonly failures: number;
}

const EDGES: readonly LayoutEdge[] = ['left', 'top', 'right', 'bottom'];
const ANCHORS: readonly TextAnchor[] = ['left', 'right', 'center'];

function fail(message: string): never {
  throw new Error(`layout-compare: ${message}`);
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, what: string): number => (typeof v === 'number' && Number.isFinite(v) ? v : fail(`${what} deve ser número`));
const str = (v: unknown, what: string): string => (typeof v === 'string' && v !== '' ? v : fail(`${what} deve ser texto`));
const list = (v: unknown, what: string): unknown[] => (Array.isArray(v) ? v : fail(`${what} deve ser lista`));
const regexList = (v: unknown, what: string): string[] =>
  list(v, what).map((s, i) => {
    const text = str(s, `${what}[${i}]`);
    try {
      new RegExp(text);
    } catch {
      fail(`${what}[${i}] não é uma expressão regular válida: ${text}`);
    }
    return text;
  });
const pair = (v: unknown, what: string): [number, number] => {
  const l = list(v, what);
  return l.length === 2 ? [num(l[0], what), num(l[1], what)] : fail(`${what} deve ter dois números`);
};
const edgeOf = (v: unknown, what: string): LayoutEdge => (EDGES.includes(v as LayoutEdge) ? (v as LayoutEdge) : fail(`${what} deve ser left, top, right ou bottom`));

/** Valida a forma; lança Error com mensagem clara. */
export function parseLayoutConfig(json: unknown): LayoutConfig {
  if (!isObject(json)) fail('a configuração deve ser um objeto');
  const win = isObject(json.window) ? json.window : fail('window deve ser objeto');
  const names = new Set<string>();
  const prints = list(json.prints, 'prints').map((p, i): LayoutPrint => {
    if (!isObject(p)) fail(`prints[${i}] deve ser objeto`);
    const name = str(p.name, `prints[${i}].name`);
    if (names.has(name)) fail(`print repetido: ${name}`);
    names.add(name);
    return { name, actions: list(p.actions, `prints[${i}].actions`), roots: list(p.roots, `prints[${i}].roots`).map((r, j) => str(r, `prints[${i}].roots[${j}]`)) };
  });
  const accepted = list(json.accepted, 'accepted').map((a, i): AcceptedDifference => {
    if (!isObject(a)) fail(`accepted[${i}] deve ser objeto`);
    const id = str(a.id, `accepted[${i}].id`);
    const reason = typeof a.reason === 'string' && a.reason.trim() !== '' ? a.reason : fail(`accepted[${i}] (${id}) precisa de reason`);
    const out: { -readonly [K in keyof AcceptedDifference]: AcceptedDifference[K] } = { id, reason };
    if (a.skip !== undefined) out.skip = a.skip === true;
    if (a.edges !== undefined) out.edges = list(a.edges, `accepted[${i}].edges`).map((e) => edgeOf(e, `accepted[${i}].edges`));
    if (a.shift !== undefined) out.shift = pair(a.shift, `accepted[${i}].shift`);
    if (a.shiftBy !== undefined) {
      if (!isObject(a.shiftBy)) fail(`accepted[${i}].shiftBy deve ser objeto`);
      out.shiftBy = { id: str(a.shiftBy.id, `accepted[${i}].shiftBy.id`), edge: edgeOf(a.shiftBy.edge, `accepted[${i}].shiftBy.edge`) };
    }
    return out;
  });
  return {
    origin: pair(json.origin, 'origin'),
    window: { w: num(win.w, 'janela.w'), h: num(win.h, 'janela.h') },
    tolerance: num(json.tolerance, 'tolerance'),
    prints,
    text: regexList(json.text, 'text'),
    frames: regexList(json.frames, 'frames'),
    anchors: list(json.anchors, 'anchors').map((a, i) => {
      if (!isObject(a)) fail(`anchors[${i}] deve ser objeto`);
      regexList([a.match], `anchors[${i}].match`);
      const anchor = ANCHORS.includes(a.anchor as TextAnchor) ? (a.anchor as TextAnchor) : fail(`anchors[${i}].anchor inválida`);
      return { match: a.match as string, anchor };
    }),
    fonts: list(json.fonts, 'fonts').map((f, i) => {
      if (!isObject(f)) fail(`fonts[${i}] deve ser objeto`);
      regexList([f.match], `fonts[${i}].match`);
      return { match: f.match as string, face: str(f.face, `fonts[${i}].face`), px: num(f.px, `fonts[${i}].px`), weight: num(f.weight, `fonts[${i}].weight`) };
    }),
    families: regexList(json.families, 'families'),
    accepted,
    evidence: list(json.evidence, 'evidence').map((e, i) => {
      if (!isObject(e)) fail(`evidence[${i}] deve ser objeto`);
      const print = str(e.print, `evidence[${i}].print`);
      if (!names.has(print)) fail(`evidence[${i}] usa o print ${print}, que não existe`);
      return { name: str(e.name, `evidence[${i}].name`), print, ...(e.crop !== undefined ? { crop: str(e.crop, `evidence[${i}].crop`) } : {}) };
    }),
  };
}

/** As caixas de um `<print>.boxes.json` (o objeto com `boxes` ou a própria lista). */
export function parseReferenceBoxes(json: unknown): ReferenceBox[] {
  const raw = isObject(json) ? list(json.boxes, 'boxes') : list(json, 'boxes');
  const seen = new Set<string>();
  return raw.map((b, i) => {
    if (!isObject(b)) fail(`boxes[${i}] deve ser objeto`);
    const id = str(b.id, `boxes[${i}].id`);
    if (seen.has(id)) fail(`id repetido: ${id}`);
    seen.add(id);
    const method = b.method === 'hwnd' || b.method === 'ink' || b.method === 'box' ? b.method : fail(`boxes[${i}] (${id}) com método inválido`);
    return {
      id,
      kind: str(b.kind, `boxes[${i}].kind`),
      method,
      x: num(b.x, `${id}.x`),
      y: num(b.y, `${id}.y`),
      w: num(b.w, `${id}.w`),
      h: num(b.h, `${id}.h`),
      ...(typeof b.text === 'string' ? { text: b.text } : {}),
    };
  });
}

const matches = (patterns: readonly string[], id: string) => patterns.some((p) => new RegExp(p).test(id));

/** Regra de medida da caixa (decisão 10 do Design): ícone só o centro, texto topo/base/borda de alinhamento, o resto as quatro bordas. */
export function layoutRule(ref: ReferenceBox, config: LayoutConfig): LayoutRule {
  const anchor = (): TextAnchor => config.anchors.find((a) => new RegExp(a.match).test(ref.id))?.anchor ?? 'left';
  if (ref.kind === 'icon' && ref.method !== 'hwnd') return { kind: 'center' };
  if (ref.kind === 'button' && ref.method === 'ink') return matches(config.frames, ref.id) ? { kind: 'box' } : { kind: 'center' };
  if (ref.kind === 'label') return ref.method === 'ink' ? { kind: 'text', anchor: anchor() } : { kind: 'box' };
  if (ref.method === 'ink' && matches(config.text, ref.id)) return { kind: 'text', anchor: anchor() };
  return { kind: 'box' };
}

const WINDOW_HEADS = new Set(['window', 'appbar', 'menubar', 'menu', 'timeline', 'doc', 'editbar', 'stageview', 'stage', 'rdock', 'tools']);
const PANEL_PARTS = new Set(['group', 'tabstrip', 'tab', 'menu', 'palette']);
const PANELS = new Set(['color', 'swatches', 'align', 'transform', 'info', 'library']);

/** Separa a janela dos painéis no relatório. */
export function layoutArea(id: string): string {
  const [head = '', second = ''] = id.split('.');
  if (WINDOW_HEADS.has(head)) return 'janela';
  if (head === 'props') return PANEL_PARTS.has(second) ? 'janela' : 'properties';
  if (PANELS.has(head)) return PANEL_PARTS.has(second) ? 'janela' : head;
  return 'outros';
}

/** Caixa do original (janela com moldura) para o Flush (sem moldura). */
export function toOurSpace(box: PixelBox, origin: readonly [number, number]): PixelBox {
  return { x: box.x - origin[0], y: box.y - origin[1], w: box.w, h: box.h };
}

/** A medida com esse id; o rótulo de uma aba (`.label`) é o texto dentro do elemento do id sem o sufixo. */
export function measuredFor(id: string, measured: readonly MeasuredBox[]): MeasuredBox | undefined {
  const direct = measured.find((m) => m.id === id);
  if (direct || !id.endsWith('.label')) return direct;
  const parent = measured.find((m) => m.id === id.slice(0, -'.label'.length));
  return parent?.glyph ? { id, box: parent.glyph, glyph: parent.glyph, ...(parent.font ? { font: parent.font } : {}) } : undefined;
}

export const edgeValue = (b: PixelBox, edge: LayoutEdge | 'cx' | 'cy'): number => {
  switch (edge) {
    case 'left':
      return b.x;
    case 'top':
      return b.y;
    case 'right':
      return b.x + b.w;
    case 'bottom':
      return b.y + b.h;
    case 'cx':
      return b.x + b.w / 2;
    case 'cy':
      return b.y + b.h / 2;
  }
};

const rounded = (n: number) => Math.round(n * 100) / 100;

/** O que uma distância entre duas bordas deve ser (expectGap dos roteiros e2e). */
export interface GapWant {
  /** Distância exata pedida, ±tolerance (padrão 0,5 px). */
  readonly px?: number;
  /** Distância mínima. */
  readonly min?: number;
  readonly tolerance?: number;
}

const fmtPx = (n: number) => String(rounded(n)).replace('.', ',');

/**
 * d = borda `toEdge` de `to` menos borda `fromEdge` de `from` (negativa se as caixas se sobrepõem); null se d atende `want`, senão a mensagem com d e o
 * pedido. Sem px nem min não há o que conferir: também é mensagem, para o roteiro não passar sem medir nada.
 */
export function edgeGapProblem(from: PixelBox, fromEdge: LayoutEdge, to: PixelBox, toEdge: LayoutEdge, want: GapWant): string | null {
  const d = edgeValue(to, toEdge) - edgeValue(from, fromEdge);
  if (want.px === undefined && want.min === undefined) return `distância ${fmtPx(d)} px sem px nem min pedidos`;
  const tolerance = want.tolerance ?? 0.5;
  const asked: string[] = [];
  let ok = true;
  if (want.px !== undefined) {
    asked.push(`${fmtPx(want.px)} ±${fmtPx(tolerance)} px`);
    if (Math.abs(d - want.px) > tolerance) ok = false;
  }
  if (want.min !== undefined) {
    asked.push(`no mínimo ${fmtPx(want.min)} px`);
    if (d < want.min) ok = false;
  }
  return ok ? null : `distância ${fmtPx(d)} px, pedido ${asked.join(' e ')}`;
}
const firstFamily = (family: string) => (family.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '').toLowerCase();

/** Compara as caixas medidas no Flush com as do original de um print. Não muta o que recebe. */
export function compareLayout(
  print: string,
  reference: readonly ReferenceBox[],
  measured: readonly MeasuredBox[],
  extra: readonly ExtraItem[],
  config: LayoutConfig,
): LayoutReport {
  const rows = reference.map((ref): LayoutRow => {
    const accepted = config.accepted.find((a) => a.id === ref.id);
    const rule = layoutRule(ref, config);
    let refBox = toOurSpace(ref, config.origin);
    const base = { id: ref.id, kind: ref.kind, method: ref.method, area: layoutArea(ref.id), rule };
    const found = measuredFor(ref.id, measured);
    if (accepted?.shift) refBox = { ...refBox, x: refBox.x + accepted.shift[0], y: refBox.y + accepted.shift[1] };
    if (accepted?.shiftBy) {
      const other = reference.find((r) => r.id === accepted.shiftBy!.id);
      const otherMeasured = measuredFor(accepted.shiftBy.id, measured);
      const otherBox = otherMeasured?.glyph ?? otherMeasured?.box;
      if (other && otherBox) {
        const d = edgeValue(otherBox, accepted.shiftBy.edge) - edgeValue(toOurSpace(other, config.origin), accepted.shiftBy.edge);
        refBox = accepted.shiftBy.edge === 'left' || accepted.shiftBy.edge === 'right' ? { ...refBox, x: refBox.x + d } : { ...refBox, y: refBox.y + d };
      }
    }
    if (accepted?.skip) return { ...base, ref: refBox, ours: found?.box ?? null, delta: {}, worst: 0, status: 'accepted', note: accepted.reason };
    const box = rule.kind === 'text' ? found?.glyph : found?.box;
    if (!found || !box) return { ...base, ref: refBox, ours: null, delta: {}, worst: Infinity, status: 'missing', ...(accepted ? { note: accepted.reason } : {}) };

    let edges: readonly (LayoutEdge | 'cx' | 'cy')[];
    if (rule.kind === 'center') edges = ['cx', 'cy'];
    else if (rule.kind === 'text') edges = accepted?.edges ?? ['top', 'bottom', rule.anchor === 'center' ? 'cx' : rule.anchor]; // a aceita com edges vale também no texto
    else edges = accepted?.edges ?? EDGES;
    const delta: Partial<Record<LayoutEdge | 'cx' | 'cy', number>> = {};
    let worst = 0;
    for (const e of edges) {
      const d = rounded(edgeValue(box, e) - edgeValue(refBox, e));
      delta[e] = d;
      worst = Math.max(worst, Math.abs(d));
    }
    let status: LayoutStatus = worst > config.tolerance ? 'over' : accepted ? 'accepted' : 'ok';
    let note = accepted?.reason;
    const checksFont = rule.kind === 'text' || (ref.kind === 'label' && ref.method === 'hwnd');
    if (status !== 'over' && checksFont && found.font) {
      const want = config.fonts.find((f) => new RegExp(f.match).test(ref.id));
      if (want && (firstFamily(found.font.family) !== firstFamily(want.face) || found.font.px !== want.px || found.font.weight !== want.weight)) {
        status = 'font';
        note = `esperado ${want.face} ${want.px}px/${want.weight}, medido ${firstFamily(found.font.family)} ${found.font.px}px/${found.font.weight}`;
      }
    }
    return { ...base, ref: refBox, ours: box, delta, worst, status, ...(note ? { note } : {}) };
  });
  const failures = rows.filter((r) => r.status === 'over' || r.status === 'missing' || r.status === 'font').length + extra.length;
  return { print, rows, extra, failures };
}

const count = (rows: readonly LayoutRow[], status: LayoutStatus) => rows.filter((r) => r.status === status).length;
const fmtBox = (b: PixelBox | null) => (b ? `${rounded(b.x)}, ${rounded(b.y)}, ${rounded(b.w)}x${rounded(b.h)}` : '-');
const fmtRule = (r: LayoutRule) => (r.kind === 'text' ? `texto (${r.anchor})` : r.kind === 'center' ? 'centro' : 'caixa');
const fmtDelta = (d: LayoutRow['delta']) =>
  Object.entries(d)
    .map(([k, v]) => `${k} ${v! > 0 ? '+' : ''}${v}`)
    .join(', ') || '-';

/** Relatório em Markdown: resumo por print e área e, por print e área, a tabela de controles com as piores primeiro. */
export function formatLayoutReport(reports: readonly LayoutReport[], config: LayoutConfig): string {
  const out: string[] = ['# Layout: Flush contra o original', '', `Tolerância: ${config.tolerance} px. Origem do original: (${config.origin[0]}, ${config.origin[1]}).`, ''];
  out.push('## Resumo', '', '| print | área | ok | acima de 2 px | faltando | fonte | sobrando | aceitas |', '|---|---|---|---|---|---|---|---|');
  const areasOf = (r: LayoutReport) => [...new Set(r.rows.map((x) => x.area))];
  for (const r of reports) {
    for (const area of areasOf(r)) {
      const rows = r.rows.filter((x) => x.area === area);
      const extra = r.extra.filter((e) => (e.id ? layoutArea(e.id) === area : true)).length;
      out.push(`| ${r.print} | ${area} | ${count(rows, 'ok')} | ${count(rows, 'over')} | ${count(rows, 'missing')} | ${count(rows, 'font')} | ${extra} | ${count(rows, 'accepted')} |`);
    }
  }
  const order: Record<LayoutStatus, number> = { over: 0, missing: 1, font: 2, accepted: 3, ok: 4 };
  for (const r of reports) {
    out.push('', `## ${r.print}`);
    for (const area of areasOf(r)) {
      const rows = r.rows.filter((x) => x.area === area).sort((a, b) => order[a.status] - order[b.status] || b.worst - a.worst);
      out.push('', `### ${r.print} / ${area}`, '', '| id | regra | o original (x, y, w x h) | Flush | Δ | status |', '|---|---|---|---|---|---|');
      for (const row of rows) out.push(`| ${row.id} | ${fmtRule(row.rule)} | ${fmtBox(row.ref)} | ${fmtBox(row.ours)} | ${fmtDelta(row.delta)} | ${row.status}${row.note ? ` (${row.note})` : ''} |`);
    }
    if (r.extra.length > 0) {
      out.push('', `### ${r.print} / sobrando`, '', '| root | id | tag | texto | caixa |', '|---|---|---|---|---|');
      for (const e of r.extra) out.push(`| ${e.root} | ${e.id ?? '-'} | ${e.tag} | ${e.text ?? ''} | ${fmtBox(e.box)} |`);
    }
  }
  return out.join('\n') + '\n';
}
