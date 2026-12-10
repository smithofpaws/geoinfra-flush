// Onde o SVG lido cai no documento: os Graphics da Library (o de um `use` ou `symbol` com uma camada, o de uma `mask` com a camada Mask e a mascarada), as instâncias deles pela mesma
// montagem do Import de imagem (`libraryInstanceElement`) e o grupo do arquivo. Os ids e os nomes saem de um alocador que não faz conta quadrática: mil Graphics de mesmo nome não fazem mil
// buscas cada. Puro: nada muta o que recebe.
import { blankKeyframe, createLayer, type FrameElement, type GroupElement, type SymbolItem } from '../document';
import { emptyShape } from '../shape';
import { nextSymbolId } from '../symbol';
import { libraryInstanceElement } from '../symbolEdit';
import { SVG_SYMBOL_NAME_LIMIT, type SvgDrawing, type SvgItem } from './svgImport';

/** Ids e nomes dos símbolos novos de um Import. */
export interface SymbolAllocator {
  /** O próximo id `sym-N`, de um contador que começa depois do maior da Library de antes. */
  nextId(): string;
  /**
   * O nome de um símbolo novo: o pedido sem espaços nas pontas, os espaços seguidos viram um, cortado em SVG_SYMBOL_NAME_LIMIT caracteres. Vazio é o próximo "Symbol N"; o nome que a raiz (ou um
   * novo deste Import) já usa, sem maiúsculas, vira `<nome> copy`, `<nome> copy 2`… (a sequência do suggestedCopyName). O nome dado fica guardado em `taken`.
   */
  name(wanted: string): string;
}

/** `taken`: os nomes que a raiz já usa (símbolos, pastas e mídias), em minúsculas; o alocador acrescenta os que dá. */
export function symbolAllocator(library: readonly SymbolItem[], taken: Set<string>): SymbolAllocator {
  let id = Number(/\d+$/.exec(nextSymbolId(library))![0]);
  /** O próximo "Symbol N" a tentar. */
  let symbol = 1;
  /** O próximo número de cópia a tentar de cada nome-base (1 = "<nome> copy", 2 = "<nome> copy 2"…): quem repete o mesmo nome não recomeça a busca do 1. */
  const copies = new Map<string, number>();
  const give = (name: string): string => {
    taken.add(name.toLowerCase());
    return name;
  };
  return {
    nextId: () => `sym-${id++}`,
    name(wanted) {
      const clean = wanted.trim().replace(/\s+/g, ' ').slice(0, SVG_SYMBOL_NAME_LIMIT).trim();
      if (clean === '') {
        while (taken.has(`symbol ${symbol}`)) symbol++;
        return give(`Symbol ${symbol}`);
      }
      if (!taken.has(clean.toLowerCase())) return give(clean);
      // Como o suggestedCopyName: sem o " copy" ou " copy N" do fim, o primeiro livre.
      const base = clean.replace(/ copy( \d+)?$/i, '');
      const key = base.toLowerCase();
      for (let n = copies.get(key) ?? 1; ; n++) {
        const candidate = n === 1 ? `${base} copy` : `${base} copy ${n}`;
        if (taken.has(candidate.toLowerCase())) continue;
        copies.set(key, n + 1);
        return give(candidate);
      }
    },
  };
}

export interface SvgPlacement {
  /** Um por `drawing.symbols`, na mesma ordem (cada um depois dos que ele usa). */
  readonly symbols: readonly SymbolItem[];
  /** O grupo do arquivo: forma vazia, sem matriz, com os itens na ordem; null sem nenhum item (só `symbol`). */
  readonly group: GroupElement | null;
}

/**
 * O item como elementos do quadro: a forma é um Drawing Object (sem matriz, não funde com nada), a instância vem de `libraryInstanceElement` do Graphic já montado e o `text` vira os
 * campos de texto que a colocação deu (`fields`, na ordem; sem eles, nada: quem monta o documento coloca antes).
 */
function elementsOf(item: SvgItem, built: readonly SymbolItem[]): readonly FrameElement[] {
  if (item.kind === 'shape') return [{ kind: 'group', shape: item.shape, elements: [], drawingObject: true }];
  if (item.kind === 'text') return item.fields ?? [];
  return [libraryInstanceElement(built[item.symbol]!, item.matrix ?? undefined)];
}

/**
 * Os `SymbolItem` dos Graphics do desenho e o grupo do arquivo. Graphic de `use` ou `symbol`: `Layer 1` com um keyframe com os itens. Graphic de `mask`: duas camadas, as duas travadas (como o botão
 * direito > Mask do original), de cima para baixo `Layer 2` (`mask`, com a silhueta como forma solta) e `Layer 1` (`masked`, filha da de cima, com o conteúdo mascarado). Todos na raiz, do tipo Graphic,
 * com `modified: now`. Os nomes e ids vêm de `alloc`. Os de dentro vêm antes dos que os usam (`drawing.symbols` já é assim).
 */
export function svgPlacement(drawing: SvgDrawing, alloc: SymbolAllocator, now?: number): SvgPlacement {
  const built: SymbolItem[] = [];
  for (const symbol of drawing.symbols) {
    const name = alloc.name(symbol.name);
    const elements = symbol.items.flatMap((item) => elementsOf(item, built));
    const layers =
      symbol.kind === 'mask'
        ? (() => {
            const mask = { ...createLayer(2), layerType: 'mask' as const, locked: true, keyframes: [{ ...blankKeyframe(0), shape: symbol.silhouette ?? emptyShape() }] };
            const masked = { ...createLayer(1), layerType: 'masked' as const, parentId: mask.id, locked: true, keyframes: [{ ...blankKeyframe(0), elements }] };
            return [mask, masked];
          })()
        : [{ ...createLayer(1), keyframes: [{ ...blankKeyframe(0), elements }] }];
    built.push({ id: alloc.nextId(), name, symbolType: 'graphic', timeline: { name, layers }, ...(now !== undefined ? { modified: now } : {}) });
  }
  const members = drawing.items.flatMap((item) => elementsOf(item, built));
  const group: GroupElement | null = members.length === 0 ? null : { kind: 'group', shape: emptyShape(), elements: members };
  return { symbols: built, group };
}
