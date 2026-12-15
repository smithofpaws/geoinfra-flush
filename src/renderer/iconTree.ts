// O catálogo de ícones como árvore de desenho (tag, atributos, filhos), para os testes lerem o que cada ícone declara sem montar o DOM.
import { isValidElement, type ReactNode } from 'react';
import type { IconNode } from '../core/iconGrid';
import { BRUSH_SHAPES } from '../core/toolOptions';
import { brushShapeIcon, Icon, TOOL_ICONS, TOOLBAR_ICONS } from './icons';

const FRAGMENT = Symbol.for('react.fragment');

/** O elemento do React como árvore do desenho: tag, atributos (sem children) e filhos, com fragmentos desfeitos e texto ignorado. */
export function nodeOf(el: ReactNode): IconNode[] {
  if (el === null || el === undefined || typeof el === 'boolean' || typeof el === 'string' || typeof el === 'number') return [];
  if (Array.isArray(el)) return el.flatMap(nodeOf);
  if (!isValidElement(el)) throw new Error('ícone com algo que não é elemento');
  const { children, ...attrs } = el.props as Record<string, unknown> & { children?: ReactNode };
  if ((el.type as unknown) === FRAGMENT) return nodeOf(children);
  if (typeof el.type !== 'string') throw new Error('ícone com componente em vez de tag do SVG');
  return [{ tag: el.type, attrs: attrs as Record<string, string | number>, children: nodeOf(children) }];
}

/** Todo ícone do catálogo com o nome que o identifica nas mensagens. */
export function catalog(): [string, IconNode][] {
  const out: [string, IconNode][] = [];
  const add = (name: string, el: ReactNode): void => {
    const nodes = nodeOf(el);
    if (nodes.length !== 1) throw new Error(`${name}: o ícone devia ter um svg na raiz`);
    out.push([name, nodes[0]!]);
  };
  for (const [name, el] of Object.entries(TOOL_ICONS)) add(`TOOL_ICONS.${name}`, el);
  for (const [name, el] of Object.entries(Icon)) add(`Icon.${name}`, el);
  for (const [name, el] of Object.entries(TOOLBAR_ICONS)) add(`TOOLBAR_ICONS.${name}`, el);
  for (const shape of BRUSH_SHAPES) add(`brushShapeIcon(${shape})`, brushShapeIcon(shape));
  return out;
}

/**
 * A chave canônica do desenho: a tag, os atributos em ordem alfabética (o valor sempre como texto) e os filhos, em texto. Dois desenhos iguais dão a mesma chave,
 * então ela serve de impressão digital do ícone para a linha de base do catálogo.
 */
export function drawingKey(node: IconNode): string {
  const attrs = Object.keys(node.attrs).sort().map((key) => ` ${key}=${JSON.stringify(String(node.attrs[key]))}`).join('');
  return `<${node.tag}${attrs}>${node.children.map(drawingKey).join('')}</${node.tag}>`;
}
