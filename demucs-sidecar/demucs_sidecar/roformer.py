"""Band-Split RoFormer for inference (the BS-RoFormer SW 6-stem checkpoint).

Module layout and parameter names follow lucidrains/BS-RoFormer as used by
ZFTurbo/Music-Source-Separation-Training and nomadkaraoke/python-audio-separator
(all MIT), so their checkpoints load as is. Training-only parts (loss, dropout
knobs, linear attention, alternative backends) are left out. Licenses:
../THIRD_PARTY_NOTICES.md.
"""

from __future__ import annotations

import torch
import torch.nn.functional as F
from einops import pack, rearrange, unpack
from rotary_embedding_torch import RotaryEmbedding
from torch import nn


class RMSNorm(nn.Module):
    def __init__(self, dim: int):
        super().__init__()
        self.scale = dim**0.5
        self.gamma = nn.Parameter(torch.ones(dim))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        # Normalize in float32: half precision overflows in the squared sum.
        return F.normalize(x.float(), dim=-1).to(x.dtype) * self.scale * self.gamma


class FeedForward(nn.Module):
    def __init__(self, dim: int, mult: int = 4):
        super().__init__()
        inner = dim * mult
        # Dropout slots keep the checkpoint's indices (net.1 and net.4 are the linears).
        self.net = nn.Sequential(RMSNorm(dim), nn.Linear(dim, inner), nn.GELU(), nn.Dropout(0.0), nn.Linear(inner, dim), nn.Dropout(0.0))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


# Devices whose attention has no memory-efficient kernel: torch's math path holds the whole
# (batch, heads, n, n) score matrix, about 3.5 GB per time-transformer layer for one SW window,
# and an 8 GB Radeon on an Intel Mac ran out of memory (mac2019, 2026-10-23). Sliced there.
SLICED_ATTENTION_DEVICES = {"mps"}
ATTENTION_SLICE_BYTES = 256 * 2**20


def attention(q: torch.Tensor, k: torch.Tensor, v: torch.Tensor) -> torch.Tensor:
    batch, heads, n, _ = q.shape
    if q.device.type in SLICED_ATTENTION_DEVICES:
        step = max(1, ATTENTION_SLICE_BYTES // (heads * n * k.shape[-2] * q.element_size()))
        if step < batch:
            return torch.cat([F.scaled_dot_product_attention(q[i : i + step], k[i : i + step], v[i : i + step]) for i in range(0, batch, step)])
    return F.scaled_dot_product_attention(q, k, v)


class Attention(nn.Module):
    def __init__(self, dim: int, heads: int, dim_head: int, rotary_embed: RotaryEmbedding):
        super().__init__()
        self.heads = heads
        inner = heads * dim_head
        self.rotary_embed = rotary_embed
        self.norm = RMSNorm(dim)
        self.to_qkv = nn.Linear(dim, inner * 3, bias=False)
        self.to_gates = nn.Linear(dim, heads)
        self.to_out = nn.Sequential(nn.Linear(inner, dim, bias=False), nn.Dropout(0.0))

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = self.norm(x)
        q, k, v = rearrange(self.to_qkv(x), "b n (qkv h d) -> qkv b h n d", qkv=3, h=self.heads)
        q = self.rotary_embed.rotate_queries_or_keys(q)
        k = self.rotary_embed.rotate_queries_or_keys(k)
        out = attention(q, k, v)
        gates = self.to_gates(x)
        out = out * rearrange(gates, "b n h -> b h n 1").sigmoid()
        return self.to_out(rearrange(out, "b h n d -> b n (h d)"))


class Transformer(nn.Module):
    def __init__(self, dim: int, depth: int, heads: int, dim_head: int, rotary_embed: RotaryEmbedding, ff_mult: int = 4):
        super().__init__()
        self.layers = nn.ModuleList(
            nn.ModuleList([Attention(dim, heads, dim_head, rotary_embed), FeedForward(dim, ff_mult)]) for _ in range(depth)
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        for attn, ff in self.layers:
            x = attn(x) + x
            x = ff(x) + x
        return x


class BandSplit(nn.Module):
    def __init__(self, dim: int, dim_inputs: tuple[int, ...]):
        super().__init__()
        self.dim_inputs = dim_inputs
        self.to_features = nn.ModuleList(nn.Sequential(RMSNorm(d), nn.Linear(d, dim)) for d in dim_inputs)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        parts = x.split(self.dim_inputs, dim=-1)
        return torch.stack([net(p) for p, net in zip(parts, self.to_features)], dim=-2)


class MaskEstimator(nn.Module):
    def __init__(self, dim: int, dim_inputs: tuple[int, ...], depth: int, expansion: int):
        super().__init__()
        hidden = dim * expansion
        nets = []
        for d in dim_inputs:
            layers: list[nn.Module] = []
            sizes = (dim, *((hidden,) * (depth - 1)), d * 2)
            for i, (a, b) in enumerate(zip(sizes[:-1], sizes[1:])):
                layers.append(nn.Linear(a, b))
                if i < len(sizes) - 2:
                    layers.append(nn.Tanh())
            nets.append(nn.Sequential(nn.Sequential(*layers), nn.GLU(dim=-1)))
        self.to_freqs = nn.ModuleList(nets)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return torch.cat([net(band) for band, net in zip(x.unbind(dim=-2), self.to_freqs)], dim=-1)


class BSRoformer(nn.Module):
    def __init__(
        self,
        *,
        dim: int,
        depth: int,
        freqs_per_bands: tuple[int, ...],
        num_stems: int,
        stereo: bool = True,
        time_transformer_depth: int = 1,
        freq_transformer_depth: int = 1,
        dim_head: int = 64,
        heads: int = 8,
        mask_estimator_depth: int = 2,
        mlp_expansion_factor: int = 4,
        stft_n_fft: int = 2048,
        stft_hop_length: int = 512,
        stft_win_length: int = 2048,
        stft_normalized: bool = False,
    ):
        super().__init__()
        self.audio_channels = 2 if stereo else 1
        self.num_stems = num_stems
        time_rotary = RotaryEmbedding(dim=dim_head)
        freq_rotary = RotaryEmbedding(dim=dim_head)
        self.layers = nn.ModuleList(
            nn.ModuleList(
                [
                    Transformer(dim, time_transformer_depth, heads, dim_head, time_rotary),
                    Transformer(dim, freq_transformer_depth, heads, dim_head, freq_rotary),
                ]
            )
            for _ in range(depth)
        )
        self.final_norm = RMSNorm(dim)
        self.stft_kwargs = dict(n_fft=stft_n_fft, hop_length=stft_hop_length, win_length=stft_win_length, normalized=stft_normalized)
        self.stft_win_length = stft_win_length
        if sum(freqs_per_bands) != stft_n_fft // 2 + 1:
            raise ValueError("freqs_per_bands must cover every STFT bin")
        dim_inputs = tuple(2 * f * self.audio_channels for f in freqs_per_bands)
        self.band_split = BandSplit(dim, dim_inputs)
        self.mask_estimators = nn.ModuleList(
            MaskEstimator(dim, dim_inputs, mask_estimator_depth, mlp_expansion_factor) for _ in range(num_stems)
        )

    def forward(self, raw_audio: torch.Tensor) -> torch.Tensor:
        """(batch, channels, samples) -> (batch, stems, channels, samples)."""
        device = raw_audio.device
        length = raw_audio.shape[-1]
        # MPS lacks some complex ops: the spectral transforms run on the CPU there.
        spectral_device = torch.device("cpu") if device.type == "mps" else device
        window = torch.hann_window(self.stft_win_length, device=spectral_device)

        audio, packed = pack([raw_audio.float().to(spectral_device)], "* t")
        spec = torch.view_as_real(torch.stft(audio, **self.stft_kwargs, window=window, return_complex=True))
        (spec,) = unpack(spec, packed, "* f t c")
        spec = rearrange(spec, "b s f t c -> b (f s) t c")

        x = rearrange(spec, "b f t c -> b t (f c)").to(device)
        x = self.band_split(x)
        for time_transformer, freq_transformer in self.layers:
            x = rearrange(x, "b t f d -> b f t d")
            x, ps = pack([x], "* t d")
            x = time_transformer(x)
            (x,) = unpack(x, ps, "* t d")
            x = rearrange(x, "b f t d -> b t f d")
            x, ps = pack([x], "* f d")
            x = freq_transformer(x)
            (x,) = unpack(x, ps, "* f d")
            if device.type == "mps":
                # torch 2.2.2 on a Radeon (mac2019, 2026-10-23) returned a wrong result now and
                # then for a full 13 s window (5-10 dB from the CPU's, sometimes 107 dB); waiting
                # for the GPU after every layer gave the CPU's result every time.
                torch.mps.synchronize()
        x = self.final_norm(x)

        mask = torch.stack([estimator(x) for estimator in self.mask_estimators], dim=1)
        mask = rearrange(mask, "b n t (f c) -> b n f t c", c=2).float().to(spectral_device)
        spec = rearrange(spec, "b f t c -> b 1 f t c")
        masked = torch.view_as_complex(spec.contiguous()) * torch.view_as_complex(mask.contiguous())
        masked = rearrange(masked, "b n (f s) t -> (b n s) f t", s=self.audio_channels)
        audio = torch.istft(masked, **self.stft_kwargs, window=window, length=length)
        return rearrange(audio, "(b n s) t -> b n s t", s=self.audio_channels, n=self.num_stems).to(device)
