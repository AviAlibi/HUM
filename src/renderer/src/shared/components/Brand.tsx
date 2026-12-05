import { Icon } from 'lucide-react';
import { bee } from '@lucide/lab';

export function BrandMark({
  size = 24,
  strokeWidth = 2,
}: {
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <Icon
      iconNode={bee}
      className="hum-mark"
      size={size}
      strokeWidth={strokeWidth}
      aria-hidden="true"
      focusable="false"
    />
  );
}

export function Wordmark() {
  return <span className="wordmark">hum</span>;
}
