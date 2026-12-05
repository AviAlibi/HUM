# Playlist format

Playlist files live directly inside the selected parent's `Playlists` directory.
The filename can be user-chosen; the app creates new files as `<id>.json`.
Click **Rescan** after external edits. Do not edit the same file concurrently
with an in-app save.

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

Artwork chosen in the interface is copied into `Playlists/artwork`, so moving the
whole parent directory also moves the image. Old artwork files are not
automatically deleted; another playlist may reference them.

Search for songs in the playlist window and add them to the ordered selection.
You can remove individual entries there, or add a song directly from its
right-click menu in the song list. Duplicate entries are allowed. For exact
reordering, edit the playlist JSON directly. Click outside the playlist window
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
Deleting a playlist in hum deletes only its JSON file, not artwork or music.
