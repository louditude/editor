# Stem engine package locks

One hash-pinned requirements file per package set. The editor installs one of them into its own
venv with `uv pip sync --require-hashes` (`src/stemEngine/engine.js`, `VARIANTS`).

| File | Platform | torch | Extra index |
|---|---|---|---|
| `win-x64-cuda.txt` | Windows x64, NVIDIA compute capability 7.5+ | 2.11.0+cu128 | `https://download.pytorch.org/whl/cu128` |
| `win-x64-cpu.txt` | Windows x64, other GPUs | 2.11.0+cpu | `https://download.pytorch.org/whl/cpu` |
| `linux-x64-cuda.txt` | Linux x64 (glibc), NVIDIA compute capability 7.5+ | 2.11.0+cu128 (CUDA libraries as `nvidia-*` wheels) | `https://download.pytorch.org/whl/cu128` |
| `linux-x64-cpu.txt` | Linux x64 (glibc), other GPUs | 2.11.0+cpu | `https://download.pytorch.org/whl/cpu` |
| `mac-arm64.txt` | macOS, Apple silicon | 2.11.0 | — |
| `mac-x64.txt` | macOS, Intel | 2.2.2 (last Intel build), numpy < 2 | — |

Python is 3.12 (`PYTHON_VERSION` in `engine.js`). Top-level packages: `requirements.in`; pinned
torch per set: `override-<set>.txt`.

## Regenerate

From `demucs-sidecar/`, with uv 0.12 or newer:

```bash
uv pip compile locks/requirements.in --python-version 3.12 --python-platform x86_64-pc-windows-msvc --generate-hashes --no-header \
  --extra-index-url https://download.pytorch.org/whl/cu128 --index-strategy unsafe-best-match \
  --override locks/override-win-x64-cuda.txt -o locks/win-x64-cuda.txt
uv pip compile locks/requirements.in --python-version 3.12 --python-platform x86_64-pc-windows-msvc --generate-hashes --no-header \
  --extra-index-url https://download.pytorch.org/whl/cpu --index-strategy unsafe-best-match \
  --override locks/override-win-x64-cpu.txt -o locks/win-x64-cpu.txt
uv pip compile locks/requirements.in --python-version 3.12 --python-platform x86_64-unknown-linux-gnu --generate-hashes --no-header \
  --extra-index-url https://download.pytorch.org/whl/cu128 --index-strategy unsafe-best-match \
  --override locks/override-linux-x64-cuda.txt -o locks/linux-x64-cuda.txt
uv pip compile locks/requirements.in --python-version 3.12 --python-platform x86_64-unknown-linux-gnu --generate-hashes --no-header \
  --extra-index-url https://download.pytorch.org/whl/cpu --index-strategy unsafe-best-match \
  --override locks/override-linux-x64-cpu.txt -o locks/linux-x64-cpu.txt
uv pip compile locks/requirements.in --python-version 3.12 --python-platform aarch64-apple-darwin --generate-hashes --no-header \
  --override locks/override-mac-arm64.txt -o locks/mac-arm64.txt
uv pip compile locks/requirements.in --python-version 3.12 --python-platform x86_64-apple-darwin --generate-hashes --no-header \
  --override locks/override-mac-x64.txt -o locks/mac-x64.txt
```

A changed lock file changes its SHA-256, so every installed engine re-syncs its venv on the next
stem split. Moving to another CUDA build: update `extraIndex`, `downloadBytes` / `unpackedBytes` and
`MIN_COMPUTE_CAPABILITY` in `engine.js` (the supported GPUs are `torch.cuda.get_arch_list()`).
