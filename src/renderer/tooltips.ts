// Show tooltips (Preferences > General): desmarcada, nenhuma dica aparece na interface. O Flush segue o nome da caixa (a dica não apareceu por
// programa no original, então o comportamento exato não foi conferido): o `title` de todo elemento vira `data-nf-title` e volta quando a caixa é marcada de novo.
// Um lugar só para a interface inteira; os componentes continuam pondo `title` como sempre.

const KEPT = 'data-nf-title';
let enabled = true;
let listening = false;

/** O `title` do elemento (e dos de dentro) vai para o atributo de reserva. */
function strip(root: Element): void {
  const own = (el: Element) => {
    const title = el.getAttribute('title');
    if (title === null) return;
    el.setAttribute(KEPT, title);
    el.removeAttribute('title');
  };
  own(root);
  root.querySelectorAll('[title]').forEach(own);
}

/** O que aparece depois (listas, menus, painéis que montam depois) é tirado na hora em que o mouse chega, antes da dica. */
function onPointerOver(e: Event): void {
  if (enabled) return;
  for (let el = e.target instanceof Element ? e.target : null; el; el = el.parentElement) {
    const title = el.getAttribute('title');
    if (title === null) continue;
    el.setAttribute(KEPT, title);
    el.removeAttribute('title');
  }
}

/**
 * false: o `title` de todo elemento vira data-nf-title na hora (querySelectorAll) e os que aparecerem depois, na captura de `pointerover`;
 * true: devolve todos.
 */
export function setTooltipsEnabled(on: boolean): void {
  enabled = on;
  if (typeof document === 'undefined') return;
  if (!on) {
    strip(document.documentElement);
    if (!listening) {
      document.addEventListener('pointerover', onPointerOver, true);
      listening = true;
    }
    return;
  }
  if (listening) {
    document.removeEventListener('pointerover', onPointerOver, true);
    listening = false;
  }
  document.querySelectorAll(`[${KEPT}]`).forEach((el) => {
    // Um `title` que o React pôs de novo no meio tempo vale mais que o guardado.
    if (!el.hasAttribute('title')) el.setAttribute('title', el.getAttribute(KEPT)!);
    el.removeAttribute(KEPT);
  });
}
