/**
 * A part's sounds -> preset chains.
 *
 * A source with no amp or pedal settings still names, per track, a GM program (clean / overdriven / distortion guitar,
 * finger / pick bass, an organ, a pad…) and a track name, sometimes with switches between sounds. This module turns that
 * into the `{ name, code, timestamps }` presets of a part: each sound picks a template chain, a few track-name keywords
 * add a pedal, and each switch becomes a timestamp. Used by the importers and by the score import (a part merged from
 * several tracks switches its sound where another track plays).
 *
 * The chains themselves are the editor's (templates.js). Plain ESM, no DOM and no store imports.
 */

import { GM_KEYS_PRESET, KEYS_PRESETS } from "./keysPresets.js";
import {
  TEMPLATES_VERSION, buildTemplateCode, pedalsForName, resolveTemplate, templateCodeHash, templatePresetName,
} from "./templates.js";

/** Keys preset id -> template key, and the family of each ("Organs", "Pads", ...). */
const KEYS_KEY_BY_ID = Object.fromEntries(KEYS_PRESETS.map((preset) => [preset.id, preset.key]));
const KEYS_FAMILY_BY_KEY = Object.fromEntries(KEYS_PRESETS.map((preset) => [preset.key, preset.family]));

/** Track names that ask for an electric piano (the Rho Piano). */
const ELECTRIC_PIANO_NAME = /rhodes|wurli(tzer)?|e-?piano|electric piano/i;

/** Track names that ask for a bright grand (the Bright Piano): a bright piano, an electric grand (Yamaha CP-70 / CP-80). */
const BRIGHT_PIANO_NAME = /bright|electric grand|\bcp-?(70|80)\b/i;

/**
 * Keys track names -> the preset they ask for, the first match wins (game Reference/KeysSynthPatch.md § Import). Read
 * only for a piano program (0, 3 and the like: what many sources give a keys track by default), so "Hammond | Organ" on
 * program 0 gets the Drawbar Organ while a program that names its instrument keeps its own preset.
 */
const KEYS_NAME_RULES = [
  { pattern: /synth[\s-]?bass|bass[\s-]?synth|moog bass|\bsub[\s-]?bass\b/i, key: "synthBass" },
  { pattern: /church organ|pipe organ/i, key: "basicOrgan" },
  { pattern: /organ|hammond|\bb-?3\b|\bc-?3\b|leslie|farfisa|vox continental/i, key: "drawbarOrgan" },
  { pattern: /synth[\s-]?strings?|string machine|solina|mellotron/i, key: "synthStrings" },
  { pattern: /\bstrings\b|string ensemble|\bviolins?\b|\bcellos?\b|orchestra/i, key: "strings" },
  { pattern: /\bbrass\b|\bhorns?\b/i, key: "synthBrass" },
  { pattern: /\bpads?\b|choir|\bvoices\b|\baahs?\b|\boohs?\b/i, key: "warmPad" },
  { pattern: /\blead\b/i, key: "sawLead" },
  { pattern: /\bbells?\b|glock|chimes|celesta|music box|\bvibes\b|vibraphone|marimba|xylophone/i, key: "glockenspiel" },
  { pattern: /synth|moog|juno|jupiter|prophet|oberheim|\bob-?x|\bdx-?7\b|\bpoly\b/i, key: "polySynth" },
  { pattern: /\bpiano\b|\bgrand\b/i, key: null },
];

/**
 * The keys preset of a keys part's sound (game Reference/KeysPresets.md § GM map): an electric or bright piano by the
 * program or the name; a guitar or bass (24-37) played on the keys keeps the Grand Piano; a program that names its
 * instrument (an organ, a pad, a synth bass...) gets its own preset; a piano program gets what the name asks for
 * (KEYS_NAME_RULES), else its own. Returns null for the Grand Piano (the game's default: a plain piano part needs no preset).
 *
 * @param {number} id - GM program
 * @param {string} name - full track name
 * @returns {string|null}
 */
function keysTemplateForSound(id, name) {
  const byProgram = Number.isInteger(id) && id >= 0 && id < GM_KEYS_PRESET.length ? KEYS_KEY_BY_ID[GM_KEYS_PRESET[id]] : null;
  if (id === 4 || id === 5 || (ELECTRIC_PIANO_NAME.test(name) && !/grand/i.test(name))) return "rhoPiano";
  if (id === 1 || id === 2 || BRIGHT_PIANO_NAME.test(name)) return "brightPiano";
  if (id >= 24 && id <= 37) return null;
  if (byProgram && KEYS_FAMILY_BY_KEY[byProgram] !== "Pianos") return byProgram;
  const rule = KEYS_NAME_RULES.find((candidate) => candidate.pattern.test(name));
  return rule ? rule.key : null;
}

/**
 * GM program -> template key. Tracks with a program outside the guitar / bass
 * ranges (a synth lead on a guitar part, …) fall back to the part kind.
 * Keys parts: the game's keys preset by the track name, then by the GM program (keysTemplateForSound,
 * game Reference/KeysPresets.md § GM map); the Grand Piano is none (the game's default).
 *
 * @param {number} instrumentId
 * @param {'guitar'|'bass'|'piano'|string} kind
 * @param {string} trackName
 * @returns {string|null}
 */
export function templateKeyForSound(instrumentId, kind, trackName = "") {
  const id = Number(instrumentId);
  const name = String(trackName);

  if (kind === "bass") {
    // A bass part switched to an overdriven / distortion guitar sound (Hysteria, Plug In Baby): a driven bass
    if (id === 29 || id === 30) return "bassDrive";
    if (id === 34 || id === 38 || id === 39) return "bassPick";
    return "bass";
  }
  if (kind === "piano") return keysTemplateForSound(id, name);
  if (kind !== "guitar") return null;

  if (id === 24 || id === 25 || /acoustic|nylon|12[\s-]?string/i.test(name)) return "acoustic";
  if (id === 29 || id === 30) {
    if (/fuzz|muff/i.test(name)) return "fuzz";
    if (id === 29) return "drive";
    // A distorted track named for its role ("Player | Lead Guitar", "Guitar Solo"): the Lead template (game T-462)
    return /\b(lead|solo)\b/i.test(name) ? "lead" : "distortion";
  }
  if (id === 26) return "cleanNeck";
  // A guitar part switched to a non-guitar sound (strings, pads: swells, atmosphere)
  if (Number.isFinite(id) && (id < 24 || id > 31)) return "ambient";
  return "clean";
}

/**
 * Presets for one part: one per distinct template, each with the times it
 * becomes active. Empty for piano and other parts without a guitar/bass sound.
 *
 * @param {object} params
 * @param {Array<{ instrumentId: number, time: number, trackName?: string }>} params.schedule - the starting sound at 0 and every switch, in
 *   seconds; an entry's `trackName` (a part merged by bars) replaces `trackName`
 * @param {'guitar'|'bass'|'piano'|string} params.kind
 * @param {string} [params.trackName] - full track name
 * @returns {Array<{ name: string, code: string, timestamps: number[] }>}
 */
export function presetsFromSchedule({ schedule, kind, trackName = "" }) {
  if (!Array.isArray(schedule) || !schedule.length) return [];

  // Keys: no track-name pedals (the sampled pianos play dry, owner 2026-10-26). A keys part with an electric piano
  // somewhere gets the Grand Piano preset for its other sounds, so a switch back to the piano switches the sound back.
  const keys = kind === "piano";
  const nameOf = (entry) => entry.trackName ?? trackName;
  const keysWithSound = keys && schedule.some((entry) => templateKeyForSound(entry.instrumentId, kind, nameOf(entry)));
  const presetsByKey = new Map();
  let activeKey = null;

  for (const entry of schedule) {
    const { instrumentId, time } = entry;
    const name = nameOf(entry);
    const pedals = keys ? [] : pedalsForName(name);
    const soundKey = templateKeyForSound(instrumentId, kind, name) ?? (keysWithSound ? "grandPiano" : null);
    if (!soundKey) continue;
    const { key, pedalLabels } = resolveTemplate(soundKey, pedals);
    // One preset per template and pedals: the tracks of a merged part can have different pedals.
    const presetKey = `${key}|${pedalLabels.join(",")}`;
    if (presetKey === activeKey) continue;
    activeKey = presetKey;

    if (!presetsByKey.has(presetKey)) {
      const code = buildTemplateCode(key, pedalLabels);
      presetsByKey.set(presetKey, {
        name: templatePresetName(key, pedalLabels),
        code,
        timestamps: [],
        // Template link (game T-162, Q27b): tools/preset-refresh rebuilds `code` when TEMPLATES_VERSION grows and the
        // preset is unedited (hash of `code` still templateHash). The game ignores these fields.
        template: key,
        templateVersion: TEMPLATES_VERSION,
        templatePedals: pedalLabels,
        templateHash: templateCodeHash(code),
      });
    }
    presetsByKey.get(presetKey).timestamps.push(Math.max(0, Number(time.toFixed(3))));
  }

  return [...presetsByKey.values()];
}
