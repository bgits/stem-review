# AGENTS.md

Guidance for coding agents working in this repository.

## What this is

Stem Review is a static browser app for reviewing a music mix layer by layer. A producer packages aligned stems into a `.mix.zip`. A reviewer adjusts levels, adds timed notes, and exports a `.review.json` (and optionally a 24-bit WAV). The producer replays that review against the exact same package.

`dist/` is the editable source, not build output. There is no build step, package manager, framework or backend. Keep it that way unless asked.

## Run

From the repository root:

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open http://127.0.0.1:8000/. Do not open `index.html` as a file: modules, workers and audio loading need HTTP.

## Demo song

`dist/song/` is git-ignored and must never be committed, including with `git add -f`. The app loads it at startup, so a fresh clone shows a load error until the folder is copied in from the original archive. **Open** still loads other audio without it.

`demo()` in `dist/media.js` pins the SHA-256 of `song/manifest.json`, and `song/hashes.json` pins each segment. Do not reformat those files.

## Code map

| File in `dist/` | Responsibility |
| --- | --- |
| `app.js` | UI, state, notes, undo, comparison, import/export, the **Copy for agent** dialog |
| `core.js` | Manifest and review validation, gain envelopes, mixing math |
| `media.js` | ZIP reading and writing, checksums, demo streaming, IndexedDB audio cache |
| `decode-worker.js` | FLAC and WAV decoding (classic worker, not a module) |
| `player.js` | Web Audio scheduling and live gain |
| `render.js` | Offline 24-bit WAV export |
| `brief.js` | Plain-text brief for AI agents, and parsing their replies. No DOM, so it runs in Node |
| `measure.js` | RMS levels, tone balance, gaps and spectrograms of a passage |
| `PRODUCER.md` | Specification of the package and review formats |
| `stem_pack.py` | Packaging CLI: standard library plus `ffprobe`, optional `ffmpeg` |

## Rules to preserve

- **The format is a contract.** If you change it, update `PRODUCER.md`, `core.js` and `stem_pack.py` together, and consider the version number and existing reviews.
- **Positions are integer frames** at the source sample rate. Ranges include the start and exclude the end. Convert to seconds only for display and input.
- **Playback and export must match.** Gain behavior lives in `core.js` and is scheduled separately in `player.js`. Check both when changing levels or fades. Keep the audio context at the song's sample rate and start sound on a whole sample. Otherwise the browser blends neighbouring samples, and playback loses treble that the export has.
- **Solo, mute, monitor volume and loop are temporary.** They never change the saved mix or the export.
- **Never silently normalize, clip or master audio.** Export asks before attenuating a mix that would clip.
- **Reviews apply only to the exact base package**, matched by project ID, revision and manifest SHA-256.
- **Note numbers are permanent.** Agents answer by number, so never renumber a note or reuse a number. The counter `lastNote` is saved with the review and stays outside undo.
- **The brief must suit any agent.** Keep it plain text that works when pasted, with no provider-specific features. `findReplies` must not guess: a reply needs "Note" and its number, and "not done" is never done.
- **Package and review contents are untrusted.** Keep the validation, and escape strings with `safe` (imported as `esc` in `app.js`) before inserting HTML.
- **User audio stays in the browser.** Do not add uploads, analytics or remote dependencies.
- Saved reviews use the `localStorage` prefix `stem-review-01-`. Changing it orphans existing drafts.

## Style

Match the surrounding code: ES modules, two-space indentation, no semicolons, and small helpers. `decode-worker.js` does use semicolons. Python stays compatible with 3.8.

## Check your work

There is no automated test suite. For syntax:

```sh
for f in app core media player render brief measure icons; do node --input-type=module --check < "dist/$f.js" || echo "FAILED: $f.js"; done
node --check dist/decode-worker.js
python3 dist/stem_pack.py --help
```

Then test the affected flow in a browser with a clear console. For audio changes, cover play, seek, loop, solo, a ranged level edit, and WAV export. For review changes, cover a JSON export and import round trip, including an old review without note numbers. For the agent dialog, copy a brief, paste a reply back, and undo it.
