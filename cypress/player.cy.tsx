import { Library } from '../src/renderer/src/features/Library';
import { Widget } from '../src/renderer/src/features/Widget';
import { QuickSearch } from '../src/renderer/src/features/QuickSearch';
import { Playlists } from '../src/renderer/src/features/Playlists';
import { QueuePanel } from '../src/renderer/src/components';
import { Settings } from '../src/renderer/src/features/Settings';
import { createPlayer, tracks } from './player';

const alpha = tracks[0]!;
const bravo = tracks[1]!;

describe('online artwork', () => {
  it('discloses opt-in lookup, starts a batch and allows cancelling background requests', () => {
    const player = createPlayer();
    player.mount(<Settings />);
    cy.contains('Deezer can find artist photos').should('be.visible');
    cy.get('input[type="checkbox"]').should('not.be.checked').check();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'setAutomaticArtwork',
      enabled: true,
    });
    cy.then(() =>
      player.publish({
        ...player.state,
        settings: { ...player.state.settings, automaticArtwork: true },
        artworkBusy: true,
      }),
    );
    cy.get('input[type="checkbox"]').should('be.checked');
    cy.contains('button', 'Find missing artwork now').should('be.disabled');
    cy.contains('button', 'Cancel artwork lookup').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'cancelArtwork',
    });
    cy.then(() => player.publish({ ...player.state, artworkBusy: false }));
    cy.contains('button', 'Find missing artwork now').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'findArtwork',
    });
  });
  it('offers per-song artwork lookup and links the cached image to its provider source', () => {
    const imageId = crypto.randomUUID();
    const player = createPlayer({
      tracks: [{ ...alpha, imageId }],
      images: [
        {
          id: imageId,
          relativePath: 'Images/cover.png',
          mimeType: 'image/png',
          sha256: 'hash',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          provider: 'deezer',
          sourceUrl: 'https://cdn-images.dzcdn.net/images/cover/abc/image.jpg',
          sourcePage: 'https://www.deezer.com/album/3',
        },
      ],
    });
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('dialog button', 'Find artwork online').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'findArtwork',
      trackId: alpha.id,
    });
    cy.contains('dialog button', 'Artwork from Deezer').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'openArtworkSource',
      imageId,
    });
    cy.then(() => player.publish({ ...player.state, artworkBusy: true }));
    cy.contains('dialog button', 'Finding artwork...').should('be.disabled');
  });
});

describe('platform title bar', () => {
  for (const platform of ['win32', 'darwin'] as const) {
    it(`reserves native window-control space on ${platform}`, () => {
      createPlayer({}, platform).mount(<Library />);
      cy.get('.app-titlebar').should(($header) => {
        const header = $header[0]!;
        const brand = header.querySelector('.brand');
        if (!brand) throw new Error('Title bar branding is missing.');
        const bounds = header.getBoundingClientRect();
        const logo = brand.getBoundingClientRect();
        const style = getComputedStyle(header);
        expect(bounds.height).to.equal(52);
        if (platform === 'darwin') {
          expect(logo.left - bounds.left).to.be.at.least(88);
          expect(parseFloat(style.paddingRight)).to.be.lessThan(24);
        } else {
          expect(logo.left - bounds.left).to.be.lessThan(24);
          expect(parseFloat(style.paddingRight)).to.be.at.least(150);
        }
      });
    });
  }
});

describe('song list', () => {
  it('uses relational artwork choices and requires confirmation before writing MP3 artwork', () => {
    const imageId = crypto.randomUUID();
    const song = {
      ...alpha,
      relativePath: 'Alpha.mp3',
      artistId: 'artist-id',
      artistIds: ['artist-id'],
      albumId: 'album-id',
      imageId,
    };
    createPlayer({ tracks: [song] }).mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.get('dialog .song-art img').should(
      'have.attr',
      'src',
      `hum://media/image/${imageId}`,
    );
    for (const [entity, id] of [
      ['song', song.id],
      ['artist', 'artist-id'],
      ['album', 'album-id'],
    ] as const) {
      cy.contains('dialog button', `Choose ${entity} artwork`).click();
      cy.get('@execute').should('have.been.calledWithExactly', {
        type: 'chooseEntityImage',
        entity,
        id,
      });
    }
    cy.contains('dialog button', 'Write artwork to MP3').click();
    cy.get('@execute').should('not.have.been.calledWithMatch', {
      type: 'embedTrackArtwork',
    });
    cy.contains('dialog button', 'Cancel writing').click();
    cy.get('[aria-label="Confirm MP3 artwork"]').should('not.exist');
    cy.contains('dialog button', 'Write artwork to MP3').click();
    cy.contains('dialog button', 'Confirm writing MP3 artwork').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'embedTrackArtwork',
      trackId: song.id,
    });
    cy.get('[aria-label="Confirm MP3 artwork"]').should('not.exist');
  });

  it('keeps artwork errors visible and does not offer MP3 writes for other formats', () => {
    const player = createPlayer();
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('dialog button', 'Write artwork to MP3').should('not.exist');
    cy.then(() => player.execute.rejects(new Error('Invalid artwork image')));
    cy.contains('dialog button', 'Choose song artwork').click();
    cy.get('dialog [role="alert"]').should(
      'contain.text',
      'Invalid artwork image',
    );
    cy.contains('dialog button', 'Choose song artwork').should('be.enabled');
  });

  it('plays rows and exposes keyboard and right-click actions without inline controls', () => {
    const player = createPlayer();
    player.mount(<Library />);
    cy.get('[role="listitem"]').first().find('button').should('have.length', 1);
    cy.get('[aria-label="Play Alpha"]').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'playNow',
      trackId: alpha.id,
    });
    cy.get('[aria-label="Play Alpha"]').trigger('keydown', {
      key: 'F10',
      shiftKey: true,
    });
    cy.focused().should('have.text', ' Add to queue');
    cy.get('[role="menu"]').trigger('keydown', { key: 'ArrowDown' });
    cy.focused().should('have.text', ' Edit song');
    cy.get('[role="menu"]').trigger('keydown', { key: 'Escape' });
    cy.get('[role="menu"]').should('not.exist');
    cy.focused().should('have.attr', 'aria-label', 'Play Alpha');
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Add to queue').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'append',
      trackId: alpha.id,
      placement: 'end',
    });
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('label', 'Title').find('input').clear().type('Night drive');
    cy.contains('label', 'Artist').find('input').clear().type('New artist');
    cy.contains('button', 'Save changes').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'updateTrackDetails',
      trackId: alpha.id,
      title: 'Night drive',
      artist: 'New artist',
      album: alpha.album,
    });
    cy.get('dialog').should('not.exist');
  });

  it('confirms removals and surfaces backend errors without closing the dialog', () => {
    const player = createPlayer();
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Delete song').click();
    cy.get('dialog').should('contain.text', 'will not be deleted');
    cy.contains('button', 'Cancel').click();
    cy.get('@execute').should('not.have.been.called');
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Delete song').click();
    cy.then(() => {
      player.execute.rejects(new Error('Cannot save metadata'));
    });
    cy.contains('dialog button', 'Delete song').click();
    cy.get('dialog [role="alert"]').should(
      'contain.text',
      'Cannot save metadata',
    );
    cy.contains('dialog button', 'Delete song').should('be.enabled');
    cy.then(() => {
      player.execute.resolves();
    });
    cy.contains('dialog button', 'Delete song').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'removeTrack',
      trackId: alpha.id,
    });
    cy.get('dialog').should('not.exist');
  });

  it('aligns Track, Album and Length with their cells at wide and narrow widths', () => {
    createPlayer().mount(<Library />);
    for (const width of [1280, 900]) {
      cy.viewport(width, 800);
      cy.get('.track-table-heading').should(($heading) => {
        const document = $heading[0]!.ownerDocument;
        const columns = [
          ['Track', '.track-copy'],
          ['Album', '.track-album'],
          ['Length', '.track-duration'],
        ] as const;
        for (const [label, selector] of columns) {
          const heading = Array.from($heading[0]!.children).find(
            (element) => element.textContent === label,
          );
          const cell = document.querySelector(`.track-row ${selector}`);
          if (!heading || !cell) throw new Error(`Missing ${label} column.`);
          const visible = width > 1050 || label !== 'Album';
          expect(getComputedStyle(heading).display !== 'none').to.equal(
            visible,
          );
          if (!visible) continue;
          const a = heading.getBoundingClientRect();
          const b = cell.getBoundingClientRect();
          expect(label === 'Length' ? a.right : a.left).to.be.closeTo(
            label === 'Length' ? b.right : b.left,
            0.5,
          );
        }
      });
    }
  });
});

describe('queue and widget', () => {
  it('confirms clearing, reflects loop updates and keeps matching header spacing', () => {
    const player = createPlayer({
      current: { id: crypto.randomUUID(), trackId: alpha.id, source: 'manual' },
      upcoming: [
        { id: crypto.randomUUID(), trackId: bravo.id, source: 'manual' },
      ],
    });
    player.mount(
      <div style={{ display: 'flex', gap: 20 }}>
        <QueuePanel />
        <QueuePanel widget />
      </div>,
    );
    cy.get('.queue-header-actions')
      .should('have.length', 2)
      .then(($headers) => {
        const gaps = Array.from($headers).map((header) => {
          const [first, second] = header.querySelectorAll('button');
          if (!first || !second) throw new Error('Queue controls are missing.');
          return (
            second.getBoundingClientRect().left -
            first.getBoundingClientRect().right
          );
        });
        expect(gaps[0]).to.be.greaterThan(0).and.at.most(8);
        expect(gaps[1]).to.equal(gaps[0]);
      });
    cy.get('[aria-label="Loop queue"]').first().click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'setLoopQueue',
      enabled: true,
    });
    cy.then(() => {
      player.publish({ ...player.state, loopQueue: true });
    });
    cy.get('[aria-label="Loop queue"]').should(
      'have.attr',
      'aria-pressed',
      'true',
    );
    cy.get('[aria-label="Clear upcoming queue"]').first().click();
    cy.contains('dialog button', 'Cancel').click();
    cy.get('@execute').should('not.have.been.calledWithMatch', {
      type: 'clearQueue',
    });
    cy.get('[aria-label="Clear upcoming queue"]').last().click();
    cy.contains('dialog button', 'Clear queue').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'clearQueue',
    });
    cy.get('dialog').should('not.exist');
    cy.get('[aria-label="Add song"]').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'openSearch',
    });
  });

  it('expands, searches and collapses the widget through the preload contract', () => {
    createPlayer().mount(<Widget />);
    cy.get('[aria-label="Expand widget"]').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'expandWidget',
      expanded: true,
    });
    cy.get('[aria-label="Playback queue"]').should('be.visible');
    cy.get('[aria-label="Add song"]').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'openSearch',
    });
    cy.get('[aria-label="Collapse widget"]').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'expandWidget',
      expanded: false,
    });
    cy.get('[aria-label="Playback queue"]').should('not.exist');
  });
});

describe('quick search', () => {
  it('appends at the end with Enter and plays immediately with Shift+Enter', () => {
    createPlayer().mount(<QuickSearch />);
    cy.get('[aria-label="Search songs"]').type('Bravo{enter}');
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'append',
      trackId: bravo.id,
      placement: 'end',
    });
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'closeSearch',
    });
    cy.get('[aria-label="Search songs"]').clear().type('Alpha{shift+enter}');
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'playNow',
      trackId: alpha.id,
    });
  });

  it('does not queue an empty result and reports command failures', () => {
    const player = createPlayer();
    player.mount(<QuickSearch />);
    cy.get('[aria-label="Search songs"]').type('No matching song{enter}');
    cy.contains('No songs found').should('be.visible');
    cy.get('@execute').should('not.have.been.called');
    cy.then(() => {
      player.execute.rejects(new Error('Song unavailable'));
    });
    cy.get('[aria-label="Search songs"]').clear().type('Alpha{enter}');
    cy.get('[role="alert"]').should('contain.text', 'Song unavailable');
    cy.get('@execute').should('not.have.been.calledWithMatch', {
      type: 'closeSearch',
    });
  });
});

describe('playlists', () => {
  it('lists songs outside editing and supports playlist playback, shuffle, loop and current-occurrence controls', () => {
    const playlist = {
      version: 1 as const,
      id: crypto.randomUUID(),
      name: 'Focus',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      image: null,
      description: '',
      tracks: [
        alpha.relativePath,
        bravo.relativePath,
        alpha.relativePath,
        'missing.wav',
      ],
    };
    const player = createPlayer({ playlists: [playlist] });
    player.mount(<Playlists />);
    cy.contains('.playlist-open', 'Focus').click();
    cy.get(
      '[role="list"][aria-label="Focus songs"] .playlist-view-song',
    ).should('have.length', 4);
    cy.get('[aria-label="Missing: missing.wav"]').should('be.disabled');
    cy.get('[aria-label="Selected songs"]').should('not.exist');
    cy.get('[aria-label="Shuffle Focus"]')
      .click()
      .should('have.attr', 'aria-pressed', 'true');
    cy.get('[aria-label="Loop Focus"]')
      .click()
      .should('have.attr', 'aria-pressed', 'true');
    cy.get('[aria-label="Play Alpha from Focus"]').last().click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'playPlaylist',
      playlistId: playlist.id,
      startIndex: 2,
      shuffle: true,
      loop: true,
    });
    const entries = [alpha, bravo, alpha].map((track, playlistIndex) => ({
      id: crypto.randomUUID(),
      trackId: track.id,
      playlistIndex,
      source: 'manual' as const,
    }));
    cy.then(() =>
      player.publish({
        ...player.state,
        playlistPlayback: { playlistId: playlist.id, entries, shuffled: true },
        current: entries[2]!,
        status: 'playing',
        loopQueue: true,
      }),
    );
    cy.get('.playlist-view-song[aria-current="true"]').should('have.length', 1);
    cy.get('[aria-label="Play Alpha from Focus"]')
      .last()
      .should('have.attr', 'aria-current', 'true');
    cy.then(() =>
      player.publish({
        ...player.state,
        playlistPlayback: {
          playlistId: playlist.id,
          entries: entries.slice(1),
          shuffled: true,
        },
      }),
    );
    cy.get('[aria-label="Play Alpha from Focus"]')
      .last()
      .should('have.attr', 'aria-current', 'true');
    cy.get('[aria-label="Pause Focus"]').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'togglePlayback',
    });
    cy.get('[aria-label="Shuffle Focus"]').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'setPlaylistShuffle',
      playlistId: playlist.id,
      enabled: false,
    });
    cy.get('[aria-label="Loop Focus"]').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'setLoopQueue',
      enabled: false,
    });
    cy.then(() =>
      player.execute.rejects(new Error('Cannot play this playlist')),
    );
    cy.get('[aria-label="Play Bravo from Focus"]').click();
    cy.get('dialog [role="alert"]').should(
      'contain.text',
      'Cannot play this playlist',
    );
  });

  it('searches for songs and edits an ordered selection including duplicates and missing songs', () => {
    const playlist = {
      version: 1 as const,
      id: crypto.randomUUID(),
      name: 'Focus',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      image: null,
      description: '',
      tracks: [alpha.relativePath, 'missing.wav'],
    };
    createPlayer({ playlists: [playlist] }).mount(<Playlists />);
    cy.contains('.playlist-open', 'Focus').click();
    cy.get('[aria-label="Edit Focus"]').click();
    cy.get('[aria-label="Search results"]').should('not.exist');
    cy.get('[aria-label="Selected songs"]').should(
      'contain.text',
      'Missing: missing.wav',
    );
    cy.get('[aria-label="Search songs"]').type('Bravo');
    cy.get('[aria-label="Search results"]')
      .should('contain.text', 'Bravo')
      .and('not.contain.text', 'Alpha');
    cy.get('[aria-label="Add Bravo to playlist"]').click();
    cy.get('[aria-label="Add Bravo to playlist"]').click();
    cy.get('[aria-label="Remove missing.wav from playlist"]').click();
    cy.contains('button', 'Save playlist').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'savePlaylist',
      id: playlist.id,
      name: playlist.name,
      description: playlist.description,
      tracks: [alpha.relativePath, bravo.relativePath, bravo.relativePath],
    });
  });

  it('opens a larger artwork-and-details view, removes the saved badge, and reorders songs by drag or keyboard', () => {
    const playlist = {
      version: 1 as const,
      id: crypto.randomUUID(),
      name: 'Focus',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      image: 'Playlists/artwork/focus.png',
      description: 'Music for building things',
      tracks: [
        alpha.relativePath,
        bravo.relativePath,
        alpha.relativePath,
        'missing.wav',
      ],
    };
    createPlayer({ playlists: [playlist] }).mount(<Playlists />);
    cy.get('.playlist-card').should('not.contain.text', 'Saved locally');
    cy.contains('.playlist-open', 'Focus').click();
    cy.get('dialog')
      .should('contain.text', playlist.description)
      .and('contain.text', '4 songs');
    cy.get('dialog .playlist-hero img').should(
      'have.attr',
      'alt',
      'Focus artwork',
    );
    cy.get('dialog').invoke('width').should('be.greaterThan', 700);
    cy.get('[aria-label="Edit Focus"]').click();
    cy.get('.playlist-song-panel').then(($panel) => {
      cy.get('.playlist-edit-details').then(($details) => {
        expect($panel[0]!.getBoundingClientRect().right).to.be.lessThan(
          $details[0]!.getBoundingClientRect().left,
        );
      });
    });
    const dataTransfer = new DataTransfer();
    cy.get('[aria-label="Reorder missing.wav"]').trigger('dragstart', {
      dataTransfer,
    });
    cy.get('[aria-label="Selected songs"] .song-picker-row')
      .first()
      .trigger('dragover', { dataTransfer })
      .trigger('drop', { dataTransfer });
    cy.get('[aria-label="Selected songs"] .song-picker-row')
      .first()
      .should('contain.text', 'Missing: missing.wav');
    cy.get('[aria-label="Reorder Bravo"]')
      .focus()
      .trigger('keydown', { key: 'ArrowUp' });
    cy.get('[aria-label="Reorder Bravo"]').should('be.focused');
    cy.get('[aria-label="Reorder missing.wav"]')
      .focus()
      .trigger('keydown', { key: 'ArrowUp' });
    cy.viewport(640, 700);
    cy.get('dialog').then(($dialog) => {
      expect($dialog[0]!.getBoundingClientRect().width).to.be.at.most(600);
    });
    cy.get('.playlist-song-panel').then(($panel) => {
      cy.get('.playlist-edit-details').then(($details) => {
        expect($panel[0]!.getBoundingClientRect().bottom).to.be.lessThan(
          $details[0]!.getBoundingClientRect().top,
        );
      });
    });
    cy.contains('button', 'Save playlist').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'savePlaylist',
      id: playlist.id,
      name: playlist.name,
      description: playlist.description,
      tracks: [
        'missing.wav',
        bravo.relativePath,
        alpha.relativePath,
        alpha.relativePath,
      ],
    });
  });

  it('selects a playlist from a song and reports failures', () => {
    const playlist = {
      version: 1 as const,
      id: crypto.randomUUID(),
      name: 'Focus',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      image: null,
      description: '',
      tracks: [],
    };
    const player = createPlayer({ playlists: [playlist] });
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Add to playlist').click();
    cy.then(() => player.execute.rejects(new Error('Cannot save playlist')));
    cy.contains('dialog button', 'Focus').click();
    cy.get('dialog [role="alert"]').should(
      'contain.text',
      'Cannot save playlist',
    );
    cy.then(() => player.execute.resolves());
    cy.contains('dialog button', 'Focus').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'addTrackToPlaylist',
      playlistId: playlist.id,
      trackId: alpha.id,
    });
    cy.get('dialog').should('not.exist');
  });

  it('explains when there are no playlists to select', () => {
    createPlayer().mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Add to playlist').click();
    cy.get('dialog').should('contain.text', 'No playlists yet');
  });

  it('dispatches whole-playlist queueing and confirms deletion requests', () => {
    const playlist = {
      version: 1 as const,
      id: crypto.randomUUID(),
      name: 'Focus',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      image: null,
      description: '',
      tracks: [alpha.relativePath, bravo.relativePath],
    };
    createPlayer({ playlists: [playlist] }).mount(<Playlists />);
    // The queue button is revealed on card hover, which Cypress cannot
    // simulate for CSS :hover, so the click is forced.
    cy.get('[aria-label="Add Focus to queue"]').click({ force: true });
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'appendPlaylist',
      playlistId: playlist.id,
    });
    cy.contains('.playlist-open', 'Focus').click();
    cy.get('[aria-label="Delete Focus"]').click();
    cy.contains('button', 'Cancel').click();
    cy.get('@execute').should('not.have.been.calledWithMatch', {
      type: 'deletePlaylist',
    });
    cy.contains('.playlist-open', 'Focus').click();
    cy.get('[aria-label="Delete Focus"]').click();
    cy.contains('button', 'Delete playlist').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'deletePlaylist',
      playlistId: playlist.id,
    });
    cy.get('dialog').should('not.exist');
  });
});
