// Os efeitos da associação do .flu e do .nfl: grava o .reg e chama o `reg import` (Windows) ou grava os arquivos de aplicativo e tipo
// (Linux). O conteúdo vem de src/core/fileAssociation.ts. Nunca mexe em HKLM nem pede administrador; no e2e só grava os arquivos
// numa pasta do roteiro (`dryRunDir`).
import { execFile } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { writeAtomic } from './atomicWrite';
import { dirname, join } from 'node:path';
import { ICON_HICOLOR_SIZES } from '../core/appIcon';
import { ASSOCIATED_EXTENSIONS, LINUX_DESKTOP_ID, associationMessage, associationRefusal, encodeRegFile, linuxAssociationPlan, otherDefaultChosen, setMimeDefault, userChoiceProgId, windowsAssociationReg, type AssociationTarget } from '../core/fileAssociation';

export interface AssociationEnv {
  platform: NodeJS.Platform;
  target: AssociationTarget;
  tempDirs: string[];
  /** Windows: DefaultIcon ("<exe>",0 no pacote; <app>\icone\windows\flush.ico no npm start). */
  windowsIcon: string;
  /** Linux: a raiz de onde sai icone/… (process.resourcesPath no pacote; a pasta do app no npm start). */
  iconRoot: string;
  home: string;
  dataHome?: string;
  configHome?: string;
  /** Modo e2e: só grava os arquivos aqui (flush.reg, ou a árvore do Linux), sem reg import nem atualizadores. */
  dryRunDir?: string;
}

const run = (command: string, args: string[], timeout = 15000) =>
  new Promise<{ ok: boolean; stdout: string; stderr: string }>((resolve) => {
    try {
      execFile(command, args, { windowsHide: true, timeout }, (error, stdout, stderr) => resolve({ ok: !error, stdout: String(stdout), stderr: String(stderr || error?.message || '') }));
    } catch (err) {
      resolve({ ok: false, stdout: '', stderr: (err as Error).message });
    }
  });

async function associateWindows(env: AssociationEnv): Promise<{ ok: boolean; message: string }> {
  const text = windowsAssociationReg(env.target, env.windowsIcon);
  const bytes = encodeRegFile(text);
  if (env.dryRunDir) {
    await mkdir(env.dryRunDir, { recursive: true });
    await writeAtomic(join(env.dryRunDir, 'flush.reg'), bytes);
    return { ok: true, message: associationMessage({ platform: 'win32', ok: true }) };
  }
  const regFile = join(env.tempDirs[0] ?? '.', `flush-association-${process.pid}.reg`);
  await writeAtomic(regFile, bytes);
  const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  const imported = await run(reg, ['import', regFile]);
  if (!imported.ok) return { ok: false, message: associationMessage({ platform: 'win32', ok: false, detail: imported.stderr.trim() || 'reg.exe did not accept the file.' }) };
  // Se o usuário já escolheu outro programa para .flu ou .nfl (inclusive o ProgID antigo), o Windows mantém a escolha dela (UserChoice): avisa em vez de dizer que funcionou.
  const choices = await Promise.all(ASSOCIATED_EXTENSIONS.map((ext) => run(reg, ['query', `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\${ext}\\UserChoice`, '/v', 'ProgId'])));
  const otherDefault = otherDefaultChosen(choices.map((c) => (c.ok ? userChoiceProgId(c.stdout) : null)));
  // Avisa o Explorer da mudança (ícones e verbos); se falhar, o efeito só chega no próximo logon.
  const notify = "Add-Type -Namespace ShellNotify -Name Api -MemberDefinition '[System.Runtime.InteropServices.DllImport(\"shell32.dll\")] public static extern void SHChangeNotify(int e, int f, System.IntPtr a, System.IntPtr b);'; [ShellNotify.Api]::SHChangeNotify(0x08000000, 0, [System.IntPtr]::Zero, [System.IntPtr]::Zero)";
  await run(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', notify], 10000);
  return { ok: true, message: associationMessage({ platform: 'win32', ok: true, otherDefault }) };
}

async function associateLinux(env: AssociationEnv): Promise<{ ok: boolean; message: string }> {
  const paths = env.dryRunDir ? { home: env.dryRunDir, dataHome: join(env.dryRunDir, 'data'), configHome: join(env.dryRunDir, 'config') } : { home: env.home, dataHome: env.dataHome, configHome: env.configHome };
  const plan = linuxAssociationPlan(env.target, paths, ICON_HICOLOR_SIZES);
  for (const f of plan.files) {
    await mkdir(dirname(f.path), { recursive: true });
    await writeAtomic(f.path, f.text);
  }
  for (const icon of plan.icons) {
    try {
      await mkdir(dirname(icon.path), { recursive: true });
      await writeAtomic(icon.path, await readFile(join(env.iconRoot, ...icon.source.split('/'))));
    } catch {
      // ícone que falta não impede a associação
    }
  }
  let existing: string | null = null;
  try {
    existing = await readFile(plan.mimeappsPath, 'utf8');
  } catch {
    existing = null;
  }
  await mkdir(dirname(plan.mimeappsPath), { recursive: true });
  let mimeapps = existing;
  for (const mime of plan.defaults) mimeapps = setMimeDefault(mimeapps, mime, LINUX_DESKTOP_ID);
  await writeAtomic(plan.mimeappsPath, mimeapps ?? '');
  if (!env.dryRunDir) for (const r of plan.refresh) await run(r.command, r.args);
  return { ok: true, message: associationMessage({ platform: 'linux', ok: true }) };
}

/** Nunca rejeita. */
export async function associateNfl(env: AssociationEnv): Promise<{ ok: boolean; message: string }> {
  try {
    const refusal = associationRefusal(env.target.executable, env.tempDirs, env.platform === 'win32');
    if (refusal) return { ok: false, message: refusal };
    if (env.platform === 'win32') return await associateWindows(env);
    if (env.platform === 'linux') return await associateLinux(env);
    return { ok: false, message: associationMessage({ platform: 'linux', ok: false, detail: 'This system is not supported.' }) };
  } catch (err) {
    return { ok: false, message: associationMessage({ platform: env.platform === 'win32' ? 'win32' : 'linux', ok: false, detail: (err as Error).message }) };
  }
}
