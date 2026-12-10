// O memo do caminho de traço do palco. Formas são imutáveis, então o que se monta a partir de uma delas vale enquanto ela existir; o
// traço também depende do tamanho do pixel (o meio pixel das retas), e só o último tamanho de cada forma fica guardado.

/** Memo por identidade (WeakMap) que só guarda o último `pixel` de cada chave: outro pixel refaz e descarta o anterior. */
export interface PixelMemo<K extends object, V> {
  get(key: K, pixel: number, build: () => V): V;
}

export function pixelMemo<K extends object, V>(): PixelMemo<K, V> {
  const hits = new WeakMap<K, { readonly pixel: number; readonly value: V }>();
  return {
    get(key, pixel, build) {
      const hit = hits.get(key);
      if (hit && hit.pixel === pixel) return hit.value;
      const value = build();
      hits.set(key, { pixel, value });
      return value;
    },
  };
}
