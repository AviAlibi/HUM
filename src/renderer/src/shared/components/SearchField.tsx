import { Search, X } from 'lucide-react';
import { IconButton } from './IconButton';

export function SearchField({
  value,
  onChange,
  placeholder = 'Search songs, artists, albums...',
  inputRef,
}: {
  value: string;
  onChange(value: string): void;
  placeholder?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <label className="search-field">
      <Search size={17} />
      <input
        ref={inputRef}
        aria-label="Search songs"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
      />
      {value && (
        <IconButton label="Clear search" onClick={() => onChange('')}>
          <X size={14} />
        </IconButton>
      )}
    </label>
  );
}
