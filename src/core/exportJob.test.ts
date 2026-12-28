import { describe, expect, it } from 'vitest';
import { createDocument, type Doc } from './document';
import { FACTORY_GIF_OPTIONS, FACTORY_JPEG_OPTIONS, FACTORY_PNG_OPTIONS } from './exportDialog';
import { exportSource } from './exportImage';
import { IMAGE_PROGRESS_TITLE, imageStepsTotal } from './exportImageFile';
import { HTML_PROGRESS_TITLE, htmlStepsTotal } from './htmlCanvas/exportHtml';
import { slidesDocument } from './htmlCanvas/htmlScenario';
import {
  createExportQueue,
  createSwfMemo,
  exportFinish,
  exportProgressKey,
  exportProgressStep,
  exportProgressTitle,
  exportStepsTotal,
  frameHash,
  initialExportProgress,
  stoppedBeforeStart,
  type ExportJob,
  type FontPayload,
  type ExportProgressEvent,
  type ExportProgressState,
} from './exportJob';
import { screensDocument } from './screensScenario';
import { slideMovieOfJob } from './exportJob';
import { slideSource } from './slideshow';
import { emptyAnimatedGif, exportGif, gifMovieOf, gifStepsTotal, GIF_PROGRESS_TITLE } from './gifExport';
import { FACTORY_PUBLISH } from './publish';
import { SWF_PROGRESS_TITLE, swfStepsTotal } from './swfExport';
import type { RgbaImage } from './png';
import type { FontFaceInfo } from './text/sfnt';
import { videoMovieOf, VIDEO_TITLES } from './videoExport';

const image = (w: number, h: number, fill = 0): RgbaImage => ({ width: w, height: h, data: new Uint8Array(w * h * 4).fill(fill) });

/** Passa os eventos em ordem e devolve o estado e os gates pedidos (os null ficam de fora). */
function run(total: number, events: readonly ExportProgressEvent[]): { state: ExportProgressState; gates: string[] } {
  let state = initialExportProgress(total);
  const gates: string[] = [];
  for (const e of events) {
    const r = exportProgressStep(state, e);
    state = r.state;
    if (r.gate) gates.push(r.gate);
  }
  return { state, gates };
}

describe('exportProgressStep (a janela de progresso e a pergunta do Cancel)', () => {
  it('começa em 0 de total, sem pergunta e sem parar', () => {
    expect(initialExportProgress(40)).toEqual({ done: 0, total: 40, asking: false, stopped: false });
  });

  it('progress só atualiza done e total, sem gate', () => {
    const r = exportProgressStep(initialExportProgress(10), { kind: 'progress', done: 4, total: 12 });
    expect(r).toEqual({ state: { done: 4, total: 12, asking: false, stopped: false }, gate: null });
  });

  it('Cancel abre a pergunta e pausa; No continua; Yes para; Cancel com a pergunta aberta não faz nada', () => {
    // Cancel
    const ask = exportProgressStep(initialExportProgress(10), { kind: 'cancel' });
    expect(ask).toEqual({ state: { done: 0, total: 10, asking: true, stopped: false }, gate: 'pause' });
    // Cancel de novo (Esc com a pergunta aberta): nada.
    expect(exportProgressStep(ask.state, { kind: 'cancel' })).toEqual({ state: ask.state, gate: null });
    // No: continua, e outro Cancel abre a pergunta de novo.
    const no = exportProgressStep(ask.state, { kind: 'answer', yes: false });
    expect(no).toEqual({ state: { done: 0, total: 10, asking: false, stopped: false }, gate: 'go' });
    expect(exportProgressStep(no.state, { kind: 'cancel' }).gate).toBe('pause');
    // Yes: para.
    const yes = exportProgressStep(ask.state, { kind: 'answer', yes: true });
    expect(yes).toEqual({ state: { done: 0, total: 10, asking: false, stopped: true }, gate: 'stop' });
  });

  it('o progresso que chega com a pergunta aberta (um passo no ar) não a fecha', () => {
    const { state } = run(10, [{ kind: 'progress', done: 3, total: 10 }, { kind: 'cancel' }, { kind: 'progress', done: 4, total: 10 }]);
    expect(state).toEqual({ done: 4, total: 10, asking: true, stopped: false });
  });

  it('a resposta sem a pergunta aberta não faz nada', () => {
    const start = initialExportProgress(5);
    expect(exportProgressStep(start, { kind: 'answer', yes: true })).toEqual({ state: start, gate: null });
    expect(exportProgressStep(start, { kind: 'answer', yes: false })).toEqual({ state: start, gate: null });
  });

  it('Yes depois de Yes não manda outro stop', () => {
    const r = run(8, [{ kind: 'cancel' }, { kind: 'answer', yes: true }, { kind: 'answer', yes: true }, { kind: 'cancel' }, { kind: 'answer', yes: false }]);
    expect(r.gates).toEqual(['pause', 'stop']);
    expect(r.state.stopped).toBe(true);
    expect(r.state.asking).toBe(false);
  });

  it('não muta o estado que recebe', () => {
    const start = initialExportProgress(5);
    const frozen = Object.freeze({ ...start });
    exportProgressStep(frozen, { kind: 'cancel' });
    exportProgressStep(frozen, { kind: 'progress', done: 2, total: 5 });
    expect(frozen).toEqual(start);
  });
});

describe('exportProgressKey (as teclas da janela de progresso)', () => {
  it('exportProgressKey: Esc abre a pergunta; com ela aberta Esc não faz nada e Enter é Yes; Enter sem a pergunta não faz nada', () => {
    // Sem a pergunta: Esc = Cancel, Enter nada.
    expect(exportProgressKey(false, 'Escape')).toEqual({ kind: 'cancel' });
    expect(exportProgressKey(false, 'Enter')).toBeNull();
    // Com a pergunta aberta: um 2º Esc não a fecha, e Enter responde Yes (o foco está no Yes).
    expect(exportProgressKey(true, 'Escape')).toBeNull();
    expect(exportProgressKey(true, 'Enter')).toEqual({ kind: 'answer', yes: true });
  });

  it('outra tecla não faz nada, com ou sem a pergunta', () => {
    for (const key of ['a', ' ', 'Tab', 'n', 'y', 'ArrowLeft', 'Backspace']) {
      expect(exportProgressKey(false, key)).toBeNull();
      expect(exportProgressKey(true, key)).toBeNull();
    }
  });

  it('a tecla dá o evento que o exportProgressStep entende: Esc, Enter fecha com o Yes, e o 2º Esc não muda o estado', () => {
    let state = initialExportProgress(9);
    const press = (key: string) => {
      const event = exportProgressKey(state.asking, key);
      if (!event) return null;
      const r = exportProgressStep(state, event);
      state = r.state;
      return r.gate;
    };
    expect(press('Escape')).toBe('pause');
    expect(press('Escape')).toBeNull();
    expect(state.asking).toBe(true);
    expect(press('Enter')).toBe('stop');
    expect(state).toMatchObject({ asking: false, stopped: true });
  });
});

describe('exportProgressTitle', () => {
  it('o título do GIF é Exporting Animated GIF', () => {
    const job: ExportJob = { kind: 'gif', doc: createDocument(), options: FACTORY_GIF_OPTIONS };
    expect(exportProgressTitle(job)).toBe('Exporting Animated GIF');
    expect(exportProgressTitle(job)).toBe(GIF_PROGRESS_TITLE);
  });

  it('o do vídeo é o do formato (VIDEO_TITLES)', () => {
    for (const format of ['mp4', 'webm'] as const) {
      const job: ExportJob = { kind: 'video', doc: createDocument(), format, size: { width: 64, height: 48 }, quality: 50, sound: 'disable' };
      expect(exportProgressTitle(job)).toBe(VIDEO_TITLES[format].progress);
    }
  });
});

describe('frameHash (a prova de quadro igual byte a byte)', () => {
  it('16 dígitos hexadecimais; a mesma imagem dá o mesmo valor', () => {
    const a = image(5, 4, 7);
    expect(frameHash(a)).toMatch(/^[0-9a-f]{16}$/);
    expect(frameHash(a)).toBe(frameHash({ ...a, data: new Uint8Array(a.data) }));
  });

  it('frameHash muda com um byte e com o tamanho', () => {
    const a = image(5, 4, 7);
    const one = { ...a, data: new Uint8Array(a.data) };
    one.data[37] = 8;
    expect(frameHash(one)).not.toBe(frameHash(a));
    // O primeiro e o último byte também contam.
    const first = { ...a, data: new Uint8Array(a.data) };
    first.data[0] = 0;
    const last = { ...a, data: new Uint8Array(a.data) };
    last.data[last.data.length - 1] = 0;
    expect(new Set([frameHash(a), frameHash(first), frameHash(last)]).size).toBe(3);
    // Os mesmos bytes em outra forma (10 × 2 em vez de 5 × 4) não são o mesmo quadro.
    expect(frameHash({ width: 10, height: 2, data: a.data })).not.toBe(frameHash(a));
    expect(frameHash({ width: 4, height: 5, data: a.data })).not.toBe(frameHash(a));
  });

  it('lê só a janela da imagem quando os bytes são um pedaço de um buffer maior', () => {
    const big = new Uint8Array(200).fill(9);
    big.set([1, 2, 3, 4, 5, 6, 7, 8], 40);
    const view = big.subarray(40, 48);
    const copy = new Uint8Array(view);
    expect(frameHash({ width: 2, height: 1, data: view })).toBe(frameHash({ width: 2, height: 1, data: copy }));
  });

  it('não muda a imagem', () => {
    const a = image(3, 3, 200);
    const before = new Uint8Array(a.data);
    frameHash(a);
    expect(Array.from(a.data)).toEqual(Array.from(before));
  });
});

const swfJob = (deviceFaces = false): ExportJob => ({ kind: 'swf', doc: createDocument(), settings: FACTORY_PUBLISH, deviceFaces });
type ImageRequest = Extract<ExportJob, { kind: 'image' }>['request'];
const imageJob = (request: ImageRequest): ExportJob => {
  const doc = createDocument();
  return { kind: 'image', doc, source: exportSource(doc, null, 0), request };
};

describe('exportProgressTitle dos pedidos novos', () => {
  it('o título por pedido (SWF e imagem; Publish à parte)', () => {
    expect(exportProgressTitle(swfJob())).toBe(SWF_PROGRESS_TITLE);
    expect(exportProgressTitle(swfJob(true))).toBe('Exporting SWF Movie');
    // A imagem leva o mesmo título no PNG, no JPEG, no SVG e no DXF.
    const requests: ImageRequest[] = [{ format: 'svg' }, { format: 'dxf' }, { format: 'png', options: FACTORY_PNG_OPTIONS }, { format: 'jpeg', options: FACTORY_JPEG_OPTIONS }];
    for (const request of requests) expect(exportProgressTitle(imageJob(request))).toBe(IMAGE_PROGRESS_TITLE);
    expect(IMAGE_PROGRESS_TITLE).toBe('Exporting');
  });
});

describe('exportStepsTotal', () => {
  it('exportStepsTotal de cada pedido', () => {
    const doc = createDocument();
    expect(exportStepsTotal({ kind: 'gif', doc, options: FACTORY_GIF_OPTIONS })).toBe(gifStepsTotal(gifMovieOf(doc, FACTORY_GIF_OPTIONS)));
    expect(exportStepsTotal({ kind: 'gif', doc, options: { ...FACTORY_GIF_OPTIONS, colors: 64 } })).toBe(2 * gifMovieOf(doc, FACTORY_GIF_OPTIONS).frameCount);
    const size = { width: 64, height: 48 };
    expect(exportStepsTotal({ kind: 'video', doc, format: 'mp4', size, quality: 50, sound: 'disable' })).toBe(videoMovieOf(doc, 'mp4', size, 50).frameCount);
    expect(exportStepsTotal(swfJob())).toBe(swfStepsTotal(doc));
    expect(exportStepsTotal(swfJob(true))).toBe(swfStepsTotal(doc, true));
    expect(exportStepsTotal(swfJob(true))).toBeGreaterThan(exportStepsTotal(swfJob(false)));
    expect(exportStepsTotal(imageJob({ format: 'svg' }))).toBe(1);
    expect(exportStepsTotal(imageJob({ format: 'dxf' }))).toBe(1);
    expect(exportStepsTotal(imageJob({ format: 'png', options: FACTORY_PNG_OPTIONS }))).toBe(imageStepsTotal({ format: 'png', options: FACTORY_PNG_OPTIONS }));
    expect(exportStepsTotal(imageJob({ format: 'jpeg', options: FACTORY_JPEG_OPTIONS }))).toBe(2);
  });
});

describe('o pedido de imagem em DXF', () => {
  it('o pedido de imagem DXF tem 1 passo, a janela Exporting e é descartado depois do Yes', () => {
    const job = imageJob({ format: 'dxf' });
    expect(exportStepsTotal(job)).toBe(1);
    expect(exportProgressTitle(job)).toBe(IMAGE_PROGRESS_TITLE);
    expect(exportFinish({ ...initialExportProgress(1), stopped: true }, job.kind)).toBe('discard');
    expect(exportFinish({ ...initialExportProgress(1), asking: true }, job.kind)).toBe('wait');
    expect(exportFinish(initialExportProgress(1), job.kind)).toBe('keep');
    expect(stoppedBeforeStart(job)).toEqual({ bytes: null, frames: 0, complete: false });
  });

  it('a apresentação vai ao Worker como job html com o total dos passos', () => {
    const doc = slidesDocument();
    const job: ExportJob = { kind: 'html', doc, options: { title: 'Aula', fitToWindow: true, slideNumber: true, includeSound: true }, player: '/* player */' };
    expect(exportProgressTitle(job)).toBe(HTML_PROGRESS_TITLE);
    // As timelines de todas as telas contam (um passo por quadro), mais os símbolos usados, o bitmap da tela guardada e a montagem.
    expect(exportStepsTotal(job)).toBe(htmlStepsTotal(doc));
    expect(exportStepsTotal(job)).toBeGreaterThan(htmlStepsTotal(createDocument()));
    expect(exportFinish({ ...initialExportProgress(4), stopped: true }, 'html')).toBe('discard');
    // O pedido sobrevive ao clone do postMessage com as telas e as opções.
    const cloned = structuredClone(job);
    expect(cloned.kind === 'html' && cloned.doc.screens?.screens).toHaveLength(7);
    expect(cloned.kind === 'html' && cloned.options.slideNumber).toBe(true);
  });
});

describe('exportFinish', () => {
  const state = (over: Partial<ExportProgressState> = {}): ExportProgressState => ({ ...initialExportProgress(10), ...over });
  const kinds = ['gif', 'video', 'swf', 'image'] as const;

  it('exportFinish espera com a pergunta aberta, descarta o SWF e a imagem depois do Yes e guarda o GIF e o vídeo', () => {
    // Pergunta aberta: espera a resposta, em qualquer pedido (a exportação fica parada, como no original).
    for (const kind of kinds) expect(exportFinish(state({ asking: true }), kind)).toBe('wait');
    // Sem Yes: guarda.
    for (const kind of kinds) expect(exportFinish(state(), kind)).toBe('keep');
    for (const kind of kinds) expect(exportFinish(state({ done: 10 }), kind)).toBe('keep');
    // Depois do Yes: o original apaga o parcial do SWF e da imagem; o GIF e o vídeo gravam o que foi feito.
    expect(exportFinish(state({ stopped: true }), 'swf')).toBe('discard');
    expect(exportFinish(state({ stopped: true }), 'image')).toBe('discard');
    expect(exportFinish(state({ stopped: true }), 'gif')).toBe('keep');
    expect(exportFinish(state({ stopped: true }), 'video')).toBe('keep');
  });

  it('um No (a pergunta fechada, sem Yes) deixa o resultado seguir', () => {
    const { state: asked } = exportProgressStep(initialExportProgress(4), { kind: 'cancel' });
    expect(exportFinish(asked, 'swf')).toBe('wait');
    const { state: no } = exportProgressStep(asked, { kind: 'answer', yes: false });
    expect(exportFinish(no, 'swf')).toBe('keep');
    const { state: yes } = exportProgressStep(asked, { kind: 'answer', yes: true });
    expect(exportFinish(yes, 'swf')).toBe('discard');
  });

  it('não muta o estado', () => {
    const frozen = Object.freeze(state({ stopped: true }));
    exportFinish(frozen, 'swf');
    expect(frozen).toEqual(state({ stopped: true }));
  });
});

describe('stoppedBeforeStart (o Yes dado enquanto o pedido espera a vez na fila)', () => {
  const doc = createDocument();
  const gifJob: ExportJob = { kind: 'gif', doc, options: FACTORY_GIF_OPTIONS };
  const videoJob: ExportJob = { kind: 'video', doc, format: 'webm', size: { width: 64, height: 48 }, quality: 50, sound: 'disable' };
  const jobs: readonly ExportJob[] = [
    swfJob(),
    swfJob(true),
    imageJob({ format: 'svg' }),
    imageJob({ format: 'dxf' }),
    imageJob({ format: 'png', options: FACTORY_PNG_OPTIONS }),
    imageJob({ format: 'jpeg', options: FACTORY_JPEG_OPTIONS }),
    gifJob,
    videoJob,
  ];

  it('o SWF, a imagem e o vídeo parados antes de começar não trazem bytes nem quadros; completa é sempre falso', () => {
    for (const job of jobs.filter((j) => j.kind !== 'gif')) expect(stoppedBeforeStart(job)).toEqual({ bytes: null, frames: 0, complete: false });
  });

  it('o GIF parado antes de começar é o GIF sem imagem que o Worker devolve no Yes antes da 1ª imagem (o GIF sempre grava)', async () => {
    const movie = gifMovieOf(doc, FACTORY_GIF_OPTIONS);
    const viaGate = await exportGif(movie, {
      render: () => {
        throw new Error('nenhuma imagem pode ser desenhada');
      },
      gate: async (): Promise<'go' | 'stop'> => 'stop',
      progress: () => undefined,
    });
    const early = stoppedBeforeStart(gifJob);
    expect(early.bytes).not.toBeNull();
    expect(Array.from(early.bytes!)).toEqual(Array.from(viaGate.bytes!));
    expect(early.frames).toBe(0);
    expect(early.complete).toBe(false);
    expect(early.bytes!.at(-1)).toBe(0x3b);
  });

  it('o resultado segue o que exportFinish faz com ele: o descartado nunca tem bytes, o guardado do GIF sempre tem', () => {
    const stopped = { ...initialExportProgress(3), stopped: true };
    for (const job of jobs) {
      const finish = exportFinish(stopped, job.kind);
      const { bytes } = stoppedBeforeStart(job);
      if (finish === 'discard') expect(bytes).toBeNull();
      if (job.kind === 'gif') expect(bytes).not.toBeNull();
    }
  });

  it('não muda o pedido nem o documento', () => {
    const frozen = Object.freeze({ ...gifJob });
    const before = JSON.stringify(doc);
    stoppedBeforeStart(frozen);
    expect(JSON.stringify(doc)).toBe(before);
  });
});

describe('createExportQueue', () => {
  const tick = (ms = 5) => new Promise<void>((r) => setTimeout(r, ms));

  it('createExportQueue: uma de cada vez, na ordem de chegada; a que falha não trava a fila', async () => {
    const queue = createExportQueue();
    const log: string[] = [];
    let running = 0;
    let most = 0;
    const task = (name: string, ms: number, fail = false) => async () => {
      log.push(`começa:${name}`);
      most = Math.max(most, ++running);
      await tick(ms);
      running--;
      log.push(`termina:${name}`);
      if (fail) throw new Error(name);
      return name;
    };
    const a = queue(task('a', 20));
    const b = queue(task('b', 1, true));
    const c = queue(task('c', 1));
    expect(await a).toBe('a');
    await expect(b).rejects.toThrow('b');
    expect(await c).toBe('c');
    expect(most).toBe(1);
    expect(log).toEqual(['começa:a', 'termina:a', 'começa:b', 'termina:b', 'começa:c', 'termina:c']);
  });

  it('a tarefa só começa quando a anterior terminou, e uma tarefa nova numa fila ociosa começa na hora', async () => {
    const queue = createExportQueue();
    let started = false;
    const first = queue(async () => {
      await tick(15);
      return 1;
    });
    const second = queue(async () => {
      started = true;
      return 2;
    });
    await tick(3);
    expect(started).toBe(false);
    expect([await first, await second]).toEqual([1, 2]);
    // Fila ociosa: segue sem espera.
    expect(await queue(async () => 3)).toBe(3);
  });

  it('o erro volta só para quem pediu, mesmo de uma tarefa que lança antes de qualquer await', async () => {
    const queue = createExportQueue();
    const bad = queue(() => {
      throw new Error('sincrono');
    });
    const good = queue(async () => 'ok');
    await expect(bad).rejects.toThrow('sincrono');
    expect(await good).toBe('ok');
  });

  it('duas filas são independentes', async () => {
    const one = createExportQueue();
    const two = createExportQueue();
    let release!: () => void;
    const blocked = one(() => new Promise<void>((r) => (release = r)));
    expect(await two(async () => 'livre')).toBe('livre');
    release();
    await blocked;
  });
});

describe('createSwfMemo (o SWF que o Worker já montou, do lado da janela)', () => {
  const payload = (): FontPayload => ({ catalog: [], mapping: [], defaultFont: '_sans', defaultStyle: '', faces: [] });
  const face: FontFaceInfo = { file: 'arial.ttf', index: 0, family: 'Arial', style: 'Regular', postScript: 'ArialMT', fullName: 'Arial', bold: false, italic: false, outlines: 'truetype' };
  const swf = (doc: Doc, deviceFaces = false, settings = FACTORY_PUBLISH): Extract<ExportJob, { kind: 'swf' }> => ({ kind: 'swf', doc, settings, deviceFaces });

  it('sem nada guardado, o Worker monta tudo; guardado, o mesmo documento, fontes e Publish Settings devolvem os bytes sem Worker', () => {
    const memo = createSwfMemo();
    const doc = createDocument('t');
    const fonts = payload();
    const bytes = new Uint8Array([1, 2, 3]);
    expect(memo.plan(swf(doc), fonts)).toEqual({ kind: 'full' });
    memo.store(swf(doc), fonts, { bytes, frames: 4 });
    const hit = memo.plan(swf(doc, false, { ...FACTORY_PUBLISH }), fonts);
    expect(hit).toEqual({ kind: 'done', bytes, frames: 4 });
    if (hit.kind === 'done') expect(hit.bytes).toBe(bytes);
  });

  it('outro documento (outro objeto), outro ambiente de fontes ou outras Publish Settings: o Worker monta de novo', () => {
    const memo = createSwfMemo();
    const doc = createDocument('t');
    const fonts = payload();
    memo.store(swf(doc), fonts, { bytes: new Uint8Array([1]), frames: 1 });
    expect(memo.plan(swf({ ...doc }), fonts)).toEqual({ kind: 'full' });
    expect(memo.plan(swf(doc), payload())).toEqual({ kind: 'full' });
    expect(memo.plan(swf(doc, false, { ...FACTORY_PUBLISH, compress: !FACTORY_PUBLISH.compress }), fonts)).toEqual({ kind: 'full' });
  });

  it('o Test Movie com os bytes guardados e sem as faces pede só as faces; com as faces guardadas, nada; as faces valem para outras Publish Settings só com os bytes delas', () => {
    const memo = createSwfMemo();
    const doc = createDocument('t');
    const fonts = payload();
    const bytes = new Uint8Array([9, 9]);
    memo.store(swf(doc), fonts, { bytes, frames: 2 });
    expect(memo.plan(swf(doc, true), fonts)).toEqual({ kind: 'faces', bytes });
    memo.store(swf(doc, true), fonts, { bytes, frames: 2, deviceFaces: [face] });
    expect(memo.plan(swf(doc, true), fonts)).toEqual({ kind: 'done', bytes, frames: 2, deviceFaces: [face] });
    // O Export Movie do mesmo documento não leva as faces.
    expect(memo.plan(swf(doc), fonts)).toEqual({ kind: 'done', bytes, frames: 2 });
    // Outras Publish Settings: os bytes faltam, o Worker monta tudo (as faces vêm junto).
    expect(memo.plan(swf(doc, true, { ...FACTORY_PUBLISH, player: 7 }), fonts)).toEqual({ kind: 'full' });
  });

  it('o SWF guardado no memo devolve também o relatório da hachura', () => {
    const memo = createSwfMemo();
    const doc = createDocument('t');
    const fonts = payload();
    const bytes = new Uint8Array([5, 5]);
    const hatch = { converted: 2, tweens: 1, dense: 1 };
    memo.store(swf(doc), fonts, { bytes, frames: 3, hatch });
    expect(memo.plan(swf(doc), fonts)).toEqual({ kind: 'done', bytes, frames: 3, hatch });
    // O Test Movie sem as faces ainda pede só as faces e leva o relatório junto; com elas, tudo pronto.
    expect(memo.plan(swf(doc, true), fonts)).toEqual({ kind: 'faces', bytes, hatch });
    memo.store(swf(doc, true), fonts, { bytes, frames: 3, deviceFaces: [face], hatch });
    expect(memo.plan(swf(doc, true), fonts)).toEqual({ kind: 'done', bytes, frames: 3, deviceFaces: [face], hatch });
    // Sem hachura o resultado não ganha campo nenhum.
    const plain = createDocument('p');
    memo.store(swf(plain), fonts, { bytes, frames: 1 });
    expect(memo.plan(swf(plain), fonts)).toEqual({ kind: 'done', bytes, frames: 1 });
    expect(Object.keys(memo.plan(swf(plain), fonts))).toEqual(['kind', 'bytes', 'frames']);
  });

  it('não guarda nada da própria entrada que mude depois: o pedido e o payload não são alterados', () => {
    const memo = createSwfMemo();
    const doc = createDocument('t');
    const fonts = payload();
    const job = swf(doc, true);
    const before = JSON.stringify({ job, fonts });
    memo.store(job, fonts, { bytes: new Uint8Array([1]), frames: 1, deviceFaces: [] });
    memo.plan(job, fonts);
    expect(JSON.stringify({ job, fonts })).toBe(before);
  });
});

describe('o pedido html', () => {
  it('o pedido html: título Exporting HTML Canvas, passos, Yes descarta, parado antes da vez sem bytes', () => {
    const doc = createDocument();
    const job: ExportJob = { kind: 'html', doc, options: { title: 'Aula', fitToWindow: true, slideNumber: false, includeSound: true }, player: '/* player */' };
    expect(exportProgressTitle(job)).toBe('Exporting HTML Canvas');
    expect(exportProgressTitle(job)).toBe(HTML_PROGRESS_TITLE);
    // Os passos são os da exportação: os quadros, os bitmaps usados e a montagem.
    expect(exportStepsTotal(job)).toBe(htmlStepsTotal(doc));
    expect(exportStepsTotal(job)).toBe(1 + 0 + 1);
    // O Yes descarta (página pela metade não serve) e a pergunta aberta espera, como o SWF e a imagem.
    expect(exportFinish(initialExportProgress(4), 'html')).toBe('keep');
    expect(exportFinish({ ...initialExportProgress(4), asking: true }, 'html')).toBe('wait');
    expect(exportFinish({ ...initialExportProgress(4), stopped: true }, 'html')).toBe('discard');
    // O Yes dado antes da vez na fila: nenhum arquivo.
    expect(stoppedBeforeStart(job)).toEqual({ bytes: null, frames: 0, complete: false });
  });
});

describe('o trabalho de uma apresentação', () => {
  const doc = screensDocument();
  const video: ExportJob = { kind: 'video', doc, format: 'mp4', size: { width: 64, height: 48 }, quality: 80, sound: 'disable', slideSeconds: 1 };
  const gif = (colors: 'standard' | 16): ExportJob => ({ kind: 'gif', doc, options: { ...FACTORY_GIF_OPTIONS, colors }, slideSeconds: 1 });

  it('o total de passos e a parada antes do começo são os do filme de slides', () => {
    expect([exportStepsTotal(video), exportStepsTotal(gif('standard')), exportStepsTotal(gif(16))]).toEqual([96, 96, 192]);
    expect(stoppedBeforeStart(gif('standard')).bytes).toEqual(emptyAnimatedGif(gifMovieOf(doc, FACTORY_GIF_OPTIONS)));
    expect(stoppedBeforeStart(video).bytes).toBeNull();
  });

  it('atravessa o clone com o tempo por slide, e sem ele vale o de fábrica', () => {
    expect(exportStepsTotal(structuredClone(video))).toBe(96);
    expect(exportStepsTotal({ ...video, slideSeconds: undefined } as ExportJob)).toBe(480);
    expect(slideMovieOfJob({ kind: 'gif', doc: createDocument(), options: FACTORY_GIF_OPTIONS })).toBeNull();
  });
});

describe('o trabalho de imagem de um slide', () => {
  it('a fonte de um slide atravessa o clone sem repetir as timelines do documento', () => {
    const doc = screensDocument();
    const job: ExportJob = { kind: 'image', doc, source: slideSource(doc, 'screen-2', 0)!, request: { format: 'svg' } };
    const cloned = structuredClone(job);
    if (cloned.kind !== 'image') throw new Error('era imagem');
    const [root, own] = cloned.source.slide!;
    expect(root!.source.timeline).toBe(cloned.doc.screens!.screens[0]!.timeline ?? cloned.doc.timelines[0]);
    expect(own!.source.timeline).toBe(cloned.doc.screens!.screens[1]!.timeline ?? cloned.doc.timelines[0]);
  });
});
