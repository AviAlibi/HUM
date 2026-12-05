import { useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Info, LoaderCircle, X } from 'lucide-react';
import type { AppState } from '../../shared/contracts';

type Notice = AppState['notices'][number];

function Toast({
  notice,
  onDismiss,
}: {
  notice: Notice;
  onDismiss(id: string): void;
}) {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (notice.pending || notice.level === 'error' || paused) return;
    const timer = window.setTimeout(() => onDismiss(notice.id), 6000);
    return () => window.clearTimeout(timer);
  }, [notice.id, notice.level, notice.pending, onDismiss, paused]);
  return (
    <div
      className={`toast ${notice.level}`}
      role={notice.level === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={(event) =>
        setPaused(event.currentTarget.contains(document.activeElement))
      }
      onFocus={() => setPaused(true)}
      onBlur={(event) =>
        setPaused(
          event.currentTarget.matches(':hover') ||
            event.currentTarget.contains(event.relatedTarget),
        )
      }
    >
      {notice.pending ? (
        <LoaderCircle size={18} className="spin" aria-hidden="true" />
      ) : notice.level === 'error' ? (
        <AlertCircle size={18} aria-hidden="true" />
      ) : (
        <Info size={18} aria-hidden="true" />
      )}
      <span>{notice.message}</span>
      <button
        type="button"
        className="icon-button"
        aria-label="Dismiss notification"
        onClick={() => onDismiss(notice.id)}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export function Toasts({
  notices,
  busy,
  onDismiss,
}: {
  notices: Notice[];
  busy: boolean;
  onDismiss(id: string): void;
}) {
  const [host, setHost] = useState<Element>(document.body);
  useLayoutEffect(() => {
    const updateHost = () => {
      const dialogs = document.querySelectorAll('dialog[open]');
      setHost(dialogs.item(dialogs.length - 1) ?? document.body);
    };
    // Native modal dialogs make the rest of the document inert, regardless of z-index.
    const observer = new MutationObserver(updateHost);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    updateHost();
    return () => observer.disconnect();
  }, []);
  return createPortal(
    <section className="toast-stack no-drag" aria-label="Notifications">
      {busy && !notices.some((notice) => notice.pending) && (
        <div className="toast info" role="status">
          <LoaderCircle size={18} className="spin" aria-hidden="true" />
          <span>Reading your music directory...</span>
        </div>
      )}
      {notices.map((notice) => (
        <Toast key={notice.id} notice={notice} onDismiss={onDismiss} />
      ))}
    </section>,
    host,
  );
}
