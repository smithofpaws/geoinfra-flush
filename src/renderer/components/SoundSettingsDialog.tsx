import { useEffect, useRef, useState } from 'react';
import type { SoundCompression } from '../../core/document';
import { SOUND_SETTINGS_LAYOUT, soundSettingsParts } from '../../core/mediaDialogLayout';
import { publishSoundControls, type PublishSound, type PublishSoundUse } from '../../core/publishSound';
import { MediaFrame, partProps, SoundOptionFields, useMediaDialog } from './MediaDialogs';

/**
 * A janela Sound Settings do Audio stream ou do Audio event: a compressão e os controles dela, em caixas fixas. O rascunho guarda os valores das outras
 * compressões enquanto a janela está aberta. OK devolve a escolha à Publish Settings; Enter é OK e Esc é Cancel, sem chegar à janela de baixo.
 */
export function SoundSettingsDialog({ use, initial, ok, cancel }: { use: PublishSoundUse; initial: PublishSound; ok: (s: PublishSound) => void; cancel: () => void }) {
  const [draft, setDraft] = useState(initial);
  const latest = useRef(draft);
  latest.current = draft;
  useMediaDialog(() => ok(latest.current), cancel);
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);
  const L = SOUND_SETTINGS_LAYOUT;
  const controls = publishSoundControls(use, draft);
  const shown = soundSettingsParts(controls);
  const forced = controls.convert === 'forced';
  const set = (patch: Partial<PublishSound>) => setDraft((d) => ({ ...d, ...patch }));
  return (
    <div className="modal-backdrop">
      <MediaFrame layout={L} name="sound-settings">
        <span {...partProps(L, 'compressionLabel')}>Compression:</span>
        <select {...partProps(L, 'compression')} ref={first} aria-label="Compression" data-field="compression" value={draft.kind} onChange={(e) => set({ kind: e.target.value as PublishSound['kind'] })}>
          <option value="disable">Disable</option>
          <option value="adpcm">ADPCM</option>
          <option value="mp3">MP3</option>
          <option value="raw">Raw</option>
          <option value="speech">Speech</option>
        </select>
        {shown.has('use8k') && (
          <label {...partProps(L, 'use8k')}><input type="checkbox" data-field="use8k" checked={draft.use8k} onChange={(e) => set({ use8k: e.target.checked })} /> Use 8kHz sample rate</label>
        )}
        {/* Os campos são os da Sound Properties; a escolha daqui não tem Default nem Use imported. */}
        <SoundOptionFields layout={L} shown={shown} c={{ ...draft, useImportedMp3: false } as SoundCompression} set={set as (patch: Partial<SoundCompression>) => void} forced={forced} convertChecked={forced || draft.mono} />
        <button {...partProps(L, 'ok', 'modal-button default')} data-answer="ok" onClick={() => ok(draft)}>OK</button>
        <button {...partProps(L, 'cancel', 'modal-button')} data-answer="cancel" onClick={cancel}>Cancel</button>
      </MediaFrame>
    </div>
  );
}
