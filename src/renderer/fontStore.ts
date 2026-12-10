// O estado das fontes do texto, sem React nem a ponte do Electron (a página do Export HTML Canvas o leva junto do desenho). Aqui ficam o catálogo, os arquivos já lidos
// (parseFontFile), o mapeamento, o ambiente, o layout e o raster de cada campo em cache. Quem lê arquivo pela ponte, o hook e a Font Mapping lembrada vivem em fontCache.ts, que muda
// este estado por `fontState` e avisa por `notifyFonts`. Nenhuma regra mora aqui (src/core/text).
import type { Matrix } from '../core/affine';
import type { FontPayload } from '../core/exportJob';
import type { Doc, GroupElement } from '../core/document';
import type { TextField } from '../core/text/field';
import { withEmbeddedFonts, type EmbeddedFont } from '../core/text/embeddedFonts';
import { faceKey, fieldFaces, type FontEnvironment, type FontMappingPrefs, type FontStyleName } from '../core/text/fonts';
import { layoutText, type TextLayout } from '../core/text/layout';
import { rasterizeText, type TextRaster } from '../core/text/raster';
import { parseFontFile, type FontFaceInfo, type FontFile } from '../core/text/sfnt';

/** O estado mutável das fontes: só fontCache.ts (a ponte) e installFontPayload (o Worker e a página) o mudam, sempre seguido de notifyFonts. */
export const fontState = {
  catalog: [] as readonly FontFaceInfo[],
  mapping: [] as FontMappingPrefs,
  /** As fontes embutidas do documento da frente (só ele é desenhado no palco, na Library e no Properties) e a Font mapping default das Preferences. */
  activeFonts: undefined as readonly EmbeddedFont[] | undefined,
  defaultFont: '_sans',
  defaultStyle: '' as FontStyleName | '',
  /** As linhas System Default Font do arquivo lido ao abrir o programa (a janela Edit > Font Mapping sem documento não as mostra). */
  hiddenMappings: new Set<string>() as ReadonlySet<string>,
  files: new Map<string, FontFile>(),
  loading: new Map<string, Promise<void>>(),
  version: 0,
  environment: null as FontEnvironment | null,
  ready: null as Promise<void> | null,
  /** Os bytes das faces que já foram ao Worker (um readFontFile por face, não um por exportação); apagados quando o catálogo ou o mapeamento mudam. */
  faceBytes: new Map<string, Uint8Array>(),
};

const listeners = new Set<() => void>();

/** O contador sobe e o ambiente é refeito: um arquivo de fonte chegou ou o mapeamento mudou. */
export const notifyFonts = (): void => {
  fontState.version++;
  fontState.environment = null;
  for (const l of listeners) l();
};

export const subscribeFonts = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** O contador de agora (useFontTick o lê). */
export const fontVersion = (): number => fontState.version;

/** O ambiente de agora (o mesmo objeto enquanto nada muda). */
export function fontEnvironment(): FontEnvironment {
  const s = fontState;
  s.environment ??= withEmbeddedFonts({ catalog: s.catalog, files: s.files, mapping: s.mapping, defaultFont: s.defaultFont, defaultStyle: s.defaultStyle }, s.activeFonts ?? []);
  return s.environment;
}

/** O ambiente com as fontes embutidas do documento `doc` (a janela de abrir o monta antes de ele virar aba). */
export function environmentFor(doc: Doc): FontEnvironment {
  const s = fontState;
  return withEmbeddedFonts({ catalog: s.catalog, files: s.files, mapping: s.mapping, defaultFont: s.defaultFont, defaultStyle: s.defaultStyle }, doc.embeddedFonts ?? []);
}

/** Os arquivos de todas as faces do campo estão lidos (ou não existem: sem arquivo não há o que esperar). */
function fieldReady(field: TextField): boolean {
  const s = fontState;
  return fieldFaces(field, fontEnvironment()).every((f) => s.files.has(faceKey(f)) || !s.loading.has(faceKey(f)));
}

const layouts = new WeakMap<TextField, { version: number; layout: TextLayout }>();
/** O layout do campo (em cache por campo e versão do ambiente); null enquanto falta um arquivo de fonte a chegar. */
export function textLayoutOf(field: TextField): TextLayout | null {
  if (!fieldReady(field)) return null;
  const hit = layouts.get(field);
  if (hit && hit.version === fontState.version) return hit.layout;
  const layout = layoutText(field, fontEnvironment());
  layouts.set(field, { version: fontState.version, layout });
  return layout;
}

interface RasterEntry {
  base: TextRaster;
  shifted?: { dx: number; dy: number; raster: TextRaster };
}
/** Por campo, os rasters das últimas translações reduzidas (a rolagem anda por poucos restos do zoom, então cabem todos). */
const rasters = new WeakMap<TextField, Map<string, RasterEntry>>();
const RASTERS_PER_FIELD = 16;
/** O raster de que um deslocado foi tirado: as telas de pixels do desenho (contentDraw) ficam presas ao de base, não a cada deslocado. */
const rasterBases = new WeakMap<TextRaster, TextRaster>();
export const rasterBaseOf = (raster: TextRaster): TextRaster => rasterBases.get(raster) ?? raster;

/**
 * O raster do campo na matriz de tela dada (cache pelo campo e pela matriz); null enquanto falta um arquivo. com zoom inteiro, andar a vista em múltiplos do
 * zoom só desloca o raster (a grade de pixels, a de blocos do Bitmap text e a cobertura por subpixel ficam iguais): a chave guarda a translação reduzida a esse
 * resto e o raster sai deslocado, sem rasterizar o campo de novo a cada passo da rolagem.
 */
export function textRasterOf(e: GroupElement, device: Matrix, zoom: number): TextRaster | null {
  const field = e.text;
  if (!field) return null;
  const layout = textLayoutOf(field);
  if (!layout) return null;
  const version = fontState.version;
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  const m = Number.isInteger(zoom) && zoom >= 1 ? zoom : 0;
  const reduce = (t: number): number => (m > 0 ? t - m * Math.floor(t / m) : t);
  const canon: Matrix = { ...device, tx: reduce(device.tx), ty: reduce(device.ty) };
  const dx = Math.round(device.tx - canon.tx);
  const dy = Math.round(device.ty - canon.ty);
  const key = `${version}|${r(canon.a)},${r(canon.b)},${r(canon.c)},${r(canon.d)},${r(canon.tx)},${r(canon.ty)}|${r(zoom)}|${field.recolor ? JSON.stringify(field.recolor) : ''}`;
  let byKey = rasters.get(field);
  if (!byKey) rasters.set(field, (byKey = new Map()));
  let hit = byKey.get(key);
  if (!hit) {
    if (byKey.size >= RASTERS_PER_FIELD) byKey.clear();
    hit = { base: rasterizeText(field, layout, fontEnvironment(), canon, zoom) };
    byKey.set(key, hit);
  }
  if ((dx === 0 && dy === 0) || hit.base.width <= 0) return hit.base;
  if (!hit.shifted || hit.shifted.dx !== dx || hit.shifted.dy !== dy) {
    const raster = { ...hit.base, x: hit.base.x + dx, y: hit.base.y + dy };
    rasterBases.set(raster, hit.base);
    hit.shifted = { dx, dy, raster };
  }
  return hit.shifted.raster;
}

/** O layout do campo em edição (a linha vazia depois do \r final, a largura do vazio que cresce); sem cache: o campo muda a cada tecla. */
export const editLayoutOf = (field: TextField): TextLayout => layoutText(field, fontEnvironment(), { editing: true });

/**
 * No Worker (e na página do Export HTML Canvas), monta o mesmo ambiente de fontes da janela: o catálogo, o mapeamento e o padrão do payload, cada face por
 * parseFontFile(bytes, info.index, info.file) e as embutidas do documento como ativas. Nada daqui lê arquivo.
 */
export function installFontPayload(payload: FontPayload, embedded: readonly EmbeddedFont[] | undefined): void {
  const s = fontState;
  s.catalog = payload.catalog;
  s.mapping = payload.mapping;
  s.defaultFont = payload.defaultFont;
  s.defaultStyle = payload.defaultStyle;
  s.activeFonts = embedded;
  s.files.clear();
  for (const { info, bytes } of payload.faces) {
    const parsed = parseFontFile(bytes, info.index, info.file);
    if (parsed) s.files.set(faceKey(info), parsed);
  }
  s.ready = Promise.resolve();
  notifyFonts();
}
