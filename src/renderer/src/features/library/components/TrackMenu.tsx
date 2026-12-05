import { ListMusic, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { Track } from '@shared/contracts';

export function TrackMenu({
  track,
  x,
  y,
  onClose,
  onSelect,
}: {
  track: Track;
  x: number;
  y: number;
  onClose(restoreFocus?: boolean): void;
  onSelect(action: 'append' | 'playlist' | 'edit' | 'delete'): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const bounds = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(x, window.innerWidth - bounds.width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(y, window.innerHeight - bounds.height - 8))}px`;
    element
      .querySelector<HTMLButtonElement>('button')
      ?.focus({ preventScroll: true });
  }, [x, y]);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target))
        onClose(false);
    };
    const dismiss = () => onClose(false);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('blur', dismiss);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [onClose]);
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={`Actions for ${track.title}`}
      className="track-context-menu"
      style={{ left: x, top: y }}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') event.preventDefault();
          event.stopPropagation();
          onClose();
          return;
        }
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>('button'),
        );
        const index = items.findIndex(
          (item) => item === document.activeElement,
        );
        const next =
          event.key === 'ArrowDown'
            ? (index + 1) % items.length
            : event.key === 'ArrowUp'
              ? (index - 1 + items.length) % items.length
              : event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? items.length - 1
                  : null;
        if (next !== null) {
          event.preventDefault();
          items[next]?.focus();
        }
      }}
    >
      <button
        role="menuitem"
        className="menu-append"
        onClick={() => onSelect('append')}
      >
        <Plus size={16} /> Add to queue
      </button>
      <button
        role="menuitem"
        className="menu-edit"
        onClick={() => onSelect('edit')}
      >
        <Pencil size={16} /> Edit song
      </button>
      <button role="menuitem" onClick={() => onSelect('playlist')}>
        <ListMusic size={16} /> Add to playlist
      </button>
      <button
        role="menuitem"
        className="menu-delete"
        onClick={() => onSelect('delete')}
      >
        <Trash2 size={16} /> Delete song
      </button>
    </div>,
    document.body,
  );
}
