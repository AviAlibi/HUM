import { Library } from '../src/renderer/src/windows/Library';
import { Widget } from '../src/renderer/src/windows/Widget';
import { QuickSearch } from '../src/renderer/src/windows/QuickSearch';
import { Playlists } from '../src/renderer/src/features/playlists';
import { QueuePanel } from '../src/renderer/src/features/playback';
import { TrackEditor } from '../src/renderer/src/features/library';
import { Settings } from '../src/renderer/src/features/settings';
import { createPlayer, tracks } from './player';
import { settingsSchema } from '../src/shared/contracts';
import type {
  Command,
  MetadataSuggestionResult,
  OnlineSong,
  OnlineSongSearchResult,
} from '../src/shared/contracts';

const alpha = tracks[0]!;
const bravo = tracks[1]!;

describe('first-run library setup', () => {
  it('shows the suggested location and lets users accept it or choose another', () => {
    const player = createPlayer({ settings: settingsSchema.parse({}) });
    player.mount(<Library />);
    cy.get('.welcome-banner').should(
      'contain.text',
      player.state.suggestedLibraryRoot,
    );
    cy.get('@execute').should('not.have.been.called');
    cy.contains('button', 'Use suggested folder').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'useSuggestedRoot',
    });
    cy.contains('button', 'Choose directory').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'chooseRoot',
    });
  });
});

describe('local-first online song search', () => {
  const external: OnlineSong = {
    provider: 'deezer',
    id: 925118,
    title: 'Alpha Online',
    artist: 'Another artist',
    album: 'Another album',
    duration: 238,
    sourceUrl: 'https://www.deezer.com/track/925118',
  };
  it('shows local results immediately, then distinct online recordings below them after the pause', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    player.searchOnlineSongs.resolves({
      cancelled: false,
      matches: [
        {
          ...external,
          id: 1,
          title: 'ALPHA',
          artist: alpha.artist.toUpperCase(),
        },
        external,
      ],
    });
    player.mount(<Library />);
    cy.get('[aria-label="Search songs"]').type('Alpha');
    cy.get('[aria-label="Play Alpha"]').should('be.visible');
    cy.tick(499);
    cy.get('@searchOnlineSongs').should('not.have.been.called');
    cy.tick(1);
    cy.get('@searchOnlineSongs').should('have.been.calledWithExactly', 'Alpha');
    cy.get('.online-song')
      .should('have.length', 1)
      .and('contain.text', 'Alpha Online');
    cy.get('[aria-label="Play Alpha"]').then(($local) => {
      const bottom = $local[0]!.getBoundingClientRect().bottom;
      cy.get('.online-song').should(($online) =>
        expect($online[0]!.getBoundingClientRect().top).to.be.greaterThan(
          bottom,
        ),
      );
    });
    cy.get('.online-song').click();
    cy.get('@execute')
      .should('have.been.calledWithExactly', {
        type: 'downloadSong',
        title: external.title,
        artist: external.artist,
        album: external.album,
      })
      .and('not.have.been.calledWithMatch', { type: 'append' });
  });
  it('keeps Quick Add local-first and downloads an external result without queueing a fake local song', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    player.searchOnlineSongs.resolves({
      cancelled: false,
      matches: [external],
    });
    player.mount(<QuickSearch />);
    cy.get('[aria-label="Search songs"]').type('Alpha');
    cy.tick(500);
    cy.get('[role="option"]')
      .should('have.length', 2)
      .first()
      .should('contain.text', 'Alpha')
      .and('not.contain.text', 'Online');
    cy.get('[aria-label="Search songs"]').type('{downarrow}');
    cy.get('.online-song').should('have.attr', 'aria-selected', 'true');
    cy.get('[aria-label="Search songs"]').type('{enter}');
    cy.get('@execute')
      .should('have.been.calledWithExactly', {
        type: 'downloadSong',
        title: external.title,
        artist: external.artist,
        album: external.album,
      })
      .and('have.been.calledWithExactly', { type: 'closeSearch' })
      .and('not.have.been.calledWithMatch', { type: 'append' })
      .and('not.have.been.calledWithMatch', { type: 'playNow' });
  });
  it('fills ten online rows after removing higher-ranked songs already in the library', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const local = Array.from({ length: 10 }, (_, index) => ({
      ...alpha,
      id: String(index + 1).padStart(64, '0'),
      title: `Alpha Local ${index}`,
    }));
    const player = createPlayer({ tracks: local });
    player.searchOnlineSongs.resolves({
      cancelled: false,
      matches: [
        ...local.map((song, index) => ({
          ...external,
          id: index + 1,
          title: song.title,
          artist: song.artist,
        })),
        ...Array.from({ length: 15 }, (_, index) => ({
          ...external,
          id: index + 20,
          title: `Alpha Online ${index}`,
        })),
      ],
    });
    player.mount(<Library />);
    cy.get('[aria-label="Search songs"]').type('Alpha');
    cy.tick(500);
    cy.get('.online-song')
      .should('have.length', 10)
      .first()
      .should('contain.text', 'Alpha Online 0');
    cy.get('.online-song').last().should('contain.text', 'Alpha Online 9');
  });
  for (const View of [Library, QuickSearch]) {
    it(`shows online results directly below search without an empty-library block in ${View.name}`, () => {
      cy.clock(0, ['setTimeout', 'clearTimeout']);
      const player = createPlayer({ tracks: [] });
      player.searchOnlineSongs.resolves({
        cancelled: false,
        matches: [external],
      });
      player.mount(<View />);
      cy.get('[aria-label="Search songs"]').type('Alpha');
      cy.get(
        `${View === Library ? '.all-music' : '.quick-results'} .empty-state`,
      ).should('not.exist');
      cy.contains('In your library').should('not.exist');
      cy.get('.collection-search > .muted').should('not.exist');
      cy.tick(500);
      cy.get('.online-song').should('be.visible');
      if (View === Library)
        cy.get('.collection-search')
          .next()
          .should('have.class', 'online-songs');
      else
        cy.get('.quick-results')
          .children()
          .should('have.length', 1)
          .and('have.class', 'online-songs');
      cy.get('[aria-label="Search songs"]').clear();
      cy.get('.online-songs').should('not.exist');
      cy.contains(View === Library ? 'No songs' : 'No songs found').should(
        'be.visible',
      );
    });
    it(`passes complete song data to the retrieval hook in ${View.name} and waits for completion`, () => {
      cy.clock(0, ['setTimeout', 'clearTimeout']);
      const player = createPlayer();
      player.searchOnlineSongs.resolves({
        cancelled: false,
        matches: [external],
      });
      const pending: { complete?: () => void } = {};
      const pull = cy
        .stub()
        .as('pullMusic')
        .callsFake(
          () =>
            new Promise<void>((resolve) => {
              pending.complete = resolve;
            }),
        );
      player.mount(
        <View onSelectOnlineSong={pull} onlineActionLabel="Pull music" />,
      );
      cy.get('[aria-label="Search songs"]').type('Alpha');
      cy.tick(500);
      cy.get('.online-song').click().should('be.disabled');
      cy.get('@pullMusic')
        .should('have.been.calledOnce')
        .and('have.been.calledWithExactly', external);
      cy.get('@execute').should('not.have.been.called');
      cy.then(() => {
        if (!pending.complete)
          throw new Error('The retrieval hook did not start.');
        pending.complete();
      });
      if (View === QuickSearch)
        cy.get('@execute').should('have.been.calledWithExactly', {
          type: 'closeSearch',
        });
      else cy.get('.online-song').should('not.be.disabled');
    });
  }
  it('ignores earlier query responses and clears external rows with the query', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    const old: { complete?: (value: OnlineSongSearchResult) => void } = {};
    player.searchOnlineSongs.callsFake((query: string) =>
      query === 'Al'
        ? new Promise<OnlineSongSearchResult>((resolve) => {
            old.complete = resolve;
          })
        : Promise.resolve({
            cancelled: false,
            matches: [{ ...external, title: 'Bravo Online' }],
          }),
    );
    player.mount(<Library />);
    cy.get('[aria-label="Search songs"]').type('Al');
    cy.tick(500);
    cy.get('@searchOnlineSongs').should('have.been.calledOnce');
    cy.get('[aria-label="Search songs"]').clear().type('Br');
    cy.tick(500);
    cy.contains('.online-song', 'Bravo Online').should('be.visible');
    cy.then(() => {
      if (!old.complete) throw new Error('The first query did not start.');
      old.complete({ cancelled: false, matches: [external] });
    });
    cy.contains('.online-song', 'Alpha Online').should('not.exist');
    cy.get('[aria-label="Clear search"]').click();
    cy.get('.online-songs').should('not.exist');
  });
  it('reports failed searches as toasts, keeps local results and retries without changing the query', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    player.searchOnlineSongs.rejects(new Error('Catalog unavailable'));
    player.mount(<Library />);
    cy.get('[aria-label="Search songs"]').type('Alpha');
    cy.tick(500);
    cy.contains('.toast[role="alert"]', 'Catalog unavailable').should(
      'be.visible',
    );
    cy.get('[aria-label="Play Alpha"]').should('be.visible');
    cy.contains('button', 'Retry online search').click();
    cy.then(() =>
      player.searchOnlineSongs.resolves({
        cancelled: false,
        matches: [external],
      }),
    );
    cy.tick(500);
    cy.get('@searchOnlineSongs').should('have.been.calledTwice');
    cy.contains('.online-song', 'Alpha Online').should('be.visible');
  });
  it('surfaces retrieval-hook failures without closing Quick Add or losing local results', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    player.searchOnlineSongs.resolves({
      cancelled: false,
      matches: [external],
    });
    const pull = cy.stub().rejects(new Error('Retrieval failed'));
    player.mount(
      <QuickSearch onSelectOnlineSong={pull} onlineActionLabel="Pull music" />,
    );
    cy.get('[aria-label="Search songs"]').type('Alpha');
    cy.tick(500);
    cy.get('.online-song').click();
    cy.contains('.toast[role="alert"]', 'Retrieval failed').should(
      'be.visible',
    );
    cy.get('.online-song').should('not.be.disabled');
    cy.get('@execute').should('not.have.been.called');
    cy.get('[role="option"]').first().should('contain.text', 'Alpha');
  });
});

describe('song metadata suggestions', () => {
  const disturbia = {
    id: '925118',
    source: 'deezer' as const,
    title: 'Disturbia',
    artist: 'Rihanna',
    album: 'Good Girl Gone Bad: Reloaded',
  };
  for (const [field, query] of [
    ['Title', 'Disturbia'],
    ['Artist', 'Rihanna'],
    ['Album', 'Good Girl Gone Bad'],
  ] as const) {
    it(`completes the ${field.toLowerCase()} field from API matches without saving automatically`, () => {
      cy.clock(0, ['setTimeout', 'clearTimeout']);
      const player = createPlayer();
      player.suggestMetadata.resolves({
        cancelled: false,
        matches: [disturbia],
      });
      player.mount(<Library />);
      cy.get('[aria-label="Play Alpha"]').rightclick();
      cy.contains('[role="menuitem"]', 'Edit song').click();
      cy.contains('label', field).find('input').clear().type(query);
      cy.tick(499);
      cy.get('@suggestMetadata').should('not.have.been.called');
      cy.tick(1);
      cy.get('@suggestMetadata').should('have.been.calledWithExactly', {
        field: field.toLowerCase(),
        query,
      });
      cy.contains('label', field)
        .find('input')
        .then(($input) => {
          const inputBounds = $input[0]!.getBoundingClientRect();
          cy.get('[role="listbox"]').should(($list) => {
            const bounds = $list[0]!.getBoundingClientRect();
            expect(bounds.top).to.be.closeTo(inputBounds.bottom + 4, 1);
            expect(bounds.left).to.be.closeTo(inputBounds.left, 1);
            expect(bounds.width).to.be.closeTo(inputBounds.width, 1);
          });
        });
      cy.contains(
        '[role="option"]',
        field === 'Title'
          ? disturbia.title
          : field === 'Artist'
            ? disturbia.artist
            : disturbia.album,
      ).click();
      cy.contains('label', 'Title')
        .find('input')
        .should(
          'have.value',
          field === 'Title' ? disturbia.title : alpha.title,
        );
      cy.contains('label', 'Artist')
        .find('input')
        .should(
          'have.value',
          field === 'Album' ? alpha.artist : disturbia.artist,
        );
      cy.contains('label', 'Album')
        .find('input')
        .should(
          'have.value',
          field === 'Artist' ? alpha.album : disturbia.album,
        );
      cy.get('@execute').should('not.have.been.calledWithMatch', {
        type: 'updateTrackDetails',
      });
      cy.contains('dialog button', 'Save changes').click();
      cy.get('@execute').should('have.been.calledWithExactly', {
        type: 'updateTrackDetails',
        trackId: alpha.id,
        title: field === 'Title' ? disturbia.title : alpha.title,
        artist: field === 'Album' ? alpha.artist : disturbia.artist,
        album: field === 'Artist' ? alpha.album : disturbia.album,
      });
    });
  }
  it('searches the unchanged title again after clearing artist and album and pausing on focus', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    player.suggestMetadata.resolves({ cancelled: false, matches: [disturbia] });
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('label', 'Title').find('input').clear().type('Disturbia');
    cy.tick(500);
    cy.contains('[role="option"]', 'Disturbia').click();
    cy.get('@suggestMetadata').should('have.been.calledOnce');
    cy.contains('label', 'Artist').find('input').clear();
    cy.contains('label', 'Album').find('input').clear();
    cy.contains('label', 'Title')
      .find('input')
      .click()
      .should('have.value', 'Disturbia');
    cy.tick(499);
    cy.get('@suggestMetadata').should('have.been.calledOnce');
    cy.tick(1);
    cy.get('@suggestMetadata')
      .should('have.been.calledTwice')
      .and('have.been.calledWithExactly', {
        field: 'title',
        query: 'Disturbia',
      });
    cy.contains('[role="option"]', 'Disturbia').click();
    cy.contains('label', 'Artist')
      .find('input')
      .should('have.value', 'Rihanna');
    cy.contains('label', 'Album')
      .find('input')
      .should('have.value', disturbia.album);
    cy.get('@execute').should('not.have.been.calledWithMatch', {
      type: 'updateTrackDetails',
    });
  });
  it('shows ten compact API results and Tab completes the highlighted one then advances focus', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    player.suggestMetadata.resolves({
      cancelled: false,
      matches: Array.from({ length: 12 }, (_, index) => ({
        ...disturbia,
        id: String(index),
        title: `Disturbia ${index}`,
      })),
    });
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('label', 'Title').find('input').clear().type('Dist');
    cy.tick(500);
    cy.get('[role="option"]').should('have.length', 10);
    cy.get('[role="option"]').each(($option) => {
      expect($option[0]!.getBoundingClientRect().height).to.be.at.most(48);
    });
    cy.get('[role="option"]').should(($options) => {
      for (let index = 1; index < $options.length; index++) {
        const previous = $options[index - 1]!.getBoundingClientRect();
        const current = $options[index]!.getBoundingClientRect();
        expect(current.top).to.be.at.least(previous.bottom);
        expect(current.left).to.be.closeTo(previous.left, 1);
      }
    });
    cy.get('[role="listbox"]').then(($list) => {
      const bounds = $list[0]!.getBoundingClientRect();
      expect(bounds.top).to.be.at.least(0);
      expect(bounds.bottom).to.be.at.most(
        $list[0]!.ownerDocument.defaultView!.innerHeight,
      );
      const scrollTop = $list[0]!.closest('dialog')!.scrollTop;
      cy.contains('label', 'Title').find('input').type('{uparrow}');
      cy.get('[role="option"][aria-selected="true"]').should(
        'contain.text',
        'Disturbia 9',
      );
      cy.get('dialog').should(($dialog) =>
        expect($dialog[0]!.scrollTop).to.equal(scrollTop),
      );
    });
    cy.press(Cypress.Keyboard.Keys.TAB);
    cy.contains('label', 'Title')
      .find('input')
      .should('have.value', 'Disturbia 9');
    cy.contains('label', 'Artist')
      .find('input')
      .should('be.focused')
      .and('have.value', 'Rihanna');
    cy.get('[role="listbox"]').should('not.exist');
    cy.get('@execute').should('not.have.been.calledWithMatch', {
      type: 'updateTrackDetails',
    });
  });
  it('deduplicates artists instead of repeating each song and gives API matches priority', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    player.suggestMetadata.resolves({
      cancelled: false,
      matches: [
        { ...disturbia, artist: alpha.artist, title: '' },
        { ...disturbia, id: '2', artist: 'Artist Two', title: '' },
      ],
    });
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('label', 'Artist').find('input').clear().type('Artist');
    cy.tick(500);
    cy.get('[role="option"]')
      .should('have.length', 2)
      .first()
      .should('contain.text', alpha.artist)
      .and('contain.text', 'Deezer')
      .and('not.contain.text', 'Disturbia');
    cy.contains('label', 'Artist').find('input').type('{enter}');
    cy.contains('label', 'Title')
      .find('input')
      .should('have.value', alpha.title);
    cy.contains('label', 'Album')
      .find('input')
      .should('have.value', alpha.album);
  });
  it('offers local matches immediately and supports Enter without submitting the form', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('label', 'Title').find('input').clear().type('Bra');
    cy.contains('[role="option"]', 'Bravo').should('contain.text', 'Library');
    cy.contains('label', 'Title').find('input').type('{enter}');
    cy.contains('label', 'Title').find('input').should('have.value', 'Bravo');
    cy.contains('label', 'Artist')
      .find('input')
      .should('have.value', bravo.artist);
    cy.contains('label', 'Album')
      .find('input')
      .should('have.value', bravo.album);
    cy.tick(500);
    cy.get('@suggestMetadata').should('not.have.been.called');
    cy.get('@execute').should('not.have.been.calledWithMatch', {
      type: 'updateTrackDetails',
    });
    cy.get('dialog').should('exist');
  });
  it('ignores late results from an earlier query and does not overwrite typed values', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    const old: { complete?: (value: MetadataSuggestionResult) => void } = {};
    player.suggestMetadata.callsFake(({ query }: { query: string }) =>
      query === 'Dis'
        ? new Promise<MetadataSuggestionResult>((resolve) => {
            old.complete = resolve;
          })
        : Promise.resolve({
            cancelled: false,
            matches: [
              {
                ...disturbia,
                id: '2',
                title: 'Get Lucky',
                artist: 'Daft Punk',
                album: 'Random Access Memories',
              },
            ],
          }),
    );
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('label', 'Title').find('input').clear().type('Dis');
    cy.tick(500);
    cy.get('@suggestMetadata').should('have.been.calledOnce');
    cy.contains('label', 'Title').find('input').clear().type('Get Lucky');
    cy.tick(500);
    cy.contains('[role="option"]', 'Get Lucky').should('be.visible');
    cy.then(() => {
      if (!old.complete) throw new Error('The first query did not start.');
      old.complete({ cancelled: false, matches: [disturbia] });
    });
    cy.contains('[role="option"]', 'Disturbia').should('not.exist');
    cy.contains('label', 'Title')
      .find('input')
      .should('have.value', 'Get Lucky');
    cy.contains('label', 'Artist')
      .find('input')
      .should('have.value', alpha.artist);
  });
  it('does not save while suggestions load and Escape closes only the popup', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    const pending: { complete?: (value: MetadataSuggestionResult) => void } =
      {};
    player.suggestMetadata.callsFake(
      () =>
        new Promise<MetadataSuggestionResult>((resolve) => {
          pending.complete = resolve;
        }),
    );
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('label', 'Title').find('input').clear().type('Disturbia');
    cy.tick(500);
    cy.contains('[role="listbox"]', 'Searching Deezer...').should('be.visible');
    cy.contains('label', 'Title').find('input').type('{enter}');
    cy.get('@execute').should('not.have.been.calledWithMatch', {
      type: 'updateTrackDetails',
    });
    cy.contains('label', 'Title').find('input').type('{esc}');
    cy.get('[role="listbox"]').should('not.exist');
    cy.get('dialog').should('exist');
    cy.then(() => {
      if (!pending.complete) throw new Error('The query did not start.');
      pending.complete({ cancelled: true });
    });
  });
  it('reports provider failures as a toast while keeping local suggestions usable', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    player.suggestMetadata.rejects(new Error('Deezer unavailable'));
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('label', 'Title').find('input').clear().type('Bra');
    cy.tick(500);
    cy.contains('.toast[role="alert"]', 'Deezer unavailable').should(
      'be.visible',
    );
    cy.contains('[role="option"]', 'Bravo').click();
    cy.contains('label', 'Title').find('input').should('have.value', 'Bravo');
  });
});

describe('toast notifications', () => {
  it('does not shift content, pauses timed notices on focus, and keeps errors until dismissed', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
    const player = createPlayer();
    player.execute.callsFake(async (command: Command) => {
      if (command.type === 'dismissNotice')
        player.publish({
          ...player.state,
          notices: player.state.notices.filter(
            (notice) => notice.id !== command.id,
          ),
        });
    });
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').then(($row) => {
      const top = $row[0]!.getBoundingClientRect().top;
      player.publish({
        ...player.state,
        busy: true,
        notices: [
          { id: 'saved', message: 'Artwork saved', level: 'info' },
          { id: 'failed', message: 'Disk is full', level: 'error' },
        ],
      });
      cy.get('[aria-label="Play Alpha"]').should(($next) =>
        expect($next[0]!.getBoundingClientRect().top).to.equal(top),
      );
    });
    cy.get('.toast-stack')
      .should('have.length', 1)
      .and('have.css', 'position', 'fixed');
    cy.contains('.toast', 'Artwork saved').find('button').focus();
    cy.tick(6000);
    cy.contains('.toast', 'Artwork saved').should('be.visible');
    cy.contains('.toast', 'Artwork saved').find('button').blur();
    cy.tick(5999);
    cy.contains('.toast', 'Artwork saved').should('exist');
    cy.tick(1);
    cy.contains('.toast', 'Artwork saved').should('not.exist');
    cy.tick(60000);
    cy.contains('.toast[role="alert"]', 'Disk is full').should('be.visible');
    cy.contains('.toast', 'Disk is full').find('button').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'dismissNotice',
      id: 'failed',
    });
    cy.get('.toast[role="alert"]').should('not.exist');
  });

  it('shows a single actionable error above a native modal without moving the form or losing edits', () => {
    const player = createPlayer();
    let publishFirst = false;
    player.execute.callsFake(async (command: Command) => {
      if (command.type === 'updateTrackDetails') {
        if (publishFirst) {
          player.publish({
            ...player.state,
            notices: [
              {
                id: 'backend-first',
                message: 'Cannot save metadata',
                level: 'error',
              },
            ],
          });
          await new Promise((resolve) => window.setTimeout(resolve, 50));
        }
        throw new Error(
          "Error invoking remote method 'app:command': Error: Cannot save metadata",
        );
      }
      if (command.type === 'dismissNotice')
        player.publish({
          ...player.state,
          notices: player.state.notices.filter(
            (notice) => notice.id !== command.id,
          ),
        });
    });
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('label', 'Title').find('input').clear().type('Unsaved title');
    cy.get('dialog').then(($dialog) => {
      const before = $dialog[0]!.getBoundingClientRect();
      cy.contains('dialog button', 'Save changes').click();
      cy.get('.toast[role="alert"]')
        .should('have.length', 1)
        .and('contain.text', 'Cannot save metadata');
      cy.get('dialog').should(($next) => {
        const after = $next[0]!.getBoundingClientRect();
        expect(after.top).to.equal(before.top);
        expect(after.height).to.equal(before.height);
      });
    });
    cy.then(() =>
      player.publish({
        ...player.state,
        notices: [
          {
            id: 'backend-error',
            message: 'Cannot save metadata',
            level: 'error',
          },
        ],
      }),
    );
    cy.get('.toast[role="alert"]').should('have.length', 1).and('be.visible');
    cy.get('dialog .toast-stack').should('exist');
    cy.contains('.toast', 'Cannot save metadata').find('button').click();
    cy.get('.toast[role="alert"]').should('not.exist');
    cy.contains('label', 'Title')
      .find('input')
      .should('have.value', 'Unsaved title');
    cy.contains('dialog button', 'Save changes').should('be.enabled');
    cy.then(() => {
      publishFirst = true;
    });
    cy.contains('dialog button', 'Save changes').click();
    cy.get('.toast[role="alert"]').should('have.length', 1);
    cy.contains('.toast', 'Cannot save metadata').find('button').click();
    cy.get('.toast[role="alert"]').should('not.exist');
  });

  it('shows a download indicator instead of toasts in the widget', () => {
    createPlayer({
      activeDownloads: 1,
      notices: [
        { id: 'playback-error', message: 'Audio unavailable', level: 'error' },
        {
          id: 'download',
          message: 'Downloading Bravo… 40%',
          level: 'info',
          pending: true,
        },
      ],
    }).mount(<Widget />, { hideToasts: true });
    cy.get('[aria-label="Downloading a song"]').should('be.visible');
    cy.get('.toast-stack').should('not.exist');
  });

  it('shows failures in quick search without expanding or shifting it', () => {
    createPlayer({
      notices: [
        {
          id: 'playback-error',
          message: 'Audio unavailable',
          level: 'error',
        },
      ],
    }).mount(<QuickSearch />);
    cy.contains('.toast[role="alert"]', 'Audio unavailable').should(
      'be.visible',
    );
    cy.get('.toast-stack').should('have.css', 'position', 'fixed');
    cy.get('.notices, .form-error').should('not.exist');
  });
});

describe('online artwork', () => {
  it('discloses opt-in lookup, starts a batch and allows cancelling background requests', () => {
    const player = createPlayer();
    player.mount(<Settings />);
    cy.contains('Deezer can find song covers').should('be.visible');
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
  it('offers song artwork lookup without extra prompts or an adjacent provider link', () => {
    const imageId = crypto.randomUUID();
    const player = createPlayer({
      tracks: [alpha],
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
    player.mount(<TrackEditor track={alpha} onClose={() => {}} />);
    cy.contains('dialog button', 'Find artwork online').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'findArtwork',
      trackId: alpha.id,
    });
    cy.contains('dialog', 'Artwork from Deezer').should('not.exist');
    cy.contains('dialog', 'Online lookup sends').should('not.exist');
    cy.contains('dialog', 'Details and image choices').should('not.exist');
    cy.then(() => player.publish({ ...player.state, artworkBusy: true }));
    cy.contains('dialog button', 'Finding artwork...').should('be.disabled');
    cy.get('dialog .song-art .spin').should('be.visible');
    cy.get('.toast-stack .toast').should('not.exist');
    cy.then(() =>
      player.publish({
        ...player.state,
        tracks: [{ ...alpha, imageId }],
        artworkBusy: false,
      }),
    );
    cy.get('dialog .song-art img').should(
      'have.attr',
      'src',
      `hum://media/image/${imageId}`,
    );
    cy.get('dialog .song-art .spin').should('not.exist');
    cy.contains('dialog button', 'Find artwork online').should('not.exist');
    cy.contains('dialog button', 'Finding artwork...').should('not.exist');
    cy.contains('dialog button', 'Choose song artwork').should('be.enabled');
    cy.contains('dialog', 'Artwork from Deezer').should('not.exist');
    cy.get('.toast-stack .toast').should('not.exist');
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
          expect(bounds.right - logo.right).to.be.closeTo(16, 1);
        } else {
          expect(logo.left - bounds.left).to.be.lessThan(24);
          expect(parseFloat(style.paddingRight)).to.be.at.least(150);
        }
      });
    });
  }
});

describe('song list', () => {
  it('offers local song artwork for MP3s without file-writing controls', () => {
    const imageId = crypto.randomUUID();
    const song = {
      ...alpha,
      relativePath: 'Alpha.mp3',
      artistId: 'artist-id',
      artistIds: ['artist-id'],
      albumId: 'album-id',
      imageId,
    };
    createPlayer({
      tracks: [song],
      images: [
        {
          id: imageId,
          relativePath: 'Images/song/local-cover.png',
          mimeType: 'image/png',
          sha256: 'hash',
          provider: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    }).mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('dialog button', 'Find artwork online').should('be.visible');
    cy.get('dialog .song-art img').should(
      'have.attr',
      'src',
      `hum://media/image/${imageId}`,
    );
    cy.contains('dialog button', 'Choose artist artwork').should('not.exist');
    cy.contains('dialog button', 'Choose album artwork').should('not.exist');
    cy.contains('dialog button', 'Choose song artwork').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'chooseEntityImage',
      entity: 'song',
      id: song.id,
    });
    cy.contains('dialog button', 'Write artwork to MP3').should('not.exist');
    cy.get('[aria-label="Confirm MP3 artwork"]').should('not.exist');
  });

  it('keeps artwork errors visible without offering audio-file writes', () => {
    const player = createPlayer();
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Edit song').click();
    cy.contains('dialog button', 'Write artwork to MP3').should('not.exist');
    cy.then(() => player.execute.rejects(new Error('Invalid artwork image')));
    cy.contains('dialog button', 'Choose song artwork').click();
    cy.get('.toast-stack [role="alert"]').should(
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
    cy.get('.toast-stack [role="alert"]').should(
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
      cy.get('.track-row')
        .should('have.css', 'border-top-width', '0px')
        .and('have.css', 'border-bottom-width', '0px');
      cy.get('.track-table-heading').should(
        'have.css',
        'border-bottom-width',
        '1px',
      );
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
    cy.contains('No local matches').should('not.exist');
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
    cy.get('.toast-stack [role="alert"]').should(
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
    cy.contains('dialog button', 'Add songs').click();
    cy.get('[aria-label="Search results"]').should('not.exist');
    cy.get('[aria-label="Available songs"]')
      .should('contain.text', 'Alpha')
      .and('contain.text', 'Bravo');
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
    cy.get('[aria-label="Search results"]').should(
      'not.contain.text',
      'In playlist:',
    );
    cy.get('[aria-label="Remove missing.wav from playlist"]').click();
    cy.contains('button', 'Save playlist').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'savePlaylist',
      id: playlist.id,
      baseTracks: playlist.tracks,
      name: playlist.name,
      description: playlist.description,
      tracks: [alpha.relativePath, bravo.relativePath, bravo.relativePath],
    });
  });

  it('queues a song and supports keyboard reordering without arrow buttons', () => {
    const playlist = {
      version: 1 as const,
      id: crypto.randomUUID(),
      name: 'Focus',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      image: null,
      description: '',
      tracks: [alpha.relativePath, bravo.relativePath, 'missing.wav'],
    };
    createPlayer({ playlists: [playlist] }).mount(<Playlists />);
    cy.contains('.playlist-open', 'Focus').click();
    cy.get('[aria-label="Edit Focus"]').click();
    cy.get('[aria-label="Move Alpha up"]').should('not.exist');
    cy.get('[aria-label="Move Bravo down"]').should('not.exist');
    cy.get('[aria-label="Add missing.wav to queue"]').should('be.disabled');
    cy.get('[aria-label="Add Alpha to queue"]').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'append',
      trackId: alpha.id,
      placement: 'end',
    });
    cy.get('[aria-label="Reorder Bravo"]').focus().type('{uparrow}');
    cy.get('[aria-label="Reorder Bravo"]').should('be.focused');
    cy.contains('button', 'Save playlist').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'savePlaylist',
      id: playlist.id,
      baseTracks: playlist.tracks,
      name: playlist.name,
      description: playlist.description,
      tracks: [bravo.relativePath, alpha.relativePath, 'missing.wav'],
    });
  });

  it('moves a song-sized placeholder and drops before or after a song', () => {
    const playlist = {
      version: 1 as const,
      id: crypto.randomUUID(),
      name: 'Focus',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      image: null,
      description: '',
      tracks: [alpha.relativePath, bravo.relativePath, 'missing.wav'],
    };
    createPlayer({ playlists: [playlist] }).mount(<Playlists />);
    cy.contains('.playlist-open', 'Focus').click();
    cy.get('[aria-label="Edit Focus"]').click();

    const dataTransfer = new DataTransfer();
    cy.get('[aria-label="Reorder Alpha"]').trigger('dragstart', {
      dataTransfer,
    });
    cy.get('.playlist-drop-placeholder').should('be.visible');
    cy.get('[aria-label="Reorder missing.wav"]').then(($row) => {
      const bounds = $row[0]!.getBoundingClientRect();
      cy.wrap($row).trigger('dragover', {
        dataTransfer,
        clientY: bounds.bottom - 2,
      });
      cy.get('.playlist-drop-placeholder').should(($placeholder) => {
        const placeholder = $placeholder[0]!.getBoundingClientRect();
        const row = $row[0]!.getBoundingClientRect();
        expect(Math.abs(placeholder.height - row.height)).to.be.lessThan(1);
        expect(Math.abs(placeholder.top - row.bottom)).to.be.lessThan(1);
      });
    });
    cy.get('.playlist-drop-placeholder').trigger('drop', { dataTransfer });
    cy.get('.playlist-edit-song').last().should('contain.text', 'Alpha');
    cy.get('.playlist-drop-placeholder').should('not.exist');

    cy.get('[aria-label="Reorder Alpha"]').trigger('dragstart', {
      dataTransfer,
    });
    cy.get('.playlist-drop-placeholder').should('be.visible');
    cy.get('[aria-label="Reorder Bravo"]').then(($row) => {
      const bounds = $row[0]!.getBoundingClientRect();
      cy.wrap($row).trigger('dragover', {
        dataTransfer,
        clientY: bounds.top + 2,
      });
      cy.get('.playlist-drop-placeholder').should(($placeholder) => {
        const placeholder = $placeholder[0]!.getBoundingClientRect();
        const row = $row[0]!.getBoundingClientRect();
        expect(Math.abs(placeholder.bottom - row.top)).to.be.lessThan(1);
      });
    });
    cy.get('.playlist-drop-placeholder').trigger('drop', { dataTransfer });
    cy.get('.playlist-edit-song').first().should('contain.text', 'Alpha');
    cy.get('[aria-label="Reorder Alpha"]').trigger('dragstart', {
      dataTransfer,
    });
    cy.get('.playlist-drop-placeholder').should('be.visible');
    cy.get('[aria-label="Reorder Alpha"]').trigger('dragend', {
      dataTransfer,
      force: true,
    });
    cy.get('.playlist-drop-placeholder').should('not.exist');
    cy.get('.playlist-edit-song').first().should('contain.text', 'Alpha');
    cy.contains('button', 'Save playlist').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'savePlaylist',
      id: playlist.id,
      baseTracks: playlist.tracks,
      name: playlist.name,
      description: playlist.description,
      tracks: playlist.tracks,
    });
  });

  it('keeps playlist controls fixed while scrolling songs and adding songs', () => {
    cy.viewport(1000, 700);
    const playlist = {
      version: 1 as const,
      id: crypto.randomUUID(),
      name: 'Focus',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      image: null,
      description: 'A long playlist description. '.repeat(60),
      tracks: Array(25).fill(alpha.relativePath),
    };
    createPlayer({ playlists: [playlist] }).mount(<Playlists />);
    cy.contains('.playlist-open', 'Focus').click();
    cy.get('[aria-label="Focus songs"]').should(($list) => {
      expect($list[0]!.scrollHeight).to.be.greaterThan($list[0]!.clientHeight);
    });
    cy.get('.playlist-hero').then(($hero) => {
      const top = $hero[0]!.getBoundingClientRect().top;
      cy.get('[aria-label="Focus songs"]').scrollTo('bottom');
      cy.get('.playlist-hero').should(($after) => {
        expect($after[0]!.getBoundingClientRect().top).to.equal(top);
      });
    });
    cy.get('dialog').should(($dialog) => {
      expect($dialog[0]!.scrollTop).to.equal(0);
      expect($dialog[0]!.scrollHeight).to.be.at.most(
        $dialog[0]!.clientHeight + 1,
      );
    });
    cy.get('[aria-label="Edit Focus"]').click();
    cy.contains('dialog button', 'Add songs').click();
    cy.get('[aria-label="Search songs"]').should('be.visible');
    cy.contains('button', 'Save playlist').should('be.visible');
    cy.get('[aria-label="Selected songs"]').should(($list) => {
      expect($list[0]!.scrollHeight).to.be.greaterThan($list[0]!.clientHeight);
    });
    cy.get('dialog').should(($dialog) => {
      expect($dialog[0]!.scrollHeight).to.be.at.most(
        $dialog[0]!.clientHeight + 1,
      );
    });
    cy.viewport(850, 620);
    cy.contains('button', 'Save playlist').should('be.visible');
    cy.get('.playlist-song-search')
      .should(($search) => {
        expect($search[0]!.scrollHeight).to.be.greaterThan(
          $search[0]!.clientHeight,
        );
      })
      .scrollTo('bottom');
    cy.get('[aria-label="Add Bravo to playlist"]').should('be.visible');
    cy.get('dialog').should(($dialog) => {
      expect($dialog[0]!.scrollHeight).to.be.at.most(
        $dialog[0]!.clientHeight + 1,
      );
    });
  });

  it('keeps the playlist dialog below the title bar at minimum window size', () => {
    cy.viewport(850, 620);
    const playlist = {
      version: 1 as const,
      id: crypto.randomUUID(),
      name: 'Focus',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      image: null,
      description: '',
      tracks: Array(25).fill(alpha.relativePath),
    };
    createPlayer({ playlists: [playlist] }).mount(<Library />);
    cy.contains('nav button', 'Playlists').click();
    cy.contains('.playlist-open', 'Focus').click();
    cy.get('[aria-label="Edit Focus"]').click();
    cy.contains('dialog button', 'Add songs').click();
    cy.get('.app-titlebar').then(($header) => {
      cy.get('dialog').should(($dialog) => {
        expect($dialog[0]!.getBoundingClientRect().top).to.be.at.least(
          $header[0]!.getBoundingClientRect().bottom,
        );
        expect($dialog[0]!.scrollHeight).to.be.at.most(
          $dialog[0]!.clientHeight + 1,
        );
      });
    });
    cy.get('[aria-label="Search songs"]').should('be.visible');
    cy.contains('dialog button', 'Save playlist').should('be.visible');
    cy.get('[aria-label="Selected songs"]').should(($list) => {
      expect($list[0]!.scrollHeight).to.be.greaterThan($list[0]!.clientHeight);
    });
  });

  it('downloads online results into the playlist and preserves edits when they arrive', () => {
    cy.clock(0, ['setTimeout', 'clearTimeout']);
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
    const online: OnlineSong = {
      provider: 'deezer',
      id: 925118,
      title: 'Online song',
      artist: 'Online artist',
      album: 'Online album',
      duration: 238,
      sourceUrl: 'https://www.deezer.com/track/925118',
    };
    const downloaded = {
      ...alpha,
      id: 'a'.repeat(64),
      relativePath: 'Online song.mp3',
      title: online.title,
      artist: online.artist,
      album: online.album,
    };
    const player = createPlayer({ playlists: [playlist] });
    player.searchOnlineSongs.resolves({ cancelled: false, matches: [online] });
    player.mount(<Playlists />);
    cy.contains('.playlist-open', 'Focus').click();
    cy.get('dialog').then(($dialog) => {
      cy.get('[aria-label="Edit Focus"]').click();
      cy.get('dialog').should(($editing) => {
        expect($editing[0]).to.equal($dialog[0]);
      });
    });
    cy.get('[aria-label="Remove Alpha from playlist"]').click();
    cy.contains('dialog button', 'Add songs').click();
    cy.get('[aria-label="Search songs"]').type('Online');
    cy.tick(500);
    cy.contains('.online-song', 'Online song').click();
    cy.get('@execute')
      .should('have.been.calledWithExactly', {
        type: 'downloadSong',
        title: online.title,
        artist: online.artist,
        album: online.album,
        playlistId: playlist.id,
      })
      .and('not.have.been.calledWithMatch', { type: 'append' })
      .and('not.have.been.calledWithMatch', { type: 'playNow' });
    const updatedTracks = [...playlist.tracks, downloaded.relativePath];
    cy.then(() =>
      player.publish({
        ...player.state,
        tracks: [...player.state.tracks, downloaded],
        playlists: [{ ...playlist, tracks: updatedTracks }],
      }),
    );
    cy.get('[aria-label="Selected songs"]')
      .should('contain.text', 'Online song')
      .and('not.contain.text', 'Alpha');
    cy.contains('button', 'Save playlist').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'savePlaylist',
      id: playlist.id,
      baseTracks: updatedTracks,
      name: playlist.name,
      description: playlist.description,
      tracks: [bravo.relativePath, downloaded.relativePath],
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
    cy.get('.playlist-hero-artwork').then(($artwork) => {
      cy.get('.playlist-hero-content').then(($details) => {
        expect($artwork[0]!.getBoundingClientRect().right).to.be.lessThan(
          $details[0]!.getBoundingClientRect().left,
        );
      });
    });
    const dataTransfer = new DataTransfer();
    cy.get('[aria-label="Reorder missing.wav"] > span')
      .first()
      .trigger('dragstart', { dataTransfer });
    cy.get('[aria-label="Selected songs"] .playlist-edit-song')
      .first()
      .then(($row) => {
        const clientY = $row[0]!.getBoundingClientRect().top + 2;
        cy.wrap($row)
          .trigger('dragover', { dataTransfer, clientY })
          .trigger('drop', { dataTransfer, clientY });
      });
    cy.get('[aria-label="Selected songs"] .playlist-edit-song')
      .first()
      .should('contain.text', 'Missing: missing.wav');
    cy.get('[aria-label="Reorder Bravo"]').focus().type('{uparrow}');
    cy.get('[aria-label="Reorder Bravo"]').should('be.focused');
    cy.get('[aria-label="Selected songs"] .playlist-edit-song')
      .eq(1)
      .should('contain.text', 'Bravo');
    cy.get('[aria-label="Reorder missing.wav"]').focus().type('{uparrow}');
    cy.viewport(640, 700);
    cy.get('dialog').then(($dialog) => {
      expect($dialog[0]!.getBoundingClientRect().width).to.be.at.most(600);
    });
    cy.get('.playlist-hero').then(($hero) => {
      cy.get('[aria-label="Selected songs"]').then(($songs) => {
        expect($hero[0]!.getBoundingClientRect().bottom).to.be.lessThan(
          $songs[0]!.getBoundingClientRect().top,
        );
      });
    });
    cy.contains('button', 'Save playlist').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'savePlaylist',
      id: playlist.id,
      baseTracks: playlist.tracks,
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
    cy.get('.toast-stack [role="alert"]').should(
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

  it('creates a playlist containing the selected song and keeps the form on failure', () => {
    const player = createPlayer();
    player.mount(<Library />);
    cy.get('[aria-label="Play Alpha"]').rightclick();
    cy.contains('[role="menuitem"]', 'Add to playlist').click();
    cy.get('dialog').should('contain.text', 'No playlists yet');
    cy.contains('dialog button', 'New playlist').click();
    cy.contains('dialog label', 'Playlist name')
      .find('input')
      .type('Favorites');
    cy.then(() => player.execute.rejects(new Error('Cannot create playlist')));
    cy.contains('dialog button', 'Create playlist').click();
    cy.get('.toast-stack [role="alert"]').should(
      'contain.text',
      'Cannot create playlist',
    );
    cy.contains('dialog label', 'Playlist name')
      .find('input')
      .should('have.value', 'Favorites');
    cy.then(() => player.execute.resolves());
    cy.contains('dialog button', 'Create playlist').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'savePlaylist',
      name: 'Favorites',
      description: '',
      tracks: [alpha.relativePath],
    });
    cy.get('dialog').should('not.exist');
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
    cy.get('[aria-label="Play Focus"]').should('be.visible').click();
    cy.get('@execute').should('have.been.calledWithExactly', {
      type: 'playPlaylist',
      playlistId: playlist.id,
    });
    cy.get('[aria-label="Add Focus to queue"]').should('be.visible').click();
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
