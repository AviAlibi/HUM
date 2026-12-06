import { protocol } from 'electron';
import { errorMessage } from '@shared/utils/error-message';
import { controller, report } from '@main/desktop/desktop-runtime';
import { mediaResponse } from './media-response';

const mediaSchemes = ['hum', 'cadence'];
export const mediaSources = mediaSchemes
  .map((scheme) => `${scheme}:`)
  .join(' ');

/** Must run before the app is ready. */
export function registerMediaSchemes(): void {
  protocol.registerSchemesAsPrivileged(
    mediaSchemes.map((scheme) => ({
      scheme,
      privileges: {
        standard: true,
        secure: true,
        stream: true,
        supportFetchAPI: true,
      },
    })),
  );
}

export async function handleMediaRequest(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);
    const [kind, encodedId] = parts;
    if (
      url.hostname !== 'media' ||
      parts.length !== 2 ||
      !encodedId ||
      !['GET', 'HEAD'].includes(request.method)
    ) {
      return new Response('Not found', { status: 404 });
    }
    const app = controller();
    const library = app.library;
    if (!library) return new Response('No library selected', { status: 404 });
    const id = decodeURIComponent(encodedId);
    const image =
      kind === 'image' ? app.database.image(library.libraryId, id) : null;
    const affectedTrackIds = image
      ? library.tracks
          .filter((track) => track.imageId === id)
          .map((track) => track.id)
      : [];
    const path =
      kind === 'track'
        ? await library.trackPath(id)
        : kind === 'artwork'
          ? await library.artworkPath(id)
          : kind === 'image'
            ? await library.imagePath(id)
            : null;
    if (!path) {
      if (kind === 'image') {
        app.refreshLibraryState();
        app.publish();
        if (image && !app.database.image(library.libraryId, id))
          retryArtworkLookup(app, library, affectedTrackIds);
      }
      return new Response('Not found', { status: 404 });
    }
    return await mediaResponse(path, request);
  } catch (error) {
    report(new Error(`Unable to open media: ${errorMessage(error)}`));
    return new Response('Unable to open media', { status: 404 });
  }
}

function retryArtworkLookup(
  app: ReturnType<typeof controller>,
  library: NonNullable<ReturnType<typeof controller>['library']>,
  trackIds: string[],
): void {
  if (!trackIds.length || app.closed || app.library !== library) return;
  if (app.artworkJobs.running) {
    void app.artworkJobs.settled().then(
      () => retryArtworkLookup(app, library, trackIds),
      (error: unknown) => report(error),
    );
    return;
  }
  try {
    app.artworkJobs.startForTracks(trackIds);
  } catch (error) {
    report(
      new Error(
        `Could not automatically find replacement artwork: ${errorMessage(error)}`,
        { cause: error },
      ),
    );
  }
}

/** Serves library tracks, artwork and images over the private media schemes. */
export async function handleMediaSchemes(): Promise<void> {
  for (const scheme of mediaSchemes)
    await protocol.handle(scheme, handleMediaRequest);
}
