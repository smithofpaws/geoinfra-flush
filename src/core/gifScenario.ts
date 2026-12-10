// As cenas, refeitas pelos `steps` com o exportSceneOf, e as
// opções de cada GIF. Só os testes e a fixture do e2e usam este módulo.
// Passos além dos do exportSceneOf: ['fps', n] (a taxa vem do campo frameRate do JSON) e ['shapeTween', n] (o 'tween' do buildSymbolScene).

import type { Doc } from './document';
import { checkAnimation, FACTORY_GIF_OPTIONS, GIF_COLORS_LIST, type GifColors, type GifExportOptions } from './exportDialog';
import { exportSceneOf } from './exportScenario';

type Step = unknown[];

/** A cena<cena>.json: os passos pelo exportSceneOf ('shapeTween' n vira o 'tween' n; 'fps' sai da lista), com frameRate e o fundo do JSON. */
export function gifSceneOf(json: unknown): Doc {
  const j = json as { steps: Step[]; frameRate?: number; backgroundColor?: string };
  const steps = j.steps.filter((s) => s[0] !== 'fps').map((s) => (s[0] === 'shapeTween' ? ['tween', s[1]] : s));
  const { doc } = exportSceneOf({ ...j, steps });
  return { ...doc, frameRate: j.frameRate ?? doc.frameRate, backgroundColor: j.backgroundColor ?? doc.backgroundColor };
}

/** Um GIF. */
export interface GifEntryJson {
  file: string;
  scene: string;
  roteiro: string;
  bytes: number;
  sameBytesAs?: string;
  options: { width: string; height: string; resolution: string; colors: string; interlace: boolean; smooth: boolean; transparent: boolean; dither: boolean; animation: string };
}

/** As opções de um GIF: colors pelo rótulo da lista, resolution pelo número, animation pelo checkAnimation. */
export function gifOptionsOf(entry: GifEntryJson): GifExportOptions {
  const o = entry.options;
  const colors: GifColors = GIF_COLORS_LIST.find((i) => i.label === o.colors)?.value ?? FACTORY_GIF_OPTIONS.colors;
  const animation = checkAnimation(o.animation);
  return {
    resolution: Number(o.resolution),
    colors,
    interlace: o.interlace,
    transparent: o.transparent,
    smooth: o.smooth,
    dither: o.dither,
    animation: animation.ok ? animation.animation : FACTORY_GIF_OPTIONS.animation,
  };
}
