// Escala da interface: Preferences > Flush > Interface scale. O original não tem a opção; é do Flush.
// Dado e contas puras (sem DOM/Electron): o main aplica pelo zoom da página.
import { TITLE_BAR_HEIGHT } from './uiTheme';

/** Preferences > Flush > Interface scale, em %. */
export type InterfaceScale = 75 | 100 | 125 | 150 | 175 | 200;
/** Na ordem da lista. */
export const INTERFACE_SCALES: readonly InterfaceScale[] = [75, 100, 125, 150, 175, 200];
/** 100% de fábrica. */
export const FACTORY_INTERFACE_SCALE: InterfaceScale = 100;
export const INTERFACE_SCALE_CAPTION = 'Interface scale:';
/** "75%", "100%"… */
export const interfaceScaleLabel = (s: InterfaceScale): string => `${s}%`;

/** Um InterfaceScale válido (número da lista), ou null (string, 110, NaN, ausente). */
export function parseInterfaceScale(v: unknown): InterfaceScale | null {
  return typeof v === 'number' ? (INTERFACE_SCALES.find((s) => s === v) ?? null) : null;
}

/** O fator do zoom da página: s / 100. */
export const zoomFactorOf = (s: InterfaceScale): number => s / 100;

/** A altura do titleBarOverlay em DIP: round(TITLE_BAR_HEIGHT × f). */
export const titleBarHeightOf = (s: InterfaceScale): number => Math.round(TITLE_BAR_HEIGHT * zoomFactorOf(s));

/** O mínimo da janela em px CSS na escala 100%. */
export const BASE_MIN_WINDOW = { w: 1024, h: 640 } as const;

/** O mínimo da janela em DIP: BASE × f, preso à área de trabalho da tela (`workArea` em DIP, vindo do main). */
export function minWindowSizeOf(s: InterfaceScale, workArea: { readonly w: number; readonly h: number }): { w: number; h: number } {
  const f = zoomFactorOf(s);
  return { w: Math.min(Math.round(BASE_MIN_WINDOW.w * f), workArea.w), h: Math.min(Math.round(BASE_MIN_WINDOW.h * f), workArea.h) };
}

/** Ponto em px CSS da página → px da vista (DIP do conteúdo): × f, arredondado. */
export function viewPoint(p: { readonly x: number; readonly y: number }, factor: number): { x: number; y: number } {
  return { x: Math.round(p.x * factor), y: Math.round(p.y * factor) };
}

/** Caixa em px CSS → px da vista cobrindo a caixa inteira: x, y para baixo (floor), direita e base para cima (ceil). */
export function viewRect(r: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }, factor: number): { x: number; y: number; width: number; height: number } {
  const x = Math.floor(r.x * factor);
  const y = Math.floor(r.y * factor);
  return { x, y, width: Math.ceil((r.x + r.width) * factor) - x, height: Math.ceil((r.y + r.height) * factor) - y };
}

/** A área do filme do Test Movie em DIP: round(trunc(w) × f) × round(trunc(h) × f), mínimo 1 (o original abre 397 × 133 para 397.85 × 133.45). */
export function testMovieContentSize(size: { readonly width: number; readonly height: number }, s: InterfaceScale): { width: number; height: number } {
  const f = zoomFactorOf(s);
  return { width: Math.max(1, Math.round(Math.trunc(size.width) * f)), height: Math.max(1, Math.round(Math.trunc(size.height) * f)) };
}
