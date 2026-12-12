"""Stem engine CLI, run by the editor with the engine's own Python (`python -m demucs_sidecar ...`).

Commands
  separate INPUT -o DIR --model sw|htdemucs_6s --models-dir DIR [--move FROM=TO ...]
                                                                  six MP3 stems (fewer with --move) + stems-manifest.json
  probe    INPUT -o DIR --models-dir DIR                          times both models on one window of the song,
                                                                  estimates the whole song, writes guitar previews
  guitar-split GUITAR -o DIR --parts PARTS.json [--max-tracks 3] [--other OTHER]
                                                                  one MP3 per guitar part from the parts' notes
                                                                  (guitar_parts.py) + guitar-split.json
  info                                                            device and torch version

Stdout: one JSON object on the last line (the result). Stderr: progress lines `STEM_EVENT {json}`
and human-readable errors. Exit codes: 0 ok, 2 bad input, 3 imports, 4 model load, 5 separation, 6 output.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


STEM_NAMES = ("drums", "bass", "vocals", "guitar", "piano", "other")


def _event(**payload: object) -> None:
    print("STEM_EVENT " + json.dumps(payload, ensure_ascii=False), file=sys.stderr, flush=True)


def _fail(code: int, message: str) -> int:
    print(f"stem-engine: {message}", file=sys.stderr, flush=True)
    return code


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="demucs_sidecar", description="Louditude Music Editor stem engine")
    sub = parser.add_subparsers(dest="command", required=True)

    def common(p: argparse.ArgumentParser) -> None:
        p.add_argument("input", type=Path, help="audio file (anything ffmpeg decodes)")
        p.add_argument("-o", "--output", type=Path, required=True, help="output directory (created if missing)")
        p.add_argument("--models-dir", type=Path, required=True, help="directory with the model weights")
        p.add_argument("--device", default="auto", help="auto (cuda, then mps, then cpu), cpu, cuda or mps")
        p.add_argument("--ffmpeg", default="ffmpeg", help="ffmpeg executable")

    sep = sub.add_parser("separate", help="split a song into six MP3 stems")
    common(sep)
    sep.add_argument("--model", required=True, choices=["sw", "htdemucs_6s"])
    sep.add_argument("--bitrate", default="320k")
    sep.add_argument("--move", action="append", default=[], metavar="FROM=TO",
                     help="the song has no FROM: its stem is added to TO and gets no file (guitar=bass); repeatable")

    probe = sub.add_parser("probe", help="time both models on one window and estimate the whole song")
    common(probe)

    gs = sub.add_parser("guitar-split", help="split a guitar stem into one track per guitar part, from the parts' notes")
    gs.add_argument("input", type=Path, help="the guitar stem")
    gs.add_argument("-o", "--output", type=Path, required=True, help="output directory (created if missing)")
    gs.add_argument("--parts", type=Path, required=True, help="JSON [{name, notes: [{time, duration, midi, fret, harmonic, bend, maxBend, slide, slideTarget}]}]")
    gs.add_argument("--max-tracks", type=int, default=3, help="guitar tracks the song may hold (the remainder takes one when it is a guitar of its own)")
    gs.add_argument("--other", type=Path, help="the song's Other stem: takes the remainder when it is a guitar of its own and no track is free")
    gs.add_argument("--device", default="auto", help="auto (cuda, then mps, then cpu), cpu, cuda or mps")
    gs.add_argument("--ffmpeg", default="ffmpeg", help="ffmpeg executable")
    gs.add_argument("--bitrate", default="320k")

    sub.add_parser("info", help="print the device the engine would use")
    return parser


def _load(model_id: str, models_dir: Path, device):
    from .models import load_model

    started = time.perf_counter()
    model = load_model(model_id, models_dir, device)
    return model, time.perf_counter() - started


def _with_cpu_fallback(model_id: str, models_dir: Path, device, run):
    """Run `run(model)` on `device`; when a GPU fails (memory, missing op), load on the CPU and run again."""
    import torch

    model, load_s = _load(model_id, models_dir, device)
    try:
        return run(model), model, load_s, None
    except (RuntimeError, NotImplementedError) as e:
        if device.type == "cpu":
            raise
        reason = str(e).splitlines()[0][:300]
        _event(event="fallback", model=model_id, fromDevice=device.type, reason=reason)
        del model
        if device.type == "cuda":
            torch.cuda.empty_cache()
        model, load_s = _load(model_id, models_dir, torch.device("cpu"))
        return run(model), model, load_s, reason


def _free_model_memory() -> None:
    import gc

    import torch

    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def cmd_info() -> int:
    from .models import device_info, pick_device

    print(json.dumps(device_info(pick_device("auto"))))
    return 0


def _parse_moves(pairs: list[str]) -> dict[str, str]:
    """`["guitar=bass"]` -> {"guitar": "bass"}. A stem that gives its sound away cannot take any, so no chains."""
    moves = dict(pair.split("=", 1) if "=" in pair else (pair, "") for pair in pairs)
    for source, target in moves.items():
        if source not in STEM_NAMES or target not in STEM_NAMES or source in (target, "other") or target in moves:
            raise ValueError(f"bad stem move {source}={target}")
    return moves


def _apply_moves(stems: dict, moves: dict[str, str]) -> None:
    """Add each moved stem to its target and drop it: stems are float, so their sum stays the mix."""
    for source, target in moves.items():
        audio = stems.pop(source)
        n = min(stems[target].shape[1], audio.shape[1])
        stems[target] = stems[target].copy()
        stems[target][:, :n] += audio[:, :n]


def cmd_separate(opts: argparse.Namespace) -> int:
    from .audio_io import SAMPLE_RATE, read_audio, write_mp3
    from .models import pick_device

    device = pick_device(opts.device)
    try:
        moves = _parse_moves(opts.move)
        mix = read_audio(opts.ffmpeg, str(opts.input))
    except Exception as e:  # noqa: BLE001 - reported to the editor as is
        return _fail(2, str(e))

    _event(event="stage", stage="load", model=opts.model, device=device.type)

    def run(model):
        return model.separate(mix, lambda done, total: _event(event="progress", stage="separate", done=done, total=total))

    started = time.perf_counter()
    try:
        stems, model, load_s, fallback = _with_cpu_fallback(opts.model, opts.models_dir, device, run)
    except FileNotFoundError as e:
        return _fail(4, str(e))
    except Exception as e:  # noqa: BLE001
        return _fail(5, f"separation failed: {e}")
    separate_s = time.perf_counter() - started - load_s
    # The model (and its GPU cache) is not needed to write the stems: free it first.
    device_type = model.device.type
    del model
    _free_model_memory()

    _apply_moves(stems, moves)

    _event(event="stage", stage="write")
    opts.output.mkdir(parents=True, exist_ok=True)
    paths = {name: opts.output / f"{name}.mp3" for name in stems}
    try:
        # One ffmpeg per stem, in parallel: encoding six stems one by one costs ~10 s a song.
        with ThreadPoolExecutor(max_workers=len(stems)) as pool:
            for job in [pool.submit(write_mp3, opts.ffmpeg, stems[name], str(path), opts.bitrate) for name, path in paths.items()]:
                job.result()
    except Exception as e:  # noqa: BLE001
        return _fail(6, str(e))
    paths = {name: str(path.resolve()) for name, path in paths.items()}

    manifest = {
        "version": 2,
        "model": opts.model,
        "device": device_type,
        "fallbackReason": fallback,
        "sampleRate": SAMPLE_RATE,
        "seconds": round(mix.shape[1] / SAMPLE_RATE, 3),
        "loadSeconds": round(load_s, 2),
        "separateSeconds": round(separate_s, 2),
        "stems": paths,
        "moves": moves,
    }
    manifest_path = opts.output / "stems-manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    manifest["manifest"] = str(manifest_path.resolve())
    print(json.dumps(manifest))
    return 0


def cmd_probe(opts: argparse.Namespace) -> int:
    from .audio_io import SAMPLE_RATE, read_audio, write_mp3
    from .models import SW_CHUNK, device_info, pick_device

    device = pick_device(opts.device)
    try:
        mix = read_audio(opts.ffmpeg, str(opts.input))
    except Exception as e:  # noqa: BLE001
        return _fail(2, str(e))

    samples = mix.shape[1]
    # One SW window from ~40 % into the song (past the intro, where the band usually plays).
    excerpt_len = min(SW_CHUNK, samples)
    start = min(int(samples * 0.4), samples - excerpt_len)
    excerpt = mix[:, start : start + excerpt_len]
    opts.output.mkdir(parents=True, exist_ok=True)

    result = {
        "version": 1,
        "device": device_info(device),
        "seconds": round(samples / SAMPLE_RATE, 3),
        "excerpt": {"start": round(start / SAMPLE_RATE, 3), "seconds": round(excerpt_len / SAMPLE_RATE, 3)},
        "models": {},
        "failed": {},
    }

    # Demucs first: it is quick everywhere, so the slow part of the probe is the SW window.
    for step, model_id in enumerate(("htdemucs_6s", "sw"), 1):
        _event(event="stage", stage="probe", model=model_id, step=step, steps=2)

        def run(model):
            if model.device.type != "cpu":
                model.warm_up()
            started = time.perf_counter()
            if model_id == "sw":
                stems = model.separate_window(excerpt)
                units = 1
            else:
                stems = model.separate(excerpt, lambda *_: None)
                units = model.units(excerpt_len)
            return stems, time.perf_counter() - started, units

        try:
            (stems, probe_s, units), model, load_s, fallback = _with_cpu_fallback(model_id, opts.models_dir, device, run)
        except FileNotFoundError as e:
            return _fail(4, str(e))
        except Exception as e:  # noqa: BLE001
            # The best model failing (memory on a small machine) leaves the fast one: the editor then
            # splits with it (choice.js autoStemModel). Without Demucs there is nothing to fall back to.
            if model_id != "sw":
                return _fail(5, f"probe of {model_id} failed: {e}")
            result["failed"][model_id] = str(e)
            _event(event="model-failed", model=model_id, reason=str(e))
            continue

        preview = opts.output / f"guitar-{model_id}.mp3"
        try:
            write_mp3(opts.ffmpeg, stems["guitar"], str(preview), "192k")
        except Exception as e:  # noqa: BLE001
            return _fail(6, str(e))
        per_unit = probe_s / units
        result["models"][model_id] = {
            "device": model.device.type,
            "fallbackReason": fallback,
            "loadSeconds": round(load_s, 2),
            "probeSeconds": round(probe_s, 2),
            "estimateSeconds": round(per_unit * model.units(samples) + load_s, 1),
            "guitarPreview": str(preview.resolve()),
        }
        del model

    print(json.dumps(result))
    return 0


def cmd_guitar_split(opts: argparse.Namespace) -> int:
    from .audio_io import SAMPLE_RATE, read_audio, write_mp3
    from .guitar_parts import split
    from .models import pick_device

    try:
        guitar = read_audio(opts.ffmpeg, str(opts.input))
        parts = json.loads(opts.parts.read_text(encoding="utf-8"))
    except Exception as e:  # noqa: BLE001
        return _fail(2, str(e))
    if len(parts) < 2:
        return _fail(2, "splitting the guitar needs at least two guitar parts")
    other_ok = bool(opts.other and opts.other.is_file())

    _event(event="stage", stage="guitars")
    started = time.perf_counter()
    try:
        result = split(guitar, SAMPLE_RATE, parts, max(opts.max_tracks, 1), other_ok, pick_device(opts.device),
                       lambda done, total: _event(event="progress", stage="guitars", done=done, total=total))
    except Exception as e:  # noqa: BLE001
        return _fail(5, f"guitar split failed: {e}")

    _event(event="stage", stage="write")
    opts.output.mkdir(parents=True, exist_ok=True)
    jobs = []
    for k, track in enumerate(result["tracks"], 1):
        track["file"] = str((opts.output / f"guitar-{k}.mp3").resolve())
        jobs.append((track.pop("audio"), track["file"]))
    remainder = result["remainder"]
    audio = remainder.pop("audio")
    other_file = None
    try:
        if remainder["mode"] == "track":
            remainder["file"] = str((opts.output / "guitar-other.mp3").resolve())
            jobs.append((audio, remainder["file"]))
        elif remainder["mode"] == "other":
            other = read_audio(opts.ffmpeg, str(opts.other))
            n = min(other.shape[1], audio.shape[1])
            other[:, :n] += audio[:, :n]
            other_file = str((opts.output / "other.mp3").resolve())
            jobs.append((other, other_file))
        with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
            for job in [pool.submit(write_mp3, opts.ffmpeg, a, path, opts.bitrate) for a, path in jobs]:
                job.result()
    except Exception as e:  # noqa: BLE001
        return _fail(6, str(e))

    manifest = {
        "version": 1,
        "device": result["device"],
        "seconds": round(guitar.shape[1] / SAMPLE_RATE, 3),
        "splitSeconds": round(time.perf_counter() - started, 2),
        "parts": [p.get("name") for p in parts],
        "tracks": result["tracks"],
        "partTracks": result["partTracks"],
        "shared": result["shared"],
        "remainder": remainder,
        "other": other_file,
        "modelFit": result["modelFit"],
    }
    (opts.output / "guitar-split.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False))
    return 0


def main(argv: list[str] | None = None) -> int:
    opts = _parser().parse_args(argv)
    try:
        import torch  # noqa: F401  (fail early with a clear code when the engine is broken)
    except ImportError as e:
        return _fail(3, f"torch is not importable: {e}")
    if opts.command == "info":
        return cmd_info()
    if not opts.input.is_file():
        return _fail(2, f"input not found: {opts.input}")
    if opts.command == "separate":
        return cmd_separate(opts)
    if opts.command == "guitar-split":
        return cmd_guitar_split(opts)
    return cmd_probe(opts)


def entry_main() -> None:
    raise SystemExit(main())


if __name__ == "__main__":
    entry_main()
