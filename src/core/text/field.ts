// O campo de texto (Static, Dynamic e Input) como o documento o guarda. Só tipos e funções puras; o desenho, o layout e as
// fontes ficam nos outros módulos de src/core/text/. Os nomes das propriedades são os do original.
import type { Matrix } from '../affine';
import type { BitmapRecolor } from '../document';
import type { Filter } from '../filters';
import type { Box } from '../geometry';
import { isDeviceRun } from './deviceFonts';

export type TextType = 'static' | 'dynamic' | 'input';
export type TextOrientation = 'horizontal' | 'verticalRightToLeft' | 'verticalLeftToRight';
export type TextLineType = 'singleLine' | 'multiline' | 'multilineNoWrap' | 'password';
/** Os nomes do fontRenderingMode do original: device, bitmap, standard (animation), advanced (readability), customThicknessSharpness. */
export type TextRenderingMode = 'device' | 'bitmap' | 'standard' | 'advanced' | 'customThicknessSharpness';
export type TextAlignment = 'left' | 'right' | 'center' | 'justify';
export type CharacterPosition = 'normal' | 'superscript' | 'subscript';

/** Um trecho: os atributos do original (attrs) mais o que só o arquivo tem (postScript, fontKind, pitchFamily). Medidas em px (twips / 20). */
export interface TextRun {
  readonly characters: string; // UTF-16; '\r' separa parágrafos; '' só no trecho único do campo vazio
  readonly face: string; // família como veio (ou a verdadeira, quando o PostScript foi achado ao abrir)
  readonly postScript: string;
  /** O tipo de fonte do arquivo (0x40000000 ou 1), guardado como veio: não decide o desenho nem a publicação. */
  readonly fontKind: number;
  readonly pitchFamily: number;
  /** O conjunto de caracteres do Windows que o .fla traz no trecho (1..255); ausente = 0, nunca 0 nem undefined explícito. Só ida e volta ao
   *  .fla: o desenho, o layout e os painéis não o leem. */
  readonly charSet?: number;
  readonly size: number;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly fillColor: string; // canonicalColor
  readonly letterSpacing: number;
  readonly lineSpacing: number; // aceita negativo
  readonly alignment: TextAlignment;
  readonly indent: number;
  readonly leftMargin: number;
  readonly rightMargin: number;
  readonly autoKern: boolean;
  readonly characterPosition: CharacterPosition;
  readonly rotation: boolean; // Rotate (vertical)
  readonly url: string;
  readonly target: string;
}

export interface TextAccessibility {
  readonly silent: boolean;
  readonly name: string;
  readonly description: string;
  readonly shortcut: string;
  readonly tabIndex: string; // em texto, como o arquivo
}

/**
 * O que faz de um GroupElement um campo de texto. shape vazio e elements [] sempre; só matrix, pivot e locked são do elemento.
 * Os campos que o arquivo repete em cada trecho (orientação, anti-alias, Custom, Bitmap text) ficam aqui, do primeiro trecho.
 */
export interface TextField {
  readonly textType: TextType;
  /** A área do texto (sem a margem de 2 px) nas coordenadas do campo, em px na grade de twips. Static: recalculada ao abrir (resolveTexts). */
  readonly area: Box;
  readonly autoExpand: boolean;
  readonly orientation: TextOrientation;
  readonly lineType: TextLineType; // 0x0018 de um Static vira 'multiline' e fica (não muda o desenho)
  readonly renderingMode: TextRenderingMode;
  readonly antiAliasThickness: number;
  readonly antiAliasSharpness: number;
  readonly selectable: boolean; // Static: marks2 bit 0; Dynamic/Input: sem 0x0080
  readonly renderAsHTML: boolean;
  readonly border: boolean;
  readonly scrollable: boolean;
  readonly name: string;
  readonly variableName: string;
  readonly maxCharacters: number;
  readonly embedRanges: readonly number[]; // crescente; 0x0020 = [1, 2, 3, 4]
  readonly embeddedCharacters: string;
  /** Ausente = sem bloco (u32 0); nunca undefined explícito. */
  readonly accessibility?: TextAccessibility;
  /** ≥ 1 trecho. */
  readonly runs: readonly TextRun[];
  /** Filtros do campo (Drop Shadow, Blur, Glow, Bevel...), na ordem. Ausente = nenhum; nunca [] nem undefined explícito. */
  readonly filters?: readonly Filter[];
  /** Só para desenhar (applyColorEffects, fadeContent), como BitmapRef.recolor: nunca no documento, no Desfazer nem no .nfl. */
  readonly recolor?: BitmapRecolor;
}

/** A margem que o original põe em volta da área do texto: o campo que se vê e se seleciona tem 2 px a mais de cada lado. */
export const FIELD_MARGIN = 2;

/** O texto inteiro (concatenação dos trechos). */
export function textOf(field: TextField): string {
  return field.runs.map((run) => run.characters).join('');
}

/** A caixa do campo: a área com 2 px a mais de cada lado (o que o original chama box e o que o destaque contorna). */
export function fieldBox(field: TextField): Box {
  const { minX, minY, maxX, maxY } = field.area;
  return { minX: minX - FIELD_MARGIN, minY: minY - FIELD_MARGIN, maxX: maxX + FIELD_MARGIN, maxY: maxY + FIELD_MARGIN };
}

/** O desenho de cada trecho: device (Use device fonts, fonte de dispositivo, Dynamic/Input sem embutidos), bitmap, animation, readability, custom. */
export type TextDrawMode = 'device' | 'bitmap' | 'animation' | 'readability' | 'custom';

/** O campo tem caracteres embutidos (Character Embedding): faixa marcada ou letras listadas. */
export const hasEmbeddedCharacters = (field: TextField): boolean => field.embedRanges.length > 0 || field.embeddedCharacters !== '';

/**
 * O tipo de fonte que o Flush grava nas fontes de dispositivo (_sans, _serif, _typewriter). Os arquivos do original trazem 1 em qualquer família escolhida na
 * interface: o valor só vai e volta ao .fla e ao .nfl, nada que se desenha ou publica depende dele (o nome da família é que diz o que é de dispositivo).
 */
export const DEVICE_FONT_KIND = 1;

/** O desenho de um trecho. O tipo de fonte (`fontKind`) não entra: dois trechos que só diferem nele desenham igual. */
export function drawModeOf(field: TextField, run: TextRun): TextDrawMode {
  // Dynamic e Input sem caracteres embutidos usam sempre o texto do sistema, qualquer que seja o anti-alias (r-dyn).
  if (field.textType !== 'static' && !hasEmbeddedCharacters(field)) return 'device';
  if (field.renderingMode === 'device' || isDeviceRun(run)) return 'device';
  switch (field.renderingMode) {
    case 'bitmap':
      return 'bitmap';
    case 'standard':
      return 'animation';
    case 'customThicknessSharpness':
      return 'custom';
    default:
      return 'readability';
  }
}

/** Static com algum link: o original o monta como HTML (a família só no 1º trecho de cada parágrafo). */
export const isHtmlStatic = (field: TextField): boolean => field.textType === 'static' && field.runs.some((run) => run.url !== '');

/** O parágrafo desenha na família do 1º trecho dele: o Static com link e o Dynamic com Render as HTML (fora da edição e no SWF). */
export const drawsInFirstFamily = (field: TextField): boolean => isHtmlStatic(field) || (field.textType === 'dynamic' && field.renderAsHTML);

/** Dynamic sem Render as HTML: um formato só (a mudança de letra vale para o campo inteiro). */
export const isSingleFormat = (field: TextField): boolean => field.textType === 'dynamic' && !field.renderAsHTML;

// 3ª corrida (r-xform, r-xform2, r-vertical): quando o readability e o Custom perdem a cor de subpixel.

/** |c| máximo na tela com cor de subpixel: o original muda entre 0,306 (cor) e 0,344 (cinza) sem isolar o ponto; 1/3 separa todos os casos vistos. */
export const SUBPIXEL_SKEW_LIMIT = 1 / 3;

/**
 * A letra fica de pé e sem espelho na tela: `screen` = campo → pixels de tela (a matriz do elemento composta com o zoom, sem rolagem).
 * Rotação (mesmo 0,2°), inclinação vertical, espelho e o Rotate do vertical perdem a cor; escala e inclinação leve mantêm. Pura; não olha o modo.
 */
export function hasSubpixelColor(screen: Matrix): boolean {
  return Math.abs(screen.b) < 1e-9 && screen.a > 0 && screen.d > 0 && Math.abs(screen.c) <= SUBPIXEL_SKEW_LIMIT;
}

/**
 * O desenho do trecho na tela: drawModeOf, e 'readability' ou 'custom' com `gray: true` quando a matriz de tela não tem cor de subpixel.
 * 'device' e 'bitmap' nunca mudam (device/ClearType com transformação não foi conferido; o Bitmap text não tem subpixel).
 */
export function screenDrawMode(field: TextField, run: TextRun, screen: Matrix): { readonly mode: TextDrawMode; readonly gray: boolean } {
  const mode = drawModeOf(field, run);
  return { mode, gray: (mode === 'readability' || mode === 'custom') && !hasSubpixelColor(screen) };
}
