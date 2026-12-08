# Creators, People and Universal Search: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development, with parallel reviewers (superpowers:dispatching-parallel-agents). UI tasks load the **impeccable** skill first.

## Spec (owner's request, with my rulings)

1. **Creator filter + creator view.** An extra filter "by creator". Showing one creator's recommendations looks like the YouTube channel header in the owner's screenshot: big avatar, `@handle`, count, a link to their profile, then their posters. Handle = the Instagram (or YouTube/TikTok) handle the worker already stores in `movies/{id}.sources[].creatorHandle`.
2. **People view.** Searching or tapping a cast member / director opens the same look for a person: TMDB photo as the avatar, name, role, the picks of yours they are in, and their TMDB filmography.
3. **Search = general overlay.** The (permanent) header Search button opens a large overlay with two tabs: **My picks** (search your own list, as the Browse search box does today) and **All movies & shows** (all of TMDB, movies, series and people). From both tabs the user can open details, **add** a title to their picks, and **share** it to a friend.

**Rulings (owner can overrule):**
- R1 *Profile pictures:* Instagram does not hand out profile pictures (yt-dlp has none; hot-linked Instagram CDN URLs expire and are blocked). Creators get the existing initials avatar. The shared `ProfileHeader` takes an optional image URL so a real picture can be dropped in later. People use real TMDB photos.
- R2 *Creator link:* built from the host of the reel's `postUrl` (instagram.com, youtube.com, tiktok.com); no link when unknown.
- R3 *Creator filter scope:* applies to your own picks (shared picks carry no creator). Combined with Source/Genre/other filters.
- R4 *Search box:* the inline search box in BrowseScreen is replaced by the overlay (its matching logic, `searchMovies` + highlight, moves into the overlay's My picks tab). Header Search button + the `/` key open it.
- R5 *Sharing from the overlay:* one pick at a time (a Share button on a result opens the existing friend picker). Multi-pick sharing stays in Share mode on the Browse page.
- R6 *TMDB from the browser:* a TMDB key in the web bundle is visible to every visitor. Dev/test uses a key in `app/.env.local` (git-ignored, already created). **No deploy before the owner chooses which key ships.** Missing key: the All tab says it is unavailable; nothing else breaks.
- R7 *Adding a TMDB title* creates `users/{me}/movies/{movie|tv}_{tmdbId}` from the browser. Today the rules forbid client creates, so the rules get a strict owner-create rule (whitelisted fields, `sources: []`, `watched: false`, TMDB image hosts only, id must equal `mediaType_tmdbId`, timestamps = request.time). A manual add has no creator and no reel: the UI shows "Added by you" where it would show "Recommended by N".
- R8 *Cast photos:* the stored cast has names only, so photos are fetched live from TMDB credits when a movie is opened (initials avatar while loading or if missing).
- R9 TMDB host: `https://api.tmdb.org/3` (the alias the worker uses; api.themoviedb.org is blocked on some Indian networks). Images from `https://image.tmdb.org/t/p/`.

## Global Constraints

- **No `git commit` / push.** The controller reviews each task from `git diff HEAD -- <files>` (new files are made visible with `git add -N`). Never `git add -A`. Never print or log the TMDB key.
- Each task owns the files listed under it; do not edit files owned by another task (Tasks 1 and 2 run in parallel).
- KISS / ponytail: smallest code that works; a `ponytail:` comment on each deliberate ceiling. No new npm dependency.
- Existing rules for `settings`, `processingPosts`, friends/shared and movie **update/delete** stay as they are; the existing rules tests must still pass.
- TMDB data is untrusted: render as text, images only from `image.tmdb.org` (`httpsUrl` / the existing `tmdbImage` helper).
- UI uses the dark tokens (`app/src/components/tokens.css`, `--rp-*`), existing `Sheet`/tile styles, keyboard + screen-reader basics (focus trap, Esc, labels), and works at 390px and 1280px.
- Build/test gates: `cd app && npx tsc --noEmit -p . && npm test && npm run build`; rules: `cd rules-test && npm test`; worker: `cd worker && node --test`; extension untouched unless named.
- Dev harness for screenshots: `app/dev/e2e/shots.mjs` (emulators + seed + vite on :5199, `VITE_EMULATORS=1`). `app/.env.local` supplies `VITE_TMDB_KEY` to vite automatically.

## Review Focus

1. A manual add cannot be abused: the rules reject another user's path, a mismatched id, extra fields, non-TMDB images, `watched: true`, forged timestamps (Task 2 tests).
2. The browser `toRawMovie` equals the worker's `toMovieDoc` for the same TMDB payload (parity test), so manual and reel-made docs behave the same in the extension and `toMovie`.
3. Adding a title that is already owned, or already shared with you, creates no duplicate (owned beats shared).
4. TMDB failures: offline, 401, 429, empty results, slow responses arriving out of order (a late response must not overwrite a newer query's results).
5. A creator with no handle, a handle with odd characters, a manual add (no creator), shared picks (no creator) never crash the creator views.
6. Overlay accessibility: focus moves in and returns, Esc closes the top layer only, tabs are real tabs, 390px layout.

---

## File structure

| File | Task | Responsibility |
|---|---|---|
| `app/src/creators-lib.js` (+ `.test.js`) | 1 | pure: `creatorsOf(movies)`, profile URL, filter predicate |
| `app/src/components/catalog.ts`, `BrowseScreen.tsx`, `GenreScreen.tsx`, `ReelPicks.tsx` (creator wiring only) | 1 | creator filter, strip, header |
| `app/src/components/ProfileHeader.tsx`, `Creators.css` | 1 | shared channel-style header + creators strip |
| `app/src/tmdb.ts`, `app/src/tmdb-lib.js` (+ `.test.js`) | 2 | TMDB client, `toRawMovie` port, parity test |
| `firestore.rules`, `rules-test/*` | 2 | owner-create for movies + tests |
| `app/src/useReelPicks.ts`, `useSocial.ts`, `social-lib.js` | 2 | `addMovie`, `sendRaws` |
| `app/src/components/SearchOverlay.tsx`, `Search.css`, `ShareMode.tsx` (Search button), `ReelPicks.tsx`, `BrowseScreen.tsx` (remove inline search), `MovieOverlay.tsx` (Add button) | 3 | the overlay |
| `app/src/components/PersonPage.tsx`, `MovieOverlay.tsx` (cast photos), `SearchOverlay.tsx` (people results) | 4 | people view |

---

### Task 1: Creators (filter, strip, channel-style header)

**Files:** see table. No Firebase or TMDB access in this task.

- [ ] **Step 1 — pure logic (`creators-lib.js`, tests first).** `creatorsOf(movies)` → `[{ handle, count, latest, profileUrl }]` from `movie.recommendations` (`handle` like `@name`, `postUrl`), busiest first, ties by handle; skips empty handles ("A saved reel"); counts each movie once per creator; `profileUrl` built from the host of that creator's most recent `postUrl` (instagram.com/`<h>`/, youtube.com/@`<h>`, tiktok.com/@`<h>`; `null` otherwise; handle is URL-encoded). `hasCreator(movie, handle)`. Tests: counts, ordering, unknown host → null, handle with odd characters, no recommendations, shared movies (empty recommendations) ignored.
- [ ] **Step 2 — filter.** `Filters` gets `creator: string` ('' = any) in `NO_FILTERS`, `activeFilterCount`, `filterMovies`. Existing filter UI in BrowseScreen gets a Creator control (a select or searchable list, whichever fits the existing filter panel).
- [ ] **Step 3 — `ProfileHeader.tsx`** (load impeccable): channel-style header like the owner's screenshot: large round avatar (image URL optional, else initials via `Avatar`), title, one muted subtitle line, optional stat chips, optional action link (opens in a new tab with `rel="noopener noreferrer"`), responsive at 390px. Generic: Task 4 reuses it for people.
- [ ] **Step 4 — surfaces.** (a) Genre home: a "Creators" strip (avatar chips, `@handle`, pick count) under the Source filter, hidden when there are no creators; tapping one opens Browse on All with that creator selected. (b) Browse: when a creator is selected, the heading area becomes the `ProfileHeader` (with a "Clear" way back to the normal heading); shelves/posters below are that creator's picks, respecting Source/genre/status filters. State for the selected creator lives in `ReelPicks.tsx`.
- [ ] **Step 5 — verify.** Gates from Global Constraints; screenshot desktop + mobile of the strip and a creator view via `app/dev/e2e/shots.mjs` (extend or add a script under `app/dev/e2e/`); read the screenshots. Seed data may need a creator with 2+ movies (edit `app/dev/seed.mjs` / `sample-movies.mjs` only if absent).

**Done when:** filter + strip + header work; tests pass; no crash for empty/odd handles.

---

### Task 2: TMDB client, manual-add rules, add/share-raw plumbing (no UI)

**Files:** see table.

- [ ] **Step 1 — `tmdb-lib.js` (pure) + tests first.** `toRawMovie(details, mediaType)`: the browser port of `worker/pipeline.js` `toMovieDoc` minus `sources`/`watched`. Parity test: for the fixtures in `worker/pipeline.test.js` (import them or copy a trimmed payload with providers, videos, credits) `toRawMovie` equals `toMovieDoc(...)` with `sources`/`watched` removed. Also: `personFromSearch`, `creditsToCards`, `imageUrl(path, size)` (null for a missing path), `DETAILS_APPEND` = `"watch/providers,videos,credits"`.
- [ ] **Step 2 — `tmdb.ts`.** `import.meta.env.VITE_TMDB_KEY`; v3 key as `api_key`, a key starting `eyJ` as Bearer (same logic as the worker). Exports: `tmdbEnabled`, `searchMulti(q, signal)` (movie/tv/person, `include_adult=false`), `trending(signal)`, `details(mediaType, id, signal)` (with `DETAILS_APPEND`), `person(id, signal)` (+ `combined_credits`), `credits(mediaType, id, signal)` (cast with `profile_path`). Every call takes an `AbortSignal`; errors never include the URL (it carries the key); one retry on 429/5xx like the worker. Tests with a stub `fetch`: key placement, abort, retry, no key in error text, missing key → `tmdbEnabled` false and calls reject with a plain message.
- [ ] **Step 3 — rules.** `movies/{movieId}`: add `allow create: if isOwner() && ...` per R7 (id regex `^(movie|tv)_[0-9]{1,9}$`, `movieId == mediaType + '_' + string(tmdbId)`, `keys().hasOnly([...worker doc fields..., 'createdAt', 'updatedAt'])` and `hasAll` of the required ones, `sources == []`, `watched == false`, `createdAt == request.time`, `updatedAt == request.time`, string/number types and size caps, poster/backdrop null or `https://image.tmdb.org/` prefix, list/map size caps like the shared rule). Reuse the shared-pick validation helper if one exists. Update/delete rules unchanged.
- [ ] **Step 4 — rules tests** (`rules-test/`): the app's real doc (`toRawMovie` of a fixture + timestamps) passes; fails: other user's path, id/tmdbId mismatch, bad id format, `watched: true`, non-empty `sources`, extra field, missing field, poster from another host, oversized overview, wrong `createdAt`, unauthenticated; the owner can still delete and toggle `watched`; the worker (admin) path is unaffected (admin bypasses rules; just assert the old update rule still holds). `cd rules-test && npm test` all green (214 existing + new).
- [ ] **Step 5 — hooks.** `useReelPicks`: `addMovie(raw)` → `setDoc(movies/{id}, { ...raw, sources: [], watched: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })`; no-op with a message if the id is already owned; `ownedIds` (Set). `useSocial`: `sendRaws(toUid, raws)` = the body of `sendPicks` after `rawOf`; `sendPicks(toUid, ids)` calls it. `social-lib` `shareOps` already takes raws; keep its tests green. No UI.
- [ ] **Step 6 — verify.** All gates incl. rules tests and the worker tests; a script under the scratchpad (not the repo) may call real TMDB once to eyeball `toRawMovie` on a live payload (never print the key).

**Done when:** parity test, rules tests, app tests green; rules file diff contains only the new `create` rule + helpers.

---

### Task 3: Search overlay (My picks / All movies & shows), add, share one

**Files:** see table. Load impeccable first. Depends on Tasks 1 and 2.

- [ ] **Step 1 — shell.** `SearchOverlay.tsx`: a large layer (desktop ~`min(1100px, 94vw)` × 88vh centred over a scrim; full-screen at 390px), search input at the top (autofocus, kept when switching tabs), real tabs "My picks (n)" and "All movies & shows", Esc closes it (the top layer only), focus returns to the Search button. Header **Search** button added to `HeaderActions` (permanent, next to Share/Friends); `/` opens it; the Browse inline search box is removed.
- [ ] **Step 2 — My picks tab.** The old Browse search behaviour (`searchMovies` over **all** the user's movies incl. shared, highlight of matches, "why it matched" label, Source badge Mine / Shared · @user). With an empty query, show your recent picks. Row actions: open details, **Share**.
- [ ] **Step 3 — All tab.** Debounced (~300 ms) `searchMulti`; an empty query shows `trending`. Results (movies, series) as poster tiles: title, year, type, rating, and **Add** (→ "In your picks" check when owned or just added) and **Share**. Late responses for an older query are ignored (AbortController). States: loading skeleton, empty, error + retry, unavailable (no key). People results get a placeholder section hook for Task 4 (render nothing yet).
- [ ] **Step 4 — details + add.** `MovieOverlay` gets an optional `onAdd` (shown instead of Remove/Watched when the title is not owned); tapping a tile in the All tab opens it with a `Movie` built from `toMovie(toRawMovie(details))`. Add/Share of a result first fetches `details()` (providers etc.) once and caches it in the overlay.
- [ ] **Step 5 — share one.** The Share button opens the existing `FriendPicker` for one pick, via `sendRaws`. Owned picks use their own raw; TMDB results use `toRawMovie`. Success/failure messages reuse the existing toast.
- [ ] **Step 6 — verify.** Gates; harness screenshots desktop + mobile of both tabs (My picks with a match, All with trending and with a query, an owned result, the share picker) — read them; no console errors; keyboard-only pass (open with `/`, type, Tab to results, Esc).

---

### Task 4: People (TMDB photos, person page, cast links)

**Files:** see table. Load impeccable first. Depends on Tasks 1-3.

- [ ] **Step 1 — people in search.** In the All tab, matching people appear first as a row of round TMDB-photo chips (name, department; initials when no photo); My picks tab shows a "People" row built from your own movies' cast/director names matching the query (initials, or photo if already cached).
- [ ] **Step 2 — `PersonPage.tsx`.** Uses `ProfileHeader` (TMDB photo, name, "Acting · Directing" from `known_for_department`/credits, short bio line clamped). Below: **In your picks** (your movies where the name is in `cast` or equals `director`, compared with `norm` from `catalog.ts`) and **Filmography** (`combined_credits`, movie/tv only, de-duplicated, best-known first, max ~30) as tiles with Add/Share like Task 3. Back returns to where the user came from; Esc closes the top layer only.
- [ ] **Step 3 — cast photos in details.** `MovieOverlay` shows the cast as small round photos (fetched with `credits()` on open, initials fallback, no layout shift) and each cast/director name opens `PersonPage` (director: found through the same credits call or by name search).
- [ ] **Step 4 — verify.** Gates; screenshots desktop + mobile of: a person page, the People row, details with cast photos; offline/no-key degrade to initials without errors.

---

### Task 5 (controller): integration

Whole-branch review (parallel reviewers), README section (TMDB key, rules to deploy), extension check (a manual add has `sources: []`: the extension and `toMovie` must show it without crashing — run `cd extension && npm test`), final gates. No deploy without the owner's go-ahead and key decision (R6).

---

### Task 6: TMDB key behind a Cloudflare Worker proxy (owner's request: hide the key)

**Why:** a key the browser uses can be read by visitors (R6). A small server holds the key; the app calls the server with the user's Firebase sign-in token. Owner chose Cloudflare Workers (free, no card). Supersedes R6: the web bundle must contain NO TMDB key.

**Files:** new `proxy/` (`src/index.js`, `src/verify.js` for the token check, `wrangler.toml`, `package.json`, `test/*.test.js`, `.gitignore` incl. `.dev.vars`, `README` section in the repo README); changed `app/src/tmdb-lib.js`, `app/src/tmdb.ts` (+ tests), `app/.env.local` (remove the key; add `VITE_TMDB_PROXY`), `app/dev/e2e/*` if they depend on the key, README.

- [ ] **Worker contract.** `GET <proxy>/<tmdb path>?<params>` with `Authorization: Bearer <Firebase ID token>`.
  - Verify the token in the Worker with WebCrypto (no dependency): RS256, `kid` found in Google's JWKS `https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com` (cache by its max-age), `iss == https://securetoken.google.com/reelpicks-32e42`, `aud == reelpicks-32e42`, `exp` in the future, `iat` not in the future (small skew), non-empty `sub`. Anything else: 401, no detail.
  - Allowlist, exact: `search/multi`, `trending/all/week`, `movie/{id}`, `tv/{id}`, `person/{id}`, `movie/{id}/credits`, `tv/{id}/aggregate_credits` (`{id}` = 1-9 digits). Allowed query params only: `query` (<= 100 chars), `page` (1-5), `include_adult` (forced false), `append_to_response` (only the exact values the app uses: `watch/providers,videos,credits` and `combined_credits`), `language`. Everything else: 400. Only GET/OPTIONS.
  - Adds the key server-side (secret `TMDB_KEY`; v3 key as `api_key`, a key starting `eyJ` as Bearer) and calls `https://api.tmdb.org/3/...`. Never echoes the key or the upstream URL; upstream errors map to the same status (404/429) with a plain body; network failure -> 502.
  - CORS: `Access-Control-Allow-Origin` echoes the request Origin only when it is in `ALLOWED_ORIGINS` (`https://reelpicks-32e42.web.app`, `https://reelpicks-32e42.firebaseapp.com`; plus `http://localhost:5199` and `http://localhost:5173` only when the var `DEV` is set in `.dev.vars`); handles preflight; `Vary: Origin`.
  - Cache successful TMDB answers briefly (`cf: { cacheTtl: 300 }`) keyed by path+params only.
  - `DEV_SKIP_AUTH` (only readable from `.dev.vars`, never in `wrangler.toml`) skips the token check for the local emulator harness; the Worker logs a loud warning when it is on.
- [ ] **Tests (node --test, no network):** valid token passes; wrong iss/aud, expired, future iat, bad signature, unknown kid, `alg: none`, HS256-with-public-key confusion, missing header: all 401; every allowlist path ok and a dozen off-list paths (`account`, `movie/1/images`, `../`, encoded slashes, `movie/abc`) refused; query param limits; key never in any response or thrown text; CORS for an allowed vs a foreign origin; preflight. Generate an RSA keypair in the test and a fake JWKS.
- [ ] **App.** `makeTmdb` takes `(baseUrl, getToken, fetch)` instead of a key; every call sends `Authorization: Bearer await getToken()` (`auth.currentUser.getIdToken()`); `tmdbEnabled` = `VITE_TMDB_PROXY` is set; error messages unchanged in spirit (no URL/token in them); 401 -> "Sign in again" style message; keep abort/retry behaviour and all existing tests green (adapt the key/Bearer tests to the new contract, delete the v3/v4 key-placement code from the app). The dev harness uses `wrangler dev` (or a tiny local stand-in) with `DEV_SKIP_AUTH`; no TMDB key in `app/`.
- [ ] **Repo hygiene:** `proxy/.dev.vars` and `app/.env.local` git-ignored; the README gets the owner steps: `cd proxy && npx wrangler login`, `npx wrangler secret put TMDB_KEY` (paste the key at the prompt, never in chat or files), `npx wrangler deploy`, put the printed `https://....workers.dev` URL in `app/.env.local` as `VITE_TMDB_PROXY`, rebuild, deploy rules, then hosting.
- [ ] **Verify:** proxy tests; app/extension/worker/rules gates; `grep` of `app/dist` for the TMDB key value from `worker/.env` must find 0 matches (read the value into a shell variable without echoing); a local `wrangler dev` run with a real key in `proxy/.dev.vars` answers `search/multi` through the proxy and refuses an off-list path (never print the key).

**Done when:** the web bundle contains no key; the proxy refuses everything outside the allowlist/token rules; app tests green.
