import { useEffect, useRef, useState, type ComponentProps, type FC, type ReactNode } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Check, Film, Plus, Share2, Star } from 'lucide-react';
import { MovieOverlay, type PersonRef, type PeopleByName } from './MovieOverlay';
import { FriendPicker } from './FriendPicker';
import { norm } from './catalog';
import type { Movie } from './types';
import type { Friend } from '../useSocial';
import { toMovie, type Raw } from '../movie';
import { credits, details, tmdbEnabled, toRawMovie } from '../tmdb';
import { SHARED } from '../social-lib.js';
import { creditPeople, remember as rememberIn } from '../people-lib.js';

/** Everything a layer that lists titles needs from the app (search overlay and person page share it). */
export interface TitleEnv {
  movies: Movie[]; ownedIds: Set<string>; myServices: string[]; region: string;
  friends: Friend[]; unavailable?: string;
  rawOf: (id: string) => Raw | undefined;
  onAdd: (raw: Raw) => Promise<boolean>;
  sendRaws: (toUid: string, raws: Raw[]) => Promise<{ sent: number; notDelivered: number }>;
  onToggleWatched: (id: string) => void; onRemove: (id: string) => void;
  message: string; setMessage: (m: string) => void;
  onFindFriends: () => void;
}

export interface Card { key: string; mediaType: 'movie' | 'tv'; tmdbId: number; title: string; year: number | null; posterUrl: string | null; rating: number }
export const cardOf = (m: Movie): Card => ({ key: m.id, mediaType: m.mediaType, tmdbId: m.tmdbId, title: m.title, year: m.year || null, posterUrl: m.poster || null, rating: m.rating });

const kind = (t: 'movie' | 'tv') => (t === 'tv' ? 'Series' : 'Movie');
export const Meta: FC<{ year: number | null; type: 'movie' | 'tv'; rating: number }> = ({ year, type, rating }) => (
  <span className="bs-sub">{[year || null, kind(type)].filter(Boolean).join(' · ')}{rating > 0 && <><span aria-hidden> · </span><Star size={11} fill="currentColor" aria-hidden />{rating.toFixed(1)}</>}</span>
);

// name -> TMDB id and photo, remembered from search hits and credits so My picks chips and cast lists show a photo once one was seen
export const photoCache = new Map<string, { id: number; photoUrl: string | null }>();
/** Search hits only fill empty entries (namesakes: the most popular hit stays); a title's own credits overwrite. */
export const remember = (ps: { id: number; name: string; photoUrl: string | null }[], overwrite = false) => rememberIn(photoCache, ps, norm, overwrite);

/** Cast photos for a title: fetched once on open, aborted on close, silent on failure (initials stay). */
function useCredits(mediaType: 'movie' | 'tv', id: number): PeopleByName | undefined {
  const [by, setBy] = useState<PeopleByName>();
  useEffect(() => {
    if (!tmdbEnabled || !id) return;
    const ac = new AbortController();
    credits(mediaType, id, ac.signal).then((x: unknown) => {
      if (ac.signal.aborted) return;
      const ps = creditPeople(x) as { id: number; name: string; photoUrl: string | null }[];
      remember(ps, true);
      setBy(Object.fromEntries(ps.map((p) => [norm(p.name), { id: p.id, photoUrl: p.photoUrl }])));
    }, () => {}); // aborted or failed: the initials stay
    return () => ac.abort();
  }, [mediaType, id]);
  return by;
}

/** MovieOverlay plus live cast photos. A direct child of AnimatePresence still gets its presence context. */
export const TitleOverlay: FC<ComponentProps<typeof MovieOverlay>> = (props) => <MovieOverlay {...props} people={useCredits(props.movie.mediaType, props.movie.tmdbId)} />;

/** Open / Add / Share for title cards, over the details overlay and the friend picker (both rendered in `layers`, inside the caller's dialog so they stay on top). */
export function useTitles(env: TitleEnv, onPerson: (p: PersonRef) => void, paused: boolean) {
  const { movies, ownedIds, region, rawOf, onAdd, sendRaws, friends, unavailable, onFindFriends, onToggleWatched, onRemove, setMessage: say } = env;
  const [detail, setDetail] = useState<{ id: string; movie?: Movie; raw?: Raw } | null>(null); // movie/raw: a TMDB title not (yet) in your picks
  const [share, setShare] = useState<{ raw: Raw; title: string; id: string } | null>(null);
  const [busy, setBusy] = useState<Set<string>>(() => new Set());
  const cache = useRef(new Map<string, Promise<{ raw: Raw; movie: Movie }>>()); // the promise, so Open/Add/Share at once fetch a title only once
  const wanted = useRef(''); // latest card the user asked to open: a late answer for an older tap must not open
  const life = useRef<AbortController | null>(null); // aborts the details calls when the layer closes
  useEffect(() => { life.current = new AbortController(); return () => life.current?.abort(); }, []);

  const owned = (key: string) => key.startsWith(SHARED) || ownedIds.has(key); // a received pick (only listed under "In your picks") has nothing to add; // Firestore's local snapshot updates this before addMovie resolves, and again after a Remove
  const fetchDetails = (c: Card) => {
    let p = cache.current.get(c.key);
    if (!p) {
      p = details(c.mediaType, c.tmdbId, life.current?.signal).then((d: unknown) => {
        const raw = toRawMovie(d, c.mediaType) as Raw;
        return { raw, movie: toMovie(raw, c.key, region) };
      });
      cache.current.set(c.key, p);
      p.catch(() => cache.current.delete(c.key)); // a failed fetch can be tried again
    }
    return p;
  };
  const withDetails = async (c: Card, what: string, go: (e: { raw: Raw; movie: Movie }) => void | Promise<void>) => {
    const k = `${what}:${c.key}`;
    if (busy.has(k)) return;
    setBusy((s) => new Set(s).add(k));
    try { await go(await fetchDetails(c)); }
    catch { if (!life.current?.signal.aborted) say(`Could not load “${c.title}”. Check your connection and try again.`); }
    finally { setBusy((s) => { const n = new Set(s); n.delete(k); return n; }); }
  };
  const add = async (title: string, raw: Raw) => { if (await onAdd(raw)) say(`Added “${title}” to your picks`); };
  const addCard = (c: Card) => withDetails(c, 'add', ({ raw }) => add(c.title, raw));
  // Your own pick never waits on TMDB: its Movie and raw are already here.
  const shareCard = (c: Card) => {
    const mine = owned(c.key) && rawOf(c.key);
    return mine ? setShare({ raw: mine, title: c.title, id: c.key }) : withDetails(c, 'share', ({ raw }) => setShare({ raw, title: c.title, id: c.key }));
  };
  const openCard = (c: Card) => {
    wanted.current = c.key;
    if (owned(c.key)) return setDetail({ id: c.key });
    return withDetails(c, 'open', ({ movie, raw }) => { if (wanted.current === c.key) setDetail({ id: c.key, movie, raw }); });
  };
  const shareOwn = (m: Movie) => { const raw = rawOf(m.id); if (raw) setShare({ raw, title: m.title, id: m.id }); else say(`Could not share “${m.title}”.`); };
  const openOwn = (id: string) => setDetail({ id });

  const send = async (toUid: string) => {
    const f = friends.find((x) => x.uid === toUid);
    if (!f || !share) throw new Error('That friend is no longer in your list.');
    const r = await sendRaws(toUid, [share.raw]);
    setShare(null);
    say(r.sent ? `Sent “${share.title}” to @${f.username}` : `“${share.title}” was not sent to @${f.username} (already sent, or no longer friends)`);
  };

  const open = detail && (movies.find((m) => m.id === detail.id) ?? detail.movie); // a title you own shows your copy, so Remove/Watched work
  const addable = open && !open.shared && !owned(open.id) && !!detail?.raw;
  const layers: ReactNode = (
    <>
      <AnimatePresence>
        {open && (
          <TitleOverlay key={open.id} movie={open} myServices={env.myServices} onClose={() => setDetail(null)} onToggleWatched={onToggleWatched} onRemove={addable ? undefined : onRemove}
            onAdd={addable ? () => void add(open.title, detail!.raw!) : undefined} onPerson={onPerson} paused={paused} />
        )}
      </AnimatePresence>
      {share && <FriendPicker friends={friends} picked={new Set([share.id])} unavailable={unavailable} onSend={send} onClose={() => setShare(null)} onFindFriends={onFindFriends} />}
    </>
  );
  return { owned, busy, addCard, shareCard, openCard, shareOwn, openOwn, layers, active: !!detail || !!share };
}

/** Poster tiles with Add / "In your picks" and Share. `dim`: a new request is in flight. */
export const Tiles: FC<{ cards: Card[]; t: ReturnType<typeof useTitles>; dim?: boolean }> = ({ cards, t, dim }) => (
  <ul className="so-grid" data-busy={dim || undefined}>
    {cards.map((c) => {
      const have = t.owned(c.key);
      const wait = [...t.busy].some((k) => k.endsWith(`:${c.key}`));
      return (
        <li key={c.key} className="so-tile" data-key={c.key} data-have={have || undefined} data-wait={wait || undefined} aria-busy={wait || undefined}>
          <button type="button" className="bs-card so-open" data-hit onClick={() => t.openCard(c)} aria-label={`${c.title}${c.year ? `, ${c.year}` : ''}, ${kind(c.mediaType)}${have ? '. In your picks' : ''}. Open details`}>
            <span className="bs-lift"><span className="bs-poster" style={{ borderRadius: 10 }}>
              {c.posterUrl ? <img src={c.posterUrl} alt="" loading="lazy" decoding="async" draggable={false} /> : <span className="so-noposter"><Film size={26} aria-hidden /></span>}
              {have && <span className="so-have" aria-hidden><Check size={14} strokeWidth={3} /></span>}
            </span></span>
            <span className="bs-title">{c.title}</span>
            <Meta year={c.year} type={c.mediaType} rating={c.rating} />
          </button>
          <div className="so-acts">
            {have ? <span className="sh-small is-state so-in"><Check size={14} aria-hidden /> In your picks</span>
              : <button type="button" className="sh-small" disabled={t.busy.has(`add:${c.key}`)} aria-label={`Add ${c.title} to my picks`} onClick={() => t.addCard(c)}><Plus size={14} aria-hidden /> {t.busy.has(`add:${c.key}`) ? 'Adding…' : 'Add'}</button>}
            <button type="button" className="so-ico" disabled={t.busy.has(`share:${c.key}`)} aria-label={`Share ${c.title}`} title="Share" onClick={() => t.shareCard(c)}><Share2 size={16} aria-hidden /></button>
          </div>
        </li>
      );
    })}
  </ul>
);
