import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { ICON_HICOLOR_SIZES } from './appIcon';
import { ASSOCIATED_EXTENSIONS, DOCUMENT_PROG_ID, FLU_MIME, LINUX_DESKTOP_ID, LINUX_ICON_NAME, NFL_MIME, associationMessage, associationRefusal, encodeRegFile, linuxAssociationPlan, otherDefaultChosen, setMimeDefault, userChoiceProgId, windowsAssociationReg, windowsDocumentIcon } from './fileAssociation';

const pack = { executable: 'C:\\Área de Trabalho\\Flush 0.1\\Flush.exe', args: [] as string[] };

describe('windowsAssociationReg', () => {
  it('o .reg liga .flu e .nfl ao Flush.Document com DefaultIcon e o comando do executável', () => {
    const reg = windowsAssociationReg(pack, '"C:\\Área de Trabalho\\Flush 0.1\\Flush.exe",0');
    expect(reg.startsWith('Windows Registry Editor Version 5.00\r\n')).toBe(true);
    for (const ext of ['.flu', '.nfl']) {
      expect(reg).toContain(`[HKEY_CURRENT_USER\\Software\\Classes\\${ext}]\r\n@="Flush.Document"`);
      expect(reg).toContain(`[HKEY_CURRENT_USER\\Software\\Classes\\${ext}\\OpenWithProgids]\r\n"Flush.Document"=hex(0):`);
    }
    expect(reg).toContain('[HKEY_CURRENT_USER\\Software\\Classes\\Flush.Document]\r\n@="Flush Document"');
    expect(reg).toContain('\\DefaultIcon]\r\n@="\\"C:\\\\Área de Trabalho\\\\Flush 0.1\\\\Flush.exe\\",0"');
    expect(reg).toContain('\\shell\\open\\command]\r\n@="\\"C:\\\\Área de Trabalho\\\\Flush 0.1\\\\Flush.exe\\" \\"%1\\""');
    expect(reg).toContain('\\Applications\\Flush.exe\\SupportedTypes]\r\n".flu"=""\r\n".nfl"=""');
    expect(reg).not.toMatch(/HKEY_LOCAL_MACHINE/);
  });
  it('caminho com espaço, acento e aspas sai escapado no .reg', () => {
    const reg = windowsAssociationReg({ executable: 'D:\\a "b"\\ç.exe', args: [] }, 'D:\\i.ico');
    expect(reg).toContain('@="\\"D:\\\\a \\"b\\"\\\\ç.exe\\" \\"%1\\""');
    expect(reg).toContain('@="D:\\\\i.ico"');
  });
  it('no npm start o comando leva a pasta do app antes do %1 e não registra Applications', () => {
    const reg = windowsAssociationReg({ executable: 'C:\\r\\electron.exe', args: ['C:\\r\\flush'] }, 'C:\\r\\flush\\icone\\windows\\flush.ico');
    expect(reg).toContain('@="\\"C:\\\\r\\\\electron.exe\\" \\"C:\\\\r\\\\flush\\" \\"%1\\""');
    expect(reg).not.toContain('Applications');
  });
  it('associar de novo depois de mover troca todos os caminhos', () => {
    const antes = windowsAssociationReg({ executable: 'C:\\velha\\Flush.exe', args: [] }, '"C:\\velha\\Flush.exe",0');
    const depois = windowsAssociationReg({ executable: 'C:\\nova\\Flush.exe', args: [] }, '"C:\\nova\\Flush.exe",0');
    expect(antes).toContain('velha');
    expect(depois).not.toContain('velha');
    expect(depois.match(/nova/g)!.length).toBe(antes.match(/velha/g)!.length);
  });
});

describe('encodeRegFile', () => {
  it('encodeRegFile grava UTF-16 LE com BOM e CRLF', () => {
    const bytes = encodeRegFile('a\nç\r\nb');
    expect([...bytes.subarray(0, 2)]).toEqual([0xff, 0xfe]);
    const text = new TextDecoder('utf-16le').decode(bytes.subarray(2));
    expect(text).toBe('a\r\nç\r\nb');
  });
});

describe('associationRefusal', () => {
  it('recusa associar de dentro da pasta temporária, sem diferenciar maiúsculas no Windows', () => {
    const temp = 'D:\\x\\AppData\\Local\\Temp';
    expect(associationRefusal('d:\\X\\appdata\\local\\temp\\Temp1_Flush.zip\\Flush.exe', [temp], true)).toContain('temporary');
    expect(associationRefusal('D:\\x\\AppData\\Local\\Temp2\\Flush.exe', [temp], true)).toBeNull();
    expect(associationRefusal('C:\\Área\\Flush.exe', [temp + '\\'], true)).toBeNull();
    expect(associationRefusal('/tmp/.mount_abc/flush', ['/tmp'], false)).toContain('temporary');
    expect(associationRefusal('/TMP/x', ['/tmp'], false)).toBeNull();
  });
});

describe('linuxAssociationPlan', () => {
  const target = { executable: '/data/ação/App $1/100%.AppImage', args: [] as string[] };
  const plan = linuxAssociationPlan(target, { home: '/data/ação' }, [16, 256]);
  const desktop = plan.files.find((f) => f.path.endsWith('flush.desktop'))!;
  it('o .desktop cita o AppImage entre aspas e escapa espaço, acento, $ e %', () => {
    expect(desktop.path).toBe('/data/ação/.local/share/applications/flush.desktop');
    expect(desktop.text).toContain('Exec="/data/ação/App \\\\$1/100%%.AppImage" %F');
    expect(desktop.text).toContain('Icon=flush');
    expect(desktop.text).toContain('MimeType=application/x-flush;' + NFL_MIME + ';');
    const dev = linuxAssociationPlan({ executable: '/r/electron', args: ['/r/flush'] }, { home: '/h' }, []);
    expect(dev.files[0]!.text).toContain('Exec="/r/electron" "/r/flush" %F');
  });
  it('o XML tem os dois tipos, o atual (*.flu) e o antigo (*.nfl), com o ícone do documento', () => {
    const xml = plan.files.find((f) => f.path.endsWith('mime/packages/flush.xml'))!;
    expect(xml.text).toContain('<mime-type type="application/x-flush">');
    expect(xml.text).toContain('<mime-type type="' + NFL_MIME + '">');
    expect(xml.text).toContain('<glob pattern="*.flu"/>');
    expect(xml.text).toContain('<glob pattern="*.nfl"/>');
    expect(xml.text).toContain('<icon name="application-x-flush"/>');
  });
  it('os PNG que a associação copia para hicolor (apps/flush.png e mimetypes/application-x-flush.png) saem do hicolor da cópia, um por tamanho de lá, e cada origem existe na cópia', () => {
    expect(plan.icons).toEqual([
      { size: 16, path: '/data/ação/.local/share/icons/hicolor/16x16/apps/flush.png', source: 'icone/linux/hicolor/16x16/apps/flush.png' },
      { size: 16, path: '/data/ação/.local/share/icons/hicolor/16x16/mimetypes/application-x-flush.png', source: 'icone/linux/hicolor/16x16/apps/flush.png' },
      { size: 256, path: '/data/ação/.local/share/icons/hicolor/256x256/apps/flush.png', source: 'icone/linux/hicolor/256x256/apps/flush.png' },
      { size: 256, path: '/data/ação/.local/share/icons/hicolor/256x256/mimetypes/application-x-flush.png', source: 'icone/linux/hicolor/256x256/apps/flush.png' },
    ]);
    const todos = linuxAssociationPlan(target, { home: '/h' }, ICON_HICOLOR_SIZES);
    expect(todos.icons.length).toBe(ICON_HICOLOR_SIZES.length * 2);
    for (const icon of todos.icons) expect(existsSync(new URL(`../../${icon.source}`, import.meta.url)), icon.source).toBe(true);
    expect(plan.refresh.map((r) => r.command)).toEqual(['update-mime-database', 'update-desktop-database', 'gtk-update-icon-cache']);
  });
  it('XDG_DATA_HOME e XDG_CONFIG_HOME mudam as pastas', () => {
    const p = linuxAssociationPlan(target, { home: '/h', dataHome: '/dados', configHome: '/conf' }, [48]);
    expect(p.files[0]!.path).toBe('/dados/applications/flush.desktop');
    expect(p.icons[0]!.path).toBe('/dados/icons/hicolor/48x48/apps/flush.png');
    expect(p.mimeappsPath).toBe('/conf/mimeapps.list');
    expect(plan.mimeappsPath).toBe('/data/ação/.config/mimeapps.list');
  });
});

describe('windowsDocumentIcon', () => {
  it('windowsDocumentIcon: no pacote o próprio executável (",0), no npm start a cópia icone\\windows\\flush.ico; o .reg leva esse DefaultIcon', () => {
    const packaged = windowsDocumentIcon({ packaged: true, execPath: 'C:\\App\\Flush.exe', appPath: 'C:\\App\\resources\\app.asar' });
    expect(packaged).toBe('"C:\\App\\Flush.exe",0');
    const dev = windowsDocumentIcon({ packaged: false, execPath: 'C:\\r\\electron.exe', appPath: 'C:\\r\\flush' });
    expect(dev).toBe('C:\\r\\flush\\icone\\windows\\flush.ico');
    expect(windowsAssociationReg({ executable: 'C:\\r\\electron.exe', args: ['C:\\r\\flush'] }, dev)).toContain('@="C:\\\\r\\\\flush\\\\icone\\\\windows\\\\flush.ico"');
  });
});

describe('setMimeDefault', () => {
  const mime = NFL_MIME;
  it('setMimeDefault acrescenta ou troca a linha em [Default Applications] sem mexer no resto', () => {
    expect(setMimeDefault(null, mime, 'flush.desktop')).toBe('[Default Applications]\n' + NFL_MIME + '=flush.desktop;\n');
    const base = '[Added Associations]\nx/y=a.desktop;\n\n[Default Applications]\ntext/html=b.desktop;\n\n[Removed Associations]\nz/z=c.desktop;\n';
    const added = setMimeDefault(base, mime, 'flush.desktop');
    expect(added).toBe('[Added Associations]\nx/y=a.desktop;\n\n[Default Applications]\ntext/html=b.desktop;\n' + NFL_MIME + '=flush.desktop;\n\n[Removed Associations]\nz/z=c.desktop;\n');
    const swapped = setMimeDefault('[Default Applications]\n' + NFL_MIME + '=outro.desktop;\ntext/html=b.desktop;\n', mime, 'flush.desktop');
    expect(swapped).toBe('[Default Applications]\n' + NFL_MIME + '=flush.desktop;\ntext/html=b.desktop;\n');
    expect(setMimeDefault('[Added Associations]\nx/y=a.desktop;\n', mime, 'flush.desktop')).toBe('[Added Associations]\nx/y=a.desktop;\n\n[Default Applications]\n' + NFL_MIME + '=flush.desktop;\n');
  });
});

describe('associationMessage', () => {
  it('mensagens de sucesso, de outro programa escolhido e de falha', () => {
    expect(associationMessage({ platform: 'win32', ok: true })).toContain('associated with Flush');
    expect(associationMessage({ platform: 'win32', ok: true, otherDefault: true })).toContain('another program');
    expect(associationMessage({ platform: 'linux', ok: true })).toContain('applications menu');
    expect(associationMessage({ platform: 'win32', ok: false, detail: 'reg.exe failed.' })).toBe('Could not associate .flu and .nfl files. reg.exe failed.');
  });
});

const BS_ = String.fromCharCode(92);

describe('e', () => {
  it('no Linux o ícone, o .desktop e o hicolor se chamam flush', () => {
    expect(LINUX_ICON_NAME).toBe('flush');
    expect(LINUX_DESKTOP_ID).toBe('flush.desktop');
    const plan = linuxAssociationPlan({ executable: '/a/Flush.AppImage', args: [] }, { home: '/h' }, [48]);
    expect(plan.files[0]!.path).toBe('/h/.local/share/applications/flush.desktop');
    expect(plan.files[0]!.text).toContain('Icon=flush');
    expect(plan.files[0]!.text).toContain('Name=Flush');
    expect(plan.icons.map((i) => i.path)).toEqual(['/h/.local/share/icons/hicolor/48x48/apps/flush.png', '/h/.local/share/icons/hicolor/48x48/mimetypes/application-x-flush.png']);
    expect(plan.icons.every((i) => i.source === 'icone/linux/hicolor/48x48/apps/flush.png')).toBe(true);
  });
  it('o .reg não cita nem apaga o ProgID antigo e põe o .nfl no ProgID novo', () => {
    const reg = windowsAssociationReg(pack, 'x.ico');
    expect(DOCUMENT_PROG_ID).toBe('Flush.Document');
    expect(ASSOCIATED_EXTENSIONS).toEqual(['.flu', '.nfl']);
    expect(reg).not.toMatch(/^[[]-/m);
    expect(reg).not.toContain('=-');
  });
  it('UserChoice do ProgID antigo ou de outro programa vira o aviso', () => {
    const out = (id: string) => `
HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.flu\UserChoice
    ProgId    REG_SZ    ${id}
    Hash    REG_SZ    abc=

`;
    expect(userChoiceProgId(out('Flush.Document'))).toBe('Flush.Document');
    expect(userChoiceProgId(out('Applications' + BS_ + 'notepad.exe'))).toBe('Applications' + BS_ + 'notepad.exe');
    expect(userChoiceProgId('ERROR: The system was unable to find the specified registry key or value.')).toBeNull();
    expect(userChoiceProgId('')).toBeNull();
    expect(otherDefaultChosen([null, null])).toBe(false);
    expect(otherDefaultChosen(['Flush.Document', null])).toBe(false);
    expect(otherDefaultChosen(['Flush.Document', 'Outro.Document'])).toBe(true);
    expect(otherDefaultChosen([null, 'Applications' + BS_ + 'notepad.exe'])).toBe(true);
    expect(associationMessage({ platform: 'win32', ok: true, otherDefault: true })).toContain('Flush');
  });
  it('Linux: dois tipos e o padrão dos dois no flush.desktop', () => {
    const plan = linuxAssociationPlan(pack, { home: '/h' }, []);
    expect(plan.defaults).toEqual([FLU_MIME, NFL_MIME]);
    let list: string | null = ['[Default Applications]', NFL_MIME + '=' + 'outro.desktop;', 'text/html=b.desktop;', ''].join('\n');
    for (const m of plan.defaults) list = setMimeDefault(list, m, LINUX_DESKTOP_ID);
    expect(list).toBe(['[Default Applications]', NFL_MIME + '=flush.desktop;', 'text/html=b.desktop;', 'application/x-flush=flush.desktop;', ''].join('\n'));
  });
  it('o .nfl é application/x-flush-nfl no .desktop (MimeType), no XML (tipo e glob *.nfl) e nos padrões do mimeapps.list; o .reg associa .flu e .nfl a Flush.Document', () => {
    expect(NFL_MIME).toBe('application/x-flush-nfl');
    const plan = linuxAssociationPlan({ executable: '/a/Flush.AppImage', args: [] }, { home: '/h' }, [48]);
    expect(plan.files[0]!.text).toContain('MimeType=application/x-flush;application/x-flush-nfl;');
    const xml = plan.files.find((f) => f.path.endsWith('mime/packages/flush.xml'))!;
    expect(xml.text).toContain('<mime-type type="application/x-flush-nfl">');
    expect(xml.text).toContain('<glob pattern="*.nfl"/>');
    expect(plan.defaults).toEqual(['application/x-flush', 'application/x-flush-nfl']);
    const reg = windowsAssociationReg(pack, '"C:\\Flush.exe",0');
    for (const ext of ASSOCIATED_EXTENSIONS) expect(reg).toContain(`[HKEY_CURRENT_USER\\Software\\Classes\\${ext}]`);
    expect(reg).toContain(DOCUMENT_PROG_ID);
  });
});
