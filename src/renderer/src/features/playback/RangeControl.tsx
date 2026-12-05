import { useEffect, useState, type CSSProperties } from 'react';

export function RangeControl({
  label,
  value,
  max,
  step,
  disabled = false,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  step: number;
  disabled?: boolean;
  onChange(value: number): void;
}) {
  const [draft, setDraft] = useState(value);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    if (!dragging) setDraft(value);
  }, [value, dragging]);
  const trackStyle: CSSProperties & { '--range-progress': string } = {
    '--range-progress': `${max > 0 ? Math.max(0, Math.min(draft / max, 1)) * 100 : 0}%`,
  };
  return (
    <input
      aria-label={label}
      type="range"
      min="0"
      max={max}
      step={step}
      value={Math.min(draft, max)}
      disabled={disabled}
      style={trackStyle}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onChange={(event) => {
        const next = Number(event.target.value);
        // React must update the controlled value immediately; waiting for IPC
        // restores the old value between native input/change events.
        setDraft(next);
        onChange(next);
      }}
    />
  );
}
