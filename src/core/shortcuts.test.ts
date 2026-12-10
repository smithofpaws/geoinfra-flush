import { describe, expect, it } from 'vitest';
import { SHORTCUT_COMMANDS, SHORTCUT_GROUPS, scopeOfGroup, shortcutCommand } from './shortcutCatalog';
import {
  FACTORY_SET_NAME,
  FACTORY_SHORTCUT_PREFS,
  FACTORY_SHORTCUT_SET,
  REPEATING_COMMANDS,
  TEXT_FIELD_COMMANDS,
  activeShortcutSet,
  addEmptyRow,
  assignKey,
  commandsForKey,
  conflictsOf,
  dropEmptyRows,
  electronAccelerator,
  isFactorySet,
  keyAllowed,
  keyName,
  parseShortcutPrefs,
  removeKeyRow,
  serializeShortcutPrefs,
  shortcutKeys,
  shortcutSetHtml,
  shortcutText,
  testMovieKeys,
  toolForKey,
  toolShortcutText,
  type KeyStroke,
  type ShortcutSet,
} from './shortcuts';

const stroke = (key: string, code: string, mods: Partial<Pick<KeyStroke, 'ctrl' | 'alt' | 'shift' | 'meta'>> = {}): KeyStroke => ({ key, code, ctrl: false, alt: false, shift: false, ...mods });
const user = (name = 'Meu'): ShortcutSet => ({ name, keys: FACTORY_SHORTCUT_SET.keys });
const cmd = (id: string) => shortcutCommand(id)!;

describe('keyName', () => {
  it('os nomes da lista do original, letras pelo code com Alt e Shift, ABNT2, numérico, só modificadores e Esc → null', () => {
    expect(keyName(stroke('g', 'KeyG', { ctrl: true }))).toBe('Ctrl+G');
    expect(keyName(stroke('G', 'KeyG', { shift: true }))).toBe('Shift+G');
    expect(keyName(stroke('å', 'KeyQ', { alt: true }))).toBe('Alt+Q');
    expect(keyName(stroke('Q', 'KeyQ', { ctrl: true, alt: true, shift: true }))).toBe('Ctrl+Alt+Shift+Q');
    expect(keyName(stroke('!', 'Digit1', { ctrl: true, shift: true }))).toBe('Ctrl+Shift+1');
    expect(keyName(stroke('F2', 'F2'))).toBe('F2');
    expect(keyName(stroke('F24', 'F24'))).toBe('F24');
    expect(keyName(stroke('Delete', 'Delete'))).toBe('Delete');
    expect(keyName(stroke('Home', 'Home'))).toBe('Home');
    expect(keyName(stroke('PageUp', 'PageUp'))).toBe('Page Up');
    expect(keyName(stroke('ArrowUp', 'ArrowUp', { ctrl: true, shift: true }))).toBe('Ctrl+Shift+Up');
    expect(keyName(stroke('Enter', 'Enter'))).toBe('Enter');
    expect(keyName(stroke(' ', 'Space'))).toBe('Spacebar');
    expect(keyName(stroke('Backspace', 'Backspace', { alt: true }))).toBe('Alt+Backspace');
    expect(keyName(stroke('5', 'Digit5'))).toBe('5');
    expect(keyName(stroke('/', 'Slash'))).toBe('/');
    // A forma de cima da pontuação volta à de baixo.
    expect(keyName(stroke('?', 'Slash', { ctrl: true, shift: true }))).toBe('Ctrl+Shift+/');
    expect(keyName(stroke('<', 'Comma', { shift: true }))).toBe('Shift+,');
    expect(keyName(stroke('>', 'Period', { shift: true }))).toBe('Shift+.');
    expect(keyName(stroke('+', 'Equal', { ctrl: true, shift: true }))).toBe('Ctrl+Shift+=');
    expect(keyName(stroke('=', 'Equal', { ctrl: true }))).toBe('Ctrl+=');
    expect(keyName(stroke('-', 'Minus', { ctrl: true }))).toBe('Ctrl+-');
    // ABNT2: a tecla do ";" tem code Slash e a do "'" tem code Backquote; o key manda.
    expect(keyName(stroke(';', 'Slash', { ctrl: true }))).toBe('Ctrl+;');
    expect(keyName(stroke("'", 'Backquote', { ctrl: true }))).toBe("Ctrl+'");
    expect(keyName(stroke('Dead', 'Quote'))).toBe("'");
    expect(keyName(stroke('/', 'IntlRo', { ctrl: true }))).toBe('Ctrl+/');
    // Numérico com o nome das teclas principais.
    expect(keyName(stroke('5', 'Numpad5'))).toBe('5');
    expect(keyName(stroke('+', 'NumpadAdd', { ctrl: true }))).toBe('Ctrl+=');
    expect(keyName(stroke('-', 'NumpadSubtract', { ctrl: true }))).toBe('Ctrl+-');
    expect(keyName(stroke('Enter', 'NumpadEnter'))).toBe('Enter');
    expect(keyName(stroke('/', 'NumpadDivide'))).toBe('/');
    // Sem nome.
    expect(keyName(stroke('Control', 'ControlLeft', { ctrl: true }))).toBeNull();
    expect(keyName(stroke('Shift', 'ShiftLeft', { shift: true }))).toBeNull();
    expect(keyName(stroke('Escape', 'Escape'))).toBeNull();
    expect(keyName(stroke('Tab', 'Tab'))).toBeNull();
    expect(keyName(stroke('g', 'KeyG', { meta: true }))).toBeNull();
  });

  it('evento sem code (sintético): letra e número pelo key', () => {
    expect(keyName(stroke('g', '', { ctrl: true }))).toBe('Ctrl+G');
    expect(keyName(stroke('5', ''))).toBe('5');
  });
});

describe('o conjunto de fábrica', () => {
  it('chama-se Flush Standard, é congelado e tem todo comando do catálogo', () => {
    expect(FACTORY_SHORTCUT_SET.name).toBe(FACTORY_SET_NAME);
    expect(Object.isFrozen(FACTORY_SHORTCUT_SET)).toBe(true);
    expect(Object.keys(FACTORY_SHORTCUT_SET.keys)).toHaveLength(SHORTCUT_COMMANDS.length);
    expect(isFactorySet(FACTORY_SHORTCUT_SET)).toBe(true);
    expect(isFactorySet(user())).toBe(false);
  });

  it('ids únicos; grupos de ActionScript e Workspace Accessibility desabilitados', () => {
    expect(new Set(SHORTCUT_COMMANDS.map((c) => c.id)).size).toBe(SHORTCUT_COMMANDS.length);
    expect(SHORTCUT_GROUPS.map((g) => `${g.label}:${g.enabled}`)).toEqual([
      'Actions Panel Commands:false', 'Debug Movie Commands:false', 'Drawing Menu Commands:true', 'Script Edit Commands:false',
      'Test Movie Menu Commands:true', 'Tools Panel:true', 'Workspace Accessibility Commands:false',
    ]);
    expect(scopeOfGroup('testMovieMenu')).toBe('testMovie');
    expect(scopeOfGroup('toolsPanel')).toBe('main');
  });

  it('shortcutText é a 1ª tecla; sem atalho, undefined', () => {
    expect(shortcutText(FACTORY_SHORTCUT_SET, 'Window > Library')).toBe('Ctrl+L');
    expect(shortcutText(FACTORY_SHORTCUT_SET, 'Control > Rewind')).toBe('Shift+,');
    expect(shortcutText(FACTORY_SHORTCUT_SET, 'Modify > Transform > Flip Vertical')).toBeUndefined();
    expect(toolShortcutText(FACTORY_SHORTCUT_SET, 'zoom')).toBe('Z');
  });

  it('a fábrica traz as teclas a mais do original: Library F11, Rewind Ctrl+Alt+R, Publish Preview Ctrl+F12, Clear com Backspace, Clear e Delete', () => {
    const f = FACTORY_SHORTCUT_SET.keys;
    expect(f['Window > Library']).toEqual(['Ctrl+L', 'F11']);
    expect(f['Control > Rewind']).toEqual(['Shift+,', 'Ctrl+Alt+R']);
    expect(f['File > Publish Preview > Default - (HTML)']).toEqual(['F12', 'Ctrl+F12']);
    expect(f['Edit > Clear']).toEqual(['Backspace', 'Clear', 'Delete']);
  });
});

describe('commandsForKey', () => {
  it('acha o comando pela tecla, por escopo; a antiga não acha depois de trocada', () => {
    expect(commandsForKey(FACTORY_SHORTCUT_SET, 'main', 'Ctrl+G').map((c) => c.id)).toEqual(['Modify > Group']);
    expect(commandsForKey(FACTORY_SHORTCUT_SET, 'main', 'F11').map((c) => c.id)).toEqual(['Window > Library']);
    expect(commandsForKey(FACTORY_SHORTCUT_SET, 'testMovie', 'Ctrl+W').map((c) => c.id)).toEqual(['Test Movie > File > Close']);
    expect(commandsForKey(FACTORY_SHORTCUT_SET, 'main', 'Ctrl+Q').map((c) => c.id)).toEqual(['File > Exit']);
    const set = assignKey(user(), 'Modify > Group', 0, 'Ctrl+Shift+1', false);
    expect(commandsForKey(set, 'main', 'Ctrl+Shift+1').map((c) => c.id)).toEqual(['Modify > Group']);
    expect(commandsForKey(set, 'main', 'Ctrl+G')).toEqual([]);
  });

  it('commandsForKey acha Hide Panels/Properties/History/Play/Step pela tecla nova e não pela antiga', () => {
    let set = user();
    set = assignKey(set, 'Window > Hide Panels', 0, 'Ctrl+F5', false);
    set = assignKey(set, 'Window > Properties', 0, 'Ctrl+F6', false);
    set = assignKey(set, 'Window > Other Panels > History', 0, 'Ctrl+F7', false);
    set = assignKey(set, 'Control > Play', 0, 'Ctrl+Enter', true);
    set = assignKey(set, 'Control > Step Forward One Frame', 0, 'Ctrl+.', false);
    expect(commandsForKey(set, 'main', 'Ctrl+F5').map((c) => c.id)).toEqual(['Window > Hide Panels']);
    expect(commandsForKey(set, 'main', 'F4')).toEqual([]);
    expect(commandsForKey(set, 'main', 'Ctrl+F6').map((c) => c.id)).toEqual(['Window > Properties']);
    expect(commandsForKey(set, 'main', 'Ctrl+F3')).toEqual([]);
    expect(commandsForKey(set, 'main', 'Ctrl+F7').map((c) => c.id)).toEqual(['Window > Other Panels > History']);
    expect(commandsForKey(set, 'main', 'Ctrl+F10')).toEqual([]);
    expect(commandsForKey(set, 'main', 'Ctrl+Enter').map((c) => c.id)).toEqual(['Control > Play']);
    expect(commandsForKey(set, 'main', 'Enter')).toEqual([]);
    expect(commandsForKey(set, 'main', 'Ctrl+.').map((c) => c.id)).toEqual(['Control > Step Forward One Frame']);
    expect(commandsForKey(set, 'main', '.')).toEqual([]);
  });

  it('Object Drawing com outra tecla: a mesma regra de repetição (não está em REPEATING_COMMANDS)', () => {
    const set = assignKey(user(), 'tool:objectDrawing', 0, 'F7', false);
    expect(commandsForKey(set, 'main', 'F7').map((c) => c.id)).toEqual(['Modify > Timeline > Convert to Blank Keyframes', 'tool:objectDrawing']);
    expect(commandsForKey(FACTORY_SHORTCUT_SET, 'main', 'J').map((c) => c.action.kind)).toEqual(['objectDrawing']);
    expect(REPEATING_COMMANDS.has('tool:objectDrawing')).toBe(false);
  });

  it('TEXT_FIELD_COMMANDS não tem ferramentas', () => {
    for (const id of TEXT_FIELD_COMMANDS) {
      expect(shortcutCommand(id), id).toBeDefined();
      expect(shortcutCommand(id)!.group).toBe('drawingMenu');
    }
    for (const id of REPEATING_COMMANDS) expect(shortcutCommand(id), id).toBeDefined();
  });
});

describe('toolForKey', () => {
  const shows = (t: string) => t === 'rectangle' || t === 'oval' || t === 'brush';

  it('R, O e B ficam no Rectangle, Oval e Brush (as irmãs inertes não entram)', () => {
    expect(toolForKey(FACTORY_SHORTCUT_SET, 'R', 'selection', shows)).toBe('rectangle');
    expect(toolForKey(FACTORY_SHORTCUT_SET, 'R', 'rectangle', shows)).toBe('rectangle');
    expect(toolForKey(FACTORY_SHORTCUT_SET, 'O', 'pen', shows)).toBe('oval');
    expect(toolForKey(FACTORY_SHORTCUT_SET, 'B', 'brush', shows)).toBe('brush');
    expect(toolForKey(FACTORY_SHORTCUT_SET, 'Z', 'pen', shows)).toBe('zoom');
    expect(toolForKey(FACTORY_SHORTCUT_SET, 'M', 'pen', shows)).toBe('bind');
    expect(toolForKey(FACTORY_SHORTCUT_SET, 'Ctrl+G', 'pen', shows)).toBeNull();
  });

  it('tecla nova escolhe a ferramenta; a de antes não', () => {
    const set = assignKey(user(), 'tool:rectangle', 0, '5', false);
    expect(toolForKey(set, '5', 'selection', shows)).toBe('rectangle');
    // A R ainda é da Rectangle Primitive (inerte, a única candidata): a Rectangle não responde mais a ela.
    expect(toolForKey(set, 'R', 'selection', shows)).toBe('rectanglePrimitive');
  });

  it('duas ferramentas no escopo com a mesma tecla alternam, começando pela que a casa mostra', () => {
    let set = assignKey(user(), 'tool:oval', 0, 'R', false);
    // R: Rectangle e Oval; nenhuma ativa → a que a casa mostra (Oval); com a Oval ativa → a seguinte em volta (Rectangle).
    expect(toolForKey(set, 'R', 'pen', (t) => t === 'oval')).toBe('oval');
    expect(toolForKey(set, 'R', 'oval', shows)).toBe('rectangle');
    expect(toolForKey(set, 'R', 'rectangle', shows)).toBe('oval');
    set = assignKey(set, 'tool:oval', 0, 'O', false);
    expect(toolForKey(set, 'R', 'oval', shows)).toBe('rectangle');
  });

  it('se nenhuma está no escopo, alterna entre todas', () => {
    const prim = assignKey(assignKey(user(), 'tool:ovalPrimitive', 0, '7', false), 'tool:rectanglePrimitive', 0, '7', false);
    expect(toolForKey(prim, '7', 'pen', () => false)).toBe('ovalPrimitive');
    expect(toolForKey(prim, '7', 'ovalPrimitive', () => false)).toBe('rectanglePrimitive');
  });
});

describe('keyAllowed', () => {
  it('menu recusa Q, Shift+Q, Alt+Q, 5; aceita /, F4, Delete, Home, Enter, Ctrl+Alt+Shift+Q', () => {
    const menu = cmd('Modify > Group');
    for (const k of ['Q', 'Shift+Q', 'Alt+Q', '5', 'Shift+5']) expect(keyAllowed(menu, k), k).toBe(false);
    for (const k of ['/', 'F4', 'Delete', 'Home', 'Enter', 'Ctrl+Alt+Shift+Q', 'Ctrl+G', 'Ctrl+Shift+1', ',', 'Page Up']) expect(keyAllowed(menu, k), k).toBe(true);
  });

  it('ferramenta aceita G, 5, Shift+G, Ctrl+G, F2', () => {
    const tool = cmd('tool:rectangle');
    for (const k of ['G', '5', 'Shift+G', 'Ctrl+G', 'F2', 'Ctrl+Shift+K']) expect(keyAllowed(tool, k), k).toBe(true);
  });
});

describe('conflito e Reassign', () => {
  it('conflictsOf: escopo main junta Drawing e Tools; Test Movie à parte (Ctrl+J no Loop não conflita com Document)', () => {
    expect(conflictsOf(FACTORY_SHORTCUT_SET, 'Modify > Group', 'Ctrl+B').map((c) => c.id)).toEqual(['Modify > Break Apart']);
    expect(conflictsOf(FACTORY_SHORTCUT_SET, 'tool:translate3d', 'R').map((c) => c.id)).toEqual(['tool:rectangle', 'tool:rectanglePrimitive']);
    expect(conflictsOf(FACTORY_SHORTCUT_SET, 'Modify > Group', 'Ctrl+G')).toEqual([]);
    expect(conflictsOf(FACTORY_SHORTCUT_SET, 'Test Movie > Control > Loop', 'Ctrl+J')).toEqual([]);
    expect(conflictsOf(FACTORY_SHORTCUT_SET, 'Test Movie > Control > Loop', 'Ctrl+B')).toEqual([]);
    expect(conflictsOf(FACTORY_SHORTCUT_SET, 'Modify > Document...', 'Ctrl+W').map((c) => c.id)).toEqual(['File > Close']);
  });

  it('assignKey com reassign tira a tecla de todos os outros do escopo, não do Test Movie', () => {
    const base = assignKey(user(), 'Test Movie > View > Zoom In', 0, 'Ctrl+B', false);
    const set = assignKey(base, 'Modify > Ungroup', 0, 'Ctrl+B', true);
    expect(set.keys['Modify > Break Apart']).toEqual([]);
    expect(set.keys['Modify > Ungroup']).toEqual(['Ctrl+B']);
    expect(set.keys['Test Movie > View > Zoom In']).toEqual(['Ctrl+B']);
    // Sem reassign os outros ficam como estão.
    const plain = assignKey(user(), 'Modify > Ungroup', 0, 'Ctrl+B', false);
    expect(plain.keys['Modify > Break Apart']).toEqual(['Ctrl+B']);
  });

  it('assignKey troca a linha: a tecla de antes deixa de achar o comando, a nova acha', () => {
    const set = assignKey(user(), 'Window > Library', 1, 'Ctrl+Shift+Y', false);
    expect(set.keys['Window > Library']).toEqual(['Ctrl+L', 'Ctrl+Shift+Y']);
    expect(commandsForKey(set, 'main', 'F11')).toEqual([]);
    expect(commandsForKey(set, 'main', 'Ctrl+Shift+Y').map((c) => c.id)).toEqual(['Window > Library']);
    // row === linhas acrescenta.
    expect(assignKey(user(), 'Modify > Group', 1, 'Ctrl+Shift+1', false).keys['Modify > Group']).toEqual(['Ctrl+G', 'Ctrl+Shift+1']);
  });

  it('removeKeyRow do único atalho deixa o comando sem atalho e o menu sem texto', () => {
    const set = removeKeyRow(user(), 'Modify > Group', 0);
    expect(set.keys['Modify > Group']).toEqual([]);
    expect(shortcutText(set, 'Modify > Group')).toBeUndefined();
    expect(removeKeyRow(user(), 'Window > Library', 0).keys['Window > Library']).toEqual(['F11']);
  });

  it('o conjunto de fábrica não muda; nenhuma função muta o recebido', () => {
    expect(assignKey(FACTORY_SHORTCUT_SET, 'Modify > Group', 0, 'Ctrl+Shift+1', false)).toBe(FACTORY_SHORTCUT_SET);
    expect(removeKeyRow(FACTORY_SHORTCUT_SET, 'Modify > Group', 0)).toBe(FACTORY_SHORTCUT_SET);
    expect(addEmptyRow(FACTORY_SHORTCUT_SET, 'Modify > Group')).toBe(FACTORY_SHORTCUT_SET);
    const before = JSON.stringify(user());
    const u = user();
    assignKey(u, 'Modify > Group', 0, 'Ctrl+Shift+1', true);
    expect(JSON.stringify(u)).toBe(before);
  });

  it('addEmptyRow e dropEmptyRows: a linha <empty> vai e volta', () => {
    const set = addEmptyRow(user(), 'Modify > Group');
    expect(set.keys['Modify > Group']).toEqual(['Ctrl+G', '']);
    expect(shortcutText(set, 'Modify > Group')).toBe('Ctrl+G');
    expect(dropEmptyRows(set, 'Modify > Group').keys['Modify > Group']).toEqual(['Ctrl+G']);
    expect(dropEmptyRows(set).keys['Modify > Group']).toEqual(['Ctrl+G']);
    expect(commandsForKey(set, 'main', '')).toEqual([]);
  });
});

describe('o arquivo de preferências', () => {
  const custom = (): ReturnType<typeof parseShortcutPrefs> => ({
    current: 'Meu',
    sets: [assignKey({ name: 'Meu', keys: FACTORY_SHORTCUT_SET.keys }, 'Modify > Group', 0, 'Ctrl+Shift+1', false)],
  });

  it('parse/serialize ida e volta', () => {
    const prefs = custom();
    const again = parseShortcutPrefs(serializeShortcutPrefs(prefs));
    expect(again).toEqual(prefs);
    expect(activeShortcutSet(again).keys['Modify > Group']).toEqual(['Ctrl+Shift+1']);
  });

  it('inválido, outra versão ou null → fábrica', () => {
    expect(parseShortcutPrefs(null)).toBe(FACTORY_SHORTCUT_PREFS);
    expect(parseShortcutPrefs('{')).toBe(FACTORY_SHORTCUT_PREFS);
    expect(parseShortcutPrefs('[]')).toBe(FACTORY_SHORTCUT_PREFS);
    expect(parseShortcutPrefs(JSON.stringify({ version: 0, current: 'Meu', sets: [] }))).toBe(FACTORY_SHORTCUT_PREFS);
    expect(parseShortcutPrefs(JSON.stringify({ version: 2, current: 'Meu', sets: [] }))).toBe(FACTORY_SHORTCUT_PREFS);
    expect(parseShortcutPrefs(JSON.stringify({ version: 1, current: 5, sets: [] }))).toBe(FACTORY_SHORTCUT_PREFS);
    expect(activeShortcutSet(FACTORY_SHORTCUT_PREFS)).toBe(FACTORY_SHORTCUT_SET);
  });

  it('atual inexistente → fábrica', () => {
    const text = JSON.stringify({ version: 1, current: 'Sumiu', sets: [{ name: 'Meu', keys: {} }] });
    const p = parseShortcutPrefs(text);
    expect(p.current).toBe(FACTORY_SET_NAME);
    expect(p.sets.map((s) => s.name)).toEqual(['Meu']);
    expect(activeShortcutSet(p)).toBe(FACTORY_SHORTCUT_SET);
  });

  it('comando ausente no arquivo recebe a tecla de fábrica; id desconhecido e "" somem; conjunto repetido ou com o nome da fábrica some', () => {
    const text = JSON.stringify({
      version: 1,
      current: 'Meu',
      sets: [
        { name: 'Meu', keys: { 'Modify > Group': ['', 'Ctrl+Shift+1'], 'Modify > Ungroup': [], 'Id que nao existe': ['Ctrl+9'] } },
        { name: 'meu', keys: {} },
        { name: FACTORY_SET_NAME, keys: {} },
        { name: '  ', keys: {} },
      ],
    });
    const p = parseShortcutPrefs(text);
    expect(p.sets).toHaveLength(1);
    const keys = p.sets[0]!.keys;
    expect(keys['Modify > Group']).toEqual(['Ctrl+Shift+1']);
    expect(keys['Modify > Ungroup']).toEqual([]);
    expect(keys['Modify > Break Apart']).toEqual(['Ctrl+B']);
    expect(Object.keys(keys)).toHaveLength(SHORTCUT_COMMANDS.length);
    expect('Id que nao existe' in keys).toBe(false);
  });
});

describe('janela do Test Movie e Electron', () => {
  it('testMovieKeys devolve as teclas de todos os comandos do Test Movie', () => {
    const { commands } = testMovieKeys(FACTORY_SHORTCUT_SET);
    expect(commands['Test Movie > View > Zoom In']).toEqual(['Ctrl+=']);
    expect(commands['Test Movie > View > Magnification > 100%']).toEqual(['Ctrl+1']);
    expect(commands['Test Movie > Control > Play']).toEqual(['Enter']);
    expect(commands['Test Movie > Control > Rewind']).toEqual(['Shift+,', 'Ctrl+Alt+R']);
    expect(commands['Test Movie > Control > Loop']).toEqual([]);
    expect('Test Movie > File > Close' in commands).toBe(false);
  });

  it('testMovieKeys e electronAccelerator', () => {
    const factory = testMovieKeys(FACTORY_SHORTCUT_SET);
    expect([factory.close, factory.exit]).toEqual([['Ctrl+W'], ['Ctrl+Q']]);
    const set = assignKey(assignKey(user(), 'Test Movie > File > Close', 0, 'Ctrl+Shift+W', false), 'File > Exit', 0, 'Ctrl+Alt+Q', false);
    const mine = testMovieKeys(set);
    expect([mine.close, mine.exit]).toEqual([['Ctrl+Shift+W'], ['Ctrl+Alt+Q']]);
    expect(electronAccelerator('Ctrl+Alt+Shift+Q')).toBe('Ctrl+Alt+Shift+Q');
    expect(electronAccelerator('Page Up')).toBe('PageUp');
    expect(electronAccelerator('Ctrl+Spacebar')).toBe('Ctrl+Space');
    expect(electronAccelerator('Ctrl+=')).toBe('Ctrl+=');
    expect(electronAccelerator('Shift+,')).toBe('Shift+,');
    expect(electronAccelerator('Ctrl+-')).toBe('Ctrl+-');
    expect(electronAccelerator('F4')).toBe('F4');
  });
});

describe('shortcutSetHtml', () => {
  it('título com o nome, uma tabela por grupo habilitado, menus em negrito, teclas com ", ", texto escapado', () => {
    const html = shortcutSetHtml({ name: 'A<B> & "C"', keys: FACTORY_SHORTCUT_SET.keys });
    expect(html).toContain('<title>A&lt;B&gt; &amp; &quot;C&quot;</title>');
    expect(html).toContain('<h1>A&lt;B&gt; &amp; &quot;C&quot;</h1>');
    expect(html.match(/<table/g)).toHaveLength(3);
    expect(html).toContain('<h2>Drawing Menu Commands</h2>');
    expect(html).toContain('<h2>Tools Panel</h2>');
    expect(html).not.toContain('Actions Panel Commands');
    expect(html).toContain('<b>Modify</b>');
    expect(html).toContain('<b>Transform &gt;</b>');
    expect(html).toContain('<td>Ctrl+L, F11</td>');
    expect(html).toContain('<td>Backspace, Clear, Delete</td>');
  });
});

describe('F1 e a ajuda', () => {
  it('F1 vale com o foco num campo de texto e a janela do filme não tem tecla de ajuda', () => {
    expect(TEXT_FIELD_COMMANDS.has('Help > Flush Help')).toBe(true);
    expect(commandsForKey(FACTORY_SHORTCUT_SET, 'main', 'F1').map((c) => c.id)).toEqual(['Help > Flush Help']);
    expect(commandsForKey(FACTORY_SHORTCUT_SET, 'testMovie', 'F1')).toEqual([]);
  });

  it('shortcutKeys devolve todas as teclas do comando, sem as linhas vazias', () => {
    expect(shortcutKeys(FACTORY_SHORTCUT_SET, 'Window > Library')).toEqual(['Ctrl+L', 'F11']);
    expect(shortcutKeys(FACTORY_SHORTCUT_SET, 'Help > About Flush')).toEqual([]);
    expect(shortcutKeys(FACTORY_SHORTCUT_SET, 'não existe')).toEqual([]);
    const set: ShortcutSet = { name: 'x', keys: { 'Modify > Group': ['', 'Ctrl+Alt+G'] } };
    expect(shortcutKeys(set, 'Modify > Group')).toEqual(['Ctrl+Alt+G']);
  });
});

describe('Export Image com Ctrl+Alt+Shift+E', () => {
  const ID = 'File > Export > Export Image...';

  it('a fábrica dá Ctrl+Alt+Shift+E ao Export Image: shortcutText, commandsForKey acha só ele no escopo main, nenhum no testMovie', () => {
    expect(FACTORY_SHORTCUT_SET.keys[ID]).toEqual(['Ctrl+Alt+Shift+E']);
    expect(shortcutText(FACTORY_SHORTCUT_SET, ID)).toBe('Ctrl+Alt+Shift+E');
    expect(commandsForKey(FACTORY_SHORTCUT_SET, 'main', 'Ctrl+Alt+Shift+E').map((c) => c.id)).toEqual([ID]);
    expect(commandsForKey(FACTORY_SHORTCUT_SET, 'testMovie', 'Ctrl+Alt+Shift+E')).toEqual([]);
  });

  it('conjunto gravado nas versões anteriores (cópia da fábrica com Export Image []) não muda: o Export Image segue sem atalho, Ctrl+Alt+Shift+E não acha nada e a ida e volta do arquivo mantém o []', () => {
    // Como o serializeShortcutPrefs gravava nas versões anteriores: todo id, o do Export Image vazio (escrito à mão, não pela fábrica nova).
    const keys: Record<string, string[]> = {};
    for (const c of SHORTCUT_COMMANDS) keys[c.id] = c.id === ID ? [] : [...c.factory];
    const text = JSON.stringify({ version: 1, current: 'Meu', sets: [{ name: 'Meu', keys }] });
    const p = parseShortcutPrefs(text);
    expect(p.sets[0]!.keys[ID]).toEqual([]);
    const set = activeShortcutSet(p);
    expect(set.name).toBe('Meu');
    expect(commandsForKey(set, 'main', 'Ctrl+Alt+Shift+E')).toEqual([]);
    expect(shortcutText(set, ID)).toBeUndefined();
    expect(set.keys['File > Export > Export Movie...']).toEqual(['Ctrl+Alt+Shift+S']);
    expect(parseShortcutPrefs(serializeShortcutPrefs(p))).toEqual(p);
    // Contraste: na fábrica o atalho acha o comando.
    expect(commandsForKey(activeShortcutSet(FACTORY_SHORTCUT_PREFS), 'main', 'Ctrl+Alt+Shift+E').map((c) => c.id)).toEqual([ID]);
  });
});

describe('conjunto e ids desconhecidos', () => {
  it('id desconhecido no arquivo é ignorado e o atual desconhecido cai no Flush Standard', () => {
    expect(FACTORY_SET_NAME).toBe('Flush Standard');
    const file = JSON.stringify({ version: 1, current: 'Outro Standard', sets: [{ name: 'Meu', keys: { 'Help > Outro': ['F2'] } }] });
    const prefs = parseShortcutPrefs(file);
    expect(prefs.current).toBe(FACTORY_SET_NAME);
    const set = prefs.sets[0]!;
    expect(shortcutKeys(set, 'Help > Flush Help')).toEqual(shortcutCommand('Help > Flush Help')!.factory);
    expect(serializeShortcutPrefs(prefs)).not.toContain('Help > Outro');
  });
});

import { hiddenShortcutIds, groupNodes as groupNodes0214, commandsForKey as commandsForKey0214, toolForKey as toolForKey0214, assignKey as assignKey0214, FACTORY_SHORTCUT_SET as FACTORY_SET_0214 } from './shortcuts';
import { UNAVAILABLE as UNAVAILABLE_0214 } from './unavailable';

describe('Ocultar atalhos do que o Flush não tem', () => {
  const ids = hiddenShortcutIds(UNAVAILABLE_0214);
  const shows = () => false;
  it('toolForKey com hiddenShortcutIds: W, G, U, X e M → null; R continua na Rectangle', () => {
    for (const k of ['W', 'G', 'U', 'X', 'M']) {
      expect(toolForKey0214(FACTORY_SET_0214, k, 'selection', shows), k).not.toBeNull();
      expect(toolForKey0214(FACTORY_SET_0214, k, 'selection', shows, ids), k).toBeNull();
    }
    expect(toolForKey0214(FACTORY_SET_0214, 'R', 'selection', shows, ids)).toBe('rectangle');
    for (const t of UNAVAILABLE_0214.tools) expect(ids.has(`tool:${t}`)).toBe(true);
  });
  it("groupNodes('toolsPanel', ids) sem as cinco ferramentas", () => {
    const all = groupNodes0214('toolsPanel').map((n) => n.key);
    const some = groupNodes0214('toolsPanel', ids).map((n) => n.key);
    for (const t of UNAVAILABLE_0214.tools) {
      expect(all).toContain(`tool:${t}`);
      expect(some).not.toContain(`tool:${t}`);
    }
    expect(groupNodes0214('toolsPanel', new Set())).toEqual(all.length === some.length ? some : groupNodes0214('toolsPanel'));
  });
  it('hiddenShortcutIds: os comandos de menu cujo rótulo some', () => {
    for (const id of ['File > ActionScript Settings...', 'Edit > Timeline > Copy Motion', 'Edit > Timeline > Paste Motion Special...', 'Control > Delete ASO Files', 'Control > Enable Live Preview', 'Window > Actions', 'Window > Other Panels > Web Services']) {
      expect(ids.has(id), id).toBe(true);
    }
    expect(ids.has('Control > Enable Simple Frame Actions')).toBe(false);
    expect(ids.has('Window > Align')).toBe(false);
  });
  it('edge: tecla dada a um item escondido (conjunto do usuário) não volta em commandsForKey(…, ids)', () => {
    const set = assignKey0214({ ...FACTORY_SET_0214, name: 'Meu' }, 'Window > Actions', 0, 'Ctrl+Alt+Shift+Q', true);
    expect(commandsForKey0214(set, 'main', 'Ctrl+Alt+Shift+Q').map((c) => c.id)).toContain('Window > Actions');
    expect(commandsForKey0214(set, 'main', 'Ctrl+Alt+Shift+Q', ids)).toEqual([]);
    expect(commandsForKey0214(FACTORY_SET_0214, 'main', 'Z', new Set())).toEqual(commandsForKey0214(FACTORY_SET_0214, 'main', 'Z'));
  });
});
