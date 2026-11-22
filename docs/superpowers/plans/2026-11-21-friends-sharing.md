# Friends and Sharing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (the owner chose it, with /code-review standards+spec and /ponytail:ponytail-review after each task) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Users pick a username, find each other by username, become friends (request + accept), and send individual recommendations to a friend; received picks show a Shared label with @sender, can be filtered Mine/Shared/All and deleted.

**Architecture:** Client-only. New Firestore collections (`usernames`, `profiles`, `users/{uid}/friendRequests|friends|shared`) enforced by security rules (no Cloud Functions). All write shapes are built by pure functions in `app/src/social-lib.js` that both the app and the rules tests use, so the tests prove the app's real writes pass the rules. Received picks live in `users/{me}/shared` and are merged into the movie list client-side; existing `movies`/settings rules are untouched.

**Tech Stack:** React 19, Vite 6, TypeScript, Firebase JS SDK 13 (modular), framer-motion, Tailwind; `node --test`; Firestore emulator + `@firebase/rules-unit-testing` for rules tests (Java 25 is installed; `firebase` CLI is not, use `npx firebase-tools`).

**Spec:** `docs/superpowers/specs/2026-11-21-friends-sharing-design.md` (approved). Read it first; its data table is the contract for Task 1.

## Global Constraints

- **Do NOT `git commit` or push** (the owner has not asked). The controller reviews each task from a snapshot diff of `reelpicks/` taken before the task. Never `git add -A`.
- Never expose email: no `email` field in any new collection or doc, never in a query. Search matches `usernameLower` only.
- Existing rules for `users/{uid}` (settings), `movies`, `processingPosts` stay byte-for-byte equivalent in behaviour; the existing rule tests in Task 1 must prove it.
- Username format (spec): `^[a-z0-9._]{3,20}$`, stored lowercase as the `usernames` doc id and in `profiles.usernameLower`.
- No new npm dependency except `@firebase/rules-unit-testing` (devDependency, Task 1 only). KISS / ponytail: smallest code that works; `ponytail:` comment on each deliberate ceiling.
- Every received/shared field is untrusted text: render as text only, image URLs through `httpsUrl` (already used by `toMovie`).
- UI work (Tasks 5, 6, 7) uses the existing dark tokens (`app/src/components/tokens.css`, `--rp-*`) and existing components (`Tabs`, tiles, `AccountMenu` styles). Tasks 5 and 6 must load the **impeccable** skill before designing any new UI.
- App must keep building: `cd app && npm run build && npm test`. Extension: `cd extension && npm test && npm run build`. Worker untouched.

## Review Focus

1. Username input: uppercase, spaces, unicode, `..`, 2/21 chars, reserved names (`admin`, `reelpicks`, `support`), and two users claiming the same name at once (exactly one wins, no half-written profile). Tests in Tasks 1 and 2.
2. Sending to a non-friend, to yourself, after being unfriended, or with extra/oversized fields is refused by the rules (Task 1) and never offered by the UI (Task 6).
3. A friend sends a hostile movie map (HTML in `title`, `javascript:` poster, 500 providers): rules size caps (Task 1) and `toMovie`/`httpsUrl` rendering (Task 4 test).
4. Same movie shared twice, or shared when the recipient already owns it: no duplicate tile, owned copy stays Mine (owner's ruling), deleting your own copy later makes the shared one reappear (Task 4).
5. Empty states and races: no friends yet (picker explains how to add), selection ticked then friend unfriended before Send, offline Send (error message, selection kept), request crossing (Add accepts) (Tasks 3 and 6).

---

## File structure

| File | Responsibility |
|---|---|
| `firestore.rules` | new rules (Task 1) |
| `firebase.json` | emulator block (Task 1) |
| `rules-test/*.test.js`, `rules-test/package.json` | rules tests via the emulator (Tasks 1-4 add cases) |
| `app/src/firebase.ts` | the single `app`/`auth`/`db` init, exported (Task 2) |
| `app/src/social-lib.js` (+ `social-lib.test.js`) | pure: username validation, op builders, `mergeMovies` |
| `app/src/useSocial.ts` | Firebase access for profile, search, requests, friends, send (Tasks 2-4) |
| `app/src/useReelPicks.ts` | adds shared listener, merged `movies`, `rawOf`, shared-aware watched/remove (Task 4) |
| `app/src/movie.ts`, `components/types.ts` | `sharedMovie()`, `Movie.shared` (Task 4) |
| `app/src/components/UsernameGate.tsx` | claim-a-username screen (Task 2) |
| `app/src/components/catalog.ts`, `SourceFilter.tsx` | Mine/Shared/All (Task 5) |
| `app/src/components/ShareMode.tsx`, `FriendPicker.tsx`, `FriendsPanel.tsx` | selection mode UI and friends UI (Task 6) |
| `extension/src/firestore.ts`, `data.ts`, `background.ts`, `overlay/Overlay.tsx` | read shared picks and filter (Task 7) |

---

### Task 1: Security rules and rules tests

**Files:**
- Modify: `firestore.rules`, `firebase.json` (add `"emulators": {"firestore": {"port": 8080}}`)
- Create: `rules-test/package.json` (devDep `@firebase/rules-unit-testing`, `firebase`; script `"test": "npx --yes firebase-tools emulators:exec --only firestore --project demo-reelpicks \"node --test\""`), `rules-test/baseline.test.js`, `rules-test/social.test.js`

**Interfaces:**
- Produces: the rules for every row of the spec's data table; the helper `rules-test/helpers.js` exporting `env()` (loads `../firestore.rules` into a test env) and `as(env, uid)` (authenticated Firestore for a uid). Later tasks add test cases to `social.test.js` using the op builders from Task 2 (`social-lib.js`).

- [ ] **Step 1: Write failing tests.** `baseline.test.js`: owner can read/update own settings (region/services/localStt only), cannot read another user's doc, cannot create a `movies` doc, can update only `watched` on own movie, can create a valid `processingPosts` doc. `social.test.js`: for EVERY row in the spec table, one allowed case and the negative cases: `usernames` (claim free name ok; taken name refused; uid mismatch; bad format `Ab`/`has space`/21 chars; update/delete refused); `profiles` (get ok for any signed-in; list only with `limit <= 10`; create only with matching claimed username; owner may change `name` only, not username; email field refused); `friendRequests` (sender creates with correct `fromUid`/`fromUsername`/`fromName` verified against the sender's profile via `get()`; to self refused; spoofed `fromUsername` refused; recipient reads and deletes; sender cancels; third party refused); `friends` (accept batch: both docs + request delete succeed; creating a friend doc without a pending request refused; unfriend by either side deletes; stranger cannot read); `shared` (friend creates with whitelisted keys; non-friend refused; self refused; ex-friend refused; spoofed `fromUsername` refused; map with > 250 `providers` keys or oversized refused; sender cannot update/overwrite; recipient reads, deletes, updates only `watched`; sender cannot read it).
- [ ] **Step 2:** Run `cd rules-test && npm install && npm test`. Expected: FAIL (rules missing).
- [ ] **Step 3: Implement the rules** in `firestore.rules`, adding top-level `match /usernames/{name}` and `match /profiles/{uid}` and nested `friendRequests`, `friends`, `shared` under `match /users/{uid}`, exactly per the spec table. Use `request.time` equality for `createdAt`/`since` like `processingPosts` does, `get()`/`getAfter()`/`exists()` for cross-document checks, and key whitelists (`hasOnly`) everywhere. Profile `list`: `request.auth != null && request.query.limit <= 10`.
- [ ] **Step 4:** Run `cd rules-test && npm test`. Expected: all PASS, baseline cases unchanged.
- [ ] **Step 5:** Review gate (standards+spec, ponytail) per the execution skill. Pay special attention: `getAfter` vs `get` semantics in batches, and that no rule lets a friend read anything outside `shared`.

### Task 2: Firebase module split, social-lib, profile and username claim

**Files:**
- Create: `app/src/firebase.ts`, `app/src/social-lib.js`, `app/src/social-lib.test.js`, `app/src/useSocial.ts`, `app/src/components/UsernameGate.tsx`
- Modify: `app/src/useReelPicks.ts` (import `auth`, `db` from `./firebase`; behaviour unchanged), `app/src/components/ReelPicks.tsx` (render the gate), `app/package.json` (`"test": "node --test src/*.test.js"`), `rules-test/social.test.js` (claim cases using the builders)

**Interfaces:**
- Produces in `social-lib.js`:
  - `RESERVED: string[]` (`admin`, `reelpicks`, `support`, `root`, `me`, `help`)
  - `validUsername(s: string): boolean` (spec regex, not reserved)
  - `usernameKey(s: string): string` (trim + lowercase)
  - `type Op = { op: 'set' | 'delete'; path: string; data?: object }`
  - `claimOps(uid: string, username: string, name: string): Op[]` (sets `usernames/{key}` `{uid}` and `profiles/{uid}` `{username, usernameLower, name}`; `username` and `usernameLower` are both the lowercase key in v1, no separate display casing)
- Produces in `useSocial.ts`: `useSocial(user: User | null | undefined): { profile: Profile | null | undefined; claimUsername(name: string, displayName: string): Promise<'ok' | 'taken' | 'invalid'> }` where `Profile = { uid: string; username: string; name: string }` (`undefined` = still loading, `null` = no profile yet).
- Produces `UsernameGate`: `FC<{ defaultName: string; onClaim: (username: string, name: string) => Promise<'ok'|'taken'|'invalid'> }>`; shown when `profile === null` after sign-in; the public `name` defaults to the Google display name and is editable here (spec call 7). Blocks the app until claimed. Plain, token-styled form; the visual polish is not this task's goal.

- [ ] **Step 1: Failing tests** in `social-lib.test.js`: `validUsername` accepts `maya.k_1`, rejects `Ab`, `a b`, `ab`, 21 chars, `admin`, `ÄÖÜ`, `a..b` is allowed only if the regex allows (spec regex allows it; assert it matches the regex); `usernameKey('  Maya ')==='maya'`; `claimOps` returns exactly two `set` ops with the paths and fields above and no `email`. In `rules-test/social.test.js` add: applying `claimOps` ops (batch) as the user passes; a second user claiming the same name fails and leaves no `profiles` doc.
- [ ] **Step 2:** `cd app && npm test` and `cd rules-test && npm test`: FAIL.
- [ ] **Step 3: Implement** `firebase.ts` (move the init lines from `useReelPicks.ts`, keep the DEV `__rp` hook there), `social-lib.js`, `useSocial.ts` (`onSnapshot` on `profiles/{uid}`; `claimUsername` validates, then `writeBatch` from `claimOps` mapped to `set`; a failed batch because the name exists returns `'taken'`), `UsernameGate`, and render it in `ReelPicks.tsx` between sign-in and the list when `profile === null`. Never show the gate while `profile === undefined`.
- [ ] **Step 4:** `cd app && npm run build && npm test`; `cd rules-test && npm test`: PASS.
- [ ] **Step 5:** Review gate.

### Task 3: Friend search, requests and friends (logic)

**Files:**
- Modify: `app/src/social-lib.js`, `app/src/social-lib.test.js`, `app/src/useSocial.ts`, `rules-test/social.test.js`

**Interfaces:**
- Consumes: Task 2 `Op`, `Profile`, `useSocial`.
- Produces in `social-lib.js` (each takes `now`, the timestamp value, so tests and the app pass `serverTimestamp()`):
  - `requestOps(me: Profile, toUid: string, now): Op[]` (set `users/{toUid}/friendRequests/{me.uid}` `{fromUid, fromUsername, fromName, createdAt}`)
  - `acceptOps(me: Profile, from: {uid, username, name}, now): Op[]` (set `users/{me.uid}/friends/{from.uid}` and `users/{from.uid}/friends/{me.uid}` `{uid, username, name, since}`; delete `users/{me.uid}/friendRequests/{from.uid}` AND also delete the reverse request `users/{from.uid}/friendRequests/{me.uid}` (crossed requests: a leftover one is a stale request in the other inbox; Task 1 rules require the accepted request to be deleted in the same batch via `existsAfter`; deleting a non-existent doc in a batch is harmless; the sender of a request is allowed to delete it, per Task 1))
  - `unfriendOps(myUid: string, otherUid: string): Op[]` (two deletes)
  - `cancelOrDeclineOps(requestOwnerUid: string, fromUid: string): Op[]`
  - `prefixRange(q: string): [string, string] | null` (lowercased trimmed; `null` for empty; end bound `q + ''`)
- Produces in `useSocial` (extend the return): `friends: Friend[]`, `incoming: FriendRequest[]`, `outgoing: string[]` (uids I asked), `search(q: string): Promise<Profile[]>` (plain profiles, max 10, no state), `stateOf(uid: string): 'none' | 'requested' | 'incoming' | 'friends' | 'self'` (derived LIVE from current friends/incoming/outgoing/profile; never snapshot state at search time), `addFriend(p: Profile)` (decides at call time via `stateOf`: incoming accepts (spec call 6), none sends a request, otherwise no-op), `accept(req)` (reads the sender's CURRENT profile first, because the friends rule requires `username`/`name` to equal it), `decline(req)`, `cancel(uid)`, `unfriend(uid)`, `socialError: boolean` (true after any social listener error so the UI can say friends are unavailable). `Friend = {uid, username, name}`, `FriendRequest = {fromUid, fromUsername, fromName}`.
- `outgoing` is discovered by querying `collectionGroup('friendRequests')` where `fromUid == me`: this needs a rules `allow list` for that collection-group query restricted to `resource.data.fromUid == request.auth.uid`; add that rule and a rules test in this task (and the composite index only if Firestore asks; single-field collection-group index needs a `firestore.indexes.json` fieldOverride, add it).

- [ ] **Step 1: Failing tests:** unit tests for every builder (exact paths, fields, no email, `acceptOps` = 2 sets + 1 delete), `prefixRange('  Ma ') -> ['ma','ma']`, `prefixRange('') -> null`. Rules tests apply each builder's ops through the emulator as the right user: request, accept (batch), cancel, decline, unfriend by either side, plus negatives (accept without request fails, decline by a stranger fails).
- [ ] **Step 2:** run both test commands: FAIL.
- [ ] **Step 3: Implement** builders and hook functions (`onSnapshot` for `friends` and `incoming`; the collection-group query for `outgoing`; `search` runs the range query with `limit(10)` on `profiles` by `usernameLower` and annotates `state` from the three lists). Execute op lists with one helper `run(ops)` (`writeBatch` set/delete) in `useSocial.ts`.
- [ ] **Step 4:** both test commands + `npm run build`: PASS.
- [ ] **Step 5:** Review gate.

### Task 4: Sending, receiving, merging and deleting shared picks (logic)

**Files:**
- Modify: `app/src/social-lib.js` (+ test), `app/src/movie.ts`, `app/src/components/types.ts`, `app/src/useReelPicks.ts`, `app/src/useSocial.ts`, `rules-test/social.test.js`

**Interfaces:**
- Consumes: Task 2-3 types.
- Produces:
  - `types.ts`: `Movie.shared?: { fromUid: string; fromUsername: string }`.
  - `social-lib.js`: `shareKey(fromUid: string, mediaType: string, tmdbId: number): string` (`${fromUid}_${mediaType}_${tmdbId}`); `shareOps(me: Profile, toUid: string, raws: Raw[], now): Op[]` (set `users/{toUid}/shared/{shareKey}` `{fromUid, fromUsername, createdAt, watched: false, movie}` where `movie` is the whitelist copy of the spec's public fields from the raw doc: tmdbId, mediaType, title, year, overview, posterUrl, backdropUrl, rating, genres, trailerUrl, tagline, runtimeMin, seasons, director, cast, providers; never `sources`, `watched`, `createdAt`, `updatedAt`); `mergeMovies(own: Movie[], shared: Movie[]): Movie[]` (own first sorted as given, shared appended; **a shared movie whose `mediaType`+`tmdbId` matches an own movie is dropped**: owner's ruling).
  - `movie.ts`: `sharedMovie(raw: Raw, id: string, region: string): Movie` = `toMovie(raw.movie, id, region)` plus `shared: {fromUid, fromUsername}`, `watched: !!raw.watched`, `recommendations: []`, where `id` is `shared_${docId}`.
  - `useReelPicks`: `movies` becomes `mergeMovies(own, shared)`; new `rawOf(id: string): Raw | undefined` (own raw doc, or for `shared_` ids the shared doc's `movie` map as a raw movie); `toggleWatched` and `removeMovie` route `shared_` ids to `users/{me}/shared/{docId}` (update `watched` / delete), everything else unchanged.
  - `useSocial`: `sendPicks(toUid: string, ids: string[]): Promise<{ sent: number; notDelivered: number }>` (uses `rawOf`; dedupes by `shareKey`; ids with no raw doc and permission-denied docs count as notDelivered, because a denial can mean already sent, no longer friends or an invalid movie). **Do not send as one batch**: the rules allow `create` only and the sender cannot read the friend's `shared` area, so re-sending a movie already shared is a permission-denied that would fail a whole batch (Task 1 review finding). Write each share doc separately (`Promise.allSettled` of `setDoc`s built from `shareOps`); a `permission-denied` on a single doc counts as `skipped` (already shared), other errors are rethrown after the rest finish and reported. Non-atomic by design (`ponytail:` comment).
  - A friend list entry required before sending is enforced by rules, not the UI only.

- [ ] **Step 1: Failing tests:** `shareOps` copies only whitelisted fields (assert `sources`/`watched`/`createdAt` absent, `providers` kept whole), doc id uses `shareKey`; `mergeMovies` drops a shared movie the user already owns and keeps others and order; `sharedMovie` with `posterUrl: 'javascript:alert(1)'` yields `poster: ''`, title kept as plain text, `recommendations: []`, `shared` set; rules test: apply `shareOps` as a friend passes, as a non-friend / self / ex-friend fails, re-send fails (already exists, no update), recipient deletes and updates `watched`.
- [ ] **Step 2:** run tests: FAIL.
- [ ] **Step 3: Implement** all of the above; add the `onSnapshot` on `users/{me}/shared` inside the existing auth effect of `useReelPicks` (reset on sign-out with the other state).
- [ ] **Step 4:** `cd app && npm run build && npm test`, rules tests: PASS.
- [ ] **Step 5:** Review gate. Focus: the shared snapshot's `createdAt` pending-null handling like the movies sort, id collisions, delete-then-reappear behaviour documented with a `ponytail:` comment in `mergeMovies`.

### Task 5: Mine / Shared / All filter and the Shared label

**Files:**
- Modify: `app/src/components/catalog.ts` (+ extend its tests or add `catalog.test`-style pure tests where the file allows; if not testable under `node --test`, put the pure predicate in `social-lib.js`), `ReelPicks.tsx`, `BrowseScreen.tsx`, `GenreScreen.tsx`, `MovieOverlay.tsx`
- Create: `app/src/components/SourceFilter.tsx`

**Interfaces:**
- Consumes: `Movie.shared`.
- Produces: `type Source = 'all' | 'mine' | 'shared'`; `bySource(movies: Movie[], source: Source): Movie[]` in `social-lib.js` (`mine` = no `shared`, `shared` = has `shared`); `SourceFilter: FC<{ value: Source; onChange: (s: Source) => void; counts: Record<Source, number> }>` reusing the `Tabs` pill variant look; state `source` lives in `ReelPicks.tsx` and is applied BEFORE `buildGenres(...)`, search, tabs and shelves, so it affects the genre screen counts and posters, browse, and search alike. Default `all`. Shared tiles and the details panel show a **Shared** label with **@username** (`from @username` in the panel) instead of the "N creators" line.
- Load the impeccable skill before designing the label and the filter placement; keep within the existing look (the screenshot the owner showed: header with Genres dropdown, search, avatar; tabs Unwatched/Watched; "Recently recommended" button).

- [ ] **Step 1: Failing tests:** `bySource` for all three values (including empty lists and a list with only shared); label text builder `sharedLabel(movie)` returns `Shared · @maya` for a shared movie and `''` otherwise (pure, tested).
- [ ] **Step 2:** `npm test`: FAIL. **Step 3:** implement UI + wiring. **Step 4:** `npm run build && npm test` PASS; also run the app in the browser (Puppeteer or the preview server) with a seeded shared item and confirm label, filter, and that Watched/Unwatched tabs still count correctly. **Step 5:** Review gate.

### Task 6: Share mode, Friend picker and Friends panel (UI, impeccable)

**Files:**
- Create: `app/src/components/ShareMode.tsx`, `FriendPicker.tsx`, `FriendsPanel.tsx`
- Modify: `ReelPicks.tsx`, `BrowseScreen.tsx`, `GenreScreen.tsx`, `AccountMenu.tsx` only if the header slot needs it

**Interfaces:**
- Consumes: `useSocial()` (friends, incoming, outgoing, search, addFriend, accept, decline, cancel, unfriend, sendPicks), `rp.movies`.
- Produces: header actions always visible on every movie view and the genre home: a **Share** button and a **Friends** button (with a dot for pending requests). Selection state `selected: Set<string>` in `ReelPicks.tsx`, cleared on Cancel, after Send, and on leaving the view (spec call 4). While `selecting`: every movie tile in the current view gets a highlighted outline and a checkbox; clicking a tile toggles it and NEVER opens the details panel; the details panel cannot be opened until Cancel/finish. A sticky bar shows `Share recommendations (n)` (disabled at 0) and `Cancel`. Pressing Share recommendations opens `FriendPicker`: lists friends (avatar initials, @username, name); choosing one and Send calls `sendPicks`; success closes everything and shows a status message (`Sent 3 picks to @maya`, plus `N not delivered (already sent, or no longer friends)` when notDelivered > 0); error keeps the selection and shows the message. No friends: the picker explains and opens the Friends panel. On the genre home screen, Share opens the All view already in selection mode.
- `FriendsPanel`: tabs Find / Requests / Friends. Find: search box (debounced 250 ms, min 2 chars), result rows with the state button (Add / Requested / Accept / Friends) whose state always comes from the live `stateOf(uid)` so it updates after a tap, and a visible notice when `socialError` is true, username and name only. Requests: incoming (Accept/Decline) and outgoing (Cancel). Friends: list with Unfriend (confirm).
- Load the impeccable skill FIRST. The tile selection look is the owner's explicit design: slight outline highlight on every tile when the mode starts, a checkbox on top of each tile for picked state, a clear bottom/top bar for the action; keep the neutral dark palette (no amber accent) consistent with `tokens.css`; keyboard accessible (Space toggles a focused tile, Esc cancels), reduced-motion respected, focus visible, touch targets >= 44 px.

- [ ] **Step 1: Failing tests (pure):** `toggleSelect(selected: Set<string>, id: string): Set<string>` and `canSend(selected, friendUid)` in `social-lib.js`; test toggle on/off, no mutation of the input set. UI behaviour is verified in Step 4.
- [ ] **Step 2:** `npm test`: FAIL. **Step 3:** implement. **Step 4:** run the app (Vite dev or preview) and verify in a real browser with a scripted check or screenshots at 1280 and 390 widths: Share → outline + checkboxes; tile click toggles, details do not open; Cancel restores; bar count; picker; empty-friends state; Friends panel flows. `npm run build && npm test` PASS. Verify the flows end-to-end against the emulator or two test accounts if feasible; otherwise state plainly what was not exercised. **Step 5:** Review gate; impeccable critique pass on the screenshots.

### Task 7: Chrome extension shows shared picks and the filter

**Files:**
- Modify: `extension/src/firestore.ts`, `extension/src/data.ts`, `extension/src/background.ts`, `extension/src/overlay/Overlay.tsx`, extension tests in `extension/test/`

**Interfaces:**
- Consumes: `sharedMovie`, `mergeMovies`, `bySource`, `Source`, `SourceFilter` from `../app/src` (same alias the extension already uses for `toMovie`).
- Produces: `listShared(uid: string, idToken: string, f?: Fetch): Promise<RawMovie[]>` in `firestore.ts` (REST list of `users/{uid}/shared`, decoded with the existing `decodeFields`); `setWatched` gains a path variant for ids starting `shared_` (PATCH `users/{uid}/shared/{docId}` `watched`); `data.ts`/`background.ts` load movies and shared together and return the merged `Movie[]` (cache shape extended, old caches without shared still work); the overlay shows the Shared label and the Mine/Shared/All filter. No friend management, sharing or delete UI in the extension (spec non-goal).
- Extension permissions are unchanged (Firestore host already allowed).

- [ ] **Step 1: Failing tests:** `listShared` decodes a REST page (stubbed fetch) incl. nested `movie` map; `setWatched` PATCHes the shared path for `shared_` ids; merged data drops a shared movie already owned; an old cache without shared loads.
- [ ] **Step 2:** `cd extension && npm test`: FAIL. **Step 3:** implement. **Step 4:** `npm test && npm run build`; also `cd ../app && npm run build`; load the unpacked build in Chrome (CDP `Extensions.loadUnpacked`, as done before) against seeded data if feasible. **Step 5:** Review gate, then the whole-branch final review.

---

## Self-review (done by the planner)

- Spec coverage: username (T2), search/requests/friends/unfriend (T3), share/receive/merge/owned-stays-Mine/delete/delete-shared (T4), Shared label + @username + filter everywhere (T5, T7), Share mode UX + picker (T6), rules for every table row (T1), extension display (T7), ceilings recorded in `ponytail:` comments (T4). Account deletion cleanup and rate limits: spec ceilings, no task.
- Names consistent: `Op`, `claimOps`, `requestOps`, `acceptOps`, `unfriendOps`, `shareOps`, `shareKey`, `mergeMovies`, `bySource`, `Source`, `sharedMovie`, `rawOf`, `sendPicks`, `useSocial`, `Profile`, `Friend`, `FriendRequest`.
- Order: T1 rules first, so every later write is proven against them; T6 UI after logic so the UI has real data; T7 last.
