import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { iconGridProblems, type IconNode } from '../core/iconGrid';
import { ICON_FACE_GRADIENT, iconVolumeProblems } from '../core/iconVolume';
import { hueTokens, ICON_DISABLED_FRACTION, ICON_FACE_ID, ICON_HUES, ICON_OWN_COLOR_PAINTS, ICON_VOLUME_PAINTS, ICON_VOLUME_TOKENS, type IconDimFamily } from '../core/uiIcons';
import { Icon, IconDefs, TOOL_ICONS } from './icons';
import { catalog, drawingKey, nodeOf } from './iconTree';

// Os ícones da interface são desenhados na grade de pixels, no tamanho em que aparecem; o que aqui se vigia é o catálogo inteiro (as quatro tabelas do icons.tsx
// e as pontas do Brush), os componentes que não podem desenhar um svg por conta própria e o CSS que não pode escalar nem girar um svg.

/** Os ícones de cor própria (a paleta do original e os tokens de aviso): pintam também com os tokens deles, além da tinta e dos tons do volume. */
const OWN_COLOR = new Set([
  'blackWhite', 'blackWhite12', 'noColor', 'noColor12', 'color', 'swatches', 'tweenWarning',
  'kshWarning', 'kshWarning14', 'kshWarning24', 'kshForbidden', 'kshForbidden14', 'kshForbidden24', 'sliderRuby',
]);
const bare = (name: string): string => name.replace(/^(Icon|TOOL_ICONS|TOOLBAR_ICONS)\./, '');
/** A chave de cada ícone nas listas: tool:id para o Tools, o nome do Icon, e outra coisa para o resto (as barras e as pontas do Brush têm nomes que colidem com o Icon). */
const keyOf = (name: string): string => (name.startsWith('TOOL_ICONS.') ? `tool:${bare(name)}` : name.startsWith('Icon.') ? bare(name) : `other:${name}`);

/** Os sombreados do original (sombra, degradê, realce): os que ganham o volume em camadas. */
const SHADED = new Set([
  ...Object.keys(TOOL_ICONS).map((id) => `tool:${id}`),
  'snap', 'smooth', 'straighten', 'rotateSkew', 'scale', 'distort', 'envelope', 'globalTransform', 'magicWand', 'magicWandSettings', 'polygonMode', 'objectDrawing', 'lockFill', 'faucet',
  'enlarge', 'reduce', 'ink',
  'strokeColor', 'strokeColor12', 'fillColor', 'fillColor12', 'swap', 'swap12',
  'eye', 'eye12', 'eye10', 'lock', 'lock12', 'lock10', 'lockOpen',
  'newLayer', 'newFolder', 'trash', 'newSymbol', 'newFolderSmall', 'trashSmall',
  'back', 'scene', 'editScene', 'editSymbols', 'newPanel', 'symbolGraphic',
]);
/** Os lisos de duas cores: o Align, o Onion Skin e o Center Frame. */
const FLAT = new Set([
  'alignLeft', 'alignHCenter', 'alignRight', 'alignTop', 'alignVCenter', 'alignBottom',
  'distributeTop', 'distributeVCenter', 'distributeBottom', 'distributeLeft', 'distributeHCenter', 'distributeRight', 'matchWidth', 'matchHeight', 'matchBoth', 'spaceV', 'spaceH', 'toStage',
  'onionSkin', 'onionOutlines', 'editMultiple', 'onionMarkers', 'centerFrame',
]);

/** O que o ícone declara de volume: shaded (tem sombra), flat (tem liso) ou nada (chapado). */
function kindOf(icon: IconNode): 'shaded' | 'flat' | 'plain' {
  const layers = new Set<string>();
  const visit = (n: IconNode): void => {
    const v = n.attrs['data-volume'];
    if (v !== undefined) layers.add(String(v));
    n.children.forEach(visit);
  };
  visit(icon);
  if (layers.has('flat')) return 'flat';
  if (layers.size > 0) return 'shaded';
  return 'plain';
}

describe('catálogo de ícones', () => {
  it('todo ícone do icons.tsx está na grade de pixels no tamanho em que aparece', () => {
    const items = catalog();
    expect(items.length).toBeGreaterThan(200);
    const problems: string[] = [];
    for (const [name, icon] of items) {
      for (const p of iconGridProblems(icon)) problems.push(`${name}: ${p.rule} em ${p.at}: ${p.detail}`);
      for (const p of iconVolumeProblems(icon)) problems.push(`${name}: ${p.rule} em ${p.at}: ${p.detail}`);
      // O nome que termina em número diz o tamanho (close8, layer12, eye10): o desenho tem esse tamanho nos dois lados.
      const size = /^Icon\.[A-Za-z]+?(\d+)$/.exec(name)?.[1];
      if (size !== undefined && (icon.attrs.width !== Number(size) || icon.attrs.height !== Number(size))) problems.push(`${name}: o nome diz ${size} px e o desenho tem ${String(icon.attrs.width)}x${String(icon.attrs.height)}`);
    }
    expect(problems).toEqual([]);
  });

  it('cada ícone pinta só com as tintas declaradas: os de cor própria com os seus tokens, os outros com a tinta e os tons do volume', () => {
    const named = new Set(catalog().map(([name]) => bare(name)));
    for (const own of OWN_COLOR) expect(named.has(own), `${own} está na lista mas não existe`).toBe(true);
    const problems: string[] = [];
    for (const [name, icon] of catalog()) {
      const paints = OWN_COLOR.has(bare(name)) ? ICON_OWN_COLOR_PAINTS : ICON_VOLUME_PAINTS;
      for (const p of iconGridProblems(icon, { paints })) if (p.rule === 'paint') problems.push(`${name}: ${p.detail} em ${p.at}`);
    }
    expect(problems).toEqual([]);
  });

  it('os ícones que o original sombreia têm volume, o Align e o Onion Skin são lisos e o resto é chapado', () => {
    const wrong: string[] = [];
    const seen = new Set<string>();
    for (const [name, icon] of catalog()) {
      const key = keyOf(name);
      seen.add(key);
      const kind = kindOf(icon);
      const want = SHADED.has(key) ? 'shaded' : FLAT.has(key) ? 'flat' : 'plain';
      if (kind !== want) wrong.push(`${name}: ${kind}, esperado ${want}`);
    }
    expect(wrong).toEqual([]);
    // As listas não guardam nome que não existe.
    for (const key of [...SHADED, ...FLAT]) expect(seen.has(key), `${key} está na lista mas não existe`).toBe(true);
  });

  it('todo ícone sombreado de 8 px ou mais tem sombra e face; o liso não tem sombra', () => {
    for (const [name, icon] of catalog()) {
      const key = keyOf(name);
      const [w, h] = [Number(icon.attrs.width), Number(icon.attrs.height)];
      const layers = new Set<string>();
      const visit = (n: IconNode): void => { if (n.attrs['data-volume'] !== undefined) layers.add(String(n.attrs['data-volume'])); n.children.forEach(visit); };
      visit(icon);
      if (SHADED.has(key) && Math.min(w, h) >= 8) {
        expect(layers.has('shadow'), `${name}: sombra`).toBe(true);
        expect(layers.has('face') || layers.has('contour'), `${name}: contorno`).toBe(true);
      }
      if (FLAT.has(key)) expect(layers.has('shadow') || layers.has('shadow-soft'), `${name}: o liso não leva sombra`).toBe(false);
    }
  });
});

/** O desenho de cada ícone na linha de base: nome do catálogo → os 16 primeiros hex do sha256 da chave do desenho. */
const BASELINE_FILE = 'src/renderer/icons.drawing-baseline.json';
const drawingHash = (icon: IconNode): string => createHash('sha256').update(drawingKey(icon)).digest('hex').slice(0, 16);
/** Os ícones que o redesenho em andamento pode mudar, por figura: o nome sai da linha de base ou do catálogo (os que nascem e os que somem). */
const REDRAWN: readonly string[] = [
  'Icon.eye', 'Icon.eye12', 'Icon.eye10',
  'Icon.distributeV', 'Icon.distributeH',
  'Icon.distributeTop', 'Icon.distributeVCenter', 'Icon.distributeBottom', 'Icon.distributeLeft', 'Icon.distributeHCenter', 'Icon.distributeRight',
  'Icon.properties', 'Icon.video', 'Icon.trashSmall', 'Icon.toStage', 'Icon.onionMarkers',
];

describe('a linha de base do desenho dos ícones', () => {
  it('o desenho de todo ícone do catálogo confere com a linha de base gravada, fora os redesenhados da lista', () => {
    const now: Record<string, string> = {};
    for (const [name, icon] of catalog()) now[name] = drawingHash(icon);
    const file = new URL(BASELINE_FILE, ROOT);
    // Só quem muda ícone de propósito regrava a linha de base: FLUSH_UPDATE_ICON_BASELINE=1 com o catálogo de agora.
    if (process.env.FLUSH_UPDATE_ICON_BASELINE === '1') {
      const sorted = Object.fromEntries(Object.entries(now).sort(([a], [b]) => (a < b ? -1 : 1)));
      writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
    }
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
    const redrawn = new Set(REDRAWN);
    const problems: string[] = [];
    for (const name of Object.keys(saved)) {
      if (redrawn.has(name)) continue;
      if (!(name in now)) problems.push(`${name}: estava no catálogo e sumiu`);
      else if (now[name] !== saved[name]) problems.push(`${name}: o desenho mudou e o ícone não está na lista dos redesenhados`);
    }
    for (const name of Object.keys(now)) {
      if (!redrawn.has(name) && !(name in saved)) problems.push(`${name}: ícone novo fora da lista dos redesenhados`);
    }
    for (const name of REDRAWN) if (!(name in saved) && !(name in now)) problems.push(`${name}: está na lista dos redesenhados mas não existe na linha de base nem no catálogo`);
    expect(problems).toEqual([]);
  });

  it('a linha de base guarda o catálogo inteiro, em ordem alfabética, com a impressão digital de 16 hex por ícone', () => {
    const saved = JSON.parse(readFileSync(new URL(BASELINE_FILE, ROOT), 'utf8')) as Record<string, string>;
    const names = Object.keys(saved);
    expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : 1)));
    expect(names.length).toBeGreaterThan(200);
    for (const name of names) expect(saved[name], name).toMatch(/^[0-9a-f]{16}$/);
  });

  it('cada Distribute do Align tem o seu desenho', () => {
    const six = ['distributeTop', 'distributeVCenter', 'distributeBottom', 'distributeLeft', 'distributeHCenter', 'distributeRight'] as const;
    const keys = six.map((name) => drawingKey(nodeOf(Icon[name])[0]!));
    expect(new Set(keys).size).toBe(6);
    // Os dois nomes antigos, que serviam a três botões cada um, não existem mais.
    expect(Object.keys(Icon)).not.toContain('distributeV');
    expect(Object.keys(Icon)).not.toContain('distributeH');
    // O painel liga cada botão ao seu desenho.
    const panel = read('src/renderer/components/SidePanels.tsx');
    const titles: Record<string, string> = {
      'Distribute top edge': 'distributeTop', 'Distribute vertical center': 'distributeVCenter', 'Distribute bottom edge': 'distributeBottom',
      'Distribute left edge': 'distributeLeft', 'Distribute horizontal center': 'distributeHCenter', 'Distribute right edge': 'distributeRight',
    };
    for (const [title, name] of Object.entries(titles)) expect(panel, title).toContain(`['${title}', Icon.${name},`);
    expect(panel).not.toMatch(/Icon\.distribute[VH]\b/);
  });

  it('a chave do desenho é a mesma para o mesmo desenho e muda com a geometria, a tinta ou a ordem dos filhos', () => {
    const rect = (x: number, fill = 'currentColor'): IconNode => ({ tag: 'rect', attrs: { x, y: 1, width: 2, height: 2, fill }, children: [] });
    const svgOf = (...children: IconNode[]): IconNode => ({ tag: 'svg', attrs: { width: 8, height: 8, viewBox: '0 0 8 8' }, children });
    // A ordem dos atributos escritos não conta.
    const shuffled: IconNode = { tag: 'rect', attrs: { fill: 'currentColor', height: 2, width: 2, y: 1, x: 3 }, children: [] };
    expect(drawingKey(svgOf(shuffled))).toBe(drawingKey(svgOf(rect(3))));
    expect(drawingKey(svgOf(rect(3)))).not.toBe(drawingKey(svgOf(rect(4))));
    expect(drawingKey(svgOf(rect(3)))).not.toBe(drawingKey(svgOf(rect(3, 'var(--icon-flat)'))));
    expect(drawingKey(svgOf(rect(3), rect(5)))).not.toBe(drawingKey(svgOf(rect(5), rect(3))));
  });
});

describe('os degradês da face', () => {
  it('os degradês da face estão uma vez no documento, do canto da luz ao oposto, um por matiz', () => {
    const defs = nodeOf(IconDefs())[0]!;
    expect(defs.tag).toBe('svg');
    expect(defs.attrs.className).toBe('icon-defs');
    const gradients = defs.children[0]!.children;
    expect(gradients.map((g) => g.attrs.id)).toEqual([ICON_FACE_ID, ...ICON_HUES.map((h) => `${ICON_FACE_ID}-${h}`)]);
    for (const g of gradients) {
      expect(g.tag).toBe('linearGradient');
      expect(g.attrs.gradientUnits).toBe('objectBoundingBox');
      expect([g.attrs.x1, g.attrs.y1, g.attrs.x2, g.attrs.y2]).toEqual([ICON_FACE_GRADIENT.x1, ICON_FACE_GRADIENT.y1, ICON_FACE_GRADIENT.x2, ICON_FACE_GRADIENT.y2]);
      expect(g.children.map((st) => st.attrs.offset)).toEqual(['0', '1']);
    }
    expect(gradients[0]!.children.map((st) => st.attrs.stopColor)).toEqual([`var(${ICON_VOLUME_TOKENS.faceHi})`, `var(${ICON_VOLUME_TOKENS.faceLo})`]);
    for (const hue of ICON_HUES) {
      const g = gradients.find((x) => x.attrs.id === `${ICON_FACE_ID}-${hue}`)!;
      expect(g.children.map((st) => st.attrs.stopColor)).toEqual([`var(${hueTokens(hue).hi})`, `var(${hueTokens(hue).lo})`]);
    }
    // O App monta os degradês uma vez, na raiz sempre presente.
    expect(read('src/renderer/App.tsx').match(/<IconDefs \/>/g)).toHaveLength(1);
    // Todo degradê que um ícone usa existe nos defs.
    const used = new Set<string>();
    for (const [, icon] of catalog()) {
      const visit = (n: IconNode): void => {
        for (const v of Object.values(n.attrs)) { const m = /^url\(#([\w-]+)\)$/.exec(String(v)); if (m) used.add(m[1]!); }
        n.children.forEach(visit);
      };
      visit(icon);
    }
    expect([...used]).toEqual([ICON_FACE_ID]);
  });
});

const ROOT = new URL('../../', import.meta.url);
const read = (rel: string): string => readFileSync(new URL(rel, ROOT), 'utf8');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(new URL(`${dir}/`, ROOT)).sort()) {
    const path = `${dir}/${name}`;
    if (statSync(new URL(path, ROOT)).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

describe('quem desenha ícone', () => {
  it('nenhum componente desenha ícone com svg próprio fora do icons.tsx', () => {
    // O que fica de fora, com o motivo: o gráfico da curva de easing, a amostra da página, a onda do som na Timeline e na janela do envelope, os ícones coloridos da tela inicial e os cursores do palco (imagens, não ícones).
    const apart: Record<string, string> = {
      'src/renderer/components/CustomEaseDialog.tsx': 'o gráfico da curva de easing',
      'src/renderer/components/PageSetupDialog.tsx': 'a amostra da página',
      'src/renderer/components/TimelinePanel.tsx': 'a onda do som (colunas de dado, não ícone)',
      'src/renderer/components/EnvelopeDialog.tsx': 'as faixas e a régua do envelope de um som (onda, linha e pontos de dado)',
      'src/renderer/components/WelcomeScreen.tsx': 'os ícones coloridos da tela inicial',
      'src/renderer/components/StageArea.tsx': 'os cursores do palco',
    };
    for (const path of Object.keys(apart)) expect(read(path), `${path} (${apart[path]}) deixou de ter svg: tire da lista`).toContain('<svg');
    const loose = walk('src/renderer')
      .filter((path) => /\.tsx$/.test(path) && !/\.test\./.test(path) && path !== 'src/renderer/icons.tsx' && !(path in apart))
      .filter((path) => read(path).includes('<svg'));
    expect(loose).toEqual([]);
  });

  it('nenhum componente usa o glifo de texto da bolinha no lugar de um ícone (sairia com meio-tom e franja de cor)', () => {
    const glyph = walk('src/renderer').filter((path) => /\.tsx$/.test(path) && !/\.test\./.test(path)).filter((path) => read(path).includes('•'));
    expect(glyph).toEqual([]);
    // A bolinha das colunas de olho e cadeado das linhas é o ícone do catálogo.
    expect(read('src/renderer/components/TimelinePanel.tsx').match(/Icon\.layerDot/g)).toHaveLength(2);
  });

  it('nenhum componente usa glifo de texto no lugar de ícone (bolinha, × e ■): o glifo sai com meio-tom na borda', () => {
    // O × da coluna de unidade do Tween (um rótulo entre dois campos) é texto de verdade e fica de fora.
    const allowed = new Set(['src/renderer/components/TweenSection.tsx']);
    const glyph = walk('src/renderer')
      .filter((path) => /\.tsx$/.test(path) && !/\.test\./.test(path) && path !== 'src/renderer/icons.tsx' && !allowed.has(path))
      .flatMap((path) => read(path).split('\n').flatMap((line, i) => {
        // O texto de comentário e de JSDoc não conta: só o que vira tela (conteúdo de elemento e literal).
        const code = line.replace(/\/\/.*$/, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\*.*$/, '');
        return />\s*[×■]\s*</.test(code) || /['"`][×■]['"`]/.test(code) ? [`${path}:${i + 1}`] : [];
      }));
    expect(glyph).toEqual([]);
    expect(read('src/renderer/components/ToolsPanel.tsx').match(/Icon\.flyoutMark/g)).toHaveLength(2);
    expect(read('src/renderer/components/TweenSection.tsx')).toContain('<span className="prop-unit">×</span>');
  });
});

/** Os pares seletor/declarações do CSS, sem comentário e com os blocos de @media achatados. */
function cssRules(): { selectors: string[]; body: string }[] {
  const css = read('src/renderer/styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: { selectors: string[]; body: string }[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    rules.push({ selectors: m[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' ')), body: m[2]! });
  }
  return rules;
}

/** O valor de uma propriedade na declaração do bloco (a última), ou null. */
function declared(body: string, property: string): string | null {
  const found = [...body.matchAll(new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+)`, 'g'))];
  return found.length === 0 ? null : found[found.length - 1]![1]!.trim();
}

describe('o CSS dos ícones', () => {
  it('o styles.css não muda o tamanho nem transforma um svg', () => {
    const offenders: string[] = [];
    for (const { selectors, body } of cssRules()) {
      for (const selector of selectors) {
        const last = selector.split(/[\s>+~]+/).pop()!;
        if (!/^svg(?![\w-])/.test(last)) continue;
        for (const property of ['width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'transform', 'scale', 'rotate', 'zoom']) {
          if (declared(body, property) !== null) offenders.push(`${selector} { ${property} }`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('os botões só de ícone pintam com a tinta do ícone e o desabilitado guarda a fração da família', () => {
    const rules = cssRules();
    const rulesOf = (selector: string) => rules.filter((r) => r.selectors.includes(selector));
    const inkOf = (selector: string): string | null => {
      const values = rulesOf(selector).map((r) => declared(r.body, 'color')).filter((v): v is string => v !== null);
      return values.length === 0 ? null : values[values.length - 1]!;
    };
    const inked = [
      '.tool-button', '.tool-button:disabled', '.tool-button.out-of-scope', '.icon-button', '.icon-button:disabled', '.layer-toggle', '.layer-eye', '.layer-lock', '.layer-outline', '.layer-icon', '.align-button', '.library-buttons button', '.library-buttons button:disabled', '.library-triangle', '.mini-button',
      '.mini-button:disabled', '.color-well .chip-icon', '.corner-icon', '.history-footer-icon', '.history-footer-icon:disabled', '.scene-footer button', '.scene-footer button:disabled', '.lp-spot svg', '.library-search-clear',
    ];
    const notInk = inked.filter((selector) => inkOf(selector) !== 'var(--icon-ink)');
    expect(notInk, 'seletores que não pintam com var(--icon-ink)').toEqual([]);

    const strips: Record<string, string> = {
      '.panel-menu': '--panel-menu-ink', '.tabs-more': '--panel-menu-ink', '.tab-close': '--tab-close-ink',
      '.rdock-collapse': '--dark-strip-ink', '.floating-bar button': '--dark-strip-ink', '.floating-strip button': '--dark-strip-ink',
    };
    for (const [selector, token] of Object.entries(strips)) expect(inkOf(selector), selector).toBe(`var(${token})`);
    // O × da aba não perde contraste por opacidade: a tinta é a do token.
    expect(rulesOf('.tab-close').map((r) => declared(r.body, 'opacity')).filter((v) => v !== null)).toEqual([]);

    // O desabilitado é o mesmo desenho com a fração do contraste da família, na opacidade do svg.
    const families: Record<IconDimFamily, string[]> = {
      tools: ['.tool-button:disabled svg', '.tool-button.out-of-scope svg', '.mini-button:disabled svg', '.lp-spot.off svg'],
      timelineToggle: [
        "[data-layout='timeline.header.outline'][aria-disabled='true'] svg", "[data-layout='timeline.centerFrame']:disabled svg", "[data-layout='timeline.onionSkin']:disabled svg",
        "[data-layout='timeline.onionOutlines']:disabled svg", "[data-layout='timeline.editMultiple']:disabled svg", "[data-layout='timeline.modifyMarkers']:disabled svg",
      ],
      layerVisibility: ["[data-layout='timeline.header.eye'][aria-disabled='true'] svg", "[data-layout='timeline.header.lock'][aria-disabled='true'] svg"],
      delete: ["[data-layout='timeline.deleteLayer']:disabled svg", "[data-layout='library.delete']:disabled svg"],
      layerNew: ["[data-layout='timeline.newLayer']:disabled svg", "[data-layout='timeline.newFolder']:disabled svg"],
      libraryNew: ["[data-layout='library.newSymbol']:disabled svg", "[data-layout='library.newFolder']:disabled svg"],
      libraryProperties: ["[data-layout='library.properties']:disabled svg"],
    };
    const wrong: string[] = [];
    for (const [family, selectors] of Object.entries(families) as [IconDimFamily, string[]][]) {
      for (const selector of selectors) {
        const opacities = rulesOf(selector).map((r) => declared(r.body, 'opacity'));
        if (opacities.length === 0 || opacities.some((v) => v === null || Math.abs(Number(v) - ICON_DISABLED_FRACTION[family]) > 1e-9)) wrong.push(`${family}: ${selector} → ${opacities.join(' e ') || 'sem regra'}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('o triângulo de grupo do Tools é um ícone da grade na tinta cheia, sem borda de CSS nem opacidade', () => {
    const marker = cssRules().filter((r) => r.selectors.includes('.group-marker'));
    expect(marker.length).toBeGreaterThan(0);
    for (const { body } of marker) {
      expect(declared(body, 'opacity')).toBeNull();
      expect(declared(body, 'border')).toBeNull();
    }
    // Os dois lugares do Tools que o desenham (botão de grupo e botão de menu) usam o ícone do catálogo.
    expect(read('src/renderer/components/ToolsPanel.tsx').match(/<span className="group-marker">\{Icon\.groupMarker\}<\/span>/g)).toHaveLength(2);
  });

  it('o × da aba reage ao mouse: o quadrado cresce por sombra de caixa com a face e a tinta dos tokens', () => {
    const rule = cssRules().find((r) => r.selectors.includes('.tab-close:hover'));
    expect(rule, 'regra do .tab-close:hover').toBeDefined();
    expect(declared(rule!.body, 'background')).toBe('var(--tab-close-hover-face)');
    expect(declared(rule!.body, 'color')).toBe('var(--tab-close-hover-ink)');
    expect(declared(rule!.body, 'box-shadow')).toBe('0 0 0 2px var(--tab-close-hover-face)');
    // O quadrado cresce sem mexer no layout da aba: nenhuma medida muda com o mouse.
    for (const property of ['width', 'height', 'margin', 'padding', 'border']) expect(declared(rule!.body, property), property).toBeNull();
  });

  it('a cor só aparece nos contextos em cor: o Tools com o mouse em cima ou apertado e o que leva icon-colored', () => {
    const colorContext = ':is(.tools-palette .tool-button:not(:disabled):not(.out-of-scope):is(:hover, :active), .icon-colored)';
    const css = read('src/renderer/styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
    // Toda regra que pinta a parte pelo matiz (o fill do liso, do realce, da face, ou a tinta) mora sob o contexto.
    const coloured = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel, body]) => /var\(--hue-(?:hi|lo|ink|face)\)|url\(#icon-face-/.test(body!) && /\[data-hue/.test(sel!));
    expect(coloured.length).toBe(3 + ICON_HUES.length);
    for (const [, sel] of coloured) expect(sel!.trim().startsWith(colorContext), sel!.trim()).toBe(true);
    // Cada matiz declara o degradê e as três tintas pelos tokens dele.
    for (const hue of ICON_HUES) {
      const own = cssRules().find((r) => r.selectors.includes(`[data-hue='${hue}']`));
      expect(own, hue).toBeDefined();
      expect(declared(own!.body, '--hue-hi')).toBe(`var(${hueTokens(hue).hi})`);
      expect(declared(own!.body, '--hue-lo')).toBe(`var(${hueTokens(hue).lo})`);
      expect(declared(own!.body, '--hue-ink')).toBe(`var(${hueTokens(hue).ink})`);
      const face = coloured.find(([, sel, body]) => sel!.includes(`[data-hue='${hue}']`) && body!.includes(`url(#${ICON_FACE_ID}-${hue})`));
      expect(face, `face do matiz ${hue}`).toBeDefined();
    }
    // Todo ícone com matiz declara só matizes conhecidos, e o que ele pinta de cor mora nesses atributos (não em fill/stroke de cor).
    const known = new Set<string>(ICON_HUES);
    for (const [name, icon] of catalog()) {
      const visit = (n: IconNode): void => {
        const hue = n.attrs['data-hue'];
        if (hue !== undefined) expect(known.has(String(hue)), `${name}: matiz ${String(hue)}`).toBe(true);
        n.children.forEach(visit);
      };
      visit(icon);
    }
  });

  it('o mouse em cima, o apertado e o ligado não mudam o ícone do cabeçalho das camadas, do Align e dos pés da Timeline e da Library', () => {
    const feet = ['.layer-header', '.timeline-bottombar', '.layer-footer', '.frame-footer', '.library-buttons', '.align-button'];
    const touched: string[] = [];
    for (const { selectors, body } of cssRules()) {
      for (const selector of selectors) {
        if (!/:(hover|active)|\.toggled/.test(selector) || !feet.some((f) => selector.includes(f))) continue;
        // O botão pode mudar de fundo; o ícone (fill, stroke, color, opacity do svg ou do que está nele) não.
        if (/(?:^|[;\s])(fill|stroke|color|opacity)\s*:/.test(body)) touched.push(`${selector} { ${body.trim()} }`);
        if (/\bsvg\b/.test(selector)) touched.push(selector);
      }
    }
    expect(touched).toEqual([]);
    // Nenhum desses pés leva icon-colored: o ícone do Align e dos botões de camada e da Library fica cinza com o mouse em cima (o Onion Skin e o Center Frame ficam em cor sempre).
    expect(read('src/renderer/components/SidePanels.tsx')).not.toContain('icon-colored');
    expect(read('src/renderer/components/LibraryPanel.tsx').match(/icon-colored/g)).toHaveLength(2);
  });

  it('a barra do No color fica dentro da amostra', () => {
    for (const name of ['noColor', 'noColor12'] as const) {
      const icon = nodeOf(Icon[name])[0]!;
      const [swatch, bar] = [icon.children.find((c) => c.tag === 'rect')!, icon.children.find((c) => c.tag === 'path')!];
      const [x, y, w, h] = [Number(swatch.attrs.x), Number(swatch.attrs.y), Number(swatch.attrs.width), Number(swatch.attrs.height)];
      // A amostra tem contorno de 1 px: o interior vai de x + 0,5 a x + w - 0,5. A barra (traço de largura 2) fica inteira nesse interior.
      const half = Number(bar.attrs.strokeWidth ?? 1) / 2;
      const nums = String(bar.attrs.d).match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      const xs = nums.filter((_, i) => i % 2 === 0);
      const ys = nums.filter((_, i) => i % 2 === 1);
      const [loX, hiX, loY, hiY] = [Math.min(...xs) - half, Math.max(...xs) + half, Math.min(...ys) - half, Math.max(...ys) + half];
      expect(loX, `${name}: esquerda da barra`).toBeGreaterThanOrEqual(x + 0.5);
      expect(loY, `${name}: topo da barra`).toBeGreaterThanOrEqual(y + 0.5);
      expect(hiX, `${name}: direita da barra`).toBeLessThanOrEqual(x + w - 0.5 + 1e-9);
      expect(hiY, `${name}: base da barra`).toBeLessThanOrEqual(y + h - 0.5 + 1e-9);
    }
  });

  it('sem documento a fração do Tools vem só do contêiner: o svg não aplica a do desabilitado ou fora do escopo de novo', () => {
    const rules = cssRules();
    const container = rules.filter((r) => r.selectors.includes('.workspace[data-no-document] .tools-panel > :not(.panel-grip):not(.tools-tab)'));
    expect(container.map((r) => Number(declared(r.body, 'opacity')))).toEqual([ICON_DISABLED_FRACTION.tools]);
    // Mais específica que `.tool-button.out-of-scope svg` e `.tool-button:disabled svg`: devolve o svg à opacidade cheia.
    const reset = rules.filter((r) => r.selectors.includes('.workspace[data-no-document] .tools-panel svg'));
    expect(reset.map((r) => declared(r.body, 'opacity'))).toEqual(['1']);
  });
});
