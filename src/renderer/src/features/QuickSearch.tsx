import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Music2, Plus, X } from 'lucide-react';
import { searchTracks } from '../../../shared/contracts';
import { usePlayer } from '../state';
import { EmptyState, IconButton, Notices, SearchField } from '../components';
import { BrandMark } from '../Brand';

export function QuickSearch() {
  const { state, run } = usePlayer();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const results = useMemo(
    () => searchTracks(state?.tracks ?? [], query).slice(0, 50),
    [state?.tracks, query],
  );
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
  }, [selected]);
  const add = async (index: number, playNow = false): Promise<void> => {
    const track = results[index];
    if (!track || pending) return;
    setPending(true);
    try {
      const success = await run(
        playNow
          ? { type: 'playNow', trackId: track.id }
          : { type: 'append', trackId: track.id, placement: 'end' },
      );
      if (success) await run({ type: 'closeSearch' });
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
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setSelected(Math.max(0, Math.min(selected + 1, results.length - 1)));
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setSelected(Math.max(selected - 1, 0));
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          void add(selected, event.shiftKey);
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
      <Notices compact />
      <div className="quick-results" role="listbox" aria-label="Search results">
        {results.map((track, index) => (
          <button
            ref={index === selected ? selectedRef : undefined}
            role="option"
            aria-selected={index === selected}
            className={`quick-result ${index === selected ? 'selected' : ''}`}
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
        {!results.length && (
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
      </div>
      <div className="quick-footer">
        <span>↑ ↓ navigate</span>
        <span>
          <CornerDownLeft size={12} /> add to end
        </span>
        <span>Shift + Enter play now</span>
        <span>Esc close</span>
      </div>
    </div>
  );
}
