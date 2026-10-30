# Third-party notices: stem engine

Shipped with the editor (`demucs_sidecar/`):

| Part | Origin | License |
|---|---|---|
| `demucs_sidecar/roformer.py` | Inference-only rewrite of Band-Split RoFormer. Module layout and parameter names follow [lucidrains/BS-RoFormer](https://github.com/lucidrains/BS-RoFormer) as used in [ZFTurbo/Music-Source-Separation-Training](https://github.com/ZFTurbo/Music-Source-Separation-Training) and [nomadkaraoke/python-audio-separator](https://github.com/nomadkaraoke/python-audio-separator) | MIT (notices below) |
| `demucs_sidecar/models.py` overlap-add | Same scheme as MSST `demix` (fade window, reflect padding) | MIT (MSST notice below) |

Downloaded on first use, never bundled (`src/stemEngine/engine.js`):

| Part | Source | License / terms |
|---|---|---|
| uv | astral-sh/uv GitHub releases | MIT or Apache-2.0 |
| CPython | python-build-standalone (through uv) | PSF and bundled-library licenses |
| PyTorch, torchaudio | download.pytorch.org (Windows), PyPI (macOS) | BSD-3-Clause |
| demucs 4.0.1 (code) | PyPI | MIT |
| imageio-ffmpeg 0.6.0 and the FFmpeg 7.1 binary inside it | PyPI | imageio-ffmpeg: BSD-2-Clause; the binary is a static GPL build of FFmpeg (gyan.dev on Windows) |
| htdemucs_6s weights | dl.fbaipublicfiles.com (Meta) | No separate license. The Demucs author describes the pretrained weights as for personal / research use (MUSDB18 training data): facebookresearch/demucs#384 |
| BS-RoFormer SW weights | python-audio-separator release, two Hugging Face mirrors (same SHA-256) | No license published; the trainer is not known. Owner's decision to use it: game repo `Docs/Decisions/0048-stem-engine-on-demand.md` |

## MIT notices

```
Copyright (c) 2023 Phil Wang                      (lucidrains/BS-RoFormer)
Copyright (c) 2024 Roman Solovyev (ZFTurbo)       (Music-Source-Separation-Training)
Copyright (c) 2023 karaokenerds                   (python-audio-separator)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
