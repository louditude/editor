"""The two separation models, device choice, and chunked inference with progress.

Both models return the same six stems. `units(samples)` is how many inference
windows a track of that length takes, so a timed excerpt scales to a whole-song
estimate.
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Callable

import numpy as np
import torch

from .audio_io import SAMPLE_RATE
from .roformer import BSRoformer

Progress = Callable[[int, int], None]

MODEL_IDS = ("sw", "htdemucs_6s")

# BS-RoFormer SW (6 stems). Hyper-parameters of its published BS-Roformer-SW.yaml.
SW_FILE = "BS-Roformer-SW.ckpt"
SW_SOURCES = ("bass", "drums", "other", "vocals", "guitar", "piano")
SW_CHUNK = 588800  # 13.35 s at 44.1 kHz
SW_OVERLAP = 2
SW_CONFIG = dict(
    dim=256,
    depth=12,
    stereo=True,
    num_stems=6,
    time_transformer_depth=1,
    freq_transformer_depth=1,
    freqs_per_bands=(2,) * 24 + (4,) * 12 + (12,) * 8 + (24,) * 8 + (48,) * 8 + (128, 129),
    dim_head=64,
    heads=8,
    mask_estimator_depth=2,
    mlp_expansion_factor=4,
    stft_n_fft=2048,
    stft_hop_length=512,
    stft_win_length=2048,
)

# Demucs htdemucs_6s: one model in a bag; demucs' LocalRepo finds it by signature.
DEMUCS_NAME = "htdemucs_6s"
DEMUCS_FILE = "5c90dfd2-34c22ccb.th"
DEMUCS_BAG_YAML = "models: ['5c90dfd2']\n"
DEMUCS_SHIFTS = 1
DEMUCS_OVERLAP = 0.25


def pick_device(requested: str) -> torch.device:
    if requested != "auto":
        return torch.device(requested)
    if torch.cuda.is_available():
        return torch.device("cuda")
    mps = getattr(torch.backends, "mps", None)
    if mps is not None and mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


def device_info(device: torch.device) -> dict:
    info = {"device": device.type, "name": "CPU", "torch": torch.__version__}
    if device.type == "cuda":
        props = torch.cuda.get_device_properties(device)
        info["name"] = props.name
        info["vramMiB"] = round(props.total_memory / 2**20)
    elif device.type == "mps":
        info["name"] = "Apple GPU (MPS)"
    return info


def _sync(device: torch.device) -> None:
    if device.type == "cuda":
        torch.cuda.synchronize(device)
    elif device.type == "mps":
        torch.mps.synchronize()


class SwModel:
    model_id = "sw"

    def __init__(self, models_dir: Path, device: torch.device):
        path = models_dir / SW_FILE
        if not path.is_file():
            raise FileNotFoundError(f"model weights missing: {path}")
        net = BSRoformer(**SW_CONFIG)
        state = torch.load(str(path), map_location="cpu", weights_only=True)
        if isinstance(state, dict) and "state_dict" in state:
            state = state["state_dict"]
        net.load_state_dict(state)
        self.net = net.to(device).eval()
        self.device = device
        self.step = SW_CHUNK // SW_OVERLAP
        self.border = SW_CHUNK - self.step

    def _run(self, chunk: torch.Tensor) -> torch.Tensor:
        """(channels, SW_CHUNK) on CPU -> (stems, channels, SW_CHUNK) float32 on CPU."""
        x = chunk[None].to(self.device)
        with torch.inference_mode():
            if self.device.type == "cuda":
                with torch.autocast(device_type="cuda", dtype=torch.float16):
                    y = self.net(x)
            else:
                y = self.net(x)
        return y[0].float().cpu()

    def _padded_length(self, samples: int) -> int:
        return samples + 2 * self.border if samples > 2 * self.border else samples

    def units(self, samples: int) -> int:
        return math.ceil(self._padded_length(samples) / self.step)

    def warm_up(self) -> None:
        self._run(torch.zeros(2, SW_CHUNK))
        _sync(self.device)

    def separate_window(self, mix: np.ndarray) -> dict[str, np.ndarray]:
        """One window, no overlap-add: the probe's timed unit. `mix` is at most SW_CHUNK long."""
        n = mix.shape[1]
        x = torch.zeros(2, SW_CHUNK)
        x[:, :n] = torch.from_numpy(mix)
        y = self._run(x)
        return {name: y[i, :, :n].numpy() for i, name in enumerate(SW_SOURCES)}

    def separate(self, mix: np.ndarray, progress: Progress) -> dict[str, np.ndarray]:
        samples = mix.shape[1]
        x = torch.from_numpy(mix)
        if samples > 2 * self.border:
            x = torch.nn.functional.pad(x[None], (self.border, self.border), mode="reflect")[0]
        length = x.shape[1]

        fade = SW_CHUNK // 10
        window = torch.ones(SW_CHUNK)
        window[:fade] = torch.linspace(0, 1, fade)
        window[-fade:] = torch.linspace(1, 0, fade)

        out = torch.zeros(len(SW_SOURCES), 2, length)
        weight = torch.zeros(length)
        starts = list(range(0, length, self.step))
        for done, start in enumerate(starts, 1):
            part = x[:, start : start + SW_CHUNK]
            n = part.shape[1]
            if n < SW_CHUNK:
                mode = "reflect" if n > SW_CHUNK // 2 + 1 else "constant"
                part = torch.nn.functional.pad(part[None], (0, SW_CHUNK - n), mode=mode)[0]
            y = self._run(part)
            w = window.clone()
            if start == 0:
                w[:fade] = 1
            if start + self.step >= length:
                w[-fade:] = 1
            out[..., start : start + n] += y[..., :n] * w[:n]
            weight[start : start + n] += w[:n]
            progress(done, len(starts))
        out /= weight.clamp_min(1e-8)
        if samples > 2 * self.border:
            out = out[..., self.border : self.border + samples]
        return {name: out[i].numpy() for i, name in enumerate(SW_SOURCES)}


class _ProgressTqdm:
    """Stands in for the `tqdm` module inside demucs.apply: reports each finished segment."""

    def __init__(self, progress: Progress):
        self.progress = progress

    def tqdm(self, iterable, **_kwargs):
        items = list(iterable)

        def gen():
            for i, item in enumerate(items):
                yield item
                self.progress(i + 1, len(items))

        return gen()


class DemucsModel:
    model_id = "htdemucs_6s"

    def __init__(self, models_dir: Path, device: torch.device):
        if not (models_dir / DEMUCS_FILE).is_file():
            raise FileNotFoundError(f"model weights missing: {models_dir / DEMUCS_FILE}")
        bag_yaml = models_dir / f"{DEMUCS_NAME}.yaml"
        if not bag_yaml.is_file():
            bag_yaml.write_text(DEMUCS_BAG_YAML, encoding="utf-8")
        from demucs.pretrained import get_model

        # demucs 4.0.1 pickles the model class into the checkpoint; torch >= 2.6 refuses that by default.
        # The file is the SHA-256-checked Meta checkpoint, so allow a full load for this call only.
        plain_load = torch.load
        torch.load = lambda *args, **kwargs: plain_load(*args, **{"weights_only": False, **kwargs})
        try:
            self.bag = get_model(DEMUCS_NAME, repo=models_dir)
        finally:
            torch.load = plain_load
        self.bag.to(device).eval()
        self.device = device
        sub = self.bag.models[0]
        self.segment_length = int(sub.samplerate * float(sub.segment))
        self.stride = int((1 - DEMUCS_OVERLAP) * self.segment_length)
        self.max_shift = int(0.5 * sub.samplerate)

    def units(self, samples: int) -> int:
        return math.ceil((samples + self.max_shift) / self.stride) * len(self.bag.models) * DEMUCS_SHIFTS

    def warm_up(self) -> None:
        self.separate(np.zeros((2, SAMPLE_RATE * 2), dtype=np.float32), lambda *_: None)
        _sync(self.device)

    def separate(self, mix: np.ndarray, progress: Progress) -> dict[str, np.ndarray]:
        import demucs.apply

        wav = torch.from_numpy(mix)
        ref = wav.mean(0)
        mean, std = ref.mean(), ref.std().clamp_min(1e-8)
        wav = (wav - mean) / std
        original = demucs.apply.tqdm
        demucs.apply.tqdm = _ProgressTqdm(progress)
        try:
            with torch.inference_mode():
                sources = demucs.apply.apply_model(
                    self.bag, wav[None], device=self.device, shifts=DEMUCS_SHIFTS, split=True,
                    overlap=DEMUCS_OVERLAP, progress=True, num_workers=0,
                )[0]
        finally:
            demucs.apply.tqdm = original
        sources = sources * std + mean
        return {name: sources[i].numpy() for i, name in enumerate(self.bag.sources)}


def load_model(model_id: str, models_dir: Path, device: torch.device):
    if model_id == "sw":
        return SwModel(models_dir, device)
    if model_id == "htdemucs_6s":
        return DemucsModel(models_dir, device)
    raise ValueError(f"unknown model {model_id!r} (known: {', '.join(MODEL_IDS)})")
