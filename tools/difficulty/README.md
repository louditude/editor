# tools/difficulty

Research and retraining pipeline for the automatic arrangement difficulty (`src/services/difficulty/`).
What the model does and how well it works: `docs/reference/difficulty-estimation.md`.

## Estimate existing packages

```
node tools/difficulty/estimate.mjs ../Mods                 # every .sngzip in a folder
node tools/difficulty/estimate.mjs song.sngzip --features  # plus the raw feature values
node tools/difficulty/estimate.mjs ../Mods --json
```

Read-only. `stored` = the `difficulty` currently saved in the manifest.

## Retrain

Data is not in the repo (GBs, copyrighted). Use a work folder outside it (`<W>`).
Python needs `numpy pandas scipy scikit-learn`.

| Step | Command | Output (`<W>/`) | Time |
|---|---|---|---|
| 1. Rocksmith dump | `node tools/difficulty/rs-dump.mjs "<Rocksmith2014>/dlc" <W>/rs.jsonl` | ~300 MB JSONL, one line per guitar / bass arrangement | ~15 min for 1200 PSARCs |
| 2. Rocksmith features | `node tools/difficulty/rs-features.mjs <W>/rs.jsonl <W>/rs_features.csv` | features + `y_hard` label | ~1 min |
| 3. Songsterr queries | `node tools/difficulty/songsterr-queries.mjs <W>/rs.jsonl <W>/ss_queries.jsonl 450` | songs to look up | — |
| 4. Songsterr guitar / bass | `node tools/difficulty/songsterr-collect.mjs <W>/ss_queries.jsonl <W>/ss_rs.jsonl guitarbass` | parts + Songsterr difficulty | ~2.5 h (rate limit) |
| 5. Songsterr piano anchors | `node tools/difficulty/songsterr-collect.mjs tools/difficulty/piano-anchors.jsonl <W>/ss_piano.jsonl piano` | anchor pieces | ~20 min |
| 6. Songsterr features | `node tools/difficulty/songsterr-features.mjs <W>/ss_rs.jsonl <W>/ss_rs_features.csv` and `node tools/difficulty/songsterr-features.mjs <W>/ss_piano.jsonl <W>/ss_piano_features.csv --anchors tools/difficulty/piano-anchors.jsonl` | CSVs | seconds |
| 7. Train + export | `python tools/difficulty/train.py <W>` | writes `src/services/difficulty/difficultyModel.js`, prints validation | ~1 min |
| 8. Rock Band drum tiers | `node tools/difficulty/rb-drums-collect.mjs <W>/rb_drums.jsonl` | official Rock Band drum tier per song (Chorus Encore chart index), usable as Songsterr queries | ~3 min |
| 9. Songsterr drums | pick queries from `rb_drums.jsonl` (2026-10-09: up to 115 per tier, 789 songs) into `<W>/ss_drum_queries.jsonl`, then `node tools/difficulty/songsterr-collect.mjs <W>/ss_drum_queries.jsonl <W>/ss_drums.jsonl drums` and `node tools/difficulty/songsterr-features.mjs <W>/ss_drums.jsonl <W>/ss_drums_features.csv` | drum tracks + Songsterr difficulty + Rock Band tier | ~70 min |
| 10. Train drums | `python tools/difficulty/train_drums.py <W>` | writes `src/services/difficulty/difficultyModelDrums.js`, prints validation | seconds |

Steps 4–5 append to their output and skip queries already in it, so an interrupted run resumes.
Songsterr answers HTTP 429 when hammered; the collector pauses 30 s and moves on (that query is retried on the next run).

**Any change to `DifficultyFeatures.js` changes the model input: rerun steps 2, 6 and 7** (steps 1, 4, 5 keep raw notes and do not need a rerun); for drums the features step of 9 and step 10.
Update the numbers in `docs/reference/difficulty-estimation.md` from the header that `train.py` writes into `difficultyModel.js`.

## Files

| File | Role |
|---|---|
| `estimate.mjs` | CLI over `.sngzip` packages |
| `rs-dump.mjs` | PSARC → JSONL: manifest labels, max-difficulty SNG notes per phrase iteration, beats, chord templates |
| `rs-features.mjs` | `rsToGroups` (SNG notes → notes.json shape) + features CSV |
| `songsterr-queries.mjs` | Official Rocksmith songs → Songsterr search queries |
| `songsterr-collect.mjs` | Songsterr → notes.json-shaped parts through `src/songsterr/convert.js` (same path as the Songsterr import) |
| `songsterr-features.mjs` | Collected parts → features CSV; `--anchors` merges piano hand tracks per anchor |
| `piano-anchors.jsonl` | Piano anchor pieces: Songsterr `songId`, level 0–4 from pedagogical grades (see the docs page) |
| `train.py` | Model fit, validation, export (guitar, bass, piano) |
| `rb-drums-collect.mjs` | Official Rock Band drum tiers from the Chorus Encore chart index |
| `train_drums.py` | Drums model fit (Songsterr + Rock Band), validation, export |
