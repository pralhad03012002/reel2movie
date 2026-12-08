import { useEffect, useId, useMemo, useRef, useState, type FC, type KeyboardEvent } from 'react';
import { Film, Search, SearchX, Share2, WifiOff, X } from 'lucide-react';
import './tokens.css';
import './Share.css';
import './SearchOverlay.css';
import { searchMovies, sortMovies, queryTokens, norm } from './catalog';
import { Hl } from './BrowseScreen';
import { PeopleRow, PersonPage, type Chip } from './People';
import { Meta, Tiles, photoCache, remember, useTitles, type Card, type TitleEnv } from './titles';
import type { PersonRef } from './MovieOverlay';
import { Toast } from './ShareMode';
import type { Movie } from './types';
import { searchMulti, tmdbEnabled, trending } from '../tmdb';
import { makeLatest, resultCards } from '../search-lib.js';
import { peopleFrom, pickPeople } from '../people-lib.js';

type Tab = 'mine' | 'all';
const DEBOUNCE_MS = 300;
const RECENT = 12;

interface Props extends TitleEnv { onClose: () => void }

/** Search layer: a native modal <dialog> (inert page behind, focus trap, Esc) holding the details overlay and the friend picker, so both stay above it. */
export const SearchOverlay: FC<Props> = ({ onClose, ...env }) => {
  const { movies, ownedIds, message, setMessage } = env;
  const id = useId();
  const box = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<Tab>('mine');
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [person, setPerson] = useState<PersonRef | null>(null); // a person page, rendered inside this dialog
  const t = useTitles(env, setPerson, !!person);

  useEffect(() => {
    const d = box.current!;
    d.showModal();
    input.current?.focus();
    return () => { if (d.open) d.close(); };
  }, []);

  // Debounce the TMDB query; an empty box (trending) goes through at once.
  useEffect(() => {
    if (!q.trim()) { setDq(''); return; }
    const t = setTimeout(() => setDq(q.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q]);

  // ---- All movies & shows: one AbortController per query, late or aborted answers are dropped ----
  const [res, setRes] = useState<{ state: 'loading' | 'ok' | 'error'; cards: Card[]; people: Chip[] }>({ state: 'loading', cards: [], people: [] });
  const [retry, setRetry] = useState(0);
  const latest = useState(makeLatest)[0];
  const cache = useRef(new Map<string, { cards: Card[]; people: Chip[] }>());
  useEffect(() => {
    if (tab !== 'all' || !tmdbEnabled) return;
    const hit = cache.current.get(dq);
    if (hit) { setRes({ state: 'ok', ...hit }); return; }
    const r = latest.start();
    setRes((s) => ({ ...s, state: 'loading' }));
    (dq ? searchMulti(dq, r.signal) : trending(r.signal)).then((x: unknown) => {
      if (!r.live()) return;
      const cards = resultCards(x) as Card[];
      const found = peopleFrom(x) as Chip[];
      remember(found as { id: number; name: string; photoUrl: string | null }[]);
      const people = found;
      if (cache.current.size >= 20) cache.current.delete(cache.current.keys().next().value!); // ponytail: oldest-first cap at 20 queries, no LRU
      cache.current.set(dq, { cards, people });
      setRes({ state: 'ok', cards, people });
    }, () => { if (r.live()) setRes({ state: 'error', cards: [], people: [] }); });
    return () => latest.cancel();
  }, [tab, dq, retry, latest]);
  const pending = q.trim() !== dq; // typed, not yet sent
  const loading = pending || res.state === 'loading';
  useEffect(() => { body.current?.scrollTo(0, 0); }, [tab, q, dq]); // a new query starts at the top

  // ---- My picks: the old Browse search over everything you hold, shared picks included ----
  const tokens = useMemo(() => queryTokens(q), [q]);
  const hits = useMemo(() => (tokens.length ? searchMovies(sortMovies(movies, 'popular'), q) : []), [movies, tokens, q]);
  const recent = useMemo(() => sortMovies(movies, 'recent').slice(0, RECENT), [movies]);
  const minePeople: Chip[] = (pickPeople(movies, tokens, norm) as { name: string; count: number }[]).map((p) => ({ name: p.name, ...photoCache.get(norm(p.name)), sub: `${p.count} in your picks` }));
  const rows = tokens.length ? hits : recent.map((movie) => ({ movie, match: undefined }));

  const tabKey = (e: KeyboardEvent) => {
    const to = e.key === 'ArrowRight' || e.key === 'ArrowLeft' ? (tab === 'mine' ? 'all' : 'mine') : e.key === 'Home' ? 'mine' : e.key === 'End' ? 'all' : null;
    if (!to) return;
    e.preventDefault(); setTab(to);
    document.getElementById(`${id}-${to}`)?.focus();
  };
  const toResults = (e: KeyboardEvent) => { if (e.key === 'ArrowDown') { const f = body.current?.querySelector<HTMLElement>('[data-hit]'); if (f) { e.preventDefault(); f.focus(); } } };

  const nMine = tokens.length ? hits.length : movies.length;
  const tabs: [Tab, string, number?][] = [['mine', 'My picks', nMine], ['all', 'All movies & shows']];
  const trimmed = q.trim();
  const summary = tab === 'mine' ? (tokens.length ? `${hits.length} ${hits.length === 1 ? 'match' : 'matches'} in your picks` : '') : loading || res.state !== 'ok' ? '' : dq ? `${res.cards.length} ${res.cards.length === 1 ? 'result' : 'results'} for ${dq}` : 'Trending this week'; // one polite live region, quiet while loading

  return (
    <dialog
      ref={box} className="so" aria-label="Search"
      onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); if (!t.active && !person) onClose(); }} // Esc: the details overlay or the friend picker (above this layer) takes it first
      onClose={(e) => { if (!e.currentTarget.open) onClose(); }} // not the close the StrictMode remount causes
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <header className="so-head">
        <label className="so-field">
          <Search size={18} aria-hidden />
          <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } else toResults(e); }} placeholder="Search movies, shows, people" aria-label="Search" autoComplete="off" spellCheck={false} />
          {q && <button type="button" className="so-clear" aria-label="Clear search" onClick={() => { setQ(''); input.current?.focus(); }}><X size={14} aria-hidden /></button>}
        </label>
        <button type="button" className="sh-x" aria-label="Close search" onClick={onClose}><X size={20} aria-hidden /></button>
      </header>
      <div className="sh-tabs so-tabs" role="tablist" aria-label="Search in" onKeyDown={tabKey}>
        {tabs.map(([t, label, n]) => (
          <button key={t} type="button" role="tab" id={`${id}-${t}`} aria-selected={tab === t} aria-controls={`${id}-panel`} tabIndex={tab === t ? 0 : -1} onClick={() => setTab(t)}>{label}{n !== undefined && <i>{n}</i>}</button>
        ))}
      </div>

      <div className="so-body rp-hide-scroll" ref={body}>
        <p className="so-sr" role="status" aria-live="polite">{summary}</p>
        <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
          {tab === 'mine' ? (
            <>
              <PeopleRow label="People in your picks" chips={minePeople} onOpen={setPerson} />
              {!movies.length ? (
                <div className="sh-empty"><Film size={28} aria-hidden /><p>No picks yet. Save a reel, or add a title from All movies &amp; shows.</p><button type="button" className="sh-ghost" onClick={() => setTab('all')}>Browse all movies &amp; shows</button></div>
              ) : tokens.length && !hits.length ? (
                <div className="sh-empty"><SearchX size={28} aria-hidden /><p>No match for “{trimmed}” in your picks. Try a title, an actor, a director, a year or a creator’s handle.</p><button type="button" className="sh-primary" onClick={() => setTab('all')}>Search “{trimmed}” in all movies &amp; shows</button></div>
              ) : (
                <>
                  <h3 className="sh-sub">{tokens.length ? `${hits.length} ${hits.length === 1 ? 'match' : 'matches'} in your picks` : 'Recent picks'}</h3>
                  <ul className="so-rows">
                    {rows.map(({ movie: m, match }) => (
                      <li key={m.id} className="so-row">
                        <button type="button" className="bs-card so-open" data-hit onClick={() => t.openOwn(m.id)}>
                          <img className="so-thumb" src={m.poster} alt="" loading="lazy" decoding="async" draggable={false} />
                          <span className="so-text">
                            <span className="so-title"><Hl text={m.title} tokens={tokens} /></span>
                            <Meta year={m.year || null} type={m.mediaType} rating={m.rating} />
                            {match && match.label !== 'Title' && <span className="so-why">{match.label}: <Hl text={match.text} tokens={tokens} /></span>}
                            <span className="bs-creators">{m.shared ? <><span className="bs-shared">Shared</span><span className="bs-from">@{m.shared.fromUsername}</span></> : <span className="bs-shared so-mine">Mine</span>}</span>
                          </span>
                        </button>
                        <button type="button" className="so-ico" aria-label={`Share ${m.title}`} title="Share" onClick={() => t.shareOwn(m)}><Share2 size={16} aria-hidden /></button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          ) : (
            <>
              <PeopleRow label="People" chips={loading ? [] : res.people} onOpen={setPerson} />
              {!tmdbEnabled ? (
                <div className="sh-empty"><SearchX size={28} aria-hidden /><p>Searching all movies and shows is not available in this build. Your own picks are still searchable in My picks.</p><button type="button" className="sh-ghost" onClick={() => setTab('mine')}>Back to My picks</button></div>
              ) : res.state === 'error' && !loading ? (
                <div className="sh-empty" role="alert"><WifiOff size={28} aria-hidden /><p>Could not reach the movie database. Check your connection and try again.</p><button type="button" className="sh-ghost" onClick={() => { cache.current.delete(dq); setRetry((n) => n + 1); }}>Try again</button></div>
              ) : loading && !res.cards.length ? (
                <>
                  <p className="so-sr">Loading results</p>
                  <ul className="so-grid" aria-hidden>{Array.from({ length: 12 }, (_, i) => <li key={i} className="so-skel"><span /><i /><i /></li>)}</ul>
                </>
              ) : !res.cards.length ? (
                <div className="sh-empty"><SearchX size={28} aria-hidden /><p>{dq ? `No movies or shows found for “${dq}”. Check the spelling or try fewer words.` : 'Nothing is trending right now. Try again later.'}</p></div>
              ) : (
                <>
                  <h3 className="sh-sub">{loading ? 'Searching…' : dq ? `${res.cards.length} ${res.cards.length === 1 ? 'result' : 'results'} for “${dq}”` : 'Trending this week'}</h3>
                  <Tiles cards={res.cards} t={t} dim={res.state === 'loading'} />
                </>
              )}
            </>
          )}
        </div>
      </div>

      {t.layers}
      {person && <PersonPage env={env} who={person} onClose={() => setPerson(null)} />}
      {message && !person && <Toast autoDismiss message={message} onDismiss={() => setMessage('')} className="bottom-[max(16px,env(safe-area-inset-bottom))]" />}
    </dialog>
  );
};
