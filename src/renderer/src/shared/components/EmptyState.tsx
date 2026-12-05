import { Music2 } from 'lucide-react';
import type { ReactNode } from 'react';

export function EmptyState({
  title,
  children,
  icon = <Music2 size={30} />,
}: {
  title: string;
  children?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}
