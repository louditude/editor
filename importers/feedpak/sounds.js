/**
 * The sounds of a part as the editor's presets, each with the seconds it comes in at. A package names its sounds and may
 * list amps and pedals of any program: from the words the importer takes the kind of sound (clean, driven, distorted…)
 * and gives the part the editor's own preset of that kind.
 */
import { presetsFromSchedule } from "../../src/tones/soundPresets.js";
import { list, number, text } from "./pack.js";

/** What a sound is called -> the General MIDI program it stands for. The first match wins. */
const PROGRAMS = {
  guitar: [[/acoustic|nylon|steel.?string|12.?string/i, 25], [/dist|heavy|metal|fuzz|high.?gain|\b(lead|solo)\b/i, 30], [/over.?drive|\bdrive|driven|crunch|\bod\b/i, 29], [/jazz/i, 26], [/clean/i, 27]],
  bass: [[/dist|fuzz|drive/i, 29], [/synth/i, 38], [/pick/i, 34]],
};
const PLAIN = { guitar: 27, bass: 33, piano: 0 };

/** What says what a sound is, the surest first: its name, its description, the names of its amps and pedals. */
function wordsOf(name, rig, definition) {
  const blocks = list(rig?.blocks).filter((block) => block?.bypassed !== true);
  return [
    [name, rig?.name],
    list(definition?.ToneDescriptors),
    blocks.flatMap(({ name: title, intent }) => [title, intent?.family, intent?.model, ...list(intent?.tags)]),
  ].map((words) => words.map(text).join(" ").replace(/_/g, " "));
}

function programOf(kind, sources) {
  for (const words of sources) {
    const found = PROGRAMS[kind]?.find(([pattern]) => pattern.test(words));
    if (found) return found[1];
  }
  return PLAIN[kind];
}

/**
 * @param {{ kind: string, name: string, tones: object|null }} part - openParts()
 * @param {Array<object>} rigs - the package's sounds (rigs.json)
 * @returns {Array<{ name: string, code: string, timestamps: number[] }>}
 */
export function readPresets({ kind, name, tones }, rigs) {
  if (kind === "drums") return [];
  const changes = list(tones?.changes).map((change) => ({ time: number(change?.t), name: text(change?.name), rig: text(change?.rig) })).filter(({ time }) => time >= 0);
  const base = { time: 0, name: text(tones?.base), rig: text(tones?.base_rig) };
  const switches = [...(base.name || base.rig || !changes.length ? [base] : [{ ...changes[0], time: 0 }]), ...changes];

  // "Lead" is a kind of sound, but as the name of a part only its role.
  const own = name.replace(/\b(lead|solo)\b/gi, "");
  const schedule = switches.map((change) => {
    const rig = rigs.find(({ id }) => change.rig && text(id) === change.rig);
    const gm = list(rig?.blocks).map((block) => number(block?.intent?.gm?.program)).find((program) => program >= 0 && program <= 127);
    const definition = list(tones?.definitions).find((tone) => change.name && [tone?.Key, tone?.Name, tone?.name].some((called) => text(called) === change.name));
    return { time: change.time, instrumentId: gm ?? programOf(kind, [...wordsOf(change.name, rig, definition), own]) };
  });
  return presetsFromSchedule({ schedule, kind, trackName: name });
}
