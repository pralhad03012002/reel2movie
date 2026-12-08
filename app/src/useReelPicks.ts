// Everything the UI needs from Firebase: sign-in, the queue, settings and the saved movies (as UI `Movie`s).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithCustomToken, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  arrayRemove, arrayUnion, collection, deleteDoc, doc, getDoc, onSnapshot, serverTimestamp, setDoc, updateDoc,
  type DocumentReference, type Timestamp,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { extractUrl, isReelUrl } from './lib.js';
import { ownMovie, present, sharedMovie, type Raw } from './movie';
import { capText, mergeMovies, SHARED, wellFormed } from './social-lib.js';

if (import.meta.env.DEV) (window as unknown as { __rp: unknown }).__rp = { auth, signInWithCustomToken }; // lets a dev script sign in; absent from the build

export const UNSUPPORTED = 'Only Instagram reel/post, YouTube Shorts and TikTok video links are supported';

export interface Settings { region: string; services: string[] }
export interface Post { id: string; url: string; status: 'queued' | 'processing' | 'done' | 'failed'; stage?: string; error?: string; createdAt?: Timestamp }

// --- Incoming share (manifest share_target, GET). Android puts the link in `text`. Runs once, at load. ---
let shareNote = '';
{
  const params = new URLSearchParams(location.search);
  if (['url', 'text', 'title'].some((k) => params.has(k))) {
    const shared = extractUrl(params.get('url'), params.get('text'), params.get('title'));
    // sessionStorage keeps it across sign-in and reload until the write is acknowledged; the doc id is fixed here,
    // so a reload retries the same doc instead of queueing a second one.
    if (!shared) shareNote = 'No https link found in what was shared.';
    else if (!isReelUrl(shared)) shareNote = UNSUPPORTED;
    else sessionStorage.setItem('pendingShare', JSON.stringify({ id: crypto.randomUUID(), url: shared }));
    history.replaceState(null, '', location.pathname);
  }
}

const seconds = (t?: Timestamp) => t?.seconds ?? Infinity; // null while a server timestamp is pending

export function useReelPicks() {
  const [user, setUser] = useState<User | null | undefined>(undefined); // undefined = auth not resolved yet
  const [settings, setSettings] = useState<Settings>({ region: 'IN', services: [] });
  const [posts, setPosts] = useState<Post[]>([]);
  const [raws, setRaws] = useState<{ id: string; data: Raw }[]>([]);
  const [sharedRaws, setSharedRaws] = useState<{ id: string; data: Raw }[]>([]); // picks friends sent: users/{me}/shared
  const [ownLoaded, setOwnLoaded] = useState(false);
  const [sharedLoaded, setSharedLoaded] = useState(false);
  const loaded = ownLoaded && sharedLoaded; // both lists in, so received picks do not pop in after an empty state
  const [message, setMessage] = useState(shareNote);
  const userDoc = useRef<DocumentReference | null>(null);
  const adding = useRef(new Set<string>()); // ids this session already tried to add
  const fail = (e: unknown) => setMessage(e instanceof Error ? e.message : String(e));

  const queue = useCallback(async (url: string, source: 'paste' | 'share_target', ref = doc(collection(userDoc.current!, 'processingPosts'))) => {
    try {
      await setDoc(ref, { url, source, status: 'queued', createdAt: serverTimestamp() });
    } catch (e) {
      // A share retried after a reload is refused (posts are not updatable) if the first attempt got through: not an error.
      if (!(await getDoc(ref).catch(() => null))?.exists()) setMessage(`Could not queue ${url}: ${e instanceof Error ? e.message : e}`);
    }
  }, []);

  useEffect(() => {
    let stops: (() => void)[] = [];
    const off = onAuthStateChanged(auth, (u) => {
      stops.forEach((s) => s());
      stops = [];
      setUser(u);
      setSettings({ region: 'IN', services: [] });
      setPosts([]);
      setRaws([]);
      setSharedRaws([]);
      setOwnLoaded(false);
      setSharedLoaded(false);
      if (!u) { userDoc.current = null; return; }
      const ud = (userDoc.current = doc(db, 'users', u.uid));
      let pending: { id: string; url: string } | null = null;
      try { pending = JSON.parse(sessionStorage.getItem('pendingShare') ?? 'null'); } catch { /* malformed */ }
      if (typeof pending?.url !== 'string' || typeof pending.id !== 'string') { pending = null; sessionStorage.removeItem('pendingShare'); }
      if (pending) {
        setMessage('');
        queue(pending.url, 'share_target', doc(ud, 'processingPosts', pending.id)).then(() => sessionStorage.removeItem('pendingShare'));
      }
      stops = [
        onSnapshot(ud, (s) => setSettings({ region: 'IN', services: [], ...s.data() }), fail),
        // ponytail: listens to finished posts too; filter or delete them if the collection grows large.
        onSnapshot(collection(ud, 'processingPosts'), (s) =>
          setPosts(s.docs.map((d) => ({ ...(d.data() as Omit<Post, 'id'>), id: d.id })).sort((a, b) => seconds(a.createdAt) - seconds(b.createdAt))), fail),
        onSnapshot(collection(ud, 'movies'), (s) => {
          // newest first, so a movie recommended again by a new reel moves up
          setRaws(s.docs.map((d) => ({ id: d.id, data: d.data() })).sort((a, b) => seconds(b.data.updatedAt) - seconds(a.data.updatedAt)));
          setOwnLoaded(true);
        }, fail),
        // Newest first; a null createdAt (pending write) sorts first. Malformed docs (a friend can write anything the rules allow) are dropped.
        onSnapshot(collection(ud, 'shared'), (s) => {
          setSharedRaws(s.docs.map((d) => ({ id: d.id, data: d.data() })).filter((r) => wellFormed(r.data)).sort((a, b) => seconds(b.data.createdAt) - seconds(a.data.createdAt)));
          setSharedLoaded(true);
        }, (e) => { setSharedLoaded(true); fail(e); }), // a failing shared read must not hold the own list back
      ];
    });
    return () => { off(); stops.forEach((s) => s()); };
  }, [queue]);

  const movies = useMemo(() => mergeMovies(
    raws.map((r) => ownMovie(r.data, r.id, settings.region)).filter(present),
    sharedRaws.map((r) => sharedMovie(r.data, `${SHARED}${r.id}`, settings.region)).filter(present),
  ), [raws, sharedRaws, settings.region]);
  // The raw movie doc behind a tile (a shared tile: the sender's movie map), for forwarding.
  const rawOf = useCallback((id: string): Raw | undefined =>
    id.startsWith(SHARED) ? sharedRaws.find((r) => `${SHARED}${r.id}` === id)?.data.movie : raws.find((r) => r.id === id)?.data, [raws, sharedRaws]);
  const ownedIds = useMemo(() => new Set(raws.map((r) => r.id)), [raws]); // ids in movies/{id}; a shared copy does not count
  const allServices = useMemo(
    () => [...new Set([...movies.flatMap((m) => m.providers.map((p) => p.name)), ...settings.services])].sort(),
    [movies, settings.services],
  );
  // Own tiles live in movies/{id}, received ones in shared/{docId}.
  const movieRef = (id: string) => id.startsWith(SHARED) ? doc(userDoc.current!, 'shared', id.slice(SHARED.length)) : doc(userDoc.current!, 'movies', id);
  const merge = (data: object) => setDoc(userDoc.current!, data, { merge: true }).catch(fail);

  return {
    user, movies, rawOf, ownedIds, loaded, settings, allServices, message, setMessage,
    posts: posts.filter((p) => p.status !== 'done'), // done = its movies are in the list
    signIn: () => {
      setMessage('');
      return signInWithPopup(auth, new GoogleAuthProvider()).catch((e) => {
        if (e.code === 'auth/popup-blocked') setMessage('Your browser blocked the sign-in popup. Allow popups for this site, then try again.');
        else if (e.code !== 'auth/popup-closed-by-user' && e.code !== 'auth/cancelled-popup-request') setMessage(e.message);
      });
    },
    signOut: () => signOut(auth).catch(fail),
    addReel: (text: string): boolean => {
      const url = extractUrl(text);
      if (!url || !isReelUrl(url)) { setMessage(UNSUPPORTED); return false; }
      setMessage('');
      void queue(url, 'paste');
      return true;
    },
    // Manual add of a TMDB title (raw = toRawMovie). Resolves true when written, false (with a message) if already owned.
    // Own picks beat shared ones: a shared copy stays, the add is still allowed. ponytail: ownedIds is the snapshot, a racing second add is refused by the rules (update path) and reported.
    addMovie: async (raw: Raw): Promise<boolean> => {
      const id = `${raw.mediaType}_${raw.tmdbId}`;
      const already = () => { setMessage(`${raw.title ?? 'That title'} is already in your picks`); return false; };
      if (ownedIds.has(id) || adding.current.has(id)) return already();
      adding.current.add(id); // a second tap before the snapshot arrives
      // The rules cap overview/tagline; a long real TMDB overview is cut here (toRawMovie stays equal to the worker's doc).
      const data = { ...capText(raw), sources: [], watched: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
      try {
        await setDoc(doc(userDoc.current!, 'movies', id), data);
        adding.current.delete(id); // the local snapshot already lists it in ownedIds
        setMessage('');
        return true;
      } catch (e) {
        adding.current.delete(id);
        if ((e as { code?: string }).code === 'permission-denied' && (await getDoc(doc(userDoc.current!, 'movies', id)).catch(() => null))?.exists()) return already();
        fail(e);
        return false;
      }
    },
    dismissPost: (id: string) => deleteDoc(doc(userDoc.current!, 'processingPosts', id)).catch(fail),
    toggleWatched: (id: string) => {
      const m = movies.find((x) => x.id === id);
      if (m) updateDoc(movieRef(id), { watched: !m.watched }).catch(fail);
    },
    removeMovie: (id: string) => deleteDoc(movieRef(id)).catch(fail),
    setRegion: (region: string) => merge({ region }),
    setService: (name: string, on: boolean) => merge({ services: on ? arrayUnion(name) : arrayRemove(name) }),
  };
}
