import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { IconButton } from './IconButton';

export function Modal({
  title,
  children,
  onClose,
  closeOnBackdrop = false,
  className = '',
}: {
  title: string;
  children: ReactNode;
  onClose?: () => void;
  closeOnBackdrop?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const backdropPressed = useRef(false);
  const titleId = useId();
  const isBackdrop = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (event.target !== event.currentTarget) return false;
    const bounds = event.currentTarget.getBoundingClientRect();
    return (
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom
    );
  };
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => {
      element?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal ${className}`.trim()}
      aria-labelledby={titleId}
      onPointerDown={(event) => {
        backdropPressed.current = closeOnBackdrop && isBackdrop(event);
      }}
      onClick={(event) => {
        if (closeOnBackdrop && backdropPressed.current && isBackdrop(event))
          onClose?.();
        backdropPressed.current = false;
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose?.();
      }}
    >
      <div className="section-heading">
        <h2 id={titleId}>{title}</h2>
        {onClose && (
          <IconButton label="Close dialog" onClick={onClose}>
            <X size={19} />
          </IconButton>
        )}
      </div>
      {children}
    </dialog>
  );
}
