---
title: Stem Engine (stem separation)
type: system
status: stable
code:
  - demucs-sidecar/
  - src/stemEngine/
  - electron/stem-engine-ipc.cjs
  - electron/preload.cjs
  - src/platform/electronShell.js
  - src/components/StemSplit.vue
  - src/components/StemMoveOptions.vue
  - src/components/Modals/EditAudio.vue
  - src/services/StemApplyService.js
  - src/services/GuitarSplitService.js
  - src/utils/stemEngineText.js
  - src/stemEngine/guitarParts.js
  - src/stemEngine/stemMoves.js
  - src/constants/stemAudio.js
  - src/audioTools/audioTools.js
  - scripts/test-stem-engine.mjs
  - scripts/test-guitar-split.mjs
  - scripts/test-note-split.mjs
  - tests/stem-apply.js
  - tests/audio-track-edit.js
  - src/services/AudioTrackEditService.js
  - src/components/Modals/MergeTracks.vue
  - src/components/Modals/SplitStems.vue
  - src/utils/fragmentMove.js
  - src/store/project.js
related:
  - architecture/process-model.md
  - architecture/project-store.md
 
 
  - integration/game-contract.md
  - getting-started.md
last_verified: 2026-12-24 @ d41d0f6 (+ uncommitted: the songs of a batch import, `stems:encode`); before: 2026-12-22 @ d359bda (+ uncommitted: the stems right after New song, the guitars after the sync); before: 2026-12-21 @ 3d76227 (+ uncommitted: a write error fails the download); before: 2026-12-19 @ 81f054d (+ uncommitted: the built-in imports are gone, importers replace them)
---

# Stem Engine (stem separation)

Full edition only. Splits a song into six stems (Drums, Bass, Vocals, Guitar, Piano, Other) with one of two models: **BS-RoFormer SW** (best quality) or **Demucs `htdemucs_6s`** (fast). Nothing heavy ships with the app: the first split downloads uv, a managed Python, the pinned packages and the weights into `~/.cache/music-editor/stem-engine/`. The split runs in the background after an import with "Split mix into stems", or from **Split** on any audio track (§ Split on an audio lane); the stems then replace that track. With **Split guitars by part** the Guitar stem is then split into one track per guitar part, from the parts' notes (§ Guitar split by part). A stem the song does not have can go into another one (§ Stems the song does not have). Owner decisions and model comparison: game repo `Docs/Decisions/0048-stem-engine-on-demand.md`, guitar split `Docs/Decisions/0049-guitar-tracks-per-part.md`.

## Responsibilities

- Install the engine on demand: package set per machine, hash-pinned packages, weights from several mirrors (`src/stemEngine/engine.js`).
- Time both models on one window of the song and estimate the whole song on this computer (`probe`).
- Pick the model: best quality without asking when it finishes within 20 minutes, else the user chooses (`src/stemEngine/choice.js`, `src/components/StemSplit.vue`).
- Separate on the best device (CUDA, Apple GPU, CPU) and fall back to the CPU when the GPU fails (`demucs-sidecar/demucs_sidecar/`).
- Split the guitar stem by the song's guitar parts when asked (`demucs_sidecar/guitar_parts.py`).
- Add a stem the song does not have to the stem the user picked (`--move`, `demucs_sidecar/cli.py`).
- Replace the mix with the stems and point every part and lyrics track at its stems (`src/services/StemApplyService.js`), or one track of several with its stems (`applyTrackStems`).
- Edit tracks by hand without the engine: merge, merge into a picked track, move a fragment's sound to another track with Ctrl+Z (`src/services/AudioTrackEditService.js`).

**Not responsible for:** which audio the game mutes during a part (game side, `audioIds` → `integration/game-contract.md`); the import flows themselves ().

## Key pieces

| Piece | File | Role |
|---|---|---|
| `engineStatus`, `installEngine`, `probeSong`, `separateSong`, `splitGuitars`, `runSidecar`, `engineFfmpeg` | `src/stemEngine/engine.js` | Node-only ESM: install and run. Loaded by Electron main (dynamic `import()`) and by the the tab site CLI |
| `autoStemModel`, `BEST_QUALITY_AUTO_LIMIT_SECONDS`, `formatDuration`, `formatBytes` | `src/stemEngine/choice.js` | Pure; used by the renderer and the CLI |
| `registerStemEngineIpc` | `electron/stem-engine-ipc.cjs` | `stems:*` IPC, temp job folders, one separation at a time |
| `musicEditorShell.stems` | `electron/preload.cjs` | Renderer bridge; `getStemBridge()` / `isElectronStemSplitAvailable()` in `src/platform/electronShell.js` |
| `StemSplit` | `src/components/StemSplit.vue` | Setup / probe / choice dialog and the run screen (stems, then guitars); mounted once in `App.vue` |
| `splitGuitarStem` | `src/services/GuitarSplitService.js` | The guitar stage of a finished stem split, for `StemSplit` and for the batch |
| `createSongSplitter` | `src/importers/batch/splitSong.js` | The songs of a batch import, one after another without windows (`flows/batch-import.md` § Stems) |
| `variantText`, `installText`, `bytesText`, `isLowMemory`, `splitErrorText` | `src/utils/stemEngineText.js` | What the engine says about itself, in the editor's language |
| `guitarPartsForSplit`, `guitarArrangementCount` | `src/stemEngine/guitarParts.js` | Pure: the project's guitar parts with notes (cut to the fields the split reads); guitar arrangements of a CDLC song |
| `guitarTrackBudget`, `MAX_GAME_AUDIO_TRACKS`, `MAX_GUITAR_TRACKS` | `src/constants/stemAudio.js` | Room for guitar tracks: 8 audio tracks a song in the game, at most 3 guitar tracks |
| `STEM_MOVE_SOURCES`, `STEM_MOVE_TARGETS` | `src/constants/stemAudio.js` | Stems a split can leave out (every stem but Other), and the stems that can take their sound (all six) |
| `stemMoveTargets`, `setStemAbsent` | `src/stemEngine/stemMoves.js` | Pure: the rules of the "No drums" … "No piano" rows |
| `StemMoveOptions` | `src/components/StemMoveOptions.vue` | Those rows; `v-model` is `{ guitar: "bass" }`. In the Split window and in an importer's stem options (`StemSplitOptions.vue`) |
| `applyStemsToProject` | `src/services/StemApplyService.js` | The song's single mix → stem tracks (Guitar or the guitar tracks), `audioIds` of every part, active audio, `audioRevision` |
| `applyTrackStems` | `src/services/AudioTrackEditService.js` | One track of several → its stems in its place; only the parts and lyrics over that track change |
| Split dialog | `src/components/Modals/SplitStems.vue` | **Split** on the active audio lane (`AppContent` emits `split-audio`, `App.openSplitStems` checks the edition): into stems (`StemMoveOptions`; the guitar split only for a song's single track) or by notes (the parts); Start → `App.splitAudioTrack` / `App.splitTrackByNotes` start `StemSplit` |
| `mergeIntoTrack`, `applyMergedTrack({ into })` | `src/services/AudioTrackEditService.js`, `src/components/Modals/EditAudio.vue` | Merge into: the audio track dialog adds this track's sound to a picked one |
| `moveAudioFragment`, `applyMovedFragment`, `undoAudioEdit`; `moveFragmentChannels` | `src/services/AudioTrackEditService.js`; `src/utils/fragmentMove.js` | Move a fragment (Shift + drag on the waveform) and its Ctrl+Z; `projectStore._audioUndo` |
| `demucs_sidecar` (`cli.py`, `models.py`, `roformer.py`, `audio_io.py`, `guitar_parts.py`) | `demucs-sidecar/` | Python side, run with the engine's venv Python |
| Locks | `demucs-sidecar/locks/` | `win-x64-cuda`, `win-x64-cpu`, `linux-x64-cuda`, `linux-x64-cpu`, `mac-arm64`, `mac-x64` (`locks/README.md`) |

## Flow after an import

```mermaid
sequenceDiagram
  participant A as App.vue
  participant S as StemSplit.vue
  participant M as Electron main (stem-engine-ipc)
  participant E as engine.js + Python sidecar
  A->>A: importSongDraft → "Full song" track, { mixFile, songKey }
  A->>S: start({ mixFile, songKey, title }) when "Split mix into stems" was on
  S->>M: stems:status
  alt engine not ready
    S->>S: dialog "Split into stems": download size, Download / Cancel
    S->>M: stems:install (progress: stems:install-progress)
  end
  S->>M: stems:open-job (mix bytes) → jobId; stems:probe
  M->>E: probe: time htdemucs_6s, then one SW window; guitar previews
  alt SW estimate <= 20 min
    S->>M: stems:separate(sw)
  else
    S->>S: choice dialog (Best quality / Fast, ETA, hear the guitar of each)
    S->>M: stems:separate(chosen)
  end
  Note over S: progress card bottom-right, the user keeps editing
  M-->>S: stems (6 × MP3 bytes)
  S->>S: applyStemsToProject → snackbar "Stems added"
```

- **Choice dialog:** two options with the estimate of this computer, "Hear 13 s of the guitar: best · fast" (the probe window of both models), "The editor waits until the stems are ready (you can stop it).", Cancel / Start. There is no "remember my choice" (owner, 2026-10-22).
- **Run screen** (owner, 2026-10-29: nothing else may be done while it splits): a full-screen, persistent modal over the dimmed, blurred editor (before: a card in the bottom-right corner while editing went on): "Splitting into stems", the song title, percent and time left (the probe estimate until a quarter is done, then the measured pace), the progress bar in the paint, "The stems replace the full mix when they are ready.", **Stop splitting** (in the guitar stage **Stop the guitar split**). Space does not reach the player under it (`AppContent.onKeyDown` skips while an overlay is open). Stopped during "Splitting the guitars by part", only the guitar split stops: the six stems are added and the snackbar says the guitars stay in one track (before 2026-10-23 all stems were lost).
- **One run at a time:** every start, cancel and finish bumps `StemSplit.run`; a step of an older run that resumes afterwards (the job was still opening, the engine status came back late) closes its job and stops. A new split stops the running one entirely, its guitar stage included.
- **Project changes while it runs:** the mix is found by `File` identity. If the "Full song" track leaves the project (deleted, new project, another project opened), the card stops the job (`mixInProject` watcher). A result that arrives anyway is dropped with a notice.
- **Save / New / Open project, a dropped package while it runs:** the run screen covers them now; `App.vue` still asks first (`confirmStemSplitStop` for Save, `confirmCloseSong` for the others) should one get through (a menu shortcut, a drop). Saving keeps the full mix; save again after the stems are added.
- **Failure dialog:** "Stem separation failed", the error, "The project keeps the full mix.", Close. When the error reads like a lack of memory (`isLowMemory` in `src/utils/stemEngineText.js`: torch's "not enough memory" / "CUDA out of memory", ffmpeg's "Cannot allocate memory", `MemoryError`, Windows' silent crash 0xC0000005 = exit code 3221225477) it says "Most likely the computer ran out of memory. Close other programs (games, browser tabs, DAWs) to free memory and try again." with the raw error in small print (owner, 2026-10-29). **Try again** (while the mix is still in the project) starts the same split over: same mix, title and guitar choice, probe included.

- **The stems first, the guitars after the sync** (owner 2026-12-22, game ADR 0158; before, owner 2026-11-09, one split after the notes and the sync): the six stems do not read the notes, so New song's "One file: split it into instruments" starts them with Create song (`App.newSongCreated`). A guitar split reads the notes in audio time: the checklist's optional **Split the guitars** (`flows/new-song.md`) splits the Guitar track by the guitar parts' notes once they are in time (§ Split by notes; `App.splitGuitars`). `StemSplit` then marks the kept mix as split with guitars (`splitGuitars`, `beatsKey` from the start of the run), so a later sync change offers Split again. The dialog's Start with "Split guitars by part" on and 0–1 sync points asks "Do the notes match the recording?" (`App.confirmSplitSync`).
- **Split again:** after a split the mix stays in memory until the song is closed (`projectStore.getSplitSource()`: file, song key, the choices, `beatsKey` = the bars when the guitar split read the notes; never saved, so an opened song cannot split again). When the bars have moved since a guitar split, the checklist offers **Split again**: `StemSplit.start({ again: true })` runs the same split on the kept mix (the room for guitars is that of a one-track song), and `applyStemsToProject({ replaceAll: true })` replaces every audio track; parts and lyrics point at the new stems, track renames and cues on the old tracks are lost. Stopping or failing keeps the old stems.
- **Start from the audio lane:** see § Split on an audio lane. With the song's single track the stems replace the mix as after an import, and the dialog offers "Split guitars by part (parts)" when the project has two or more guitar parts with notes, else shows it disabled with "import them first (Import part)".

## Split on an audio lane

Owner 2026-12-06: "every audio track can be split into stems; two ways: without the parts and with the parts" (before: **Split into stems** only on a song's single track, since 2026-10-29; **Split by notes** as a button of its own, since 2026-11-12). The active audio lane's head has one **Split** button (Full with the stem engine; Light shows the Full-only dialog, `FULL_FEATURES.stemSplit`). `SplitStems.vue` ("Split “<track>”") asks how:

- **Split into stems** (default): the stem model, no parts needed. `StemMoveOptions` rows (§ Stems the song does not have) pick the stems the track gets; "Tracks: Drums, Bass, …" lists them. More than `MAX_GAME_AUDIO_TRACKS` (8) tracks in the song afterwards: a warning, Start disabled (tick more stems as missing, or merge or delete a track). With the song's single track it is the split of § Flow after an import (guitar split, Split again); otherwise § Split a track into stems.
- **Split by notes**: § Split by notes, the picked parts (the ones over the track ticked first, at least two).

## Split a track into stems

A track of a song with other tracks: `App.splitAudioTrack` → `StemSplit.start({ inPlace: true, trackName })`. Same setup, probe, model choice and run screen ("Splitting “<track>” into stems", "The new tracks replace “<track>”…"), the job gets the track's own bytes with its extension (an Ogg or WAV stem stays recognisable; before, the mix was always sent as `.mp3`). No guitar split, no "Split again" source. `applyTrackStems` (sync, tested without Web Audio):

- the stems (without the moved ones) take the track's place in `STEM_AUDIO_ROLE_ORDER`; a name another track already has gets a number ("Vocals 2"); files `<songKey>_<name>.mp3`;
- a part that played over the track plays over its own stem instead (`resolveStemAudioIndexForInstrument`; a moved stem's parts over the stem that took its sound) and keeps its other tracks; lyrics over the track → Vocals (or where its sound went); a light cue → the first stem; parts not over the track do not change;
- loudness curves of the touched parts are measured again; the track gone meanwhile = nothing changes ("dropped" snackbar).

Measured 2026-12-07 in the dev editor (RTX 3060 Ti): the Other stem of a 2:50 song with "No drums" and "No bass" → Vocals 2, Guitar 2, Piano, Other in ~40 s (SW model), snackbar "“Other” is split into: Vocals 2, Guitar 2, Piano, Other.".

## Stems the song does not have

Owner, 2026-10-30: the model hears one instrument as another (Muse, Feeling Good has no guitar, and its fuzz bass came out as Guitar). Owner, 2026-12-06: every stem ("no drums? where does the sound go then"), so a split can also pull one instrument out (tick all but Vocals: Vocals + Other). Where the split is offered (the Split dialog, step 2 of both imports, under "Split mix into stems") `StemMoveOptions` shows a hint and one row per stem of `STEM_MOVE_SOURCES` (Drums, Bass, Vocals, Guitar, Piano; Other always stays): the checkbox **No drums** … **No piano** (before 2026-12-06: "This song has no guitar / bass / piano") and, once ticked, the dropdown **Move its sound to**.

- **Rules** (`stemMoves.js`): a stem starts on Other (no part plays it); the dropdown lists `STEM_MOVE_TARGETS` (all six, in English like the tracks) without the stem itself and without stems ticked as gone. Ticking a stem that another one was moved to sends that one back to Other, so there are no chains. Other is never a source (`cli.py` refuses `other=…` with exit code 2).
- **Audio:** `demucs_sidecar/cli.py` `--move guitar=bass` adds the float stems before the MP3s are written, so nothing is encoded twice and the stems still sum to the mix. The moved stem gets no file and is missing from `manifest.stems`; `manifest.moves` repeats the moves. A bad or chained move fails with exit code 2 (the dialog cannot produce one).
- **Project:** `applyStemsToProject({ stemMoves })` makes no track for a moved stem and points its parts at the target (a guitar part in a "no guitar" song plays Bass), so the game mutes the sound the part really is.
- **Guitar split:** no Guitar stem, nothing to split: "Split guitars by part" is disabled while Guitar is ticked, `StemSplit.start` drops it. Try again keeps the moves.
- The probe's previews still play the Guitar stem: the moves apply only to the split itself. The the tab site CLI does not offer them.

## Guitar split by part

After the six stems, when "Split guitars by part" was on (import step 2, shown when the song has 2+ guitar parts, default on; or the Split into stems dialog), `StemSplit` sends the project's guitar parts with notes (`guitarPartsForSplit`; the parts are kept by identity and turned into indices when the result arrives, so a part deleted meanwhile gets no tracks and does not shift the others) and the room left (`guitarTrackBudget`: 3 for a one-track project) to `stems:split-guitars`. The card says "Splitting the guitars by part · n %". A failure, fewer than two parts with notes or no room keeps one Guitar stem and says why in the snackbar.

`demucs_sidecar/guitar_parts.py` (score-informed NMF + panorama; listening tests on 8 songs, game repo T-249):

1. **Parts → tracks.** Parts with the same notes all song long are one part (Lead + Alt. Lead, mutual note cover ≥ 0.7). A part made of the others' notes (Combo = Lead + Rhythm: cover ≥ 0.75, 2+ contributing) gets no track and maps to theirs; the best-covered goes first, and a part is not folded when it contributes to a folded one, when fewer than two contributors would remain or fewer than two parts would keep a track (Lead + Rhythm + Combo with heavy doubling folded them all and the split failed with "zero-size array", before 2026-10-23). Then note by note: a note two parts play together (same pitch, onset within 60 ms) goes to a **shared track** ("Lead & Rhythm") only where, within ±3 s, both parts mostly (≥ 60 %) play the same; otherwise each part keeps its own copy. A shared track under 5 % of the notes goes back to its players. More tracks than room → the smallest folds into the closest. Order: each part's own track, then the shared ones.
2. **Model.** STFT 4096 / hop 1024 (torch, CPU). Per track a harmonic comb (partials 1–30, ±50 cents) per pitch, allowed only from 100 ms before a note to its end + 250 ms, then a decaying ring-out of 1 s (open strings, let ring), ±1 semitone (more for bends and slides); natural harmonics at their sounding pitch (12th fret +12, 7th +19, 5th +24); an attack template at each onset. KL NMF, 80 iterations, on the GPU when there is one (CUDA / MPS, synchronized each iteration on MPS), CPU fallback. Four free templates start at iteration 40 on what the tracks leave: the **remainder**.
3. **Masks.** Model share × (where the track sits in the panorama while it plays: 3 s blocks mixed 50/50 with the whole song)², plus 0.1 × "the track plays now" so a playing track can take sound from its side that its notes do not explain (a simplified tab against a guitar that strums on). Masks sum to 1.
4. **Remainder.** A guitar of its own when ≥ 12 % of the stem and it comes and goes (share varies ≥ 0.5 between 10 s sections) or plays while no part has notes (≥ 30 %): then its own track **"Guitar other"** if a track is free, else mixed into the **Other** stem (`--other`). Else (an even layer of body, fuzz, ring) shared out among the tracks by panorama and activity.

Measured: Crying Lightning (3:43, 2 parts) 9 s on an RTX 3060 Ti, 14 s on the i7-14700KF CPU; `npm run test:guitar-split` 4–6 s.

Project changes: the Guitar stem gives way to the guitar tracks, named after the parts, plus maybe "Guitar other"; `guitars.other` replaces the Other stem. Each guitar part's `audioIds` = its tracks (Lead = [Lead, Lead & Rhythm]); a guitar part left out (no notes) = all guitar tracks; "Guitar other" is muted by no part. The game takes a list per part already (`integration/game-contract.md`).

## Split by notes (any audio track)

Since 2026-11-12 (owner: "a button on the song's audio track: split into stems by the notes; pick the instrument parts, at least 2"); since 2026-12-06 the second way of the **Split** dialog (§ Split on an audio lane; before, a button and a dialog `SplitByNotes.vue` of its own). It lists the parts with pitched notes (`partsForSplit`: guitar, bass and keys; drum hits are kit pieces, not pitches), ticks the ones that play over the track, needs two, and says how many tracks the track becomes: one per part and one for the rest, as far as the song has room (`MAX_GAME_AUDIO_TRACKS` 8 minus the other tracks; under 2 = refused with "merge or delete a track first"). With 0–1 sync points it asks first whether the notes match the recording (`confirmSplitSync({ byNotes })`, `app.splitSync.messageNotes`).

`StemSplit.startNoteSplit` (mode `notes`): engine setup on first use like a stem split, no probe or model choice; the track's own bytes go into a job (`stems:open-job` with the file's extension: an Ogg or WAV stays recognisable) and `stems:split-parts` runs the same `guitar-split` sidecar command as the guitar split, without `--other`. Keys parts send time, duration and pitch only (`KEYS_NOTE_FIELDS`: a keys part taken from a tab still carries frets, and a "harmonic" or "slide" would move the comb). The notes are plain copies (`markRaw` / `toRaw`): IPC cannot clone Vue's reactive proxies, and before the fix of 2026-11-12 the call threw "An object could not be cloned" and left the editor behind the locked run screen; a failed call now ends in the error dialog. The run screen says "Splitting “<track>” by notes · n %". The remainder becomes its own track ("<track> other"; the Other stem's stays "Other") only when it is an instrument of its own and there is room, else it is shared out among the new tracks (step 4 above).

**Project changes** (`applyPartSplit` in `src/services/AudioTrackEditService.js`, sync, tested without Web Audio): the track is found by its `File` (gone meanwhile = nothing changes); the new tracks take its place and the tracks after it move up (`projectStore.remapAudioIds`). A picked part keeps its other tracks and gets its own new ones (`partTracks` of the manifest; a shared "Lead & Rhythm" goes to both), also when it did not play over the track before; a part left out that played over the track, and a lyrics track, play over every new track (their sound is somewhere in them); a light cue that followed the track follows the first new one; the active track becomes the new track of the part being edited. Parts are kept by identity during the run: one deleted meanwhile gets nothing and hands nothing to another. Names already in the song get a number ("Lead 2"). Curves over the track are measured again (`loudnessCurveSource` cleared, `refreshLinkedLoudnessCurves`), volumes at save.

Measured (`npm run test:note-split`, synthesized bass + keys in the centre, so only the notes tell them apart, as a keys part sends them): 3–15 s on the RTX 3060 Ti; where one plays alone its track holds 100 % of the sound; where both play the bass track holds 93.5 % of the lows only the bass has and the keys track 98.8 % of the highs only the keys have. Real songs: the algorithm was tuned on guitar stems (T-249); on bass, keys and full mixes it is not listened to yet.

## Merge tracks

Since 2026-11-12 (owner: "merge audio tracks, for when a split went wrong"). **Merge tracks** on the active audio lane (both editions: Web Audio, no engine) opens `MergeTracks.vue`: tick 2+ tracks, name the result (suggested: a stem role every name holds, else the instrument of every part over them, "Lead" + "Rhythm" + "Lead & Rhythm" of guitar parts = "Guitar", else the first name; saved into the song, English like the stems). It lists the parts that will play over the merged track and notes the ones that played over only some of the tracks: in the game they now turn the whole merged track down (the usual case after a guitar split: Lead and Rhythm each mute both guitars), see **Parts and their tracks**. No undo; Split > Split by notes separates again.

**Merge into** (owner 2026-12-06: "in the audio track dialog, pick a track to pour this track's sound into"): the audio track dialog (`EditAudio.vue`, the lane's pencil) has **Merge into track** (the other tracks) and **Merge**, with "This track's sound is added to “X”, which keeps its name and place, and this track goes away…". `mergeIntoTrack` mixes the two (`mixAudioFilesToWav`, 48 kHz WAV) and calls `applyMergedTrack({ into })`: the picked track keeps its place (moved up when the merged track was before it) and its name, also an empty one; parts, lyrics and cues over either follow it. The dialog stays open while it mixes; "The tracks changed…" when one left meanwhile. Both editions.

`mergeAudioTracks` decodes and sums the files one by one into a 48 kHz 16-bit WAV (`mixAudioFilesToWav(files, { sampleRate: 48000 })`, clamped like the preview mix); the save encodes it to Ogg like every track. If a track left the song while mixing, nothing changes ("The tracks changed..."). `applyMergedTrack` puts it in the first track's place, removes the others and moves every reference (`remapAudioIds`): parts and lyrics over any merged track → the merged one (deduplicated), later tracks move up, a light cue → the merged track, the active track follows; curves over the merged tracks are measured again. Measured on Kiss Me (Lead [3, 5], Rhythm [4, 5], Other at 6): after the merge Lead [3], Rhythm [3], Other at 4, lyrics on Vocals, curves re-measured.

Known limit: **Split again** in the checklist (`splitAgain`) splits the kept original mix and replaces every track, manual merges and splits included.

## Move a fragment

Owner 2026-12-06: "the stem split went wrong for a few seconds: pick a fragment of the track and move its sound to another track by hand". Both editions (Web Audio, no engine).

- **Pick:** Shift + drag on the active track's waveform (`AppContent.onFragmentPointerDown`: capture-phase pointer and mouse handlers keep the press away from Peaks, so it neither seeks nor scrolls; a plain drag still scrolls and a click seeks). The fragment shows as a paint-red band (`.waveform-fragment`) with a bar at its start: "0:50.9 – 1:16.4", **Move to** (a menu of the other tracks), ✕. Shorter than `MIN_FRAGMENT_SECONDS` (50 ms) = nothing picked; Esc, another track or any reload clears it. The lane head says "Shift + drag on the waveform: pick a fragment…" when the song has two or more tracks.
- **Move** (`moveAudioFragment`): both tracks decoded at 48 kHz (`decodeFilesToStereo`), `moveFragmentChannels` moves the share w(t) — 1 inside the fragment, linear 20 ms ramps centred on its edges (none at 0:00) — so the source keeps (1 − w) and the target gets w on top: the two still add up to the same sound at every sample. Both become 48 kHz 16-bit WAV (`encodeWav`; the save encodes them to Ogg like every track), names and places stay; parts over either track measure their loudness curves again. A 25 s fragment of a 2:50 song: 1.6 s.
- **Undo:** Ctrl+Z (Cmd+Z), outside text fields and dialogs, puts back the files of the last move (`undoAudioEdit`; `projectStore._audioUndo`, 20 deep, the old files kept in memory, cleared with the song). A track merged, split or deleted since: "Cannot undo…", the entry is dropped. Merge and split still have no undo (owner: undo for the fragment move only).

Checked 2026-12-07 in the dev editor over CDP: a fragment of Vocals moved to Guitar 2 (gap in Vocals, the sound in Guitar 2), Ctrl+Z restored both; `npm run test:audio-track-edit` covers the math, the apply and the undo.


## Model choice and estimates

| | BS-RoFormer SW | Demucs `htdemucs_6s` |
|---|---|---|
| Quality (MVSEP sets, SDR guitar / piano) | 9.0 / 7.8 dB | 5.2 / 2.2 dB |
| Weights | 699 MB, `BS-Roformer-SW.ckpt` | 55 MB, `5c90dfd2-34c22ccb.th` |
| Inference | 13.35 s windows, overlap 2, fade window (MSST scheme); fp16 autocast on CUDA | demucs `apply_model`, `shifts=1`, overlap 0.25 |
| Measured, 3:08 song, RTX 3060 Ti | ~25 s (+ ~6 s load and MP3) | ~8 s |
| Measured, same song, i7-14700KF CPU | ~8–10 min | ~1 min |
| Measured, same song, MacBook Pro 2019 (Radeon Pro 5500M through MPS) | 5.4 min (probe said 4.7) | 37 s |
| Same Mac, i9-9980HK CPU | ~18 min (probe; 33 s a window) | — |
| Measured, same song, MacBook Pro M1 Pro (Apple GPU through MPS) | 5.5 min (probe said 5.4) | 39 s |

The probe runs `htdemucs_6s` on a ~13 s window from 40 % into the song, then one SW window, and scales each by the number of windows of the whole song (`units()` in `models.py`) plus the load time. GPU devices get a warm-up pass before timing.

## CLI contract (`python -m demucs_sidecar`)

| Command | Result (last stdout line, JSON) |
|---|---|
| `info` | `{ device, name, torch, vramMiB? }` |
| `guitar-split GUITAR -o DIR --parts PARTS.json [--max-tracks 3] [--other OTHER] [--device auto] [--ffmpeg F] [--bitrate 320k]` | `{ version: 1, device, seconds, splitSeconds, parts, tracks: [{ name, file, share, leftCenterRight }], partTracks: [[track index]] per part, shared: [{ track, from, to }], remainder: { mode: track|other|shared, share, variation, whileNoPartPlays, file? }, other: path|null, modelFit }`; also `DIR/guitar-split.json`. `PARTS.json` = `[{ name, notes: [{ time, duration, midi, fret?, harmonic?, bend?, maxBend?, slide?, slideTarget? }] }]` in audio time |
| `probe INPUT -o DIR --models-dir D [--device auto] [--ffmpeg F]` | `{ device, seconds, excerpt: { start, seconds }, models: { htdemucs_6s|sw: { device, fallbackReason, loadSeconds, probeSeconds, estimateSeconds, guitarPreview } }, failed: { sw?: reason } }` (SW may fail alone; Demucs failing fails the command) |
| `separate INPUT -o DIR --model sw|htdemucs_6s --models-dir D [--device auto] [--ffmpeg F] [--bitrate 320k] [--move FROM=TO ...]` | manifest `{ version: 2, model, device, fallbackReason, sampleRate, seconds, loadSeconds, separateSeconds, stems: { drums..other: path }, moves: { from: to }, manifest }` (`stems` without the moved ones); also written to `DIR/stems-manifest.json` |

Stderr: progress lines `STEM_EVENT {"event":"stage"|"progress"|"fallback",...}` and `stem-engine: <message>` on failure. Exit codes: `0`, `2` bad input, `3` torch import, `4` weights missing, `5` separation, `6` output. Audio in and out goes through ffmpeg (`audio_io.py`): 44.1 kHz stereo float, stems as 320 kbps MP3 written in parallel, each streamed to its ffmpeg 10 s at a time; `separate` frees the model before writing. Stems are not normalized: their sum reconstructs the mix (≈ 30 dB SNR for SW).

## Install on demand (`engine.js`)

| Step | Source | Size |
|---|---|---|
| uv 0.12.21 | GitHub release, SHA-256 per platform | ~18 MB |
| CPython 3.12.14 | `uv python install --no-bin --no-registry` (python-build-standalone; only in the engine folder: no `python3.12.exe` in `~/.local/bin`, no Windows registry entry, which uv adds by default; before 2026-11-08 installs got both) | ~30 MB |
| venv + packages | `uv pip sync --require-hashes locks/<set>.txt`; torch from download.pytorch.org (Windows, Linux) or PyPI (macOS) | 0.19–0.27 GB; 2.88 GB with CUDA (Windows), ≈ 3.6 GB with CUDA on Linux, where the CUDA libraries come as `nvidia-*` wheels (the venv: 6.6 GB) |
| ffmpeg 7.1 | static build inside the `imageio-ffmpeg` 0.6.0 wheel (PyPI; part of the lock; the wrapper is BSD-2-Clause, the binary is not: `reference/third-party-licences.md`), hard-linked (else copied) to `<engine>/ffmpeg/ffmpeg[.exe]` | 21–31 MB, counted in the packages |
| Weights | `MODEL_FILES`: SW from the python-audio-separator release, then two Hugging Face mirrors; htdemucs_6s from Meta's CDN; SHA-256 checked | 754 MB |

- **Package set:** Windows with an NVIDIA GPU of compute capability ≥ 7.5 and driver ≥ 528.33 → `win-x64-cuda` (torch cu128); other Windows → `win-x64-cpu` with a note why — except when `nvidia-smi` gives no answer and a CUDA engine is installed: it stays (it falls back to the CPU by itself) instead of being swapped for the CPU set, a 2.9 GB reinstall after a driver update or a busy GPU (before 2026-10-23); macOS → `mac-arm64` (also when the editor runs as x64 under Rosetta, via `sysctl hw.optional.arm64`) or `mac-x64` (torch 2.2.2). Linux x64 (game ADR 0119, 2026-11-23): the same rule as Windows with `nvidia-smi` → `linux-x64-cuda` / `linux-x64-cpu`, oldest driver 525.60 (CUDA 12.x minor-version compatibility on Linux). Other platforms: unsupported.
- **State:** `engine.json` (`engineVersion`, `variant`, SHA-256 of the lock, `cudaWorks` from `info`). A changed lock or `ENGINE_VERSION`, or a missing `ffmpeg/` copy, re-syncs the venv; weights are kept.
- **Progress:** bytes over the whole install; while uv installs packages the growth of its cache stands in for progress. The cache is deleted after a successful install (`UV_LINK_MODE=copy`).
- **Overrides (tests, support):** `MUSIC_EDITOR_STEM_ENGINE_DIR` (install folder), `MUSIC_EDITOR_STEM_ENGINE_VARIANT` (force a package set), `MUSIC_EDITOR_STEM_AUTO_LIMIT_SECONDS` (the editor's auto-choice limit; `0` always shows the choice dialog, even on a fast computer).
- **Run environment:** `PYTHONPATH=<demucs-sidecar>`, `PYTHONDONTWRITEBYTECODE=1`, `PYTORCH_ENABLE_MPS_FALLBACK=1`; cwd = temp folder.
- **Probe failures:** when SW fails in the probe (memory on a small computer), the probe still returns Demucs with `failed: { sw: reason }` and a `model-failed` event, and the editor splits with Demucs (`autoStemModel` picks the fast model when the best has no estimate); before 2026-10-23 the whole split failed. A Demucs failure still fails the probe.

> [!GOTCHA] Memory: the sidecar commits ≈ 6 GB on Windows with CUDA whatever the song (torch + the CUDA context + the weights; a 40 s test signal and a 6-minute song both peak at ≈ 6.1–6.3 GB, measured 2026-10-29 on the RTX 3060 Ti), and the whole song stays in RAM (mix + six stems ≈ 1 GB for 6 minutes). With Unreal Editor, a DAW and a browser open, ~6 GB of free commit was not enough: torch died silently with 0xC0000005 or reported "not enough memory", ffmpeg "Cannot allocate memory". Writing the stems used to add ≈ 1.4 GB on top (three whole copies of each stem, six at once); streamed since 2026-10-29 (write peak 7.3 → 4.7 GB on that song).

> [!GOTCHA] A download writes through a file handle (`downloadOnce`), not a write stream: a full disk or a lost drive fails it with the error, and the `.part` file goes. Before 2026-12-21 a write error left it waiting for a `drain` that never came (the editor's updater had the same fix the day before). Test: `tests/stem-engine-download.js`.

> [!GOTCHA] On Windows the engine calls `%SystemRoot%\System32\tar.exe` by path to unpack uv: a GNU tar earlier on `PATH` (Git Bash) reads `C:` as a remote host.

> [!GOTCHA] Apple GPUs (MPS), checked on mac2019's Radeon Pro 5500M with torch 2.2.2: (1) no memory-efficient attention kernel, so torch holds the whole score matrix (≈ 3.5 GB per time-transformer layer for one SW window) and SW ran out of memory, then fell back to the CPU; `roformer.attention` slices the batch there (`SLICED_ATTENTION_DEVICES`, 256 MB per slice; same output as unsliced to > 230 dB). (2) A full 13 s window then returned a wrong result now and then (5–10 dB from the CPU's); `torch.mps.synchronize()` after every layer gives the CPU's result every time (96–99 dB, worst stem). `htdemucs_6s` on MPS matches the CPU (> 109 dB with the same random shift) without either. Any change to `roformer.py` gets this MPS-vs-CPU check on a Mac again.

> [!GOTCHA] demucs 4.0.1 pickles the model class into its checkpoint and torch ≥ 2.6 refuses that by default. `DemucsModel` loads with `weights_only=False` for that one call; the file is SHA-256 checked at download.

## IPC (`electron/stem-engine-ipc.cjs`)

| Channel | Payload → result |
|---|---|
| `stems:status` | → `{ ok, status: { supported, ready, variant, variantLabel, gpu, note, cudaWorks, downloadBytes, root, ffmpeg, installing, autoLimitSeconds } }` (`autoLimitSeconds`: the override above, else `null`) |
| `stems:install` / `stems:cancel-install` | → `{ ok, status }` or `{ ok: false, cancelled?, error }`; progress events `stems:install-progress` `{ phase, label, step, params, done, total }` (`label` English for the CLI; the dialog shows `stemEngine.install.<step>` in the editor's language); failures carry `code` / `params` (`architecture/localization.md`) |
| `stems:open-job` | `{ mixAb, extension }` → `{ ok, jobId }` (writes the mix to `<tmp>/me-stems-<jobId>/`; `extension` letters and digits only, else `mp3`; the renderer sends the track file's own) |
| `stems:probe` | `{ jobId }` → `{ ok, probe, previews: { sw, htdemucs_6s: Uint8Array } }` |
| `stems:separate` | `{ jobId, model, stemMoves? }` → `{ ok, manifest, stems: { name: Uint8Array } }`; `stemMoves` `{ guitar: "bass" }` (a plain object: IPC cannot clone a Vue proxy); queued behind a running split (`stage: "queued"` event) |
| `stems:split-guitars` | `{ jobId, parts: [{ name, notes }], maxTracks }` after `stems:separate` of the same job → `{ ok, manifest, tracks: [{ name, bytes }], guitarOther: bytes|null, other: bytes|null }` |
| `stems:split-parts` | `{ jobId, parts: [{ name, notes }], maxTracks }` on the job's own audio (Split by notes; 2+ parts, else `stemEngine.twoParts`) → `{ ok, manifest, tracks: [{ name, bytes }], remainder: bytes|null }` (`remainder` when `manifest.remainder.mode` is `track`) |
| `stems:encode` | `{ jobId, tracks: Uint8Array[] }` → `{ ok, tracks: Uint8Array[] }`: any audio as Ogg Vorbis like the save writes it (`encodeVorbis` in `engine.js`, all tracks at once). With the engine's own ffmpeg: the installers' one has no Vorbis encoder. Only the batch import uses it |
| `stems:cancel` / `stems:close-job` | `{ jobId }`; close deletes the job folder (also on app quit, and when the window that opened the job reloads, crashes or closes: its Python split had run on to the end and held the queue, before 2026-10-23). Folders of other runs (`me-stems-<other pid>-*`) are removed when the IPC registers |
| event `stems:job-event` | `{ jobId, event, stage?, done?, total?, reason?, model? }` (`event`: `stage`, `progress`, `fallback` = GPU failed, CPU used; `model-failed` = a model failed in the probe) |

FFmpeg is resolved with `resolveFfmpeg` from `src/audioTools/audioTools.js`: explicit path, `FFMPEG_PATH`, the installed app's own copy (`bundledFfmpeg()`), `PATH`, the engine's own copy (`engineFfmpeg()`), then the copy that audio from a link installs, so stems need no system FFmpeg (most Windows PCs and Macs have none). Audio from a link and `tools/song-length-refresh` use the same lookup; the former hands an absolute path to yt-dlp (`--ffmpeg-location`): without a system FFmpeg it works once the stem engine is installed.

## Project changes (`applyStemsToProject`)

Removes the mix track (`remapInstrumentAudioIdsAfterAudioDeleted`), appends the six stems (fewer with moves) as `<songKey>_<Role>.mp3` in `STEM_AUDIO_ROLE_ORDER`, sets every instrument's `audioIds` to `resolveStemAudioIndexForInstrument` (drums → Drums, bass → Bass, piano type or keys/organ/synth names → Piano, every other part → Guitar), every lyrics track to Vocals. When the mix was the active audio, the waveform switches to the stem of the active part (else Drums) and `projectStore.audioRevision` makes `AppContent` reload it. Afterwards `StemSplit` calls `refreshLinkedLoudnessCurves()` (`PresetLoudnessService`): each part's loudness curve, measured on the mix, is measured again on its own stems (before 2026-10-23 it stayed on the mix, or pointed at whatever track took the mix's index).

## Packaging and dev

- The app pack (`architecture/updates.md`) carries `demucs-sidecar/{demucs_sidecar/*.py, locks/*.txt, THIRD_PARTY_NOTICES.md}` and `src/stemEngine/*` next to `electron/`; `sidecarDir()` in `stem-engine-ipc.cjs` is `<pack>/demucs-sidecar` (built-in, downloaded or the repo in dev). No Python is bundled. The lock files are pinned to LF (`.gitattributes`): `lockDigest` hashes their bytes, so other line endings would reinstall every user's engine.
- Dev (`npm run electron:dev`) uses the same engine folder and the repo's `demucs-sidecar/`.
- `npm run test:stems` installs (if needed), checks that the engine's ffmpeg writes MP3, then probes and splits a synthesized signal with both models, once with a move and once as a vocal extract (every stem but Vocals into Other; `other=bass` refused), all on that ffmpeg; `npm run test:guitar-split` splits a synthesized two-guitar stem (Lead left, Rhythm right, 10 s in unison) and checks the three tracks, the part mapping and the sides; `npm run test:note-split` splits a synthesized bass + keys track by their notes and measures where the sound went; `npm run test:stem-apply` covers `applyStemsToProject` and the choice rule, `npm run test:audio-track-edit` the merge (also into a picked track), the split by notes, a track split into stems in place, the fragment move's math, apply and undo on the project (`testing/test-scripts.md`).

- **Linux** (2026-11-23, game ADR 0119): `linux-x64-cuda` on the Linux test laptop (Ubuntu 24.04, GTX 1650 4 GB, driver 615.71): install from scratch (4.4 GB with the models), `npm run test:stems` OK, both models on CUDA: `htdemucs_6s` 6.4 s, `sw` 137.8 s for the 40 s test signal, `--move guitar=bass` OK. The packaged editor (the deb, Chromium sandbox on) driven over CDP: a CDLC (3:43) imported with **Split mix into stems** and **Split guitars by part**: measuring, splitting and the guitar split took 11.9 min in all, the song got Drums, Bass, Vocals, Lead, Rhythm, Piano, Other and the snackbar "Stems added … Guitar tracks: Lead, Rhythm"; `linux-x64-cpu` not installed.
- **macOS** (2026-10-23, no FFmpeg or Python installed on either Mac): `mac-x64` on mac2019 (MacBook Pro 2019, macOS 15.6.1) and `mac-arm64` on macm1 (M1 Pro, macOS 15.2): install from scratch, `npm run test:stems`, the MPS-vs-CPU check (worst stem 96–99 dB on the Radeon, 104–111 dB on the M1), a 3:08 song probed and split with both models on the GPU. The packaged universal app (`npm run electron:pack:mac`) was driven on both Macs: CDLC import → download dialog (1.1 GB on the Intel Mac) → probe → six stems.
