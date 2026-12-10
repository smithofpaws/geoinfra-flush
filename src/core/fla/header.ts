// Cabeçalho do `Contents` de um .fla binário: a versão u16, os zeros e a versão do corpo (o byte de versão do primeiro
// CDocumentPage). O formato de antes do CS3 grava 0x0138 + 17 zeros e corpo 0x16; o CS3, 0x013f + 21 zeros e corpo 0x17; o Save As "CS3" do
// original novo, 0x0143 + 25 e 0x18; o original novo, 0x0147 + 29 e 0x19. Tabelas, sem `if` por formato.

/** A versão do corpo do Contents: o byte de versão do primeiro CDocumentPage. */
export type FlaBodyVersion = 0x16 | 0x17 | 0x18 | 0x19;

export interface FlaFormat {
  /** u16 do começo do Contents. */
  readonly version: number;
  /** Quantos zeros vêm depois da versão: 17, 21, 25 ou 29. */
  readonly zeros: number;
  /** 2 + zeros: onde está a classe CDocumentPage. */
  readonly sceneListAt: number;
  readonly body: FlaBodyVersion;
}

export type FlaHeaderVerdict =
  | { readonly ok: true; readonly format: FlaFormat }
  | { readonly ok: false; readonly reason: 'other-version' | 'unexpected-format'; readonly offset: number };

/** Faixas de versão e o número de zeros de cada uma. Fora delas, é outra versão do formato. */
export const HEADER_ZEROS: readonly { readonly from: number; readonly to: number; readonly zeros: number }[] = [
  { from: 0x0136, to: 0x0139, zeros: 17 },
  { from: 0x013a, to: 0x013f, zeros: 21 },
  { from: 0x0140, to: 0x0143, zeros: 25 },
  { from: 0x0144, to: 0x0147, zeros: 29 },
];

/** A versão de cabeçalho mais nova que cada corpo aceita (o original abre o corpo se a versão do cabeçalho for a dele ou mais velha). */
export const NEWEST_HEADER_OF_BODY: Readonly<Record<FlaBodyVersion, number>> = { 0x16: 0x0139, 0x17: 0x013f, 0x18: 0x0144, 0x19: 0x0147 };

/** O corpo mais velho que o leitor sabe ler. Abaixo (os formatos de antes) é outra versão. */
const OLDEST_BODY = 0x16;
const NEWEST_BODY = 0x19;

/** A classe do primeiro registro de cena: `ff ff`, u16 1, u16 13 e "CDocumentPage"; o byte seguinte é a versão do corpo. */
export const SCENE_CLASS: readonly number[] = [0xff, 0xff, 0x01, 0x00, 0x0d, 0x00, ...Array.from('CDocumentPage', (c) => c.charCodeAt(0))];

/** Classifica o começo do Contents. Pura, não lança e não lê além do Contents. */
export function readFlaHeader(contents: Uint8Array): FlaHeaderVerdict {
  if (contents.length < 2) return { ok: false, reason: 'other-version', offset: 0 };
  const version = contents[0]! | (contents[1]! << 8);
  const band = HEADER_ZEROS.find((b) => version >= b.from && version <= b.to);
  if (!band) return { ok: false, reason: 'other-version', offset: 0 };
  const sceneListAt = 2 + band.zeros;
  for (let i = 2; i < sceneListAt; i++) {
    if (i >= contents.length || contents[i] !== 0) return { ok: false, reason: 'unexpected-format', offset: i };
  }
  for (let i = 0; i < SCENE_CLASS.length; i++) {
    if (contents[sceneListAt + i] !== SCENE_CLASS[i]) return { ok: false, reason: 'unexpected-format', offset: sceneListAt + i };
  }
  const body = contents[sceneListAt + SCENE_CLASS.length];
  if (body === undefined) return { ok: false, reason: 'unexpected-format', offset: sceneListAt + SCENE_CLASS.length };
  const bodyAt = sceneListAt + SCENE_CLASS.length;
  if (body < OLDEST_BODY) return { ok: false, reason: 'other-version', offset: bodyAt };
  if (body > NEWEST_BODY) return { ok: false, reason: 'unexpected-format', offset: bodyAt };
  if (version > NEWEST_HEADER_OF_BODY[body as FlaBodyVersion]) return { ok: false, reason: 'unexpected-format', offset: 0 };
  return { ok: true, format: { version, zeros: band.zeros, sceneListAt, body: body as FlaBodyVersion } };
}
