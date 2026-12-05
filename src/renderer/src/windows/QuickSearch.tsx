import { CornerDownLeft, Music2, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { searchTracks } from '@renderer/features/library';
import {
  type OnlineSearchProps,
  useOnlineSongs,
  OnlineSearchStatus,
  OnlineSongRow,
  handleSongSearch,
} from '@renderer/features/online-songs';
import { BrandMark } from '@renderer/shared/components/Brand';
import { EmptyState } from '@renderer/shared/components/EmptyState';
import { IconButton } from '@renderer/shared/components/IconButton';
import { SearchField } from '@renderer/shared/components/SearchField';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';

export function QuickSearch({
  onSelectOnlineSong,
  onlineActionLabel,
}: OnlineSearchProps = {}) {
  const { state, run, reportError } = usePlayer();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const results = useMemo(
    () => searchTracks(state?.tracks ?? [], query).slice(0, 50),
    [state?.tracks, query],
  );
  const online = useOnlineSongs(query);
  const total = results.length + online.matches.length;
  const activeIndex = Math.max(0, Math.min(selected, total - 1));
  useEffect(
    () =>
      window.searchFocus.subscribe(() => {
        setQuery('');
        setSelected(0);
        input.current?.focus();
      }),
    [],
  );
  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, total]);
  const add = async (index: number, playNow = false): Promise<void> => {
    const track = results[index];
    const external = online.matches[index - results.length];
    if ((!track && !external) || pending) return;
    setPending(true);
    try {
      let success = false;
      if (track)
        success = await run(
          playNow
            ? { type: 'playNow', trackId: track.id }
            : { type: 'append', trackId: track.id, placement: 'end' },
        );
      else if (external) {
        if (onSelectOnlineSong) {
          await onSelectOnlineSong(external);
          success = true;
        } else {
          void handleSongSearch(external).catch(reportError);
          success = true;
        }
      }
      if (success) await run({ type: 'closeSearch' });
    } catch (error) {
      reportError(error);
    } finally {
      setPending(false);
    }
  };
  return (
    <div
      className="quick-search"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          void run({ type: 'closeSearch' });
          return;
        }
        if (event.target instanceof HTMLButtonElement) return;
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setSelected(Math.max(0, Math.min(activeIndex + 1, total - 1)));
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setSelected(Math.max(activeIndex - 1, 0));
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          void add(activeIndex, event.shiftKey);
        }
      }}
    >
      <div className="quick-header">
        <span className="eyebrow">
          <BrandMark size={18} /> Quick add
        </span>
        <IconButton
          label="Close quick search"
          onClick={() => void run({ type: 'closeSearch' })}
        >
          <X size={17} />
        </IconButton>
      </div>
      <SearchField
        value={query}
        onChange={(value) => {
          setQuery(value);
          setSelected(0);
        }}
        inputRef={input}
        placeholder="What do you want to hear?"
      />
      <div className="quick-results" role="listbox" aria-label="Search results">
        {online.visible && results.length > 0 && (
          <h3 className="search-results-heading">In your library</h3>
        )}
        {results.map((track, index) => (
          <button
            ref={index === activeIndex ? selectedRef : undefined}
            role="option"
            aria-selected={index === activeIndex}
            className={`quick-result ${index === activeIndex ? 'selected' : ''}`}
            key={track.id}
            disabled={pending}
            onClick={() => void add(index)}
          >
            <Music2 size={17} />
            <div className="track-copy">
              <strong>{track.title}</strong>
              <span>{track.artist}</span>
            </div>
            <Plus size={17} />
          </button>
        ))}
        {!results.length && !online.visible && (
          <EmptyState
            title={
              state?.settings.libraryRoot
                ? 'No songs found'
                : 'Choose a music directory first'
            }
          >
            <p>
              {state?.settings.libraryRoot
                ? 'Try another song or import some music.'
                : 'Open hum from the tray to set up your library.'}
            </p>
          </EmptyState>
        )}
        {online.visible && (
          <section
            className={`online-songs${results.length ? '' : ' online-only'}`}
            aria-label="Online songs"
          >
            <h3 className="search-results-heading">
              Online matches <small>Deezer catalog</small>
            </h3>
            <OnlineSearchStatus search={online} />
            {online.matches.map((song, index) => (
              <OnlineSongRow
                key={song.id}
                song={song}
                actionLabel={
                  onlineActionLabel ??
                  (onSelectOnlineSong ? 'Select song' : 'Download & queue')
                }
                selected={activeIndex === results.length + index}
                {...(activeIndex === results.length + index
                  ? { buttonRef: selectedRef }
                  : {})}
                disabled={pending}
                onSelect={() => void add(results.length + index)}
              />
            ))}
          </section>
        )}
      </div>
      <div className="quick-footer">
        <span>↑ ↓ navigate</span>
        <span>
          <CornerDownLeft size={12} />{' '}
          {activeIndex < results.length
            ? 'add to end'
            : onSelectOnlineSong
              ? 'select online song'
              : 'download and add to end'}
        </span>
        {activeIndex < results.length && <span>Shift + Enter play now</span>}
        <span>Esc close</span>
      </div>
    </div>
  );
}
