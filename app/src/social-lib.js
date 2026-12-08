// Pure helpers for friends/sharing, no browser or Firebase imports, so `node --test` and the rules tests can load this file.

// Same six names as firestore.rules (usernames create); keep the two in step.
export const RESERVED = ['admin', 'reelpicks', 'support', 'root', 'me', 'help'];

// Spec format; callers normalise with usernameKey first (uppercase is invalid here, as in the rules).
export const validUsername = (s) => /^[a-z0-9._]{3,20}$/.test(s) && !RESERVED.includes(s);

export const usernameKey = (s) => s.trim().toLowerCase();

/** @typedef {{ op: 'set' | 'delete', path: string, data?: object }} Op */

// The ONE batch that claims a username: usernames/{key} and profiles/{uid}. All or nothing (the rules check each against the other).
// username and usernameLower are both the lowercase key in v1. No email, ever.
export function claimOps(uid, username, name) {
  const key = usernameKey(username);
  return [
    { op: 'set', path: `usernames/${key}`, data: { uid } },
    { op: 'set', path: `profiles/${uid}`, data: { username: key, usernameLower: key, name } },
  ];
}

// Friend request: written by `me` into the recipient's inbox (doc id = sender uid). fromName is me.name (the public profile name, never email).
export const requestOps = (me, toUid, now) => [
  { op: 'set', path: `users/${toUid}/friendRequests/${me.uid}`, data: { fromUid: me.uid, fromUsername: me.username, fromName: me.name, createdAt: now } },
];

// Accept = ONE batch: both friend docs, delete the request, and also the reverse request (crossed requests would otherwise leave a stale one).
export const acceptOps = (me, from, now) => [
  { op: 'set', path: `users/${me.uid}/friends/${from.uid}`, data: { uid: from.uid, username: from.username, name: from.name, since: now } },
  { op: 'set', path: `users/${from.uid}/friends/${me.uid}`, data: { uid: me.uid, username: me.username, name: me.name, since: now } },
  { op: 'delete', path: `users/${me.uid}/friendRequests/${from.uid}` },
  { op: 'delete', path: `users/${from.uid}/friendRequests/${me.uid}` },
];

export const unfriendOps = (myUid, otherUid) => [
  { op: 'delete', path: `users/${myUid}/friends/${otherUid}` },
  { op: 'delete', path: `users/${otherUid}/friends/${myUid}` },
];

// Decline (owner = me) and cancel (owner = the recipient, fromUid = me) are the same delete.
export const cancelOrDeclineOps = (requestOwnerUid, fromUid) => [
  { op: 'delete', path: `users/${requestOwnerUid}/friendRequests/${fromUid}` },
];

// Range for a prefix query on usernameLower; null when there is nothing to search.
export function prefixRange(q) {
  const lo = usernameKey(q);
  return lo ? [lo, lo + '\uf8ff'] : null;
}

export const shareKey = (fromUid, mediaType, tmdbId) => `${fromUid}_${mediaType}_${tmdbId}`;

// The same movie can be on screen twice (own + received copy): keep one raw per share key, or two setDocs hit one path.
export function uniqueRaws(raws) {
  const byKey = new Map();
  for (const r of raws) byKey.set(shareKey('', r.mediaType, r.tmdbId), r);
  return [...byKey.values()];
}

// Result of a send. `docs` = distinct documents attempted, `denied` = how many of them were permission-denied.
// Invariant: sent + notDelivered === number of distinct requested ids. notDelivered covers ids with no raw doc and denied docs
// (a denial can mean already sent, no longer friends, or an invalid movie: the caller must not claim which).
export const tally = (ids, docs, denied) => {
  const sent = docs - denied;
  return { sent, notDelivered: new Set(ids).size - sent };
};

// The `shared` create rule in firestore.rules is the contract: exactly these movie keys. Never sources, watched, createdAt, updatedAt.
const SHARE_FIELDS = ['tmdbId', 'mediaType', 'title', 'year', 'overview', 'posterUrl', 'backdropUrl', 'rating', 'genres',
  'trailerUrl', 'tagline', 'runtimeMin', 'seasons', 'director', 'cast', 'providers'];

// One set per movie, into the friend's inbox. Callers write them one by one (not as one batch): see sendPicks.
// The rules cap these strings (same numbers as addMovie); a longer TMDB overview is cut, not refused.
const cap = (v, n) => (typeof v === 'string' ? v.slice(0, n) : v); // null/missing stay as they are: the rules want the key present
export const capText = (raw) => ({ ...raw, title: cap(raw.title, 300), overview: cap(raw.overview, 3000), tagline: cap(raw.tagline, 500), director: cap(raw.director, 200) });

/** @returns {Op[]} */
export const shareOps = (me, toUid, rawIn, now) => rawIn.map(capText).map((raw) => ({
  op: 'set',
  path: `users/${toUid}/shared/${shareKey(me.uid, raw.mediaType, raw.tmdbId)}`,
  data: {
    fromUid: me.uid, fromUsername: me.username, createdAt: now, watched: false,
    movie: Object.fromEntries(SHARE_FIELDS.filter((k) => raw[k] !== undefined).map((k) => [k, raw[k]])), // Firestore rejects undefined
  },
}));

/** @template T @param {T[]} own @param {T[]} shared @returns {T[]} */
// Own movies first, then shared ones, except a shared movie the user already owns (owner's ruling: it stays under Mine only).
// ponytail: the hidden shared doc stays until deleted, so deleting your own copy later makes the shared one reappear; revisit if confusing.
export function mergeMovies(own, shared) {
  const owned = new Set(own.map((m) => `${m.mediaType}_${m.tmdbId}`));
  return [...own, ...shared.filter((m) => !owned.has(`${m.mediaType}_${m.tmdbId}`))];
}

// Id prefix of received picks in the movie list (own ids are movie_/tv_, so no collision).
export const SHARED = 'shared_';

// A received doc is trusted only if it has the minimum the UI needs; anything else (a hostile or half-written doc) is skipped.
/** @param {Record<string, any>} d @returns {boolean} */
export const wellFormed = (d) => typeof d.fromUid === 'string' && typeof d.fromUsername === 'string' && !!d.movie && typeof d.movie.mediaType === 'string' && typeof d.movie.tmdbId === 'number';

// Mine / Shared / All. `mine` = a pick the user saved themselves (no `shared`).
/** @template {{ shared?: object }} T @param {T[]} movies @param {'all' | 'mine' | 'shared'} source @returns {T[]} */
export const bySource = (movies, source) => source === 'all' ? movies : movies.filter((m) => !!m.shared === (source === 'shared'));

/** @param {{ shared?: { fromUsername: string } }} m @returns {string} */
export const sharedLabel = (m) => m.shared ? `Shared · @${m.shared.fromUsername}` : '';

// Newest recommendation date (ms). A received pick counts its share date as its one recommendation.
/** @param {{ recommendations: { at: string }[], shared?: { at: string }, addedAt?: string }} m */
export const latestAt = (m) => Math.max(0, Date.parse(m.shared?.at ?? '') || 0, Date.parse(m.addedAt ?? '') || 0, ...m.recommendations.map((r) => Date.parse(r.at) || 0));

// How many recommendations a pick has, for "Most recommended": a received pick counts as one.
/** @param {{ recommendations: unknown[], shared?: object }} m @returns {number} */
export const recCount = (m) => m.recommendations.length || (m.shared ? 1 : 0);

// Share mode: tick/untick a pick. Returns a new Set (React state must not be mutated).
/** @param {Set<string>} selected @param {string} id */
export const toggleSelect = (selected, id) => { const n = new Set(selected); if (!n.delete(id)) n.add(id); return n; };

// Send is only possible with at least one pick and a chosen friend.
/** @param {Set<string>} selected @param {string | null | undefined} friendUid */
export const canSend = (selected, friendUid) => selected.size > 0 && !!friendUid;

// The picks that count and get sent: ticked AND currently on screen (a tick hidden by the filter/genre/search stays remembered but is not sent).
/** @param {Set<string>} selected @param {Iterable<string>} shownIds */
export const visiblePicks = (selected, shownIds) => new Set([...shownIds].filter((id) => selected.has(id)));
