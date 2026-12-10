// Os campos de tween de um DOMFrame do XFL: Classic Tween e Shape Tween com os hints, no FlaKeyframe que o leitor do original produz.
// Regras como no original
import type { FlaTwips } from '../fla/elements';
import type { FlaKeyframe, FlaTweenFields } from '../fla/page';
import type { XmlElement } from '../xml';
import { attr, boolAttr, clamp, intAttr, kid, kids, numAttr } from './dom';
import { xflNumber } from './edges';
import type { XflExtraKind } from './elements';

/** O original tem as letras a..z. */
export const MAX_SHAPE_HINTS = 26;

type Count = (kind: XflExtraKind, n?: number) => void;

/** "x, y" por xflNumber (o número vezes 256 dá twips); null = texto inválido. */
function hintPoint(text: string | undefined): FlaTwips | null {
  if (text === undefined) return null;
  const parts = text.split(',');
  if (parts.length !== 2) return null;
  const x = xflNumber(parts[0]!.trim());
  const y = xflNumber(parts[1]!.trim());
  return x === null || y === null ? null : [x, y];
}

/**
 * Os campos de tween de um DOMFrame. tweenType motion → 'classic', shape → 'shape', ausente → 'none'; outro valor → 'none' e conta laterFeature. O Ease é o
 * `acceleration` com o sinal trocado; os hints vêm do `morphHintsList` filho direto do DOMFrame (o de dentro do MorphShape é ignorado: o sucessor refaz o tween das
 * duas formas e dos hints).
 */
export function xflTween(frame: XmlElement, count: Count): Pick<FlaKeyframe, 'tween' | 'tweenFields' | 'hints'> {
  const type = attr(frame, 'tweenType');
  if (type !== 'motion' && type !== 'shape') {
    if (type !== undefined) count('laterFeature');
    return { tween: 'none', tweenFields: null, hints: [] };
  }
  const rotateAttr = attr(frame, 'motionTweenRotate');
  const rotate: FlaTweenFields['rotate'] = rotateAttr === 'clockwise' ? 'cw' : rotateAttr === 'counter-clockwise' ? 'ccw' : rotateAttr === 'none' ? 'none' : 'auto';
  const times = intAttr(frame, 'motionTweenRotateTimes');
  // Custom Ease não foi como no original: o tween entra com o Ease do `acceleration` e conta.
  if (boolAttr(frame, 'hasCustomEase', false) || kid(frame, 'CustomEase')) count('tween');
  const tweenFields: FlaTweenFields = {
    ease: Math.round(clamp(-numAttr(frame, 'acceleration', 0), -100, 100)) + 0,
    orient: boolAttr(frame, 'motionTweenOrientToPath', false),
    scale: attr(frame, 'motionTweenScale')?.trim().toLowerCase() !== 'false',
    rotate,
    times: times !== undefined ? clamp(times, 0, 65535) : 0,
    sync: boolAttr(frame, 'motionTweenSync', false),
    snap: boolAttr(frame, 'motionTweenSnap', false),
    customEase: null,
    blend: 'distributive',
  };
  const hints: { start: FlaTwips; end: FlaTwips }[] = [];
  if (type === 'shape') {
    let over = false;
    for (const hint of kids(kid(frame, 'morphHintsList'), 'MorphHint')) {
      const start = hintPoint(attr(hint, 'startPoint'));
      const end = hintPoint(attr(hint, 'endPoint'));
      if (!start || !end) continue;
      if (hints.length >= MAX_SHAPE_HINTS) over = true;
      else hints.push({ start, end });
    }
    if (over) count('tween');
  }
  return { tween: type === 'motion' ? 'classic' : 'shape', tweenFields, hints };
}
