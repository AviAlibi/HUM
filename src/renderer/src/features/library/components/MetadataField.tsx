import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';
import {
  trackDetailsSchema,
  type MetadataSuggestion,
  type MetadataSuggestionQuery,
} from '@shared/contracts';

export function MetadataField({
  field,
  value,
  onChange,
  onSelect,
}: {
  field: MetadataSuggestionQuery['field'];
  value: string;
  onChange(value: string): void;
  onSelect(suggestion: MetadataSuggestion): void;
}) {
  const { state, reportError } = usePlayer();
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [active, setActive] = useState(false);
  const [remote, setRemote] = useState<{
    query: string;
    matches: MetadataSuggestion[];
  }>({ query: '', matches: [] });
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const [selected, setSelected] = useState(0);
  const [position, setPosition] = useState<CSSProperties>({});
  const query = value.trim();
  const local = useMemo(() => {
    if (query.length < 2) return [];
    return (state?.tracks ?? [])
      .filter(
        (track) =>
          track[field]
            .toLocaleLowerCase()
            .includes(query.toLocaleLowerCase()) &&
          trackDetailsSchema.safeParse(track).success,
      )
      .map((track): MetadataSuggestion => ({
        id: track.id,
        source: 'library',
        title: track.title,
        artist: track.artist,
        album: track.album,
      }));
  }, [state?.tracks, field, query]);
  const matches = useMemo(() => {
    const seen = new Set<string>();
    return [...(remote.query === query ? remote.matches : []), ...local]
      .filter((match) => {
        const key = JSON.stringify(
          (field === 'artist'
            ? [match.artist]
            : field === 'album'
              ? [match.album, match.artist]
              : [match.title, match.artist, match.album]
          ).map((text) => text.trim().toLocaleLowerCase()),
        );
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 10);
  }, [local, remote, query, field]);
  const open =
    active && query.length >= 2 && (matches.length > 0 || busy || searched);
  useEffect(() => {
    let current = true;
    setRemote({ query: '', matches: [] });
    setSelected(0);
    setBusy(false);
    setSearched(false);
    if (!active || query.length < 2) return;
    const timer = window.setTimeout(() => {
      setBusy(true);
      void window.desktop
        .suggestMetadata({ field, query })
        .then((result) => {
          if (current && !result.cancelled)
            setRemote({ query, matches: result.matches });
        })
        .catch((error: unknown) => {
          if (current) reportError(error);
        })
        .finally(() => {
          if (current) {
            setBusy(false);
            setSearched(true);
          }
        });
    }, 500);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [active, query, field, reportError]);
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const bounds = input.current?.getBoundingClientRect();
      if (!bounds) return;
      const below = window.innerHeight - bounds.bottom - 12;
      setPosition({
        left: bounds.left,
        width: bounds.width,
        top: bounds.bottom + 4,
        maxHeight: Math.max(0, Math.min(360, below)),
      });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, matches.length]);
  useEffect(() => {
    if (!open) return;
    const option = document.getElementById(`${id}-${selected}`);
    const list = document.getElementById(id);
    if (!option || !list) return;
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    else if (
      option.offsetTop + option.offsetHeight >
      list.scrollTop + list.clientHeight
    )
      list.scrollTop =
        option.offsetTop + option.offsetHeight - list.clientHeight;
  }, [open, selected, matches.length, id]);
  const select = (suggestion: MetadataSuggestion) => {
    setActive(false);
    onSelect(suggestion);
  };
  const label = field[0]!.toUpperCase() + field.slice(1);
  return (
    <>
      <label className="field">
        {label}
        <input
          ref={input}
          autoFocus={field === 'title'}
          required={field === 'title'}
          maxLength={200}
          placeholder={field === 'title' ? undefined : `${label} name`}
          value={value}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-activedescendant={
            open && matches[selected] ? `${id}-${selected}` : undefined
          }
          onChange={(event) => {
            setActive(true);
            onChange(event.target.value);
          }}
          onFocus={() => setActive(true)}
          onBlur={() => setActive(false)}
          onKeyDown={(event) => {
            if (!open) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setActive(false);
            } else if (
              (event.key === 'ArrowDown' || event.key === 'ArrowUp') &&
              matches.length
            ) {
              event.preventDefault();
              setSelected(
                (previous) =>
                  (previous +
                    (event.key === 'ArrowDown' ? 1 : -1) +
                    matches.length) %
                  matches.length,
              );
            } else if (
              event.key === 'Enter' ||
              (event.key === 'Tab' && !event.shiftKey)
            ) {
              if (event.key === 'Enter') event.preventDefault();
              const match = matches[selected] ?? matches[0];
              if (match) select(match);
            }
          }}
        />
      </label>
      {open &&
        createPortal(
          <div
            id={id}
            className="metadata-suggestions no-drag"
            role="listbox"
            aria-label={`${label} suggestions`}
            style={position}
          >
            {matches.map((match, index) => (
              <button
                type="button"
                role="option"
                id={`${id}-${index}`}
                aria-selected={index === selected}
                className="metadata-option"
                key={`${match.source}:${match.id}`}
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setSelected(index)}
                onClick={() => select(match)}
              >
                <span>
                  <strong>{match[field]}</strong>
                  {field !== 'artist' && (
                    <small>
                      {field === 'title'
                        ? `${match.artist} · ${match.album || 'No album'}`
                        : match.artist}
                    </small>
                  )}
                </span>
                <small>
                  {match.source === 'library' ? 'Library' : 'Deezer'}
                </small>
              </button>
            ))}
            {busy && <p role="status">Searching Deezer...</p>}
            {!busy && searched && !matches.length && (
              <p>No matching {field === 'title' ? 'songs' : `${field}s`}.</p>
            )}
          </div>,
          input.current?.closest('dialog') ?? document.body,
        )}
    </>
  );
}
