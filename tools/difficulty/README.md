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

The collector tools that gather rated and community features live in the importer repositories (not in this tree).
`train.py` and `train_drums.py` take the CSVs they produce.

Data is not in the repo (GBs, copyrighted). Use a work folder outside it (`<W>`).
Python needs `numpy pandas scipy scikit-learn`.

| Step | Command | Output (`<W>/`) | Time |
|---|---|---|---|
| 1. Collect rated features | collector tools in importer repositories → `<W>/rated_features.csv` | features + `y_hard` label | see importer docs |
| 2. Collect community features | collector tools → `<W>/community_features.csv`, `<W>/piano_features.csv` | features + difficulty | see importer docs |
| 3. Train + export | `python tools/difficulty/train.py <W>` | writes `src/services/difficulty/difficultyModel.js`, prints validation | ~1 min |
| 4. Collect drum features | collector tools → `<W>/drums_features.csv` | features + tier | see importer docs |
| 5. Train drums | `python tools/difficulty/train_drums.py <W>` | writes `src/services/difficulty/difficultyModelDrums.js`, prints validation | seconds |

**Any change to `DifficultyFeatures.js` changes the model input: rerun the feature collectors and training steps.**
Update the numbers in `docs/reference/difficulty-estimation.md` from the header that `train.py` writes into `difficultyModel.js`.

## Files

| File | Role |
|---|---|
| `estimate.mjs` | CLI over `.sngzip` packages |
| `piano-anchors.jsonl` | Piano anchor pieces: `songId`, level 0–4 from pedagogical grades (see the docs page) |
| `train.py` | Model fit, validation, export (guitar, bass, piano) |
| `train_drums.py` | Drums model fit (community + official tiers), validation, export |
