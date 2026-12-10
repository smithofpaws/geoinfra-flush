// As fontes do texto no renderer, o lado que fala com o resto do programa: lê o catálogo e os arquivos pela ponte (window.host), guarda o mapeamento lembrado da Font Mapping, monta o
// payload do Worker e dá o hook que faz a interface redesenhar. O estado, o ambiente, o layout e o raster de cada campo vivem em fontStore.ts (sem React nem ponte, a página do Export HTML
// Canvas o leva); aqui se muda esse estado e se avisa. Nenhuma regra mora aqui (src/core/text). Precedente: bitmapCache.ts.
import { useSyncExternalStore } from 'react';
import type { FontPayload } from '../core/exportJob';
import type { Doc } from '../core/document';
import { embeddedFontFrom, embeddedFontOf, EMBEDDED_FONT_FILE, facesToEmbed, type EmbeddedFont } from '../core/text/embeddedFonts';
import { facesNeeded, faceKey, fontMappingPrefsText, parseFontMappingPrefs, resolveFace, startupHiddenMappings, unhideMappings, type FontEnvironment, type FontMappingPrefs, type FontMappingRow, type FontStyleName } from '../core/text/fonts';
import { newTextRun, type TextToolAttributes } from '../core/text/textTool';
import { parseFontFile, type FontFaceInfo, type FontFile } from '../core/text/sfnt';
import { environmentFor, fontEnvironment, fontState, fontVersion, notifyFonts, subscribeFonts } from './fontStore';

export { editLayoutOf, fontEnvironment, installFontPayload, rasterBaseOf, textLayoutOf, textRasterOf } from './fontStore';

/** O contador que sobe quando um arquivo de fonte chega ou o mapeamento muda: quem desenha o põe nas dependências do efeito. */
export function useFontTick(): number {
  return useSyncExternalStore(subscribeFonts, fontVersion);
}

/** As embutidas do documento da frente (o App chama ao trocar de documento); o palco desenha de novo. */
export function setActiveDocumentFonts(fonts: readonly EmbeddedFont[] | undefined): void {
  if (fonts === fontState.activeFonts) return;
  fontState.activeFonts = fonts;
  notifyFonts();
}

/** Preferences > Text > Font mapping default e Style (o que "System Default Font" quer dizer). */
export function setFontDefaults(font: string, style: FontStyleName | ''): void {
  if (font === fontState.defaultFont && style === fontState.defaultStyle) return;
  fontState.defaultFont = font;
  fontState.defaultStyle = style;
  notifyFonts();
}

/** As linhas escondidas da janela Font Mapping sem documento. */
export const hiddenFontMappings = (): ReadonlySet<string> => fontState.hiddenMappings;

/** O catálogo e o mapeamento lembrado já lidos (uma vez), para as janelas que listam fontes. */
export async function loadedFontCatalog(): Promise<readonly FontFaceInfo[]> {
  await loadCatalog();
  return fontState.catalog;
}

/**
 * O catálogo e os arquivos das `faces` lidos (o que o texto do SVG mede antes do plano do Import); devolve o ambiente de agora, com as fontes embutidas do documento da frente. A face que
 * não abre fica sem arquivo (o campo cai nas medidas de reserva).
 */
export async function ensureFontFaces(faces: readonly FontFaceInfo[]): Promise<FontEnvironment> {
  await loadCatalog();
  await Promise.all(faces.map(loadFace));
  return fontEnvironment();
}

/** Lê o catálogo do sistema e o mapeamento lembrado, uma vez. Sem a ponte (roteiros e testes) o catálogo fica vazio. */
function loadCatalog(): Promise<void> {
  fontState.ready ??= (async () => {
    const api = window.host;
    try {
      fontState.catalog = (await api?.listFonts?.()) ?? [];
      fontState.mapping = parseFontMappingPrefs((await api?.getFontMapping?.()) ?? null);
      fontState.hiddenMappings = startupHiddenMappings(fontState.mapping);
    } catch {
      fontState.catalog = [];
    }
    fontState.environment = null;
  })();
  return fontState.ready;
}

/** O arquivo de uma face: lê os bytes pela ponte e monta o FontFile; guarda o mesmo arquivo uma vez só. */
function loadFace(info: FontFaceInfo): Promise<void> {
  const { files, loading } = fontState;
  const key = faceKey(info);
  // A embutida já vem lida junto do ambiente (withEmbeddedFonts).
  if (files.has(key) || info.file.startsWith(EMBEDDED_FONT_FILE)) return Promise.resolve();
  let p = loading.get(key);
  if (!p) {
    p = (async () => {
      try {
        const bytes = await window.host?.readFontFile?.(info.file);
        const parsed = bytes ? parseFontFile(bytes, info.index, info.file) : null;
        if (parsed) {
          files.set(key, parsed);
          notifyFonts();
        }
      } catch {
        // a face que não abre fica sem arquivo: o campo cai na substituta que existir
      } finally {
        loading.delete(key);
      }
    })();
    loading.set(key, p);
  }
  return p;
}

/** Lê o catálogo (uma vez), o mapeamento lembrado e os arquivos que o documento pede; devolve o ambiente pronto. */
export async function ensureFonts(doc: Doc): Promise<FontEnvironment> {
  await loadCatalog();
  // O documento que abre (ainda sem ser a aba da frente) traz as embutidas dele: elas mandam já no layout da abertura.
  const own = environmentFor(doc);
  const needed = facesNeeded(doc, own);
  await Promise.all(needed.map(loadFace));
  return doc.embeddedFonts?.length ? environmentFor(doc) : fontEnvironment();
}

/** O ambiente que o compare monta com o que o main leu (a página não tem a ponte): o catálogo e os arquivos já abertos, sem mapeamento lembrado. */
export function installFonts(cat: readonly FontFaceInfo[], parsed: ReadonlyMap<string, FontFile>): void {
  fontState.catalog = cat;
  fontState.mapping = [];
  fontState.files.clear();
  fontState.faceBytes.clear();
  for (const [key, font] of parsed) fontState.files.set(key, font);
  fontState.ready = Promise.resolve();
  notifyFonts();
}

/** Grava o mapeamento lembrado (preferência do programa) e muda o ambiente: o palco desenha de novo. */
export function setFontMapping(prefs: FontMappingPrefs, rows?: readonly FontMappingRow[]): void {
  fontState.mapping = prefs;
  fontState.faceBytes.clear();
  // A linha que a sessão gravou de novo volta à janela sem documento (até fechar o programa).
  if (rows) fontState.hiddenMappings = unhideMappings(fontState.hiddenMappings, rows);
  window.host?.setFontMapping?.(fontMappingPrefsText(prefs));
  notifyFonts();
}

/** A face dos atributos da Text lida antes do primeiro clique (o campo novo mede a linha com ela). */
export async function ensureRunFont(attrs: TextToolAttributes): Promise<FontEnvironment> {
  await loadCatalog();
  const face = resolveFace(newTextRun(attrs, '#000000', fontState.catalog), fontEnvironment()); // doc-color: cor qualquer, só para achar a face
  if (face) await loadFace(face.info);
  return fontEnvironment();
}

/**
 * As fontes que o Save grava com Embed fonts ligado (facesToEmbed): a embutida que o documento já tem (a máquina sem a fonte) ou o arquivo do sistema
 * reduzido à face usada. A face que não se lê fica de fora.
 */
export async function collectEmbeddedFonts(doc: Doc): Promise<readonly EmbeddedFont[]> {
  await loadCatalog();
  const env = environmentFor(doc);
  const out: EmbeddedFont[] = [];
  for (const info of facesToEmbed(doc, env)) {
    const kept = embeddedFontOf(doc, info);
    if (kept) {
      out.push(kept);
      continue;
    }
    try {
      const bytes = await window.host?.readFontFile?.(info.file);
      const font = bytes ? embeddedFontFrom(info, bytes) : null;
      if (font) out.push(font);
    } catch {
      // a face que não abre não vai no arquivo
    }
  }
  return out;
}

/**
 * O payload de cada documento enquanto nada das fontes muda (`version`): o mesmo objeto, sem percorrer o documento atrás das faces de novo (facesNeeded leva
 * ~12 ms no documento grande). É também a chave das fontes no memo dos SWF prontos (createSwfMemo).
 */
const payloads = new WeakMap<Doc, { readonly version: number; readonly payload: FontPayload }>();

/**
 * O que o Worker de exportação precisa para desenhar o texto como a janela: o catálogo e o mapeamento já lidos, a fonte padrão das Preferences e os bytes
 * (readFontFile) das faces que facesNeeded(doc, ambiente do doc) pede. As embutidas do `.nfl` não vão aqui: viajam no `doc` e o Worker as lê pelo
 * withEmbeddedFonts de sempre. Face que a janela não consegue ler também falta no Worker (o mesmo desenho).
 */
export async function exportFontPayload(doc: Doc): Promise<FontPayload> {
  await loadCatalog();
  const hit = payloads.get(doc);
  if (hit && hit.version === fontState.version) return hit.payload;
  const at = fontState.version;
  const faces: { info: FontFaceInfo; bytes: Uint8Array }[] = [];
  for (const info of facesNeeded(doc, environmentFor(doc))) {
    if (info.file.startsWith(EMBEDDED_FONT_FILE)) continue;
    const key = faceKey(info);
    let bytes = fontState.faceBytes.get(key);
    if (!bytes) {
      try {
        bytes = (await window.host?.readFontFile?.(info.file)) ?? undefined;
        if (bytes) fontState.faceBytes.set(key, bytes);
      } catch {
        // a face que não abre fica fora: o campo cai na substituta que existir, como na janela
      }
    }
    if (bytes) faces.push({ info, bytes });
  }
  const { catalog, mapping, defaultFont, defaultStyle } = fontState;
  const payload: FontPayload = { catalog, mapping, defaultFont, defaultStyle, faces };
  // Um arquivo de fonte que chegou durante a leitura muda o ambiente: o payload só fica guardado para a versão em que foi montado.
  if (fontState.version === at) payloads.set(doc, { version: at, payload });
  return payload;
}

/**
 * O catálogo mudou (o OK da Font Mapping guardou ou apagou arquivos de <userData>/fonts): zera o que foi lido, esquece os arquivos dos caminhos `changedFiles`
 * (o mesmo nome pode ser regravado com outros bytes), lê o catálogo de novo e avisa. Devolve o catálogo novo.
 */
export async function refreshFontCatalog(changedFiles: readonly string[]): Promise<readonly FontFaceInfo[]> {
  const changed = new Set(changedFiles);
  for (const key of [...fontState.files.keys()]) if (changed.has(key.slice(0, key.lastIndexOf('#')))) fontState.files.delete(key);
  for (const key of [...fontState.faceBytes.keys()]) if (changed.has(key.slice(0, key.lastIndexOf('#')))) fontState.faceBytes.delete(key);
  for (const key of [...fontState.loading.keys()]) if (changed.has(key.slice(0, key.lastIndexOf('#')))) fontState.loading.delete(key);
  fontState.ready = null;
  await loadCatalog();
  notifyFonts();
  return fontState.catalog;
}
