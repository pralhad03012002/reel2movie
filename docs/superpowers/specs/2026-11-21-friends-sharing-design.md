# Friends and sharing: design

Status: written for approval. Nothing is built.

## Intent

ReelPicks is private today: one Google sign-in, one private list, no way to find another user. The owner wants people to **find each other by username and become friends, then send each other individual recommendations** (one or several at once). Friends can NOT see each other's lists. The point is "I watched this, you should too", not a social network.

## What the user sees (decided with the owner)

- **Username.** Every user has a unique username (3 to 20 chars, lowercase letters, digits, `.` `_`). New users pick one right after Google sign-in; existing users are asked once, on next load, before they can continue. No changing it in v1 (builder's call, see below).
- **Find people.** A Friends panel with a search box, Instagram-style: type a username (prefix match), get rows (avatar initials, @username, display name) with a button: Add / Requested / Friends. Email is never shown or searchable.
- **Friend requests.** Add sends a request; the other person accepts or declines in the same panel (Requests tab). Either side can unfriend later.
- **Share button.** Permanently visible in the app header. Clicking it puts the *current page* into selection mode: tiles get a highlighted outline and a checkbox, clicking a tile ticks it instead of opening details (nothing launches until sharing is finished or cancelled). A bar shows "Share recommendations (n)" and Cancel. After "Share recommendations" the user picks the friend; pressing Send delivers the picks.
- **Receiving.** Picks appear straight away, no acceptance step. Each carries a **Shared** label plus **"from @username"**, wherever it is shown (tiles, details panel, search).
- **Filter.** Mine / Shared / All, shown wherever recommendations are shown (genre view, browse, search, the Chrome extension overlay). Default All.
- **Delete.** The user can remove any recommendation at any time, including received ones (the existing Remove action, extended to shared items).
- Visual design of the selection mode, the tiles' checkboxes and the Friends panel: use the impeccable skill, matching the existing dark UI and tokens.

## Goals, non-goals, anti-goals

Goals: find by username, mutual friendship with acceptance, send several picks to one friend, clear Shared labelling with sender, filter, delete.
Non-goals (v1): seeing a friend's list or profile contents, notifications or push, feeds, comments, blocking beyond unfriend, importing contacts, searching by email or name, changing username, sending to several friends at once, sharing management in the Chrome extension (it only displays shared picks and filters).
Anti-goals (would make it a failure even if it works): any path that exposes someone's email, any path that lets a non-friend read or write another user's data, a friend being able to read the recipient's saved movies or settings, breaking the existing owner-only rules for `movies`, `processingPosts`, settings.

## Constraints

- Firebase project `reelpicks-32e42`, Firestore + Hosting, Google sign-in. **No Cloud Functions, none planned** (paid plan and new infrastructure). All writes come from the signed-in client, so **Firestore security rules are the only enforcement** and are the riskiest part.
- The existing rules (`firestore.rules`) allow `users/{uid}` reads only to the owner and forbid client creates on `movies`. These stay as they are; new data lives in new places.
- Existing app: React 19 + Vite 6 + framer-motion + Tailwind; `useReelPicks.ts` holds all Firebase access; `ReelPicks.tsx` routes between GenreScreen / BrowseScreen / MovieOverlay; `catalog.ts` filters; `MovieOverlay.tsx` already has `onRemove`. The Chrome extension reads Firestore over REST with the user's ID token (`extension/src/firestore.ts`).
- Worker (Admin SDK on the owner's Mac) is unaffected.
- Keep it simple. No new npm dependencies unless unavoidable.

## Approaches considered

- **A. Client-only, new collections, rules enforce everything (chosen).** Public `profiles` + `usernames`, friend requests and friends under `users/{uid}`, received picks in `users/{uid}/shared`. Cheapest, no infrastructure, keeps existing privacy rules intact. Cost: rules must be written and tested very carefully; counts and rate cannot be limited by rules (ceiling below).
- **B. Cloud Functions.** Server-side validation of accept/send. Safer, but needs the paid plan and new deployment surface. Rejected.
- **C. Route through the owner's Mac worker.** Sharing would stop whenever the Mac is off. Rejected.

## Design (approach A)

Collections (all new; none changes existing ones):

| Path | Fields | Who may do what |
|---|---|---|
| `usernames/{lowercaseName}` | `uid` | create if absent and `uid == auth.uid` and name matches the format; read: signed-in; no update/delete in v1 |
| `profiles/{uid}` | `username`, `usernameLower`, `name` | read: signed-in (needed for prefix search); create: owner, only if `usernames/{usernameLower}` has `uid == auth.uid` (batched write, `getAfter`); update: owner may change `name` only |
| `users/{to}/friendRequests/{fromUid}` | `fromUid`, `fromUsername`, `fromName`, `createdAt` | create: `auth.uid == fromUid`, not self, not already friends; read/delete: `to` (decline), sender may delete (cancel) |
| `users/{a}/friends/{b}` | `uid`, `username`, `name`, `since` | read: owner `a`. create: either `a` (accepting) or `b` writing the mirror doc, in both cases only when `users/{acceptor}/friendRequests/{requester}` exists (accept is one batch: both friend docs + delete the request). delete: `a` or `b` (unfriend removes both sides) |
| `users/{to}/shared/{fromUid}_{mediaType}_{tmdbId}` | `fromUid`, `fromUsername`, `createdAt`, `watched` (false), `movie` (map of the public movie fields: tmdbId, mediaType, title, year, overview, posterUrl, backdropUrl, rating, genres, trailerUrl, tagline, runtimeMin, seasons, director, cast, providers) | create: `auth.uid == fromUid` and `users/{to}/friends/{fromUid}` exists, key whitelist, size caps (no update by the sender, so resending the same movie is a no-op); read/delete: owner `to`; update: owner, `watched` only |

Not copied into a shared doc: the sender's own `watched`, `sources` (post URLs, creator handles), timestamps, anything private. The deterministic doc id makes re-sending the same movie to the same friend idempotent.

App changes:
- `useReelPicks.ts`: listen to `users/{me}/shared`, merge into the movie list as `Movie` with `shared: { fromUid, fromUsername }` (id prefixed so it cannot collide with own ids); profile + username claim; search (prefix range query on `profiles.usernameLower`, capped to ~10 results); friend requests, friends, accept/decline/cancel/unfriend; send picks (batched writes into the friend's `shared`); delete handles both own and shared; toggle watched on shared.
- UI: username-claim step after sign-in; Friends panel (Search / Requests / Friends); header Share button; selection mode in Browse and Genre views; Shared badge with `@username`; Mine/Shared/All filter component used by every list.
- Extension: background reads `users/{uid}/shared` via REST next to `movies`, merges, shows the Shared badge and the filter; `watched` writes on shared go to the shared doc path. No friend management or sharing UI there.

## Calls made after the builder check (my calls, owner can overrule)

1. **Providers**: copy the whole region-keyed `providers` map (same shape as the sender's doc, so `toMovie` and the extension's REST decode are reused unchanged); each recipient sees availability for their own region. Rules cap the map's key count (<= 250) and the doc stays far under 1 MB.
2. **Re-sharing**: allowed. Any tile on screen can be ticked, including received ones; the label then shows the person who forwarded it ("from @forwarder"). **Owner's ruling (approved): if the recipient already owns the same movie (same mediaType + tmdbId), it stays under Mine only and the shared copy is NOT shown.** Implemented in the client merge: shared items whose key is already among the user's own movies are left out of the list (ponytail: the hidden shared doc stays until the user deletes it, so if they later delete their own copy the shared one reappears; acceptable, revisit if confusing). Watched toggles act on the tile you tap.
3. **Unfriending**: removes the friendship only. Picks already received stay in your list (they are yours now; you can delete them). The ex-friend can no longer send new ones.
4. **"Current page" in selection mode**: every movie tile in the current view, across its rows, including ones scrolled off screen. Selection state lives in `ReelPicks.tsx`, survives scrolling, and is cleared on Cancel, after Send, or when leaving the view. On the genre-tile home screen the Share button opens the All view already in selection mode.
5. **Spoofing**: rules verify `fromUsername` / `fromName` / `username` against `profiles/{uid}` with a `get()` on every request and share write (one extra read per write). The "from @x" label is the trust signal, so it is enforced, not trusted.
6. **Crossing and repeated requests**: if they already asked you and you press Add, it accepts. Re-sending after a decline is allowed (rules cannot rate-limit; listed under ceilings).
7. **Claim flow**: `usernames/{name}` + `profiles/{uid}` are written in ONE batch (all-or-nothing, no half-written state); a taken name shows "already taken, try another" and nothing is blocked beyond choosing a name. The public `name` defaults to the Google display name and is **editable in the claim step** (the owner should check this privacy default: every signed-in user can read every profile, but search matches usernames only, not names).

## Parts left to the builder

Exact rule syntax and the emulator test setup (rules must get tests for every row of the table, including the negative cases), tile and panel visual design (impeccable), copy text, empty states, reserved usernames (admin, etc.), profanity filtering, pagination of the shared list, error handling for offline.

## Known ceilings (deliberate)

- Rules cannot rate-limit: a friend could write many shares into your inbox. Mitigation: only accepted friends can; unfriending stops it; the recipient can delete. Add a cap or Cloud Function later if abused.
- A friend can write arbitrary content into the `movie` map (fields are size-capped, not validated deeply). The UI must treat shared fields as untrusted text (no HTML, validate image URLs to TMDB hosts).
- Usernames are permanent in v1 (changing one needs releasing the old claim safely).
- Deleting an account does not clean friend docs on other users' sides (no server).
