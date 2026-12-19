/**
 * Preset templates: the owner's guitar and bass presets and the game's keys presets, as the chains a song stores.
 *
 * The part window's Sound picker offers them (PresetChainEditor.vue), an import gives them to the parts of a tab, and
 * tools/preset-refresh brings songs along when a template changes: all through buildTemplateCode, so all write the same
 * code. Plain ESM, no DOM and no store imports: also used by the command-line tools.
 */
import { KEYS_PRESETS } from "./keysPresets.js";
import { TONE_TEMPLATES, TONE_TEMPLATES_VERSION } from "./toneTemplates.js";

/**
 * Version of TEMPLATES. Bumped (in the game repo's tools/tone-templates/templates.json) whenever a template chain changes:
 * tools/preset-refresh rewrites the presets of existing songs that still hold an older version of a template, unedited
 * (game T-162, owner Q27b).
 */
export const TEMPLATES_VERSION = TONE_TEMPLATES_VERSION;

const effect = (id, params) => ({
  Type: "Effect",
  ID: `DspEffect_${id}`,
  EffectsParams: { IsBypass: false, DSPParams: params },
});

/**
 * Template chains: the owner's factory presets (game T-165, built in the game preset editor 2026-10-02; version 3 the
 * same evening: Fuzz and Tremolo retuned on the reworked DSP of game T-168; version 4 on 2026-10-04: Clean without the
 * spring reverb, Clean (neck) with less hall, Drive on the Citrus 4x12 with less amp gain and mids; values
 * rounded to 0.01; version 6 on 2026-12-19 (game T-462): the typical tone of each kind, picked by measurement and approved
 * by the owner, who retuned Tremolo, and a new Lead). The game levels every preset to the loudness curve, so the templates carry no output gain.
 * Since 2026-12-14 (game T-438) their one source is the game repo's tools/tone-templates/templates.json: build.py writes
 * toneTemplates.js here and the game's factory presets from it (the game's "Load a Factory Preset"), so both hold the
 * same chains. Change a chain there, together with its version.
 */
const TEMPLATES = Object.fromEntries(
  TONE_TEMPLATES.map((template) => [template.key, { name: template.name, elements: template.elements }]),
);

/** The guitar and bass templates the part dialog's Sound picker offers (PresetChainEditor.vue), in this order. */
const TONE_TEMPLATE_KEYS = {
  guitar: TONE_TEMPLATES.filter((template) => template.kind === "guitar").map((template) => template.key),
  bass: TONE_TEMPLATES.filter((template) => template.kind === "bass").map((template) => template.key),
};

/**
 * The owner's templates for a guitar or a bass part, as the Sound picker lists them.
 *
 * @param {'guitar'|'bass'|string} kind
 * @returns {{ key: string, name: string }[]}
 */
export function toneTemplatesFor(kind) {
  return (TONE_TEMPLATE_KEYS[kind] || []).map((key) => ({ key, name: TEMPLATES[key].name }));
}

// Keys: the game's keys presets (game Docs/Reference/KeysPresets.md, generated into keysPresets.js), each under its key
// ("grandPiano", "warmPad", "basicFm"): the sampled pianos, a clean sound per synth engine, the owner's presets by GM program
// (2026-11-13). Their chains change with the game's presets, not with TEMPLATES_VERSION: songs already imported keep theirs
// (owner 2026-11-13: "do not touch them").
for (const preset of KEYS_PRESETS) {
  TEMPLATES[preset.key] = { name: preset.name, elements: preset.chain.Elements };
}

/**
 * Pedals added when the full track name ("Performer | Gear | Role") names them.
 * `pre` goes in front of the chain, `post` at the end. Section names never reach
 * this (they are bar markers, not track names), so "chorus" means the effect.
 */
const KEYWORD_PEDALS = [
  { pattern: /octave|octaver|whammy/i, label: "Octave", where: "pre",
    element: () => effect("OctavePlus", { Mix: 50, Tone: 50 }) },
  { pattern: /phaser|phase 90/i, label: "Phaser", where: "post",
    element: () => effect("Phaser", { Rate: 1, Depth: 50, Mix: 40, Stages: 0 }) },
  { pattern: /flanger/i, label: "Flanger", where: "post",
    element: () => effect("ClassicFlanger", { Depth: 50, Mix: 40, Rate: 30 }) },
  { pattern: /chorus/i, label: "Chorus", where: "post",
    element: () => effect("PedalChorus", { Depth: 50, Mix: 40, Rate: 30 }) },
  { pattern: /tremolo/i, label: "Tremolo", where: "post",
    element: () => effect("Tremolo", { Mix: 50, Speed: 55, Waveform: 0 }) },
  { pattern: /delay|echo/i, label: "Delay", where: "post",
    element: () => effect("ClassicDelay", { Time: 350, Feedback: 30, Mix: 20 }) },
];

/** Labels of the pedals a track name asks for, in the chain's order. */
export function pedalsForName(name) {
  return KEYWORD_PEDALS.filter((pedal) => pedal.pattern.test(String(name ?? ""))).map((pedal) => pedal.label);
}

/**
 * Template + pedals actually used: a clean part whose track name asks for a tremolo gets the owner's own "Tremolo"
 * template instead of the clean template + the Tremolo pedal (game T-165). Shared by the import and tools/preset-refresh.
 *
 * @param {string} key - TEMPLATES key
 * @param {string[]} [pedalLabels]
 * @returns {{ key: string, pedalLabels: string[] }}
 */
export function resolveTemplate(key, pedalLabels = []) {
  if ((key === "clean" || key === "cleanNeck") && pedalLabels.includes("Tremolo")) {
    return { key: "tremolo", pedalLabels: pedalLabels.filter((label) => label !== "Tremolo") };
  }
  return { key, pedalLabels: [...pedalLabels] };
}

/**
 * Chain JSON of a template with the track-name pedals around it (pedal labels from KEYWORD_PEDALS). Used by the
 * import and by tools/preset-refresh, so both write the same code.
 *
 * @param {string} key - TEMPLATES key
 * @param {string[]} [pedalLabels]
 * @returns {string|null}
 */
export function buildTemplateCode(key, pedalLabels = []) {
  const template = TEMPLATES[key];
  if (!template) return null;
  const pedals = KEYWORD_PEDALS.filter((pedal) => pedalLabels.includes(pedal.label));
  const elements = [
    ...pedals.filter((pedal) => pedal.where === "pre").map((pedal) => pedal.element()),
    ...template.elements.map((element) => JSON.parse(JSON.stringify(element))),
    ...pedals.filter((pedal) => pedal.where === "post").map((pedal) => pedal.element()),
  ];
  return JSON.stringify({ Version: 3, Elements: elements });
}

/** Short hash of a preset's code (FNV-1a 32 bit, hex): tells whether a template preset was edited since. */
export function templateCodeHash(code) {
  let hash = 0x811c9dc5;
  const text = String(code ?? "");
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Whether a preset name is one a template gives ("Clean", "Grand Piano", "Clean + Chorus"): picking another template
 * in the part dialog renames such a preset, a name the user typed stays.
 */
export function isTemplatePresetName(name) {
  const [base, ...pedals] = String(name ?? "").trim().split(" + ");
  if (!Object.values(TEMPLATES).some((template) => template.name === base)) return false;
  return pedals.every((label) => KEYWORD_PEDALS.some((pedal) => pedal.label === label));
}

/** Display name of a template preset with its pedals ("Clean + Chorus"). */
export function templatePresetName(key, pedalLabels = []) {
  const template = TEMPLATES[key];
  if (!template) return "";
  return pedalLabels.length ? `${template.name} + ${pedalLabels.join(" + ")}` : template.name;
}
