#!/usr/bin/env python3
"""Package aligned layers for Stem Review 0.1. Requires Python 3.8+ and ffprobe.

Example (one line):
  python3 stem_pack.py stems/ Song-r1.mix.zip --guide PRODUCER.md
    --title "Song" --project-id song --revision 1 --bpm 130 --reference master.flac

Name files 01-kick.flac, 02-lead-vocal.wav, etc. A leading order number
is ignored in each stable ID. Keep IDs fixed across revisions. All stems and
any reference must be stereo 24-bit FLAC or PCM WAV at 44100 or 48000 Hz,
aligned from frame zero through the final tail. This tool never alters audio.
If ffmpeg is available it reports the unity sum peak and, for a premaster
reference, the peak of the difference. Always listen for alignment errors.

Optional --metadata JSON (filenames are relative to the stems folder):
  {"stems": {"02-lead-vocal.wav": {"id": "lead", "name": "Lead vocal",
    "group": "Vocals", "description": "Enters on beat 3", "origin": "printed"}},
   "markers": [{"id": "intro", "frame": 0, "name": "Intro"}]}
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import sys
import zipfile


def check(ok, message):
    if not ok:
        raise ValueError(message)


def label(value, field):
    check(isinstance(value, str) and value.strip(), f"Missing or empty {field}")
    return value.strip()


def unique_id(value, used):
    key = label(value, "ID")
    check(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", key), f"Invalid ID {key!r}. Use letters, digits, _ or -")
    check(key.lower() not in used, f"Duplicate ID {key!r}. Set unique IDs with --metadata")
    used.add(key.lower())
    return key


def sha(stream):
    h = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        h.update(chunk)
    return h.hexdigest()


def inspect(path):
    codec = {".wav": "pcm_s24le", ".flac": "flac"}.get(path.suffix.lower())
    check(codec and path.is_file(), f"Expected a .wav or .flac file: {path}")
    fields = ("stream=codec_name,channels,sample_rate,bits_per_raw_sample,bits_per_sample,"
              "time_base,duration_ts:frame=nb_samples:format=format_name")
    result = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a",
        "-show_entries", fields, "-of", "json", str(path.resolve())], capture_output=True)
    check(not result.returncode and not result.stderr, f"{path}: {result.stderr.decode(errors='replace')[:400]}")
    data = json.loads(result.stdout)
    check(len(data["streams"]) == 1, f"{path}: expected one audio stream")
    s = data["streams"][0]
    rate = int(s["sample_rate"])
    bits = int(s.get("bits_per_raw_sample") or s["bits_per_sample"])
    check(s["channels"] == 2 and bits == 24 and rate in (44100, 48000) and s["codec_name"] == codec
          and data["format"]["format_name"] == path.suffix[1:].lower(),
          f"{path}: expected 24-bit stereo FLAC or PCM WAV at 44100 or 48000 Hz")
    frames = sum(frame["nb_samples"] for frame in data.get("frames", []))
    check(frames > 0 and frames == s.get("duration_ts") and s["time_base"] == f"1/{rate}",
          f"{path}: decoded length differs from header or length unknown")
    return rate, frames


def peak(files, subtract_last=False):
    args = ["ffmpeg", "-nostdin", "-hide_banner", "-nostats", "-xerror"]
    chains = []
    for i, path in enumerate(files):
        args.extend(["-i", str(path.resolve())])
        invert = ",volume=-1:precision=double" if subtract_last and i == len(files) - 1 else ""
        chains.append(f"[{i}:a]aformat=sample_fmts=dblp{invert}[a{i}];")
    inputs = "".join(f"[a{i}]" for i in range(len(files)))
    graph = "".join(chains) + inputs + f"amix=inputs={len(files)}:normalize=0,astats=measure_perchannel=none:measure_overall=Peak_level"
    run = subprocess.run(args + ["-filter_complex", graph, "-f", "null", "-"], capture_output=True)
    log = run.stderr.decode(errors="replace")
    value = re.findall(r"Peak level dB: ([-.0-9inf]+)", log)
    check(not run.returncode and value, "Audio sum check failed: " + log[-400:])
    return float(value[-1])


def pack(a):
    check(a.output.name.endswith(".mix.zip"), "Use an output name ending in .mix.zip")
    check(not a.output.exists(), f"Output already exists: {a.output}")
    check(a.revision > 0, "Revision must be positive")
    guide = a.guide.read_bytes()
    check(guide.decode("utf-8").strip(), "Producer guide is empty")
    metadata = json.loads(a.metadata.read_text(encoding="utf-8")) if a.metadata else {}
    check(isinstance(metadata, dict) and not set(metadata) - {"stems", "markers"}, "Metadata accepts stems and markers only")
    overrides = metadata.get("stems", {})
    check(isinstance(overrides, dict), "Metadata stems must map filenames to objects")
    ref = a.reference.resolve() if a.reference else None
    files = [p for p in a.folder.iterdir() if p.suffix.lower() in (".flac", ".wav") and p.resolve() != ref]
    def order(path):
        prefix = re.match(r"^[0-9]+", path.name)
        return (int(prefix[0]) if prefix else math.inf, path.name.lower(), path.name)
    files.sort(key=order)
    check(files, "No WAV or FLAC stems found")
    check(not set(overrides) - {p.name for p in files}, "Metadata includes an unknown stem filename")
    layers, sources, ids = [], {}, set()
    m = dict(format="stem-review", version="0.1", projectId=unique_id(a.project_id, set()),
             revision=a.revision, title=label(a.title, "title"), stems=layers)
    for path in files + ([ref] if ref else []):
        rate, frames = inspect(path)
        if not layers:
            m.update(sampleRate=rate, frames=frames)
        check((rate, frames) == (m["sampleRate"], m["frames"]), f"{path}: sample rate or frame count mismatch")
        if path == ref:
            entry = m["reference"] = dict(kind=a.reference_kind)
            dest = "reference/" + a.reference_kind
        else:
            opts = overrides.get(path.name, {})
            check(isinstance(opts, dict) and not set(opts) - {"id","name","description","group","origin"}, f"{path}: invalid metadata")
            base = re.sub(r"^\d+[-_. ]+", "", path.stem)
            default = re.sub("[^a-z0-9]+", "-", base.lower()).strip("-")
            key = unique_id(opts.get("id", default), ids)
            name = label(opts.get("name", re.sub("[-_.]+", " ", base).title()), "layer name")
            origin = opts.get("origin", "printed")
            check(origin in ("printed", "estimated", "shared-return") or (origin == "stereo-only" and len(files) == 1),
                  f"{path}: unsupported origin or stereo-only layer in a multi-layer project")
            entry = dict(id=key, name=name, origin=origin)
            for k in ("group", "description"):
                if k in opts:
                    entry[k] = label(opts[k], k)
            layers.append(entry)
            dest = "audio/" + key
        entry["file"] = dest + path.suffix.lower()
        with path.open("rb") as src:
            entry["sha256"] = sha(src)
        sources[entry["file"]] = path
    if a.bpm is not None:
        check(math.isfinite(a.bpm) and a.bpm > 0, "BPM must be positive and finite")
        m["grid"] = dict(bpm=a.bpm, meter=[4,4], barOneFrame=0)
    markers, marker_ids = metadata.get("markers", []), set()
    check(isinstance(markers, list), "markers must be a list")
    for mark in markers:
        check(isinstance(mark, dict) and set(mark) == {"id", "name", "frame"}, "Each marker needs id, name and frame")
        mark["id"] = unique_id(mark["id"], marker_ids)
        mark["name"] = label(mark["name"], "marker name")
        check(type(mark["frame"]) is int and 0 <= mark["frame"] < m["frames"], "Marker outside timeline")
    if markers:
        m["markers"] = sorted(markers, key=lambda x: x["frame"])
    print(f"Layers {len(layers)}, {frames} frames, {rate} Hz, 24-bit stereo")
    if shutil.which("ffmpeg"):
        db = peak(files)
        print(f"Unity sum peak {db:.4f} dBFS")
        if db >= 0:
            print("Warning: sum reaches full scale. Check headroom before playback.", file=sys.stderr)
        if ref and a.reference_kind == "premaster":
            print(f"Pre-master residual peak {peak(files + [ref], True):.4f} dBFS")
        else:
            print("Null test unverified. No independent pre-master supplied.")
    else:
        print("No ffmpeg found. Peak and null test unverified.")
    raw = (json.dumps(m, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode()
    with a.output.open("xb") as out:
        try:
            with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_STORED, allowZip64=False) as z:
                z.writestr("manifest.json", raw)
                z.writestr("PRODUCER.md", guide)
                for name, path in sources.items():
                    z.write(path, name)
            out.flush()
            with zipfile.ZipFile(a.output) as z:
                check(z.read("manifest.json") == raw and z.read("PRODUCER.md") == guide, "Metadata verification failed")
                for obj in layers + ([m["reference"]] if ref else []):
                    with z.open(obj["file"]) as f:
                        check(sha(f) == obj["sha256"], f"Digest mismatch: {obj['file']}")
        except BaseException:
            out.close()
            a.output.unlink()
            raise
    print(f"Verified {a.output} ({a.output.stat().st_size:,} bytes)")
    print("Manifest SHA-256", hashlib.sha256(raw).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", type=Path, help="Folder of stems, ordered by numeric prefix then filename")
    parser.add_argument("output", type=Path, help="New .mix.zip file")
    parser.add_argument("--guide", type=Path, required=True, help="Producer guide in UTF-8 Markdown")
    parser.add_argument("--title", required=True)
    parser.add_argument("--project-id", required=True, help="Stable ID, unchanged across revisions")
    parser.add_argument("--revision", type=int, required=True)
    parser.add_argument("--bpm", type=float, help="For fixed 4/4 with bar 1 at frame zero")
    parser.add_argument("--reference", type=Path, help="Separate master or pre-master, excluded from layers")
    parser.add_argument("--reference-kind", choices=["master", "premaster"], default="master")
    parser.add_argument("--metadata", type=Path, help="Optional UTF-8 JSON as shown above")
    try:
        pack(parser.parse_args())
    except (ValueError, OSError, KeyError, TypeError, zipfile.BadZipFile, zipfile.LargeZipFile) as exc:
        parser.exit(1, f"Cannot package song: {exc}\n")
