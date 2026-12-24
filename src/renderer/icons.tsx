// Ícones próprios, desenhados na grade de pixels no tamanho em que aparecem (nenhum recurso gráfico do original é copiado).
import { Fragment, type ReactElement, type ReactNode } from 'react';
import { ICON_PNG_SIZES, logoFile, logoPx, WELCOME_HEADER_FILE } from '../core/appIcon';
import { ICON_FACE_GRADIENT, volumeFor } from '../core/iconVolume';
import type { BrushShape } from '../core/toolOptions';
import type { ToolId } from '../core/tools';
import { hueTokens, ICON_FACE_ID, ICON_HUES, ICON_VOLUME_TOKENS, type IconHue } from '../core/uiIcons';
import { useDevicePixelRatio } from './stagePaintProbe';

/**
 * Ícone de w × h px desenhado a 1:1 na grade: o viewBox é o próprio tamanho, sem suavização (crispEdges), traço de 1 px com ponta quadrada na tinta do texto.
 * Num traço de largura ímpar a coordenada cai no meio do pixel (k + 0,5) e no preenchimento em pixel inteiro: assim cada pixel do ícone é a tinta cheia ou nada.
 */
const px = (w: number, h: number, children: ReactNode): ReactElement => (
  <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="square" strokeLinejoin="miter"
    shapeRendering="crispEdges" aria-hidden="true">
    {children}
  </svg>
);

/** O desenho de 16 px de lado, o tamanho padrão dos ícones. */
const svg = (children: ReactNode): ReactElement => px(16, 16, children);

/**
 * Uma parte de um ícone com volume. Os elementos não levam tinta própria: ela vem da camada em que entram. Os corpos são formas fechadas de contorno de 1 px (têm face e
 * realce); as linhas são traços abertos de qualquer largura inteira; os sólidos são preenchimentos em pixel inteiro na tinta do contorno; o realce são retângulos em pixel
 * inteiro dentro do corpo, do lado da luz. O matiz só aparece nos contextos em cor (o CSS troca as tintas dos tokens do matiz).
 * `pale` (só no liso): o miolo do corpo é o claro do realce e não o cinza do liso, o elemento branco do original; não combina com `hue`.
 */
interface VolumePart {
  readonly hue?: IconHue;
  readonly body?: ReactNode;
  readonly lines?: ReactNode;
  readonly solid?: ReactNode;
  readonly light?: ReactNode;
  readonly pale?: boolean;
}

const shadowInk = (layer: 'shadow' | 'shadow-soft'): string => `var(${layer === 'shadow' ? ICON_VOLUME_TOKENS.shadow : ICON_VOLUME_TOKENS.shadowSoft})`;
const hueProps = (hue: IconHue | undefined, i: number): Record<string, string | number> => ({ 'data-part': i, ...(hue ? { 'data-hue': hue } : {}) });

/**
 * Ícone sombreado (o acabamento do Tools e dos botões de camada e da Library): a luz vem de cima e da esquerda. Da camada de baixo para a de cima: a sombra (a silhueta
 * deslocada em pixel inteiro, um ou dois passos conforme o tamanho), e por parte a face em degradê, o realce, o contorno na tinta e os sólidos. O volume fica por dentro e
 * por fora do contorno, nunca sobre ele.
 */
const shaded = (w: number, h: number, ...parts: VolumePart[]): ReactElement => {
  const plan = volumeFor(w, h);
  return px(w, h, <>
    {plan.shadows.map((step) => (
      <g key={step.layer} data-volume={step.layer} transform={`translate(${step.dx} ${step.dy})`} fill={shadowInk(step.layer)} stroke={shadowInk(step.layer)}>
        <g>{parts.map((p, i) => <Fragment key={i}>{p.body}</Fragment>)}</g>
        <g stroke="none">{parts.map((p, i) => <Fragment key={i}>{p.solid}</Fragment>)}</g>
        <g fill="none">{parts.map((p, i) => <Fragment key={i}>{p.lines}</Fragment>)}</g>
      </g>
    ))}
    {parts.map((p, i) => (
      <g key={i} {...hueProps(p.hue, i)}>
        {plan.face && p.body && <g data-volume="face" fill={`url(#${ICON_FACE_ID})`} stroke="none">{p.body}</g>}
        {plan.face && p.body && p.light && <g data-volume="light" fill={`var(${ICON_VOLUME_TOKENS.light})`} stroke="none">{p.light}</g>}
        {(p.body || p.lines) && <g data-volume="contour" fill="none">{p.body}{p.lines}</g>}
        {p.solid && <g data-volume="solid" fill="currentColor" stroke="none">{p.solid}</g>}
      </g>
    ))}
  </>);
};

/** Ícone liso de duas cores (o Align, o Onion Skin): face lisa na cor do liso (ou, com `pale`, a do realce), realce e contorno na tinta, sem sombra nem degradê. */
const flat = (w: number, h: number, ...parts: VolumePart[]): ReactElement => px(w, h, <>
  {parts.map((p, i) => (
    <g key={i} {...hueProps(p.hue, i)}>
      {/* A camada do liso fica mesmo sem corpo: é ela que diz que o ícone é liso (sem sombra). */}
      <g data-volume="flat" fill={`var(${p.pale ? ICON_VOLUME_TOKENS.light : ICON_VOLUME_TOKENS.flat})`} stroke="none">{p.body}</g>
      {p.body && p.light && <g data-volume="light" fill={`var(${ICON_VOLUME_TOKENS.light})`} stroke="none">{p.light}</g>}
      {(p.body || p.lines) && <g data-volume="contour" fill="none">{p.body}{p.lines}</g>}
      {p.solid && <g data-volume="solid" fill="currentColor" stroke="none">{p.solid}</g>}
    </g>
  ))}
</>);

/**
 * Os degradês da face, uma vez no documento: o cinza e um por matiz, do canto da luz ao oposto (objectBoundingBox: cada forma ganha o degradê da própria caixa). As paradas
 * leem os tokens, então o tema chega sem redesenhar. O svg não leva display: none (o Chromium pode deixar de pintar degradê de svg escondido): fica sem caixa.
 */
export function IconDefs(): ReactElement {
  const ramp = (id: string, hi: string, lo: string): ReactElement => (
    <linearGradient key={id} id={id} gradientUnits="objectBoundingBox" x1={ICON_FACE_GRADIENT.x1} y1={ICON_FACE_GRADIENT.y1} x2={ICON_FACE_GRADIENT.x2} y2={ICON_FACE_GRADIENT.y2}>
      <stop offset="0" stopColor={`var(${hi})`} />
      <stop offset="1" stopColor={`var(${lo})`} />
    </linearGradient>
  );
  return (
    <svg className="icon-defs" width="0" height="0" aria-hidden="true">
      <defs>
        {ramp(ICON_FACE_ID, ICON_VOLUME_TOKENS.faceHi, ICON_VOLUME_TOKENS.faceLo)}
        {ICON_HUES.map((hue) => ramp(`${ICON_FACE_ID}-${hue}`, hueTokens(hue).hi, hueTokens(hue).lo))}
      </defs>
    </svg>
  );
}

/** Caixa inclusiva [x0, y0, x1, y1], em pixels da figura (o canto de cima à esquerda dela é a origem). */
type FigureBox = readonly [number, number, number, number];
/** O contorno de um elemento (caixa inclusiva) como retângulo de traço de 1 px no meio do pixel, com a figura deslocada em (dx, dy) no svg. */
const outlineRect = ([x0, y0, x1, y1]: FigureBox, dx: number, dy: number): ReactElement => <rect x={x0 + dx + 0.5} y={y0 + dy + 0.5} width={x1 - x0} height={y1 - y0} />;
/** Uma linha de referência da figura: horizontal em `at` de `from` a `to` (`row`) ou vertical (`column`). */
interface Guide { readonly row: boolean; readonly at: number; readonly from: number; readonly to: number }
const row = (at: number, from: number, to: number): Guide => ({ row: true, at, from, to });
const column = (at: number, from: number, to: number): Guide => ({ row: false, at, from, to });
/**
 * Um botão do Distribute: dois elementos de contorno preto, o maior de miolo cinza e o menor de miolo branco, e uma linha de referência por elemento (na borda ou no
 * meio dele). As linhas vêm primeiro: o miolo cobre a que passa por dentro do elemento. `at` é onde o canto da figura cai no svg de 16 px.
 */
const distribute = (at: readonly [number, number], gray: FigureBox, white: FigureBox, guides: readonly Guide[]): ReactElement => {
  const [dx, dy] = at;
  const d = guides.map((g) => (g.row ? `M${g.from + dx + 0.5} ${g.at + dy + 0.5} H${g.to + dx + 0.5}` : `M${g.at + dx + 0.5} ${g.from + dy + 0.5} V${g.to + dy + 0.5}`)).join(' ');
  return flat(16, 16, { lines: <path d={d} /> }, { body: outlineRect(gray, dx, dy) }, { body: outlineRect(white, dx, dy), pale: true });
};

/** Um retângulo cheio em pixel inteiro: x, y, largura e altura, na figura. */
type Block = readonly [number, number, number, number];
/** Os retângulos cheios da figura, com ela deslocada em (dx, dy) no svg (o preenchimento sem traço, só com arestas horizontais e verticais). */
const blocks = (list: readonly Block[], dx: number, dy: number): ReactElement[] => list.map(([x, y, w, h]) => <rect key={`${x},${y}`} x={x + dx} y={y + dy} width={w} height={h} />);
/** As marcas de canto do To stage (figura de 15 x 12 px): cada canto leva dois retângulos que juntos fazem três pixels. */
const STAGE_MARKS: readonly Block[] = [[1, 0, 1, 1], [0, 1, 2, 1], [13, 0, 1, 2], [14, 1, 1, 1], [0, 10, 2, 1], [1, 11, 1, 1], [13, 10, 2, 1], [13, 11, 1, 1]];
/** O Modify Onion Markers (figura de 10 x 10 px): o colchete da esquerda, a metade de cima do da direita e o ponto, e à parte o triângulo de menu no lugar da outra metade. */
const MARKER_BRACKETS: readonly Block[] = [[0, 0, 3, 1], [0, 1, 2, 1], [0, 2, 1, 6], [0, 8, 2, 1], [0, 9, 3, 1], [7, 0, 3, 1], [8, 1, 2, 1], [9, 2, 1, 3], [4, 4, 2, 2]];
const MARKER_MENU: readonly Block[] = [[9, 7, 1, 1], [8, 8, 2, 1], [7, 9, 3, 1]];
/** A íris do olho (6 x 5 px, de cantos cortados) sem o pixel do realce, que aparece pelo buraco: as linhas, relativas ao canto do contorno de 11 x 9 px. */
const EYE_IRIS: readonly Block[] = [[3, 2, 4, 1], [2, 3, 6, 1], [2, 4, 2, 1], [5, 4, 3, 1], [2, 5, 6, 1], [3, 6, 4, 1]];
/** O olho de 11 x 9 px de contorno (amêndoa de cantos a 45°), com (dx, dy) onde o canto do contorno cai no svg: a íris fica entre uma linha de branco em cima e embaixo, uma coluna à esquerda e duas à direita. */
const eyePart = (dx: number, dy: number): VolumePart => ({
  body: <path d={`M${2.5 + dx} ${0.5 + dy} H${8.5 + dx} L${10.5 + dx} ${2.5 + dy} V${6.5 + dy} L${8.5 + dx} ${8.5 + dy} H${2.5 + dx} L${0.5 + dx} ${6.5 + dy} V${2.5 + dy} Z`} />,
  light: <rect x={4 + dx} y={4 + dy} width="1" height="1" />,
  solid: blocks(EYE_IRIS, dx, dy),
});

export const TOOL_ICONS: Record<ToolId, ReactNode> = {
  selection: shaded(16, 16, {
    hue: 'purple',
    body: <path d="M3.5 1.5 L3.5 12.5 L6.5 9.5 L8.5 13.5 L10.5 12.5 L8.5 8.5 L12.5 8.5 Z" />,
    light: <rect x="5" y="4" width="1" height="4" />,
  }),
  subselection: shaded(16, 16, {
    hue: 'purple',
    body: <path d="M3.5 1.5 L3.5 12.5 L6.5 9.5 L8.5 13.5 L10.5 12.5 L8.5 8.5 L12.5 8.5 Z" />,
    solid: <rect x="3" y="1" width="2" height="2" />,
    light: <rect x="5" y="4" width="1" height="4" />,
  }),
  freeTransform: shaded(16, 16,
    {
      hue: 'purple',
      body: <path d="M7.5 6.5 L7.5 13.5 L9.5 11.5 L11.5 13.5 L12.5 12.5 L10.5 10.5 L13.5 10.5 Z" />,
      light: <rect x="9" y="9" width="2" height="1" />,
    },
    { hue: 'red', lines: <rect x="1.5" y="1.5" width="8" height="8" strokeDasharray="1 3" /> },
    { hue: 'orange', solid: <><rect x="1" y="1" width="2" height="2" /><rect x="8" y="1" width="2" height="2" /><rect x="1" y="8" width="2" height="2" /></> },
  ),
  gradientTransform: shaded(16, 16, {
    body: <rect x="1.5" y="1.5" width="10" height="10" />,
    lines: <path d="M1.5 11.5 L11.5 1.5" strokeDasharray="1 3" />,
    solid: <rect x="10" y="10" width="3" height="3" />,
    light: <rect x="3" y="3" width="3" height="1" />,
  }),
  rotate3d: shaded(16, 16, {
    hue: 'cyan',
    body: <><ellipse cx="7.5" cy="7.5" rx="6" ry="3" /><ellipse cx="7.5" cy="7.5" rx="3" ry="6" /></>,
    solid: <rect x="7" y="7" width="2" height="2" />,
    light: <rect x="4" y="6" width="2" height="1" />,
  }),
  translate3d: shaded(16, 16, {
    lines: <>
      <path d="M7.5 7.5 L7.5 1.5 M7.5 7.5 L13.5 7.5 M7.5 7.5 L2.5 11.5" />
      <path d="M5.5 2.5 L7.5 1.5 L8.5 2.5 M11.5 5.5 L13.5 7.5 L11.5 8.5" />
    </>,
  }),
  lasso: shaded(16, 16, {
    hue: 'brown',
    body: <ellipse cx="7.5" cy="5.5" rx="6" ry="4" />,
    lines: <path d="M4.5 8.5 C3 10.5 4 12 5.5 11.5 C6.5 11.1 6 13 4.5 13.5" />,
    light: <rect x="4" y="3" width="3" height="1" />,
  }),
  pen: shaded(16, 16,
    {
      hue: 'blue',
      body: <path d="M7.5 1.5 L11.5 7.5 L10.5 10.5 L4.5 10.5 L3.5 7.5 Z" />,
      light: <rect x="5" y="6" width="1" height="3" />,
    },
    { hue: 'cyan', lines: <path d="M7.5 1.5 L7.5 6.5" />, solid: <rect x="7" y="7" width="2" height="2" /> },
    { hue: 'brown', body: <rect x="4.5" y="10.5" width="6" height="3" /> },
  ),
  addAnchor: shaded(16, 16, {
    body: <path d="M6.5 3.5 L9.5 8.5 L8.5 13.5 L4.5 13.5 L2.5 8.5 Z" />,
    lines: <path d="M11.5 1.5 L11.5 5.5 M9.5 3.5 L13.5 3.5" />,
    light: <rect x="4" y="9" width="1" height="3" />,
  }),
  deleteAnchor: shaded(16, 16, {
    body: <path d="M6.5 3.5 L9.5 8.5 L8.5 13.5 L4.5 13.5 L2.5 8.5 Z" />,
    lines: <path d="M9.5 3.5 L13.5 3.5" />,
    light: <rect x="4" y="9" width="1" height="3" />,
  }),
  convertAnchor: shaded(16, 16, {
    body: <path d="M7.5 1.5 L12.5 7.5 L7.5 13.5 L2.5 7.5 Z" />,
    lines: <path d="M7.5 1.5 L7.5 13.5" />,
    light: <rect x="4" y="7" width="2" height="1" />,
  }),
  text: shaded(16, 16, {
    hue: 'brown',
    body: <path d="M2.5 2.5 L12.5 2.5 L12.5 5.5 L9.5 5.5 L9.5 12.5 L11.5 12.5 L11.5 13.5 L3.5 13.5 L3.5 12.5 L5.5 12.5 L5.5 5.5 L2.5 5.5 Z" />,
    light: <rect x="4" y="4" width="4" height="1" />,
  }),
  line: shaded(16, 16, {
    hue: 'blue',
    body: <path d="M2.5 13.5 L2.5 9.5 L9.5 2.5 L13.5 2.5 L13.5 6.5 L6.5 13.5 Z" />,
    light: <rect x="6" y="7" width="2" height="1" />,
  }),
  rectangle: shaded(16, 16, {
    hue: 'blue',
    body: <rect x="1.5" y="2.5" width="11" height="9" />,
    light: <rect x="3" y="4" width="4" height="1" />,
  }),
  oval: shaded(16, 16, {
    hue: 'blue',
    body: <ellipse cx="7.5" cy="7.5" rx="6" ry="5" />,
    light: <rect x="4" y="4" width="3" height="1" />,
  }),
  rectanglePrimitive: shaded(16, 16, {
    body: <rect x="1.5" y="2.5" width="11" height="9" rx="2" />,
    solid: <><rect x="1" y="2" width="2" height="2" /><rect x="11" y="10" width="2" height="2" /></>,
    light: <rect x="4" y="4" width="4" height="1" />,
  }),
  ovalPrimitive: shaded(16, 16, {
    body: <ellipse cx="7.5" cy="7.5" rx="6" ry="5" />,
    solid: <><rect x="7" y="7" width="2" height="2" /><rect x="12" y="7" width="2" height="2" /></>,
    light: <rect x="4" y="4" width="3" height="1" />,
  }),
  pencil: shaded(16, 16,
    {
      hue: 'orange',
      body: <path d="M4.5 9.5 L10.5 3.5 L12.5 5.5 L6.5 11.5 Z" />,
      light: <rect x="7" y="8" width="1" height="1" />,
    },
    { hue: 'red', body: <path d="M10.5 3.5 L11.5 2.5 L13.5 4.5 L12.5 5.5 Z" /> },
    { hue: 'brown', body: <path d="M4.5 9.5 L6.5 11.5 L2.5 13.5 Z" /> },
  ),
  brush: shaded(16, 16,
    {
      hue: 'purple',
      body: <path d="M7.5 8.5 C5 8.5 4.8 10 4.5 11.5 C4.3 12.8 3.5 13.3 2.5 13.5 C5.5 14 8.4 13 8.5 10.5 Z" />,
      light: <rect x="5" y="10" width="1" height="2" />,
    },
    { hue: 'brown', lines: <path d="M13 2 L9 6" strokeWidth="2" /> },
    { hue: 'cyan', lines: <path d="M9 6 L8 7" strokeWidth="2" /> },
  ),
  sprayBrush: shaded(16, 16, {
    body: <rect x="7.5" y="5.5" width="6" height="8" rx="1" />,
    lines: <path d="M8.5 5.5 L8.5 3.5 L11.5 3.5 L11.5 5.5" />,
    solid: <><rect x="2" y="2" width="1" height="1" /><rect x="4" y="4" width="1" height="1" /><rect x="1" y="5" width="1" height="1" /><rect x="4" y="1" width="1" height="1" /></>,
    light: <rect x="9" y="7" width="1" height="4" />,
  }),
  deco: shaded(16, 16,
    { hue: 'violet', body: <><circle cx="7.5" cy="4.5" r="2" /><circle cx="4.5" cy="7.5" r="2" /><circle cx="10.5" cy="7.5" r="2" /></> },
    { hue: 'orange', lines: <path d="M7.5 9.5 L7.5 13.5" /> },
  ),
  bone: shaded(16, 16, {
    hue: 'blue',
    body: <><circle cx="3.5" cy="11.5" r="2" /><circle cx="11.5" cy="3.5" r="2" /></>,
    lines: <path d="M5 10 L10 5" strokeWidth="2" />,
  }),
  bind: shaded(16, 16, {
    body: <><circle cx="4.5" cy="11.5" r="2" /><rect x="9.5" y="1.5" width="4" height="4" /></>,
    lines: <path d="M5 10 L10 5" strokeWidth="2" />,
  }),
  paintBucket: shaded(16, 16,
    {
      hue: 'cyan',
      body: <path d="M6.5 1.5 L11.5 7.5 L7.5 11.5 L1.5 6.5 Z" />,
      lines: <path d="M1.5 6.5 L11.5 6.5" />,
      light: <rect x="5" y="3" width="1" height="2" />,
    },
    { hue: 'purple', solid: <path d="M12 9 L13 9 L13 11 L14 11 L14 13 L11 13 L11 11 L12 11 Z" /> },
  ),
  inkBottle: shaded(16, 16, {
    hue: 'cyan',
    body: <><path d="M4.5 7.5 L10.5 7.5 L11.5 13.5 L2.5 13.5 Z" /><rect x="5.5" y="3.5" width="4" height="4" /></>,
    lines: <path d="M6.5 3.5 L6.5 1.5 L8.5 1.5 L8.5 3.5" />,
    light: <rect x="5" y="9" width="1" height="3" />,
  }),
  eyedropper: shaded(16, 16,
    { hue: 'cyan', body: <path d="M7.5 4.5 L9.5 6.5 L3.5 12.5 L1.5 13.5 L2.5 11.5 Z" /> },
    { hue: 'blue', body: <path d="M8.5 4.5 L10.5 1.5 L12.5 1.5 L13.5 2.5 L13.5 4.5 L11.5 6.5 Z" /> },
  ),
  eraser: shaded(16, 16, {
    hue: 'red',
    body: <path d="M1.5 9.5 L8.5 3.5 L12.5 7.5 L5.5 13.5 L3.5 13.5 Z" />,
    lines: <path d="M5.5 6.5 L9.5 10.5" />,
    light: <rect x="6" y="5" width="1" height="1" />,
  }),
  hand: shaded(16, 16, {
    hue: 'blue',
    body: <path d="M5.5 8.5 L5.5 3.5 L6.5 2.5 L7.5 3.5 L7.5 2.5 L8.5 1.5 L9.5 2.5 L9.5 3.5 L10.5 3.5 L11.5 4.5 L11.5 10.5 L9.5 13.5 L6.5 13.5 L3.5 10.5 L3.5 8.5 L4.5 7.5 Z" />,
    lines: <path d="M7.5 4.5 L7.5 7.5 M9.5 4.5 L9.5 7.5" />,
    light: <rect x="5" y="9" width="1" height="3" />,
  }),
  zoom: shaded(16, 16,
    { hue: 'cyan', body: <circle cx="6.5" cy="6.5" r="4" />, light: <rect x="4" y="4" width="2" height="1" /> },
    { hue: 'brown', lines: <path d="M10 10 L13 13" strokeWidth="2" /> },
  ),
};

export const Icon = {
  // A janela do envelope de um som: lupas, relógio (Seconds) e tira de quadros (Frames).
  envelopeZoomIn: svg(<><circle cx="6.5" cy="6.5" r="4" /><path d="M9.5 9.5 L13.5 13.5 M4.5 6.5 L8.5 6.5 M6.5 4.5 L6.5 8.5" /></>),
  envelopeZoomOut: svg(<><circle cx="6.5" cy="6.5" r="4" /><path d="M9.5 9.5 L13.5 13.5 M4.5 6.5 L8.5 6.5" /></>),
  envelopeSeconds: svg(<><circle cx="8.5" cy="8.5" r="6" /><path d="M8.5 4.5 L8.5 8.5 L11.5 8.5" /></>),
  envelopeFrames: svg(<><rect x="1.5" y="4.5" width="13" height="8" /><path d="M5.5 4.5 L5.5 12.5 M10.5 4.5 L10.5 12.5" /></>),
  // Os quatro cantos e o cadeado do Rectangle Options (desenhos próprios): o canto é um quarto de círculo entre dois lados.
  cornerTopLeft: svg(<path d="M3.5 14.5 L3.5 7.5 C3.5 5 5 3.5 7.5 3.5 L14.5 3.5" />),
  cornerTopRight: svg(<path d="M2.5 3.5 L9.5 3.5 C12 3.5 13.5 5 13.5 7.5 L13.5 14.5" />),
  cornerBottomLeft: svg(<path d="M3.5 2.5 L3.5 9.5 C3.5 12 5 13.5 7.5 13.5 L14.5 13.5" />),
  cornerBottomRight: svg(<path d="M2.5 13.5 L9.5 13.5 C12 13.5 13.5 12 13.5 9.5 L13.5 2.5" />),
  cornerLocked: svg(<><rect x="1.5" y="5.5" width="8" height="5" rx="3" /><rect x="6.5" y="5.5" width="8" height="5" rx="3" /></>),
  cornerUnlocked: svg(<><rect x="1.5" y="5.5" width="6" height="5" rx="3" /><rect x="8.5" y="5.5" width="6" height="5" rx="3" /></>),
  /** A folha dobrada das linhas da janela New Document (desenho próprio). */
  document: svg(<><path d="M4.5 1.5 H9.5 L12.5 4.5 V14.5 H4.5 Z" /><path d="M9.5 1.5 V4.5 H12.5" /></>),
  strokeColor: shaded(16, 16, {
    body: <><path d="M4.5 9.5 L10.5 3.5 L12.5 5.5 L6.5 11.5 Z" /><path d="M4.5 9.5 L6.5 11.5 L2.5 13.5 Z" /></>,
    light: <rect x="7" y="8" width="1" height="1" />,
  }),
  strokeColor12: shaded(12, 12, { body: <><path d="M3.5 6.5 L7.5 2.5 L9.5 4.5 L5.5 8.5 Z" /><path d="M3.5 6.5 L5.5 8.5 L1.5 9.5 Z" /></> }),
  fillColor: TOOL_ICONS.paintBucket,
  blackWhite: svg(<>
    <rect x="2.5" y="2.5" width="7" height="7" fill="currentColor" />
    <rect x="7.5" y="7.5" width="7" height="7" fill="var(--icon-paper)" stroke="currentColor" />
  </>),
  fillColor12: shaded(12, 12, { body: <path d="M5.5 1.5 L9.5 5.5 L5.5 9.5 L1.5 5.5 Z" />, lines: <path d="M1.5 5.5 L9.5 5.5" /> }),
  blackWhite12: px(12, 12, <>
    <rect x="1.5" y="1.5" width="5" height="5" fill="currentColor" />
    <rect x="5.5" y="5.5" width="5" height="5" fill="var(--icon-paper)" stroke="currentColor" />
  </>),
  noColor: svg(<><rect x="2.5" y="2.5" width="11" height="11" fill="var(--no-color-bg)" stroke="var(--no-color-edge)" /><path d="M4 12 L12 4" stroke="var(--no-color-slash)" strokeWidth="2" /></>),
  noColor12: px(12, 12, <><rect x="1.5" y="1.5" width="8" height="8" fill="var(--no-color-bg)" stroke="var(--no-color-edge)" /><path d="M3 8 L8 3" stroke="var(--no-color-slash)" strokeWidth="2" /></>),
  // O cursor dos sliders (desenho próprio): um rubi de 9 x 15 px, quadrado com ponta em cima e embaixo; miolo e contorno por token, e o mouse em cima, o arraste e o desabilitado trocam a cor pelo CSS.
  sliderRuby: px(9, 15, <path d="M4.5 0.5 L8.5 3.5 L8.5 11.5 L4.5 14.5 L0.5 11.5 L0.5 3.5 Z" fill="var(--slider-ruby)" stroke="var(--slider-ruby-edge)" />),
  // O botão do painel Info: grade 2 x 2 com uma cruz no quadradinho de cima à esquerda (registro) ou um círculo no de baixo à direita (ponto de transformação).
  infoRegistration: px(16, 14, <>
    <rect x="2.5" y="2.5" width="11" height="9" />
    <path d="M8.5 2.5 V11.5 M2.5 7.5 H13.5" strokeDasharray="1 3" />
    <path d="M3.5 4.5 H6.5 M5.5 3.5 V6.5" />
  </>),
  infoPivot: px(16, 14, <>
    <rect x="2.5" y="2.5" width="11" height="9" />
    <path d="M8.5 2.5 V11.5 M2.5 7.5 H13.5" strokeDasharray="1 3" />
    <circle cx="10.5" cy="9.5" r="2" />
  </>),
  swap: shaded(16, 16, { lines: <path d="M3.5 7.5 L3.5 4.5 L9.5 4.5 M7.5 2.5 L9.5 4.5 L7.5 6.5 M12.5 8.5 L12.5 11.5 L6.5 11.5 M8.5 9.5 L6.5 11.5 L8.5 13.5" /> }),
  swap12: shaded(12, 12, { lines: <path d="M2.5 5.5 L2.5 3.5 L7.5 3.5 M5.5 1.5 L7.5 3.5 L5.5 4.5 M9.5 6.5 L9.5 8.5 L4.5 8.5 M6.5 7.5 L4.5 8.5 L6.5 10.5" /> }),
  snap: shaded(16, 16, {
    body: <path d="M2.5 1.5 L6.5 1.5 L6.5 9.5 L8.5 9.5 L8.5 1.5 L12.5 1.5 L12.5 10.5 L10.5 13.5 L4.5 13.5 L2.5 10.5 Z" />,
    lines: <path d="M2.5 4.5 L6.5 4.5 M8.5 4.5 L12.5 4.5" />,
    light: <rect x="4" y="6" width="1" height="5" />,
  }),
  // O olho (desenho próprio): um oval achatado de pontas a 45°, com a íris e a pupila numa peça cheia só, alta e meio pixel à esquerda do centro, e um pixel de realce nela.
  eye: shaded(16, 16, eyePart(2, 3)),
  eye12: shaded(12, 12, eyePart(0, 1)),
  eye10: shaded(10, 10, {
    body: <path d="M2.5 0.5 H6.5 L8.5 2.5 V5.5 L6.5 7.5 H2.5 L0.5 5.5 V2.5 Z" />,
    light: <rect x="3" y="3" width="1" height="1" />,
    solid: blocks([[3, 2, 2, 1], [2, 3, 1, 1], [4, 3, 2, 1], [2, 4, 4, 1], [3, 5, 2, 1]], 0, 0),
  }),
  lock: shaded(16, 16, {
    body: <rect x="2.5" y="6.5" width="9" height="7" />,
    lines: <path d="M4.5 6.5 L4.5 4.5 C4.5 1.5 9.5 1.5 9.5 4.5 L9.5 6.5" />,
    solid: <rect x="6" y="9" width="2" height="2" />,
    light: <rect x="4" y="8" width="2" height="1" />,
  }),
  lock12: shaded(12, 12, {
    body: <rect x="1.5" y="4.5" width="7" height="5" />,
    lines: <path d="M3.5 4.5 L3.5 3.5 C3.5 1.25 6.5 1.25 6.5 3.5 L6.5 4.5" />,
    solid: <rect x="4" y="6" width="2" height="2" />,
  }),
  lock10: shaded(10, 10, {
    body: <rect x="1.5" y="3.5" width="5" height="4" />,
    lines: <path d="M2.5 3.5 L2.5 2.5 C2.5 0.75 5.5 0.75 5.5 2.5 L5.5 3.5" />,
  }),
  // Cadeado aberto (desenho próprio): a alça levantada de um lado, sem tocar no corpo.
  lockOpen: shaded(16, 16, {
    body: <rect x="2.5" y="6.5" width="9" height="7" />,
    lines: <path d="M4.5 6.5 L4.5 4.5 C4.5 1.5 9.5 1.5 9.5 3.5" />,
    solid: <rect x="6" y="9" width="2" height="2" />,
    light: <rect x="4" y="8" width="2" height="1" />,
  }),
  outline: svg(<rect x="3.5" y="3.5" width="9" height="9" />),
  // O botão Custom do Style (um lápis sobre uma linha tracejada).
  strokeCustom: svg(<><path d="M2.5 13.5 L4.5 13.5 M6.5 13.5 L8.5 13.5 M10.5 13.5 L14.5 13.5" /><path d="M4.5 10.5 L4.5 8.5 L10.5 1.5 L13.5 4.5 L6.5 10.5 Z" /></>),
  newLayer: shaded(16, 16, {
    body: <path d="M2.5 1.5 L9.5 1.5 L12.5 4.5 L12.5 12.5 L2.5 12.5 Z" />,
    lines: <path d="M9.5 1.5 L9.5 4.5 L12.5 4.5 M6.5 6.5 L6.5 10.5 M4.5 8.5 L8.5 8.5" />,
    light: <rect x="4" y="3" width="1" height="2" />,
  }),
  newFolder: shaded(16, 16, {
    body: <path d="M1.5 3.5 L5.5 3.5 L6.5 4.5 L13.5 4.5 L13.5 12.5 L1.5 12.5 Z" />,
    light: <rect x="3" y="7" width="5" height="1" />,
  }),
  trash: shaded(16, 16, {
    body: <path d="M3.5 4.5 L11.5 4.5 L10.5 13.5 L4.5 13.5 Z" />,
    lines: <path d="M2.5 3.5 L12.5 3.5 M5.5 3.5 L5.5 1.5 L9.5 1.5 L9.5 3.5 M6.5 6.5 L6.5 11.5 M8.5 6.5 L8.5 11.5" />,
  }),
  centerFrame: flat(16, 16, {
    hue: 'red',
    body: <rect x="6.5" y="1.5" width="3" height="12" />,
    lines: <path d="M1.5 4.5 L1.5 10.5 M13.5 4.5 L13.5 10.5" />,
  }),
  onionSkin: flat(16, 16, {
    hue: 'violet',
    body: <rect x="5.5" y="5.5" width="8" height="8" />,
    lines: <rect x="1.5" y="1.5" width="8" height="8" />,
    light: <rect x="7" y="7" width="3" height="1" />,
  }),
  onionOutlines: flat(16, 16, { hue: 'violet', lines: <><rect x="1.5" y="1.5" width="8" height="8" /><rect x="5.5" y="5.5" width="8" height="8" /></> }),
  editMultiple: flat(16, 16, {
    hue: 'violet',
    body: <rect x="7.5" y="3.5" width="6" height="8" />,
    lines: <rect x="1.5" y="3.5" width="6" height="8" />,
    light: <rect x="9" y="5" width="1" height="4" />,
  }),
  // Rótulo de quadro: bandeira (Name), "//" (Comment) e âncora (Anchor), desenhos próprios.
  labelName: svg(<><path d="M4.5 14.5 L4.5 2.5" /><path d="M4.5 2.5 L13.5 2.5 L11.5 5.5 L13.5 8.5 L4.5 8.5 Z" fill="currentColor" /></>),
  labelName10: px(10, 10, <><path d="M2.5 9.5 L2.5 1.5" /><path d="M2.5 1.5 L8.5 1.5 L7.5 3.5 L8.5 5.5 L2.5 5.5 Z" fill="currentColor" /></>),
  labelComment: svg(<path d="M6.5 13.5 L10.5 3.5 M10.5 13.5 L14.5 3.5" />),
  labelComment10: px(10, 10, <path d="M4.5 8.5 L6.5 2.5 M6.5 8.5 L9.5 2.5" />),
  // O aviso do Shape Tween quebrado, ao lado do Ease (desenho próprio: triângulo amarelo com a exclamação).
  tweenWarning: svg(<>
    <path d="M8.5 1.5 L15.5 14.5 L1.5 14.5 Z" fill="var(--tween-warning)" stroke="var(--tween-warning-mark)" />
    <path d="M8 6 L8 10" stroke="var(--tween-warning-mark)" strokeWidth="2" />
    <circle cx="8" cy="12" r="1" fill="var(--tween-warning-mark)" stroke="none" />
  </>),
  // O botão Edit... do Custom Ease no Properties (um lápis, desenho próprio).
  editEase: svg(<>
    <path d="M3.5 13.5 L3.5 10.5 L11.5 2.5 L13.5 4.5 L6.5 12.5 Z" />
    <path d="M10.5 3.5 L12.5 6.5 M3.5 13.5 L5.5 12.5" />
  </>),
  labelAnchor: svg(<><circle cx="8.5" cy="3.5" r="2" /><path d="M8.5 5.5 L8.5 14.5 M5.5 7.5 L10.5 7.5 M3.5 10.5 C4 13.5 6.5 14.5 8.5 14.5 C10.5 14.5 13 13.5 13.5 10.5" /></>),
  labelAnchor10: px(10, 10, <><circle cx="5.5" cy="2.5" r="1" /><path d="M5.5 3.5 L5.5 9.5 M3.5 4.5 L6.5 4.5 M2.5 6.5 C2.812 8.375 4.25 9.5 5.5 9.5 C6.75 9.5 8.187 8.375 8.5 6.5" /></>),
  // Modify Onion Markers (desenho próprio): `[ · ]` no matiz violeta e, no canto de baixo à direita, o triângulo de menu na tinta cinza (a parte sem matiz fica preta mesmo no contexto em cor).
  onionMarkers: flat(16, 16, { hue: 'violet', solid: blocks(MARKER_BRACKETS, 3, 3) }, { solid: blocks(MARKER_MENU, 3, 3) }),
  // A tela (um retângulo com a barra de título), desenho próprio.
  screen: svg(<><rect x="2.5" y="3.5" width="12" height="10" /><path d="M2.5 6.5 H14.5" /></>),
  scene: shaded(16, 16,
    {
      hue: 'violet',
      body: <><rect x="1.5" y="5.5" width="11" height="8" /><path d="M1.5 5.5 L3.5 1.5 L13.5 1.5 L11.5 5.5 Z" /></>,
      light: <rect x="3" y="8" width="4" height="1" />,
    },
    { hue: 'yellow', lines: <path d="M5.5 1.5 L3.5 5.5 M9.5 1.5 L7.5 5.5" /> },
  ),
  scene14: px(14, 14, <><rect x="2.5" y="4.5" width="11" height="8" /><path d="M2.5 4.5 L3.5 2.5 L12.5 2.5 L10.5 4.5 M5.5 2.5 L3.5 4.5 M9.5 2.5 L7.5 4.5" /></>),
  // Os três botões do pé do painel Scene (desenhos próprios): uma claquete com +, duas claquetes e uma com x.
  addScene: svg(<><rect x="2.5" y="6.5" width="9" height="8" /><path d="M2.5 6.5 L4.5 3.5 L11.5 3.5 L9.5 6.5" /><path d="M12.5 2.5 L12.5 7.5 M10.5 4.5 L15.5 4.5" /></>),
  addScene10: px(10, 10, <><rect x="1.5" y="4.5" width="6" height="5" /><path d="M1.5 4.5 L2.5 2.5 L7.5 2.5 L5.5 4.5" /><path d="M7.5 1.5 L7.5 4.5 M6.5 2.5 L9.5 2.5" /></>),
  duplicateScene: svg(<><rect x="1.5" y="5.5" width="8" height="8" /><path d="M1.5 5.5 L3.5 2.5 L9.5 2.5 L8.5 5.5" /><rect x="6.5" y="8.5" width="8" height="6" /></>),
  duplicateScene10: px(10, 10, <><rect x="0.5" y="3.5" width="5" height="5" /><path d="M0.5 3.5 L2.5 1.5 L5.5 1.5 L5.5 3.5" /><rect x="4.5" y="5.5" width="5" height="4" /></>),
  deleteScene: svg(<><rect x="2.5" y="6.5" width="9" height="8" /><path d="M2.5 6.5 L4.5 3.5 L11.5 3.5 L9.5 6.5" /><path d="M10.5 2.5 L14.5 6.5 M14.5 2.5 L10.5 6.5" /></>),
  deleteScene10: px(10, 10, <><rect x="1.5" y="4.5" width="6" height="5" /><path d="M1.5 4.5 L2.5 2.5 L7.5 2.5 L5.5 4.5" /><path d="M6.5 1.5 L9.5 4.5 M9.5 1.5 L6.5 4.5" /></>),
  editScene: shaded(16, 16,
    {
      hue: 'violet',
      body: <><rect x="1.5" y="5.5" width="11" height="8" /><path d="M1.5 5.5 L3.5 1.5 L13.5 1.5 L11.5 5.5 Z" /></>,
      lines: <path d="M5.5 8.5 L7.5 10.5 L9.5 8.5" />,
    },
    { hue: 'yellow', lines: <path d="M5.5 1.5 L3.5 5.5 M9.5 1.5 L7.5 5.5" /> },
  ),
  editScene10: px(10, 10, <><rect x="1.5" y="3.5" width="8" height="6" /><path d="M1.5 3.5 L2.5 1.5 L9.5 1.5 L7.5 3.5" /><path d="M4.5 5.5 L5.5 7.5 L6.5 5.5" /></>),
  editSymbols: shaded(16, 16,
    { hue: 'yellow', body: <rect x="7.5" y="7.5" width="6" height="6" />, light: <rect x="9" y="9" width="2" height="1" /> },
    { hue: 'orange', body: <circle cx="4.5" cy="4.5" r="3" /> },
    { hue: 'green', body: <path d="M1.5 13.5 L4.5 8.5 L7.5 13.5 Z" /> },
  ),
  close: svg(<path d="M4.5 4.5 L11.5 11.5 M11.5 4.5 L4.5 11.5" />),
  close8: px(8, 8, <path d="M1.5 1.5 L6.5 6.5 M6.5 1.5 L1.5 6.5" />),
  close10: px(10, 10, <path d="M1.5 1.5 L8.5 8.5 M8.5 1.5 L1.5 8.5" />),
  color: svg(<><circle cx="6" cy="6" r="4" fill="var(--icon-red)" stroke="none" /><circle cx="10" cy="6" r="4" fill="var(--icon-green)" stroke="none" /><circle cx="8" cy="10" r="4" fill="var(--icon-blue)" stroke="none" /></>),
  swatches: svg(<><rect x="2" y="2" width="5" height="5" fill="var(--icon-red)" stroke="none" /><rect x="9" y="2" width="5" height="5" fill="var(--icon-yellow)" stroke="none" /><rect x="2" y="9" width="5" height="5" fill="var(--icon-green)" stroke="none" /><rect x="9" y="9" width="5" height="5" fill="var(--icon-blue)" stroke="none" /></>),
  align: svg(<><path d="M2.5 2.5 L2.5 14.5" /><rect x="4.5" y="3.5" width="9" height="3" fill="currentColor" /><rect x="4.5" y="9.5" width="6" height="3" fill="currentColor" /></>),
  info: svg(<><circle cx="8.5" cy="8.5" r="6" /><rect x="8" y="5" width="1" height="1" fill="currentColor" stroke="none" /><path d="M8.5 7.5 L8.5 11.5" /></>),
  transform: svg(<><rect x="3.5" y="3.5" width="10" height="10" strokeDasharray="1 3" /><path d="M5.5 11.5 L11.5 5.5 M8.5 5.5 L11.5 5.5 L11.5 8.5" /></>),
  layer: svg(<><path d="M3.5 2.5 L10.5 2.5 L13.5 5.5 L13.5 13.5 L3.5 13.5 Z" /><path d="M10.5 2.5 L10.5 5.5 L13.5 5.5" /></>),
  layer12: px(12, 12, <><path d="M2.5 1.5 L7.5 1.5 L10.5 4.5 L10.5 10.5 L2.5 10.5 Z" /><path d="M7.5 1.5 L7.5 4.5 L10.5 4.5" /></>),
  layer10: px(10, 10, <><path d="M2.5 1.5 L6.5 1.5 L8.5 3.5 L8.5 8.5 L2.5 8.5 Z" /><path d="M6.5 1.5 L6.5 3.5 L8.5 3.5" /></>),
  // A máscara é a folha com um círculo (a janela do corte); a mascarada, a folha com riscas diagonais (o que aparece pela janela).
  maskLayer: svg(<><path d="M3.5 2.5 L10.5 2.5 L13.5 5.5 L13.5 13.5 L3.5 13.5 Z" /><path d="M10.5 2.5 L10.5 5.5 L13.5 5.5" /><circle cx="8.5" cy="9.5" r="2" /></>),
  maskLayer12: px(12, 12, <><path d="M2.5 1.5 L7.5 1.5 L10.5 4.5 L10.5 10.5 L2.5 10.5 Z" /><path d="M7.5 1.5 L7.5 4.5 L10.5 4.5" /><circle cx="6.5" cy="7.5" r="2" /></>),
  maskLayer10: px(10, 10, <><path d="M2.5 1.5 L6.5 1.5 L8.5 3.5 L8.5 8.5 L2.5 8.5 Z" /><path d="M6.5 1.5 L6.5 3.5 L8.5 3.5" /><circle cx="5.5" cy="5.5" r="1" /></>),
  maskedLayer: svg(<><path d="M3.5 2.5 L10.5 2.5 L13.5 5.5 L13.5 13.5 L3.5 13.5 Z" /><path d="M10.5 2.5 L10.5 5.5 L13.5 5.5" /><path d="M5.5 12.5 L10.5 7.5 M5.5 9.5 L8.5 6.5 M8.5 12.5 L11.5 10.5" /></>),
  maskedLayer12: px(12, 12, <><path d="M2.5 1.5 L7.5 1.5 L10.5 4.5 L10.5 10.5 L2.5 10.5 Z" /><path d="M7.5 1.5 L7.5 4.5 L10.5 4.5" /><path d="M4.5 9.5 L7.5 5.5 M4.5 7.5 L6.5 4.5 M6.5 9.5 L8.5 7.5" /></>),
  maskedLayer10: px(10, 10, <><path d="M2.5 1.5 L6.5 1.5 L8.5 3.5 L8.5 8.5 L2.5 8.5 Z" /><path d="M6.5 1.5 L6.5 3.5 L8.5 3.5" /><path d="M3.5 7.5 L6.5 4.5 M3.5 5.5 L5.5 4.5 M5.5 7.5 L7.5 6.5" /></>),
  // A guia é a folha com um esquadro (a régua que guia); a guia de movimento, a folha com uma curva pontilhada (o caminho). A guiada usa o ícone comum.
  guideLayer: svg(<><path d="M3.5 2.5 L10.5 2.5 L13.5 5.5 L13.5 13.5 L3.5 13.5 Z" /><path d="M10.5 2.5 L10.5 5.5 L13.5 5.5" /><path d="M5.5 6.5 L5.5 11.5 L10.5 11.5 Z" /></>),
  guideLayer12: px(12, 12, <><path d="M2.5 1.5 L7.5 1.5 L10.5 4.5 L10.5 10.5 L2.5 10.5 Z" /><path d="M7.5 1.5 L7.5 4.5 L10.5 4.5" /><path d="M4.5 4.5 L4.5 8.5 L7.5 8.5 Z" /></>),
  guideLayer10: px(10, 10, <><path d="M2.5 1.5 L6.5 1.5 L8.5 3.5 L8.5 8.5 L2.5 8.5 Z" /><path d="M6.5 1.5 L6.5 3.5 L8.5 3.5" /><path d="M3.5 4.5 L3.5 7.5 L6.5 7.5 Z" /></>),
  motionGuideLayer: svg(<><path d="M3.5 2.5 L10.5 2.5 L13.5 5.5 L13.5 13.5 L3.5 13.5 Z" /><path d="M10.5 2.5 L10.5 5.5 L13.5 5.5" /><path d="M5.5 11.5 C6.5 6.5 9.5 12.5 11.5 7.5" strokeDasharray="1 3" /></>),
  motionGuideLayer12: px(12, 12, <><path d="M2.5 1.5 L7.5 1.5 L10.5 4.5 L10.5 10.5 L2.5 10.5 Z" /><path d="M7.5 1.5 L7.5 4.5 L10.5 4.5" /><path d="M4.5 8.5 C5.25 4.75 7 9.25 8.5 5.5" strokeDasharray="1 3" /></>),
  motionGuideLayer10: px(10, 10, <><path d="M2.5 1.5 L6.5 1.5 L8.5 3.5 L8.5 8.5 L2.5 8.5 Z" /><path d="M6.5 1.5 L6.5 3.5 L8.5 3.5" /><path d="M3.5 7.5 C4.125 4.375 6.25 7.625 7.5 4.5" strokeDasharray="1 3" /></>),
  // Quadros (desenho próprio): uma fita de quadros com um keyframe (bolinha) e um fim de trecho (caixinha), no ícone do painel Frame do Properties.
  frameStrip: svg(<><rect x="1.5" y="4.5" width="13" height="7" /><path d="M5.5 4.5 L5.5 11.5 M8.5 4.5 L8.5 11.5 M11.5 4.5 L11.5 11.5" /><circle cx="3" cy="10" r="1" fill="currentColor" stroke="none" /><rect x="12" y="6" width="2" height="3" fill="currentColor" stroke="none" /></>),
  editingLayer: svg(<path d="M3.5 13.5 L3.5 10.5 L11.5 2.5 L13.5 4.5 L6.5 12.5 Z" />),
  back: shaded(16, 16, {
    hue: 'blue',
    body: <path d="M1.5 7.5 L6.5 2.5 L6.5 5.5 L12.5 5.5 L12.5 9.5 L6.5 9.5 L6.5 12.5 Z" />,
    light: <rect x="8" y="6" width="3" height="1" />,
  }),
  panelMenu: svg(<path d="M2.5 6.5 L5.5 6.5 L3.5 8.5 Z M7.5 5.5 L14.5 5.5 M7.5 8.5 L14.5 8.5 M7.5 11.5 L14.5 11.5" />),
  // Ícones pequenos da Library (desenhos próprios, no tamanho dos botões do original): fixar o painel, novo painel, novo símbolo, nova pasta, propriedades e lixeira.
  pin: px(14, 11, <path d="M2.5 5.5 H7.5 M7.5 2.5 V9.5 M7.5 3.5 H12.5 V7.5 H7.5" />),
  // O Pin preso (desenho próprio): a mesma tachinha com a cabeça cheia.
  pinned: px(14, 11, <path d="M2.5 5.5 H7.5 M7.5 2.5 V9.5 M7.5 3.5 H12.5 V7.5 H7.5 Z" fill="currentColor" />),
  newPanel: shaded(14, 11, {
    hue: 'violet',
    body: <rect x="0.5" y="0.5" width="11" height="8" />,
    lines: <path d="M0.5 3.5 L11.5 3.5 M3.5 0.5 L3.5 3.5" />,
    light: <rect x="5" y="5" width="3" height="1" />,
  }),
  newSymbol: shaded(10, 11, {
    body: <rect x="0.5" y="0.5" width="7" height="9" />,
    lines: <path d="M3.5 3.5 L3.5 6.5 M2.5 5.5 L5.5 5.5" />,
  }),
  newFolderSmall: shaded(10, 8, { body: <path d="M0.5 0.5 L3.5 0.5 L4.5 1.5 L7.5 1.5 L7.5 6.5 L0.5 6.5 Z" /> }),
  // O Properties (desenho próprio): um disco cheio de cantos a 45° (o miolo do liso por dentro do contorno de tinta) com o "i" vazado em branco: o ponto, uma linha de disco, a haste e o pé.
  properties: px(10, 9, <>
    <path d="M2.5 0.5 H7.5 L9.5 2.5 V6.5 L7.5 8.5 H2.5 L0.5 6.5 V2.5 Z" fill="var(--icon-flat)" />
    <g fill="var(--icon-highlight)" stroke="none">{blocks([[5, 1, 1, 1], [4, 3, 2, 1], [4, 4, 1, 2], [3, 6, 3, 1]], 0, 0)}</g>
  </>),
  // A lixeira pequena do pé da Library (desenho próprio, 8 x 10 px mais a sombra): a alça em arco sobre a boca, a boca vista de cima e o corpo com uma listra preta por dentro e a borda da direita.
  trashSmall: shaded(9, 11,
    { lines: <path d="M2.5 2.5 V0.5 H5.5 V2.5" /> },
    { body: <path d="M1.5 2.5 H6.5 L7.5 3.5 V4.5 L6.5 5.5 H1.5 L0.5 4.5 V3.5 Z" /> },
    { body: <path d="M0.5 5.5 H7.5 V8.5 L6.5 9.5 H1.5 L0.5 8.5 Z" />, lines: <path d="M5.5 6.5 V8.5" />, light: <rect x="2" y="7" width="1" height="1" /> },
  ),
  // O ">>" da faixa de recolher a doca (11x7, desenho próprio; recolher é o »).
  collapseDock: px(11, 7, <path d="M1.5 0.5 L4.5 3.5 L1.5 6.5 M6.5 0.5 L9.5 3.5 L6.5 6.5" />),
  // O « de expandir a doca e o ícone de cada painel na coluna de ícones.
  expandDock: px(11, 7, <path d="M4.5 0.5 L1.5 3.5 L4.5 6.5 M9.5 0.5 L6.5 3.5 L9.5 6.5" />),
  panelSwatches: svg(<><rect x="2.5" y="2.5" width="4" height="4" /><rect x="9.5" y="2.5" width="4" height="4" /><rect x="2.5" y="9.5" width="4" height="4" /><rect x="9.5" y="9.5" width="4" height="4" fill="currentColor" /></>),
  panelColor: svg(<><circle cx="8.5" cy="8.5" r="6" /><path d="M8.5 2.5 L8.5 8.5 L12.5 10.5" /></>),
  panelAlign: svg(<><path d="M2.5 2.5 L2.5 14.5" /><rect x="4.5" y="3.5" width="9" height="3" /><rect x="4.5" y="9.5" width="6" height="3" /></>),
  panelTransform: svg(<><rect x="3.5" y="3.5" width="7" height="7" /><path d="M10.5 14.5 L14.5 14.5 L14.5 10.5 M2.5 5.5 L2.5 2.5 L5.5 2.5" /></>),
  panelInfo: svg(<><circle cx="8.5" cy="8.5" r="6" /><rect x="8" y="5" width="1" height="1" fill="currentColor" stroke="none" /><path d="M8.5 7.5 L8.5 11.5" /></>),
  panelProperties: svg(<><rect x="2.5" y="2.5" width="11" height="11" /><path d="M5.5 6.5 L11.5 6.5 M5.5 8.5 L11.5 8.5 M5.5 11.5 L9.5 11.5" /></>),
  panelLibrary: svg(<><path d="M3.5 2.5 L3.5 13.5 M6.5 2.5 L6.5 13.5" /><path d="M9.5 3.5 L12.5 2.5 L13.5 12.5 L10.5 13.5 Z" /></>),
  // O History (lista de passos com o trilho) e o painel genérico das colunas de ícones (fora do escopo).
  panelHistory: svg(<><path d="M4.5 2.5 L4.5 13.5" /><path d="M6.5 4.5 L13.5 4.5 M6.5 7.5 L13.5 7.5 M6.5 10.5 L11.5 10.5 M6.5 13.5 L12.5 13.5" /></>),
  panelInert: svg(<><rect x="2.5" y="2.5" width="11" height="11" /><path d="M2.5 6.5 L13.5 6.5" /></>),
  // O ícone do painel Find and Replace (desenho próprio): uma lupa sobre duas linhas de texto.
  panelFindReplace: svg(<><circle cx="6.5" cy="6.5" r="3" /><path d="M9 9 L13 13" strokeWidth="2" /><path d="M10.5 3.5 L14.5 3.5 M11.5 5.5 L14.5 5.5" /></>),
  panelTools: svg(<><path d="M3 13 L10 7" strokeWidth="2" /><circle cx="11.5" cy="5.5" r="3" /></>),
  // Os quatro botões do Current set da janela Keyboard Shortcuts (desenhos próprios): Duplicate Set, Rename Set, Export Set as HTML e Delete Set; e os avisos.
  // As duas folhas: a de trás só mostra o que a da frente não cobre (o desenho não leva máscara de cor).
  kshDuplicate: svg(<><path d="M5.5 10.5 L2.5 10.5 L2.5 2.5 L10.5 2.5 L10.5 5.5" /><rect x="5.5" y="5.5" width="8" height="8" /><path d="M9.5 7.5 V11.5 M7.5 9.5 H11.5" /></>),
  kshRename: svg(<><circle cx="8.5" cy="8.5" r="6" /><rect x="8" y="5" width="1" height="1" fill="currentColor" stroke="none" /><path d="M8.5 7.5 L8.5 11.5" /></>),
  kshExport: svg(<><path d="M3.5 2.5 H9.5 L12.5 5.5 V13.5 H3.5 Z" /><path d="M9.5 2.5 V5.5 H12.5" /><path d="M5.5 9.5 H10.5 M8.5 7.5 L10.5 9.5 L8.5 11.5" /></>),
  kshDelete: svg(<><path d="M3.5 4.5 H12.5" /><path d="M6.5 4.5 V3.5 H10.5 V4.5" /><path d="M4.5 4.5 L5.5 13.5 H10.5 L11.5 4.5" /><path d="M7.5 6.5 V11.5 M9.5 6.5 V11.5" /></>),
  // Os cinco botões do perfil da janela Publish Settings (desenhos próprios): Import/Export (setas opostas), New (folha com +), Duplicate (duas folhas),
  // Properties (folha com linhas) e Delete (lixeira). Ficam desabilitados: o programa não tem perfis.
  profileImportExport: svg(<><path d="M2.5 5.5 H12.5 M9.5 2.5 L12.5 5.5 L9.5 8.5" /><path d="M13.5 10.5 H3.5 M6.5 7.5 L3.5 10.5 L6.5 13.5" /></>),
  profileNew: svg(<><path d="M3.5 2.5 H9.5 L12.5 5.5 V13.5 H3.5 Z" /><path d="M9.5 2.5 V5.5 H12.5" /><path d="M6.5 10.5 H10.5 M8.5 8.5 V12.5" /></>),
  profileDuplicate: svg(<><path d="M5.5 10.5 L2.5 10.5 L2.5 2.5 L10.5 2.5 L10.5 5.5" /><rect x="5.5" y="5.5" width="8" height="8" /></>),
  profileProperties: svg(<><path d="M3.5 2.5 H9.5 L12.5 5.5 V13.5 H3.5 Z" /><path d="M9.5 2.5 V5.5 H12.5" /><path d="M5.5 8.5 H10.5 M5.5 10.5 H10.5" /></>),
  profileDelete: svg(<><path d="M3.5 4.5 H12.5" /><path d="M6.5 4.5 V3.5 H10.5 V4.5" /><path d="M4.5 4.5 L5.5 13.5 H10.5 L11.5 4.5" /><path d="M7.5 6.5 V11.5 M9.5 6.5 V11.5" /></>),
  kshWarning: svg(<><path d="M8.5 2.5 L14.5 13.5 H1.5 Z" fill="var(--ksh-warning)" stroke="var(--ksh-warning-edge)" /><path d="M8 6 V10" stroke="var(--ksh-warning-edge)" strokeWidth="2" /><circle cx="8" cy="12" r="1" fill="var(--ksh-warning-edge)" stroke="none" /></>),
  kshWarning14: px(14, 14, <><path d="M7.5 2.5 L12.5 11.5 H1.5 Z" fill="var(--ksh-warning)" stroke="var(--ksh-warning-edge)" /><path d="M7 5 V9" stroke="var(--ksh-warning-edge)" strokeWidth="2" /><circle cx="7" cy="11" r="1" fill="var(--ksh-warning-edge)" stroke="none" /></>),
  kshWarning24: px(24, 24, <><path d="M12.5 3.5 L21.5 20.5 H2.5 Z" fill="var(--ksh-warning)" stroke="var(--ksh-warning-edge)" /><path d="M12 9 V15" stroke="var(--ksh-warning-edge)" strokeWidth="2" /><circle cx="12" cy="18" r="2" fill="var(--ksh-warning-edge)" stroke="none" /></>),
  kshForbidden: svg(<><circle cx="8" cy="8" r="6" stroke="var(--ksh-forbidden)" strokeWidth="2" /><path d="M4 4 L12 12" stroke="var(--ksh-forbidden)" strokeWidth="2" /></>),
  kshForbidden14: px(14, 14, <><circle cx="7" cy="7" r="5" stroke="var(--ksh-forbidden)" strokeWidth="2" /><path d="M4 4 L11 11" stroke="var(--ksh-forbidden)" strokeWidth="2" /></>),
  kshForbidden24: px(24, 24, <><circle cx="12" cy="12" r="9" stroke="var(--ksh-forbidden)" strokeWidth="2" /><path d="M6 6 L18 18" stroke="var(--ksh-forbidden)" strokeWidth="2" /></>),
  search: svg(<><circle cx="6.5" cy="6.5" r="4" /><path d="M10 10 L14 14" strokeWidth="2" /></>),
  search12: px(12, 12, <><circle cx="4.5" cy="4.5" r="3" /><path d="M8 8 L11 11" strokeWidth="2" /></>),
  smooth: shaded(16, 16, { lines: <path d="M1.5 11.5 C4.5 1.5 8.5 13.5 13.5 3.5" /> }),
  straighten: shaded(16, 16, { lines: <path d="M1.5 11.5 L5.5 3.5 L9.5 11.5 L13.5 3.5" /> }),
  // History (desenho próprio): o documento de comando com uma seta dupla em cima, o ícone da linha Fill Transform.
  // Os botões do Properties do texto (desenhos próprios).
  textSelectable: svg(<><path d="M5.5 3.5 L5.5 12.5 L7.5 9.5 L9.5 13.5 L10.5 12.5 L9.5 9.5 L12.5 9.5 Z" fill="currentColor" /></>),
  textHtml: svg(<><path d="M5.5 4.5 L2.5 8.5 L5.5 12.5 M10.5 4.5 L14.5 8.5 L10.5 12.5" /><path d="M9.5 3.5 L6.5 13.5" /></>),
  textBorder: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M5.5 10.5 L7.5 5.5 L9.5 10.5 M5.5 8.5 L8.5 8.5" /></>),
  textSuper: svg(<><path d="M2.5 14.5 L5.5 6.5 L9.5 14.5 M3.5 11.5 L7.5 11.5" /><path d="M10.5 4.5 L13.5 4.5 L10.5 7.5 L13.5 7.5" /></>),
  textSub: svg(<><path d="M2.5 10.5 L5.5 2.5 L9.5 10.5 M3.5 7.5 L7.5 7.5" /><path d="M10.5 11.5 L13.5 11.5 L10.5 14.5 L13.5 14.5" /></>),
  textRotate: svg(<><path d="M12.5 8.5 A5 5 0 1 1 8.5 3.5 M8.5 1.5 L8.5 5.5 L11.5 3.5 Z" /></>),
  alignJustify: svg(<path d="M2.5 4.5 L13.5 4.5 M2.5 7.5 L13.5 7.5 M2.5 10.5 L13.5 10.5 M2.5 13.5 L13.5 13.5" />),
  alignCenterText: svg(<path d="M2.5 4.5 L13.5 4.5 M4.5 7.5 L11.5 7.5 M2.5 10.5 L13.5 10.5 M4.5 13.5 L11.5 13.5" />),
  alignLeftText: svg(<path d="M2.5 4.5 L13.5 4.5 M2.5 7.5 L9.5 7.5 M2.5 10.5 L13.5 10.5 M2.5 13.5 L9.5 13.5" />),
  alignRightText: svg(<path d="M2.5 4.5 L13.5 4.5 M6.5 7.5 L13.5 7.5 M2.5 10.5 L13.5 10.5 M6.5 13.5 L13.5 13.5" />),
  fontSize: svg(<><path d="M3.5 13.5 L7.5 3.5 L11.5 13.5 M4.5 9.5 L9.5 9.5" /><path d="M12.5 5.5 L12.5 11.5 M11.5 6.5 L12.5 5.5 L14.5 6.5" /></>),
  applyFont: svg(<><path d="M2.5 13.5 L5.5 4.5 L9.5 13.5 M3.5 10.5 L7.5 10.5" /><path d="M8.5 13.5 L11.5 7.5 L14.5 13.5 M9.5 11.5 L13.5 11.5" /></>),
  removeItalic: svg(<><path d="M4.5 13.5 L8.5 3.5 L10.5 3.5" /><path d="M2.5 13.5 L13.5 2.5" /></>),
  fillTransform: svg(<><path d="M3.5 2.5 L10.5 2.5 L12.5 4.5 L12.5 14.5 L3.5 14.5 Z" /><path d="M5.5 6.5 L11.5 6.5 M5.5 6.5 L6.5 4.5 M5.5 6.5 L6.5 7.5 M11.5 6.5 L9.5 4.5 M11.5 6.5 L9.5 7.5" /><path d="M5.5 10.5 L10.5 10.5 M5.5 12.5 L8.5 12.5" /></>),
  // History (desenhos próprios): tesoura, duas folhas e prancheta.
  cut: svg(<><circle cx="4.5" cy="12.5" r="2" /><circle cx="11.5" cy="12.5" r="2" /><path d="M5.5 10.5 L11.5 2.5 M10.5 10.5 L5.5 2.5" /></>),
  copy: svg(<><path d="M6.5 11.5 L2.5 11.5 L2.5 2.5 L9.5 2.5 L9.5 5.5" /><rect x="6.5" y="5.5" width="7" height="9" /></>),
  paste: svg(<><rect x="2.5" y="3.5" width="11" height="11" /><rect x="5.5" y="1.5" width="5" height="3" fill="currentColor" /><path d="M5.5 8.5 L11.5 8.5 M5.5 11.5 L9.5 11.5" /></>),
  alignLeft: flat(16, 16, {
    body: <><rect x="3.5" y="2.5" width="9" height="3" /><rect x="3.5" y="8.5" width="6" height="3" /></>,
    lines: <path d="M1.5 1.5 L1.5 13.5" />,
  }),
  alignHCenter: flat(16, 16, {
    body: <><rect x="2.5" y="2.5" width="10" height="3" /><rect x="4.5" y="8.5" width="6" height="3" /></>,
    lines: <path d="M7.5 1.5 L7.5 13.5" />,
  }),
  alignRight: flat(16, 16, {
    body: <><rect x="2.5" y="2.5" width="9" height="3" /><rect x="5.5" y="8.5" width="6" height="3" /></>,
    lines: <path d="M12.5 1.5 L12.5 13.5" />,
  }),
  alignTop: flat(16, 16, {
    body: <><rect x="2.5" y="3.5" width="3" height="9" /><rect x="8.5" y="3.5" width="3" height="6" /></>,
    lines: <path d="M1.5 1.5 L13.5 1.5" />,
  }),
  alignVCenter: flat(16, 16, {
    body: <><rect x="2.5" y="2.5" width="3" height="10" /><rect x="8.5" y="4.5" width="3" height="6" /></>,
    lines: <path d="M1.5 7.5 L13.5 7.5" />,
  }),
  alignBottom: flat(16, 16, {
    body: <><rect x="2.5" y="2.5" width="3" height="9" /><rect x="8.5" y="5.5" width="3" height="6" /></>,
    lines: <path d="M1.5 12.5 L13.5 12.5" />,
  }),
  // Os seis Distribute (desenhos próprios): na vertical o elemento branco e menor fica em cima e o cinza e maior embaixo; na horizontal o cinza fica à esquerda e o
  // branco à direita. A linha de cada elemento corta a borda dele ou o meio (por trás do miolo); a posição no svg é a da figura no botão.
  distributeTop: distribute([0, 1], [3, 7, 12, 11], [4, 0, 11, 4], [row(0, 0, 15), row(7, 0, 15)]),
  distributeVCenter: distribute([0, 2], [3, 7, 12, 11], [4, 0, 11, 4], [row(2, 0, 14), row(9, 0, 14)]),
  distributeBottom: distribute([0, 1], [2, 7, 11, 11], [3, 0, 10, 4], [row(4, 0, 12), row(11, 0, 13)]),
  distributeLeft: distribute([1, 2], [0, 2, 4, 8], [7, 3, 11, 7], [column(0, 0, 10), column(7, 0, 10)]),
  distributeHCenter: distribute([3, 2], [0, 2, 4, 8], [7, 3, 11, 7], [column(2, 0, 10), column(9, 0, 10)]),
  distributeRight: distribute([1, 2], [0, 2, 4, 8], [7, 3, 11, 7], [column(4, 0, 10), column(11, 0, 10)]),
  matchWidth: flat(16, 16, {
    body: <><rect x="1.5" y="2.5" width="11" height="4" /><rect x="1.5" y="8.5" width="11" height="4" /></>,
    light: <><rect x="3" y="4" width="5" height="1" /><rect x="3" y="10" width="5" height="1" /></>,
  }),
  matchHeight: flat(16, 16, {
    body: <><rect x="2.5" y="1.5" width="4" height="11" /><rect x="8.5" y="1.5" width="4" height="11" /></>,
    light: <><rect x="4" y="3" width="1" height="5" /><rect x="10" y="3" width="1" height="5" /></>,
  }),
  matchBoth: flat(16, 16, {
    body: <><rect x="1.5" y="1.5" width="5" height="11" /><rect x="8.5" y="4.5" width="5" height="5" /></>,
    light: <><rect x="3" y="3" width="1" height="5" /><rect x="10" y="6" width="2" height="1" /></>,
  }),
  spaceV: flat(16, 16, {
    body: <><rect x="3.5" y="1.5" width="8" height="4" /><rect x="3.5" y="9.5" width="8" height="4" /></>,
    lines: <path d="M7.5 5.5 L7.5 9.5" />,
    light: <><rect x="5" y="3" width="3" height="1" /><rect x="5" y="11" width="3" height="1" /></>,
  }),
  spaceH: flat(16, 16, {
    body: <><rect x="1.5" y="3.5" width="4" height="8" /><rect x="9.5" y="3.5" width="4" height="8" /></>,
    lines: <path d="M5.5 7.5 L9.5 7.5" />,
    light: <><rect x="3" y="5" width="1" height="3" /><rect x="11" y="5" width="1" height="3" /></>,
  }),
  // To stage (desenho próprio): o palco como um retângulo branco de contorno preto e as quatro marcas de canto por fora, três pixels cada (o vértice encosta no canto em diagonal).
  toStage: flat(16, 16, {
    body: <rect x="3.5" y="3.5" width="10" height="7" />,
    pale: true,
    solid: blocks(STAGE_MARKS, 1, 1),
  }),
  ink: shaded(16, 16, { lines: <path d="M1.5 9.5 C3.5 3.5 5.5 3.5 7.5 8.5 C9.5 13.5 11.5 13.5 13.5 5.5" /> }),
  enlarge: shaded(16, 16, {
    body: <circle cx="5.5" cy="5.5" r="4" />,
    lines: <path d="M8.5 8.5 L13.5 13.5 M3.5 5.5 L7.5 5.5 M5.5 3.5 L5.5 7.5" />,
  }),
  reduce: shaded(16, 16, {
    body: <circle cx="5.5" cy="5.5" r="4" />,
    lines: <path d="M8.5 8.5 L13.5 13.5 M3.5 5.5 L7.5 5.5" />,
  }),
  // Modos da Free Transform (desenhos próprios): o paralelogramo com a seta curva, o quadrado menor dentro do maior com a diagonal, o quadrilátero
  // com os cantos marcados e a forma de arestas curvas com os cantos marcados.
  rotateSkew: shaded(16, 16, {
    body: <path d="M2.5 13.5 L8.5 13.5 L11.5 8.5 L5.5 8.5 Z" />,
    lines: <path d="M7.5 4.5 C9 2.5 12.5 2.8 13.5 5.5 M11.5 4.5 L13.5 5.5 L13.5 3.5" />,
    light: <rect x="6" y="10" width="3" height="1" />,
  }),
  scale: shaded(16, 16, {
    body: <rect x="1.5" y="6.5" width="6" height="6" />,
    lines: <path d="M6.5 8.5 L12.5 1.5 M8.5 1.5 L12.5 1.5 L12.5 5.5" />,
    light: <rect x="3" y="8" width="2" height="1" />,
  }),
  distort: shaded(16, 16, {
    body: <path d="M1.5 3.5 L12.5 1.5 L10.5 12.5 L3.5 11.5 Z" />,
    solid: <><rect x="1" y="3" width="2" height="2" /><rect x="12" y="1" width="2" height="2" /><rect x="10" y="11" width="2" height="2" /><rect x="2" y="10" width="2" height="2" /></>,
    light: <rect x="5" y="4" width="3" height="1" />,
  }),
  envelope: shaded(16, 16, {
    body: <path d="M2.5 2.5 C6.5 4.5 8.5 1 12.5 2.5 C10.5 6.5 14 8.5 12.5 12.5 C8.5 10.5 6.5 14 2.5 12.5 C4.5 8.5 1 6.5 2.5 2.5 Z" />,
    solid: <><rect x="1" y="1" width="2" height="2" /><rect x="11" y="1" width="2" height="2" /><rect x="11" y="11" width="2" height="2" /><rect x="1" y="11" width="2" height="2" /></>,
  }),
  // Global Transform (3D, fora do escopo): um globo com o meridiano e a linha do equador.
  globalTransform: shaded(16, 16, {
    body: <circle cx="7.5" cy="7.5" r="6" />,
    lines: <path d="M1.5 7.5 L13.5 7.5 M7.5 1.5 C4.7 4.3 4.7 9.7 7.5 12.5 C10.3 9.7 10.3 4.3 7.5 1.5" />,
    light: <rect x="4" y="4" width="2" height="1" />,
  }),
  // Brush Mode: o quadrado é a região com traço; a faixa grossa é a pincelada e o que ela cobre muda com o modo (desenhos próprios).
  paintNormal: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M1.5 12.5 L14.5 3.5" strokeWidth="3" /></>),
  paintFills: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M4.5 11.5 L11.5 5.5" strokeWidth="3" /></>),
  paintBehind: svg(<><path d="M1.5 12.5 L3.5 11.5 M12.5 4.5 L14.5 3.5" strokeWidth="3" /><rect x="2.5" y="3.5" width="11" height="9" /></>),
  paintSelection: svg(<><rect x="2.5" y="3.5" width="11" height="9" strokeDasharray="1 3" /><path d="M2.5 3.5 L8.5 3.5 L8.5 12.5 L2.5 12.5 Z" fill="currentColor" /></>),
  paintInside: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M5.5 10.5 L10.5 6.5" strokeWidth="3" /></>),
  // Gap Size: a forma com uma folga na base; quanto maior a folga que o modo fecha, maior ela é. "Don't Close" leva o corte na diagonal.
  gapNone: svg(<><path d="M5.5 13.5 L3.5 13.5 L3.5 3.5 L13.5 3.5 L13.5 13.5 L11.5 13.5" /><path d="M2.5 15.5 L14.5 11.5" /></>),
  gapSmall: svg(<path d="M7.5 13.5 L3.5 13.5 L3.5 3.5 L13.5 3.5 L13.5 13.5 L9.5 13.5" />),
  gapMedium: svg(<path d="M6.5 13.5 L3.5 13.5 L3.5 3.5 L13.5 3.5 L13.5 13.5 L10.5 13.5" />),
  gapLarge: svg(<path d="M5.5 13.5 L3.5 13.5 L3.5 3.5 L13.5 3.5 L13.5 13.5 L11.5 13.5" />),
  lockFill: shaded(16, 16, {
    body: <rect x="2.5" y="6.5" width="9" height="7" />,
    lines: <path d="M4.5 6.5 L4.5 4.5 C4.5 1.5 9.5 1.5 9.5 4.5 L9.5 6.5" />,
    light: <rect x="4" y="8" width="2" height="1" />,
  }),
  // Grupo: a moldura tracejada com dois quadrados dentro (desenho próprio).
  /** O Drawing Object no Properties e na barra de edição: um quadrado com um círculo por cima (desenho próprio). */
  drawingObject: svg(<><rect x="2.5" y="2.5" width="9" height="9" /><circle cx="9.5" cy="9.5" r="4" /></>),
  group: svg(<><rect x="1.5" y="1.5" width="13" height="13" strokeDasharray="1 3" /><rect x="3.5" y="3.5" width="5" height="5" /><rect x="8.5" y="8.5" width="5" height="5" /></>),
  // Símbolos, na lista da Library e no cabeçalho do Properties (desenhos próprios): Graphic é um círculo e um quadrado ligados,
  // Movie Clip é uma claquete, Button é um botão com um clique; o misto (duas instâncias de tipos diferentes) junta os três pontos.
  symbolGraphic: shaded(16, 16,
    { hue: 'violet', body: <rect x="7.5" y="1.5" width="6" height="6" />, light: <rect x="9" y="3" width="2" height="1" /> },
    { hue: 'green', body: <circle cx="5.5" cy="9.5" r="3" /> },
    { hue: 'red', body: <path d="M9.5 13.5 L11.5 9.5 L13.5 13.5 Z" /> },
  ),
  symbolMovieClip: svg(<><rect x="2.5" y="6.5" width="12" height="8" /><path d="M2.5 6.5 L3.5 2.5 L14.5 4.5 L14.5 6.5 M6.5 3.5 L5.5 6.5 M10.5 4.5 L9.5 6.5" /></>),
  symbolButton: svg(<><rect x="1.5" y="5.5" width="12" height="7" rx="2" /><path d="M5.5 8.5 L11.5 8.5" /></>),
  // Hatch (função do Flush): uma moldura cortada por linhas diagonais (desenho próprio).
  symbolHatch: svg(<><rect x="1.5" y="2.5" width="13" height="11" /><path d="M1.5 9.5 L8.5 2.5 M1.5 13.5 L12.5 2.5 M5.5 13.5 L14.5 4.5 M9.5 13.5 L14.5 8.5" /></>),
  // Bitmap e som na Library (desenhos próprios): uma moldura com um sol e uma colina; um alto-falante com duas ondas.
  bitmap: svg(<><rect x="1.5" y="2.5" width="13" height="11" /><circle cx="5.5" cy="6.5" r="1" /><path d="M2.5 12.5 L6.5 8.5 L9.5 11.5 L11.5 9.5 L14.5 12.5" /></>),
  /** O "T" do cabeçalho do Properties de um campo de texto (desenho próprio): a barra de cima e o pé. */
  text: svg(<><path d="M3.5 3.5 L13.5 3.5 M8.5 3.5 L8.5 13.5 M6.5 13.5 L10.5 13.5" /></>),
  /** O item de fonte da Library: um "A" (desenho próprio). */
  font: svg(<><path d="M3.5 13.5 L8.5 2.5 L13.5 13.5 M5.5 9.5 L11.5 9.5" /></>),
  /** O vídeo embutido (desenho próprio): o corpo de uma câmera e a objetiva. */
  video: svg(<><rect x="1.5" y="3.5" width="9" height="9" /><path d="M10.5 6.5 L14.5 4.5 L14.5 11.5 L10.5 9.5" /></>),
  sound: svg(<><path d="M2.5 6.5 L5.5 6.5 L8.5 3.5 L8.5 13.5 L5.5 10.5 L2.5 10.5 Z" /><path d="M10.5 5.5 Q12.5 8 10.5 10.5 M12.5 3.5 Q15.5 8 12.5 12.5" /></>),
  symbolMixed: svg(<><circle cx="4.5" cy="8.5" r="1" fill="currentColor" /><circle cx="8.5" cy="8.5" r="1" fill="currentColor" /><circle cx="12.5" cy="8.5" r="1" fill="currentColor" /></>),
  /** Properties de uma forma solta selecionada ("Shape"): uma região com a borda e o contorno em curva (desenho próprio). */
  shape: svg(<path d="M2.5 11.5 C2 6 5.5 3 9.5 3.5 C13.5 4 14 8 11.5 11.5 C9.5 14 5 14 2.5 11.5 Z" />),
  /** O botão do seletor de cores do sistema no seletor de cor (desabilitado). */
  systemPicker: svg(<><circle cx="8.5" cy="8.5" r="6" /><path d="M8.5 2.5 L8.5 8.5 L12.5 10.5" /></>),
  systemPicker12: px(12, 12, <><circle cx="6.5" cy="6.5" r="5" /><path d="M6.5 1.5 L6.5 6.5 L9.5 7.5" /></>),
  objectDrawing: shaded(16, 16, {
    body: <circle cx="7.5" cy="7.5" r="3" />,
    lines: <rect x="1.5" y="1.5" width="11" height="11" strokeDasharray="1 3" />,
  }),
  // Eraser Mode: o quadrado é a região com traço; a parte cheia é o que o modo apaga.
  eraserNormal: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M5.5 6.5 L11.5 6.5 L11.5 10.5 L5.5 10.5 Z" fill="currentColor" /></>),
  eraserFills: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M5 6 L12 6 L12 11 L5 11 Z" fill="currentColor" stroke="none" /></>),
  eraserLines: svg(<><rect x="2.5" y="3.5" width="11" height="9" strokeDasharray="1 3" /><path d="M5.5 6.5 L11.5 6.5 L11.5 10.5 L5.5 10.5 Z" /></>),
  eraserSelected: svg(<><rect x="2.5" y="3.5" width="5" height="9" fill="currentColor" /><rect x="8.5" y="3.5" width="5" height="9" /></>),
  eraserInside: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M8.5 3.5 L8.5 12.5" /><path d="M4.5 6.5 L7.5 6.5 L7.5 10.5 L4.5 10.5 Z" fill="currentColor" /></>),
  faucet: shaded(16, 16, {
    lines: <><path d="M2.5 4.5 L8.5 4.5 C10.5 4.5 11.5 5.5 11.5 7.5 L11.5 8.5" /><path d="M4.5 4.5 L4.5 2.5 L7.5 2.5 L7.5 4.5" /></>,
    solid: <path d="M11 9 L12 9 L12 10 L13 10 L13 12 L10 12 L10 10 L11 10 Z" />,
  }),
  // Opções do Lasso: varinha (Magic Wand), varinha com engrenagem (Magic Wand Settings) e polígono (Polygon Mode).
  magicWand: shaded(16, 16, { lines: <><path d="M2 13 L8 6" strokeWidth="2" /><path d="M10.5 1.5 L10.5 5.5 M8.5 3.5 L12.5 3.5 M11.5 6.5 L13.5 7.5" /></> }),
  magicWandSettings: shaded(16, 16, {
    body: <circle cx="10.5" cy="9.5" r="2" />,
    lines: <><path d="M1 12 L6 7" strokeWidth="2" /><path d="M6.5 2.5 L6.5 4.5 M5.5 3.5 L7.5 3.5 M10.5 5.5 L10.5 7.5 M10.5 11.5 L10.5 13.5 M6.5 9.5 L8.5 9.5 M12.5 9.5 L13.5 9.5" /></>,
  }),
  // Painel History: o passo de comando de menu (um documento com linhas), o recolher para ícones («), copiar passos, salvar como comando
  // e o × que marca um passo que o Replay não repete (desenhos próprios).
  historyCommand: svg(<><path d="M3.5 2.5 L10.5 2.5 L12.5 4.5 L12.5 14.5 L3.5 14.5 Z" /><path d="M10.5 2.5 L10.5 4.5 L12.5 4.5" /><path d="M5.5 7.5 L10.5 7.5 M5.5 9.5 L10.5 9.5 M5.5 12.5 L8.5 12.5" /></>),
  collapse: svg(<path d="M8.5 4.5 L4.5 8.5 L8.5 12.5 M12.5 4.5 L8.5 8.5 L12.5 12.5" />),
  collapse10: px(10, 10, <path d="M5.5 2.5 L2.5 5.5 L5.5 8.5 M8.5 2.5 L5.5 5.5 L8.5 8.5" />),
  copySteps: svg(<><path d="M3.5 2.5 L8.5 2.5 L8.5 10.5 L3.5 10.5 Z" /><path d="M6.5 5.5 L11.5 5.5 L13.5 7.5 L13.5 14.5 L6.5 14.5 Z" /></>),
  saveCommand: svg(<><path d="M2.5 2.5 L11.5 2.5 L13.5 4.5 L13.5 13.5 L2.5 13.5 Z" /><rect x="5.5" y="2.5" width="5" height="4" /><rect x="4.5" y="8.5" width="7" height="5" /></>),
  noReplay: svg(<path d="M3 3 L13 13 M13 3 L3 13" strokeWidth="2" />),
  noReplay9: px(9, 9, <path d="M1.5 1.5 L7.5 7.5 M7.5 1.5 L1.5 7.5" />),
  // Timeline: a pasta aberta e a fechada, os triângulos de abrir e fechar, o X da camada escondida, o cadeado da linha e o lápis riscado da camada
  // atual travada ou escondida (desenhos próprios).
  folderOpen: svg(<><path d="M1.5 3.5 L6.5 3.5 L7.5 5.5 L12.5 5.5 L12.5 7.5" /><path d="M1.5 3.5 L1.5 12.5 L12.5 12.5 L14.5 7.5 L3.5 7.5 L1.5 12.5" /></>),
  folderOpen12: px(12, 12, <><path d="M1.5 2.5 L4.5 2.5 L5.5 4.5 L9.5 4.5 L9.5 5.5" /><path d="M1.5 2.5 L1.5 9.5 L9.5 9.5 L10.5 5.5 L2.5 5.5 L1.5 9.5" /></>),
  folderOpen10: px(10, 10, <><path d="M0.5 2.5 L4.5 2.5 L4.5 3.5 L7.5 3.5 L7.5 4.5" /><path d="M0.5 2.5 L0.5 7.5 L7.5 7.5 L9.5 4.5 L2.5 4.5 L0.5 7.5" /></>),
  folderClosed: svg(<path d="M1.5 3.5 L6.5 3.5 L7.5 5.5 L14.5 5.5 L14.5 12.5 L1.5 12.5 Z" />),
  folderClosed12: px(12, 12, <path d="M1.5 2.5 L4.5 2.5 L5.5 4.5 L10.5 4.5 L10.5 9.5 L1.5 9.5 Z" />),
  folderClosed10: px(10, 10, <path d="M0.5 2.5 L4.5 2.5 L4.5 3.5 L9.5 3.5 L9.5 7.5 L0.5 7.5 Z" />),
  triangleRight: svg(<path d="M5 3 L12 8 L5 13 Z" fill="currentColor" stroke="none" />),
  triangleDown: svg(<path d="M3 5 L13 5 L8 12 Z" fill="currentColor" stroke="none" />),
  // Os triângulos de abrir e fechar nos tamanhos em que aparecem (escada de pixels inteiros: nenhum pixel de meio-tom, nenhuma borda sobre o centro do pixel).
  triangleRight9: px(9, 9, <path d="M3 1 L4 1 L4 2 L5 2 L5 3 L6 3 L6 4 L7 4 L7 5 L6 5 L6 6 L5 6 L5 7 L4 7 L4 8 L3 8 Z" fill="currentColor" stroke="none" />),
  triangleDown9: px(9, 9, <path d="M1 2 L8 2 L8 3 L7 3 L7 4 L6 4 L6 5 L5 5 L5 6 L4 6 L4 5 L3 5 L3 4 L2 4 L2 3 L1 3 Z" fill="currentColor" stroke="none" />),
  triangleRight10: px(10, 10, <path d="M3 1 L4 1 L4 2 L5 2 L5 3 L6 3 L6 4 L7 4 L7 6 L6 6 L6 7 L5 7 L5 8 L4 8 L4 9 L3 9 Z" fill="currentColor" stroke="none" />),
  triangleDown10: px(10, 10, <path d="M1 3 L9 3 L9 4 L8 4 L8 5 L7 5 L7 6 L6 6 L6 7 L4 7 L4 6 L3 6 L3 5 L2 5 L2 4 L1 4 Z" fill="currentColor" stroke="none" />),
  hiddenLayer: svg(<path d="M4 4 L13 13 M13 4 L4 13" strokeWidth="2" />),
  hiddenLayer12: px(12, 12, <path d="M3 3 L10 10 M10 3 L3 10" strokeWidth="2" />),
  hiddenLayer10: px(10, 10, <path d="M2.5 2.5 L8.5 8.5 M8.5 2.5 L2.5 8.5" />),
  lockedLayer: svg(<><rect x="4" y="8" width="8" height="6" fill="currentColor" stroke="none" /><path d="M5.5 7.5 L5.5 5.5 C5.5 2.8 10.5 2.8 10.5 5.5 L10.5 7.5" /></>),
  lockedLayer12: px(12, 12, <><rect x="3" y="6" width="6" height="5" fill="currentColor" stroke="none" /><path d="M4.5 5.5 L4.5 4.5 C4.5 2.475 7.5 2.475 7.5 4.5 L7.5 5.5" /></>),
  lockedLayer10: px(10, 10, <><rect x="3" y="5" width="5" height="4" fill="currentColor" stroke="none" /><path d="M3.5 4.5 L3.5 3.5 C3.5 1.812 6.5 1.812 6.5 3.5 L6.5 4.5" /></>),
  // A bolinha das colunas de olho e cadeado das linhas (camada visível, camada destrancada): 4x4 de cantos cortados em pixel inteiro, na tinta da coluna (um glifo de texto saía com meio-tom e franja de cor).
  layerDot: px(4, 4, <path d="M1 0 L3 0 L3 1 L4 1 L4 3 L3 3 L3 4 L1 4 L1 3 L0 3 L0 1 L1 1 Z" fill="currentColor" stroke="none" />),
  editingLayerBlocked: svg(<><path d="M3.5 13.5 L3.5 10.5 L11.5 2.5 L13.5 4.5 L6.5 12.5 Z" /><path d="M2 3 L14 15" strokeWidth="2" /></>),
  // Filters: os seis botões da seção, o cadeado de Blur X/Y (corrente ligada e solta) e o X da linha desligada. Desenhos próprios.
  filterAdd: svg(<path d="M8 3 L8 13 M3 8 L13 8" strokeWidth="2" />),
  filterPresets: svg(<><path d="M8.5 2.5 L9.5 6.5 L14.5 6.5 L10.5 9.5 L11.5 13.5 L8.5 11.5 L4.5 13.5 L5.5 9.5 L1.5 6.5 L6.5 6.5 Z" /></>),
  filterClipboard: svg(<><rect x="3.5" y="3.5" width="9" height="11" /><rect x="6.5" y="1.5" width="4" height="3" fill="currentColor" /></>),
  filterEnable: svg(<><path d="M1.5 8.5 C3.7 4.7 12.3 4.7 14.5 8.5 C12.3 12.3 3.7 12.3 1.5 8.5 Z" /><circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" /></>),
  filterReset: svg(<><path d="M3.5 8.5 A5 5 0 1 0 5.5 4.5" /><path d="M2.5 2.5 L5.5 4.5 L2.5 6.5" /></>),
  filterDelete: svg(<><path d="M3.5 4.5 L13.5 4.5" /><path d="M6.5 4.5 L6.5 2.5 L10.5 2.5 L10.5 4.5" /><path d="M4.5 4.5 L4.5 13.5 L11.5 13.5 L11.5 4.5" /></>),
  filterLockLinked: px(8, 30, <><path d="M1.5 1.5 L5.5 1.5 L5.5 28.5 L1.5 28.5" /><circle cx="5" cy="15" r="3" fill="currentColor" stroke="none" /></>),
  filterLockUnlinked: px(8, 30, <><path d="M1.5 1.5 L5.5 1.5 L5.5 12.5" /><path d="M5.5 18.5 L5.5 28.5 L1.5 28.5" /></>),
  filterOffMark: px(10, 10, <path d="M2 2 L9 9 M9 2 L2 9" strokeWidth="2" />),
  polygonMode: shaded(16, 16, {
    body: <path d="M1.5 10.5 L4.5 2.5 L11.5 4.5 L12.5 11.5 Z" />,
    solid: <><rect x="1" y="10" width="2" height="2" /><rect x="4" y="2" width="2" height="2" /><rect x="11" y="4" width="2" height="2" /><rect x="12" y="11" width="2" height="2" /></>,
  }),
  // Os ícones que ficavam como svg soltos nos componentes, no tamanho em que aparecem: a seta dos campos de lista (7x5), o >> das abas (12x7), os triângulos das seções do Properties
  // (aberto 11x7, recolhido 7x11) e a alça do divisor do Swatches (10x5), em degraus de pixel inteiro.
  comboArrow: px(7, 5, <path d="M0 0 L7 0 L7 1 L6 1 L6 2 L5 2 L5 3 L4 3 L4 4 L3 4 L3 3 L2 3 L2 2 L1 2 L1 1 L0 1 Z" fill="currentColor" stroke="none" />),
  tabsMore: px(12, 7, <path d="M2.5 0.5 L5.5 3.5 L2.5 6.5 M7.5 0.5 L10.5 3.5 L7.5 6.5" />),
  sectionOpen: px(11, 7, <path d="M0 0 L11 0 L11 1 L10 1 L10 2 L9 2 L9 3 L8 3 L8 4 L7 4 L7 5 L6 5 L6 6 L5 6 L5 5 L4 5 L4 4 L3 4 L3 3 L2 3 L2 2 L1 2 L1 1 L0 1 Z" fill="currentColor" stroke="none" />),
  sectionClosed: px(7, 11, <path d="M0 0 L1 0 L1 1 L2 1 L2 2 L3 2 L3 3 L4 3 L4 4 L5 4 L5 5 L6 5 L6 6 L5 6 L5 7 L4 7 L4 8 L3 8 L3 9 L2 9 L2 10 L1 10 L1 11 L0 11 Z" fill="currentColor" stroke="none" />),
  // O triângulo do canto dos botões do Tools que guardam um grupo ou um menu (4x4, a metade de baixo à direita): degraus de pixel inteiro, na tinta cheia do botão.
  groupMarker: px(4, 4, <path d="M3 0 L4 0 L4 4 L0 4 L0 3 L1 3 L1 2 L2 2 L2 1 L3 1 Z" fill="currentColor" stroke="none" />),
  // O quadrado cheio de 5 x 5 px que marca o item escolhido nos menus do Tools (um glifo de texto saía com meio-tom).
  flyoutMark: px(5, 5, <rect x="0" y="0" width="5" height="5" fill="currentColor" stroke="none" />),
  splitterGrip: px(10, 5, <path d="M4 0 L6 0 L6 1 L7 1 L7 2 L6 2 L6 3 L7 3 L7 4 L6 4 L6 5 L4 5 L4 4 L3 4 L3 3 L4 3 L4 2 L3 2 L3 1 L4 1 Z" fill="currentColor" stroke="none" />),
  // Os ícones das linhas do painel Info (tamanho, conta-gotas, cursor) e as marcas do painel Transform (setas de largura e altura, corrente, voltar, giro, inclinações, duplicar e remover).
  infoSize: px(16, 16, <path d="M2.5 2.5 H13.5 V13.5 H2.5 Z M2.5 6.5 H13.5" />),
  infoEyedropper: px(16, 16, <path d="M3.5 13.5 L8.5 8.5 M9.5 3.5 L13.5 7.5 M8.5 4.5 L12.5 8.5 L7.5 12.5 L4.5 9.5 Z" />),
  infoCursor: px(16, 16, <path d="M8.5 2.5 V14.5 M2.5 8.5 H14.5" />),
  transformWidth: px(14, 5, <path d="M1.5 2.5 H13.5 M3.5 0.5 L1.5 2.5 L3.5 4.5 M10.5 0.5 L13.5 2.5 L10.5 4.5" />),
  transformHeight: px(5, 14, <path d="M2.5 1.5 V13.5 M0.5 3.5 L2.5 1.5 L4.5 3.5 M0.5 10.5 L2.5 13.5 L4.5 10.5" />),
  transformConstrain: px(14, 13, <path d="M5.5 4.5 H3.5 A3 3 0 0 0 3.5 9.5 H5.5 M9.5 4.5 H10.5 A3 3 0 0 1 10.5 9.5 H9.5 M5.5 6.5 H9.5" />),
  transformReset: px(13, 10, <path d="M2.5 5.5 A4 4 0 1 1 4.5 8.5 M2.5 5.5 V1.5 M2.5 5.5 H5.5" />),
  transformRotate: px(10, 8, <path d="M1.5 4.5 A4 4 0 1 1 3.5 6.5 M1.5 4.5 V1.5 M1.5 4.5 H4.5" />),
  transformSkewH: px(15, 8, <path d="M3.5 7.5 H12.5 L14.5 1.5 H5.5 Z" />),
  transformSkewV: px(8, 15, <path d="M1.5 3.5 L7.5 1.5 V12.5 L1.5 14.5 Z" />),
  transformDuplicate: px(15, 12, <path d="M1.5 1.5 H9.5 V8.5 H1.5 Z M6.5 4.5 H13.5 V10.5 H6.5 Z" />),
  transformRemove: px(10, 10, <path d="M1.5 1.5 L9.5 9.5 M9.5 1.5 L1.5 9.5" />),
};

/** A ponta do Brush no menu Brush Shape e no botão (desenhos próprios): as nove pontas do mesmo tamanho, as diagonais sobem para a direita. */
export function brushShapeIcon(shape: BrushShape): ReactNode {
  switch (shape) {
    case 'round': return svg(<circle cx="8.5" cy="8.5" r="5" fill="currentColor" />);
    case 'tallEllipse': return svg(<ellipse cx="8.5" cy="8.5" rx="3" ry="6" fill="currentColor" />);
    case 'wideEllipse': return svg(<ellipse cx="8.5" cy="8.5" rx="6" ry="3" fill="currentColor" />);
    case 'square': return svg(<rect x="3.5" y="3.5" width="9" height="9" fill="currentColor" />);
    case 'tallRectangle': return svg(<rect x="5.5" y="2.5" width="6" height="11" fill="currentColor" />);
    case 'wideRectangle': return svg(<rect x="2.5" y="5.5" width="11" height="6" fill="currentColor" />);
    case 'steepDiagonal': return svg(<path d="M6 14 L10 3" strokeWidth="2" />);
    case 'diagonal45': return svg(<path d="M3 13 L13 3" strokeWidth="2" />);
    case 'shallowDiagonal': return svg(<path d="M3 10 L14 6" strokeWidth="2" />);
  }
}

/** URL de cada arquivo da cópia do ícone que desenha o logo (flush.svg e png/*.png), pela chave relativa a icone/. */
const LOGO_URLS: Record<string, string> = (() => {
  const found = import.meta.glob('../../icone/{flush.svg,png/*.png}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
  const map: Record<string, string> = {};
  for (const [key, url] of Object.entries(found)) map[key.slice('../../icone/'.length)] = url;
  for (const file of ['flush.svg', ...ICON_PNG_SIZES.map((n) => `png/flush-${n}.png`)]) if (!map[file]) throw new Error(`logo: falta ${file} na cópia do ícone`);
  return map;
})();

/** URL do fundo do cabeçalho da tela inicial (icone/cabecalho/), pelo mesmo glob do logo. */
export const WELCOME_HEADER_URL: string = (() => {
  const found = import.meta.glob('../../icone/cabecalho/*.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
  const url = found[`../../icone/${WELCOME_HEADER_FILE}`];
  if (!url) throw new Error(`cabeçalho: falta ${WELCOME_HEADER_FILE} na cópia do ícone`);
  return url;
})();

/**
 * O logo do programa (barra do aplicativo, About, tela inicial, Properties do documento): a cópia do ícone, o arquivo escolhido
 * por logoFile para o lado em pixels do dispositivo (o devicePixelRatio já soma a escala do Windows e a Interface scale).
 */
export function BrandLogo({ size }: { size: number }): ReactNode {
  const px = logoPx(size, useDevicePixelRatio());
  const file = logoFile(px);
  return <img className="brand-logo" src={LOGO_URLS[file]} width={size} height={size} alt="" aria-hidden="true" draggable={false} data-logo={file} data-logo-px={px} />;
}

/** Botões das barras Main e Controller (desenhos próprios 16x16, nenhum bitmap do original). */
export const TOOLBAR_ICONS: Record<string, ReactNode> = {
  new: svg(<><path d="M3.5 1.5 L9.5 1.5 L12.5 4.5 L12.5 14.5 L3.5 14.5 Z" /><path d="M9.5 1.5 L9.5 4.5 L12.5 4.5" /></>),
  open: svg(<><path d="M1.5 4.5 L5.5 4.5 L7.5 5.5 L13.5 5.5 L13.5 13.5 L1.5 13.5 Z" /><path d="M1.5 13.5 L3.5 8.5 L15.5 8.5 L13.5 13.5" /></>),
  bridge: svg(<><path d="M1.5 12.5 L1.5 8.5 C4 3.5 12 3.5 14.5 8.5 L14.5 12.5" /><path d="M5.5 12.5 L5.5 7.5 M8.5 12.5 L8.5 5.5 M11.5 12.5 L11.5 7.5 M1.5 12.5 L15.5 12.5" /></>),
  save: svg(<><path d="M2.5 2.5 L11.5 2.5 L13.5 4.5 L13.5 13.5 L2.5 13.5 Z" /><path d="M5.5 2.5 L5.5 6.5 L10.5 6.5 L10.5 2.5 M5.5 13.5 L5.5 9.5 L11.5 9.5 L11.5 13.5" /></>),
  print: svg(<><path d="M4.5 6.5 L4.5 2.5 L11.5 2.5 L11.5 6.5" /><rect x="1.5" y="6.5" width="13" height="6" /><path d="M4.5 9.5 L11.5 9.5 L11.5 14.5 L4.5 14.5 Z" /></>),
  cut: svg(<><circle cx="4.5" cy="12.5" r="2" /><circle cx="11.5" cy="12.5" r="2" /><path d="M5.5 10.5 L11.5 2.5 M10.5 10.5 L5.5 2.5" /></>),
  copy: svg(<><rect x="2.5" y="2.5" width="7" height="9" /><rect x="6.5" y="5.5" width="7" height="9" /></>),
  paste: svg(<><path d="M5.5 3.5 L3.5 3.5 L3.5 14.5 L9.5 14.5 M6.5 2.5 L10.5 2.5 L10.5 4.5 L6.5 4.5 Z" /><rect x="8.5" y="6.5" width="6" height="8" /></>),
  undo: svg(<path d="M6.5 3.5 L2.5 6.5 L6.5 10.5 M2.5 6.5 L9.5 6.5 C13 6.5 13.5 9.5 13.5 12.5" />),
  redo: svg(<path d="M10.5 3.5 L13.5 6.5 L10.5 10.5 M13.5 6.5 L7.5 6.5 C4 6.5 2.5 9.5 2.5 12.5" />),
  snap: svg(<><path d="M3.5 2.5 L3.5 9.5 A5 5 0 0 0 13.5 9.5 L13.5 2.5 L10.5 2.5 L10.5 9.5 A2 2 0 0 1 6.5 9.5 L6.5 2.5 Z" /><path d="M3.5 5.5 L6.5 5.5 M10.5 5.5 L13.5 5.5" /></>),
  smooth: svg(<path d="M2.5 11.5 C4.5 3.5 7.5 3.5 8.5 8.5 C9.5 13.5 12.5 13.5 14.5 5.5" />),
  straighten: svg(<><path d="M2.5 12.5 L14.5 4.5" /><path d="M2.5 5.5 C4.5 3.5 6.5 7.5 8.5 5.5" strokeDasharray="1 3" /></>),
  rotateSkew: svg(<><rect x="4.5" y="5.5" width="7" height="7" /><path d="M12.5 3.5 A6 6 0 0 1 14.5 8.5 M14.5 8.5 L12.5 6.5 M14.5 8.5 L15.5 5.5" /></>),
  scale: svg(<><rect x="2.5" y="6.5" width="6" height="6" /><path d="M9.5 7.5 L13.5 2.5 M10.5 2.5 L13.5 2.5 L13.5 6.5" /></>),
  align: svg(<path d="M2.5 2.5 L2.5 14.5 M4.5 4.5 L12.5 4.5 L12.5 7.5 L4.5 7.5 Z M4.5 9.5 L8.5 9.5 L8.5 12.5 L4.5 12.5 Z" />),
  stop: svg(<rect x="4.5" y="4.5" width="8" height="8" fill="currentColor" />),
  first: svg(<path d="M3.5 3.5 L3.5 13.5 M12.5 3.5 L12.5 13.5 L6.5 8.5 Z" fill="currentColor" />),
  back: svg(<path d="M4.5 3.5 L4.5 13.5 M13.5 3.5 L13.5 13.5 L7.5 8.5 Z" fill="currentColor" />),
  play: svg(<path d="M5.5 3.5 L13.5 8.5 L5.5 13.5 Z" fill="currentColor" />),
  forward: svg(<path d="M12.5 3.5 L12.5 13.5 M3.5 3.5 L3.5 13.5 L9.5 8.5 Z" fill="currentColor" />),
  last: svg(<path d="M12.5 3.5 L12.5 13.5 M3.5 3.5 L3.5 13.5 L10.5 8.5 Z" fill="currentColor" />),
};
