import { describe, expect, it } from 'vitest';
import { createDocument } from './document';
import { rememberMovieTarget, FACTORY_EXPORT_PREFS } from './exportDialog';
import { parseDocument, serializeDocument } from './nfl';
import { ALL_MOVIE_FORMATS, docBaseName, proposedMovieFormat, FACTORY_PUBLISH, swfFileNameOf, htmlFileNameOf, keepPublishSettings, parsePublishInteger, publishFileName, publishSettingsOf, publishSettingsToJson, publishTabs, readPublishSettings, resolveMoviePath, exportMovieFilters, EXPORT_MOVIE_TYPES, proposedMoviePath, setPublishSettings, testScenePath, type PublishSettings, movieFormatsFor, slidesSwfAlert } from './publish';

const noCompress: PublishSettings = { ...FACTORY_PUBLISH, compress: false };

describe('publishTabs', () => {
  it('Formats sempre; o original e HTML só com o formato marcado', () => {
    expect(publishTabs(FACTORY_PUBLISH)).toEqual(['formats', 'swf', 'html']);
    expect(publishTabs({ ...FACTORY_PUBLISH, html: false })).toEqual(['formats', 'swf']);
    expect(publishTabs({ ...FACTORY_PUBLISH, swf: false, html: false })).toEqual(['formats']);
  });
});

describe('campos da janela', () => {
  it('parsePublishInteger: texto inválido volta ao anterior, fora da faixa vai ao limite (decisão 9)', () => {
    expect(parsePublishInteger('abc', 1, 65535, 15)).toBe(15);
    expect(parsePublishInteger('', 0, 100, 80)).toBe(80);
    expect(parsePublishInteger('150', 0, 100, 80)).toBe(100);
    expect(parsePublishInteger('-5', 0, 100, 80)).toBe(0);
    expect(parsePublishInteger(' 42 ', 0, 100, 80)).toBe(42);
    expect(parsePublishInteger('1.5', 0, 100, 80)).toBe(80);
  });
  it('publishFileName: tira / \\ :, vazio volta ao padrão (decisão 10)', () => {
    expect(publishFileName('a/b\\c:d.swf')).toBe('abcd.swf');
    expect(publishFileName('  ')).toBeNull();
    expect(publishFileName('///')).toBeNull();
    expect(publishFileName('x.swf')).toBe('x.swf');
  });
  it('resolveMoviePath: .gif e .swf decidem e ficam (maiúsculas também); sem extensão ou com outra recebe a do proposto', () => {
    expect(resolveMoviePath('C:\\a\\x').path).toBe('C:\\a\\x.swf');
    expect(resolveMoviePath('x.png').path).toBe('x.png.swf');
    expect(resolveMoviePath('x.SWF')).toEqual({ path: 'x.SWF', format: 'swf' });
    expect(resolveMoviePath('x.gif', 'swf')).toEqual({ path: 'x.gif', format: 'gif' });
    expect(resolveMoviePath('X.GIF', 'swf')).toEqual({ path: 'X.GIF', format: 'gif' });
    expect(resolveMoviePath('x.swf', 'gif')).toEqual({ path: 'x.swf', format: 'swf' });
    expect(resolveMoviePath('x', 'gif')).toEqual({ path: 'x.gif', format: 'gif' });
    expect(resolveMoviePath('x.png', 'gif')).toEqual({ path: 'x.png.gif', format: 'gif' });
    // o ponto é literal: nome sem extensão que só termina em "gif"/"swf" não conta
    expect(resolveMoviePath('magif', 'swf')).toEqual({ path: 'magif.swf', format: 'swf' });
    expect(resolveMoviePath('rotswf', 'gif')).toEqual({ path: 'rotswf.gif', format: 'gif' });
  });
  it('exportMovieFilters: o proposto primeiro, o outro depois', () => {
    expect(exportMovieFilters('swf').map((f) => f.name)).toEqual(['SWF Movie (*.swf)', 'MP4 Video (*.mp4)', 'WebM Video (*.webm)', 'Animated GIF (*.gif)']);
    expect(exportMovieFilters('gif').map((f) => f.name)).toEqual(['Animated GIF (*.gif)', 'SWF Movie (*.swf)', 'MP4 Video (*.mp4)', 'WebM Video (*.webm)']);
    expect(exportMovieFilters('gif')[0]!.extensions).toEqual(['gif']);
    expect(EXPORT_MOVIE_TYPES.map((t) => t.format)).toEqual(['swf', 'mp4', 'webm', 'gif']);
  });
  it('EXPORT_MOVIE_TYPES: SWF, MP4, WebM e GIF com os rótulos da decisão 3', () => {
    expect(EXPORT_MOVIE_TYPES.map((t) => [t.format, t.name, t.extensions])).toEqual([
      ['swf', 'SWF Movie (*.swf)', ['swf']],
      ['mp4', 'MP4 Video (*.mp4)', ['mp4']],
      ['webm', 'WebM Video (*.webm)', ['webm']],
      ['gif', 'Animated GIF (*.gif)', ['gif']],
    ]);
    expect(ALL_MOVIE_FORMATS).toEqual(['swf', 'mp4', 'webm', 'gif']);
  });
  it('exportMovieFilters: sem os indisponíveis; proposto indisponível cai no SWF', () => {
    expect(exportMovieFilters('webm', ['swf', 'webm', 'gif']).map((f) => f.name)).toEqual(['WebM Video (*.webm)', 'SWF Movie (*.swf)', 'Animated GIF (*.gif)']);
    expect(exportMovieFilters('mp4', ['swf', 'webm', 'gif']).map((f) => f.name)).toEqual(['SWF Movie (*.swf)', 'WebM Video (*.webm)', 'Animated GIF (*.gif)']);
    expect(exportMovieFilters('mp4', ['swf', 'gif']).map((f) => f.name)).toEqual(['SWF Movie (*.swf)', 'Animated GIF (*.gif)']);
  });
  it('proposedMovieFormat: o lembrado se disponível, senão swf', () => {
    expect(proposedMovieFormat('mp4')).toBe('mp4');
    expect(proposedMovieFormat('mp4', ['swf', 'gif'])).toBe('swf');
    expect(proposedMovieFormat('gif', ['swf', 'gif'])).toBe('gif');
  });
  it('resolveMoviePath: .mp4 e .webm decidem (maiúsculas também); de um formato indisponível conta como desconhecida', () => {
    expect(resolveMoviePath('x.mp4')).toEqual({ path: 'x.mp4', format: 'mp4' });
    expect(resolveMoviePath('x.WEBM', 'swf')).toEqual({ path: 'x.WEBM', format: 'webm' });
    expect(resolveMoviePath('x.mp4', 'swf', ['swf', 'webm', 'gif'])).toEqual({ path: 'x.mp4.swf', format: 'swf' });
    expect(resolveMoviePath('x', 'webm')).toEqual({ path: 'x.webm', format: 'webm' });
  });
  it('proposedMoviePath com mp4 e webm', () => {
    expect(proposedMoviePath('anim.nfl', 'C:\\out', 'mp4')).toBe('C:\\out\\anim.mp4');
    expect(proposedMoviePath('anim.fla', null, 'webm')).toBe('anim.webm');
  });
  it('proposedMoviePath com o tipo', () => {
    expect(proposedMoviePath('anim.nfl', null, 'gif')).toBe('anim.gif');
    expect(proposedMoviePath('anim.nfl', 'C:\\out', 'gif')).toBe('C:\\out\\anim.gif');
    expect(proposedMoviePath('anim.nfl', null)).toBe('anim.swf');
  });
});

describe('nomes', () => {
  it('swfFileNameOf/htmlFileNameOf seguem o documento até serem editados', () => {
    expect(docBaseName('anim.nfl')).toBe('anim');
    expect(docBaseName('Untitled-3')).toBe('Untitled-3');
    // O .flu é o documento do Flush; publica anim.swf, não anim.flu.swf.
    expect(docBaseName('anim.flu')).toBe('anim');
    expect(swfFileNameOf(FACTORY_PUBLISH, 'anim.FLU')).toBe('anim.swf');
    expect(swfFileNameOf(FACTORY_PUBLISH, 'anim.nfl')).toBe('anim.swf');
    expect(htmlFileNameOf(FACTORY_PUBLISH, 'anim.fla')).toBe('anim.html');
    expect(swfFileNameOf({ ...FACTORY_PUBLISH, swfFileName: 'x.swf' }, 'anim.nfl')).toBe('x.swf');
    expect(htmlFileNameOf({ ...FACTORY_PUBLISH, htmlFileName: 'p.html' }, 'anim.nfl')).toBe('p.html');
  });
  it('rememberMovieTarget grava a pasta e o tipo, mantém o formato do Export Image e devolve o mesmo objeto sem mudança', () => {
    const p = { ...FACTORY_EXPORT_PREFS, format: 'jpeg' as const };
    const q = rememberMovieTarget(p, 'swf', 'C:\\out');
    expect(q.dir).toBe('C:\\out');
    expect(q.format).toBe('jpeg');
    expect(q.movie).toBe('swf');
    expect(rememberMovieTarget(q, 'swf', 'C:\\out')).toBe(q);
    const g = rememberMovieTarget(q, 'gif', 'C:\\out');
    expect(g.movie).toBe('gif');
    expect(g.format).toBe('jpeg');
  });
});

describe('setPublishSettings', () => {
  it('fábrica tira a chave; mesmo objeto sem mudança', () => {
    const doc = createDocument('x');
    expect(setPublishSettings(doc, FACTORY_PUBLISH)).toBe(doc);
    const changed = setPublishSettings(doc, noCompress);
    expect(changed.publish).toEqual(noCompress);
    expect(setPublishSettings(changed, noCompress)).toBe(changed);
    const back = setPublishSettings(changed, FACTORY_PUBLISH);
    expect('publish' in back).toBe(false);
    expect(publishSettingsOf(back)).toBe(FACTORY_PUBLISH);
  });
  it('keepPublishSettings: o documento restaurado fica com as Publish Settings de agora (o Ctrl+Z não as desfaz)', () => {
    const base = createDocument('x');
    const present = setPublishSettings(base, noCompress);
    expect(publishSettingsOf(keepPublishSettings(present, base))).toEqual(noCompress);
    expect(keepPublishSettings(base, present).publish).toBeUndefined();
  });
});

describe('.nfl', () => {
  it('publishSettingsToJson só com o que difere; readPublishSettings ida e volta e erro com o campo', () => {
    expect(publishSettingsToJson(FACTORY_PUBLISH)).toBeNull();
    expect(publishSettingsToJson(noCompress)).toEqual({ compress: false });
    const s: PublishSettings = { ...FACTORY_PUBLISH, html: false, player: 8, swfFileName: 'a.swf', htmlWidth: 300, dimensions: 'pixels' };
    expect(readPublishSettings(publishSettingsToJson(s))).toEqual(s);
    expect(readPublishSettings(undefined)).toBe(FACTORY_PUBLISH);
    expect(readPublishSettings({ player: 3 })).toEqual({ error: 'publishSettings.player is not one of the known values' });
    expect(readPublishSettings({ compress: 1 })).toHaveProperty('error');
    expect(readPublishSettings({ scriptTimeLimit: 0 })).toHaveProperty('error');
    expect(readPublishSettings({ campoDeUmFuturo: 1 })).toBe(FACTORY_PUBLISH);
    expect(readPublishSettings(5)).toHaveProperty('error');
  });
  it('as Publish Settings vão no .nfl só com o que difere da fábrica e voltam iguais; arquivo sem elas abre com a fábrica; campo inválido é arquivo danificado', () => {
    const doc = createDocument('x');
    expect(serializeDocument(doc)).not.toContain('publishSettings');
    const s: PublishSettings = { ...FACTORY_PUBLISH, compress: false, scale: 'noborder' };
    const text = serializeDocument(setPublishSettings(doc, s));
    expect(JSON.parse(text).publishSettings).toEqual({ compress: false, scale: 'noborder' });
    const back = parseDocument(text, 'x');
    expect(back.ok && publishSettingsOf(back.doc)).toEqual(s);
    const old = parseDocument(serializeDocument(doc), 'x');
    expect(old.ok && old.doc.publish).toBeUndefined();
    const broken = JSON.parse(text);
    broken.publishSettings.scale = 'zoom';
    const r = parseDocument(JSON.stringify(broken), 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toContain('publishSettings.scale');
  });
});

describe('testScenePath', () => {
  it('testScenePath: <doc>_<cena>.swf na pasta do arquivo, nunca salvo na pasta temporária', () => {
    const saved = { path: 'D:\\x\\Docs\\doc-src.nfl', name: 'doc-src.nfl', dirty: false };
    const untitled = { path: null, name: 'Untitled-13', dirty: false };
    expect(testScenePath(saved, 'Scene 2', 'C:\\Temp')).toBe('D:\\x\\Docs\\doc-src_Scene 2.swf');
    expect(testScenePath(saved, 'Blink', 'C:\\Temp')).toBe('D:\\x\\Docs\\doc-src_Blink.swf');
    expect(testScenePath(untitled, 'Scene 1', 'C:\\Temp')).toBe('C:\\Temp\\Untitled-13_Scene 1.swf');
    // Não segue o "o original file" das Publish Settings: o nome é sempre este.
    expect(testScenePath(saved, 'Scene 1', '/tmp')).toBe('D:\\x\\Docs\\doc-src_Scene 1.swf');
  });
});


describe('chaves do publishSettings', () => {
  const docWith = (publish: object) => {
    const text = serializeDocument(createDocument('a.nfl'));
    const root = JSON.parse(text);
    return JSON.stringify({ ...root, publishSettings: publish });
  };

  it('publishSettings grava e lê swf e swfFileName; chave desconhecida é ignorada', () => {
    const doc = setPublishSettings(createDocument('a.nfl'), { ...FACTORY_PUBLISH, swf: false, swfFileName: 'filme.swf' });
    const written = JSON.parse(serializeDocument(doc)).publishSettings;
    expect(written).toMatchObject({ swf: false, swfFileName: 'filme.swf' });
    const again = parseDocument(serializeDocument(doc), 'a.nfl');
    expect(again.ok && again.doc.publish).toMatchObject({ swf: false, swfFileName: 'filme.swf' });
    // chave de um programa mais novo (ou de antes): ignorada, sem erro
    const other = parseDocument(docWith({ outra: 'sim', swfFileName: 'novo.swf' }), 'a.nfl');
    expect(other.ok && other.doc.publish).toMatchObject({ swf: FACTORY_PUBLISH.swf, swfFileName: 'novo.swf' });
    expect(readPublishSettings({ outra: 'sim' })).toEqual(FACTORY_PUBLISH);
    expect(readPublishSettings({ swf: 'sim' })).toEqual({ error: 'publishSettings.swf must be true or false' });
    expect(readPublishSettings({ swfFileName: '' })).toEqual({ error: 'publishSettings.swfFileName must be a file name or null' });
  });
});

import { PUBLISH_BODY_HEIGHT as BODY_0214, publishSectionLayout as layout0214 } from './publish';

describe('publishSectionLayout', () => {
  it('publishSectionLayout: nada escondido = posições de hoje e corpo 145; as três escondidas = Player, um separador em 109, Profile em 118, corpo 55', () => {
    const today = layout0214(new Set());
    expect(BODY_0214).toBe(145);
    expect(today.bodyHeight).toBe(145);
    expect(today.rows).toEqual([{ row: 'player', dy: 0 }, { row: 'script', dy: 0 }, { row: 'class', dy: 0 }, { row: 'profile', dy: 0 }, { row: 'air', dy: 0 }]);
    expect(today.seps).toEqual([{ id: 'props.sep1', top: 136 }, { id: 'props.sep2', top: 167 }, { id: 'props.sep3', top: 196 }]);

    const all = layout0214(new Set(['doc.script', 'doc.class', 'doc.air']));
    expect(all.rows).toEqual([{ row: 'player', dy: 0 }, { row: 'profile', dy: -58 }]);
    expect(176 - 58).toBe(118);
    expect(173 - 58).toBe(115);
    expect(all.seps).toEqual([{ id: 'props.sep2', top: 109 }]);
    expect(all.bodyHeight).toBe(55);
    expect(228 + all.bodyHeight - 145).toBe(138);

    // Só uma escondida: Script sobe 27; Class, 31 (sep1 some, sep2 sobe 31); AIR, 32 (sep3 some).
    const noScript = layout0214(new Set(['doc.script']));
    expect(noScript.rows.map((r) => r.row)).toEqual(['player', 'class', 'profile', 'air']);
    expect(noScript.rows[1]).toEqual({ row: 'class', dy: -27 });
    expect(noScript.seps[0]).toEqual({ id: 'props.sep1', top: 109 });
    const noClass = layout0214(new Set(['doc.class']));
    expect(noClass.seps.map((s) => s.id)).toEqual(['props.sep2', 'props.sep3']);
    expect(noClass.seps[0]!.top).toBe(136);
    expect(noClass.bodyHeight).toBe(114);
    const noAir = layout0214(new Set(['doc.air']));
    expect(noAir.seps.map((s) => s.id)).toEqual(['props.sep1', 'props.sep2']);
    expect(noAir.bodyHeight).toBe(113);
  });
});

// ---- o Player e o Script da janela com o indisponível escondido, e a versão que fica no documento ----
import { deflateSync } from 'node:zlib';
import { FACTORY_DOCUMENT_DEFAULTS } from './document';
import { importFla } from './fla/import';
import { unsavedSettings } from './fla/write/omissions';
import { writeFla } from './fla/write/writeFla';
import { stillDocument } from './htmlCanvas/htmlScenario';
import { newDocumentFrom } from './newDocument';
import { PLAYER_LIST, PROFILE_BUTTONS, publishDialogView } from './publish';
import { encodeSwf } from './swfWriter';
import { fakeEnvironment, sampleField } from './text/fixtures';
import { textPanelView } from './text/textPanel';
import { NOTHING_UNAVAILABLE, UNAVAILABLE } from './unavailable';

describe('publishDialogView', () => {
  it('publishDialogView: com o indisponível escondido o Player só tem Flush 6 a 10, sem Script nem botões de perfil; sem nada escondido a lista inteira com os que não gravam desabilitados, o Script desabilitado e os cinco botões; cada linha vale sozinha', () => {
    const hidden = publishDialogView(UNAVAILABLE.rows);
    expect(hidden.players.map((p) => p.label)).toEqual(['Flush 6', 'Flush 7', 'Flush 8', 'Flush 9', 'Flush 10']);
    expect(hidden.players.every((p) => p.value !== null)).toBe(true);
    expect(hidden.script).toBe('hidden');
    expect(hidden.profileButtons).toEqual([]);

    const shown = publishDialogView(NOTHING_UNAVAILABLE.rows);
    expect(shown.players).toBe(PLAYER_LIST);
    expect(shown.players).toHaveLength(17);
    expect(shown.players.filter((p) => p.value === null)).toHaveLength(12);
    expect(shown.script).toBe('disabled');
    expect(shown.profileButtons).toEqual(['importExport', 'new', 'duplicate', 'properties', 'delete']);
    expect(PROFILE_BUTTONS.map((b) => [b.id, b.title])).toEqual([
      ['importExport', 'Import/Export Profile'],
      ['new', 'New Profile'],
      ['duplicate', 'Duplicate Profile'],
      ['properties', 'Profile Properties'],
      ['delete', 'Delete Profile'],
    ]);

    // Cada linha escondida age só nela: a lista filtrada é sublista de PLAYER_LIST na mesma ordem.
    const onlyPlayers = publishDialogView(new Set(['publish.disabledPlayers']));
    expect(onlyPlayers.players).toEqual(PLAYER_LIST.filter((p) => p.value !== null));
    expect(onlyPlayers.script).toBe('disabled');
    expect(onlyPlayers.profileButtons).toHaveLength(5);
    const onlyScript = publishDialogView(new Set(['publish.script']));
    expect(onlyScript.players).toBe(PLAYER_LIST);
    expect(onlyScript.script).toBe('hidden');
    expect(onlyScript.profileButtons).toHaveLength(5);
    const onlyProfile = publishDialogView(new Set(['publish.profileButtons']));
    expect(onlyProfile.players).toBe(PLAYER_LIST);
    expect(onlyProfile.script).toBe('disabled');
    expect(onlyProfile.profileButtons).toEqual([]);
    // As linhas de outros painéis não mexem na janela.
    expect(publishDialogView(new Set(['doc.script', 'doc.air'])).players).toBe(PLAYER_LIST);
  });

  it('o item Flush 8 vale 8: o .nfl grava player 8, o SWF sai com a versão 8 no cabeçalho e o .fla segue sem o Player, como antes', () => {
    const item = publishDialogView(UNAVAILABLE.rows).players.find((p) => p.label === 'Flush 8')!;
    expect(item.value).toBe(8);
    const doc = setPublishSettings(createDocument('x'), { ...FACTORY_PUBLISH, player: item.value! });
    expect(JSON.parse(serializeDocument(doc)).publishSettings).toEqual({ player: 8 });
    const back = parseDocument(serializeDocument(doc), 'x');
    expect(back.ok && publishSettingsOf(back.doc).player).toBe(8);
    expect(encodeSwf(stillDocument(3), publishSettingsOf(doc), deflateSync)[3]).toBe(8);
    expect(unsavedSettings(doc)).toContain('publishSettings');
    const fla = importFla(writeFla(doc), 'x.fla');
    expect(fla.ok && publishSettingsOf(fla.doc).player).toBe(10);
  });

  it('todo Player que o documento pode guardar está na lista com o indisponível escondido; versão de fora (4) é arquivo danificado', () => {
    const listed = publishDialogView(UNAVAILABLE.rows).players.map((p) => p.value);
    for (let v = 1; v <= 12; v++) {
      const r = readPublishSettings({ player: v });
      if ('error' in r) expect(listed, `player ${v}`).not.toContain(v);
      else expect(listed, `player ${v}`).toContain(r.player);
    }
    expect(readPublishSettings({ player: 4 })).toEqual({ error: 'publishSettings.player is not one of the known values' });
    const broken = JSON.parse(serializeDocument(createDocument('x')));
    broken.publishSettings = { player: 4 };
    const r = parseDocument(JSON.stringify(broken), 'x');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toContain('publishSettings.player');
  });

  it('o ActionScript escondido continua no documento: AS 2.0 volta igual do .nfl e do .fla e é o valor que o Var lê', () => {
    const doc = newDocumentFrom({ kind: 'general', script: 2 }, 'x', FACTORY_DOCUMENT_DEFAULTS);
    expect(publishSettingsOf(doc).script).toBe(2);
    expect(publishDialogView(UNAVAILABLE.rows).script).toBe('hidden');
    const nfl = parseDocument(serializeDocument(doc), 'x');
    expect(nfl.ok && publishSettingsOf(nfl.doc).script).toBe(2);
    const fla = importFla(writeFla(doc), 'x.fla');
    expect(fla.ok && publishSettingsOf(fla.doc).script).toBe(2);
    // O Var só vale com AS 1.0 ou 2.0: o valor escondido é o que a regra lê.
    const dynamic = sampleField({ textType: 'dynamic', variableName: 'v' });
    const env = fakeEnvironment();
    const var2 = textPanelView({ kind: 'fields', fields: [dynamic] }, [], env, publishSettingsOf(doc).script);
    expect(var2.options?.variable).toEqual({ value: 'v', enabled: true });
    const var3 = textPanelView({ kind: 'fields', fields: [dynamic] }, [], env, FACTORY_PUBLISH.script);
    expect(var3.options?.variable).toEqual({ value: '', enabled: false });
  });
});

describe('escolhas de som', () => {
  const chosen = { ...FACTORY_PUBLISH, audioStream: { ...FACTORY_PUBLISH.audioStream, kind: 'raw' as const, mono: false }, audioEvent: { ...FACTORY_PUBLISH.audioEvent, kbps: 64, mono: false }, overrideSounds: true };

  it('as escolhas de som vão e voltam no .nfl', () => {
    const doc = setPublishSettings(createDocument(), chosen);
    const back = parseDocument(serializeDocument(doc), 'x');
    expect(back.ok && publishSettingsOf(back.doc)).toEqual(chosen);
    expect(publishSettingsToJson(chosen)).toEqual({ audioStream: chosen.audioStream, audioEvent: chosen.audioEvent, overrideSounds: true });
  });

  it('OK sem mudança devolve o mesmo documento', () => {
    const doc = createDocument();
    // Um campo que a compressão escolhida não usa não conta como mudança.
    expect(setPublishSettings(doc, { ...FACTORY_PUBLISH, audioEvent: { ...FACTORY_PUBLISH.audioEvent, rate: 0 } })).toBe(doc);
    const saved = setPublishSettings(doc, chosen);
    expect(setPublishSettings(saved, { ...chosen, audioStream: { ...chosen.audioStream } })).toBe(saved);
  });
});

describe('o Export Movie de uma apresentação', () => {
  it('os tipos não têm swf, o proposto é o primeiro disponível e o .swf digitado dá o aviso', () => {
    expect(movieFormatsFor(true, ['mp4', 'webm'])).toEqual(['mp4', 'webm', 'gif']);
    expect(movieFormatsFor(true, [])).toEqual(['gif']);
    expect(movieFormatsFor(false, ['webm'])).toEqual(['swf', 'webm', 'gif']);
    expect(proposedMovieFormat('swf', ['mp4', 'webm', 'gif'])).toBe('mp4');
    expect(proposedMovieFormat('gif', ['mp4', 'gif'])).toBe('gif');
    expect(proposedMovieFormat('mp4', ['gif'])).toBe('gif');
    expect(exportMovieFilters('swf', ['webm', 'gif']).map((f) => f.extensions[0])).toEqual(['webm', 'gif']);
    expect(slidesSwfAlert('/a/b.SWF')).toContain('Export HTML Canvas');
    expect(slidesSwfAlert('/a/b.mp4')).toBeNull();
  });
});
