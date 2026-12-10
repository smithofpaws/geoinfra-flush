// Congelar um estado inteiro, para o teste provar a imutabilidade: quem muta uma entrada congelada leva `TypeError` no módulo estrito. Vivia no harness do MCP e passou
// para cá, onde as propriedades da fusão também o usam. Puro.

/**
 * Congela o objeto e tudo o que ele alcança (iterativo; o Uint8Array fica: um typed array não vazio não congela). Quem já está congelado não é percorrido de novo: o
 * estado novo do editor divide quase tudo com o de antes, então cada chamada só paga pelo que mudou.
 */
export function deepFreeze(root: unknown): void {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const value = stack.pop();
    if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value) || Object.isFrozen(value)) continue;
    Object.freeze(value);
    if (value instanceof Map) for (const item of value.values()) stack.push(item);
    else for (const item of Object.values(value)) stack.push(item);
  }
}
