import { describe, expect, it } from 'vitest';
import type { FontFaceInfo } from '../core/text/sfnt';
import { createFontGate } from './textPropsActions';

const face = (name: string): FontFaceInfo => ({ file: `${name}.ttf`, index: 0, family: name, style: 'Regular', postScript: name, fullName: name, bold: false, italic: false, outlines: 'truetype' });

/** Uma leitura que só termina quando o teste manda: `finish` resolve, `fail` recusa. */
function pendingLoad() {
  const reads: { faces: readonly FontFaceInfo[]; finish: () => void; fail: () => void }[] = [];
  const load = (faces: readonly FontFaceInfo[]) =>
    new Promise<void>((resolve, reject) => {
      reads.push({ faces, finish: resolve, fail: () => reject(new Error('não abre')) });
    });
  return { load, reads };
}
/** Deixa as promessas encadeadas correrem. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('fila das fontes do texto', () => {
  it('sem face a ler a mudança vale na hora', () => {
    const { load, reads } = pendingLoad();
    const gate = createFontGate(load);
    const calls: string[] = [];
    gate.run(() => [], () => calls.push('a'));
    gate.run(() => [], () => calls.push('b'));
    expect(calls).toEqual(['a', 'b']);
    expect(reads).toHaveLength(0);
  });

  it('a mudança que espera a fonte vale depois de lida', async () => {
    const { load, reads } = pendingLoad();
    const gate = createFontGate(load);
    const calls: string[] = [];
    gate.run(() => [face('Arial')], () => calls.push('a'));
    await settle();
    expect(calls).toEqual([]);
    expect(reads.map((r) => r.faces.map((f) => f.family))).toEqual([['Arial']]);
    reads[0]!.finish();
    await settle();
    expect(calls).toEqual(['a']);
  });

  it('a que chega durante a espera vai depois, na ordem de chegada', async () => {
    const { load, reads } = pendingLoad();
    const gate = createFontGate(load);
    const calls: string[] = [];
    gate.run(() => [face('Arial')], () => calls.push('arial'));
    // sem face a ler, mas entra atrás da que espera
    gate.run(() => [], () => calls.push('size'));
    // com face, e lida antes da primeira: ainda assim aplica depois dela
    gate.run(() => [face('Verdana')], () => calls.push('verdana'));
    await settle();
    expect(calls).toEqual([]);
    reads[1]!.finish();
    await settle();
    expect(calls).toEqual([]);
    reads[0]!.finish();
    await settle();
    expect(calls).toEqual(['arial', 'size', 'verdana']);
    // esvaziada a fila, a mudança sem face volta a valer na hora
    gate.run(() => [], () => calls.push('depois'));
    expect(calls.at(-1)).toBe('depois');
  });

  it('a face que não abre não prende a fila', async () => {
    const { load, reads } = pendingLoad();
    const gate = createFontGate(load);
    const calls: string[] = [];
    gate.run(() => [face('Quebrada')], () => calls.push('quebrada'));
    gate.run(() => [], () => calls.push('size'));
    reads[0]!.fail();
    await settle();
    expect(calls).toEqual(['quebrada', 'size']);
    gate.run(() => [], () => calls.push('seguinte'));
    expect(calls).toEqual(['quebrada', 'size', 'seguinte']);
  });

  it('a mudança que falha ao aplicar não prende a fila', async () => {
    const { load, reads } = pendingLoad();
    const errors: unknown[][] = [];
    const log = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      const gate = createFontGate(load);
      const calls: string[] = [];
      gate.run(() => [face('Arial')], () => {
        throw new Error('falhou');
      });
      gate.run(() => [], () => calls.push('seguinte'));
      reads[0]!.finish();
      await settle();
      expect(calls).toEqual(['seguinte']);
      expect(errors).toHaveLength(1);
    } finally {
      console.error = log;
    }
  });

  it('a mudança da fila aplica dentro do flush; a que vale na hora não passa por ele', async () => {
    const { load, reads } = pendingLoad();
    const trail: string[] = [];
    const gate = createFontGate(load, (apply) => {
      trail.push('flush');
      apply();
      trail.push('renderizou');
    });
    gate.run(() => [], () => trail.push('na hora'));
    expect(trail).toEqual(['na hora']);
    gate.run(() => [face('Arial')], () => trail.push('arial'));
    reads[0]!.finish();
    await settle();
    expect(trail).toEqual(['na hora', 'flush', 'arial', 'renderizou']);
  });

  it('na vez da fila as faces são pedidas de novo com o estado que a anterior deixou, já renderizado', async () => {
    const { load, reads } = pendingLoad();
    // O gesto escreve em `next` e a renderização (o flush) o passa para `shown`, o que `needs` lê (o `latest` do hook).
    let shown = 'Times';
    let next = 'Times';
    const gate = createFontGate(load, (apply) => {
      apply();
      shown = next;
    });
    const calls: string[] = [];
    gate.run(() => [face('Arial')], () => {
      next = 'Arial';
      calls.push('arial');
    });
    // Bold logo atrás: no gesto o trecho ainda é Times, mas quando a vez chegar ele já é Arial e a face que o resultado mede é a Arial Bold
    gate.run(() => [face(`${shown} Bold`)], () => {
      calls.push(`bold sobre ${shown}`);
      next = `${shown} Bold`;
    });
    expect(reads.map((r) => r.faces.map((f) => f.family))).toEqual([['Arial'], ['Times Bold']]);
    reads[0]!.finish();
    reads[1]!.finish();
    await settle();
    // a Arial já aplicou e renderizou; o Bold ainda espera a face que só agora se sabe que falta
    expect(calls).toEqual(['arial']);
    expect(reads.map((r) => r.faces.map((f) => f.family))).toEqual([['Arial'], ['Times Bold'], ['Arial Bold']]);
    reads[2]!.finish();
    await settle();
    expect(calls).toEqual(['arial', 'bold sobre Arial']);
  });

  it('a face que não abre é pedida uma vez só e a mudança aplica mesmo assim', async () => {
    const { load, reads } = pendingLoad();
    const gate = createFontGate(load);
    const calls: string[] = [];
    // sem arquivo, a face continua em falta em `needs`
    gate.run(() => [face('Quebrada')], () => calls.push('quebrada'));
    reads[0]!.fail();
    await settle();
    expect(calls).toEqual(['quebrada']);
    expect(reads).toHaveLength(1);
  });
});
