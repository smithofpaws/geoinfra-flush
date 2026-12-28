// Camadas Mask e mascaradas: os comandos do menu de contexto da Timeline (Mask, Show Masking) e o que o palco faz com elas — o papel de
// cada linha (cortada, escondida ou comum), a silhueta que a máscara dá no quadro e o teste de ponto dentro dela. Segue o original. Código puro e imutável: só devolve `Timeline` nova e lê o resto.

import type { FrameContent, SymbolItem, Timeline } from './document';
import { contentClip, type MaskClip } from './group';
import { descendants, isMask, maskOf } from './layers';
import { shownLayerAt } from './looping';
import { isTweenFrame, shownFrameAt, type TweenFrame } from './shapeTween';

/**
 * Botão direito > Mask. Camada comum: vira máscara; se a linha logo abaixo (mesmo nível) é uma camada comum, ela vira mascarada dela e as duas
 * travam; senão a máscara fica sozinha e nada trava (mask). Máscara (o item
 * marcado): ela e as mascaradas voltam a comuns no nível dela, cadeados como estavam (unmask). null na mascarada, na pasta e fora
 * da lista (itens desabilitados).
 */
export function toggleMask(t: Timeline, index: number): Timeline | null {
  const l = t.layers[index];
  if (!l) return null;
  if (isMask(l)) {
    const group = new Set(descendants(t, index));
    return {
      ...t,
      layers: t.layers.map((x, i) => (i === index ? { ...x, layerType: 'normal' as const } : group.has(i) ? { ...x, layerType: 'normal' as const, parentId: l.parentId } : x)),
    };
  }
  if (l.layerType !== 'normal') return null;
  const below = t.layers[index + 1];
  const link = !!below && below.layerType === 'normal' && below.parentId === l.parentId;
  return {
    ...t,
    layers: t.layers.map((x, i) => {
      if (i === index) return link ? { ...x, layerType: 'mask' as const, locked: true } : { ...x, layerType: 'mask' as const };
      if (link && i === index + 1) return { ...x, layerType: 'masked' as const, parentId: l.id, locked: true };
      return x;
    }),
  };
}

/**
 * Show Masking (menu da máscara ou de uma mascarada): trava a máscara e todas as mascaradas dela, de qualquer estado de cadeados. null se já
 * estão todas travadas (não alterna, não grava passo) ou se a linha não é do grupo.
 */
export function showMasking(t: Timeline, index: number): Timeline | null {
  const l = t.layers[index];
  if (!l) return null;
  const mask = isMask(l) ? index : maskOf(t, index);
  if (mask === null) return null;
  const rows = new Set([mask, ...descendants(t, mask)]);
  if ([...rows].every((i) => t.layers[i]!.locked)) return null;
  return { ...t, layers: t.layers.map((x, i) => (rows.has(i) && !x.locked ? { ...x, locked: true } : x)) };
}

// ---- O palco ----

const currentOnlyMemo = new WeakMap<Timeline, readonly boolean[]>();

/**
 * Por linha: true = com vários quadros à vista a camada mostra só o quadro atual, como com um só. São a travada e toda camada acima de uma máscara
 * travada cujas mascaradas estão todas travadas (ou que não tem nenhuma). O olho não conta.
 */
export function currentFrameOnlyRows(t: Timeline): readonly boolean[] {
  let out = currentOnlyMemo.get(t);
  if (out) return out;
  let lowest = -1;
  t.layers.forEach((l, m) => {
    if (isMask(l) && l.locked && descendants(t, m).every((i) => t.layers[i]!.locked)) lowest = m;
  });
  out = t.layers.map((l, i) => l.locked || i < lowest);
  currentOnlyMemo.set(t, out);
  return out;
}

/** Como o palco trata a linha, só pelo tipo, olho e cadeados (o quadro não conta). */
export type MaskRole =
  | { readonly kind: 'plain' } // como sempre
  | { readonly kind: 'hidden' } // máscara travada com todas as mascaradas (pelo menos uma) travadas: nem o quadro nem o onion dela
  | { readonly kind: 'clipped'; readonly mask: number }; // mascarada travada sob máscara visível e travada: o quadro só dentro da silhueta

const PLAIN: MaskRole = { kind: 'plain' };
const HIDDEN: MaskRole = { kind: 'hidden' };

const rolesMemo = new WeakMap<Timeline, readonly MaskRole[]>();
const exportRolesMemo = new WeakMap<Timeline, readonly MaskRole[]>();

export interface MaskRoleOptions {
  /** A máscara escondida continua cortando (exportações de imagem e filme). Ausente/false = o palco: escondida não corta. */
  readonly hiddenMaskClips?: boolean;
}

/**
 * Um papel por linha de `t.layers` (mesmo índice). A mascarada é cortada quando ela e a máscara estão travadas e a máscara está visível; o
 * conteúdo da máscara some quando ela e todas as mascaradas (pelo menos uma) estão travadas; nos outros casos tudo aparece como camada comum
 * (com cadeados misturados aparecem ao mesmo tempo a máscara e mascaradas cortadas, k-mb). Máscara escondida = sem corte;
 * a mascarada em contorno é cortada e a máscara em contorno não muda nada. Sem máscara, tudo 'plain'.
 */
export function maskRoles(t: Timeline, options?: MaskRoleOptions): readonly MaskRole[] {
  const memo = options?.hiddenMaskClips ? exportRolesMemo : rolesMemo;
  let roles = memo.get(t);
  if (roles) return roles;
  const out: MaskRole[] = t.layers.map(() => PLAIN);
  t.layers.forEach((layer, m) => {
    if (!isMask(layer) || !layer.locked) return;
    const masked = descendants(t, m);
    if (masked.length === 0) return;
    let all = true;
    for (const i of masked) {
      if (t.layers[i]!.locked) {
        if (layer.visible || options?.hiddenMaskClips) out[i] = { kind: 'clipped', mask: m };
      } else all = false;
    }
    if (all) out[m] = HIDDEN;
  });
  roles = out;
  memo.set(t, roles);
  return roles;
}

/**
 * O corte da máscara `mask` no quadro: null = sem corte (sem keyframe no quadro, keyframe vazio, tween sem nada). Só o **elemento de baixo** do
 * quadro conta: a forma solta se tem arestas, senão o grupo, Drawing Object ou instância de baixo da pilha; os de cima e o traço, a
 * cor, o alfa e o gradiente não entram. Conteúdo mostrado = shownLayerAt (com `library`, o Looping) ou shownFrameAt.
 */
export function maskClipAt(t: Timeline, mask: number, frame: number, library?: readonly SymbolItem[]): MaskClip | null {
  const layer = t.layers[mask];
  if (!layer) return null;
  return shownClip(library ? shownLayerAt(layer, frame, library) : shownFrameAt(layer, frame));
}

/**
 * O corte de um conteúdo já mostrado (o fim do maskClipAt): o quadro interpolado sem nada não corta (null), com laços ou traços corta por ele; o conteúdo de um keyframe, por
 * contentClip. O player da página corta pela máscara que ele mesmo montou, sem passar pela Timeline.
 */
export function shownClip(shown: FrameContent | TweenFrame | null): MaskClip | null {
  if (!shown) return null;
  if (isTweenFrame(shown)) return shown.fills.length === 0 && shown.strokes.edges.length === 0 ? null : { parts: [shown] };
  return contentClip(shown);
}

export { contentClip, maskCovers, isTweenPart, type MaskClip } from './group';
