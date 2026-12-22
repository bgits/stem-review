# Stem Review v1

This is a portable copy of the live application at commit `13052af90841d07228922278dd2e9f4536821978`. The `dist/` directory contains the editable HTML, CSS and JavaScript, including the five-layer Give Me Tonight instrumental and its stereo reference. The app runs in the browser without a build step, package installation, API keys or an application server.

## Run locally on a Mac

1. Unzip the archive and open Terminal in the extracted folder that contains this README.
2. Start a local static file server with Python 3.8 or later.

   ```sh
   python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
   ```

3. Open [http://127.0.0.1:8000/](http://127.0.0.1:8000/) in a current browser. Press Play, then solo a layer. Press Control-C in Terminal to stop the server.

Opening the HTML file directly can block modules, worker scripts and audio loading. For another host, serve the contents of `dist/` over HTTPS with the original paths intact. The archive omits Git history and the account-specific hosting configuration. If you share the hosted folder, visitors can download the bundled music.

## Code map

| File in dist/ | Purpose |
| --- | --- |
| index.html, style.css | Desktop and mobile layouts |
| app.js | Timeline, mix controls, notes, comparison, undo and review import/export |
| core.js | Review data, validation, gain envelopes and summing |
| media.js | ZIP loading, integrity checks, demo streaming and audio cache |
| decode-worker.js | Stereo FLAC and WAV decoding |
| player.js | Web Audio scheduling and listening controls |
| render.js | Offline 24-bit stereo WAV export |
| song/ | Demo manifest, waveform data, checksums and 96 audio segments |
| PRODUCER.md, stem_pack.py | File format and optional Python packaging utility |

## Work with another track

Use **Open** to load a compatible `.mix.zip`. A single stereo file supports timed notes. To create a package, read `dist/PRODUCER.md` and run `python3 dist/stem_pack.py --help`. The packaging utility needs Python and ffprobe. FFmpeg enables additional audio checks.

The local copy and the hosted app have separate browser storage. To move a review between them, use **Export → Review JSON**, open the same source audio in the other copy, then choose **Open → Import review**. The JSON contains edits and notes. Keep the original audio with it.
