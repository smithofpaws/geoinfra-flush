// Auxiliares de leitura do DOM do XFL: filhos por nome local, atributos como texto, número, inteiro e booleano. Nada aqui lança.
import { attributeOf, type XmlElement } from '../xml';

/** Os filhos elemento com esse nome local. */
export function kids(el: XmlElement | undefined, local: string): XmlElement[] {
  const out: XmlElement[] = [];
  if (el) for (const c of el.children) if (c.kind === 'element' && c.local === local) out.push(c);
  return out;
}
/** Todos os filhos elemento, em ordem. */
export function elementKids(el: XmlElement | undefined): XmlElement[] {
  const out: XmlElement[] = [];
  if (el) for (const c of el.children) if (c.kind === 'element') out.push(c);
  return out;
}
export const kid = (el: XmlElement | undefined, local: string): XmlElement | undefined => kids(el, local)[0];
export const attr = (el: XmlElement | undefined, name: string): string | undefined => (el ? attributeOf(el, name) : undefined);

/** O atributo como número finito; ausente, vazio ou não numérico = `fallback`. */
export function numAttr(el: XmlElement | undefined, name: string, fallback: number): number {
  const text = attr(el, name);
  if (text === undefined || text.trim() === '') return fallback;
  const n = Number(text);
  return Number.isFinite(n) ? n : fallback;
}
/** O atributo como inteiro (texto de dígitos com sinal opcional); qualquer outra coisa = undefined. */
export function intAttr(el: XmlElement | undefined, name: string): number | undefined {
  const text = attr(el, name)?.trim();
  return text !== undefined && /^[+-]?\d{1,15}$/.test(text) ? Number(text) : undefined;
}
/** `true` só para o texto "true"; ausente = `fallback`. */
export function boolAttr(el: XmlElement | undefined, name: string, fallback: boolean): boolean {
  const text = attr(el, name);
  return text === undefined ? fallback : text.trim().toLowerCase() === 'true';
}
export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
