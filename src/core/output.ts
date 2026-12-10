// O painel Output: as linhas do que uma ação não pôde fazer por inteiro (o SVG que não foi lido por inteiro, hoje). Estado do programa: fora do documento, do Desfazer e do
// .nfl, e some ao fechar o programa. A mais nova fica embaixo; ficam as últimas OUTPUT_LINE_LIMIT. Puro e imutável.

/** Quantas linhas o painel guarda; as mais antigas saem primeiro. */
export const OUTPUT_LINE_LIMIT = 1000;

/** As linhas de `lines` com as de `added` no fim, guardadas as últimas `limit`; o mesmo objeto se não há linha a somar. */
export function appendOutput(lines: readonly string[], added: readonly string[], limit: number = OUTPUT_LINE_LIMIT): readonly string[] {
  if (added.length === 0) return lines;
  const all = [...lines, ...added];
  return all.length > limit ? all.slice(all.length - limit) : all;
}
