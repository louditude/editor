# Stem engine (Python side)

The Python half of the Music Editor's stem separation: splits a song into six stems (drums, bass,
vocals, guitar, piano, other) with BS-RoFormer SW (best quality) or Demucs `htdemucs_6s` (fast).

It is **not** packaged with a Python of its own. The editor installs a managed Python and the
pinned packages of `locks/` into `~/.cache/music-editor/stem-engine/` on the first split
(`src/stemEngine/engine.js`) and runs this package there with `PYTHONPATH` pointing at this
folder. Full description: `docs/architecture/stem-engine.md`.

| Path | What |
|---|---|
| `demucs_sidecar/cli.py` | Commands `separate`, `probe`, `info`; JSON result on stdout, `STEM_EVENT {json}` progress on stderr |
| `demucs_sidecar/models.py` | The two models, device choice (CUDA, MPS, CPU), chunked inference, CPU fallback |
| `demucs_sidecar/roformer.py` | BS-RoFormer for inference (loads the SW checkpoint) |
| `demucs_sidecar/audio_io.py` | Decode / encode through ffmpeg |
| `locks/` | Hash-pinned package sets per platform (`locks/README.md`) |
| `THIRD_PARTY_NOTICES.md` | Licenses and origin of code and weights |

## Run by hand

After the editor (or `npm run test:stems`) has installed the engine:

```bash
# Windows: ~/.cache/music-editor/stem-engine/venv/Scripts/python.exe
PY=~/.cache/music-editor/stem-engine/venv/bin/python
MODELS=~/.cache/music-editor/stem-engine/models
PYTHONPATH=. $PY -m demucs_sidecar info
PYTHONPATH=. $PY -m demucs_sidecar probe song.mp3 -o out/probe --models-dir $MODELS
PYTHONPATH=. $PY -m demucs_sidecar separate song.mp3 -o out/stems --model sw --models-dir $MODELS
```
