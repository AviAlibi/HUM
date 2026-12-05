import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Controller, type DesktopPorts } from './controller';
import type { AudioInstruction } from '../shared/contracts';
import { makeMusic } from '../../tests/fixtures';

let temporary: string;
let root: string;
let controller: Controller;
let instructions: AudioInstruction[];
let ports: DesktopPorts;
beforeEach(async () => {
  temporary = await mkdtemp(join(tmpdir(), 'HUM-controller-'));
  root = join(temporary, 'library');
  await makeMusic(root);
  instructions = [];
  ports = {
    publish: () => {},
    progress: () => {},
    audio: (instruction) => {
      instructions.push(instruction);
    },
    chooseDirectory: async () => root,
    chooseMusic: async () => [],
    chooseImage: async () => null,
    showLibrary: () => {},
    toggleWidget: () => {},
    expandWidget: async () => {},
    openSearch: () => {},
    closeSearch: () => {},
    openFolder: async () => {},
    quit: () => {},
  };
  controller = new Controller(join(temporary, 'data'), ports);
  await controller.initialize();
  await controller.audioEvent({ type: 'ready' });
  await controller.dispatch({ type: 'chooseRoot' });
});
afterEach(async () => {
  await rm(temporary, { recursive: true, force: true });
});

const trackId = (index: number) => controller.state.tracks[index]!.id;

describe('player commands and audio coordination', () => {
  it('plays from a playlist song, loops the full playlist, and restores its playback context paused', async () => {
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'Focus',
      description: '',
      tracks: controller.state.tracks.map((track) => track.relativePath),
    });
    const playlist = controller.state.playlists[0]!;
    await controller.dispatch({ type: 'append', trackId: trackId(0) });
    await controller.dispatch({
      type: 'playPlaylist',
      playlistId: playlist.id,
      startIndex: 1,
      loop: true,
    });
    expect(controller.queue.current?.trackId).toBe(trackId(1));
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      trackId(2),
    ]);
    expect(instructions.at(-1)).toMatchObject({ type: 'load', autoplay: true });
    for (let index = 0; index < 2; index++) {
      await controller.audioEvent({
        type: 'ended',
        playbackId: controller.state.playbackId,
      });
    }
    expect(controller.queue.current?.trackId).toBe(trackId(0));
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      trackId(1),
      trackId(2),
    ]);
    const generation = controller.state.playbackId;
    await controller.dispatch({
      type: 'setPlaylistShuffle',
      playlistId: playlist.id,
      enabled: true,
    });
    expect(controller.state.playbackId).toBe(generation);
    expect(controller.snapshot().playlistPlayback?.shuffled).toBe(true);
    await controller.shutdown();
    const restored = new Controller(join(temporary, 'data'), ports);
    await restored.initialize();
    expect(restored.state.status).toBe('paused');
    expect(restored.snapshot().playlistPlayback?.playlistId).toBe(playlist.id);
    expect(restored.queue.loopQueue).toBe(true);
  });

  it('skips unavailable playlist songs but rejects an unavailable selected occurrence without changing playback', async () => {
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'Partial',
      description: '',
      tracks: ['missing.wav', controller.state.tracks[0]!.relativePath],
    });
    const playlistId = controller.state.playlists[0]!.id;
    await controller.dispatch({
      type: 'playPlaylist',
      playlistId,
      startIndex: 1,
    });
    expect(controller.queue.current?.trackId).toBe(trackId(0));
    expect(controller.state.notices.at(-1)?.message).toContain(
      'Skipped 1 missing',
    );
    const current = controller.queue.current;
    await expect(
      controller.dispatch({ type: 'playPlaylist', playlistId, startIndex: 0 }),
    ).rejects.toThrow('Playlist song not found');
    expect(controller.queue.current).toEqual(current);
    await expect(
      controller.dispatch({ type: 'playPlaylist', playlistId, startIndex: 50 }),
    ).rejects.toThrow('Playlist song not found');
    expect(controller.queue.current).toEqual(current);
  });

  it('plays a selected song without changing upcoming entries or loop mode', async () => {
    const [a, b, c] = [trackId(0), trackId(1), trackId(2)];
    await controller.dispatch({ type: 'playNow', trackId: a });
    for (const trackId of [b, c, b])
      await controller.dispatch({ type: 'append', trackId });
    await controller.dispatch({ type: 'setLoopQueue', enabled: true });
    const upcoming = [...controller.queue.upcoming];
    await controller.dispatch({ type: 'playNow', trackId: c });
    expect(controller.queue.current?.trackId).toBe(c);
    expect(controller.queue.upcoming).toEqual(upcoming);
    expect(controller.queue.loopQueue).toBe(true);
    expect(instructions.at(-1)).toMatchObject({ type: 'load', autoplay: true });
  });

  it('removes all queued copies of a deleted song without interrupting another song', async () => {
    const [a, b, c] = [trackId(0), trackId(1), trackId(2)];
    await controller.dispatch({ type: 'playNow', trackId: a });
    for (const trackId of [b, c, b])
      await controller.dispatch({ type: 'append', trackId });
    const remaining = controller.queue.upcoming[1];
    const generation = controller.state.playbackId;
    const instructionCount = instructions.length;
    await controller.dispatch({ type: 'removeTrack', trackId: b });
    expect(controller.queue.upcoming).toEqual([remaining]);
    expect(controller.queue.current?.trackId).toBe(a);
    expect(controller.state.playbackId).toBe(generation);
    expect(instructions).toHaveLength(instructionCount);
    await controller.dispatch({ type: 'rescan' });
    expect(controller.state.tracks.some((track) => track.id === b)).toBe(false);
    await expect(
      controller.dispatch({ type: 'append', trackId: b }),
    ).rejects.toThrow('Song not found');
  });

  it.each([true, false])(
    'advances past a deleted current song without recycling it, preserving autoplay=%s',
    async (autoplay) => {
      const [a, b] = [trackId(0), trackId(1)];
      await controller.dispatch({ type: 'playNow', trackId: a });
      if (!autoplay) await controller.dispatch({ type: 'togglePlayback' });
      for (const trackId of [a, b, a])
        await controller.dispatch({ type: 'append', trackId });
      await controller.dispatch({ type: 'setLoopQueue', enabled: true });
      const generation = controller.state.playbackId;
      await controller.dispatch({ type: 'removeTrack', trackId: a });
      expect(controller.queue.current?.trackId).toBe(b);
      expect(controller.queue.upcoming).toEqual([]);
      expect(controller.queue.loopQueue).toBe(true);
      expect(instructions.at(-1)).toMatchObject({ type: 'load', autoplay });
      await controller.audioEvent({ type: 'ended', playbackId: generation });
      expect(controller.queue.current?.trackId).toBe(b);
      await controller.shutdown();
      const restored = new Controller(join(temporary, 'data'), ports);
      await restored.initialize();
      expect(restored.state.tracks.some((track) => track.id === a)).toBe(false);
      expect(restored.queue.current?.trackId).toBe(b);
      await restored.dispatch({ type: 'removeTrack', trackId: b });
      expect(restored.queue.current).toBeNull();
      expect(restored.state.status).toBe('idle');
    },
  );

  it('loops completion and skip, but discards removed entries and stops looping on clear', async () => {
    const [a, b] = [trackId(0), trackId(1)];
    await controller.dispatch({ type: 'playNow', trackId: a });
    await controller.dispatch({ type: 'append', trackId: b });
    await controller.dispatch({ type: 'setLoopQueue', enabled: true });
    const generation = controller.state.playbackId;
    await controller.audioEvent({ type: 'ended', playbackId: generation });
    await controller.audioEvent({ type: 'ended', playbackId: generation });
    expect(controller.queue.current?.trackId).toBe(b);
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      a,
    ]);
    await controller.dispatch({ type: 'skip' });
    expect(controller.queue.current?.trackId).toBe(a);
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      b,
    ]);
    await controller.dispatch({ type: 'removeCurrent' });
    expect(controller.queue.current?.trackId).toBe(b);
    expect(controller.queue.upcoming).toEqual([]);
    await controller.dispatch({ type: 'append', trackId: a });
    await controller.dispatch({ type: 'clearQueue' });
    expect(controller.snapshot().loopQueue).toBe(false);
    expect(controller.queue.current?.trackId).toBe(b);
    await controller.audioEvent({
      type: 'ended',
      playbackId: controller.state.playbackId,
    });
    expect(controller.queue.current).toBeNull();
    expect(controller.state.status).toBe('idle');
  });

  it('keeps loop mode per library through rescans, switches and restart', async () => {
    await controller.dispatch({ type: 'setLoopQueue', enabled: true });
    await controller.dispatch({ type: 'rescan' });
    expect(controller.snapshot().loopQueue).toBe(true);
    const other = join(temporary, 'other-library');
    await makeMusic(other);
    ports.chooseDirectory = async () => other;
    await controller.dispatch({ type: 'chooseRoot' });
    expect(controller.snapshot().loopQueue).toBe(false);
    ports.chooseDirectory = async () => root;
    await controller.dispatch({ type: 'chooseRoot' });
    expect(controller.snapshot().loopQueue).toBe(true);
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.shutdown();
    const restored = new Controller(join(temporary, 'data'), ports);
    await restored.initialize();
    expect(restored.snapshot().loopQueue).toBe(true);
    expect(restored.state.status).toBe('paused');
  });

  it('adds songs to the current playlist without losing existing details or duplicates', async () => {
    const first = controller.state.tracks[0]!;
    const second = controller.state.tracks[1]!;
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'Mix',
      description: 'Favorites',
      tracks: [first.relativePath],
    });
    const playlist = controller.state.playlists[0]!;
    await controller.dispatch({
      type: 'addTrackToPlaylist',
      playlistId: playlist.id,
      trackId: second.id,
    });
    await controller.dispatch({
      type: 'addTrackToPlaylist',
      playlistId: playlist.id,
      trackId: first.id,
    });
    expect(controller.state.playlists[0]).toMatchObject({
      id: playlist.id,
      name: 'Mix',
      description: 'Favorites',
      tracks: [first.relativePath, second.relativePath, first.relativePath],
    });
    await expect(
      controller.dispatch({
        type: 'addTrackToPlaylist',
        playlistId: playlist.id,
        trackId: 'missing',
      }),
    ).rejects.toThrow('Song not found');
    expect(controller.state.playlists[0]!.tracks).toEqual([
      first.relativePath,
      second.relativePath,
      first.relativePath,
    ]);
  });

  it('appends a full playlist at the tail in order with duplicates, without interrupting playback', async () => {
    const paths = [2, 0, 2].map(
      (index) => controller.state.tracks[index]!.relativePath,
    );
    await controller.dispatch({
      type: 'savePlaylist',
      name: 'Mix',
      description: '',
      tracks: paths,
    });
    const playlist = controller.state.playlists[0]!;
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    const existing = {
      id: randomUUID(),
      trackId: trackId(1),
      source: 'suggestion' as const,
    };
    controller.queue.upcoming.push(existing);
    const generation = controller.state.playbackId;
    await controller.dispatch({
      type: 'appendPlaylist',
      playlistId: playlist.id,
    });
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      trackId(1),
      trackId(2),
      trackId(0),
      trackId(2),
    ]);
    expect(
      new Set(controller.queue.upcoming.map((entry) => entry.id)).size,
    ).toBe(4);
    expect(controller.state.playbackId).toBe(generation);
    expect(controller.queue.current?.trackId).toBe(trackId(0));
    const before = [...controller.queue.upcoming];
    await controller.dispatch({
      type: 'savePlaylist',
      id: playlist.id,
      name: 'Mix',
      description: '',
      tracks: [...paths, 'missing.wav'],
    });
    await expect(
      controller.dispatch({ type: 'appendPlaylist', playlistId: playlist.id }),
    ).rejects.toThrow('missing songs');
    expect(controller.queue.upcoming).toEqual(before);
  });

  it('updates song details without interrupting playback and scopes them to the selected library', async () => {
    const id = trackId(0);
    await controller.dispatch({ type: 'playNow', trackId: id });
    const generation = controller.state.playbackId;
    const current = controller.queue.current;
    const instructionCount = instructions.length;
    await controller.dispatch({
      type: 'updateTrackDetails',
      trackId: id,
      title: 'Edited title',
      artist: 'Artist',
    });
    expect(controller.queue.current).toEqual(current);
    expect(controller.state.playbackId).toBe(generation);
    expect(instructions).toHaveLength(instructionCount);
    await controller.dispatch({ type: 'rescan' });
    expect(
      controller.state.tracks.find((track) => track.id === id)?.title,
    ).toBe('Edited title');
    const other = join(temporary, 'other-library');
    await makeMusic(other);
    ports.chooseDirectory = async () => other;
    await controller.dispatch({ type: 'chooseRoot' });
    expect(
      controller.state.tracks.find((track) => track.id === id)?.title,
    ).toBe('Alpha');
    ports.chooseDirectory = async () => root;
    await controller.dispatch({ type: 'chooseRoot' });
    expect(
      controller.state.tracks.find((track) => track.id === id)?.artist,
    ).toBe('Artist');
  });

  it('routes explicit tail additions after suggestions without interrupting playback', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    const suggested = {
      id: randomUUID(),
      trackId: trackId(1),
      source: 'suggestion' as const,
    };
    controller.queue.upcoming.push(suggested);
    const remaining = controller.state.tracks.find(
      (track) => track.id !== trackId(0) && track.id !== suggested.trackId,
    )!;
    const generation = controller.state.playbackId;
    await controller.dispatch({
      type: 'append',
      trackId: remaining.id,
      placement: 'end',
    });
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      suggested.trackId,
      remaining.id,
    ]);
    expect(controller.queue.current?.trackId).toBe(trackId(0));
    expect(controller.state.playbackId).toBe(generation);
  });

  it('rescans the current directory without restoring an older queue snapshot', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.dispatch({ type: 'append', trackId: trackId(1) });
    const currentEntry = controller.queue.current?.id;
    await controller.dispatch({ type: 'chooseRoot' });
    expect(controller.queue.current?.id).toBe(currentEntry);
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      trackId(1),
    ]);
  });

  it('serializes queue edits and ignores duplicate or outdated ended events', async () => {
    await Promise.all(
      [0, 1, 2].map((index) =>
        controller.dispatch({ type: 'append', trackId: trackId(index) }),
      ),
    );
    await controller.dispatch({ type: 'togglePlayback' });
    const generation = controller.state.playbackId;
    expect(controller.queue.current?.trackId).toBe(trackId(0));
    await controller.audioEvent({ type: 'ended', playbackId: generation });
    await controller.audioEvent({ type: 'ended', playbackId: generation });
    expect(controller.queue.current?.trackId).toBe(trackId(1));
    expect(controller.queue.upcoming.map((entry) => entry.trackId)).toEqual([
      trackId(2),
    ]);
  });

  it('clears only upcoming songs and removes current by advancing', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.dispatch({ type: 'append', trackId: trackId(1) });
    await controller.dispatch({ type: 'clearQueue' });
    expect(controller.queue.current?.trackId).toBe(trackId(0));
    await controller.dispatch({ type: 'append', trackId: trackId(2) });
    await controller.dispatch({ type: 'removeCurrent' });
    expect(controller.queue.current?.trackId).toBe(trackId(2));
    await controller.dispatch({ type: 'removeCurrent' });
    expect(controller.state.status).toBe('idle');
    expect(instructions.at(-1)?.type).toBe('stop');
  });

  it('restores the queue and position paused after restart', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.dispatch({ type: 'append', trackId: trackId(1) });
    await controller.audioEvent({
      type: 'progress',
      playbackId: controller.state.playbackId,
      position: 7,
      duration: 30,
    });
    await controller.shutdown();
    const restored = new Controller(join(temporary, 'data'), ports);
    await restored.initialize();
    await restored.audioEvent({ type: 'ready' });
    expect(restored.state.status).toBe('paused');
    expect(restored.state.position).toBe(7);
    expect(restored.queue.current?.trackId).toBe(trackId(0));
    expect(restored.queue.upcoming).toHaveLength(1);
    expect(instructions.at(-1)).toMatchObject({
      type: 'load',
      autoplay: false,
      position: 7,
    });
  });

  it('surfaces errors without poisoning subsequent commands', async () => {
    await expect(
      controller.dispatch({ type: 'append', trackId: 'missing' }),
    ).rejects.toThrow('Song not found');
    await controller.dispatch({ type: 'append', trackId: trackId(0) });
    expect(controller.queue.upcoming).toHaveLength(1);
    expect(
      controller.state.notices.some(
        (notice) => notice.message === 'Song not found.',
      ),
    ).toBe(true);
  });

  it('stops missing current files on rescan and reports removals', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await unlink(join(root, 'Music', 'Alpha.wav'));
    await controller.dispatch({ type: 'rescan' });
    expect(controller.queue.current).toBeNull();
    expect(controller.state.status).toBe('idle');
    expect(controller.state.notices.at(-1)?.message).toContain(
      '1 missing song',
    );
  });

  it('preserves paused intent against delayed playing events', async () => {
    await controller.dispatch({ type: 'playNow', trackId: trackId(0) });
    await controller.dispatch({ type: 'togglePlayback' });
    await controller.audioEvent({
      type: 'playing',
      playbackId: controller.state.playbackId,
    });
    expect(controller.state.status).toBe('paused');
    expect(instructions.at(-1)?.type).toBe('pause');
  });

  it('keeps the previous library when selecting an unusable directory', async () => {
    ports.chooseDirectory = async () => join(root, 'Music', 'Alpha.wav');
    await expect(controller.dispatch({ type: 'chooseRoot' })).rejects.toThrow();
    expect(controller.library?.root).toBe(root);
    expect(controller.state.settings.libraryRoot).toBe(root);
    expect(controller.state.busy).toBe(false);
  });
});
