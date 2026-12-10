// O ícone do programa: a cópia em icone/ (o redemoinho do Flush). Este módulo diz os caminhos e os tamanhos da cópia e escolhe
// o arquivo do logo. Sem imports: os scripts o leem direto pelo Node.

/** A pasta da cópia na raiz do repositório. */
export const ICON_COPY_DIR = 'icone';
/** Caminhos da cópia, relativos à raiz do repositório (no pacote do Linux, relativos a resources/). */
export const ICON_ICO = 'icone/windows/flush.ico';
export const ICON_SVG = 'icone/flush.svg';
export const iconPngPath = (size: number): string => `icone/png/flush-${size}.png`;
export const iconHicolorPath = (size: number): string => `icone/linux/hicolor/${size}x${size}/apps/flush.png`;
/** Tamanhos de cada parte da cópia. */
export const ICON_PNG_SIZES: readonly number[] = [16, 20, 22, 24, 32, 40, 48, 64, 128, 256, 512];
export const ICON_ICO_SIZES: readonly number[] = [16, 20, 24, 32, 40, 48, 64, 128, 256];
export const ICON_HICOLOR_SIZES: readonly number[] = [16, 22, 24, 32, 48, 64, 128, 256, 512];
/** Até este lado (px do dispositivo) os PNG trazem a versão simplificada do desenho; acima, a detalhada. */
export const ICON_SIMPLE_MAX = 32;

/** O fundo do cabeçalho da tela inicial, relativo a icone/. */
export const WELCOME_HEADER_FILE = 'cabecalho/flush-cabecalho.svg';
/** A paleta do ícone: as únicas cores do cabeçalho e dos ícones da tela inicial. */
export const ICONOGRAPHY_PALETTE = {
  tile: '#23282D',
  light: '#E9ECEF',
  green: '#00A04E',
  road: '#9AA0A6',
  soil: '#B8742A',
  panel: '#3A4047',
} as const;

/** Lado em pixels do dispositivo de um logo de `cssSize` px CSS: max(1, round(cssSize × dpr)). */
export function logoPx(cssSize: number, dpr: number): number {
  return Math.max(1, Math.round(cssSize * dpr));
}

/** O arquivo da cópia (relativo a icone/) que desenha o logo com `px` de lado: "png/flush-<n>.png" ou "flush.svg". */
export function logoFile(px: number): string {
  if (ICON_PNG_SIZES.includes(px)) return `png/flush-${px}.png`;
  if (px <= ICON_SIMPLE_MAX) {
    // Reduzir um PNG maior não borra como ampliar; abaixo de 16, o de 16.
    const next = ICON_PNG_SIZES.find((s) => s > px && s <= ICON_SIMPLE_MAX) ?? ICON_PNG_SIZES[0]!;
    return `png/flush-${next}.png`;
  }
  return 'flush.svg';
}

/** A pasta de ícones do electron-builder no Linux: cada hicolor da cópia com o nome <N>x<N>.png (o electron-builder lê o lado do nome). */
export function linuxIconSet(): { size: number; from: string; to: string }[] {
  return ICON_HICOLOR_SIZES.map((size) => ({ size, from: iconHicolorPath(size), to: `${size}x${size}.png` }));
}
