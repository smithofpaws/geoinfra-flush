// Break Apart do primeiro quadro de um documento montado de fora (um arquivo lido): a seleção que uma lista de tipos de elemento pede e o comando em um ou
// dois passos, sem passar pela interface. Todo código que precisa do mesmo resultado do Ctrl+B sobre um documento inteiro chama esta conta.
import { frameContentAt, setFrameContent, type Doc, type FrameContent, type FrameElement } from './document';
import { breakApartSelection, isLocked, type FrameSelection } from './group';
import { lift, noParts, selectAll } from './selection';

/** O tipo de um elemento do quadro como a cena o nomeia: bitmap, instância de símbolo, Drawing Object ou grupo. */
function kindOf(e: FrameElement): string {
  if (e.bitmap) return 'instance/bitmap';
  if (e.instance) return 'instance/symbol';
  if (e.drawingObject) return 'drawingObject';
  return 'group';
}

/**
 * A seleção que uma cena pede pelos tipos dos itens ('instance/bitmap', 'instance/symbol', 'group', 'drawingObject', 'shape'): cada elemento destravado de um
 * tipo da lista e, com 'shape', todo o desenho solto (selecionado por inteiro, com os traços). null se nada casa.
 */
export function sceneSelection(content: FrameContent, items: readonly string[]): FrameSelection | null {
  const groups = content.elements.flatMap((e, i) => (!isLocked(e) && items.includes(kindOf(e)) ? [i] : []));
  const loose = items.includes('shape') && content.shape.edges.length > 0;
  if (!loose && groups.length === 0) return null;
  return { lifted: loose ? selectAll(content.shape) : lift(content.shape, noParts()), groups };
}

/**
 * Break Apart `passes` vezes no primeiro quadro da primeira camada: a 1ª com sceneSelection, a seguinte com a seleção que a anterior deixou (grupo e Graphic com o
 * bitmap dentro precisam de dois). Devolve o documento; sem mudança, o mesmo.
 */
export function breakApartScene(doc: Doc, items: readonly string[], passes: number): Doc {
  const first = frameContentAt(doc, 0, 0);
  if (!first) return doc;
  let content = first;
  let sel = sceneSelection(content, items);
  for (let pass = 0; pass < passes && sel; pass++) {
    const edit = breakApartSelection(content, sel);
    if (!edit) break;
    content = edit.content;
    sel = edit.selection;
  }
  return content === first ? doc : setFrameContent(doc, 0, 0, content);
}
