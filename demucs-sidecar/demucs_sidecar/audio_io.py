"""Audio in and out through ffmpeg: float32 stereo 44.1 kHz arrays."""

from __future__ import annotations

import subprocess

import numpy as np

SAMPLE_RATE = 44100
CHANNELS = 2
# Samples handed to the MP3 encoder at a time (10 s).
WRITE_BLOCK = SAMPLE_RATE * 10


def read_audio(ffmpeg: str, path: str, start: float = 0.0, duration: float | None = None) -> np.ndarray:
    """Decode to a (2, samples) float32 array, optionally only [start, start + duration)."""
    cmd = [ffmpeg, "-v", "error", "-nostdin"]
    if start > 0:
        cmd += ["-ss", f"{start:.3f}"]
    cmd += ["-i", path]
    if duration is not None:
        cmd += ["-t", f"{duration:.3f}"]
    cmd += ["-f", "f32le", "-acodec", "pcm_f32le", "-ac", str(CHANNELS), "-ar", str(SAMPLE_RATE), "-"]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg could not decode {path}: {proc.stderr.decode(errors='replace').strip()}")
    samples = np.frombuffer(proc.stdout, dtype=np.float32)
    if samples.size == 0:
        raise RuntimeError(f"ffmpeg decoded no audio from {path}")
    return samples.reshape(-1, CHANNELS).T.copy()


def write_mp3(ffmpeg: str, audio: np.ndarray, path: str, bitrate: str = "320k") -> None:
    """Encode a (2, samples) float array to MP3. Peaks above full scale are clipped.

    Streamed to ffmpeg a block at a time: three whole copies per stem (clip, cast, interleave), six stems
    at once, took ~1.4 GB more on a 6-minute song and ran a busy computer out of memory (2026-10-29).
    """
    cmd = [ffmpeg, "-v", "error", "-nostdin", "-y", "-f", "f32le", "-ar", str(SAMPLE_RATE), "-ac", str(CHANNELS), "-i", "-",
           "-c:a", "libmp3lame", "-b:a", bitrate, path]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    try:
        for start in range(0, audio.shape[1], WRITE_BLOCK):
            block = np.clip(audio[:, start : start + WRITE_BLOCK], -1.0, 1.0).astype(np.float32, copy=False)
            proc.stdin.write(block.T.tobytes())
    except OSError:
        pass  # ffmpeg quit early; its message is read below
    finally:
        try:
            proc.stdin.close()
        except OSError:
            pass
    # "-v error" keeps stderr short, so reading it after the input cannot block the encoder.
    stderr = proc.stderr.read()
    if proc.wait() != 0:
        raise RuntimeError(f"ffmpeg could not write {path}: {stderr.decode(errors='replace').strip()}")
