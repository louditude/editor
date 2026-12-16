---
title: Instrument Presets & Preset Chain JSON
type: reference
status: stable
code:
  - src/utils/rocksmithGearToPresetChain.js
  - src/utils/effectsRegistry.js
  - src/components/PresetChainEditor.vue
  - src/components/Modals/EditInstrument.vue
  - src/components/AdvancedSection.vue
  - public/keys-previews/
  - src/store/project.js
  - src/utils/presetLoudness.js
  - src/utils/presetBlocks.js
  - docs/effects.json
  - docs/rocksmith_effects_mapping.json
  - docs/rocksmith_drive_bounds.json
  - tools/cab-mapping/
related:
  - formats/sngzip.md
  - flows/import-psarc.md
  - integration/game-contract.md
  - testing/psarc-tone-stats.md
  - testing/tone-mapping-check.md
last_verified: 2026-12-16 @ 2da6049 (+ uncommitted: `shared_knobs` and `also_params`, the PED6 rows, PreHPF in effects.json, game T-450 PED6 / ADR 0140); before: 2026-12-16 @ 2da6049 (+ uncommitted: the amps' Tight / Bite / Depth in effects.json, amp_bass_db on −18 / 0 / +12 dB, game T-450 AMP4 / ADR 0139); before: 2026-12-15 @ 2da6049 (+ uncommitted: Smash Compressor, Bass Preamp and the Studio Chorus Level in effects.json; the Swole / Eden WT DI / vibe rows and the bass leveler element, game T-450 PED4 / ADR 0138); before: 2026-12-15 @ 2da6049 (+ uncommitted: the fitted pedal rows, several extra_elements per gear, game T-450 PED3 / ADR 0137); before: 2026-12-15 @ 2da6049 (+ uncommitted: the fitted amp rows with Bias / Sag, game T-450 / ADR 0136); before: 2026-12-15 @ 2da6049 (+ uncommitted: the Studio cabinet families, their aliases and import rows, game T-450 / ADR 0135); before: 2026-12-15 @ 2da6049 (+ uncommitted: drive bound removed, game T-450); before: 2026-11-18 @ 27abc2b (+ uncommitted guitar / bass Sound picker, folded Presets, open Advanced)
---

# Instrument Presets & Preset Chain JSON

Each instrument carries a list of effect presets (`manifest.instruments[].presets[]`). A preset has a name, activation times, and a `code` string holding the **preset chain**: a JSON document describing the game's DSP effect chain for the player's input.

**Producers:** `gearListToPresetChain` in `src/utils/rocksmithGearToPresetChain.js` (PSARC tone import); `PresetChainEditor.vue` inside `EditInstrument.vue` (manual editing; fields the dialog does not edit, such as the template link and `loudness`, go back unchanged on Save).
**Consumer:** game `FSongDataParser::ParseArrangement` (preset list + timestamps) and `UPresetManagerSubsystem::UnserializePresetChain` (the `code` string). The game-side canonical spec is the game repo's `Docs/Reference/PresetChainFormat.md`.
**Versioning:** chain field `Version`; the editor always writes `3`.

## Preset entry

```json
{ "name": "DontSpeak_intro", "code": "{\"Version\":3,\"Elements\":[...]}", "timestamps": [0, 45.2] }
```

| Field | Type | Meaning |
|---|---|---|
| `name` | string | Display name. Empty → `Preset N`. |
| `code` | string | Serialized preset chain (JSON **string**, not an object). May be `""`. |
| `timestamps` | number[] | Activation times in seconds; normalized to finite, sorted, unique. |
| `loudness` | number (optional) | LUFS of the instrument's stems (`audioIds`) over the zones where the preset is active, written at save (`formats/sngzip.md`). |

Game behavior: every timestamp becomes an activation of that preset; if an arrangement has presets but no timestamps at all, preset 0 activates at `t = 0`. The game also reads optional `autoGain` (bool, default on) and `additionalGain` (dB) per preset — the editor **never writes them**, and `normalizePresetList` strips them if present.

## Chain JSON (`code`)

```json
{
  "Version": 3,
  "Elements": [
    { "Type": "Effect", "ID": "DspEffect_AmpHighGain",
      "EffectsParams": { "IsBypass": false, "DSPParams": { "Gain": 11, "Bass": 57, "Mid": 84, "Treble": 68, "Presence": 50 } } }
  ]
}
```

| Field | Type | Meaning |
|---|---|---|
| `Version` | number | `3`. Game: `≥ 2` reads `DSPParams`; `1` reads legacy `DSPParamValues` (array by index). |
| `Elements` | array | Effects in processing order. Required. |
| `Elements[].Type` | string | `"Effect"` or `"Synth"`. The editor always writes `"Effect"` from gear import. |
| `Elements[].Sound` | string | `Synth` elements: the sound in the game's keys sound browser (`KeysSounds.cpp`: `GrandPiano`, `BrightPiano`, `RhoPiano`, `BasicOrgan`, `BasicSynth`, `BasicFM`, and the presets by GM program since 2026-11-13: `src/songsterr/keysPresets.js`). The Songsterr keys templates write it; `PresetChainEditor` keeps it when it re-writes a chain (before 2026-11-12 it dropped it, so an edited Rho or Bright Piano preset fell back to the synth's default sound). |
| `Elements[].ID` | string | Game effect ID, `DspEffect_<Name>`. Unknown IDs are skipped by the game. |
| `Elements[].EffectsParams.IsBypass` | bool | Element bypassed. |
| `Elements[].EffectsParams.DSPParams` | object | `ParamID → number`, real units (not 0–1). Missing params get the game default; values are clamped/validated by the game. |

## Data files (effect metadata)

Both live in `docs/` and are imported by code via the `@/../docs/...` alias. They are data, not documentation — **do not move them** without updating the imports.

### `docs/effects.json` → `src/utils/effectsRegistry.js`

Array of 80 effects, the same as the game registers (`GameControllerEffectRegistration.cpp`; 2026-12-16, game `T-450` / ADR 0141: `Effect_VintageFuzz` (Drive), Studio Chorus's `Depth` up to 200 and `Sweep` (index 8, 25..400 %, default 100); 2026-12-15, game `T-450` PED4 / ADR 0138: `Effect_SmashCompressor` (Dynamics), `Effect_BassPreamp` (EQ, bass only) and Studio Chorus's `Level` (index 7); 2026-12-15, game `T-450` / ADR 0135: the ten recorded guitar cabinets became Models of the nine Studio cabinet families, whose entries carry `"Aliases": [{ "Key": "Effect_CabCaliforniaClosed412", "Model": 0 }, …]`; `resolveEffectAlias(chainId)` turns an old cabinet ID into `{ chainId: family, model }` and `PresetChainEditor`'s `parseChain` loads it as the family with that `Model`, reading index-based values in the old order; the Studio entries and the aliases are written by `tools/cab-mapping/apply.mjs` from the game's `tools/ir-prep/generic_cabs.json`; 2026-11-18: the 15 cabinets, the seven `*Stereo` drive pedals, Studio Graphic EQ and Synth Filter were missing and showed as "Unknown effect" in the factory presets; mono drive pedals had a `StereoSpread` knob only the `*Stereo` ones have; the never-registered `CabinetBase` stub removed). `npm run test:effects` (`tests/effects-registry.js`) fails when an effect of the game or a template's effect / knob is missing. `{ Name, DisplayName, Type, Category, Key, Knobs[], Bass, TypeEnum }`. Each knob: `{ Name, Key, UnitType, MinValue, MaxValue, ValueStep, DefaultValue, Index, EnumValues }`.

- Chain ID = `Key` with `Effect_` replaced by `DspEffect_` (`Effect_StudioCompressor` → `DspEffect_StudioCompressor`).
- Param name = last `_`-segment of the knob `Key` (`Effect_AcousticEmulator_MidShift` → `MidShift`).
- `getEffectsForInstrument(type)`: guitar (`1`) gets effects with `Bass: false`, bass (`2`) gets `Bass: true`, piano (`0`) gets none. The keys editor (since 2026-11-13) picks a **Sound** from the game's keys presets (`KEYS_PRESETS`, by family, ▶ plays `public/keys-previews/<Id>.mp3`) or **Custom** (the chain as JSON). The pick shows which preset a chain is by comparing the parsed JSON; an empty chain is the Grand Piano. Since 2026-11-18 (owner: "let guitar and bass pick a default preset, one of the ones I tuned, like the piano") the guitar and bass editor starts with a **Sound** list too: the owner's templates from `src/songsterr/tones.js` (`toneTemplatesFor`: guitar Clean, Clean (neck), Drive, Distortion, Fuzz, Acoustic, Ambient, Tremolo; bass Bass, Bass (pick), Bass (drive); the same chains the Songsterr import writes). Picking one replaces the chain (`buildTemplateCode`, no track-name pedals); the effect cards below stay editable, and any edit shows **Custom** (a list entry that cannot be picked: an edited, imported or pasted chain, also a template with pedals). An empty chain shows no pick (the player's default preset plays in the game). No previews: the guitar DSP has no offline renderer like the keys' `LtVstRender`. Picking a keys preset or a guitar / bass template emits `template-preset` ({ key, name }, or null for keys Custom); `EditInstrument.vue` names the preset (when it had a default or a template's name, `isTemplatePresetName`) and writes or drops the template link (`template`, `templateVersion`, `templatePedals`, `templateHash`). In the Part dialog the presets sit in a folded **Presets** section (its toggle lists their names) and **Advanced** opens with the window (owner, 2026-11-18; both reset at every opening).
- `getDefaultDspParams(chainId)`: knob `DefaultValue`s, used when adding an effect in the UI.

### `docs/rocksmith_effects_mapping.json` → `src/utils/rocksmithGearToPresetChain.js`

Array of 609 entries: `{ source, type, destination, knobs, knobs_fixed, value_mapping, notes }`. The 446 cabinet rows (2026-12-15, game `T-450`; 444 keys with an impulse response and the lo-fi `Cab_Audiophile` / `Cab_BoomBox`) are generated by `node tools/cab-mapping/apply.mjs [--set main|strict] [--check]` from `tools/cab-mapping/rows.<set>.json` (per Rocksmith cabinet key: the model and mic / position that fit its impulse response best, our numbers) and the game's `generic_cabs.json`: destination a Studio family, `knobs_fixed` `{ Model, MicType, MicPosition }`; `--check` fails when the files are out of date; never edit those rows by hand. The 63 amp rows (2026-12-15, game `T-450`, ADR 0136): the 37 Rocksmith amps played mostly on guitar are fitted by measurement of each amp alone against ours (family, a `pwl` Gain curve, three-point `pwl` tone-knob curves, `knobs_fixed` `Bias` 0 and `Sag` 0–60, `Bright`, constants for knobs the Rocksmith amp lacks; `notes` "AMP2 fit …"); the 20 played mostly on bass and the 6 the library never uses keep their rows. Added 2026-10-02 (game `T-162`): the seven bass pedals of the owner's DLC (`Bass_Pedal_BassEQ8` → `EQ8` nearest bands, `BassSubOctave` → `OctaveMinus`, `BassAutoFilter` → `EnvelopeFilter`, `BassFilterDelay` → `AnalogDelay`, `BassPhase` → `Phaser`, `BassEnbig` → `PedalChorus`, `EdenWTDI` → `StudioGraphicEQ` tone stack); fixed `Rack_TapeEcho` (Stereo and Filter wrote into `Mix`) and `Pedal_MarshallGuvnorPlus` (knobs `OverDrive` does not have).

| Field | Meaning |
|---|---|
| `source` | Rocksmith gear key (`Rack_StudioEQ`, `Amp_…`, `Pedal_…`). Matched against `GearList[slot].Key`. |
| `type` | Rocksmith gear type; must equal `GearList[slot].Type` when the item has one. |
| `destination` | Game chain ID (`DspEffect_FourBandEQ`). Missing → gear item skipped. |
| `knobs` | Rocksmith knob key → game `ParamID`. Unmapped knobs are dropped with a warning. |
| `knobs_fixed` | `ParamID → value` injected when not set by a mapped knob. |
| `value_mapping` | Knob key → converter (`applyValueMapping`, game `T-171`): `"kHz_to_Hz"` (×1000); `{ "linear": [inMin, inMax, outMin, outMax] }`; `{ "log": [inMin, inMax, outMin, outMax] }` (knob position → exponential range, e.g. a phaser rate 1..100 → 0.1..10 Hz); `{ "hz_to_log_knob": [minHz, maxHz] }` (Hz → the game's 1..100 rate knob spanning minHz..maxHz exponentially: chorus 0.1..5, flanger 0.05..5); `{ "enum": { "0": v0, ... } }` (a switch: nearest key, e.g. Studio EQ Q Wide / Narrow → 0.7 / 2.0); `{ "reciprocal": k }` (k / x: a period in ms → Hz); `{ "amp_bass_db": true }` (dB → the amp Bass knob, −18 / 0 / +12 dB at 0 / 50 / 100 since game `T-450` AMP4; −12 / 0 / +9 before); `{ "pwl": [[x, y], ...] }` (piecewise linear, the amps' Gain curves from `tools/tone-mapping-check calibrate`). Anything else passes the raw value. |
| `ignore` | Knob keys known to have no counterpart (shift switches, enhance, blend, …): dropped without a warning. Keys `""` and `"0"` (written by some packs) are always ignored. |
| `combine` | `ParamID → "max" | "mean"` when two knobs feed one param (`Amp_MarshallPlexi`: the two channel volumes → `Gain` = their mean). |
| `extra_elements` | More elements from the same gear, after the main one: `[{ destination, knobs, knobs_fixed, value_mapping, skip_if_flat }]` (a bass amp's graphic EQ → an `EQ8`; the 16 kHz band of the bass EQ8 → a `FourBandEQ` treble shelf; game T-450 PED3: a fixed `FourBandEQ` with no knobs after the metal pedals, then Shred Zone's Bass / Mid / Treble on a second one; game T-450 PED4: the bass leveler, a fixed `BassPreamp` after 11 bass amps). `skip_if_flat` leaves it out when every mapped knob is 0; an element with no mapped knobs is always kept. |
| `extra_elements[].shared_knobs` | `true` (game T-450 PED6): the extra element reads knobs the main element reads too; without it the main element drops every knob an extra element claims (Studio Chorus rack: two `StudioChorus` voices on the same five knobs; the Acoustic Emulator's MidShift also sets a `FourBandEQ` bass shelf). |
| `also_params` | `[{ knob, param, value_mapping }]` (game T-450 PED6): the mapped knob also writes `param` of the main element through the entry's own `value_mapping` (Acoustic Emulator: MidShift → `Level`). Skipped when the knob is absent or ignored; written before `knobs_fixed`, so a fixed value never overrides it. |

`gearListToPresetChain(gearList, toneVolumeDb, trackVolumeDb, { descriptors })` walks the gear slots in fixed order `PrePedal1–4, Amp, PostPedal1–4, Cabinet, Rack1–4` (slot 4 since 2026-10-02: 58 uses in the owner's DLC were dropped) and emits one `Effect` element per mapped item. A tone-level gain stage and an input noise gate exist in the file but are commented out. There is **no drive bound** any more: game `T-171` capped the amp and drive pedal knobs from the tone's `ToneDescriptors`; removed 2026-12-15 (game `T-450`, owner: the import should sound as close to the Rocksmith tone as possible, the loudness is the auto-level's job). `docs/rocksmith_drive_bounds.json` still holds the descriptor lists (`driveClassOf`, used by `tools/tone-mapping-check`) and the caps measured by `tools/tone-mapping-check calibrate`; the converter no longer reads the caps.

## Validation & edge cases

> [!GOTCHA] Both JSON files are hand-maintained copies of game-side facts (effect IDs, param IDs, ranges). Nothing checks them against the game's effect registry (`RegisterControllerEffects` in the game repo). A renamed game effect or param makes the game silently skip the element or use defaults.

- Gear items with no mapping are logged (`[preset-chain] mapping not found`) and skipped; the rest of the chain is kept.
- Coverage over a real library: `tools/psarc-tone-stats` (`testing/psarc-tone-stats.md`) lists every gear key and knob the tones use, with counts and value quantiles. Owner's library 2026-10-02: 410 gear keys, all mapped; unmapped knobs `DI_Amp_TubePre_MidFreq`, `Bass_Amp_HT300B_LoShift` / `_MidFreq` / `_HiShift`, `Bass_Pedal_BassEQ8_16000` (values dropped).
- An invalid `gearList` yields `{"Version":3,"Elements":[]}`.
- Preset timestamps from PSARC import are shifted by the intro cut (`adjustPresetsForTrim`); a timestamp at 0 stays 0.
- The part's Presets lane edits the timestamps as blocks (`flows/preset-lanes.md`, `presetBlocks` / `presetsFromBlocks`); a sync-point move and Clear all sync points move them with the notes (`flows/sync-points.md`, since 2026-11-14).
