import { LoaderCircle } from 'lucide-react';
import { useOnlineSongs } from './useOnlineSongs';

export function OnlineSearchStatus({
  search,
}: {
  search: ReturnType<typeof useOnlineSongs>;
}) {
  if (search.status === 'loading')
    return (
      <p className="online-search-status" role="status">
        <LoaderCircle size={14} className="spin" /> Searching online...
      </p>
    );
  if (search.status === 'failed' || search.status === 'cancelled')
    return (
      <button type="button" className="button secondary" onClick={search.retry}>
        Retry online search
      </button>
    );
  return search.matches.length ? null : (
    <p className="online-search-status" role="status">
      No additional songs found online.
    </p>
  );
}
