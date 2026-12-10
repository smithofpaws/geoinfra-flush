// Ícones próprios, desenhados em SVG 16x16 (nenhum recurso gráfico do original é copiado).
import type { ReactNode } from 'react';
import { ICON_PNG_SIZES, logoFile, logoPx, WELCOME_HEADER_FILE } from '../core/appIcon';
import type { BrushShape } from '../core/toolOptions';
import type { ToolId } from '../core/tools';
import { useDevicePixelRatio } from './stagePaintProbe';

const svg = (children: ReactNode) => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

/** Ícone de tamanho próprio (w x h px, o do botão): o traço de 1 px da Library. */
const small = (w: number, h: number, children: ReactNode) => (
  <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

const ARROW = 'M4 1.8 L4 13 L6.9 10.3 L8.9 14.6 L10.8 13.8 L8.8 9.5 L12.6 9.5 Z';

export const TOOL_ICONS: Record<ToolId, ReactNode> = {
  selection: svg(<path d={ARROW} fill="currentColor" />),
  subselection: svg(<path d={ARROW} />),
  freeTransform: svg(<>
    <rect x="2" y="2" width="9" height="9" strokeDasharray="1.6 1.4" />
    <path d="M9 8.5 L9 15 L10.6 13.4 L11.8 15.6 L12.9 15 L11.8 12.9 L14 12.9 Z" fill="currentColor" stroke="none" />
  </>),
  gradientTransform: svg(<>
    <rect x="2" y="2" width="10" height="10" />
    <path d="M2 12 L12 2" strokeDasharray="1.5 1.5" />
    <circle cx="13" cy="13" r="2" fill="currentColor" stroke="none" />
  </>),
  rotate3d: svg(<>
    <ellipse cx="8" cy="8" rx="6" ry="2.6" />
    <ellipse cx="8" cy="8" rx="2.6" ry="6" />
    <circle cx="8" cy="8" r="1" fill="currentColor" />
  </>),
  translate3d: svg(<>
    <path d="M8 8 L8 2 M8 8 L14 8 M8 8 L3.5 12.5" />
    <path d="M6.5 3.5 L8 2 L9.5 3.5 M12.5 6.5 L14 8 L12.5 9.5" />
  </>),
  lasso: svg(<>
    <ellipse cx="8.5" cy="6" rx="5.5" ry="3.8" />
    <path d="M5 9 C3.5 11 5 12.5 6.5 12 C7.5 11.6 7 13.5 5.5 15" />
  </>),
  pen: svg(<>
    <path d="M8 1.5 L12 9 L10 14 L6 14 L4 9 Z" />
    <path d="M8 1.5 L8 7.5" /><circle cx="8" cy="8.6" r="1" fill="currentColor" />
  </>),
  addAnchor: svg(<>
    <path d="M7 3 L10.5 9.5 L9 13.5 L5 13.5 L3.5 9.5 Z" />
    <path d="M12.5 1.5 L12.5 5.5 M10.5 3.5 L14.5 3.5" />
  </>),
  deleteAnchor: svg(<>
    <path d="M7 3 L10.5 9.5 L9 13.5 L5 13.5 L3.5 9.5 Z" />
    <path d="M10.5 3.5 L14.5 3.5" />
  </>),
  convertAnchor: svg(<path d="M8 2 L13 8 L8 14 L3 8 Z M8 2 L8 14" />),
  text: svg(<path d="M3 2.5 L13 2.5 L13 4.5 M3 2.5 L3 4.5 M8 2.5 L8 13.5 M6 13.5 L10 13.5" strokeWidth="1.6" />),
  line: svg(<path d="M2.5 13.5 L13.5 2.5" strokeWidth="1.5" />),
  rectangle: svg(<rect x="2.5" y="3.5" width="11" height="9" />),
  oval: svg(<ellipse cx="8" cy="8" rx="5.8" ry="5.3" />),
  rectanglePrimitive: svg(<>
    <rect x="2.5" y="3.5" width="11" height="9" rx="2" />
    <circle cx="2.5" cy="3.5" r="1.1" fill="currentColor" /><circle cx="13.5" cy="12.5" r="1.1" fill="currentColor" />
  </>),
  ovalPrimitive: svg(<>
    <ellipse cx="8" cy="8" rx="5.8" ry="5.3" />
    <circle cx="8" cy="8" r="1.1" fill="currentColor" /><circle cx="13.8" cy="8" r="1.1" fill="currentColor" />
  </>),
  pencil: svg(<>
    <path d="M3 13 L3.8 10 L11.5 2.3 L13.7 4.5 L6 12.2 Z" />
    <path d="M10 3.8 L12.2 6 M3 13 L5 12.6" />
  </>),
  brush: svg(<>
    <path d="M14 2 L8 8.5" strokeWidth="1.6" />
    <path d="M7.5 8 C5 8 4.5 10 4.2 11.5 C4 12.8 3 13.5 2 14 C5 14.5 8.5 13.5 8.6 10.2 Z" fill="currentColor" />
  </>),
  sprayBrush: svg(<>
    <rect x="7" y="6" width="6" height="8.5" rx="1" />
    <path d="M8.5 6 L8.5 4 L11.5 4 L11.5 6" />
    <circle cx="3" cy="3" r=".6" fill="currentColor" /><circle cx="5" cy="5" r=".6" fill="currentColor" />
    <circle cx="2.5" cy="6.5" r=".6" fill="currentColor" /><circle cx="5" cy="2" r=".6" fill="currentColor" />
  </>),
  deco: svg(<>
    <circle cx="8" cy="5" r="2.2" /><circle cx="5" cy="8.2" r="2.2" /><circle cx="11" cy="8.2" r="2.2" />
    <path d="M8 10 L8 15" />
  </>),
  bone: svg(<>
    <circle cx="3.5" cy="12.5" r="2" /><circle cx="12.5" cy="3.5" r="2" />
    <path d="M5 11 L11 5" strokeWidth="2.2" />
  </>),
  bind: svg(<>
    <circle cx="4" cy="12" r="2" /><path d="M5.4 10.6 L11 5" strokeWidth="2.2" />
    <rect x="10.5" y="1.5" width="4" height="4" fill="currentColor" />
  </>),
  paintBucket: svg(<>
    <path d="M7 2.5 L12.5 8 L8 12.5 L2.5 7 Z" />
    <path d="M2.5 7 L12.5 7.8" />
    <path d="M13.5 10 C14.5 11.5 14.8 12.5 13.5 13 C12.2 12.5 12.5 11.5 13.5 10 Z" fill="currentColor" />
  </>),
  inkBottle: svg(<>
    <path d="M5 7 L11 7 L12.5 14 L3.5 14 Z" />
    <rect x="6" y="3.5" width="4" height="3.5" />
    <path d="M7 3.5 L7 1.8 L9 1.8 L9 3.5" />
  </>),
  eyedropper: svg(<>
    <path d="M10 2.5 C11 1.5 12.8 1.5 13.8 2.5 C14.6 3.5 14.5 5 13.5 6 L12 7.5 L8.5 4 Z" fill="currentColor" />
    <path d="M9.8 5.4 L3.5 11.7 L2.5 14 L4.3 13 L10.6 6.7" />
  </>),
  eraser: svg(<>
    <path d="M2.5 10.5 L9 4 L13 8 L6.5 14.5 L4.5 14.5 Z" />
    <path d="M6.5 6.5 L10.5 10.5" />
    <path d="M9 4 L13 8 L10.5 10.5 L6.5 6.5 Z" fill="currentColor" />
  </>),
  hand: svg(<path d="M5 8.5 L5 3.5 C5 2.6 6.4 2.6 6.4 3.5 L6.4 7.5 L6.4 2.5 C6.4 1.6 7.9 1.6 7.9 2.5 L7.9 7.3 L7.9 3 C7.9 2.1 9.4 2.1 9.4 3 L9.4 7.6 L9.4 4.3 C9.4 3.4 10.9 3.4 10.9 4.3 L10.9 10 C10.9 13 9 14.5 7.2 14.5 C5.5 14.5 4.6 13.6 3.6 12 L2.2 9.6 C1.7 8.7 2.9 7.9 3.6 8.7 Z" />),
  zoom: svg(<>
    <circle cx="6.5" cy="6.5" r="4.3" />
    <path d="M9.8 9.8 L14 14" strokeWidth="2" />
  </>),
};

export const Icon = {
  // Os quatro cantos e o cadeado do Rectangle Options (desenhos próprios): o canto é um quarto de círculo entre dois lados.
  cornerTopLeft: svg(<path d="M3 14 L3 7 C3 4.5 4.5 3 7 3 L14 3" />),
  cornerTopRight: svg(<path d="M2 3 L9 3 C11.5 3 13 4.5 13 7 L13 14" />),
  cornerBottomLeft: svg(<path d="M3 2 L3 9 C3 11.5 4.5 13 7 13 L14 13" />),
  cornerBottomRight: svg(<path d="M2 13 L9 13 C11.5 13 13 11.5 13 9 L13 2" />),
  cornerLocked: svg(<><rect x="1.8" y="5.5" width="7.5" height="5" rx="2.5" /><rect x="6.7" y="5.5" width="7.5" height="5" rx="2.5" /></>),
  cornerUnlocked: svg(<><rect x="1.2" y="5.5" width="6" height="5" rx="2.5" /><rect x="8.8" y="5.5" width="6" height="5" rx="2.5" /></>),
  /** A folha dobrada das linhas da janela New Document (desenho próprio). */
  document: svg(<><path d="M4 1.8 H9.5 L12.5 4.8 V14.2 H4 Z" /><path d="M9.5 1.8 V4.8 H12.5" /></>),
  strokeColor: svg(<path d="M3 13 L3.8 10 L11.5 2.3 L13.7 4.5 L6 12.2 Z" />),
  fillColor: TOOL_ICONS.paintBucket,
  blackWhite: svg(<>
    <rect x="2" y="2" width="7" height="7" fill="currentColor" />
    <rect x="7" y="7" width="7" height="7" fill="var(--icon-paper)" stroke="currentColor" />
  </>),
  noColor: svg(<><rect x="2.5" y="2.5" width="11" height="11" fill="var(--no-color-bg)" stroke="var(--no-color-edge)" /><path d="M2.5 13.5 L13.5 2.5" stroke="var(--no-color-slash)" strokeWidth="1.6" /></>),
  // O botão do painel Info: grade 2 x 2 com uma cruz no quadradinho de cima à esquerda (registro) ou um círculo no de baixo à direita (ponto de transformação).
  infoRegistration: small(16, 14, <>
    <rect x="2.5" y="2.5" width="11" height="9" />
    <path d="M8 2.5 V11.5 M2.5 7 H13.5" strokeOpacity=".55" />
    <path d="M3.6 4.75 H6.9 M5.25 3.1 V6.4" />
  </>),
  infoPivot: small(16, 14, <>
    <rect x="2.5" y="2.5" width="11" height="9" />
    <path d="M8 2.5 V11.5 M2.5 7 H13.5" strokeOpacity=".55" />
    <circle cx="10.75" cy="9.25" r="1.5" />
  </>),
  swap: svg(<path d="M3 6 C3 3.5 4.5 3 7 3 M5.5 1.5 L7 3 L5.5 4.5 M13 10 C13 12.5 11.5 13 9 13 M10.5 11.5 L9 13 L10.5 14.5" />),
  snap: svg(<><path d="M4 2 L4 9 C4 11.5 5.8 13 8 13 C10.2 13 12 11.5 12 9 L12 2" strokeWidth="1.8" /><path d="M2.5 4.5 L5.5 4.5 M10.5 4.5 L13.5 4.5" /></>),
  eye: svg(<><path d="M1.5 8 C3.5 4.5 12.5 4.5 14.5 8 C12.5 11.5 3.5 11.5 1.5 8 Z" /><circle cx="8" cy="8" r="2" fill="currentColor" /></>),
  lock: svg(<><rect x="3.5" y="7" width="9" height="7" /><path d="M5.5 7 L5.5 5 C5.5 2 10.5 2 10.5 5 L10.5 7" /></>),
  // Cadeado aberto (desenho próprio): a alça levantada de um lado, sem tocar no corpo.
  lockOpen: svg(<><rect x="3.5" y="7" width="9" height="7" /><path d="M5.5 7 L5.5 5 C5.5 2 10.5 2 10.5 4" /></>),
  outline: svg(<rect x="3.5" y="3.5" width="9" height="9" />),
  // O botão Custom do Style (um lápis sobre uma linha tracejada).
  strokeCustom: svg(<><path d="M2 13.5 L4 13.5 M6 13.5 L8 13.5 M10 13.5 L14 13.5" /><path d="M4 10.5 L4.6 8 L10.8 1.8 L13 4 L6.8 10.2 Z" /></>),
  newLayer: svg(<><path d="M3 2.5 L10 2.5 L13 5.5 L13 13.5 L3 13.5 Z" /><path d="M8 6.5 L8 11.5 M5.5 9 L10.5 9" /></>),
  newFolder: svg(<path d="M2 4 L6 4 L7.5 5.5 L14 5.5 L14 13 L2 13 Z" />),
  trash: svg(<><path d="M3 4.5 L13 4.5 M6 4.5 L6 2.5 L10 2.5 L10 4.5 M4.5 4.5 L5.3 14 L10.7 14 L11.5 4.5" /><path d="M7 7 L7 11.5 M9 7 L9 11.5" /></>),
  centerFrame: svg(<><path d="M8 2 L8 14" /><path d="M3 5 L3 11 M13 5 L13 11" /></>),
  onionSkin: svg(<><rect x="2" y="2" width="8" height="8" /><rect x="6" y="6" width="8" height="8" fill="currentColor" /></>),
  onionOutlines: svg(<><rect x="2" y="2" width="8" height="8" /><rect x="6" y="6" width="8" height="8" /></>),
  editMultiple: svg(<><rect x="2" y="4" width="6" height="8" /><rect x="8" y="4" width="6" height="8" fill="currentColor" /></>),
  // Rótulo de quadro: bandeira (Name), "//" (Comment) e âncora (Anchor), desenhos próprios.
  labelName: svg(<><path d="M4 14 L4 2" /><path d="M4 2.5 L13 2.5 L11 5.5 L13 8.5 L4 8.5 Z" fill="currentColor" /></>),
  labelComment: svg(<path d="M6.5 13 L10 3 M10.5 13 L14 3" />),
  // O aviso do Shape Tween quebrado, ao lado do Ease (desenho próprio: triângulo amarelo com a exclamação).
  tweenWarning: svg(<>
    <path d="M8 1.8 L15 14 L1 14 Z" fill="var(--tween-warning)" stroke="var(--tween-warning-mark)" />
    <path d="M8 6 L8 10" stroke="var(--tween-warning-mark)" strokeWidth="1.6" />
    <circle cx="8" cy="12" r="0.9" fill="var(--tween-warning-mark)" stroke="none" />
  </>),
  // O botão Edit... do Custom Ease no Properties (um lápis, desenho próprio).
  editEase: svg(<>
    <path d="M3 13 L3.8 10 L11.5 2.3 L13.7 4.5 L6 12.2 Z" />
    <path d="M10 3.8 L12.2 6 M3 13 L5 12.6" />
  </>),
  labelAnchor: svg(<><circle cx="8" cy="3.5" r="1.8" /><path d="M8 5.3 L8 14 M5.5 7.5 L10.5 7.5 M3 10 C3.5 13 6 14 8 14 C10 14 12.5 13 13 10" /></>),
  onionMarkers: svg(<><path d="M2 3 L14 3 M4 3 L4 13 M12 3 L12 13" /><path d="M2 13 L14 13" strokeDasharray="1.5 1.5" /></>),
  // A tela (um retângulo com a barra de título), desenho próprio.
  screen: svg(<><rect x="2" y="3" width="12" height="10" /><path d="M2 6 H14" /></>),
  scene: svg(<><rect x="2" y="5" width="12" height="9" /><path d="M2 5 L4 2 L14 2 L12 5 M6 2 L4.5 5 M10 2 L8.5 5" /></>),
  // Os três botões do pé do painel Scene (desenhos próprios): uma claquete com +, duas claquetes e uma com x.
  addScene: svg(<><rect x="2" y="6" width="9" height="8" /><path d="M2 6 L4 3 L11 3 L9 6" /><path d="M12.5 2 L12.5 7 M10 4.5 L15 4.5" /></>),
  duplicateScene: svg(<><rect x="1.5" y="5" width="8" height="8" /><path d="M1.5 5 L3.5 2.5 L9.5 2.5 L8 5" /><rect x="6.5" y="8" width="8" height="6" /></>),
  deleteScene: svg(<><rect x="2" y="6" width="9" height="8" /><path d="M2 6 L4 3 L11 3 L9 6" /><path d="M10.5 2.5 L14.5 6.5 M14.5 2.5 L10.5 6.5" /></>),
  editScene: svg(<><rect x="2" y="5" width="12" height="9" /><path d="M2 5 L4 2 L14 2 L12 5" /><path d="M6 9 L8 11 L10 9" /></>),
  editSymbols: svg(<><circle cx="5" cy="6" r="3" /><rect x="8" y="8" width="6" height="6" /><path d="M2 13 L5 9.5 L7.5 13 Z" fill="currentColor" /></>),
  close: svg(<path d="M4.5 4.5 L11.5 11.5 M11.5 4.5 L4.5 11.5" />),
  color: svg(<><circle cx="6" cy="6" r="3.5" fill="var(--icon-red)" stroke="none" /><circle cx="10" cy="6" r="3.5" fill="var(--icon-green)" stroke="none" opacity=".85" /><circle cx="8" cy="10" r="3.5" fill="var(--icon-blue)" stroke="none" opacity=".85" /></>),
  swatches: svg(<><rect x="2" y="2" width="5" height="5" fill="var(--icon-red)" stroke="none" /><rect x="9" y="2" width="5" height="5" fill="var(--icon-yellow)" stroke="none" /><rect x="2" y="9" width="5" height="5" fill="var(--icon-green)" stroke="none" /><rect x="9" y="9" width="5" height="5" fill="var(--icon-blue)" stroke="none" /></>),
  align: svg(<><path d="M2 2 L2 14" /><rect x="4" y="3.5" width="9" height="3" fill="currentColor" /><rect x="4" y="9.5" width="5.5" height="3" fill="currentColor" /></>),
  info: svg(<><circle cx="8" cy="8" r="6" /><path d="M8 7 L8 11.5" strokeWidth="1.6" /><circle cx="8" cy="4.6" r=".9" fill="currentColor" stroke="none" /></>),
  transform: svg(<><rect x="3" y="3" width="10" height="10" strokeDasharray="1.6 1.4" /><path d="M5 11 L11 5 M8 5 L11 5 L11 8" /></>),
  layer: svg(<><path d="M3 2.5 L10 2.5 L13 5.5 L13 13.5 L3 13.5 Z" /><path d="M10 2.5 L10 5.5 L13 5.5" /></>),
  // A máscara é a folha com um círculo (a janela do corte); a mascarada, a folha com riscas diagonais (o que aparece pela janela).
  maskLayer: svg(<><path d="M3 2.5 L10 2.5 L13 5.5 L13 13.5 L3 13.5 Z" /><path d="M10 2.5 L10 5.5 L13 5.5" /><circle cx="8" cy="9.5" r="2.4" /></>),
  maskedLayer: svg(<><path d="M3 2.5 L10 2.5 L13 5.5 L13 13.5 L3 13.5 Z" /><path d="M10 2.5 L10 5.5 L13 5.5" /><path d="M5.5 12 L10.5 7.5 M5.5 9 L8 6.8 M8.5 12.4 L11 10.2" /></>),
  // A guia é a folha com um esquadro (a régua que guia); a guia de movimento, a folha com uma curva pontilhada (o caminho). A guiada usa o ícone comum.
  guideLayer: svg(<><path d="M3 2.5 L10 2.5 L13 5.5 L13 13.5 L3 13.5 Z" /><path d="M10 2.5 L10 5.5 L13 5.5" /><path d="M5.5 6.5 L5.5 11.5 L10.5 11.5 Z" /></>),
  motionGuideLayer: svg(<><path d="M3 2.5 L10 2.5 L13 5.5 L13 13.5 L3 13.5 Z" /><path d="M10 2.5 L10 5.5 L13 5.5" /><path d="M5 11.5 C6 6.5 9 12 11 7" strokeDasharray="1.4 1.2" /></>),
  // Quadros (desenho próprio): uma fita de quadros com um keyframe (bolinha) e um fim de trecho (caixinha), no ícone do painel Frame do Properties.
  frameStrip: svg(<><rect x="1.5" y="4.5" width="13" height="7" /><path d="M5 4.5 L5 11.5 M8 4.5 L8 11.5 M11 4.5 L11 11.5" /><circle cx="3.3" cy="9.6" r="1" fill="currentColor" stroke="none" /><rect x="12" y="6" width="1.6" height="3" fill="currentColor" stroke="none" /></>),
  editingLayer: svg(<path d="M3 13 L3.8 10 L11.5 2.3 L13.7 4.5 L6 12.2 Z" />),
  back: svg(<path d="M13 8 L3 8 M7 4 L3 8 L7 12" strokeWidth="1.5" />),
  panelMenu: svg(<path d="M2 6 L5 6 L3.5 8 Z M7 5 L14 5 M7 8 L14 8 M7 11 L14 11" />),
  // Ícones pequenos da Library (desenhos próprios, no tamanho dos botões do original): fixar o painel, novo painel, novo símbolo, nova pasta, propriedades e lixeira.
  pin: small(14, 11, <path d="M2 5.5H7.5M7.5 2V9M7.5 3.5H12V7.5H7.5" />),
  // O Pin preso (desenho próprio): a mesma tachinha com a cabeça cheia.
  pinned: small(14, 11, <path d="M2 5.5H7.5M7.5 2V9M7.5 3.5H12V7.5H7.5Z" fill="currentColor" />),
  newPanel: small(14, 11, <path d="M1.5 1.5H12.5V9.5H1.5ZM1.5 4H12.5M4 1.5V4" />),
  newSymbol: small(10, 11, <path d="M1.5 .5H8.5V10.5H1.5ZM5 3V8M2.5 5.5H7.5" />),
  newFolderSmall: small(10, 8, <path d="M.5 1.5H4L5 2.5H9.5V7.5H.5Z" />),
  properties: small(10, 9, <path d="M5 .5A4 4 0 1 1 5 8.5A4 4 0 1 1 5 .5M5 4V6.5M5 2.5V3" />),
  trashSmall: small(9, 11, <path d="M.5 2.5H8.5M3 2.5V.5H6V2.5M1.5 2.5V10.5H7.5V2.5M3.5 4.5V8.5M5.5 4.5V8.5" />),
  // O ">>" da faixa de recolher a doca (11x7, desenho próprio; recolher é o ).
  collapseDock: (
    <svg viewBox="0 0 11 7" width="11" height="7" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 1 L4 3.5 L1 6 M6 1 L9 3.5 L6 6" />
    </svg>
  ),
  // O « de expandir a doca e o ícone de cada painel na coluna de ícones.
  expandDock: (
    <svg viewBox="0 0 11 7" width="11" height="7" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 1 L1 3.5 L4 6 M9 1 L6 3.5 L9 6" />
    </svg>
  ),
  panelSwatches: svg(<><rect x="2.5" y="2.5" width="4" height="4" /><rect x="9" y="2.5" width="4" height="4" /><rect x="2.5" y="9" width="4" height="4" /><rect x="9" y="9" width="4" height="4" fill="currentColor" /></>),
  panelColor: svg(<><circle cx="8" cy="8" r="5.5" /><path d="M8 2.5 L8 8 L12.7 10.8" /></>),
  panelAlign: svg(<><path d="M2.5 2 L2.5 14" /><rect x="4" y="3.5" width="9" height="3" /><rect x="4" y="9.5" width="5.5" height="3" /></>),
  panelTransform: svg(<><rect x="3.5" y="3.5" width="7" height="7" /><path d="M10.5 14 L14 14 L14 10.5 M2 5.5 L2 2 L5.5 2" /></>),
  panelInfo: svg(<><circle cx="8" cy="8" r="5.8" /><path d="M8 7.2 L8 11.5" strokeWidth="1.6" /><circle cx="8" cy="4.9" r=".6" fill="currentColor" /></>),
  panelProperties: svg(<><rect x="2.5" y="2.5" width="11" height="11" /><path d="M5 6 L11 6 M5 8.5 L11 8.5 M5 11 L9 11" /></>),
  panelLibrary: svg(<><path d="M3 2.5 L3 13.5 M6.5 2.5 L6.5 13.5" /><path d="M9.5 3.5 L12.5 2.8 L13.8 12.5 L10.8 13.2 Z" /></>),
  // O History (lista de passos com o trilho) e o painel genérico das colunas de ícones (fora do escopo).
  panelHistory: svg(<><path d="M4 2.5 L4 13.5" /><path d="M6.5 4 L13 4 M6.5 7 L13 7 M6.5 10 L11 10 M6.5 13 L12 13" /></>),
  panelInert: svg(<><rect x="2.5" y="2.5" width="11" height="11" /><path d="M2.5 6 L13.5 6" /></>),
  // O ícone do painel Find and Replace (desenho próprio): uma lupa sobre duas linhas de texto.
  panelFindReplace: svg(<><circle cx="6" cy="6" r="3.4" /><path d="M8.6 8.6 L12.5 12.5" strokeWidth="1.6" /><path d="M10 3 L14 3 M11 5.5 L14 5.5" /></>),
  panelTools: svg(<><path d="M3 13 L9.5 6.5" strokeWidth="1.6" /><circle cx="11" cy="5" r="2.6" /></>),
  // Os quatro botões do Current set da janela Keyboard Shortcuts (desenhos próprios): Duplicate Set, Rename Set, Export Set as HTML e Delete Set; e os avisos.
  kshDuplicate: svg(<><rect x="2.5" y="2.5" width="8" height="8" /><rect x="5.5" y="5.5" width="8" height="8" fill="var(--control)" /><path d="M9.5 7.5 V11.5 M7.5 9.5 H11.5" /></>),
  kshRename: svg(<><circle cx="8" cy="8" r="5.5" /><path d="M8 7 V11.2" strokeWidth="1.6" /><circle cx="8" cy="4.9" r=".6" fill="currentColor" /></>),
  kshExport: svg(<><path d="M3.5 2.5 H9.5 L12.5 5.5 V13.5 H3.5 Z" /><path d="M9.5 2.5 V5.5 H12.5" /><path d="M5.5 9.5 H10 M8.2 7.7 L10 9.5 L8.2 11.3" /></>),
  kshDelete: svg(<><path d="M3.5 4.5 H12.5" /><path d="M6 4.5 V3 H10 V4.5" /><path d="M4.5 4.5 L5.2 13.5 H10.8 L11.5 4.5" /><path d="M7 6.5 V11.5 M9 6.5 V11.5" /></>),
  kshWarning: svg(<><path d="M8 2 L14.5 13.5 H1.5 Z" fill="var(--ksh-warning)" stroke="var(--ksh-warning-edge)" /><path d="M8 6 V9.5" stroke="var(--ksh-warning-edge)" strokeWidth="1.6" /><circle cx="8" cy="11.6" r=".8" fill="var(--ksh-warning-edge)" stroke="none" /></>),
  kshForbidden: svg(<><circle cx="8" cy="8" r="5.8" stroke="var(--ksh-forbidden)" strokeWidth="1.8" /><path d="M3.9 3.9 L12.1 12.1" stroke="var(--ksh-forbidden)" strokeWidth="1.8" /></>),
  search: svg(<><circle cx="6.5" cy="6.5" r="4" /><path d="M9.5 9.5 L13.5 13.5" strokeWidth="1.6" /></>),
  smooth: svg(<path d="M2 12 C5 2 9 14 14 4" strokeWidth="1.4" />),
  straighten: svg(<path d="M2 12 L6 4 L10 12 L14 4" strokeWidth="1.4" />),
  // History (desenho próprio): o documento de comando com uma seta dupla em cima, o ícone da linha Fill Transform.
  // Os botões do Properties do texto (desenhos próprios).
  textSelectable: svg(<><path d="M5 3 L5 12 L7.4 9.8 L9 13 L10.6 12.3 L9 9 L12 9 Z" fill="currentColor" strokeWidth="0.8" /></>),
  textHtml: svg(<><path d="M5.5 4 L2 8 L5.5 12 M10.5 4 L14 8 L10.5 12" /><path d="M9.2 3 L6.8 13" /></>),
  textBorder: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M5 10 L7 5.5 L9 10 M5.7 8.6 L8.3 8.6" strokeWidth="1" /></>),
  textSuper: svg(<><path d="M2 14 L5.5 6 L9 14 M3.4 11.4 L7.6 11.4" /><path d="M10.5 4 L13.5 4 L10.5 7 L13.5 7" strokeWidth="1" /></>),
  textSub: svg(<><path d="M2 10 L5.5 2.5 L9 10 M3.4 7.6 L7.6 7.6" /><path d="M10.5 11 L13.5 11 L10.5 14 L13.5 14" strokeWidth="1" /></>),
  textRotate: svg(<><path d="M12.5 8 A4.5 4.5 0 1 1 8 3.5 M8 1.5 L8 5.5 L11 3.5 Z" strokeWidth="1.1" /></>),
  alignJustify: svg(<path d="M2.5 4 L13.5 4 M2.5 7 L13.5 7 M2.5 10 L13.5 10 M2.5 13 L13.5 13" />),
  alignCenterText: svg(<path d="M2.5 4 L13.5 4 M4.5 7 L11.5 7 M2.5 10 L13.5 10 M4.5 13 L11.5 13" />),
  alignLeftText: svg(<path d="M2.5 4 L13.5 4 M2.5 7 L9.5 7 M2.5 10 L13.5 10 M2.5 13 L9.5 13" />),
  alignRightText: svg(<path d="M2.5 4 L13.5 4 M6.5 7 L13.5 7 M2.5 10 L13.5 10 M6.5 13 L13.5 13" />),
  fontSize: svg(<><path d="M3 13 L7 3 L11 13 M4.6 9.5 L9.4 9.5" strokeWidth="1.3" /><path d="M12.5 5 L12.5 11 M11 6.5 L12.5 5 L14 6.5" /></>),
  applyFont: svg(<><path d="M2 13 L5.5 4 L9 13 M3.4 10 L7.6 10" strokeWidth="1.3" /><path d="M8.5 13 L11.2 7 L14 13 M9.5 11 L13 11" /></>),
  removeItalic: svg(<><path d="M4 13 L8 3 L10 3" strokeWidth="1.3" /><path d="M2.5 13.5 L13.5 2.5" /></>),
  fillTransform: svg(<><path d="M3.5 2 L10 2 L12.5 4.5 L12.5 14 L3.5 14 Z" /><path d="M5 6 L11 6 M5 6 L6.6 4.8 M5 6 L6.6 7.2 M11 6 L9.4 4.8 M11 6 L9.4 7.2" /><path d="M5.5 10 L10.5 10 M5.5 12.3 L8.5 12.3" /></>),
  // History (desenhos próprios): tesoura, duas folhas e prancheta.
  cut: svg(<><circle cx="4.5" cy="12" r="1.9" /><circle cx="11.5" cy="12" r="1.9" /><path d="M5.6 10.4 L11 2.5 M10.4 10.4 L5 2.5" /></>),
  copy: svg(<><rect x="2.5" y="2.5" width="7" height="8.5" /><rect x="6.5" y="5.5" width="7" height="8.5" fill="var(--panel)" /></>),
  paste: svg(<><rect x="2.5" y="3.5" width="11" height="10.5" /><rect x="5.5" y="1.8" width="5" height="3" fill="currentColor" /><path d="M5 8 L11 8 M5 11 L9.5 11" /></>),
  alignLeft: svg(<><path d="M2.5 2 L2.5 14" /><rect x="4" y="3.5" width="9" height="3" /><rect x="4" y="9.5" width="5.5" height="3" /></>),
  alignHCenter: svg(<><path d="M8 2 L8 14" /><rect x="3" y="3.5" width="10" height="3" /><rect x="5" y="9.5" width="6" height="3" /></>),
  alignRight: svg(<><path d="M13.5 2 L13.5 14" /><rect x="3" y="3.5" width="9" height="3" /><rect x="6.5" y="9.5" width="5.5" height="3" /></>),
  alignTop: svg(<><path d="M2 2.5 L14 2.5" /><rect x="3.5" y="4" width="3" height="9" /><rect x="9.5" y="4" width="3" height="5.5" /></>),
  alignVCenter: svg(<><path d="M2 8 L14 8" /><rect x="3.5" y="3" width="3" height="10" /><rect x="9.5" y="5" width="3" height="6" /></>),
  alignBottom: svg(<><path d="M2 13.5 L14 13.5" /><rect x="3.5" y="3" width="3" height="9" /><rect x="9.5" y="6.5" width="3" height="5.5" /></>),
  distributeV: svg(<><path d="M2 3 L14 3 M2 8 L14 8 M2 13 L14 13" /><rect x="5" y="4.5" width="6" height="2" /><rect x="5" y="9.5" width="6" height="2" /></>),
  distributeH: svg(<><path d="M3 2 L3 14 M8 2 L8 14 M13 2 L13 14" /><rect x="4.5" y="5" width="2" height="6" /><rect x="9.5" y="5" width="2" height="6" /></>),
  matchWidth: svg(<><rect x="2.5" y="3" width="11" height="4" /><rect x="2.5" y="9" width="11" height="4" /></>),
  matchHeight: svg(<><rect x="3" y="2.5" width="4" height="11" /><rect x="9" y="2.5" width="4" height="11" /></>),
  matchBoth: svg(<><rect x="2.5" y="2.5" width="5" height="11" /><rect x="9" y="5" width="4.5" height="4.5" /></>),
  spaceV: svg(<><rect x="4" y="2" width="8" height="3.5" /><rect x="4" y="10.5" width="8" height="3.5" /><path d="M8 6.5 L8 9.5" /></>),
  spaceH: svg(<><rect x="2" y="4" width="3.5" height="8" /><rect x="10.5" y="4" width="3.5" height="8" /><path d="M6.5 8 L9.5 8" /></>),
  toStage: svg(<><rect x="3" y="4" width="10" height="8" /><path d="M1.5 4 L3 4 M13 4 L14.5 4 M1.5 12 L3 12 M13 12 L14.5 12" /></>),
  ink: svg(<path d="M2 11 C3 7 4 13 6 9 C7 6 8 12 10 8 C11 6 12 10 14 6" strokeWidth="1.3" />),
  enlarge: svg(<><circle cx="6.5" cy="6.5" r="4.3" /><path d="M9.7 9.7 L14 14 M4.5 6.5 L8.5 6.5 M6.5 4.5 L6.5 8.5" /></>),
  reduce: svg(<><circle cx="6.5" cy="6.5" r="4.3" /><path d="M9.7 9.7 L14 14 M4.5 6.5 L8.5 6.5" /></>),
  // Modos da Free Transform (desenhos próprios): o paralelogramo com a seta curva, o quadrado menor dentro do maior com a diagonal, o quadrilátero
  // com os cantos marcados e a forma de arestas curvas com os cantos marcados.
  rotateSkew: svg(<><path d="M2.5 13 L8.5 13 L11.5 8 L5.5 8 Z" /><path d="M8.5 4.5 C10 2.5 13 2.8 14 5.5 M12.2 4.2 L14 5.6 L14.4 3.4" /></>),
  scale: svg(<><rect x="2.5" y="7.5" width="6" height="6" /><path d="M7 9 L13.5 2.5 M9.5 2.5 L13.5 2.5 L13.5 6.5" /></>),
  distort: svg(<><path d="M2.5 4.5 L13.5 2.5 L11.5 13 L4 12 Z" /><rect x="1.5" y="3.5" width="2" height="2" fill="currentColor" stroke="none" /><rect x="12.5" y="1.5" width="2" height="2" fill="currentColor" stroke="none" /><rect x="10.5" y="12" width="2" height="2" fill="currentColor" stroke="none" /><rect x="3" y="11" width="2" height="2" fill="currentColor" stroke="none" /></>),
  envelope: svg(<><path d="M3 3 C7 5 9 1.5 13 3 C11 7 14.5 9 13 13 C9 11 7 14.5 3 13 C5 9 1.5 7 3 3 Z" /><rect x="2" y="2" width="2" height="2" fill="currentColor" stroke="none" /><rect x="12" y="2" width="2" height="2" fill="currentColor" stroke="none" /><rect x="12" y="12" width="2" height="2" fill="currentColor" stroke="none" /><rect x="2" y="12" width="2" height="2" fill="currentColor" stroke="none" /></>),
  // Global Transform (3D, fora do escopo): um globo com o meridiano e a linha do equador.
  globalTransform: svg(<><circle cx="8" cy="8" r="5.5" /><path d="M2.5 8 L13.5 8 M8 2.5 C5.2 5.3 5.2 10.7 8 13.5 C10.8 10.7 10.8 5.3 8 2.5" /></>),
  // Brush Mode: o quadrado é a região com traço; a faixa grossa é a pincelada e o que ela cobre muda com o modo (desenhos próprios).
  paintNormal: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M1.5 12.5 L14.5 3.5" strokeWidth="3.2" /></>),
  paintFills: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M4.5 11 L11.5 5.5" strokeWidth="3.2" strokeLinecap="butt" /></>),
  paintBehind: svg(<><path d="M1.5 12.5 L3.4 11.2 M12.6 4.8 L14.5 3.5" strokeWidth="3.2" strokeLinecap="butt" /><rect x="2.5" y="3.5" width="11" height="9" /></>),
  paintSelection: svg(<><rect x="2.5" y="3.5" width="11" height="9" strokeDasharray="2 1.5" /><path d="M2.5 3.5 L8 3.5 L8 12.5 L2.5 12.5 Z" fill="currentColor" /></>),
  paintInside: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M5.5 10.5 L10.5 6" strokeWidth="3" /></>),
  // Gap Size: a forma com uma folga na base; quanto maior a folga que o modo fecha, maior ela é. "Don't Close" leva o corte na diagonal.
  gapNone: svg(<><path d="M5 13 L3 13 L3 3 L13 3 L13 13 L11 13" /><path d="M2 15 L14 11" /></>),
  gapSmall: svg(<path d="M7 13 L3 13 L3 3 L13 3 L13 13 L9 13" />),
  gapMedium: svg(<path d="M6 13 L3 13 L3 3 L13 3 L13 13 L10 13" />),
  gapLarge: svg(<path d="M5 13 L3 13 L3 3 L13 3 L13 13 L11 13" />),
  lockFill: svg(<><rect x="3.5" y="7.5" width="9" height="6.5" /><path d="M5.5 7.5 L5.5 5 C5.5 2 10.5 2 10.5 5 L10.5 7.5" /></>),
  // Grupo: a moldura tracejada com dois quadrados dentro (desenho próprio).
  /** O Drawing Object no Properties e na barra de edição: um quadrado com um círculo por cima (desenho próprio). */
  drawingObject: svg(<><rect x="2" y="3" width="9" height="9" fill="currentColor" fillOpacity="0.45" /><circle cx="10" cy="9.5" r="3.5" /></>),
  group: svg(<><rect x="1.5" y="1.5" width="13" height="13" strokeDasharray="2 1.5" /><rect x="3.5" y="3.5" width="4.5" height="4.5" /><rect x="8" y="8" width="4.5" height="4.5" /></>),
  // Símbolos, na lista da Library e no cabeçalho do Properties (desenhos próprios): Graphic é um círculo e um quadrado ligados,
  // Movie Clip é uma claquete, Button é um botão com um clique; o misto (duas instâncias de tipos diferentes) junta os três pontos.
  symbolGraphic: svg(<><circle cx="5.5" cy="10" r="3.2" /><rect x="7.5" y="2.5" width="6" height="6" /></>),
  symbolMovieClip: svg(<><rect x="2" y="6" width="12" height="7.5" /><path d="M2 6 L3.5 2.5 L14 4.5 L14 6 M6 3.5 L5 6.2 M10 4.2 L9 6.2" /></>),
  symbolButton: svg(<><rect x="1.8" y="5" width="12.4" height="6.5" rx="1.6" /><path d="M5 8.2 L11 8.2" /></>),
  // Bitmap e som na Library (desenhos próprios): uma moldura com um sol e uma colina; um alto-falante com duas ondas.
  bitmap: svg(<><rect x="1.5" y="2.5" width="13" height="11" /><circle cx="5.5" cy="6" r="1.4" /><path d="M2 12.5 L6.5 8.5 L9.5 11 L11.5 9.5 L14 12" /></>),
  /** O "T" do cabeçalho do Properties de um campo de texto (desenho próprio): a barra de cima e o pé. */
  text: svg(<><path d="M3 3.5 L13 3.5 M8 3.5 L8 13 M6 13 L10 13" /></>),
  /** O item de fonte da Library: um "A" (desenho próprio). */
  font: svg(<><path d="M3 13.5 L8 2.5 L13 13.5 M5 9.5 L11 9.5" /></>),
  sound: svg(<><path d="M2 6 L5 6 L8.5 3 L8.5 13 L5 10 L2 10 Z" /><path d="M10.5 5.5 Q12.5 8 10.5 10.5 M12.5 3.5 Q15.5 8 12.5 12.5" /></>),
  symbolMixed: svg(<><circle cx="4" cy="8" r="1.4" fill="currentColor" /><circle cx="8" cy="8" r="1.4" fill="currentColor" /><circle cx="12" cy="8" r="1.4" fill="currentColor" /></>),
  /** Properties de uma forma solta selecionada ("Shape"): uma região com a borda e o contorno em curva (desenho próprio). */
  shape: svg(<><path d="M2.5 11.5 C2 6 5 2.5 9 3 C13 3.5 14 8 11.5 11.5 C9.5 14 5 14 2.5 11.5 Z" fill="currentColor" fillOpacity="0.35" /></>),
  /** O botão do seletor de cores do sistema no seletor de cor (desabilitado). */
  systemPicker: svg(<><circle cx="8" cy="8" r="5.5" /><path d="M8 2.5 L8 8 L12.6 10.7" /></>),
  objectDrawing: svg(<><rect x="2.5" y="2.5" width="11" height="11" strokeDasharray="2 1.5" /><circle cx="8" cy="8" r="3" /></>),
  // Eraser Mode: o quadrado é a região com traço; a parte cheia é o que o modo apaga.
  eraserNormal: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M5 6 L11 6 L11 10 L5 10 Z" fill="currentColor" /></>),
  eraserFills: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M4.5 5.5 L11.5 5.5 L11.5 10.5 L4.5 10.5 Z" fill="currentColor" stroke="none" /></>),
  eraserLines: svg(<><rect x="2.5" y="3.5" width="11" height="9" strokeDasharray="3 2" /><path d="M5 6 L11 6 L11 10 L5 10 Z" /></>),
  eraserSelected: svg(<><rect x="2.5" y="3.5" width="5" height="9" fill="currentColor" /><rect x="8.5" y="3.5" width="5" height="9" /></>),
  eraserInside: svg(<><rect x="2.5" y="3.5" width="11" height="9" /><path d="M8 3.5 L8 12.5" /><path d="M4 6 L7 6 L7 10 L4 10 Z" fill="currentColor" /></>),
  faucet: svg(<><path d="M3 5.5 L9.5 5.5 C11.5 5.5 12.5 6.5 12.5 8.5 L12.5 9.5" /><path d="M5 5.5 L5 3.5 L8 3.5 L8 5.5" /><path d="M12.5 11.5 C11.3 12.8 11.3 13.5 12.5 13.8 C13.7 13.5 13.7 12.8 12.5 11.5 Z" fill="currentColor" /></>),
  // Opções do Lasso: varinha (Magic Wand), varinha com engrenagem (Magic Wand Settings) e polígono (Polygon Mode).
  magicWand: svg(<><path d="M2.5 13.5 L9 7" strokeWidth="2" /><path d="M11 2 L11 6 M9 4 L13 4 M12.8 7.2 L14 8.4 M7.2 2.8 L8.4 1.6" /></>),
  magicWandSettings: svg(<><path d="M2 13 L7 8" strokeWidth="1.8" /><path d="M7.5 3 L7.5 5.5 M6.2 4.2 L8.8 4.2" /><circle cx="11.5" cy="10.5" r="2.2" /><path d="M11.5 6.8 L11.5 8.3 M11.5 12.7 L11.5 14.2 M7.8 10.5 L9.3 10.5 M13.7 10.5 L15.2 10.5" /></>),
  // Painel History: o passo de comando de menu (um documento com linhas), o recolher para ícones («), copiar passos, salvar como comando
  // e o × que marca um passo que o Replay não repete (desenhos próprios).
  historyCommand: svg(<><path d="M3.5 2 L10 2 L12.5 4.5 L12.5 14 L3.5 14 Z" /><path d="M10 2 L10 4.5 L12.5 4.5" /><path d="M5.5 7 L10.5 7 M5.5 9.5 L10.5 9.5 M5.5 12 L8.5 12" /></>),
  collapse: svg(<path d="M8 4 L4 8 L8 12 M12.5 4 L8.5 8 L12.5 12" />),
  copySteps: svg(<><path d="M3 2.5 L8 2.5 L8 10 L3 10 Z" /><path d="M6 5.5 L11 5.5 L13 7.5 L13 14 L6 14 Z" /></>),
  saveCommand: svg(<><path d="M2.5 2.5 L11.5 2.5 L13.5 4.5 L13.5 13.5 L2.5 13.5 Z" /><rect x="5" y="2.5" width="5" height="3.5" /><rect x="4.5" y="8.5" width="7" height="5" /></>),
  noReplay: svg(<path d="M3 3 L13 13 M13 3 L3 13" strokeWidth="2.2" />),
  // Timeline: a pasta aberta e a fechada, os triângulos de abrir e fechar, o X da camada escondida, o cadeado da linha e o lápis riscado da camada
  // atual travada ou escondida (desenhos próprios).
  folderOpen: svg(<><path d="M1.8 3.8 L6 3.8 L7.4 5.3 L12.5 5.3 L12.5 7" /><path d="M1.8 3.8 L1.8 12.7 L12.2 12.7 L14.2 7.2 L3.9 7.2 L1.8 12.7" /></>),
  folderClosed: svg(<path d="M1.8 3.8 L6 3.8 L7.4 5.3 L14.2 5.3 L14.2 12.7 L1.8 12.7 Z" />),
  triangleRight: svg(<path d="M5 3 L12 8 L5 13 Z" fill="currentColor" stroke="none" />),
  triangleDown: svg(<path d="M3 5 L13 5 L8 12 Z" fill="currentColor" stroke="none" />),
  hiddenLayer: svg(<path d="M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5" strokeWidth="2" />),
  lockedLayer: svg(<><rect x="4" y="7.5" width="8" height="6" fill="currentColor" stroke="none" /><path d="M5.8 7.5 L5.8 5.5 C5.8 2.8 10.2 2.8 10.2 5.5 L10.2 7.5" /></>),
  editingLayerBlocked: svg(<><path d="M3 13 L3.8 10 L11.5 2.3 L13.7 4.5 L6 12.2 Z" /><path d="M2 2.5 L14 14.5" strokeWidth="1.6" /></>),
  // Filters: os seis botões da seção, o cadeado de Blur X/Y (corrente ligada e solta) e o X da linha desligada. Desenhos próprios.
  filterAdd: svg(<path d="M8 3 L8 13 M3 8 L13 8" strokeWidth="1.6" />),
  filterPresets: svg(<><path d="M8 2 L9.8 6.2 L14.2 6.6 L10.9 9.5 L11.9 13.8 L8 11.5 L4.1 13.8 L5.1 9.5 L1.8 6.6 L6.2 6.2 Z" /></>),
  filterClipboard: svg(<><rect x="3.5" y="3.5" width="9" height="10.5" /><rect x="6" y="1.8" width="4" height="3" fill="currentColor" /></>),
  filterEnable: svg(<><path d="M1.8 8 C4 4.2 12 4.2 14.2 8 C12 11.8 4 11.8 1.8 8 Z" /><circle cx="8" cy="8" r="1.8" fill="currentColor" stroke="none" /></>),
  filterReset: svg(<><path d="M3.2 8 A4.8 4.8 0 1 0 5 4.3" /><path d="M2.2 2.8 L5.2 4.6 L2.8 6.8" /></>),
  filterDelete: svg(<><path d="M3 4.5 L13 4.5" /><path d="M6 4.5 L6 2.8 L10 2.8 L10 4.5" /><path d="M4.2 4.5 L4.8 13.8 L11.2 13.8 L11.8 4.5" /></>),
  filterLockLinked: small(8, 30, <><path d="M1 1.5 L5 1.5 L5 28.5 L1 28.5" /><circle cx="5" cy="15" r="2.5" fill="currentColor" stroke="none" /></>),
  filterLockUnlinked: small(8, 30, <><path d="M1 1.5 L5 1.5 L5 12" /><path d="M5 18 L5 28.5 L1 28.5" /></>),
  filterOffMark: small(10, 10, <path d="M1.5 1.5 L8.5 8.5 M8.5 1.5 L1.5 8.5" strokeWidth="1.6" />),
  polygonMode: svg(<><path d="M2.5 11.5 L5 3 L12 5 L13.5 12.5 Z" /><circle cx="2.5" cy="11.5" r="1" fill="currentColor" /><circle cx="5" cy="3" r="1" fill="currentColor" /><circle cx="12" cy="5" r="1" fill="currentColor" /><circle cx="13.5" cy="12.5" r="1" fill="currentColor" /></>),
};

/** A ponta do Brush no menu Brush Shape e no botão (desenhos próprios): as nove pontas do mesmo tamanho, as diagonais sobem para a direita. */
export function brushShapeIcon(shape: BrushShape): ReactNode {
  switch (shape) {
    case 'round': return svg(<circle cx="8" cy="8" r="4.5" fill="currentColor" />);
    case 'tallEllipse': return svg(<ellipse cx="8" cy="8" rx="2.8" ry="5.5" fill="currentColor" />);
    case 'wideEllipse': return svg(<ellipse cx="8" cy="8" rx="5.5" ry="2.8" fill="currentColor" />);
    case 'square': return svg(<rect x="3.5" y="3.5" width="9" height="9" fill="currentColor" />);
    case 'tallRectangle': return svg(<rect x="5.2" y="2.5" width="5.6" height="11" fill="currentColor" />);
    case 'wideRectangle': return svg(<rect x="2.5" y="5.2" width="11" height="5.6" fill="currentColor" />);
    case 'steepDiagonal': return svg(<path d="M6 13.5 L10 2.5" strokeWidth="2.2" strokeLinecap="butt" />);
    case 'diagonal45': return svg(<path d="M3 13 L13 3" strokeWidth="2.2" strokeLinecap="butt" />);
    case 'shallowDiagonal': return svg(<path d="M2.5 10 L13.5 6" strokeWidth="2.2" strokeLinecap="butt" />);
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
  open: svg(<><path d="M1.5 4 L5.5 4 L7 5.5 L13 5.5 L13 13 L1.5 13 Z" /><path d="M1.5 13 L3.5 8 L15 8 L13 13" /></>),
  bridge: svg(<><path d="M1.5 12 L1.5 8 C4 3 12 3 14.5 8 L14.5 12" /><path d="M5 12 L5 7 M8 12 L8 5.5 M11 12 L11 7 M1 12 L15 12" /></>),
  save: svg(<><path d="M2.5 2.5 L11.5 2.5 L13.5 4.5 L13.5 13.5 L2.5 13.5 Z" /><path d="M5 2.5 L5 6 L10 6 L10 2.5 M5 13.5 L5 9.5 L11 9.5 L11 13.5" /></>),
  print: svg(<><path d="M4.5 6 L4.5 2 L11.5 2 L11.5 6" /><rect x="1.5" y="6" width="13" height="5.5" /><path d="M4.5 9.5 L11.5 9.5 L11.5 14 L4.5 14 Z" /></>),
  cut: svg(<><circle cx="4.5" cy="12" r="2" /><circle cx="11.5" cy="12" r="2" /><path d="M5.5 10.3 L11 2 M10.5 10.3 L5 2" /></>),
  copy: svg(<><rect x="2.5" y="2.5" width="7" height="9" /><rect x="6.5" y="5.5" width="7" height="9" /></>),
  paste: svg(<><path d="M5 3 L3 3 L3 14 L9 14 M6 2 L10 2 L10 4 L6 4 Z" /><rect x="8" y="6" width="6" height="8" /></>),
  undo: svg(<path d="M6 3 L2.5 6.5 L6 10 M2.5 6.5 L9 6.5 C12.5 6.5 13.5 9 13.5 12" />),
  redo: svg(<path d="M10 3 L13.5 6.5 L10 10 M13.5 6.5 L7 6.5 C3.5 6.5 2.5 9 2.5 12" />),
  snap: svg(<><path d="M3 2.5 L3 9 A5 5 0 0 0 13 9 L13 2.5 L10 2.5 L10 9 A2 2 0 0 1 6 9 L6 2.5 Z" /><path d="M3 5 L6 5 M10 5 L13 5" /></>),
  smooth: svg(<path d="M2 11 C4 3 7 3 8 8 C9 13 12 13 14 5" />),
  straighten: svg(<><path d="M2 12 L14 4" /><path d="M2 5 C4 3 6 7 8 5" strokeDasharray="1.4 1.2" /></>),
  rotateSkew: svg(<><rect x="4" y="5" width="7" height="7" /><path d="M12 3 A6 6 0 0 1 14.5 8 M14.5 8 L12.5 6.8 M14.5 8 L15 5.7" /></>),
  scale: svg(<><rect x="2.5" y="6.5" width="6" height="6" /><path d="M9 7 L13.5 2.5 M10 2.5 L13.5 2.5 L13.5 6" /></>),
  align: svg(<path d="M2.5 2 L2.5 14 M4.5 4 L12 4 L12 7 L4.5 7 Z M4.5 9 L8.5 9 L8.5 12 L4.5 12 Z" />),
  stop: svg(<rect x="4" y="4" width="8" height="8" fill="currentColor" />),
  first: svg(<path d="M3.5 3 L3.5 13 M12.5 3 L12.5 13 L6 8 Z" fill="currentColor" />),
  back: svg(<path d="M4 3 L4 13 M13 3 L13 13 L7 8 Z" fill="currentColor" />),
  play: svg(<path d="M5 3 L13 8 L5 13 Z" fill="currentColor" />),
  forward: svg(<path d="M12 3 L12 13 M3 3 L3 13 L9 8 Z" fill="currentColor" />),
  last: svg(<path d="M12.5 3 L12.5 13 M3.5 3 L3.5 13 L10 8 Z" fill="currentColor" />),
};
