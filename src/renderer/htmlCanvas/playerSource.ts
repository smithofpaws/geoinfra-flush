// Export HTML Canvas: o código do player que vai em cada página. É o build IIFE minificado de htmlCanvas/page.ts, que o plugin `html-canvas-player` do vite.config.ts entrega como
// texto pelo módulo virtual; o import dinâmico o deixa num pedaço à parte do bundle (só a primeira exportação de HTML o carrega).

/** O código do player da página (o mesmo build que a janela, o Worker e o MCP põem no arquivo). */
export async function loadPlayerSource(): Promise<string> {
  return (await import('virtual:html-canvas-player')).default;
}
