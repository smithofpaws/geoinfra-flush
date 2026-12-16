// O ladrilho como se desenha com o `recolor` da hachura (Color Effect de uma instância de fora e esmaecido da edição no lugar). À parte de hatch.ts para
// não fechar ciclo de import (editInPlace → library → hatch).
import { recolorContent, transformColor } from './colorEffect';
import { fadeColor, fadeContent } from './editInPlace';
import type { HatchTile } from './hatch';
import type { HatchFill } from './shape';

const shown = new WeakMap<HatchTile, Map<string, HatchTile>>();

/**
 * O ladrilho com `fill.recolor`: a pronta tem a cor transformada (transformColor) e esmaecida (fadeColor); o símbolo tem o conteúdo transformado como o de uma instância
 * (recolorContent) e esmaecido (fadeContent). O efeito vem antes do esmaecido, como no resto. Sem recolor, o mesmo ladrilho. Memo por ladrilho e recolor.
 */
export function shownHatchTile(fill: HatchFill, tile: HatchTile): HatchTile {
  const r = fill.recolor;
  if (!r || (!r.transform && !r.faded)) return tile;
  const key = `${r.transform ? `${r.transform.mult.join(',')};${r.transform.add.join(',')}` : ''}|${r.faded ? 'f' : ''}`;
  let per = shown.get(tile);
  if (!per) shown.set(tile, (per = new Map()));
  let out = per.get(key);
  if (!out) {
    if (tile.kind === 'preset') {
      const moved = r.transform ? transformColor(tile.color, r.transform) : tile.color;
      out = { ...tile, color: r.faded ? fadeColor(moved) : moved };
    } else {
      const moved = r.transform ? recolorContent(tile.content, r.transform) : tile.content;
      out = { ...tile, content: r.faded ? fadeContent(moved) : moved };
    }
    per.set(key, out);
  }
  return out;
}
