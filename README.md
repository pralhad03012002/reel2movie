# ReelPicks

Share a reel from your phone; the movies and series it recommends appear in your account, on phone
and desktop, each with buttons that open the streaming service that has it.

- `app/` — the installable web app (React + Vite, built to `app/dist` and hosted on Firebase Hosting).
- `worker/` — a Node program that runs on your Mac and does the extraction.
- `PLAN.md` — design, data contract, and what was taken from SaveToList.

How it works: the web app writes the shared link to your account as "queued". The worker picks it
up and runs three steps: (1) yt-dlp collects the reel's title, caption, hashtags, the creator's own comments and the audio;
(2) the language is detected, then English audio is transcribed on the Mac (local Whisper) and anything else (Hinglish, Hindi) by ElevenLabs;
(3) all of that text, labelled, goes to Gemini, which names the movies and series. Each title is confirmed on TMDB and saved to your account. The web app updates
live. Reels shared while the Mac is off wait in the queue.

Supported links: Instagram reels and posts, YouTube Shorts, TikTok videos.

## One-time setup

You need Node 22 or newer.

### 1. Firebase project (free Spark plan)

In the [Firebase console](https://console.firebase.google.com):

1. Create a project. Do not upgrade to Blaze, and ignore "App Hosting" (a different, paid product).
2. **Authentication → Sign-in method → Google → Enable.**
3. **Firestore → Create database** (production mode).
4. **Project Overview → Add app → Web.** Copy the `firebaseConfig` values into
   `app/src/firebase-config.js`.
5. **Settings → Project settings → Service accounts → Generate new private key.** Save the file as
   `worker/service-account.json`. It grants full access to the project: never share or commit it.

### 2. Keys

```sh
cd worker
cp .env.example .env
```

Fill in `.env`: `TMDB_API_KEY` (either TMDB key form works), `ELEVENLABS_API_KEY`, `GEMINI_API_KEY` and `GEMINI_MODEL`. Keep keys in `.env` only, never in `.env.example`.

### 3. Install

Still in `worker/`:

```sh
npm install
./setup.sh        # yt-dlp binary into worker/bin/, Python venv in worker/.venv (needs python3.12)
```

The two Whisper models (`small.en` for transcripts, `small` for the language check) download into `worker/models/` on first use.
Audio longer than 3 minutes is rejected on the local path.

Instagram only shows the ~12 top comments to a logged-out visitor, so the creator's own comment is often not among them.
To let yt-dlp see more, export your Instagram cookies to a Netscape `cookies.txt` and set `IG_COOKIES_FILE` in `.env` (use a spare account: heavy use can get one flagged).

### 4. Deploy the web app, security rules and index

From the project root, replacing `YOUR_PROJECT_ID`:

```sh
npm --prefix app install
npm --prefix app run build
npx firebase-tools login
npx firebase-tools deploy --project YOUR_PROJECT_ID
```

It prints the app's address, `https://YOUR_PROJECT_ID.web.app`.

## Daily use

Start the worker and leave it running:

```sh
cd worker
npm start
```

- **Phone (Android, Chrome):** open the app's address, sign in, then menu → **Add to Home screen /
  Install**. After that, in Instagram tap Share on a reel and pick **ReelPicks**.
- **Desktop:** open the same address, sign in with the same Google account, and paste a reel link.
  The list is the same on both.
- In **Settings** in the app, pick your country and tick the services you subscribe to; those
  buttons are highlighted and "On my services" filters to them.

Streaming buttons open that service's search for the title. On Android this usually opens the
installed app; on desktop, the website.

## Checks

From the project root:

```sh
npm --prefix app test
npm --prefix worker test
npm --prefix extension test
```

### Rules tests and the dev emulator harness

- **Rules tests** (friends, sharing, the owner-only rules): `cd rules-test && npm install && npm test`. Needs Java; it runs the Firestore emulator through `npx firebase-tools@15.37.0 emulators:exec`.
- **Dev emulator mode** (no real project, no Google sign-in): from the repo root run
  `npx firebase-tools@15.37.0 emulators:exec --only auth,firestore --project demo-reelpicks "node app/dev/seed.mjs && sleep 1e6"`, then `cd app && VITE_EMULATORS=1 npx vite`.
  The seed creates `alice` (the signed-in "me": 14 own movies, 4 picks from bob, one of them a movie she owns), `bob` and `caleb` (her friends), `carol` (no friends) and `carmen` (a pending request to alice).
  It uses a built-in 30-movie sample; set `DEV_MOVIES=/path/movies.json` (an array of worker movie docs, e.g. exported from your own `users/{uid}/movies`) to use real ones.
- **Browser harness**: `cd app/dev/e2e && npm install && node share.mjs` starts the emulators, the seed and vite, drives Chrome (set `CHROME` if it is not the macOS default path) and prints PASS/FAIL lines; screenshots go to `shots6/`. `shots.mjs` takes plain screenshots; `ext7.mjs` checks the Chrome extension overlay (build it first: `npm --prefix extension run build`).
- The harness does NOT cover the real project: real Google sign-in and the production Firestore index (`friendRequests.fromUid`) are checked only by hand after deploying.

## Limits

- The worker must be running on the Mac for reels to be processed.
- A reel is tried up to three times, then marked failed.
- Anyone with a Google account who knows the app's address can sign in and queue reels, which uses
  your ElevenLabs quota. Keep the address private, or restrict `isOwner()` in
  `firestore.rules` to specific emails.
- Streaming availability comes from TMDB (JustWatch data) and can lag behind the services.
- `app/src/lib.js` carries a copy of the worker's link rules (`LINKS` in `worker/pipeline.js`); change
  both together.
- To update yt-dlp when downloads start failing, run `./setup.sh` again.
- Movies saved before the redesign lack cast, director and backdrop. Run `npm run backfill` in `worker/`
  once to add them (new reels get them automatically).
