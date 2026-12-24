// Versões de registro do .fla binário: uma tabela por classe com o que muda de uma versão para outra. O registro diz a
// própria versão (o byte depois da marca do objeto), então o leitor escolhe o layout por esse byte, não pelo cabeçalho do Contents: um
// arquivo misturado (páginas velhas num Contents novo, o Save incremental) também abre. Versão nova entra aqui (depois).
// Medido nos 105 pares do Save As "CS3" e nos 14 arquivos do usuário.
import type { FlaBodyVersion } from './header';

/** Os bytes de um registro de cena ou de símbolo no Contents depois do nome do item, por versão do corpo. */
export const PAGE_RECORD_TAIL: Readonly<Record<FlaBodyVersion, number>> = { 0x16: 276, 0x17: 310, 0x18: 335, 0x19: 337 };

/** A marca do registro de mídia (bitmap e som) no Contents, por versão do corpo. */
export const MEDIA_TAG_OF_BODY: Readonly<Record<FlaBodyVersion, number>> = { 0x16: 0x06, 0x17: 0x06, 0x18: 0x06, 0x19: 0x07 };
/** Os bytes que antecedem o tipo da mídia no registro: o corpo 0x16 não traz a CString vazia que os outros trazem no meio. */
export const MEDIA_FIELDS_MARK: Readonly<Record<FlaBodyVersion, readonly number[]>> = {
  0x16: [0xff, 0xff, 0xff, 0xff, 0x00, 0x01, 0x00, 0x00, 0x00],
  0x17: [0xff, 0xff, 0xff, 0xff, 0x00, 0xff, 0xfe, 0xff, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00],
  0x18: [0xff, 0xff, 0xff, 0xff, 0x00, 0xff, 0xfe, 0xff, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00],
  0x19: [0xff, 0xff, 0xff, 0xff, 0x00, 0xff, 0xfe, 0xff, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00],
};
export const MEDIA_RECORD_VERSIONS: readonly number[] = [0x06, 0x07];

/**
 * CPicPage: o byte depois da marca (a página é um objeto com a base: `flags2` como em BASE_RECORD). `field` = a marca dos campos do fim (número das próximas camada e pasta, quadro atual e guias) e `currentFrame`
 * os bytes do quadro atual: u32 (0x04 e 0x05) ou nenhum (0x02, que não o guarda: o original abre no quadro 1).
 */
export const PAGE_RECORD: Readonly<Record<number, { readonly flags2: boolean; readonly field: number; readonly currentFrame: 0 | 4 }>> = {
  0x02: { flags2: false, field: 0x05, currentFrame: 0 },
  0x04: { flags2: true, field: 0x07, currentFrame: 4 },
  0x05: { flags2: true, field: 0x07, currentFrame: 4 },
};
/** O começo comum de todo objeto de página (a base): `flags2` = o u16 depois do ponto de transformação (a base 0x02, do formato de antes do CS3, não o traz). */
export const BASE_RECORD: Readonly<Record<number, { readonly flags2: boolean }>> = { 0x02: { flags2: false }, 0x04: { flags2: true }, 0x05: { flags2: true } };
/** As versões de base, para a ressincronização reconhecer o começo de um objeto. */
export const BASE_VERSIONS: readonly number[] = Object.keys(BASE_RECORD).map(Number);

/** CPicLayer: a versão e o que vem depois do fim do registro (bytes de cauda). */
export const LAYER_RECORD: Readonly<Record<number, { readonly tail: number }>> = { 0x0b: { tail: 2 }, 0x0d: { tail: 3 } };

/**
 * CPicFrame: a marca do fim do quadro. `firstBlock` = o tamanho do primeiro bloco depois do rótulo (o script vem depois dele) e `lead` o
 * primeiro byte desse bloco, que a ressincronização usa como assinatura (`lead 00 00 00 01 00 00 00` e zeros). `lastBlock` = o bloco que
 * fecha o quadro: 20 bytes com o Custom Ease (os bytes 12 a 19 dizem "uma só curva" e "ligado") ou 12 (0x17, sem ele).
 */
export const FRAME_RECORD: Readonly<Record<number, { readonly firstBlock: number; readonly lead: number; readonly lastBlock: number }>> = {
  0x17: { firstBlock: 16, lead: 0x04, lastBlock: 12 },
  0x18: { firstBlock: 16, lead: 0x04, lastBlock: 20 },
  0x1a: { firstBlock: 20, lead: 0x05, lastBlock: 20 },
  0x1d: { firstBlock: 20, lead: 0x05, lastBlock: 20 },
};

/**
 * Os dados de forma do CPicShape (antes da matriz), como cada versão os grava.
 * `straightEdgeByte`: a reta traz um byte a mais depois dos pontos. `strokeStyle`: `full` = cor, espessura, 10 bytes de estilo e o preenchimento do
 * traço; `short` = cor, espessura e 4 bytes (traço e padrão), sem o preenchimento (o formato de antes do CS3 não tem ponta, junção, hinting,
 * escala nem gradiente no traço). `gradientFocal`: o gradiente traz o foco (i32) e as marcas (u32). `cubicRuns`: `chain` = cada trecho com a
 * cadeia das quadráticas e as marcas; `points` = só os 4 pontos (32 bytes).
 */
export interface ShapeDataLayout {
  readonly straightEdgeByte: boolean;
  readonly strokeStyle: 'full' | 'short';
  readonly gradientFocal: boolean;
  readonly cubicRuns: 'chain' | 'points';
}
export const SHAPE_RECORD: Readonly<Record<number, ShapeDataLayout>> = {
  0x02: { straightEdgeByte: false, strokeStyle: 'short', gradientFocal: false, cubicRuns: 'points' },
  0x03: { straightEdgeByte: false, strokeStyle: 'full', gradientFocal: true, cubicRuns: 'points' },
  0x06: { straightEdgeByte: true, strokeStyle: 'full', gradientFocal: true, cubicRuns: 'chain' },
};

/**
 * A instância (CPicSymbol, CPicSprite, CPicButton): `filters` = o registro traz a lista de filtros e o Blending (o 0x0e, do formato de antes do CS3, não os
 * traz e acaba no item da Library); `tail` = os bytes depois do Blending (o 0x16 traz o bloco longo de Cache as bitmap e matrizes de cor).
 */
export const INSTANCE_RECORD: Readonly<Record<number, { readonly filters: boolean; readonly tail: number }>> = {
  0x0e: { filters: false, tail: 0 },
  0x13: { filters: true, tail: 2 },
  0x16: { filters: true, tail: 2 + 64 + 38 },
};

/**
 * CPicText: `zeroBeforeRuns` = um byte 0 entre o fim dos campos e a contagem de trechos (o 0x0d do CS3 e o 0x0c do formato de antes não o trazem).
 * `filters` = o registro fecha com a lista de filtros do campo e dois bytes (o 0x0c não traz: o formato de antes não tem filtro de texto).
 */
export const TEXT_RECORD: Readonly<Record<number, { readonly zeroBeforeRuns: boolean; readonly filters: boolean }>> = {
  0x0c: { zeroBeforeRuns: false, filters: false },
  0x0d: { zeroBeforeRuns: false, filters: true },
  0x0e: { zeroBeforeRuns: true, filters: true },
};

/**
 * Os atributos de um trecho: `shortStrings` = o tamanho das CStrings (face, link e alvo) é um u8 e as letras vêm em UTF-16 sem o `ff fe ff`,
 * e o registro não traz o nome PostScript nem o tipo da fonte (o 0x0c do CS3 e o 0x0a do formato de antes; a fonte se acha pela face, o negrito e o
 * itálico). `antiAlias` = o registro termina com o modo de anti-alias, a espessura, a nitidez e o segundo link (o 0x0a não os traz: anti-alias standard).
 */
export const RUN_ATTRIBUTES_RECORD: Readonly<Record<number, { readonly shortStrings: boolean; readonly antiAlias: boolean }>> = {
  0x0a: { shortStrings: true, antiAlias: false },
  0x0c: { shortStrings: true, antiAlias: true },
  0x0f: { shortStrings: false, antiAlias: true },
};

/** O byte de tipo do registro de mídia no Contents: o bitmap é 0x03 no corpo 0x16/0x17/0x18 e 0x04 no 0x19; o som é 0x09 no corpo 0x16 e 0x0a nos outros. */
export const MEDIA_KIND: Readonly<Record<number, 'bitmap' | 'sound'>> = { 0x03: 'bitmap', 0x04: 'bitmap', 0x09: 'sound', 0x0a: 'sound' };

/** CPicSwf (a instância de um clipe compilado): `tail` = os bytes depois do XML do componente (a versão 0x06 é a do formato de antes do CS3; a 0x07, a do CS3). */
export const SWF_RECORD: Readonly<Record<number, { readonly tail: number }>> = { 0x06: { tail: 0 }, 0x07: { tail: 1 } };

/** O byte de tipo do registro de mídia que marca um clipe compilado (CSwfPage, o componente do original anterior ao CS3), por corpo; os outros corpos não foram vistos. */
export const COMPILED_CLIP_KIND: Readonly<Partial<Record<FlaBodyVersion, number>>> = { 0x16: 0x05, 0x17: 0x06 };

/**
 * O bloco que segue o byte de marca (0x08 no Movie Clip e na tela, 0x0b no botão) depois da instância: começa por um u32 de versão e o resto tem `rest` bytes
 * (a versão 4 tem 12 bytes; a 5, 16). Medido nos 6 arquivos de telas do CS3.
 */
export const INSTANCE_BLOCK: Readonly<Record<number, { readonly rest: number }>> = { 4: { rest: 12 }, 5: { rest: 16 } };

/**
 * Um parâmetro de componente da tela: a versão do registro, se cada valor traz o u16 de tipo depois do texto (`valueType`; o 0x05, do formato de antes do CS3,
 * não o traz) e os bytes depois da lista de valores (o 0x07 não traz, o 0x08 traz 4).
 */
export const SCREEN_PARAM_RECORD: Readonly<Record<number, { readonly valueType: boolean; readonly afterValues: number }>> = {
  0x05: { valueType: false, afterValues: 0 },
  0x07: { valueType: true, afterValues: 0 },
  0x08: { valueType: true, afterValues: 4 },
};

/** O item de vídeo embutido da Library (registro de mídia sem campos depois da marca) e a instância dele na página. */
export const MEDIA_VIDEO_CLASS = 'CMediaVideoStream';
export const PIC_VIDEO_CLASS = 'CPicVideoStream';
