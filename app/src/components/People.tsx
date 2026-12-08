import { useEffect, useRef, useState, type FC } from 'react';
import { ArrowLeft, Film, SearchX, WifiOff } from 'lucide-react';
import './tokens.css';
import './Share.css';
import './SearchOverlay.css';
import './People.css';
import { norm } from './catalog';
import { Avatar } from './avatar';
import { ProfileHeader } from './ProfileHeader';
import { Toast } from './ShareMode';
import type { PersonRef } from './MovieOverlay';
import { Tiles, cardOf, remember, useTitles, type TitleEnv } from './titles';
import { person as fetchPerson, searchMulti, tmdbEnabled, imageUrl } from '../tmdb';
import { makeLatest } from '../search-lib.js';
import { filmography, peopleFrom, personByName, picksWith, roles } from '../people-lib.js';

export type Chip = PersonRef & { sub: string };

/** A row of round photo chips (initials when there is no photo). Scrolls sideways; each chip opens that person. */
export const PeopleRow: FC<{ label: string; chips: Chip[]; onOpen: (p: PersonRef) => void }> = ({ label, chips, onOpen }) => {
  if (!chips.length) return null;
  return (
    <section className="pr">
      <h3 className="sh-sub">{label}</h3>
      <ul className="pr-row rp-hide-scroll">
        {chips.map((c) => (
          <li key={c.id ?? c.name}>
            <button type="button" className="pr-chip" data-hit data-person onClick={() => onOpen({ id: c.id, name: c.name, photoUrl: c.photoUrl })} aria-label={`${c.name}${c.sub ? `, ${c.sub}` : ''}. Open profile`}>
              <span className="pr-av">{c.photoUrl ? <img src={c.photoUrl} alt="" loading="lazy" decoding="async" draggable={false} /> : <Avatar name={c.name} seed={c.name} />}</span>
              <span className="pr-name">{c.name}</span>
              {c.sub && <span className="pr-sub">{c.sub}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};

type Loaded = { state: 'loading' } | { state: 'error' | 'none' } | { state: 'ok'; p: any }; // eslint-disable-line @typescript-eslint/no-explicit-any -- untrusted TMDB payload, read defensively
const FILMOGRAPHY_MAX = 30;

/**
 * A person: ProfileHeader (TMDB photo), the picks of yours they are in, and their filmography.
 * Layering: a native modal <dialog> (top layer, focus trap, Esc, focus returns to the opener), and it renders its own details
 * overlay, friend picker, toast and any further person page INSIDE itself, so nothing is hidden behind it. The same component
 * serves the search overlay and the details overlay outside search; closing it is "Back" to whatever opened it.
 */
export const PersonPage: FC<{ env: TitleEnv; who: PersonRef; onClose: () => void }> = ({ env, who, onClose }) => {
  const box = useRef<HTMLDialogElement>(null);
  const [st, setSt] = useState<Loaded>({ state: 'loading' });
  const [retry, setRetry] = useState(0);
  const latest = useState(makeLatest)[0];
  const [child, setChild] = useState<PersonRef | null>(null);
  const t = useTitles(env, setChild, !!child);

  const [opener] = useState(() => document.activeElement as HTMLElement | null); // taken before showModal moves focus
  useEffect(() => {
    const d = box.current!;
    d.showModal();
    return () => { if (d.open) d.close(); if (opener?.isConnected) opener.focus({ preventScroll: true }); }; // an unmounted dialog does not hand focus back itself
  }, [opener]);

  useEffect(() => {
    if (!tmdbEnabled) { setSt({ state: 'error' }); return; }
    const r = latest.start();
    setSt({ state: 'loading' });
    (async () => {
      let id = who.id;
      if (!id) { // opened by name (the stored cast has no ids): the search hit with the same name, or the only person found
        const hit = personByName(peopleFrom(await searchMulti(who.name, r.signal)), who.name) as { id: number } | undefined;
        if (!hit) return null;
        id = hit.id;
      }
      return fetchPerson(id, r.signal);
    })().then((p) => {
      if (!r.live()) return;
          setSt(p ? { state: 'ok', p } : { state: 'none' });
    }, () => { if (r.live()) setSt({ state: 'error' }); });
    return () => latest.cancel();
  }, [who, retry, latest]);

  const p = st.state === 'ok' ? st.p : null;
  const name: string = p?.name || who.name;
  const photo = imageUrl(p?.profile_path, 'w342') ?? who.photoUrl ?? undefined;
  const all = p ? filmography(p.combined_credits, Infinity, p.name) as ReturnType<typeof cardOf>[] : [];
  const film = all.slice(0, FILMOGRAPHY_MAX);
  // your picks: the name you opened it with, TMDB's name, and owned titles in the filmography (so the count agrees with the tiles marked "In your picks")
  const byName = new Set([...picksWith(env.movies, who.name, norm), ...picksWith(env.movies, name, norm)].map((m: { id: string }) => m.id));
  const keys = new Set(film.map((c) => c.key));
  const mine = env.movies.filter((m) => byName.has(m.id) || (keys.has(m.id) && env.ownedIds.has(m.id)));
  const role = p ? (roles(p) as string[]).join(' · ') : '';
  const bio = typeof p?.biography === 'string' ? p.biography.trim() : '';
  if (p) remember([{ id: p.id, name: p.name, photoUrl: imageUrl(p.profile_path, 'w185') }]);

  return (
    <dialog
      ref={box} className="so pp" aria-label={name}
      onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); if (!t.active && !child) onClose(); }} // the details overlay, picker or a deeper person page takes Esc first
      onClose={(e) => { if (!e.currentTarget.open) onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <header className="pp-bar">
        <button type="button" className="pp-back" onClick={onClose}><ArrowLeft size={18} aria-hidden /> Back</button>
      </header>
      <div className="so-body rp-hide-scroll">
        <ProfileHeader name={name} title={name} subtitle={role || undefined} bio={bio || undefined} image={photo}
          stats={[`${mine.length} in your picks`, ...(p ? [`${all.length > FILMOGRAPHY_MAX ? `Top ${FILMOGRAPHY_MAX} of ${all.length}` : all.length} ${all.length === 1 ? 'title' : 'titles'}`] : [])]} />
        <p className="so-sr" role="status" aria-live="polite">{st.state === 'loading' ? '' : st.state === 'ok' ? `${name}: ${mine.length} in your picks, ${film.length} titles` : ''}</p>

        <section>
          <h2 className="sh-sub">In your picks</h2>
          {mine.length ? <Tiles cards={mine.map(cardOf)} t={t} /> : <p className="pp-none">None of your picks lists {name} yet.</p>}
        </section>

        <section>
          <h2 className="sh-sub">Filmography</h2>
          {st.state === 'loading' ? <ul className="so-grid" aria-hidden>{Array.from({ length: 6 }, (_, i) => <li key={i} className="so-skel"><span /><i /><i /></li>)}</ul>
            : st.state === 'error' ? <div className="sh-empty" role="alert"><WifiOff size={28} aria-hidden /><p>{tmdbEnabled ? 'Could not reach the movie database. Check your connection and try again.' : 'The full filmography is not available in this build.'}</p>{tmdbEnabled && <button type="button" className="sh-ghost" onClick={() => setRetry((n) => n + 1)}>Try again</button>}</div>
            : st.state === 'none' ? <div className="sh-empty"><SearchX size={28} aria-hidden /><p>No filmography found for {name}.</p></div>
            : film.length ? <Tiles cards={film} t={t} />
            : <div className="sh-empty"><Film size={28} aria-hidden /><p>No movies or shows listed for {name}.</p></div>}
        </section>
      </div>
      {t.layers}
      {child && <PersonPage env={env} who={child} onClose={() => setChild(null)} />}
      {env.message && !child && <Toast autoDismiss message={env.message} onDismiss={() => env.setMessage('')} className="bottom-[max(16px,env(safe-area-inset-bottom))]" />}
    </dialog>
  );
};
