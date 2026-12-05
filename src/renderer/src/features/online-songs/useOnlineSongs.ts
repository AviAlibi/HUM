import { useEffect, useMemo, useState } from 'react';
import { usePlayer } from '@renderer/shared/hooks/usePlayer';
import { recordingKey, type OnlineSong } from '@shared/contracts';

export function useOnlineSongs(value: string) {
  const { state, reportError } = usePlayer();
  const query = value.trim();
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{
    query: string;
    matches: OnlineSong[];
    status: 'loading' | 'ready' | 'failed' | 'cancelled';
  }>({ query: '', matches: [], status: 'loading' });
  useEffect(() => {
    let current = true;
    if (query.length < 2) return;
    setResponse({ query, matches: [], status: 'loading' });
    const timer = window.setTimeout(() => {
      void window.desktop
        .searchOnlineSongs(query)
        .then((result) => {
          if (!current) return;
          setResponse({
            query,
            matches: result.cancelled ? [] : result.matches,
            status: result.cancelled ? 'cancelled' : 'ready',
          });
        })
        .catch((error: unknown) => {
          if (!current) return;
          reportError(error);
          setResponse({ query, matches: [], status: 'failed' });
        });
    }, 500);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query, attempt, reportError]);
  const matches = useMemo(() => {
    if (response.query !== query || response.status !== 'ready') return [];
    const seen = new Set((state?.tracks ?? []).map(recordingKey));
    return response.matches
      .filter((song) => {
        const key = recordingKey(song);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 10);
  }, [response, query, state?.tracks]);
  return {
    matches,
    visible: query.length >= 2,
    status: response.query === query ? response.status : 'loading',
    retry: () => setAttempt((previous) => previous + 1),
  };
}
