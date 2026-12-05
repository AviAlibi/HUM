import { ipcMain } from 'electron';
import {
  metadataSuggestionQuerySchema,
  onlineSongQuerySchema,
  type MetadataSuggestionResult,
  type OnlineSongSearchResult,
} from '@shared/contracts';
import { controller, runtime } from '@main/desktop/desktop-runtime';
import { cancellableLookup, isRoleSender } from './ipc-guards';

/** Online metadata suggestions and song search, cancelled when superseded. */
export function registerOnlineIpc(): void {
  ipcMain.handle(
    'app:metadata-suggestions',
    async (event, input: unknown): Promise<MetadataSuggestionResult> => {
      if (!isRoleSender(event.sender, 'library'))
        throw new Error('Untrusted metadata suggestion request.');
      const query = metadataSuggestionQuerySchema.parse(input);
      return cancellableLookup(
        (abort) => {
          const previous = runtime.suggestionAbort;
          runtime.suggestionAbort = abort;
          return previous;
        },
        (abort) => {
          if (runtime.suggestionAbort === abort) runtime.suggestionAbort = null;
        },
        (signal) => controller().suggestMetadata(query, signal),
      );
    },
  );
  ipcMain.handle(
    'app:online-song-search',
    async (event, input: unknown): Promise<OnlineSongSearchResult> => {
      if (!isRoleSender(event.sender, 'library', 'search'))
        throw new Error('Untrusted online song search request.');
      const query = onlineSongQuerySchema.parse(input);
      const senderId = event.sender.id;
      return cancellableLookup(
        (abort) => {
          const previous = runtime.onlineSearches.get(senderId);
          runtime.onlineSearches.set(senderId, abort);
          return previous;
        },
        (abort) => {
          if (runtime.onlineSearches.get(senderId) === abort)
            runtime.onlineSearches.delete(senderId);
        },
        (signal) => controller().searchOnlineSongs(query, signal),
      );
    },
  );
}

export function cancelOnlineLookups(): void {
  runtime.suggestionAbort?.abort();
  for (const abort of runtime.onlineSearches.values()) abort.abort();
  runtime.onlineSearches.clear();
}
