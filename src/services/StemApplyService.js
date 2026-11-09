import { projectStore } from "@/store/project";
import {
  STEM_AUDIO_ROLE_ORDER,
  STEM_ENGINE_NAMES,
  STEM_VOCALS,
  resolveStemAudioIndexForInstrument,
} from "@/constants/stemAudio";
import { t } from "@/i18n/t";

/** "Lead & Rhythm" -> "Lead_Rhythm": a file name part. */
function fileSafe(name) {
  return String(name).replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || "Guitar";
}

/** "guitar" -> "Guitar". */
function stemRole(name) {
  return STEM_AUDIO_ROLE_ORDER[STEM_ENGINE_NAMES.indexOf(name)];
}

/**
 * Replace the project's mix track with the stems of a stem split and point every part and lyrics
 * track at its stems (the game mutes a part's stems while the part is played).
 *
 * With a guitar split (`guitars`), the Guitar stem gives way to one track per guitar part, named
 * after the parts (a shared track "Lead & Rhythm" where both play the same), and maybe "Guitar
 * other" (a guitar no part plays); a guitar part points at every track it plays, a guitar part
 * left out of the split at all of them. `guitars.other` replaces the Other stem (the guitar
 * remainder was mixed into it).
 *
 * `stemMoves` ({ guitar: "bass" }, src/stemEngine/stemMoves.js) names stems the song does not have: the
 * split added them to another stem and gave no file, and the parts of such a stem point at that one.
 *
 * The mix is found by identity (`mixFile` is the File the import added). When it is gone (the
 * track was deleted, another project was opened or the project was reloaded), nothing changes.
 * `replaceAll` (a split again from the mix an earlier split kept, projectStore.getSplitSource()): the mix is
 * not in the project; the stems replace every audio track.
 *
 * @param {object} params
 * @param {Record<string, Uint8Array|Blob>} params.stems stem engine output by lowercase name
 * @param {File} params.mixFile the "Full song" track the stems were made from
 * @param {string} params.songKey file name prefix of the stem tracks
 * @param {{ tracks: { name: string, data: Uint8Array|Blob }[], partTracks: number[][], guitarParts: number[],
 *   guitarOther?: Uint8Array|Blob|null, other?: Uint8Array|Blob|null }|null} [params.guitars]
 *   guitar split: tracks; per entry of `guitarParts` (instrument indices) the indices of its tracks
 * @param {Record<string, string>} [params.stemMoves] stem engine names: the moved stem -> its target
 * @param {boolean} [params.replaceAll] the stems replace every audio track (a split again)
 * @returns {boolean} whether the stems were applied
 */
export function applyStemsToProject({ stems, mixFile, songKey, guitars = null, stemMoves = {}, replaceAll = false }) {
  const missing = STEM_ENGINE_NAMES.filter((name) => !stems?.[name] && !stemMoves[name]);
  if (missing.length) {
    throw new Error(t("stems.errors.missingStems", { stems: missing.join(", ") }, missing.length));
  }
  if (guitars && !guitars.tracks?.length) {
    throw new Error(t("stems.errors.noGuitarTracks"));
  }
  const mixIndex = replaceAll ? -1 : projectStore.getAudios().findIndex((audio) => audio.file === mixFile);
  if (!replaceAll && mixIndex < 0) {
    return false;
  }
  const mixWasActive = replaceAll || projectStore.getActiveAudioId() === mixIndex;

  // From the last: every removal shifts the parts', lyrics' and light cues' track indices after it.
  const removed = replaceAll ? projectStore.getAudios().map((_, index) => index).reverse() : [mixIndex];
  removed.forEach((index) => {
    projectStore._audios.splice(index, 1);
    projectStore.remapInstrumentAudioIdsAfterAudioDeleted(index);
  });
  projectStore.clearVolumes();

  /** role -> audio indices it became (Guitar: one or more tracks) */
  const roleTracks = {};
  const add = (data, description, fileName) => {
    projectStore.addAudio(new File([data], `${songKey}_${fileName}.mp3`, { type: "audio/mpeg" }), description);
    return projectStore.getAudioCount() - 1;
  };
  STEM_AUDIO_ROLE_ORDER.forEach((role, i) => {
    if (stemMoves[STEM_ENGINE_NAMES[i]]) return;
    if (role === "Guitar" && guitars) {
      roleTracks.Guitar = guitars.tracks.map((track) => add(track.data, track.name, `Guitar_${fileSafe(track.name)}`));
      if (guitars.guitarOther) add(guitars.guitarOther, "Guitar other", "Guitar_other");
    } else {
      const data = role === "Other" && guitars?.other ? guitars.other : stems[STEM_ENGINE_NAMES[i]];
      roleTracks[role] = [add(data, role, role)];
    }
  });

  for (const [source, target] of Object.entries(stemMoves)) {
    roleTracks[stemRole(source)] = roleTracks[stemRole(target)];
  }

  projectStore.getInstruments().forEach((instrument, index) => {
    const splitPart = guitars ? guitars.guitarParts.indexOf(index) : -1;
    if (splitPart >= 0 && guitars.partTracks[splitPart]?.length) {
      instrument.audioIds = guitars.partTracks[splitPart].map((k) => roleTracks.Guitar[k]);
      return;
    }
    const role = STEM_AUDIO_ROLE_ORDER[resolveStemAudioIndexForInstrument({ instrumentType: instrument.type, trackName: instrument.name })];
    instrument.audioIds = [...roleTracks[role]];
  });
  projectStore.getLyricsTracks().forEach((track) => {
    track.audioIds = [...roleTracks[STEM_AUDIO_ROLE_ORDER[STEM_VOCALS]]];
  });

  if (mixWasActive || projectStore.getActiveAudioId() < 0) {
    // Show the stem of the part being edited, else the drums (clear transients for syncing).
    const active = projectStore.getInstrumentByIndex(projectStore.getActiveInstrumentId());
    projectStore.setActiveAudioId(active?.audioIds?.[0] ?? roleTracks.Drums[0]);
  }
  projectStore.audioRevision++;
  return true;
}
