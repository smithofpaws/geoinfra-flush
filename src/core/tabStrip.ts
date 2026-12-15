// A faixa de abas dos painéis. No original cada aba leva 1 px claro de cada lado e, entre duas abas, 1 px escuro; depois da aba da frente não há escuro: a 1ª
// coluna da aba seguinte vira uma sombra média e as abas seguintes andam 1 px para a esquerda. O mouse sobre uma aba de trás clareia o corpo e as bordas dela e não
// mexe nos escuros. Aqui ficam essa regra (quem é frente, trás ou mouse em cima e onde cai cada coluna), o token de cada papel e a medida da faixa numa captura, que o
// teste contra o original e a ação e2e usam. Só lê as imagens (importa só tipos e `contrastRatio`).
import type { RgbaImage } from './png';
import type { PixelBox } from './stageBorder';
import { contrastRatio, type IconRgb } from './uiIcons';

/** O papel de uma coluna da faixa de abas. */
export type TabStripRole = 'frontEdge' | 'frontBody' | 'backEdge' | 'backBody' | 'hoverEdge' | 'hoverBody' | 'shadow' | 'separator' | 'empty';
export type TabState = 'front' | 'back' | 'hover';

export interface TabLook {
  readonly state: TabState;
  /** A 1ª coluna: a borda da própria aba, ou a sombra quando a aba vem logo depois da aba da frente. */
  readonly left: 'edge' | 'shadow';
  /** 1 px escuro depois da aba: sempre, menos depois da aba da frente que não é a última. */
  readonly separatorAfter: boolean;
}

/** O que cada aba mostra. `front` = índice da aba da frente (-1 = nenhuma); `hover` = índice da aba sob o mouse (null = nenhuma; sobre a da frente não muda nada). */
export function tabLooks(count: number, front: number, hover: number | null): TabLook[] {
  return Array.from({ length: Math.max(0, count) }, (_, i) => ({
    state: i === front ? 'front' : i === hover ? 'hover' : 'back',
    left: i > 0 && i - 1 === front ? 'shadow' : 'edge',
    separatorAfter: i !== front || i === count - 1,
  }));
}

export interface TabRun {
  /** Colunas a partir da 1ª coluna da faixa, inclusivas. */
  readonly x0: number;
  readonly x1: number;
  readonly role: TabStripRole;
  /** Índice da aba dona da coluna; null no escuro entre abas e na faixa vazia. */
  readonly tab: number | null;
}

/** A menor largura de uma aba: as duas bordas e 1 px de corpo. */
const MIN_TAB = 3;

/**
 * As corridas da faixa com as larguras das abas (px inteiros, borda incluída, no mínimo 3) até `stripWidth` colunas (o que passa é cortado): a borda (ou a sombra), o corpo,
 * a borda do estado e, se a aba pede, o escuro; o resto é a faixa vazia.
 */
export function tabStripRuns(widths: readonly number[], front: number, hover: number | null, stripWidth: number): TabRun[] {
  const looks = tabLooks(widths.length, front, hover);
  const runs: TabRun[] = [];
  const last = stripWidth - 1;
  const push = (x0: number, x1: number, role: TabStripRole, tab: number | null): void => {
    if (x0 > last) return;
    runs.push({ x0, x1: Math.min(x1, last), role, tab });
  };
  let x = 0;
  looks.forEach((look, i) => {
    const width = Math.max(MIN_TAB, Math.round(widths[i]!));
    const prefix = look.state === 'front' ? 'front' : look.state === 'hover' ? 'hover' : 'back';
    const edge: TabStripRole = `${prefix}Edge`;
    const body: TabStripRole = `${prefix}Body`;
    push(x, x, look.left === 'shadow' ? 'shadow' : edge, i);
    push(x + 1, x + width - 2, body, i);
    push(x + width - 1, x + width - 1, edge, i);
    x += width;
    if (look.separatorAfter) {
      push(x, x, 'separator', null);
      x += 1;
    }
  });
  push(x, last, 'empty', null);
  return runs;
}

/** O token de cada papel (o corpo de trás e a faixa vazia são a mesma cor). */
export const TAB_ROLE_TOKEN: Readonly<Record<TabStripRole, string>> = {
  frontEdge: '--tab-active-edge',
  frontBody: '--tab-active',
  backEdge: '--tab-edge',
  backBody: '--panel-header',
  hoverEdge: '--tab-hover-edge',
  hoverBody: '--tab-hover',
  shadow: '--tab-shadow',
  separator: '--tab-separator',
  empty: '--panel-header',
};

export interface TabStripCheck {
  readonly colors: Readonly<Record<TabStripRole, IconRgb>>;
  /** Até onde medir, exclusivo, em colunas a partir da faixa (o botão de menu e o que passa da caixa do grupo ficam fora). */
  readonly until: number;
  /** ±canal; padrão 2. */
  readonly tolerance?: number;
  /** Rótulos: na caixa do corpo de cada aba, linhas 3 a 13, pelo menos `minInk` pixels com contraste ≥ `minContrast` contra a cor do corpo. A aba cortada (sem a borda da direita à vista) não é conferida. */
  readonly labels?: { readonly names: readonly string[]; readonly minContrast: number; readonly minInk: number };
}

/** A faixa tem 17 linhas; o rótulo ocupa as do meio e os corpos só se medem acima dele. */
const STRIP_ROWS = 17;
const ABOVE_LABEL_ROWS = 3;
const LABEL_FROM = 3;
const LABEL_TO = 13;
const BODY_ROLES: ReadonlySet<TabStripRole> = new Set<TabStripRole>(['frontBody', 'backBody', 'hoverBody']);
const EDGE_ROLES: ReadonlySet<TabStripRole> = new Set<TabStripRole>(['frontEdge', 'backEdge', 'hoverEdge']);

const hexOf = (c: IconRgb): string => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');

/**
 * Frases de problema, vazio = confere: as colunas de 1 px (bordas, escuro, sombra) e a faixa vazia nas 17 linhas e os corpos nas linhas 0 a 2 (acima do rótulo) têm a cor
 * do papel ±tolerância; com `labels`, o rótulo de cada aba tem tinta contra o corpo. A imagem é a captura da janela em pixel de dispositivo com fator 1; `strip` é a caixa
 * da faixa (a 1ª coluna e a 1ª linha dela).
 */
export function tabStripProblems(image: RgbaImage, strip: PixelBox, runs: readonly TabRun[], check: TabStripCheck): string[] {
  const tolerance = check.tolerance ?? 2;
  const problems: string[] = [];
  const at = (x: number, y: number): IconRgb | null => {
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return null;
    const i = (y * image.width + x) * 4;
    return [image.data[i]!, image.data[i + 1]!, image.data[i + 2]!];
  };
  for (const run of runs) {
    if (run.x0 >= check.until) continue;
    const x1 = Math.min(run.x1, check.until - 1);
    const rows = BODY_ROLES.has(run.role) ? ABOVE_LABEL_ROWS : STRIP_ROWS;
    const want = check.colors[run.role];
    let wrong = 0;
    let first: { x: number; y: number; found: IconRgb | null } | null = null;
    for (let x = run.x0; x <= x1; x++) {
      for (let y = 0; y < rows; y++) {
        const found = at(strip.x + x, strip.y + y);
        if (found && Math.abs(found[0] - want[0]) <= tolerance && Math.abs(found[1] - want[1]) <= tolerance && Math.abs(found[2] - want[2]) <= tolerance) continue;
        wrong++;
        first ??= { x, y, found };
      }
    }
    if (wrong === 0) continue;
    const owner = run.tab === null ? '' : ` da aba ${check.labels?.names[run.tab] ?? run.tab}`;
    problems.push(
      `faixa de abas: ${run.role}${owner} (colunas ${run.x0} a ${x1}): ${wrong} ${wrong === 1 ? 'pixel' : 'pixels'} fora de ${hexOf(want)} ±${tolerance}, ` +
        `o primeiro na coluna ${first!.x}, linha ${first!.y}: ${first!.found ? hexOf(first!.found) : 'fora da imagem'}`,
    );
  }
  const labels = check.labels;
  if (labels) {
    const tabs = new Set(runs.filter((r) => r.tab !== null).map((r) => r.tab!));
    const needed = Math.max(-1, ...tabs) + 1;
    if (labels.names.length < needed) problems.push(`faixa de abas: ${labels.names.length} rótulo(s) para ${needed} aba(s)`);
    for (const tab of [...tabs].sort((p, q) => p - q)) {
      const own = runs.filter((r) => r.tab === tab);
      const body = own.find((r) => BODY_ROLES.has(r.role));
      const end = own.at(-1);
      // Só a aba inteira à vista: a cortada perde a ponta da direita e parte do rótulo.
      if (!body || !end || !EDGE_ROLES.has(end.role) || end.x0 <= body.x1 || end.x1 >= check.until) continue;
      const bg = check.colors[body.role];
      let ink = 0;
      for (let x = body.x0; x <= Math.min(body.x1, check.until - 1); x++) {
        for (let y = LABEL_FROM; y <= LABEL_TO; y++) {
          const c = at(strip.x + x, strip.y + y);
          if (c && contrastRatio(c, bg) >= labels.minContrast) ink++;
        }
      }
      if (ink < labels.minInk) {
        problems.push(`faixa de abas: o rótulo ${labels.names[tab] ?? tab} tem ${ink} ${ink === 1 ? 'pixel' : 'pixels'} com contraste de ${labels.minContrast} ou mais contra o corpo ${hexOf(bg)}, esperado ao menos ${labels.minInk}`);
      }
    }
  }
  return problems;
}
