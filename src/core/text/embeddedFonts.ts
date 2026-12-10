// Fontes embutidas no .nfl (Modify > Document > Embed fonts, só do Flush): o que embutir, a face tirada do arquivo e o ambiente com as
// embutidas mandando. O processo principal só lê e entrega os bytes; a regra mora aqui. Decisões.
import { crc32 } from '../crc32';
import type { Doc } from '../document';
import { DEVICE_FONT_KIND } from './field';
import { cjkFallbackFace, faceKey, isCjk, isDeviceName, resolveFace, type FontEnvironment } from './fonts';
import { parseFontFile, readFontFaces, singleFaceFont, type FontFaceInfo, type FontFile } from './sfnt';
import { forEachText } from './walk';

export interface EmbeddedFont {
  readonly postScript: string;
  readonly family: string;
  readonly style: string;
  /** O arquivo sfnt de uma face (a coleção já reduzida à face usada). Nunca mudado por ninguém: o Desfazer guarda o mesmo array. */
  readonly bytes: Uint8Array;
}

/** Prefixo de FontFaceInfo.file das embutidas. */
export const EMBEDDED_FONT_FILE = 'nfl-font:';

const infoCache = new WeakMap<EmbeddedFont, FontFaceInfo | null>();
/** O arquivo lido de cada embutida (os bytes nunca mudam: o ambiente é refeito a cada edição do documento e não pode reler fontes de MB). */
const fileCache = new WeakMap<EmbeddedFont, FontFile | null>();

/** A face da fonte embutida (file = `nfl-font:<crc32>-<tamanho>`, index 0); null se os bytes não são uma fonte com exatamente uma face. */
export function embeddedFaceInfo(font: EmbeddedFont): FontFaceInfo | null {
  if (infoCache.has(font)) return infoCache.get(font)!;
  const file = `${EMBEDDED_FONT_FILE}${crc32(font.bytes).toString(16).padStart(8, '0')}-${font.bytes.length}`;
  const faces = readFontFaces((o, l) => font.bytes.subarray(o, o + l), font.bytes.length, file);
  const info = faces.length === 1 && faces[0]!.index === 0 ? faces[0]! : null;
  infoCache.set(font, info);
  return info;
}

/** O ambiente com as embutidas mandando: elas primeiro no catálogo; as do sistema com o mesmo PostScript saem; os arquivos delas lidos. O mesmo env sem embutidas. */
export function withEmbeddedFonts(env: FontEnvironment, fonts: readonly EmbeddedFont[]): FontEnvironment {
  if (fonts.length === 0) return env;
  const infos: FontFaceInfo[] = [];
  const files = new Map(env.files);
  for (const font of fonts) {
    const info = embeddedFaceInfo(font);
    if (!info) continue;
    if (!fileCache.has(font)) fileCache.set(font, parseFontFile(font.bytes, 0, info.file));
    const parsed = fileCache.get(font) ?? null;
    if (!parsed) continue;
    infos.push(info);
    files.set(faceKey(info), parsed);
  }
  if (infos.length === 0) return env;
  const taken = new Set(infos.map((i) => i.postScript));
  return { ...env, catalog: [...infos, ...env.catalog.filter((f) => !taken.has(f.postScript))], files };
}

/**
 * O que embutir: a face de cada trecho achada (não de dispositivo, não substituta, a referência "Nome*" pela família do trecho), a de reserva CJK
 * quando algum campo tem letra CJK, e a face de cada item de fonte que não é de dispositivo; ordem do primeiro uso (cenas, símbolos, itens), sem repetir.
 */
export function facesToEmbed(doc: Doc, env: Pick<FontEnvironment, 'catalog' | 'mapping' | 'defaultFont' | 'defaultStyle'>): readonly FontFaceInfo[] {
  const out = new Map<string, FontFaceInfo>();
  forEachText(doc, (e) => {
    const field = e.text!;
    // Use device fonts: o campo desenha com a fonte da máquina, não há "fonte usada" com arquivo próprio.
    if (field.renderingMode === 'device') return;
    for (const run of field.runs) {
      if (run.characters === '' && field.runs.length > 1) continue;
      const device = run.fontKind === DEVICE_FONT_KIND || isDeviceName(run.postScript) || isDeviceName(run.face);
      if (!device) {
        const face = resolveFace(run, env);
        if (face && !face.missing) out.set(faceKey(face.info), face.info);
      }
      if ([...run.characters].some((c) => isCjk(c.codePointAt(0)!))) {
        const cjk = cjkFallbackFace(env.catalog);
        if (cjk) out.set(faceKey(cjk), cjk);
      }
    }
  });
  for (const item of doc.media ?? []) {
    if (item.kind !== 'font' || isDeviceName(item.font) || isDeviceName(item.family)) continue;
    const info = env.catalog.find((f) => f.postScript === item.font);
    if (info) out.set(faceKey(info), info);
  }
  return [...out.values()];
}

/** A embutida feita do arquivo do sistema (singleFaceFont na face info.index). */
export function embeddedFontFrom(info: FontFaceInfo, fileBytes: Uint8Array): EmbeddedFont | null {
  const bytes = singleFaceFont(fileBytes, info.index);
  return bytes ? { postScript: info.postScript, family: info.family, style: info.style, bytes } : null;
}

/** A embutida que o documento já tem para a face (info.file com o prefixo): reaproveitada no Save numa máquina sem a fonte. */
export function embeddedFontOf(doc: Doc, info: FontFaceInfo): EmbeddedFont | null {
  if (!info.file.startsWith(EMBEDDED_FONT_FILE)) return null;
  return doc.embeddedFonts?.find((f) => embeddedFaceInfo(f)?.file === info.file) ?? null;
}
