import { session } from 'electron';
import { devUrl } from '@main/desktop/app-paths';
import { mediaSources } from '@main/protocol/media-protocol';

function contentSecurityPolicy(): string {
  return `default-src 'self'; script-src 'self'${devUrl ? " 'unsafe-inline'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' ${mediaSources} data:; media-src ${mediaSources}; connect-src 'self'${devUrl ? ' ws://localhost:* ws://127.0.0.1:*' : ''}; object-src 'none'; base-uri 'none'; frame-src 'none'`;
}

/** Denies browser permissions and applies the renderer Content Security Policy. */
export function secureDefaultSession(): void {
  session.defaultSession.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [contentSecurityPolicy()],
      },
    });
  });
}
