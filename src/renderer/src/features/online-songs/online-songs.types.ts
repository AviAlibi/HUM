import type { OnlineSongHandler } from '@shared/contracts';

export interface OnlineSearchProps {
  onSelectOnlineSong?: OnlineSongHandler;
  onlineActionLabel?: string;
}
