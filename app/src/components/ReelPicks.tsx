import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import './tokens.css';
import { ALL_GENRES, type Source } from './types';
import { buildGenres, inGenre } from './catalog';
import { creatorsOf } from '../creators-lib.js';
import { useReelPicks } from '../useReelPicks';
import { bySource, toggleSelect, visiblePicks } from '../social-lib.js';
import { SOURCE_EMPTY, SourceFilter, sourceCounts } from './SourceFilter';
import { useSocial } from '../useSocial';
import { LoginScreen } from './LoginScreen';
import { UsernameGate } from './UsernameGate';
import { HeaderActions, ShareBar, Toast } from './ShareMode';
import { SearchOverlay } from './SearchOverlay';
import { FriendPicker } from './FriendPicker';
import { FriendsPanel, type FriendsTab } from './FriendsPanel';
import { GenreScreen } from './GenreScreen';
import { BrowseScreen } from './BrowseScreen';
import { TitleOverlay, type TitleEnv } from './titles';
import { PersonPage } from './People';
import type { PersonRef } from './MovieOverlay';
import { AccountMenu, PasteForm } from './AccountMenu';
import { ConnectExtension, connectPending } from './ConnectExtension';

export const ReelPicks = () => {
  const reduce = useReducedMotion();
  const rp = useReelPicks();
  const social = useSocial(rp.user, rp.rawOf);
  const { profile, profileError, claimUsername } = social;
  const [browsing, setBrowsing] = useState(false);
  const [genre, setGenre] = useState(ALL_GENRES);
  const [creator, setCreator] = useState(''); // "@handle" tapped on the genre home; Browse opens with it selected
  const [connecting, setConnecting] = useState(connectPending);
  const prevUser = useRef(rp.user);
  useEffect(() => { if (prevUser.current && !rp.user) setConnecting(false); prevUser.current = rp.user; }, [rp.user]); // signed out: drop a pending connect
  const [searching, setSearching] = useState(false); // the Search overlay
  const [openId, setOpenId] = useState<string | null>(null);
  const open = rp.movies.find((m) => m.id === openId) ?? null;
  const [person, setPerson] = useState<PersonRef | null>(null); // a person page opened from a cast name in the details overlay (own modal layer)
  const openSearch = () => { setOpenId(null); setSearching(true); };
  const closeSearch = useCallback(() => { setSearching(false); requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-search]')?.focus()); }, []); // back to the Search button
  const closeConnect = useCallback(() => setConnecting(false), []);
  const [source, setSource] = useState<Source>('all'); // applied before genres, search, tabs and shelves
  const all = rp.movies;
  const movies = bySource(all, source);
  const genres = buildGenres(movies);
  const creators = useMemo(() => creatorsOf(all), [all]); // your own picks, any source (shared picks carry no creator)
  const filter = (counts: Record<Source, number>) => <SourceFilter value={source} onChange={setSource} counts={counts} />;
  // Browse counts follow the current genre (ignoring the source), like its Unwatched/Watched counts; the genre home counts everything.
  const browseFilter = (g: string) => filter(sourceCounts(all.filter((m) => inGenre(m, g))));

  // Share mode: `selecting` while ticking posters, then the friend picker. Selection lives here so it survives scrolling and genre changes.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [picker, setPicker] = useState(false);
  const [panel, setPanel] = useState<FriendsTab | null>(null);
  const toggle = useCallback((id: string) => setSelected((s) => toggleSelect(s, id)), []);
  // Only ticked picks that are on screen count and get sent (BrowseScreen reports what is shown: source filter, genre, search). Hidden ticks stay remembered. Deleted picks are never "shown".
  const [visible, setVisible] = useState<string[]>([]);
  const onVisible = useCallback((ids: string[]) => setVisible((p) => (p.length === ids.length && p.every((x, i) => x === ids[i]) ? p : ids)), []);
  const picked = useMemo(() => visiblePicks(selected, visible), [selected, visible]);
  // Focus after the commit (the dialog's own focus restore targets a button that is gone): picker closed -> bar button, sent -> header Share.
  const [refocus, setRefocus] = useState('');
  useEffect(() => { if (refocus && !picker) { document.querySelector<HTMLElement>(refocus)?.focus(); setRefocus(''); } }, [refocus, picker]);
  const focusSoon = setRefocus;
  const closePicker = () => { setPicker(false); focusSoon('[data-next]'); }; // the bar's button was unmounted while the picker was open
  const cancelShare = () => { setSelecting(false); setSelected(new Set()); setPicker(false); };
  const unavailable = profileError ? 'Friends are unavailable right now. Check your connection and try again.' : !profile ? 'Friends are unavailable until you have a username.' : undefined;

  const go = (g?: string, c = '') => { if (g) setGenre(g); setCreator(c); setBrowsing(!!g); if (!g) cancelShare(); };
  const onShare = () => {
    setOpenId(null);
    if (selecting) return cancelShare();
    if (unavailable) return setPanel('find'); // explains why
    setSelecting(true);
    if (!browsing) { setSource('all'); go(ALL_GENRES); } // the genre home has no tiles to tick: open All, already picking
  };
  const send = async (toUid: string) => {
    const f = social.friends.find((x) => x.uid === toUid);
    if (!f) throw new Error('That friend is no longer in your list.');
    const r = await social.sendPicks(toUid, [...picked]);
    cancelShare();
    focusSoon('[data-share]');
    rp.setMessage(r.sent === 0 ? `Nothing new to send to @${f.username} (already sent, or no longer friends)`
      : `Sent ${r.sent} ${r.sent === 1 ? 'pick' : 'picks'} to @${f.username}${r.notDelivered ? `. ${r.notDelivered} not delivered (already sent, or no longer friends)` : ''}`);
  };
  useEffect(() => { // Esc leaves share mode (a sheet or the search box handles its own Esc first)
    if (!selecting || picker || panel || searching) return;
    // not when something else already took the Esc: a focused input, an open genre/sort/account menu (aria-expanded), a handled event
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName) && !document.querySelector('[aria-expanded="true"]')) cancelShare(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [selecting, picker, panel, searching]);
  const fade = {
    initial: { opacity: 0, y: reduce ? 0 : 10 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0, y: reduce ? 0 : -6 },
    transition: { duration: 0.24, ease: [0.23, 1, 0.32, 1] as const },
  };

  const account = rp.user && (<>
    <HeaderActions selecting={selecting} pending={social.incoming.length} onSearch={openSearch} onShare={onShare} onFriends={() => setPanel('find')} />
    <AccountMenu
      name={rp.user.displayName ?? ''} email={rp.user.email ?? ''} settings={rp.settings} services={rp.allServices} posts={rp.posts}
      onAdd={rp.addReel} onDismiss={rp.dismissPost} onRegion={rp.setRegion} onService={rp.setService} onSignOut={rp.signOut}
    />
  </>);
  const empty = all.length && source !== 'all' ? (
    <div className="max-w-[34rem]">
      <h2 className="rp-display text-[22px] font-medium">{SOURCE_EMPTY[source].h}</h2>
      <p className="mb-4 mt-2 text-[14.5px] leading-relaxed text-[var(--rp-muted)]">{SOURCE_EMPTY[source].p}</p>
      <button type="button" onClick={() => setSource('all')} className="inline-flex min-h-11 items-center rounded-full border border-[var(--rp-line-strong)] px-5 text-[14px] font-medium hover:bg-white/[0.06]">Show all</button>
    </div>
  ) : (
    <div className="max-w-[34rem] rounded-2xl border border-[var(--rp-line)] bg-[var(--rp-surface)] p-6">
      <h2 className="rp-display text-[22px] font-medium">No picks yet</h2>
      <p className="mb-5 mt-2 text-[14.5px] leading-relaxed text-[var(--rp-muted)]">
        On Android, install this app from the browser menu (Add to Home screen), then tap Share on an Instagram reel and choose ReelPicks. On a computer, paste a reel link here.
      </p>
      <PasteForm onAdd={rp.addReel} />
    </div>
  );

  const screen = rp.user === undefined || (rp.user && (!rp.loaded || (profile === undefined && !profileError))) ? 'wait' : !rp.user ? 'login' : profile === null ? 'username' : browsing ? 'browse' : 'genres';

  useEffect(() => { if (screen !== 'browse' && selecting) cancelShare(); if (!rp.user) { setPanel(null); setPicker(false); setSearching(false); setPerson(null); setOpenId(null); setSource('all'); go(); } }, [screen, rp.user]); // eslint-disable-line react-hooks/exhaustive-deps -- leaving the view clears the picks

  useEffect(() => { // `/` opens Search from the genre home and Browse (not while typing, or under another layer)
    if (screen !== 'genres' && screen !== 'browse') return;
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable || searching || picker || panel || connecting || openId || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      openSearch();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [screen, searching, picker, panel, connecting, openId]); // eslint-disable-line react-hooks/exhaustive-deps -- openSearch only calls setters

  return (
    <div className="rp relative min-h-screen w-full overflow-x-hidden">
      <AnimatePresence mode="wait" initial={false}>
        {screen === 'login' && (
          <motion.div key="login" {...fade}>
            <LoginScreen onSignIn={rp.signIn} error={rp.message} />
          </motion.div>
        )}
        {screen === 'username' && (
          <motion.div key="username" {...fade}>
            <UsernameGate onClaim={claimUsername} />
          </motion.div>
        )}
        {screen === 'genres' && (
          <motion.div key="genres" {...fade}>
            <GenreScreen
              userName={rp.user?.displayName ?? ''} movies={movies} genres={genres} account={account} empty={empty} filter={all.length > 0 && filter(sourceCounts(all))} creators={source === 'shared' ? [] : creators} onCreator={(h) => go(ALL_GENRES, h)}
              onPick={(g) => go(g)} onShowAll={() => go(ALL_GENRES)}
            />
          </motion.div>
        )}
        {screen === 'browse' && (
          <motion.div key="browse" {...fade}>
            <BrowseScreen
              movies={movies} genres={genres} initialGenre={genre} creators={creators} initialCreator={creator} onOpenSearch={openSearch} strip={browseFilter} source={source} onSource={setSource} myServices={rp.settings.services} account={account}
              onOpen={(m) => setOpenId(m.id)} selecting={selecting} selected={selected} onSelect={toggle} onVisible={onVisible} onBack={() => go()} onToggleWatched={rp.toggleWatched}
            />
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {open && !selecting && (
          <TitleOverlay key={open.id} movie={open} myServices={rp.settings.services} onClose={() => setOpenId(null)} onToggleWatched={rp.toggleWatched} onRemove={rp.removeMovie} onPerson={setPerson} paused={!!person} />
        )}
      </AnimatePresence>
      {person && rp.user && (
        <PersonPage who={person} onClose={() => setPerson(null)} env={{
          movies: all, ownedIds: rp.ownedIds, myServices: rp.settings.services, region: rp.settings.region, friends: social.friends, unavailable, rawOf: rp.rawOf,
          onAdd: rp.addMovie, sendRaws: social.sendRaws, onToggleWatched: rp.toggleWatched, onRemove: rp.removeMovie, message: rp.message, setMessage: rp.setMessage,
          onFindFriends: () => { setPerson(null); setOpenId(null); setPanel('find'); },
        } satisfies TitleEnv} />
      )}
      {selecting && screen === 'browse' && !picker && <ShareBar count={picked.size} hidden={selected.size - picked.size} onNext={() => setPicker(true)} onCancel={cancelShare} />}
      {picker && <FriendPicker friends={social.friends} picked={picked} unavailable={unavailable} onSend={send} onClose={closePicker} onFindFriends={() => { setPicker(false); setPanel('find'); }} />}
      {panel && <FriendsPanel social={social} unavailable={unavailable} initialTab={social.incoming.length ? 'requests' : panel} onClose={() => setPanel(null)} />}
      {connecting && rp.user && <ConnectExtension user={rp.user} onClose={closeConnect} />}
      {searching && rp.user && (
        <SearchOverlay
          movies={all} ownedIds={rp.ownedIds} myServices={rp.settings.services} region={rp.settings.region}
          friends={social.friends} unavailable={unavailable} rawOf={rp.rawOf} onAdd={rp.addMovie} sendRaws={social.sendRaws}
          onToggleWatched={rp.toggleWatched} onRemove={rp.removeMovie} message={rp.message} setMessage={rp.setMessage}
          onFindFriends={() => { setSearching(false); setPanel('find'); }} onClose={closeSearch}
        />
      )}
      {rp.message && screen !== 'login' && !searching && !person && ( // while searching, the overlay shows the toast itself (the top layer hides this one)
        <Toast message={rp.message} onDismiss={() => rp.setMessage('')} className={selecting ? 'bottom-[calc(88px+env(safe-area-inset-bottom))]' : 'bottom-[max(16px,env(safe-area-inset-bottom))]'} />
      )}
    </div>
  );
};
