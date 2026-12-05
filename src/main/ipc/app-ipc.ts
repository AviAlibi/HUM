import { ipcMain } from 'electron';
import { audioEventSchema, commandSchema } from '@shared/contracts';
import { controller, observe, report } from '@main/desktop/desktop-runtime';
import { isRoleSender, isUiSender } from './ipc-guards';

/** State, command and audio-engine channels. */
export function registerAppIpc(): void {
  ipcMain.handle('app:state', (event) => {
    if (!isUiSender(event.sender)) throw new Error('Untrusted state request.');
    return controller().snapshot();
  });
  ipcMain.handle('app:command', (event, input: unknown) => {
    if (!isUiSender(event.sender))
      throw new Error('Untrusted command request.');
    const parsed = commandSchema.safeParse(input);
    if (!parsed.success) {
      report(new Error('Invalid application command.'));
      throw new Error('Invalid application command.');
    }
    return controller().dispatch(parsed.data);
  });
  ipcMain.on('audio:event', (event, input: unknown) => {
    if (!isRoleSender(event.sender, 'audio')) return;
    const parsed = audioEventSchema.safeParse(input);
    if (!parsed.success) {
      report(new Error('Invalid audio engine event.'));
      return;
    }
    observe(controller().audioEvent(parsed.data));
  });
}
