/** Keeps user text short and free of characters Deezer treats as query syntax. */
export const deezerQueryValue = (value: string) =>
  value.slice(0, 200).replace(/["\\]/g, ' ');

export function artworkPage(
  kind: 'artist' | 'album' | 'track',
  id: number,
): string {
  return `https://www.deezer.com/${kind}/${id}`;
}

/** Only canonical Deezer artist, album or track pages may be opened externally. */
export function validateArtworkPage(value: string): string {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'www.deezer.com' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    !/^\/(artist|album|track)\/[1-9]\d*$/.test(url.pathname)
  )
    throw new Error('Invalid artwork provider page.');
  return url.href;
}

/** Accepts only Deezer CDN cover URLs; Deezer's all-zero placeholder means "no cover". */
export function deezerImageUrl(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'cdn-images.dzcdn.net' ||
    url.username ||
    url.password ||
    url.port ||
    !/^\/images\/cover\/[a-f0-9]+\//i.test(url.pathname)
  )
    throw new Error('Deezer returned an unsupported artwork URL.');
  if (/\/0{32}\//.test(url.pathname)) return null;
  return url.href;
}
