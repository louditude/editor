# Music Editor

Content editor for the UE game in the parent folder: builds `.sngzip` song packages (audio, notes timed to audio, sheet images, preview, cover, effect presets, loudness targets, stage lighting) from MP3 + Guitar Pro/MusicXML scores. Vue 3 + Vuetify 3; runs in the browser (Light edition) or as an Electron desktop app with Demucs stem separation (Full edition).

```bash
npm install
npm run serve          # Light edition dev server
npm run electron:dev   # Full edition in Electron
npm run build          # production build (Light); build:full for Electron
```

**Documentation:** start at [`docs/README.md`](docs/README.md). Agents: see [`AGENTS.md`](AGENTS.md).

## License

MIT © 2025-2026 The Louditude authors.

Third-party code and fonts keep their own licences. Every production build lists them in `third-party-notices.txt`, also linked from the start page; see [`docs/reference/third-party-licences.md`](docs/reference/third-party-licences.md).

The stem separation models are not part of this repository and **are not under its MIT licence**. The Full edition downloads them on first use, and their terms differ: see [`demucs-sidecar/THIRD_PARTY_NOTICES.md`](demucs-sidecar/THIRD_PARTY_NOTICES.md).
