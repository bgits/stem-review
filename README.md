# Stem Review v1

This started as a portable copy of the live application at commit `13052af90841d07228922278dd2e9f4536821978`, and now adds the **Copy for agent** dialog. The `dist/` directory contains the editable HTML, CSS and JavaScript. The demo song is not stored in this Git repository (see [Demo song](#demo-song)). The app runs in the browser without a build step, package installation, API keys or an application server.

## Demo song

The app opens with a demo: the five-layer Give Me Tonight instrumental and its stereo reference. Its files live in `dist/song/`, about 100 MB, and are excluded from Git by `.gitignore`.

In a fresh clone that folder is missing, so the app shows "Could not load the built-in song" at startup. You can either:

- **Restore the demo:** copy the `dist/song/` folder from the original Stem Review archive into `dist/`, keeping the filenames unchanged, then reload the page.
- **Use your own audio:** choose **Open** and load a `.mix.zip` package or a stereo file. The rest of the app works without the demo.

## Run locally on a Mac

1. Open Terminal in the folder that contains this README.
2. Start a local static file server with Python 3.8 or later.

   ```sh
   python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
   ```

3. Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) in a current browser. With the demo song in place, press Play, then solo a layer. Without it, choose **Open** to load your own audio. Press Control-C in Terminal to stop the server.

Opening the HTML file directly can block modules, worker scripts and audio loading. For another host, serve the contents of `dist/` over HTTPS with the original paths intact. To include the demo, supply `dist/song/` separately. Visitors to the hosted folder can then download that music. This copy omits the original Git history and the account-specific hosting configuration.

## Code map

| File in dist/ | Purpose |
| --- | --- |
| index.html, style.css | Desktop and mobile layouts |
| app.js | Timeline, mix controls, notes, comparison, undo, review import/export and the agent dialog |
| core.js | Review data, validation, gain envelopes and summing |
| media.js | ZIP loading and saving, integrity checks, demo streaming and audio cache |
| decode-worker.js | Stereo FLAC and WAV decoding |
| player.js | Web Audio scheduling and listening controls |
| render.js | Offline 24-bit stereo WAV export |
| brief.js | Plain-text brief for AI agents, and reading their answers |
| measure.js | Loudness, tone balance and sound pictures of a passage |
| song/ | Demo manifest, waveform data, checksums and 96 audio segments (not in Git) |
| PRODUCER.md, stem_pack.py | File format and optional Python packaging utility |

## Work with an AI agent

When your notes are ready, choose **Copy for agent**. Everything happens in your browser, and nothing is uploaded.

1. **Paste into a chat** gives you a plain-text brief for ChatGPT, Claude, Gemini or any other agent. Each note has a permanent number, its time, bars, section and layers, plus measurements for agents that can't hear. Untick any note you want to leave out.
2. **Save as files** puts the same brief in a ZIP with the exact review data and a picture of each passage. This suits agents that can open files.
3. **Paste its reply** takes the agent's whole answer and shows each reply under the note with the same number. The brief asks the agent to answer in lines such as `Note 2: done. Drums down 3 dB.`

The brief contains no audio. The agent still needs the song's own files or project to make a new version.

## Work with another track

Use **Open** to load a compatible `.mix.zip`. A single stereo file supports timed notes. To create a package, read `dist/PRODUCER.md` and run `python3 dist/stem_pack.py --help`. The packaging utility needs Python and ffprobe. FFmpeg enables additional audio checks.

The local copy and the hosted app have separate browser storage. To move a review between them, use **Export → Review JSON**, open the same source audio in the other copy, then choose **Open → Import review**. The JSON contains edits and notes. Keep the original audio with it.
