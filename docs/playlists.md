# Playlist storage and legacy migration

Playlists live in the profile's `hum.sqlite`: `playlists` stores details and image
IDs, and `playlist_songs` stores ordered song references and relative paths.
Use the editor's left-hand drag-and-drop panel (or Up/Down buttons) to reorder
songs. Duplicate and missing entries are retained. Creation timestamps survive
edits; update timestamps change with saves.

On the first load of a library, existing JSON files directly inside its `Playlists`
folder are imported. Their filenames may be user-chosen, and their IDs and
timestamps are preserved. Original files stay untouched. Subsequent external JSON
edits are not reimported, and new playlists do not create JSON files.

The version-1 legacy migration format is:

```json
{
  "version": 1,
  "id": "a69598ad-e32a-4bf8-a74c-3552636e59db",
  "name": "Late night coding",
  "createdAt": "2026-12-04T20:00:00.000Z",
  "updatedAt": "2026-12-04T20:00:00.000Z",
  "image": "Playlists/artwork/cover.png",
  "description": "A little space to focus.",
  "tracks": ["Artist/Album/01 - Intro.flac", "Another song.mp3"]
}
```

| Field         | Rules                                                    |
| ------------- | -------------------------------------------------------- |
| `version`     | Required; currently `1`                                  |
| `id`          | Required UUID; unique across loaded playlist files       |
| `name`        | Required; 1-100 characters after trimming                |
| `createdAt`   | Required ISO 8601 UTC timestamp; preserved during edits  |
| `updatedAt`   | Required ISO 8601 UTC timestamp; changed on in-app edits |
| `image`       | `null`, or a library-parent-relative PNG/JPEG/WebP path  |
| `description` | Required string, up to 2,000 characters; may be empty    |
| `tracks`      | Ordered array of Music-relative paths; may be empty      |

Use forward slashes inside portable JSON paths, even on Windows. Do not include
the leading `Music/` segment in `tracks`. Paths may not escape the selected
directory, and images outside the parent cannot be served.

Artwork chosen in the interface is copied into `Images/playlist/<playlist-id>/`
and referenced through the `images` table. Existing valid legacy artwork is also
copied there during migration. Old image files are not automatically deleted.
Back up both the profile database and the library's Music/Images folders.

Search for songs in the playlist window and add them to the ordered selection.
You can remove individual entries there, or add a song directly from its
right-click menu in the song list. Duplicate entries are allowed. For exact
reordering, drag songs in the editor or use its Up/Down controls. Click outside the playlist window
to close it without saving pending edits.

## Adding a playlist to the queue

Hover a playlist card and click **Add to queue** in its bottom-right corner to
append every song at the end of the
existing queue, in playlist order, including duplicate entries. This neither
replaces the queue nor starts or interrupts playback. Empty playlists cannot be
queued from the interface.

If any referenced song is missing, the entire addition is rejected with a
visible error; no partial playlist is appended. Rescan after restoring the files,
or edit the playlist to remove missing references.

Malformed files and duplicate IDs generate notices and logs; the files are not
overwritten or repaired automatically. Keep backups before bulk external edits.
Deleting a playlist removes its database row and ordered entries, not legacy JSON,
artwork or music. Playback logs retain the playlist's recorded name while their
live playlist foreign key becomes null.
