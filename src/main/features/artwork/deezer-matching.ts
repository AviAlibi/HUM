import {
  recordingKey,
  trackDetailsSchema,
  type MetadataSuggestion,
  type MetadataSuggestionQuery,
  type OnlineSong,
  type Track,
} from '@shared/contracts';
import { normalizeText } from '@shared/utils/normalize-text';
import type { DeezerRecording } from './deezer-schemas';
import { artworkPage } from './deezer-urls';

const suggestionDetailsSchema = trackDetailsSchema.pick({
  artist: true,
  album: true,
});

export type ArtworkTrack = Pick<
  Track,
  'title' | 'artist' | 'album' | 'duration'
>;

function titleMatches(candidate: DeezerRecording, title: string): boolean {
  return (
    normalizeText(candidate.title) === normalizeText(title) ||
    (normalizeText(candidate.title_short ?? '') === normalizeText(title) &&
      (!candidate.title_version ||
        /^\(?\s*(feat|featuring)\b/i.test(candidate.title_version)))
  );
}

/** Finds the recording with the same title, artist and album, closest in duration. */
export function bestRecordingMatch(
  track: ArtworkTrack,
  candidates: DeezerRecording[],
): DeezerRecording | undefined {
  return candidates
    .filter(
      (candidate) =>
        titleMatches(candidate, track.title) &&
        normalizeText(candidate.artist.name) === normalizeText(track.artist) &&
        (!track.album ||
          normalizeText(candidate.album.title) ===
            normalizeText(track.album)) &&
        (!track.duration ||
          Math.abs(candidate.duration - track.duration) <=
            Math.max(5, track.duration * 0.03)),
    )
    .sort(
      (a, b) =>
        Math.abs(a.duration - track.duration) -
        Math.abs(b.duration - track.duration),
    )[0];
}

/** Dedupes and validates suggestions, preferring those containing the typed text. */
export function rankSuggestions(
  { field, query }: MetadataSuggestionQuery,
  suggestions: MetadataSuggestion[],
): MetadataSuggestion[] {
  const seen = new Set<string>();
  const needle = normalizeText(query);
  const matches = suggestions.filter((suggestion) => {
    const key = JSON.stringify(
      (field === 'artist'
        ? [suggestion.artist]
        : field === 'album'
          ? [suggestion.album, suggestion.artist]
          : [suggestion.title, suggestion.artist, suggestion.album]
      ).map(normalizeText),
    );
    if (
      seen.has(key) ||
      !trackDetailsSchema.shape.title.safeParse(suggestion[field]).success ||
      !suggestionDetailsSchema.safeParse(suggestion).success
    )
      return false;
    seen.add(key);
    return true;
  });
  const direct = matches.filter((match) =>
    normalizeText(match[field]).includes(needle),
  );
  return (direct.length ? direct : matches).slice(0, 10);
}

/** Converts Deezer recordings into distinct, valid online songs. */
export function toOnlineSongs(recordings: DeezerRecording[]): OnlineSong[] {
  const seen = new Set<string>();
  const matches: OnlineSong[] = [];
  for (const recording of recordings) {
    const details = {
      title: recording.title,
      artist: recording.artist.name,
      album: recording.album.title,
    };
    const key = recordingKey(details);
    if (
      !trackDetailsSchema.safeParse(details).success ||
      !normalizeText(details.artist) ||
      seen.has(key)
    )
      continue;
    seen.add(key);
    matches.push({
      ...details,
      id: recording.id,
      provider: 'deezer',
      duration: recording.duration,
      sourceUrl: artworkPage('track', recording.id),
    });
  }
  return matches;
}
