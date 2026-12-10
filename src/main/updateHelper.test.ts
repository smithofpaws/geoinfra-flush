// O ajudante do Windows de verdade: o script do core rodando no PowerShell 5.1 sobre pastas reais. Só no Windows.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseSwapResult, stagedMarker, windowsHelperCommand, windowsSwapScript, windowsTarget } from '../core/updateSwap';
import type { WindowsSwapPlan } from '../core/updateSwap';
import { writeAtomicSync } from './atomicWrite';

const windows = process.platform === 'win32';
let root = '';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'flush-helper-'));
});
// As novas tentativas cobrem um processo que o Windows ainda não soltou (EPERM/EBUSY logo depois de ele sair).
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

/** Pasta do programa e a preparada, com nome com espaço, acento e apóstrofo (o literal do script tem de aguentar). */
function setup(): { plan: WindowsSwapPlan; result: string } {
  const parent = join(root, "Área de Trabalho O'Neil");
  const install = join(parent, 'Flush 0.10.0');
  mkdirSync(install, { recursive: true });
  writeFileSync(join(install, 'Flush.exe'), 'velho');
  writeFileSync(join(install, 'marca.txt'), 'minha marca');
  const staged = `${install}.update`;
  mkdirSync(staged);
  writeFileSync(join(staged, 'Flush.exe'), 'novo');
  writeAtomicSync(join(staged, '.flush-update.json'), stagedMarker('0.11.0', 'd'.repeat(64)));
  const result = join(root, 'updates', 'result.json');
  mkdirSync(join(root, 'updates'));
  const target = windowsTarget(join(install, 'Flush.exe'))!;
  return { plan: { pid: 2_000_000_000, target, version: '0.11.0', restart: false, resultFile: result, waitMs: 5000, retryMs: 2000 }, result };
}
const run = (plan: WindowsSwapPlan) => {
  const cmd = windowsHelperCommand(process.env.SystemRoot ?? 'C:\\Windows', windowsSwapScript(plan));
  execFileSync(cmd.file, [...cmd.args], { stdio: 'ignore', timeout: 60_000 });
};

describe.skipIf(!windows)('o ajudante do Windows', () => {
  it('o ajudante troca as pastas e grava ok', () => {
    const { plan, result } = setup();
    run(plan);
    const t = plan.target;
    expect(readFileSync(join(t.install, 'Flush.exe'), 'utf8')).toBe('novo');
    expect(existsSync(t.staged)).toBe(false);
    expect(readFileSync(join(t.old, 'Flush.exe'), 'utf8')).toBe('velho');
    expect(readFileSync(join(t.old, 'marca.txt'), 'utf8')).toBe('minha marca');
    const raw = readFileSync(result);
    expect(raw[0]).not.toBe(0xef); // UTF-8 sem BOM
    expect(parseSwapResult(raw.toString('utf8'))).toMatchObject({ ok: true, version: '0.11.0', step: 'done', restart: false });
  }, 90_000);

  it('pasta presa por outro processo: desfaz, a de antes fica, result ok false', async () => {
    const { plan, result } = setup();
    const t = plan.target;
    // Um processo com a pasta de trabalho dentro da pasta do programa: o Windows não deixa renomeá-la (o node abre arquivo com compartilhamento de exclusão, então só o cwd prende).
    const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { cwd: t.install, stdio: 'ignore' });
    // O kill só pede a saída: sem esperar o processo morrer, o afterEach encontra a pasta ainda presa e o rmSync falha com EPERM.
    const gone = new Promise<void>((resolve) => {
      holder.once('exit', () => resolve());
      holder.once('error', () => resolve());
    });
    try {
      run({ ...plan, retryMs: 1000 });
    } finally {
      holder.kill();
      await gone;
    }
    expect(readFileSync(join(t.install, 'Flush.exe'), 'utf8')).toBe('velho');
    expect(existsSync(t.old)).toBe(false);
    expect(existsSync(join(t.staged, 'Flush.exe'))).toBe(true);
    const r = parseSwapResult(readFileSync(result, 'utf8'));
    expect(r).toMatchObject({ ok: false, version: '0.11.0', step: 'move-old' });
    expect(r?.message.length).toBeGreaterThan(0);
  }, 90_000);

  it('pasta preparada de outra versão (marcador): não troca nada', () => {
    const { plan, result } = setup();
    run({ ...plan, version: '0.12.0' });
    expect(readFileSync(join(plan.target.install, 'Flush.exe'), 'utf8')).toBe('velho');
    expect(existsSync(plan.target.old)).toBe(false);
    expect(parseSwapResult(readFileSync(result, 'utf8'))).toMatchObject({ ok: false, step: 'marker' });
  }, 90_000);
});
