// A pasta de dados da execução do Flush. Só Node (sem Electron), para o Vitest testar com disco de verdade.
import { join } from 'node:path';
import { USER_DATA_FOLDER } from '../core/packaging';

export interface UserDataEnv {
  /** process.env.FLUSH_USER_DATA (vazio = ausente). */
  readonly override: string | undefined;
  /** batchMode() do main: screenshot sem ações, compare, layout, swf-check, sonda. */
  readonly batch: boolean;
  /** app.getPath('appData') */
  readonly appData: string;
  /** app.getPath('temp') */
  readonly temp: string;
}

/** A pasta descartável dos lotes: eles não leem nem gravam preferência, e a pasta de verdade só existe depois de uma partida do usuário. */
export const BATCH_USER_DATA_FOLDER = 'flush-batch';

/** A pasta da execução: override → ele; lote → <temp>/flush-batch; normal → <appData>/flush. */
export function userDataDir(env: UserDataEnv): string {
  if (env.override) return env.override;
  if (env.batch) return join(env.temp, BATCH_USER_DATA_FOLDER);
  return join(env.appData, USER_DATA_FOLDER);
}
