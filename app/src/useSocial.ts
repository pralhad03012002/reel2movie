// Firebase access for the public profile and the username claim (friends and sharing build on this).
import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { collection, collectionGroup, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, where, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import type { Raw } from './movie';
import { acceptOps, cancelOrDeclineOps, claimOps, prefixRange, requestOps, shareOps, tally, uniqueRaws, unfriendOps, usernameKey, validUsername } from './social-lib.js';

export interface Profile { uid: string; username: string; name: string }
export type ClaimResult = 'ok' | 'taken' | 'invalid';
export interface Friend { uid: string; username: string; name: string }
export interface FriendRequest { fromUid: string; fromUsername: string; fromName: string }
export type FriendState = 'none' | 'requested' | 'incoming' | 'friends' | 'self';
export const NAME_MAX = 60;
export const clipName = (s: string) => [...s].slice(0, NAME_MAX).join(''); // by code point, so emoji are not cut in half

export function useSocial(user: User | null | undefined, rawOf: (id: string) => Raw | undefined) {
  // Tagged with its uid so a uid switch can never show the previous user's profile.
  const [p, setP] = useState<{ uid: string; value: Profile | null } | undefined>(undefined);
  // Listener failed (rules not deployed, network): fail open. The app stays usable, social features need `profile` non-null.
  const [profileError, setProfileError] = useState(false);
  // True after any social listener failed (rules/index not deployed, network): the UI can say friends are unavailable.
  const [socialError, setSocialError] = useState(false);
  const uid = user?.uid;

  useEffect(() => {
    setProfileError(false);
    setSocialError(false);
    if (!uid) return;
    // includeMetadataChanges so a server-confirmed snapshot always arrives; pending local writes are ignored, so the
    // gate stays up (with its Saving state) until the server accepts the claim, and a refusal is not lost.
    // ponytail: offline forever with nothing cached keeps profile undefined (wait screen); add a timeout if that matters.
    return onSnapshot(doc(db, 'profiles', uid), { includeMetadataChanges: true }, (s) => {
      if (s.metadata.hasPendingWrites) return;
      const d = s.data();
      if (!d && s.metadata.fromCache) return; // "no profile" from the cache is not proof
      setP({ uid, value: d ? { uid, username: d.username, name: d.name } : null });
    }, (e) => { console.error('profile listener', e); setProfileError(true); });
  }, [uid]);

  const [friends, setFriends] = useState<Friend[]>([]);
  const [incoming, setIncoming] = useState<FriendRequest[]>([]);
  const [outgoing, setOutgoing] = useState<string[]>([]); // uids I asked

  const profile = p && p.uid === uid ? p.value : undefined; // undefined = loading, null = no profile yet (show the username gate)

  // Live lists, only once a profile exists (rules need one to write; without it every list stays empty).
  const me = profile?.uid;
  useEffect(() => {
    if (!me) { setFriends([]); setIncoming([]); setOutgoing([]); return; }
    const fail = (what: string) => (e: unknown) => { console.error(what, e); setSocialError(true); };
    const offs = [
      onSnapshot(collection(db, 'users', me, 'friends'),
        (s) => setFriends(s.docs.map((d) => ({ uid: d.id, username: d.data().username, name: d.data().name }))), fail('friends listener')),
      onSnapshot(collection(db, 'users', me, 'friendRequests'),
        (s) => setIncoming(s.docs.map((d) => ({ fromUid: d.id, fromUsername: d.data().fromUsername, fromName: d.data().fromName }))), fail('requests listener')),
      // The sender cannot read the recipient's inbox, so "requested" comes from this collection-group query (rules allow it only for fromUid == me).
      onSnapshot(query(collectionGroup(db, 'friendRequests'), where('fromUid', '==', me)),
        (s) => setOutgoing(s.docs.map((d) => d.ref.parent.parent!.id)), fail('outgoing listener')),
    ];
    return () => { offs.forEach((o) => o()); setFriends([]); setIncoming([]); setOutgoing([]); };
  }, [me]);

  // All friend writes go through here: one batch, set/delete. Without a profile (loading, no username yet, listener error) it rejects.
  const mine = () => { if (!profile) throw new Error('Pick a username first'); return profile; };
  async function run(ops: { op: string; path: string; data?: object }[]) {
    const batch = writeBatch(db);
    for (const o of ops) o.op === 'set' ? batch.set(doc(db, o.path), o.data!) : batch.delete(doc(db, o.path));
    await batch.commit();
  }

  // Prefix search on usernameLower, max 10, plain profiles. [] for empty input or without a profile (min length is the UI's call).
  async function search(q: string): Promise<Profile[]> {
    const range = prefixRange(q);
    if (!profile || !range) return [];
    const snap = await getDocs(query(collection(db, 'profiles'),
      where('usernameLower', '>=', range[0]), where('usernameLower', '<', range[1]), orderBy('usernameLower'), limit(10)));
    return snap.docs.map((d) => ({ uid: d.id, username: d.data().username, name: d.data().name }));
  }

  // Live, from the current lists (not a search-time snapshot).
  const stateOf = (otherUid: string): FriendState =>
    otherUid === profile?.uid ? 'self'
    : friends.some((f) => f.uid === otherUid) ? 'friends'
    : incoming.some((r) => r.fromUid === otherUid) ? 'incoming'
    : outgoing.includes(otherUid) ? 'requested' : 'none';

  // All five are async: without a profile they reject with 'Pick a username first' (never throw synchronously).
  // Accept uses the sender's CURRENT profile: the rules compare against it, and a rename while the request was pending would otherwise be refused.
  const accept = async (r: { fromUid: string }) => {
    const me = mine();
    const cur = (await getDoc(doc(db, 'profiles', r.fromUid))).data();
    if (!cur) throw new Error('That user no longer exists');
    return run(acceptOps(me, { uid: r.fromUid, username: cur.username, name: cur.name }, serverTimestamp()));
  };
  // Decides at call time: they already asked me -> accept (spec call 6); none -> request; anything else is a no-op.
  const addFriend = async (p: Profile) => {
    const me = mine();
    const st = stateOf(p.uid);
    if (st === 'incoming') return accept({ fromUid: p.uid });
    if (st === 'none') return run(requestOps(me, p.uid, serverTimestamp()));
  };
  const decline = async (r: FriendRequest) => run(cancelOrDeclineOps(mine().uid, r.fromUid));
  const cancel = async (toUid: string) => run(cancelOrDeclineOps(toUid, mine().uid));
  const unfriend = async (otherUid: string) => run(unfriendOps(mine().uid, otherUid));

  // Sends the picks to a friend, one setDoc per movie. Not one batch: the rules allow create only and the sender cannot read the friend's inbox,
  // so a movie already shared is a permission-denied that would fail the whole batch. That one counts as notDelivered; other errors are rethrown after the rest finish.
  // ponytail: non-atomic by design; a thrown error can follow partial delivery.
  // ponytail: offline, setDoc only resolves on server ack, so this stays pending; the UI should say "queued/waiting".
  async function sendRaws(toUid: string, rawList: Raw[]): Promise<{ sent: number; notDelivered: number }> {
    const me = mine();
    if (!friends.some((f) => f.uid === toUid)) throw new Error('Not a friend');
    const raws = uniqueRaws(rawList);
    const results = await Promise.allSettled(
      shareOps(me, toUid, raws, serverTimestamp()).map((o) => setDoc(doc(db, o.path), o.data)));
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    const denied = failed.filter((r) => r.reason?.code === 'permission-denied').length;
    const other = failed.find((r) => r.reason?.code !== 'permission-denied');
    if (other) throw other.reason;
    return { sent: raws.length - denied, notDelivered: denied }; // notDelivered = denied docs; sendPicks adds the ids that had no raw
  }
  // Picks by tile id (ids with no raw doc count as notDelivered; sent + notDelivered === distinct ids).
  async function sendPicks(toUid: string, ids: string[]): Promise<{ sent: number; notDelivered: number }> {
    const { sent } = await sendRaws(toUid, ids.map(rawOf).filter((r): r is Raw => !!r));
    return tally(ids, sent, 0);
  }

  // Name for a uid (the outgoing list only holds uids). null when the profile is gone or unreadable.
  async function lookup(otherUid: string): Promise<Profile | null> {
    try { const d = (await getDoc(doc(db, 'profiles', otherUid))).data(); return d ? { uid: otherUid, username: d.username, name: d.name } : null; } catch { return null; }
  }

  async function claimUsername(username: string, displayName: string): Promise<ClaimResult> {
    const key = usernameKey(username);
    const name = clipName(displayName.trim());
    if (!uid || !validUsername(key) || !name) return 'invalid';
    // ponytail: offline, commit() does not settle until the server answers; the gate stays in Saving.
    try {
      await run(claimOps(uid, key, name));
      return 'ok';
    } catch (e) {
      if ((e as { code?: string }).code !== 'permission-denied') throw e;
      // Denied for any reason; only an existing claim doc tells us why.
      const owner = (await getDoc(doc(db, 'usernames', key))).data()?.uid;
      if (!owner) throw e; // not a taken name (rules, token): surface the real error
      return owner === uid ? 'ok' : 'taken';
    }
  }

  return { profile, profileError, socialError, claimUsername, friends, incoming, outgoing, search, lookup, stateOf, addFriend, accept, decline, cancel, unfriend, sendPicks, sendRaws };
}
