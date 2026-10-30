"""Split a guitar stem into one track per guitar part, guided by the parts' notes.

The editor sends the guitar parts of the song (name + notes in audio time). Steps:

1. Parts with the same notes all song long are one part (Lead + Alt. Lead); a part made of the
   other parts' notes (Combo = Lead + Rhythm) gets no track of its own and maps to theirs.
2. Note by note, who plays it: a note two parts play together, in a stretch where both mostly
   play the same thing, goes to a shared track that every one of those parts mutes. Too few such
   notes (< 5 %) are not worth a track and go back to each player.
3. Score-informed NMF on the stem (Ewert & Mueller): per track one harmonic template per pitch
   and an attack template, allowed only while that track has notes (plus a decaying ring-out);
   then a few free templates take what no notes explain (the remainder).
4. Masks: the notes' model times where in the panorama each track sits while it plays (local and
   whole-song). A playing track may also take sound from its side that its notes do not explain:
   arrangers simplify tabs while the guitar on the record plays on.
5. The remainder becomes a track of its own ("Guitar other") when it is a guitar of its own
   (loud, comes and goes) and a track is free, else is mixed into the song's Other stem, else
   (an even layer of body / fuzz / ring of the parts) is shared out among the tracks.

The masks of all outputs sum to 1: the tracks (+ remainder) add up to the input stem.
Prototype and listening tests: game repo T-249 (2026-10-23).
"""

from __future__ import annotations

from typing import Callable

import numpy as np
import torch

N_FFT, HOP = 4096, 1024
HARMONIC_OFFSET = {12: 12, 7: 19, 19: 19, 5: 24, 24: 24, 4: 28, 9: 28, 16: 28, 3: 31}  # fret -> semitones above the open string
RING_S = 1.0             # a note may keep sounding this long after its written end (open strings, let ring)
NMF_ITERS = 80
OTHER_START_ITER = 40    # the remainder templates start on what the tracks leave
REMAINDER_SHARE = 0.12   # a remainder below this share of the stem is never a guitar of its own
PAN_POWER = 2.0          # > 1: trust the panorama more than the notes' timbre
PAN_GLOBAL = 0.5         # weight of the whole-song pan position against the local (3 s) one
ALPHA_PAN_ONLY = 0.1     # how much a playing track may take by panorama alone
SHARED_TOGETHER = 0.6    # "play together" when this share of both parts' notes nearby match
SHARED_MIN_SHARE = 0.05  # a shared track needs at least this share of all notes

Progress = Callable[[int, int], None]


def part_events(notes: list[dict]) -> list[tuple[float, float, int, int]]:
    """(onset s, end s, sounding midi, semitones the pitch may rise) per note."""
    events = []
    for n in notes:
        midi = int(n["midi"])
        fret = n.get("fret")
        if n.get("harmonic") and fret in HARMONIC_OFFSET:
            midi = midi - int(fret) + HARMONIC_OFFSET[fret]
        up = int(np.ceil(max(float(n.get("maxBend") or 0), 0))) if n.get("bend") else 0
        if n.get("slide") and n.get("slideTarget") is not None and fret is not None:
            up = max(up, abs(int(n["slideTarget"]) - int(fret)))
        start = float(n["time"])
        events.append((start, start + max(float(n.get("duration") or 0), 0.08), midi, up))
    return sorted(events)


class _NoteIndex:
    def __init__(self, events):
        d: dict[int, list[float]] = {}
        for on, _, midi, _ in events:
            d.setdefault(midi, []).append(on)
        self.by_pitch = {m: np.array(sorted(v)) for m, v in d.items()}

    def has(self, on: float, midi: int, tol: float = 0.06) -> bool:
        arr = self.by_pitch.get(midi)
        if arr is None:
            return False
        j = int(np.searchsorted(arr, on))
        return (j < len(arr) and abs(arr[j] - on) <= tol) or (j > 0 and abs(arr[j - 1] - on) <= tol)


def cover(a, b) -> float:
    """Share of a's notes that b also plays (same pitch, onset within 60 ms)."""
    if not a:
        return 0.0
    index = _NoteIndex(b)
    return sum(index.has(on, midi) for on, _, midi, _ in a) / len(a)


def plan_tracks(parts: list[dict], max_tracks: int) -> dict:
    """Which tracks to make and which parts mute which. parts: [{name, events}]."""
    n = len(parts)
    c = np.array([[cover(parts[i]["events"], parts[j]["events"]) if i != j else 1.0 for j in range(n)] for i in range(n)])
    root = list(range(n))

    def find(i):
        while root[i] != i:
            i = root[i]
        return i

    for i in range(n):
        for j in range(i + 1, n):
            if c[i, j] >= 0.7 and c[j, i] >= 0.7:
                root[find(j)] = find(i)
    grouped: dict[int, list[int]] = {}
    for i in range(n):
        grouped.setdefault(find(i), []).append(i)
    groups = list(grouped.values())
    events_of = lambda g: [e for i in g for e in parts[i]["events"]]  # noqa: E731
    candidates = []
    for gi, g in enumerate(groups):
        others = [hj for hj in range(len(groups)) if hj != gi]
        if len(others) < 2:
            continue
        mine = events_of(g)
        union = [e for hj in others for e in events_of(groups[hj])]
        contributing = [hj for hj in others if cover(mine, events_of(groups[hj])) >= 0.2]
        covered = cover(mine, union)
        if covered >= 0.75 and len(contributing) >= 2:
            candidates.append((covered, gi, contributing))
    # Most composite first; a group another one is made of stays a base group, and at least two base
    # groups remain. (Lead + Rhythm + Combo where Lead and Rhythm double a riff could mark every group
    # composite: no track planned, and the split failed with a numpy "zero-size array" error.)
    composite = {}
    for _, gi, contributing in sorted(candidates, key=lambda c: -c[0]):
        used = {hj for parts_of in composite.values() for hj in parts_of}
        contributing = [hj for hj in contributing if hj not in composite]
        if gi in used or len(contributing) < 2 or len(groups) - len(composite) - 1 < 2:
            continue
        composite[gi] = contributing
    base = [gi for gi in range(len(groups)) if gi not in composite]
    gname = {gi: " + ".join(parts[i]["name"] for i in groups[gi]) for gi in range(len(groups))}

    def dedupe(events, tol=0.03):
        out, last = [], {}
        for e in sorted(events):
            if e[2] in last and e[0] - last[e[2]] <= tol:
                continue
            last[e[2]] = e[0]
            out.append(e)
        return out

    gev = {gi: dedupe(events_of(groups[gi])) for gi in base}
    index = {gi: _NoteIndex(gev[gi]) for gi in base}
    players = {gi: [frozenset([gi] + [gj for gj in base if gj != gi and index[gj].has(e[0], e[2])]) for e in gev[gi]] for gi in base}
    onsets = {gi: np.array([e[0] for e in gev[gi]]) for gi in base}
    matched = {gi: np.array([len(p) > 1 for p in players[gi]], dtype=float) for gi in base}

    def together(gi, t):
        lo, hi = np.searchsorted(onsets[gi], t - 3), np.searchsorted(onsets[gi], t + 3)
        return float(matched[gi][lo:hi].mean()) if hi > lo else 0.0

    keyed: dict[frozenset, list] = {}
    for gi in base:
        for k, e in enumerate(gev[gi]):
            key = players[gi][k]
            # Shared only where every one of those parts mostly plays the same thing: a part whose
            # few notes sit inside the other's chords keeps its own copy, and so does the other.
            if len(key) > 1 and min(together(g, e[0]) for g in key) < SHARED_TOGETHER:
                key = frozenset([gi])
            if len(key) > 1 and gi != min(key):
                continue  # a shared note is kept once
            keyed.setdefault(key, []).append(e)
    total = sum(len(v) for v in keyed.values())
    for key in [k for k in keyed if len(k) > 1 and len(keyed[k]) < SHARED_MIN_SHARE * total]:
        moved = keyed.pop(key)
        for g in key:
            keyed.setdefault(frozenset([g]), []).extend(moved)
    keys = sorted(keyed, key=lambda k: -len(keyed[k]))
    while len(keys) > max(max_tracks, 1):
        small = keys.pop()
        best = max(keys, key=lambda k: (len(small & k) / len(small | k), k >= small, len(keyed[k])))
        keyed[best] = keyed[best] + keyed.pop(small)
    # Tracks in the parts' order: each part's own first, then the shared ones.
    keys.sort(key=lambda k: (len(k), sorted(k)))
    track_events = [sorted(keyed[k]) for k in keys]
    track_names = [" & ".join(gname[g] for g in sorted(k)) for k in keys]
    part_tracks: list[list[int]] = [[] for _ in range(n)]
    for gi in base:
        for i in groups[gi]:
            part_tracks[i] = [t for t, k in enumerate(keys) if gi in k]
    for gi, members in composite.items():
        for i in groups[gi]:
            part_tracks[i] = [t for t, k in enumerate(keys) if set(k) & set(members)]
    shared = []
    for t, k in enumerate(keys):
        if len(k) < 2:
            continue
        ranges: list[list[float]] = []
        for on, off, _, _ in track_events[t]:
            if ranges and on - ranges[-1][1] <= 2.5:
                ranges[-1][1] = max(ranges[-1][1], off)
            else:
                ranges.append([on, off])
        shared += [{"track": track_names[t], "from": round(a, 1), "to": round(b, 1)} for a, b in ranges if b - a >= 2]
    return {"events": track_events, "names": track_names, "part_tracks": part_tracks, "shared": shared,
            "cover": [[round(float(v), 2) for v in row] for row in c]}


def _comb(f: np.ndarray, midi: int) -> np.ndarray:
    f0 = 440 * 2 ** ((midi - 69) / 12)
    w = np.zeros(len(f), dtype=np.float32)
    for k in range(1, 31):
        fk = f0 * k
        if fk > 12000:
            break
        lo, hi = fk * 2 ** (-50 / 1200) - 6, fk * 2 ** (50 / 1200) + 6
        w[(f >= lo) & (f <= hi)] = 1 / k
    return w


def _nmf(V: np.ndarray, W0: np.ndarray, H0: np.ndarray, owner: np.ndarray, device: torch.device, progress: Progress | None):
    """KL multiplicative updates; zeros of W0 / H0 (outside combs and notes) stay zero."""
    eps = 1e-9
    Vt = torch.from_numpy(V).to(device)
    W = torch.from_numpy(W0).to(device)
    H = torch.from_numpy(H0).to(device)
    free = torch.from_numpy(owner == -1).to(device)
    gen = torch.Generator().manual_seed(0)
    for it in range(NMF_ITERS):
        if it == OTHER_START_ITER and bool(free.any()):
            resid = torch.clamp(Vt - (W @ H), min=0)
            spec = resid.sum(dim=1) / torch.clamp(resid.sum(), min=eps)
            n_free = int(free.sum())
            noise = (0.5 + torch.rand((W.shape[0], n_free), generator=gen)).to(device)
            Wf = spec[:, None] * noise
            W[:, free] = Wf / (Wf.sum(dim=0, keepdim=True) + 1e-12)
            H[free] = (resid.sum(dim=0) / n_free)[None, :] + 1e-6
            del resid
        WH = W @ H + eps
        H *= (W.T @ (Vt / WH)) / (W.sum(dim=0)[:, None] + 1e-12)
        WH = W @ H + eps
        W *= ((Vt / WH) @ H.T) / (H.sum(dim=1)[None, :] + 1e-12)
        norm = W.sum(dim=0, keepdim=True) + 1e-12
        W /= norm
        H *= norm.T
        if device.type == "mps":
            torch.mps.synchronize()  # see roformer.py: torch 2.2 on a Radeon returned stale results without it
        if progress:
            progress(it + 1, NMF_ITERS)
    fit = float(1 - (Vt - (W @ H)).abs().sum() / Vt.sum())
    models = []
    for k in sorted(set(owner.tolist()) - {-1}):
        sel = torch.from_numpy(owner == k).to(device)
        models.append((W[:, sel] @ H[sel]).float().cpu().numpy())
    remainder = (W[:, free] @ H[free]).float().cpu().numpy() if bool(free.any()) else np.zeros_like(V)
    return models, remainder, fit


def split(audio: np.ndarray, sr: int, parts: list[dict], max_tracks: int, other_slot: bool, device: torch.device,
          progress: Progress | None = None) -> dict:
    """audio: (2, n) float32 guitar stem. parts: [{name, notes}] (editor note dicts).

    max_tracks: how many guitar tracks the song may hold (the remainder takes one when it is a
    guitar of its own). other_slot: whether an Other stem exists to take the remainder instead.
    """
    parts = [{"name": p["name"], "events": part_events(p.get("notes") or [])} for p in parts]
    plan = plan_tracks(parts, max_tracks)
    n_tracks = len(plan["events"])

    x = torch.from_numpy(np.ascontiguousarray(audio, dtype=np.float32))
    window = torch.hann_window(N_FFT)
    spec = [torch.stft(x[c], N_FFT, HOP, window=window, center=True, return_complex=True).numpy().astype(np.complex64) for c in range(2)]
    SL, SR = spec
    V = ((np.abs(SL) + np.abs(SR)) / 2 + 1e-9).astype(np.float32)
    F, T = V.shape
    f = np.fft.rfftfreq(N_FFT, 1 / sr)
    fps = sr / HOP

    cols_W, cols_H, owner = [], [], []
    activity = np.zeros((n_tracks, T), dtype=np.float32)
    tail = np.linspace(0.5, 0.05, int(RING_S * fps)).astype(np.float32)
    rng = np.random.default_rng(0)
    for t, events in enumerate(plan["events"]):
        pitches: dict[int, np.ndarray] = {}
        onsets = np.zeros(T, dtype=np.float32)
        for on, off, midi, up in events:
            i0, i1 = max(int((on - 0.10) * fps), 0), min(int((off + 0.25) * fps) + 1, T)
            i2 = min(i1 + len(tail), T)
            activity[t, i0:i2] = 1
            for d in range(-1, up + 2):
                row = pitches.setdefault(midi + d, np.zeros(T, dtype=np.float32))
                row[i0:i1] = np.maximum(row[i0:i1], 1.0 if d == 0 else 0.5)
                if d == 0 and i2 > i1:  # the string rings on after the written note ends
                    row[i1:i2] = np.maximum(row[i1:i2], tail[: i2 - i1])
            onsets[max(int((on - 0.05) * fps), 0):min(int((on + 0.08) * fps) + 1, T)] = 1
        for midi, act in sorted(pitches.items()):
            cols_W.append(_comb(f, midi)); cols_H.append(act); owner.append(t)
        cols_W.append((f < 12000).astype(np.float32)); cols_H.append(onsets); owner.append(t)
    for _ in range(4):  # the remainder, started after the tracks settle
        cols_W.append((rng.random(F) * (f < 12000)).astype(np.float32)); cols_H.append(np.zeros(T, dtype=np.float32)); owner.append(-1)
    W0 = np.array(cols_W, dtype=np.float32).T.copy()
    H0 = np.array(cols_H, dtype=np.float32)
    del cols_W, cols_H
    owner_arr = np.array(owner)
    W0 /= W0.sum(axis=0, keepdims=True) + 1e-12
    H0 *= V.sum() / max(float((W0 @ H0).sum()), 1e-9)

    used = device
    try:
        models, remainder, fit = _nmf(V, W0, H0, owner_arr, device, progress)
    except (RuntimeError, NotImplementedError):
        if device.type == "cpu":
            raise
        used = torch.device("cpu")
        models, remainder, fit = _nmf(V, W0, H0, owner_arr, used, progress)
    del W0, H0

    # Pan prior: where each track sits (3 s blocks mixed with the whole song), while it plays.
    aL, aR = np.abs(SL), np.abs(SR)
    pan = (aR - aL) / np.maximum(aR + aL, 1e-9)
    del aL, aR
    idx = np.clip(((pan + 1) / 2 * 20).astype(np.int32), 0, 19)
    block = int(3 * fps)

    def pan_weight(m, gate):
        hg = np.convolve(np.bincount(idx.ravel(), weights=m.ravel(), minlength=20) + 1e-6, [0.25, 0.5, 0.25], mode="same")
        global_density = hg / hg.sum() * 20
        q = np.zeros((F, T), dtype=np.float32)
        for b0 in range(0, T, block):
            sl = slice(b0, min(b0 + block, T))
            h = np.convolve(np.bincount(idx[:, sl].ravel(), weights=m[:, sl].ravel(), minlength=20) + 1e-6, [0.25, 0.5, 0.25], mode="same")
            density = (1 - PAN_GLOBAL) * (h / h.sum() * 20) + PAN_GLOBAL * global_density
            q[:, sl] = density[idx[:, sl]] * (gate[sl][None, :] if gate is not None else 1.0)
        return q

    comps = models + [remainder]
    total = sum(comps) + 1e-9
    pans = [pan_weight(m, activity[k] if k < n_tracks else None) for k, m in enumerate(comps)]
    psum = sum(pans) + 1e-12
    play = [ALPHA_PAN_ONLY * activity[k][None, :] for k in range(n_tracks)] + [0.0]
    masks = [((m + 1e-9) / total + a) * (p / psum) ** PAN_POWER for m, p, a in zip(comps, pans, play)]
    del comps, total, models, remainder
    wsum = sum(masks) + 1e-12
    for m in masks:
        m /= wsum
    del wsum

    # Is the remainder a guitar of its own? A leftover lies as an even layer under the parts; an
    # extra guitar comes and goes (an overdub in the choruses) or plays while no part has notes.
    e_frames = (np.abs(SL) ** 2 + np.abs(SR) ** 2).sum(axis=0)
    e_stem = float(e_frames.sum()) or 1e-12
    r_frames = (np.abs(masks[-1] * SL) ** 2 + np.abs(masks[-1] * SR) ** 2).sum(axis=0)
    share = float(r_frames.sum() / e_stem)
    blk = int(10 * fps)
    shares = [r_frames[b0:b0 + blk].sum() / e_frames[b0:b0 + blk].sum() for b0 in range(0, T, blk)
              if e_frames[b0:b0 + blk].sum() > e_stem / (T / blk) * 0.1]
    variation = float(np.std(shares) / max(np.mean(shares), 1e-9)) if len(shares) > 2 else 0.0
    idle = activity.max(axis=0) == 0
    alone = float(r_frames[idle].sum() / max(r_frames.sum(), 1e-12))
    own_guitar = share >= REMAINDER_SHARE and (variation >= 0.5 or alone >= 0.3)
    if own_guitar and n_tracks < max_tracks:
        mode = "track"
    elif own_guitar and other_slot:
        mode = "other"
    else:
        mode = "shared"
        # Shared out by where the tracks sit and whether they play at that moment.
        weights = [(p / psum) * (0.15 + activity[k][None, :]) for k, p in enumerate(pans[:-1])]
        wsum = sum(weights) + 1e-12
        masks = [masks[k] + masks[-1] * weights[k] / wsum for k in range(n_tracks)] + [None]
    del pans, psum

    def render(mask):
        out = []
        for S in (SL, SR):
            y = torch.istft(torch.from_numpy(mask * S), N_FFT, HOP, window=window, center=True, length=audio.shape[1])
            out.append(y.numpy())
        return np.stack(out).astype(np.float32)

    tracks = []
    for k in range(n_tracks):
        e = np.abs(masks[k] * SL) ** 2 + np.abs(masks[k] * SR) ** 2
        lcr, _ = np.histogram(pan.ravel(), bins=[-1, -0.25, 0.25, 1.0001], weights=e.ravel())
        tracks.append({"name": plan["names"][k], "audio": render(masks[k]), "share": round(float(e.sum() / e_stem), 3),
                       "leftCenterRight": [round(float(v / max(lcr.sum(), 1e-12)), 2) for v in lcr]})
    remainder_audio = render(masks[-1]) if mode != "shared" else None
    return {
        "tracks": tracks,
        "partTracks": plan["part_tracks"],
        "shared": plan["shared"],
        "cover": plan["cover"],
        "remainder": {"mode": mode, "share": round(share, 3), "variation": round(variation, 2), "whileNoPartPlays": round(alone, 2),
                      "audio": remainder_audio},
        "modelFit": round(fit, 3),
        "device": used.type,
    }
