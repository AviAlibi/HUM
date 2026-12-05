import { ExternalLink, Music2 } from 'lucide-react';
import type { Ref } from 'react';
import type { OnlineSong } from '@shared/contracts';

export function OnlineSongRow({
  song,
  onSelect,
  actionLabel,
  disabled = false,
  selected,
  buttonRef,
}: {
  song: OnlineSong;
  onSelect(): void;
  actionLabel: string;
  disabled?: boolean;
  selected?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      type="button"
      ref={buttonRef}
      role={selected === undefined ? undefined : 'option'}
      aria-selected={selected}
      aria-label={`${actionLabel}: ${song.title} by ${song.artist}`}
      className={`quick-result online-song${selected ? ' selected' : ''}`}
      disabled={disabled}
      onClick={onSelect}
    >
      <Music2 size={17} />
      <div className="track-copy">
        <strong>{song.title}</strong>
        <span>
          {song.artist} · {song.album || 'No album'}
        </span>
      </div>
      <small>{actionLabel}</small>
      <ExternalLink size={16} aria-hidden="true" />
    </button>
  );
}
