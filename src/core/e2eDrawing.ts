// Com que desenho um roteiro de interface abre o programa. No Linux a placa de vídeo muda de leve a borda suavizada de uma forma quando o
// preenchimento é selecionado (contorno hairline a 100%: 335 pixels fora da grade de pontos, até 24 de 255 por canal; por software, 0), e
// a medida dos pontos conferiria o arredondamento da placa no lugar da regra do programa. SEM `import` de valor: o script de e2e o
// carrega direto pelo Node, que apaga os tipos.

/** As chaves do Chromium que fazem o processador desenhar a página e o canvas, sem a placa de vídeo. */
export const SOFTWARE_DRAWING: readonly string[] = ['--disable-gpu', '--disable-accelerated-2d-canvas'];

/** A ação está aqui ou dentro do `do` de um `times` ou de um `ifMissingFont`. */
function measuresDots(actions: readonly unknown[]): boolean {
  return actions.some((action) => {
    if (typeof action !== 'object' || action === null) return false;
    if ('expectFillDots' in action) return true;
    return 'do' in action && Array.isArray(action.do) && measuresDots(action.do);
  });
}

/** As chaves a mais com que um roteiro abre o programa: as de SOFTWARE_DRAWING no Linux, quando ele mede os pontos da seleção; nenhuma no resto. */
export function drawingSwitches(script: readonly unknown[], platform: string): readonly string[] {
  return platform === 'linux' && measuresDots(script) ? SOFTWARE_DRAWING : [];
}
