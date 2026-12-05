import { useEffect, useMemo, useState, type Ref } from 'react';
import { ExternalLink, LoaderCircle, Music2 } from 'lucide-react';
import {
  recordingKey,
  type OnlineSong,
  type OnlineSongHandler,
} from '../../shared/contracts';
import { usePlayer } from './state';

export interface OnlineSearchProps {
  onSelectOnlineSong?: OnlineSongHandler;
  onlineActionLabel?: string;
}

export function useOnlineSongs(value: string) {
  const { state, reportError } = usePlayer();
  const query = value.trim();
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{
    query: string;
    matches: OnlineSong[];
    status: 'loading' | 'ready' | 'failed' | 'cancelled';
  }>({ query: '', matches: [], status: 'loading' });
  useEffect(() => {
    let current = true;
    if (query.length < 2) return;
    setResponse({ query, matches: [], status: 'loading' });
    const timer = window.setTimeout(() => {
      void window.desktop
        .searchOnlineSongs(query)
        .then((result) => {
          if (!current) return;
          setResponse({
            query,
            matches: result.cancelled ? [] : result.matches,
            status: result.cancelled ? 'cancelled' : 'ready',
          });
        })
        .catch((error: unknown) => {
          if (!current) return;
          reportError(error);
          setResponse({ query, matches: [], status: 'failed' });
        });
    }, 500);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query, attempt, reportError]);
  const matches = useMemo(() => {
    if (response.query !== query || response.status !== 'ready') return [];
    const seen = new Set((state?.tracks ?? []).map(recordingKey));
    return response.matches
      .filter((song) => {
        const key = recordingKey(song);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 10);
  }, [response, query, state?.tracks]);
  return {
    matches,
    visible: query.length >= 2,
    status: response.query === query ? response.status : 'loading',
    retry: () => setAttempt((previous) => previous + 1),
  };
}

export function OnlineSearchStatus({
  search,
}: {
  search: ReturnType<typeof useOnlineSongs>;
}) {
  if (search.status === 'loading')
    return (
      <p className="online-search-status" role="status">
        <LoaderCircle size={14} className="spin" /> Searching online...
      </p>
    );
  if (search.status === 'failed' || search.status === 'cancelled')
    return (
      <button type="button" className="button secondary" onClick={search.retry}>
        Retry online search
      </button>
    );
  return search.matches.length ? null : (
    <p className="online-search-status" role="status">
      No additional songs found online.
    </p>
  );
}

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
