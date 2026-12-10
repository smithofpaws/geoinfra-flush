// Onde um menu solto e um submenu abrem dentro de uma área. Puro, em px da janela: o `PopupMenu` mede o menu e chama estas contas.
// Regra do original conferida: o canto de cima à esquerda vai
// ao mouse; sem espaço embaixo abre para cima; sem espaço nem para cima, encosta na borda de baixo.

export interface MenuArea {
  readonly width: number;
  readonly height: number;
}
export interface MenuSize {
  readonly w: number;
  readonly h: number;
}

/**
 * O canto de cima à esquerda de um menu solto aberto em `at` (px da janela): embaixo se cabe; senão para cima (canto de baixo no ponto) se
 * cabe; senão encostado na borda de baixo (y = altura - h, nunca < 0). Na horizontal: à direita se cabe, senão à esquerda do ponto (x - w),
 * nunca < 0 (a borda direita não foi como o original: segue a regra comum do Windows).
 */
export function popupPlacement(at: { x: number; y: number }, size: MenuSize, area: MenuArea): { x: number; y: number } {
  let y: number;
  if (at.y + size.h <= area.height) y = at.y;
  else if (at.y - size.h >= 0) y = at.y - size.h;
  else y = Math.max(0, area.height - size.h);
  const x = at.x + size.w <= area.width ? at.x : Math.max(0, at.x - size.w);
  return { x, y };
}

/**
 * Submenu do item `item` (caixa em px da janela): à direita do item, senão à esquerda do menu; o topo no topo do item, subindo até caber
 * (nunca acima de 0).
 */
export function submenuPlacement(item: { x: number; y: number; w: number; h: number }, size: MenuSize, area: MenuArea): { x: number; y: number } {
  const right = item.x + item.w;
  const x = right + size.w <= area.width ? right : Math.max(0, item.x - size.w);
  const y = item.y + size.h <= area.height ? item.y : Math.max(0, area.height - size.h);
  return { x, y };
}
