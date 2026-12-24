import { useContext, useEffect, useRef, useState, type ReactElement } from 'react';
import {
  DIMENSIONS_LIST,
  FORMAT_ROWS,
  H_ALIGN_LIST,
  HTML_ALIGN_LIST,
  HW_ACCEL_LIST,
  LOCAL_SECURITY_LIST,
  PROFILE_BUTTONS,
  QUALITY_LIST,
  SCALE_LIST,
  SCRIPT_LIST,
  TEMPLATE_LIST,
  V_ALIGN_LIST,
  WINDOW_MODE_LIST,
  docBaseName,
  htmlFileNameOf,
  swfFileNameOf,
  parsePublishInteger,
  publishDialogView,
  publishFileName,
  publishTabs,
  PUBLISH_TAB_LABELS,
  type ListItem,
  type ProfileButtonId,
  type PublishSettings,
} from '../../core/publish';
import { publishSoundText, type PublishSoundUse } from '../../core/publishSound';
import { SoundSettingsDialog } from './SoundSettingsDialog';
import { Icon } from '../icons';
import type { PublishSettingsRequest, SettingsTab } from '../publishActions';
import { UnavailableContext } from '../unavailableContext';

const PROFILE_ICONS: Readonly<Record<ProfileButtonId, ReactElement>> = {
  importExport: Icon.profileImportExport,
  new: Icon.profileNew,
  duplicate: Icon.profileDuplicate,
  properties: Icon.profileProperties,
  delete: Icon.profileDelete,
};


/**
 * A janela Publish Settings: abas Formats, o original e HTML com os valores de um documento novo do original (core/publish.ts). O componente só repassa o que
 * se digita e o que se escolhe; as contas (abas visíveis, faixas, nomes) são do core. Enter = OK, Esc = Cancel; modal dentro da janela, como o Export PNG.
 */
export function PublishSettingsDialog({ request, suspended = false }: { request: PublishSettingsRequest; suspended?: boolean }) {
  // O que a caixa "Hide features unavailable" esconde aqui (os players que não gravam, o Script e os botões de perfil) é do core.
  const view = publishDialogView(useContext(UnavailableContext).rows);
  const [s, setS] = useState<PublishSettings>(request.initial);
  const tabs = publishTabs(s);
  const [tab, setTab] = useState<SettingsTab>(tabs.includes(request.tab) ? request.tab : 'formats');
  const shownTab = tabs.includes(tab) ? tab : 'formats';
  // Os campos de texto guardam o que se digita; o valor que vale entra ao sair do campo.
  const [text, setText] = useState<Record<string, string>>({});
  const closed = useRef(false);
  const latest = useRef({ s, tab: shownTab });
  latest.current = { s, tab: shownTab };
  // A Sound Settings aberta por cima (Audio stream ou Audio event).
  const [soundFor, setSoundFor] = useState<PublishSoundUse | null>(null);
  // Com a File Info ou a Sound Settings aberta por cima o teclado é dela (a janela de baixo ignora Enter e Esc).
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended || soundFor !== null;

  const answer = (kind: 'ok' | 'publish' | 'cancel') => {
    if (closed.current) return;
    const { s: settings, tab: current } = latest.current;
    if (kind === 'cancel') {
      closed.current = true;
      request.answer({ kind: 'cancel', tab: current });
    } else {
      if (kind === 'ok') closed.current = true;
      request.answer({ kind, settings, tab: current });
    }
  };

  useEffect(() => {
    // A janela pode abrir durante o keydown que a pediu: só vale tecla posterior à abertura.
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      if (e.timeStamp < openedAt || suspendedRef.current) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        answer('cancel');
      } else if (e.key === 'Enter' && !e.repeat) {
        e.preventDefault();
        const target = e.target as HTMLElement | null;
        if (target instanceof HTMLButtonElement) target.click();
        else answer('ok');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const set = <K extends keyof PublishSettings>(key: K, value: PublishSettings[K]) => setS((cur) => ({ ...cur, [key]: value }));
  const check = (name: keyof PublishSettings, label: string, disabled = false) => (
    <label className={`exp-check${disabled ? ' pub-off' : ''}`}>
      <input type="checkbox" data-field={name} checked={s[name] as boolean} disabled={disabled} onChange={(e) => set(name, e.target.checked as never)} />
      {label}
    </label>
  );
  const inert = (label: string) => (
    <label className="exp-check pub-off">
      <input type="checkbox" disabled checked={false} readOnly />
      {label}
    </label>
  );
  /** Lista com índice: o item sem valor fica visível e desabilitado. */
  const list = <T extends string | number | boolean>(name: keyof PublishSettings, items: readonly ListItem<T>[], current: T, onPick: (v: T) => void, disabled = false) => (
    <select className="exp-select" data-field={name} value={items.findIndex((i) => i.value === current)} disabled={disabled} onChange={(e) => onPick(items[Number(e.target.value)]!.value as T)}>
      {items.map((it, i) => (
        <option key={it.label} value={i} disabled={it.value === null}>{it.label}</option>
      ))}
    </select>
  );
  /** Campo inteiro: o texto fica enquanto se digita e o valor que vale (faixa e texto inválido pelo core) entra ao sair do campo. */
  const integer = (name: 'jpegQuality' | 'scriptTimeLimit', min: number, max: number) => (
    <input
      type="text"
      className="exp-field"
      data-field={name}
      value={text[name] ?? String(s[name])}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => setText((t) => ({ ...t, [name]: e.target.value }))}
      onBlur={(e) => {
        set(name, parsePublishInteger(e.target.value, min, max, s[name]));
        setText(({ [name]: _gone, ...rest }) => rest);
      }}
      onFocus={(e) => e.currentTarget.select()}
    />
  );
  const size = (name: 'htmlWidth' | 'htmlHeight', docValue: number) => {
    const shown = s[name] ?? docValue;
    return (
      <input
        type="text"
        className="exp-field"
        data-field={name}
        disabled={s.dimensions === 'match'}
        value={text[name] ?? String(shown)}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setText((t) => ({ ...t, [name]: e.target.value }))}
        onBlur={(e) => {
          set(name, parsePublishInteger(e.target.value, 1, 65535, shown));
          setText(({ [name]: _gone, ...rest }) => rest);
        }}
        onFocus={(e) => e.currentTarget.select()}
      />
    );
  };
  const fileName = (name: 'swfFileName' | 'htmlFileName', shown: string) => (
    <input
      type="text"
      className="exp-field pub-name"
      data-field={name}
      value={text[name] ?? shown}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => setText((t) => ({ ...t, [name]: e.target.value }))}
      onBlur={(e) => {
        set(name, publishFileName(e.target.value));
        setText(({ [name]: _gone, ...rest }) => rest);
      }}
    />
  );
  const switchDimensions = (d: PublishSettings['dimensions']) => setS((cur) => ({ ...cur, dimensions: d, htmlWidth: d === 'match' ? null : (cur.htmlWidth ?? request.docSize.width), htmlHeight: d === 'match' ? null : (cur.htmlHeight ?? request.docSize.height) }));

  /** A linha de um dos sons do filme: o resumo da escolha e o Set... */
  const sound = (use: PublishSoundUse) => {
    const name = use === 'stream' ? 'audioStream' : 'audioEvent';
    return (
      <>
        <span className="exp-label">{use === 'stream' ? 'Audio stream:' : 'Audio event:'}</span>
        <div className="exp-row">
          <span data-field={name}>{publishSoundText(use, s[name])}</span>
          <button type="button" className="modal-button" data-field={`${name}Set`} onClick={() => setSoundFor(use)}>
            Set...
          </button>
        </div>
      </>
    );
  };
  const soundKey = soundFor === 'stream' ? 'audioStream' : 'audioEvent';

  return (
    <div className="modal-backdrop">
      <div className="modal pub-dialog" role="dialog" aria-modal="true" data-dialog="publish-settings">
        <p className="modal-title">Publish Settings</p>
        <div className="pub-profile">
          <span>Current profile:</span>
          <select className="exp-select" data-field="profile" value="Default" onChange={() => undefined}>
            <option>Default</option>
          </select>
          {view.profileButtons.map((id) => {
            const { title } = PROFILE_BUTTONS.find((b) => b.id === id)!;
            return (
              <button key={id} type="button" className="modal-button pub-profile-button" data-profile-button={id} title={title} aria-label={title} disabled>
                {PROFILE_ICONS[id]}
              </button>
            );
          })}
        </div>
        <div className="pub-tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t} type="button" role="tab" data-tab={t} aria-selected={t === shownTab} className={`pub-tab${t === shownTab ? ' active' : ''}`} onClick={() => setTab(t)}>
              {PUBLISH_TAB_LABELS[t]}
            </button>
          ))}
        </div>
        <div className="pub-page" data-page={shownTab}>
          {shownTab === 'formats' && (
            <div className="pub-formats">
              <span className="pub-section">Type:</span>
              <span className="pub-section">File:</span>
              {FORMAT_ROWS.map((row) => {
                const active = row.id === 'swf' || row.id === 'html';
                const name = row.id === 'swf' ? swfFileNameOf(s, request.docName) : row.id === 'html' ? htmlFileNameOf(s, request.docName) : `${docBaseName(request.docName)}.${row.ext}`;
                return [
                  active ? check(row.id as 'swf' | 'html', row.label) : <span key={row.id}>{inert(row.label)}</span>,
                  active ? <span key={`${row.id}-n`}>{fileName(row.id === 'swf' ? 'swfFileName' : 'htmlFileName', name)}</span> : <input key={`${row.id}-n`} type="text" className="exp-field pub-name" value={name} disabled readOnly />,
                ];
              })}
              <span />
              <button type="button" className="modal-button" data-answer="defaultNames" onClick={() => { setS((cur) => ({ ...cur, swfFileName: null, htmlFileName: null })); setText({}); }}>
                Use Default Names
              </button>
            </div>
          )}
          {shownTab === 'swf' && (
            <div className="exp-grid pub-grid">
              <span className="exp-label">Player:</span>
              {list('player', view.players, s.player, (v) => set('player', v))}
              {view.script === 'disabled' && (
                <>
                  <span className="exp-label">Script:</span>
                  {list('script', SCRIPT_LIST, s.script, () => undefined, true)}
                </>
              )}
              <span className="exp-label">JPEG quality:</span>
              <div className="exp-row">{integer('jpegQuality', 0, 100)}</div>
              <span />
              {check('jpegDeblocking', 'Enable JPEG deblocking')}
              {sound('stream')}
              {sound('event')}
              <span />
              {check('overrideSounds', 'Override sound settings')}
              <span />
              {inert('Export device sounds')}
              <span />
              {check('compress', 'Compress movie')}
              <span />
              {check('includeHiddenLayers', 'Include hidden layers')}
              <span />
              <div className="exp-row">
                {check('includeXmp', 'Include XMP metadata')}
                <button type="button" className="modal-button pub-fileinfo" data-field="fileInfo" onClick={request.fileInfo}>
                  File Info...
                </button>
              </div>
              <span />
              {inert('Export SWC')}
              <span className="exp-label">Trace and debug:</span>
              {inert('Generate size report')}
              <span />
              {check('protect', 'Protect from import')}
              <span />
              {inert('Omit trace actions')}
              <span />
              {inert('Permit debugging')}
              <span className="exp-label">Local playback security:</span>
              {list('networkOnly', LOCAL_SECURITY_LIST, s.networkOnly, (v) => set('networkOnly', v))}
              <span className="exp-label">Hardware Acceleration:</span>
              {list('hardwareAcceleration', HW_ACCEL_LIST, s.hardwareAcceleration, (v) => set('hardwareAcceleration', v))}
              <span className="exp-label">Script time limit:</span>
              <div className="exp-row">{integer('scriptTimeLimit', 1, 65535)}<span>seconds</span></div>
            </div>
          )}
          {shownTab === 'html' && (
            <div className="exp-grid pub-grid">
              <span className="exp-label">Template:</span>
              {list('swf', TEMPLATE_LIST, 'swfOnly' as never, () => undefined)}
              <span className="exp-label">Dimensions:</span>
              {list('dimensions', DIMENSIONS_LIST, s.dimensions, switchDimensions)}
              <span className="exp-label">Width:</span>
              <div className="exp-row">{size('htmlWidth', request.docSize.width)}<span>X</span>{size('htmlHeight', request.docSize.height)}<span>{s.dimensions === 'percent' ? 'percent' : 'pixels'}</span></div>
              <span className="exp-label">Playback:</span>
              <div className="exp-checks">
                {check('paused', 'Paused at start')}
                {check('loop', 'Loop')}
                {check('displayMenu', 'Display menu')}
                {check('deviceFont', 'Device font')}
              </div>
              <span className="exp-label">Quality:</span>
              {list('quality', QUALITY_LIST, s.quality, (v) => set('quality', v))}
              <span className="exp-label">Window Mode:</span>
              {list('windowMode', WINDOW_MODE_LIST, s.windowMode, (v) => set('windowMode', v))}
              <span className="exp-label">HTML alignment:</span>
              {list('htmlAlign', HTML_ALIGN_LIST, s.htmlAlign, (v) => set('htmlAlign', v))}
              <span className="exp-label">Scale:</span>
              {list('scale', SCALE_LIST, s.scale, (v) => set('scale', v))}
              <span className="exp-label">SWF alignment:</span>
              <div className="exp-row">
                {list('hAlign', H_ALIGN_LIST, s.hAlign, (v) => set('hAlign', v))}
                {list('vAlign', V_ALIGN_LIST, s.vAlign, (v) => set('vAlign', v))}
              </div>
              <span />
              {check('showWarnings', 'Show warning messages')}
            </div>
          )}
        </div>
        <div className="modal-buttons exp-buttons">
          <button type="button" className="modal-button" data-answer="publish" onClick={() => answer('publish')}>Publish</button>
          <button type="button" className="modal-button default" data-answer="ok" onClick={() => answer('ok')}>OK</button>
          <button type="button" className="modal-button" data-answer="cancel" onClick={() => answer('cancel')}>Cancel</button>
        </div>
      </div>
      {soundFor && (
        <SoundSettingsDialog
          use={soundFor}
          initial={s[soundKey]}
          ok={(chosen) => {
            set(soundKey, chosen);
            setSoundFor(null);
          }}
          cancel={() => setSoundFor(null)}
        />
      )}
    </div>
  );
}
