// O MCP contra argumentos hostis. A matriz (todas as ferramentas, cada argumento com cada valor hostil), as recusas de referência (id inexistente, índice fora,
// camada travada), as sequências aleatórias com semente e a rodada longa (`npm run mcp-fuzz`). Cada chamada roda no harness (o que o renderer e o App fazem) e confere o
//
import { describe, expect, it } from 'vitest';
import { MAX_NESTING_DEPTH } from '../checkDocument';
import { documentDifference } from '../documentDiff';
import { geometryStats } from '../geometry';
import type { Doc } from '../document';
import { savedDocumentOf, type DocumentEditorState } from '../openDocuments';
import { seededRandom } from '../stress';
import { fakeEnvironment } from '../text/fixtures';
import { MCP_TEXT_LIMIT } from './tools';
import { MCP_TOOLS, type McpToolName } from './editTools';
import { fuzzReplayText, type McpFuzzArgs } from './fuzzArgs';
import { createMcpHarness, savedDocumentProblem, type McpHarness, type McpHarnessCall } from './harness';
import { MCP_VALID_ARGS, MCP_VALID_SETUP, REFERENCE_CASES, START_IDS, hostileCases, hostileSlidesStart, hostileStart, randomCall, startFor, type RandomCall } from './hostile';
import { currentScreen, switchScreen } from '../screenTree';

const fonts = fakeEnvironment();
const MAX_CALL_MS = 1000;
/**
 * A fusão do desenho é superlinear: cada par de arestas é um cruzamento de curvas (uma forma de ~200 arestas leva 2 s só nos cruzamentos de `geometry.ts`) e cada par que se sobrepõe
 * num trecho gasta o orçamento da subdivisão (PAIR_BUDGET, ~50 ms). Uma chamada que passa de MAX_CALL_MS por isso (uma forma com mais de FUSION_EDGES arestas, ou a subdivisão que
 * desistiu de sobreposições durante a chamada: um Insert Keyframe no meio de um Shape Tween leva ~0,5 s por quadro, um Ungroup também) não é argumento hostil, é o custo da
 * fusão com o desenho que as sequências acumulam; Mesmo assim o teto de HANG_MS vale sempre: acima dele é
 * subdivisão sem fim (o arco contra a metade dele não terminava). No começo e na matriz o desenho é pequeno e MAX_CALL_MS vale sempre.
 */
const FUSION_EDGES = 100;
const HANG_MS = 30_000;
const heaviestShape = (editor: DocumentEditorState): number => {
  let most = 0;
  for (const layer of editor.real.timelines[0]!.layers) {
    for (const k of layer.keyframes) most = Math.max(most, k.shape.edges.length, ...k.elements.map((e) => e.shape.edges.length));
  }
  return most;
};

/** Os argumentos como texto curto (NaN e Infinity aparecem como são; o texto enorme é cortado). */
function describeArgs(args: Readonly<Record<string, unknown>>): string {
  const text = JSON.stringify(args, (_key, value: unknown) => {
    if (typeof value === 'number' && !Number.isFinite(value)) return `<${String(value)}>`;
    if (Object.is(value, -0)) return '<-0>';
    if (typeof value === 'string' && value.length > 40) return `${value.slice(0, 20)}…<${value.length} caracteres>`;
    return value;
  });
  return text.length > 400 ? `${text.slice(0, 399)}…` : text;
}

const textOf = (call: McpHarnessCall): string => {
  const first = call.result.content[0];
  return first && first.type === 'text' ? first.text : '';
};

/**
 * O que se espera de uma chamada, conferido depois dela: o resultado é estruturado (erro com texto curto ou conteúdo estruturado), o erro não muda o editor e, com o
 * editor mudado, o documento passa no checkDocument e grava e reabre igual; sem passo o desenho não muda e com passo o estado gravado tem o desenho de antes (decisão 8).
 * null = tudo certo; senão o problema.
 */
/** O documento com o slide atual de `like`: escolher um slide gira as timelines sem gravar passo, e a comparação é do desenho. */
const sameSlide = (doc: Doc, like: Doc): Doc => {
  const screen = currentScreen(like);
  return screen ? switchScreen(doc, screen.id) : doc;
};

function problemOf(h: McpHarness, before: DocumentEditorState, call: McpHarnessCall, ms: number, givenUp = 0): string | null {
  if (ms >= HANG_MS) return `demorou ${Math.round(ms)} ms (o teto, mesmo com a fusão pesada, é ${HANG_MS})`;
  if (ms >= MAX_CALL_MS && givenUp === 0 && Math.max(heaviestShape(before), heaviestShape(h.editor())) <= FUSION_EDGES) return `demorou ${Math.round(ms)} ms (o teto é ${MAX_CALL_MS})`;
  const { result } = call;
  if (result.isError) {
    if (result.content.length === 0 || result.content[0]!.type !== 'text') return 'o erro veio sem texto';
    const text = textOf(call);
    if (text === '') return 'o erro veio com texto vazio';
    if (text.length > MCP_TEXT_LIMIT + 200) return `o erro cita ${text.length} caracteres (o teto é ${MCP_TEXT_LIMIT + 200})`;
    if (h.editor() !== before) return 'o erro mudou o editor';
    return call.step !== null || call.recorded !== null ? 'o erro gravou um passo' : null;
  }
  if (typeof result.structuredContent !== 'object' || result.structuredContent === null) return 'o resultado de sucesso veio sem structuredContent';
  if (h.editor() === before) return call.step !== null ? 'o passo foi gravado sem mudar o editor' : null;
  const invalid = savedDocumentProblem(h.saved());
  if (invalid !== null) return invalid;
  const old = savedDocumentOf(before);
  if (call.step === null) {
    const moved = documentDifference(sameSlide(h.saved(), old), old, 'drawing');
    return moved === null ? null : `a chamada sem passo mudou o desenho: ${moved}`;
  }
  if (call.recorded === null) return 'o passo não gravou o estado de antes';
  const recorded = documentDifference(savedDocumentOf(call.recorded), old, 'drawing');
  return recorded === null ? null : `o estado gravado pelo passo difere do de antes da chamada: ${recorded}`;
}

/** Uma chamada medida; a exceção do core é um problema (nunca lança), com o que a chamou. */
function runCall(
  h: McpHarness,
  name: string,
  args: Readonly<Record<string, unknown>>,
  busy: 'drag' | 'modal' | 'textEdit' | null = null,
): { call: McpHarnessCall | null; ms: number; thrown: string | null; givenUp: number } {
  const started = performance.now();
  const before = geometryStats.overlapsGivenUp;
  try {
    const call = h.call(name, args, busy);
    return { call, ms: performance.now() - started, thrown: null, givenUp: geometryStats.overlapsGivenUp - before };
  } catch (e) {
    return { call: null, ms: performance.now() - started, thrown: e instanceof Error ? `${e.name}: ${e.message}` : String(e), givenUp: geometryStats.overlapsGivenUp - before };
  }
}

/** O harness sobre o começo, com a seleção preparada para as ferramentas que só agem sobre uma camada. */
function harnessFor(tool: McpToolName): { h: McpHarness; before: DocumentEditorState } {
  const h = createMcpHarness(startFor(tool, fonts), { fonts });
  for (const s of MCP_VALID_SETUP[tool] ?? []) {
    const { result } = h.call(s.name, s.args);
    if (result.isError) throw new Error(`o preparo de ${tool} falhou: ${s.name}: ${result.content[0]?.type === 'text' ? result.content[0].text : ''}`);
  }
  return { h, before: h.editor() };
}

describe('close_document no fuzz', () => {
  it('randomCall sorteia close_document com e sem discard', () => {
    const rand = seededRandom(177);
    const world = createMcpHarness(hostileStart(fonts), { fonts }).world();
    const seen = { plain: false, discard: false };
    for (let i = 0; i < 4000; i++) {
      const c = randomCall(rand, world);
      if (c.name !== 'close_document') continue;
      if ('discard' in c.args) seen.discard = true;
      else seen.plain = true;
    }
    expect(seen).toEqual({ plain: true, discard: true });
  });
});

describe('a base da matriz e as recusas de referência', () => {
  it('MCP_VALID_ARGS cobre as 61 ferramentas e cada chamada dá certo no começo', () => {
    expect(MCP_TOOLS).toHaveLength(61);
    expect(Object.keys(MCP_VALID_ARGS).sort()).toEqual(MCP_TOOLS.map((t) => t.name).sort());
    for (const def of MCP_TOOLS) {
      const { h, before } = harnessFor(def.name as McpToolName);
      const { call, ms, thrown } = runCall(h, def.name, MCP_VALID_ARGS[def.name as McpToolName]);
      expect(thrown, def.name).toBeNull();
      expect(call!.result.isError, `${def.name}: ${textOf(call!)}`).not.toBe(true);
      expect(problemOf(h, before, call!, ms), def.name).toBeNull();
    }
  });

  it('o começo: três camadas, 20 quadros, a seleção de Top e Bottom de pé e a camada Locked travada', () => {
    const start = hostileStart(fonts);
    expect(hostileStart(fonts)).toBe(start);
    const timeline = start.real.timelines[0]!;
    expect(timeline.layers.map((l) => [l.name, l.locked])).toEqual([['Top', false], ['Locked', true], ['Bottom', false]]);
    const h = createMcpHarness(start, { fonts });
    const objects = h.call('get_frame_objects', {}).result.structuredContent as { layers: { name: string; objects: { kind: string }[] }[] };
    expect(objects.layers.map((l) => [l.name, l.objects.map((o) => o.kind)])).toEqual([
      ['Top', ['shape', 'drawingObject', 'text']],
      ['Locked', ['shape']],
      ['Bottom', ['shape']],
    ]);
    const selection = h.call('get_selection', {}).result.structuredContent as { objects: unknown[] };
    expect(selection.objects.length).toBeGreaterThanOrEqual(4);
    expect(savedDocumentProblem(h.saved())).toBeNull();
  });

  it.each(REFERENCE_CASES)('$label: a recusa com a mensagem da interface', (c) => {
    const { h, before } = harnessFor(c.tool);
    const { call, ms, thrown } = runCall(h, c.tool, c.args);
    expect(thrown).toBeNull();
    expect(call!.result).toEqual({ content: [{ type: 'text', text: c.message }], isError: true });
    expect(problemOf(h, before, call!, ms)).toBeNull();
    expect(h.editor()).toBe(before);
  });
});

describe('a matriz hostil em todas as ferramentas', () => {
  it.each(MCP_TOOLS.map((t) => t.name))('%s: cada argumento hostil dá resultado ou erro estruturado em menos de 1 s; o documento passa no checkDocument e reabre igual', (name) => {
    const def = MCP_TOOLS.find((t) => t.name === name)!;
    const cases = hostileCases(def);
    expect(cases.length).toBeGreaterThan(0);
    const failures: string[] = [];
    for (const c of cases) {
      const { h, before } = harnessFor(c.tool);
      const { call, ms, thrown } = runCall(h, c.tool, c.args);
      const problem = thrown !== null ? `lançou ${thrown}` : problemOf(h, before, call!, ms);
      if (problem !== null) failures.push(`${c.tool} ${c.label} ${describeArgs(c.args)}: ${problem}`);
    }
    expect(failures.slice(0, 10)).toEqual([]);
  });
});

describe('export_image em DXF', () => {
  it('export_image com caminho .dxf: cada argumento hostil dá resultado ou erro estruturado em menos de 1 s; o documento passa no checkDocument e reabre igual', () => {
    const def = MCP_TOOLS.find((t) => t.name === 'export_image')!;
    const cases = hostileCases(def, { path: 'C:\\flush-hostile\\a.dxf' });
    expect(cases.length).toBeGreaterThan(0);
    expect(cases.every((c) => (c.args as { path?: unknown }).path === 'C:\\flush-hostile\\a.dxf' || c.label.startsWith('path='))).toBe(true);
    const failures: string[] = [];
    for (const c of cases) {
      const { h, before } = harnessFor(c.tool);
      const { call, ms, thrown } = runCall(h, c.tool, c.args);
      const problem = thrown !== null ? `lançou ${thrown}` : problemOf(h, before, call!, ms);
      if (problem !== null) failures.push(`${c.tool} ${c.label} ${describeArgs(c.args)}: ${problem}`);
    }
    expect(failures.slice(0, 10)).toEqual([]);
  });
});

describe('captura e exportação de uma apresentação', () => {
  it.each([
    ['capture_stage', { slide: 'second' }],
    ['export_image', { slide: 'second' }],
    ['export_movie', { secondsPerSlide: 1 }],
  ] as const)('%s sobre a apresentação: cada argumento hostil dá resultado ou erro estruturado', (tool, given) => {
    const def = MCP_TOOLS.find((t) => t.name === tool)!;
    const cases = hostileCases(def, given);
    const failures: string[] = [];
    for (const c of cases) {
      const h = createMcpHarness(hostileSlidesStart(fonts), { fonts });
      const before = h.editor();
      const { call, ms, thrown } = runCall(h, c.tool, c.args);
      const problem = thrown !== null ? `lançou ${thrown}` : problemOf(h, before, call!, ms);
      if (problem !== null) failures.push(`${c.label} ${describeArgs(c.args)}: ${problem}`);
    }
    expect(failures.slice(0, 10)).toEqual([]);
  });
});

// ---- As sequências ----

const COMMON_SEEDS: ReadonlySet<number> = new Set([1012]);

/** Uma sequência de `length` chamadas sorteadas pela semente; null = tudo certo, senão o texto da falha (semente, índice, ferramenta, argumentos e o comando para repetir). */
function runSequence(seed: number, length: number): string | null {
  const rand = seededRandom(seed);
  // As sementes pares começam na apresentação (a linha de repetir continua valendo: o começo vem da semente); as das regressões ficam no comum.
  const start = seed % 2 === 0 && !COMMON_SEEDS.has(seed) ? hostileSlidesStart(fonts) : hostileStart(fonts);
  const h = createMcpHarness(start, { fonts });
  const replay = fuzzReplayText({ seed, runs: 1, length });
  const fail = (i: number, what: string, problem: string): string => `semente ${seed}, chamada ${i} (${what}): ${problem}\n  repetir: ${replay}`;
  for (let i = 0; i < length; i++) {
    // O sorteio lê o mundo pelas ferramentas de leitura (get_timeline e get_frame_objects): uma exceção delas também é defeito do MCP.
    let chosen: RandomCall;
    try {
      chosen = randomCall(rand, h.world());
    } catch (e) {
      return fail(i, 'a leitura do mundo para o sorteio: get_timeline e get_frame_objects', `lançou ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
    }
    const what = `${chosen.name} ${describeArgs(chosen.args)}${chosen.busy ? ` [${chosen.busy}]` : ''}`;
    const before = h.editor();
    const { call, ms, thrown, givenUp } = runCall(h, chosen.name, chosen.args, chosen.busy);
    if (thrown !== null) return fail(i, what, `lançou ${thrown}`);
    let problem: string | null;
    try {
      problem = problemOf(h, before, call!, ms, givenUp);
    } catch (e) {
      problem = `a conferência lançou ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`;
    }
    if (problem !== null) return fail(i, what, problem);
  }
  let undone: ReturnType<McpHarness['undoAll']>;
  try {
    undone = h.undoAll();
  } catch (e) {
    return fail(length, 'desfazer tudo', `lançou ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
  }
  const difference = documentDifference(sameSlide(undone.restored, undone.start), undone.start, 'drawing');
  return difference === null ? null : fail(length, `desfazer ${undone.steps} passos`, `o Desfazer não voltou ao começo: ${difference}`);
}

const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);

describe('sequências aleatórias com semente', () => {
  it.each(SEEDS)('semente %i: 30 chamadas válidas e hostis; depois de cada uma o documento passa no checkDocument e grava e reabre igual; sem passo o desenho não muda; o passo grava o estado de antes; desfazer tudo volta ao começo', (seed) => {
    expect(runSequence(seed, 30)).toBeNull();
  });

  it('o sorteio é só da semente: a mesma semente dá as mesmas chamadas e outra dá outras', () => {
    const h = createMcpHarness(hostileStart(fonts), { fonts });
    const draw = (seed: number) => {
      const rand = seededRandom(seed);
      return Array.from({ length: 20 }, () => {
        const c = randomCall(rand, h.world());
        return `${c.name} ${describeArgs(c.args)} ${c.busy}`;
      });
    };
    expect(draw(5)).toEqual(draw(5));
    expect(draw(5)).not.toEqual(draw(6));
  });
});

// ---- Os defeitos achados, cada um com o nome da entrada ----

describe('regressões', () => {
  const SEQUENCE_SECONDS = 10;
  const callOn = (name: McpToolName, args: Readonly<Record<string, unknown>>): { h: McpHarness; before: DocumentEditorState; call: McpHarnessCall; ms: number } => {
    const { h, before } = harnessFor(name);
    const { call, ms, thrown } = runCall(h, name, args);
    expect(thrown).toBeNull();
    return { h, before, call: call!, ms };
  };

  it('regressão add_text size=0, -0, -1 e -1e300: o documento passa no checkDocument e reabre igual', () => {
    // O clampFontSize leva o tamanho a 0 (o campo Size do original aceita 0): o trecho de tamanho 0 tem de gravar e reabrir.
    for (const size of [0, -0, -1, -1e300]) {
      const { h, before, call, ms } = callOn('add_text', { x: 10, y: 10, text: 'Hi', size });
      expect(call.result.isError, `size ${String(size)}`).not.toBe(true);
      expect(problemOf(h, before, call, ms), `size ${String(size)}`).toBeNull();
      const runs = h.saved().timelines[0]!.layers[0]!.keyframes[0]!.elements.at(-1)!.text!.runs;
      expect(runs[0]!.size, `size ${String(size)}`).toBe(0);
      expect(savedDocumentProblem(h.saved()), `size ${String(size)}`).toBeNull();
      // O Break Apart do campo de tamanho 0 dá forma vazia, sem número que não é finito.
      const created = (call.result.structuredContent as { objects: string[] }).objects;
      expect(h.call('select_objects', { ids: created }).result.isError).not.toBe(true);
      for (let n = 1; n <= 2; n++) {
        expect(h.call('break_apart', {}).result.isError, `size ${String(size)}, Break Apart ${n}`).not.toBe(true);
        expect(savedDocumentProblem(h.saved()), `size ${String(size)} depois do Break Apart ${n}`).toBeNull();
      }
    }
  });

  // O .nfl que o parseDocument recusa (MAX_NESTING_DEPTH, a regra `depth` do checkDocument) não pode sair de chamadas válidas: Group e Convert to Symbol em laço aninham um nível por
  // chamada, e as sequências (30 a 60 chamadas) nunca chegam ao teto. A chamada que passaria dele recusa com erro estruturado e o documento segue gravando e reabrindo.
  const NESTING_CALLS: readonly { readonly name: McpToolName; readonly args: (n: number) => Record<string, unknown>; readonly text: string }[] = [
    { name: 'group_selection', args: () => ({}), text: 'Group would nest more than 100 levels deep.' },
    { name: 'convert_to_symbol', args: (n) => ({ name: `S${n}`, type: 'graphic' }), text: 'Convert to Symbol would nest more than 100 levels deep.' },
  ];
  it.each(NESTING_CALLS)('regressão $name x101: a chamada que passaria de 100 níveis recusa e o documento segue válido', ({ name, args, text }) => {
    const { h } = harnessFor(name);
    let refused: number | null = null;
    for (let n = 1; n <= MAX_NESTING_DEPTH + 1 && refused === null; n++) {
      const before = h.editor();
      const { call, ms, thrown } = runCall(h, name, args(n));
      expect(thrown, `chamada ${n}`).toBeNull();
      expect(problemOf(h, before, call!, ms), `chamada ${n}`).toBeNull();
      if (call!.result.isError) {
        refused = n;
        expect(textOf(call!), `chamada ${n}`).toBe(text);
        expect(h.editor(), `chamada ${n}`).toBe(before);
      } else {
        expect(savedDocumentProblem(h.saved()), `chamada ${n}`).toBeNull();
      }
    }
    // O retângulo e o Drawing Object do começo ficam um nível acima de cada Group (ou instância): a 99ª chamada leva o mais fundo ao nível 100 e a 100ª passaria.
    expect(refused).toBe(MAX_NESTING_DEPTH);
    // Recusada, a chamada continua recusada, e o documento que sobrou grava e reabre.
    const after = h.editor();
    expect(h.call(name, args(refused! + 1)).result.isError).toBe(true);
    expect(h.editor()).toBe(after);
    expect(savedDocumentProblem(h.saved())).toBeNull();
  });

  // O Create Classic Tween troca o conteúdo do keyframe por uma instância de um gráfico novo ("Tween N") que o contém: mais um nível por chamada, e o Remove Tween deixa a instância. Um laço de
  // desenhar, criar o tween e tirá-lo (ou agrupar entre eles) chegava ao teto sem que nada recusasse, e o .nfl gravado não reabria.
  const TWEEN_TEXT = 'Create Classic Tween would nest more than 100 levels deep.';
  const TWEEN_LOOPS: readonly { readonly label: string; readonly cycle: readonly (readonly [McpToolName, Record<string, unknown>])[]; readonly texts: readonly string[] }[] = [
    {
      label: 'desenhar, tween e remover',
      cycle: [
        ['draw_rectangle', { x: 5, y: 5, width: 20, height: 20, layer: 'Top' }],
        ['create_tween', { type: 'classic', layer: 'Top', frame: 1 }],
        ['remove_tween', { layer: 'Top', frame: 1 }],
      ],
      texts: [TWEEN_TEXT],
    },
    {
      // O Group só recusa se passar de 100 logo depois dele; o tween soma o nível seguinte, então a recusa cai num dos dois.
      label: 'agrupar, tween e remover',
      cycle: [
        ['select_objects', { ids: [`${START_IDS.top}/1/0`] }],
        ['group_selection', {}],
        ['create_tween', { type: 'classic', layer: 'Top', frame: 1 }],
        ['remove_tween', { layer: 'Top', frame: 1 }],
      ],
      texts: [TWEEN_TEXT, 'Group would nest more than 100 levels deep.'],
    },
  ];
  // 300 chamadas, cada uma com o documento gravado e reaberto: ~9 s sozinho e mais sob a carga do npm test inteiro (o teto de 30 s da configuração estourou).
  it.each(TWEEN_LOOPS)('regressão create_tween classic x100 ($label): a chamada que passaria de 100 níveis recusa e o documento segue válido', { timeout: 180_000 }, ({ cycle, texts }) => {
    const h = createMcpHarness(hostileStart(fonts), { fonts });
    let refused: readonly [McpToolName, Record<string, unknown>] | null = null;
    for (let n = 1; n <= MAX_NESTING_DEPTH + 1 && refused === null; n++) {
      for (const step of cycle) {
        const [name, args] = step;
        const before = h.editor();
        const { call, ms, thrown } = runCall(h, name, args);
        expect(thrown, `ciclo ${n}, ${name}`).toBeNull();
        expect(problemOf(h, before, call!, ms), `ciclo ${n}, ${name}`).toBeNull();
        if (call!.result.isError) {
          refused = step;
          expect(texts, `ciclo ${n}, ${name}`).toContain(textOf(call!));
          expect(h.editor(), `ciclo ${n}, ${name}`).toBe(before);
          break;
        }
      }
    }
    expect(refused, 'uma chamada tem de recusar antes de passar de 100 níveis').not.toBeNull();
    // Recusada, continua recusada, e o documento que sobrou grava e reabre.
    const after = h.editor();
    expect(h.call(refused![0], refused![1]).result.isError).toBe(true);
    expect(h.editor()).toBe(after);
    expect(savedDocumentProblem(h.saved())).toBeNull();
  });

  it('regressão add_text text=enorme, scene=enorme, layer=enorme, ids[0]=enorme, path=enorme: erro curto, sem lançar e sem mudar o documento', () => {
    const huge = 'W'.repeat(1_000_000);
    const cases: readonly (readonly [McpToolName, Record<string, unknown>])[] = [
      ['add_text', { x: 10, y: 10, text: huge }],
      ['get_timeline', { scene: huge }],
      ['capture_stage', { symbol: huge }],
      ['draw_rectangle', { x: 0, y: 0, width: 10, height: 10, layer: huge }],
      ['delete_layer', { layer: huge, confirm: true }],
      ['move_layer', { layer: 'Top', after: huge }],
      ['select_objects', { ids: [huge] }],
      ['open_document', { path: huge }],
      ['set_layer', { layer: 0, name: huge }],
    ];
    for (const [name, args] of cases) {
      const { h, before, call, ms } = callOn(name, args);
      expect(call.result.isError, name).toBe(true);
      expect(textOf(call), name).toMatch(/^Invalid arguments: .* must have at most 10000 characters\.$/);
      expect(problemOf(h, before, call, ms), name).toBeNull();
      expect(h.editor(), name).toBe(before);
    }
  });

  // Os defeitos que a rodada longa achou, cada um com a semente da sequência que o mostrou (a falha antes da correção está no comentário). O caso mínimo de cada um mora no teste da
  // regra que foi corrigida; a sequência inteira garante que o MCP não volta a lançar nem a travar no mesmo caminho (o sorteio muda se o gerador mudar: o caso mínimo é o que vale).
  const SEQUENCES: readonly { readonly seed: number; readonly length: number; readonly call: number; readonly what: string }[] = [
    // Um Ungroup com um grupo cujo contorno se sobrepõe a um pedaço dele na fusão: a subdivisão de curvas dobrava os pares a cada nível e a janela travava por segundos (7,9 s, com 11
    // arestas). Corrigido em geometry.ts (PAIR_BUDGET); caso mínimo em geometry.test.ts.
    { seed: 233, length: 40, call: 39, what: 'ungroup_selection {}' },
    // Um Shape Tween com um traço minúsculo (0,16 px) no quadro final: o pareamento saía com 9 trechos de um lado e 2 do outro e o quadro do meio lançava TypeError no lerpSegment
    // (o get_frame_objects que o sorteio faz, e o Insert Keyframe). Corrigido em shapeTween.ts (cutPair); caso mínimo em shapeTween.test.ts.
    { seed: 1012, length: 60, call: 24, what: 'get_frame_objects do mundo do sorteio (quadro de Shape Tween)' },
    { seed: 1377, length: 60, call: 29, what: 'insert_keyframe {"layer":"Sky","frame":9,"blank":true}' },
  ];
  it.each(SEQUENCES)('regressão semente $seed chamada $call: $what', ({ seed, length }) => {
    const started = performance.now();
    expect(runSequence(seed, length)).toBeNull();
    expect(performance.now() - started).toBeLessThan(SEQUENCE_SECONDS * 1000);
  });
});

// ---- A rodada longa (npm run mcp-fuzz) ----

describe.skipIf(!process.env.FLUSH_MCP_FUZZ)('rodada longa (npm run mcp-fuzz)', () => {
  it('rodada longa: as sementes S, S+1, … com as mesmas conferências das sequências do npm test', { timeout: 6 * 60 * 60 * 1000 }, () => {
    const args = JSON.parse(process.env.FLUSH_MCP_FUZZ!) as McpFuzzArgs;
    const failures: string[] = [];
    for (let run = 0; run < args.runs && failures.length < 5; run++) {
      const problem = runSequence(args.seed + run, args.length);
      if (problem !== null) failures.push(problem);
    }
    expect(failures).toEqual([]);
  });
});
