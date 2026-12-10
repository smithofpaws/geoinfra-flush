// Sonda de layout: mede as caixas do DOM marcadas com data-layout e desenha as sobreposições dos
// contornos sobre as medidas do original. Só é instalada com `?layout` na URL; a regra de comparação mora em core/layoutCompare.ts.
import type { ExtraItem, LayoutRow, MeasuredBox, MeasuredFont, PixelBox } from '../core/layoutCompare';

export interface LayoutMeasure {
  readonly boxes: MeasuredBox[];
  readonly extra: ExtraItem[];
  readonly window: { readonly w: number; readonly h: number; readonly dpr: number; readonly titlebar: PixelBox | null };
}
export interface LayoutOverlayInput {
  /** Data URL do medida do original. */
  readonly refPng: string;
  /** Data URL da captura do Flush (1612×1023). */
  readonly oursPng: string;
  readonly rows: readonly LayoutRow[];
  readonly origin: readonly [number, number];
  /** Em coordenadas do Flush, com `pad`. */
  readonly crop?: PixelBox;
  readonly pad?: number;
}

// Cores da sobreposição: são do relatório, não da interface.
const REF_COLOR = '#ff00ff'; // doc-color: cores da sonda de layout (ferramenta)
const OURS_COLOR = '#00ffff'; // doc-color: cores da sonda de layout (ferramenta)
const FAIL_COLOR = '#ff0000'; // doc-color: cores da sonda de layout (ferramenta)

const round = (n: number) => Math.round(n);
const rectOf = (r: DOMRect): PixelBox => ({ x: round(r.left), y: round(r.top), w: round(r.width), h: round(r.height) });
/** Fora da área visível de um ancestral que corta (overflow): o que a rolagem esconde não conta para o relatório. */
const clippedAway = (el: Element, r: DOMRect) => {
  for (let a = el.parentElement; a; a = a.parentElement) {
    const style = getComputedStyle(a);
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
    const b = a.getBoundingClientRect();
    if (r.right <= b.left || r.left >= b.right || r.bottom <= b.top || r.top >= b.bottom) return true;
  }
  return false;
};
const visible = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && (el as HTMLElement).checkVisibility?.() !== false && !clippedAway(el, r);
};
const ownText = (el: Element) =>
  [...el.childNodes]
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => n.textContent ?? '')
    .join('')
    .trim();

/** Caixa dos glifos do texto próprio do elemento: a linha pelo Range, a base pela métrica da fonte computada. */
function glyphBox(el: Element): { glyph: PixelBox; font: MeasuredFont } | undefined {
  // O texto próprio e o da unidade fora do sublinhado ("fps" em "24.0fps", HotText) contam como um texto só.
  const textNodes = [...el.childNodes]
    .flatMap((n) => (n instanceof Element && n.classList.contains('hot-text-unit') ? [...n.childNodes] : [n]))
    .filter((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '');
  if (textNodes.length === 0) return undefined;
  const range = document.createRange();
  range.setStartBefore(textNodes[0]!);
  range.setEndAfter(textNodes[textNodes.length - 1]!);
  const line = range.getBoundingClientRect();
  if (line.width === 0) return undefined;
  const style = getComputedStyle(el);
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  let text = textNodes.map((n) => n.textContent ?? '').join('').trim();
  if (style.textTransform === 'uppercase') text = text.toUpperCase();
  if (style.letterSpacing !== 'normal') ctx.letterSpacing = style.letterSpacing;
  const m = ctx.measureText(text);
  const base = line.top + (line.height - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 + m.fontBoundingBoxAscent;
  const left = line.left + Math.max(0, -m.actualBoundingBoxLeft);
  const glyph = {
    x: round(left),
    y: round(base - m.actualBoundingBoxAscent),
    w: round(m.actualBoundingBoxRight + Math.min(0, m.actualBoundingBoxLeft)),
    // O "ink" do original inclui o sublinhado dos valores clicáveis (3 px abaixo da base): com descendente maior que isso ("p" de fps) vale o maior dos dois.
    h: round(m.actualBoundingBoxAscent + Math.max(m.actualBoundingBoxDescent, style.textDecorationLine.includes('underline') ? 3 : 0)),
  };
  return { glyph, font: { family: style.fontFamily, px: parseFloat(style.fontSize), weight: Number(style.fontWeight) } };
}

export async function measureLayout(roots: readonly string[], known: readonly string[], families: readonly string[]): Promise<LayoutMeasure> {
  await document.fonts.ready;
  const knownIds = new Set(known);
  const familyRes = families.map((f) => new RegExp(f));
  const hasId = (id: string) => knownIds.has(id) || familyRes.some((r) => r.test(id));
  const boxes: MeasuredBox[] = [];
  const extra: ExtraItem[] = [];
  const seen = new Set<string>();
  const add = (m: MeasuredBox) => {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    boxes.push(m);
  };
  for (const rootId of roots) {
    // "id!" mede só a caixa do elemento (o grupo cujo painel não é o da frente do print), sem descer aos filhos.
    const shallow = rootId.endsWith('!');
    const rootName = shallow ? rootId.slice(0, -1) : rootId;
    // O root também é achado pelo alias (a aba da frente é `doc.tab.2` e também `doc.tab`).
    const root = document.querySelector(`[data-layout="${CSS.escape(rootName)}"], [data-layout-alias~="${CSS.escape(rootName)}"]`);
    if (!root || !visible(root)) continue;
    for (const el of shallow ? [root] : [root, ...root.querySelectorAll('*')]) {
      const id = el.getAttribute('data-layout');
      // `data-layout-alias="a b"` mede o elemento também com esses ids; só sobra quando nem o id nem os aliases estão no print.
      const aliases = (el.getAttribute('data-layout-alias') ?? '').split(' ').filter(Boolean);
      if (id && visible(el)) {
        add({ id, box: rectOf(el.getBoundingClientRect()), ...(glyphBox(el) ?? {}) });
        for (const alias of aliases) add({ id: alias, box: rectOf(el.getBoundingClientRect()), ...(glyphBox(el) ?? {}) });
        if (!hasId(id) && !aliases.some(hasId)) extra.push({ root: rootId, id, tag: el.tagName.toLowerCase(), ...(ownText(el) ? { text: ownText(el) } : {}), box: rectOf(el.getBoundingClientRect()) });
      }
      // As caixas desenhadas dentro do elemento (relativas a ele); o elemento em si pode não ter id.
      const parts = el.getAttribute('data-layout-parts');
      if (parts && visible(el)) {
        const r = el.getBoundingClientRect();
        for (const p of JSON.parse(parts) as { id: string; x: number; y: number; w: number; h: number }[]) {
          add({ id: p.id, box: { x: round(r.left + p.x), y: round(r.top + p.y), w: p.w, h: p.h } });
        }
      }
      if (!(el instanceof HTMLElement)) continue;
      const r = el.getBoundingClientRect();
      const client = el.getAttribute('data-layout-client');
      if (client) add({ id: client, box: { x: round(r.left + el.clientLeft), y: round(r.top + el.clientTop), w: el.clientWidth, h: el.clientHeight } });
      const vscroll = el.getAttribute('data-layout-vscroll');
      if (vscroll) {
        // A barra vertical vai até a horizontal (que ocupa o canto): a altura é a da área cliente.
        const w = el.offsetWidth - el.clientWidth - el.clientLeft * 2;
        add({ id: vscroll, box: { x: round(r.right - w - el.clientLeft), y: round(r.top + el.clientTop), w, h: el.clientHeight } });
      }
      const hscroll = el.getAttribute('data-layout-hscroll');
      if (hscroll) {
        const h = el.offsetHeight - el.clientHeight - el.clientTop * 2;
        add({ id: hscroll, box: { x: round(r.left + el.clientLeft), y: round(r.bottom - h - el.clientTop), w: el.clientWidth, h } });
      }
    }
    // Controle sem data-layout próprio nem em ancestral (até o root): é do Flush e não do original.
    if (shallow) continue;
    for (const el of root.querySelectorAll('button, input, select, textarea, canvas, [role]')) {
      // Camada que não pega o mouse (o laço e a Pen desenham sobre o palco) não é controle.
      if (!visible(el) || el.closest('[data-layout]') !== root || getComputedStyle(el).pointerEvents === 'none') continue;
      extra.push({ root: rootId, tag: el.tagName.toLowerCase(), ...(ownText(el) ? { text: ownText(el) } : {}), box: rectOf(el.getBoundingClientRect()) });
    }
  }
  const overlay = (navigator as unknown as { windowControlsOverlay?: { getTitlebarAreaRect(): DOMRect } }).windowControlsOverlay;
  const tb = overlay?.getTitlebarAreaRect();
  return { boxes, extra, window: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio, titlebar: tb ? rectOf(tb) : null } };
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('imagem da sobreposição não carregou'));
    img.src = src;
  });

function contour(ctx: CanvasRenderingContext2D, b: PixelBox, color: string, width: number, dx: number, dy: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.strokeRect(b.x - dx + 0.5, b.y - dy + 0.5, Math.max(b.w - 1, 0), Math.max(b.h - 1, 0));
}

export async function drawLayoutOverlay(input: LayoutOverlayInput): Promise<{ ref: string; ours: string; sideBySide: string }> {
  const [refImg, nfImg] = await Promise.all([loadImage(input.refPng), loadImage(input.oursPng)]);
  const pad = input.pad ?? 0;
  const crop = input.crop
    ? { x: input.crop.x - pad, y: input.crop.y - pad, w: input.crop.w + 2 * pad, h: input.crop.h + 2 * pad }
    : { x: 0, y: 0, w: nfImg.width, h: nfImg.height };
  const draw = (img: HTMLImageElement, shiftX: number, shiftY: number) => {
    const canvas = document.createElement('canvas');
    canvas.width = crop.w;
    canvas.height = crop.h;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, crop.x + shiftX, crop.y + shiftY, crop.w, crop.h, 0, 0, crop.w, crop.h);
    for (const row of input.rows) {
      const bad = row.status === 'over' || row.status === 'missing';
      contour(ctx, row.ref, bad ? FAIL_COLOR : REF_COLOR, bad ? 2 : 1, crop.x, crop.y);
      if (row.ours) contour(ctx, row.ours, bad ? FAIL_COLOR : OURS_COLOR, bad ? 2 : 1, crop.x, crop.y);
    }
    return canvas;
  };
  const refCanvas = draw(refImg, input.origin[0], input.origin[1]);
  const ours = draw(nfImg, 0, 0);
  const side = document.createElement('canvas');
  side.width = crop.w * 2 + 8;
  side.height = crop.h;
  const sctx = side.getContext('2d')!;
  sctx.drawImage(refCanvas, 0, 0);
  sctx.drawImage(ours, crop.w + 8, 0);
  return { ref: refCanvas.toDataURL('image/png'), ours: ours.toDataURL('image/png'), sideBySide: side.toDataURL('image/png') };
}

declare global {
  interface Window {
    probeLayout?: { measureLayout: typeof measureLayout; drawLayoutOverlay: typeof drawLayoutOverlay };
  }
}

/** Põe { measureLayout, drawLayoutOverlay } em window.probeLayout (só com ?layout na URL). */
export function installLayoutProbe(): void {
  if (!new URLSearchParams(location.search).has('layout')) return;
  window.probeLayout = { measureLayout, drawLayoutOverlay };
}
