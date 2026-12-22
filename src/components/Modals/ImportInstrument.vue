<template>
  <!-- Notes file -> parts: several score tracks at once, tracks merged into one part (docs/flows/import-notation.md) -->
  <v-dialog v-model="isVisible" :max-width="step === 2 ? '960px' : '720px'" scrollable>
    <v-card class="import-part">
      <v-card-title>{{ $t("importPart.title") }}</v-card-title>
      <v-card-text>
        <template v-if="step === 1">
          <p class="import-part__intro">{{ $t("importPart.introFile") }}</p>
          <v-file-input
              :label="$t('importPart.scoreFile')"
              accept=".gp,.gp7,.gp5,.gpx,.gp3,.gp4,.xml,.musicxml"
              v-model="musicXmlFile"
              outlined
              required
              @change="parseTracks"
          ></v-file-input>
        </template>
        <template v-else-if="step === 2">
          <p class="import-part__intro">{{ $t("importPart.introTracks") }} {{ $t("importPart.introParts") }}</p>
          <div class="import-part__file">{{ musicXmlFile?.name }}</div>
          <v-table density="compact" class="import-part__table">
            <thead>
              <tr>
                <th style="width: 48px"></th>
                <th>{{ $t("importPart.columnTrack") }}</th>
                <th style="width: 170px">{{ $t("importPart.columnType") }}</th>
                <th style="width: 190px">{{ $t("importPart.columnHand") }}</th>
                <th style="width: 90px">{{ $t("importPart.columnPart") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr
                  v-for="row in rows"
                  :key="row.value"
                  class="import-part__row"
                  :class="{ 'is-empty': !row.noteCount }"
                  :style="{ '--part-color': partColor(row.type) }"
              >
                <td>
                  <v-checkbox-btn
                      v-model="row.selected"
                      :disabled="!row.noteCount"
                      :aria-label="trackTitle(row)"
                  ></v-checkbox-btn>
                </td>
                <td>
                  <div class="import-part__track" @click="toggleTrack(row)">
                    <span class="import-part__dot"></span>
                    <!-- Score track names are the author's data; only the fallback is translated. -->
                    <span class="import-part__name" :title="trackTitle(row)">{{ trackTitle(row) }}</span>
                    <span v-if="rowNote(row)" class="import-part__note">{{ rowNote(row) }}</span>
                  </div>
                </td>
                <td>
                  <!-- The guess can be wrong; drums (unpitched notes) are always drums. -->
                  <span v-if="row.isPercussion" class="import-part__type">{{ typeName(row.type) }}</span>
                  <v-select
                      v-else
                      v-model="row.type"
                      :items="trackTypeItems(row)"
                      :aria-label="$t('importPart.type')"
                      :disabled="!row.selected"
                      density="compact"
                      variant="underlined"
                      hide-details
                      class="import-part__select"
                  ></v-select>
                </td>
                <td>
                  <!-- Hands only matter where tracks of one keys part come together. -->
                  <v-select
                      v-if="showsHand(row)"
                      v-model="row.hand"
                      :items="handItems(row)"
                      :aria-label="$t('importPart.columnHand')"
                      :disabled="!row.selected"
                      density="compact"
                      variant="underlined"
                      hide-details
                      class="import-part__select"
                  ></v-select>
                  <span v-else-if="row.selected && row.staffHands && row.type === pianoType" class="import-part__type">{{ $t("importPart.handStaves") }}</span>
                </td>
                <td>
                  <v-select
                      v-model="row.part"
                      :items="partNumbers"
                      :aria-label="$t('importPart.columnPart')"
                      :disabled="!row.selected"
                      density="compact"
                      variant="underlined"
                      hide-details
                      class="import-part__select"
                  ></v-select>
                </td>
              </tr>
            </tbody>
          </v-table>

          <template v-if="suggestions.fit.length">
            <h4 class="import-part__heading">{{ $t("importPart.suggestionsHeading") }}</h4>
            <p class="import-part__hint">{{ $t("importPart.suggestionsHint") }}</p>
            <v-checkbox
                v-for="suggestion in suggestions.fit"
                :key="suggestionKey(suggestion)"
                :model-value="suggestion.applied"
                :label="suggestionLabel(suggestion)"
                density="compact"
                hide-details
                @update:model-value="applySuggestion(suggestion, $event === true)"
            ></v-checkbox>
          </template>
          <template v-if="suggestions.near.length">
            <h4 class="import-part__heading">{{ $t("importPart.nearHeading") }}</h4>
            <p class="import-part__hint">{{ $t("importPart.nearHint") }}</p>
            <v-checkbox
                v-for="suggestion in suggestions.near"
                :key="suggestionKey(suggestion)"
                :model-value="suggestion.applied"
                :label="$t('importPart.nearCount', { tracks: suggestionLabel(suggestion), count: suggestion.conflictBars }, suggestion.conflictBars)"
                density="compact"
                hide-details
                @update:model-value="applySuggestion(suggestion, $event === true)"
            ></v-checkbox>
          </template>

          <template v-if="parts.length">
            <h4 class="import-part__heading">{{ $t("importPart.partsHeading") }}</h4>
            <div v-for="(part, index) in parts" :key="part.key" class="import-part__part">
              <div class="import-part__part-title">{{ partTitle(part, index) }}</div>
              <p v-if="handsLine(part)" class="import-part__hint">{{ handsLine(part) }}</p>
              <p v-if="part.oneHandOnly" class="import-part__hint">{{ $t("importPart.handsIncomplete") }}</p>
              <p v-if="fromTab(part)" class="import-part__hint">{{ $t("importPart.keysFromTab", { action: $t("pianoPart.button") }) }}</p>
              <template v-if="part.plan">
                <p class="import-part__hint">{{ keptLine(part) }}</p>
                <p v-if="!part.plan.conflicts.length" class="import-part__hint">{{ $t("importPart.noSharedBars") }}</p>
                <template v-else>
                  <v-alert type="warning" density="compact" class="import-part__alert">
                    {{ $t("importPart.sharedBars", { count: part.plan.conflictBars }, part.plan.conflictBars) }}
                    <template v-if="part.losesMost"> {{ $t("importPart.losesMost") }}</template>
                  </v-alert>
                  <v-table density="compact" class="import-part__table">
                    <tbody>
                      <tr v-for="conflict in part.plan.conflicts" :key="conflict.startBar">
                        <td>{{ conflictTitle(conflict) }}</td>
                        <td style="width: 260px">
                          <v-select
                              :model-value="conflict.winner"
                              :items="conflictItems(conflict)"
                              :aria-label="conflictTitle(conflict)"
                              density="compact"
                              variant="underlined"
                              hide-details
                              @update:model-value="choose(part, conflict, $event)"
                          ></v-select>
                        </td>
                      </tr>
                    </tbody>
                  </v-table>
                </template>
              </template>
            </div>
          </template>

          <v-alert v-if="problemText" type="error" density="compact" class="import-part__alert">{{ problemText }}</v-alert>

          <AdvancedSection v-if="isMusicXml">
            <v-checkbox
                v-model="hideDynamics"
                :label="$t('importPart.hideDynamics')"
                hide-details
            ></v-checkbox>
          </AdvancedSection>
        </template>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="cancel">{{ $t("common.cancel") }}</v-btn>
        <v-btn v-if="step === 1" color="primary" @click="toStep2" :disabled="!musicXmlFile">
          {{ $t("importPart.continue") }}
        </v-btn>
        <v-btn v-if="step === 2" color="primary" variant="flat" @click="finishImport" :disabled="!parts.length || Boolean(problem)">
          {{ $t("importPart.importCount", { count: parts.length }, parts.length) }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { markRaw } from "vue";
import * as at from "@coderline/alphatab";
import { projectStore } from "@/store/project";
import { scoreService } from "@/services/ScoreService";
import { importTrackToProject } from "@/services/ScoreImportService";
import { applyImportChords, scoreToFile } from "@/services/chords/ProjectChordService";
import { askAboutFoundChords } from "@/services/chords/chordQuestion";
import { writeOutRepeats } from "@/services/scoreRepeats";
import { planBarMerge, sourceRuns } from "@/services/partMerge/barPlan";
import { barsOfScoreTrack, runsSoundSchedule, stringsOfScoreTrack, trackCopies, withMergedTracks } from "@/services/partMerge/scoreBars";
import { applySuggestion, initialRows, kindOfType, partsOf, problemOf, suggestionsOf, trackLabel } from "@/services/partMerge/scoreParts";
import { presetsFromSchedule } from "@/tones/soundPresets";
import { Tuning, applyMusicXmlTuning, musicXmlProgram } from "@/utils/tuning";
import { isPercussionTrack } from "@/services/drums/drumHits";
import { INSTRUMENT_TYPE, INSTRUMENT_TYPE_NAME, extendedStringCount, instrumentColor, isStringInstrumentType } from "@/constants/instrumentTypes";
import { isPlayableRole, scoreTrackRole, typeForRole } from "@/utils/scoreTracks";
import AdvancedSection from "@/components/AdvancedSection.vue";

const TYPE_KEY = {
  [INSTRUMENT_TYPE.PIANO]: "piano",
  [INSTRUMENT_TYPE.GUITAR]: "guitar",
  [INSTRUMENT_TYPE.BASS]: "bass",
  [INSTRUMENT_TYPE.DRUMS]: "drums",
};

/** A bar of a track already a part of the song that a guitar or bass shares with it at least this often: in it. */
const IN_PART_SHARE = 0.5;

/** Notes (not rests) of an alphaTab track, every staff and voice. */
function alphaTabNoteCount(track) {
  let count = 0;
  for (const staff of track?.staves || []) {
    for (const bar of staff?.bars || []) {
      for (const voice of bar?.voices || []) {
        for (const beat of voice?.beats || []) count += beat?.notes?.length || 0;
      }
    }
  }
  return count;
}

/** Staves with notes: a keys track written on two (a grand staff) has its hands in them. */
function stavesWithNotes(track) {
  return (track?.staves || []).filter((staff) => staff.bars.some((bar) => bar.voices.some((voice) => voice.beats.some((beat) => beat.notes.length)))).length;
}

/** The tuning of an alphaTab track, thinnest string first. */
function trackTuning(track) {
  return [...(track?.staves?.[0]?.tuning || [])].reverse();
}

/**
 * Import parts from a score file (Guitar Pro or MusicXML), game ADR 0084 / 0086: every track listed with its type
 * (src/utils/scoreTracks.js), the playable ones with notes ticked, one part per part number: guitars and basses of one
 * number merged bar by bar (each bar from one track, the conflicts chosen here), keys and drums note by note (keys with
 * the hand of each track). Tracks that only copy another one start unticked; tracks that never play different things
 * in one bar are merged at once. The part's window no longer opens after the import: the song checklist's
 * "Check the parts" opens it.
 */
export default {
  components: { AdvancedSection },
  props: {
    visible: Boolean,
  },
  emits: ["close", "loading", "progress", "imported"],
  data() {
    return {
      step: 1,
      isVisible: this.visible, // Create local visibility state
      musicXmlFile: null,
      originalXmlContent: null,
      filteredXmlContent: null,
      /** One per score track: scoreParts.js rows, plus `{ title, tuning, isPercussion, program, role }` */
      rows: [],
      /** Track index -> `{ tuning, capo, bars }` of the score as the import will count its bars (not reactive). */
      trackFacts: markRaw(new Map()),
      /** By a part's key: conflict `startBar` -> the track index that plays it */
      choices: {},
      hideDynamics: false,
      /** Number of the running parse: one that ends after the dialog closed or another file was picked changes nothing. */
      parseRun: 0,
      pianoType: INSTRUMENT_TYPE.PIANO,
    };
  },
  watch: {
    visible(val) {
      this.isVisible = val; // Sync prop with local state
      this.step = 1;
      this.hideDynamics = false;
      if(!val) {
        this.musicXmlFile = null;
        this.filteredXmlContent = null;
        this.originalXmlContent = null;
        // The track list belongs to the file it was parsed from: kept, the next open (another file
        // picked, another project) listed the old file's tracks and imported by their index.
        this.resetTracks();
        this.parseRun += 1;
      } else {
        const existingScoreFile = projectStore.getScoreFile();
        if(existingScoreFile) {
          // Straight to the track list of the project's score (parsed again: the list is reset on close).
          this.musicXmlFile = existingScoreFile;
          this.toStep2();
        }
      }
    },
    isVisible(val) {
      if (!val) this.$emit("close"); // Emit event when dialog is closed
    },
    hideDynamics() {
      this.updateFilteredXmlContent();
    },
  },
  computed: {
    isMusicXml() {
      const name = String(this.musicXmlFile?.name || "").toLowerCase();
      return name.endsWith(".xml") || name.endsWith(".musicxml");
    },
    partNumbers() {
      return this.rows.map((_, index) => String(index + 1));
    },
    parts() {
      return partsOf(this.rows, this.trackFacts, this.choices);
    },
    suggestions() {
      return suggestionsOf(this.rows, this.trackFacts);
    },
    problem() {
      return problemOf(this.parts);
    },
    problemText() {
      const { problem } = this;
      if (!problem) return "";
      if (problem.reason === "mixedKinds") {
        const kinds = new Intl.ListFormat(this.$i18n.locale, { type: "conjunction" }).format(problem.part.kinds.map((kind) => this.kindName(kind)));
        return this.$t("importPart.mixedKinds", { part: problem.part.number, kinds });
      }
      return this.$t("importPart.tracksDoNotFit", { part: problem.part.number, tracks: problem.part.rows.map((row) => `#${row.value + 1}`).join(", ") });
    },
  },
  methods: {
    resetTracks() {
      this.rows = [];
      this.trackFacts = markRaw(new Map());
      this.choices = {};
    },
    trackTypeItems(row) {
      return [INSTRUMENT_TYPE.GUITAR, INSTRUMENT_TYPE.BASS, INSTRUMENT_TYPE.PIANO].map((type) => {
        const count = extendedStringCount(type, row.tuning);
        const name = this.typeName(type);
        const title = count ? `${name} · ${this.$t("extendedRange.count", { count }, count)}` : name;
        return { title, value: type };
      });
    },
    handItems(row) {
      const items = [
        { title: this.$t("importPart.handNone"), value: "none" },
        { title: this.$t("importPart.handRight"), value: "right" },
        { title: this.$t("importPart.handLeft"), value: "left" },
      ];
      return row.staffHands ? [{ title: this.$t("importPart.handStaves"), value: "staves" }, ...items] : items;
    },
    /** A keys track ticked into a part with other tracks. */
    showsHand(row) {
      return row.selected && row.type === INSTRUMENT_TYPE.PIANO
        && this.rows.some((other) => other !== row && other.selected && other.noteCount > 0 && other.part === row.part);
    },
    cancel() {
      this.$emit("close");
    },
    /** Score tracks without a name are numbered here, so the number follows the language. */
    trackTitle(row) {
      return trackLabel(row, this.$t("importPart.trackFallback", { n: row.value + 1 }));
    },
    rowNote(row) {
      if (!row.noteCount) return this.$t("importPart.noNotes");
      if (row.imported) return this.$t("importPart.alreadyPart");
      if (row.copyOf != null) return this.$t("importPart.copyOf", { track: `#${row.copyOf + 1}` });
      return "";
    },
    typeName(type) {
      return TYPE_KEY[type] ? this.$t(`editPart.types.${TYPE_KEY[type]}`) : "";
    },
    kindName(kind) {
      return this.$t(`editPart.types.${kind}`);
    },
    partColor(type) {
      return instrumentColor(type);
    },
    toggleTrack(row) {
      if (row.noteCount) row.selected = !row.selected;
    },
    suggestionKey(suggestion) {
      return suggestion.rows.map((row) => row.value).join("+");
    },
    suggestionLabel(suggestion) {
      return suggestion.rows.map((row) => this.trackTitle(row)).join(" + ");
    },
    applySuggestion(suggestion, applied) {
      applySuggestion(suggestion, applied);
    },
    partTitle(part, index) {
      const numbers = part.rows.map((row) => `#${row.value + 1}`);
      const source = numbers.length === 1
        ? this.$t("importPart.singleTrack", { track: part.rows[0].value + 1 })
        : this.$t(part.byBars ? "importPart.mergedByBars" : "importPart.mergedTracks", { tracks: numbers.join(" + ") });
      const name = part.name || this.trackTitle(part.rows[0]);
      return `${index + 1}. ${name} · ${this.typeName(part.type)} · ${source}`;
    },
    handsLine(part) {
      if (!part.hands || part.rows.length < 2) return "";
      const of = (code, key) => {
        const tracks = part.rows.filter((_, at) => part.hands[at] === code).map((row) => `#${row.value + 1}`).join(", ");
        return tracks && this.$t(key, { tracks });
      };
      return [of("R", "importPart.handsRight"), of("L", "importPart.handsLeft")].filter(Boolean).join(" · ");
    },
    /** A keys part made from a guitar or bass track takes its notes as written. */
    fromTab(part) {
      return part.type === INSTRUMENT_TYPE.PIANO && part.rows.some((row) => row.role === "guitar" || row.role === "bass");
    },
    keptLine(part) {
      return part.rows
        .map((row) => this.$t("importPart.trackKeepsBars", { track: `#${row.value + 1}`, ...part.plan.stats[row.value] }))
        .join(" · ");
    },
    conflictTitle({ startBar, endBar, section }) {
      const bars = startBar === endBar
        ? this.$t("importPart.barOne", { bar: startBar + 1 })
        : this.$t("importPart.barRange", { from: startBar + 1, to: endBar + 1 });
      return [bars, section].filter(Boolean).join(" · ");
    },
    conflictItems(conflict) {
      return conflict.partIds.map((trackIndex) => ({ title: this.trackTitle(this.rows[trackIndex]), value: trackIndex }));
    },
    choose(part, conflict, trackIndex) {
      this.choices = { ...this.choices, [part.key]: { ...this.choices[part.key], [conflict.startBar]: Number(trackIndex) } };
    },
    resolveSelectedFile(event, loadfile = null) {
      if (loadfile instanceof Blob) {
        return loadfile;
      }
      if (event instanceof Blob) {
        return event;
      }
      if (Array.isArray(event)) {
        return event[0] || null;
      }
      if (event?.target?.files?.[0]) {
        return event.target.files[0];
      }
      if (this.musicXmlFile instanceof Blob) {
        return this.musicXmlFile;
      }
      return null;
    },
    /** A part added from the song's own score, while the song has parts, counts the bars the way they do. */
    writesOutRepeats(file) {
      return !(projectStore.getInstruments().length && file === projectStore.getScoreFile());
    },
    /**
     * The score as the import will see it (repeats written out when the import writes them out), with the octave of a
     * MusicXML tab fixed: its bars are the bars the parts are made of, so the merge plans and the conflicts count them.
     */
    comparableScore(bytes, options) {
      const settings = new at.Settings();
      let score = at.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
      if (this.isMusicXml) {
        options.filter((option) => !option.isPercussion).forEach((option) => applyMusicXmlTuning(score.tracks[option.value], option.tuning));
      }
      if (this.writesOutRepeats(this.musicXmlFile)) score = writeOutRepeats(score, settings)?.score ?? score;
      return score;
    },
    /**
     * The table's first state: playable tracks with notes ticked, not a part of this song already (the project's own
     * score file, parts that keep their track link, the tracks a merged part was made of), not a copy of another track;
     * tracks that fit together merged.
     */
    finishOptions(options, file, score) {
      const sameScore = file === projectStore.getScoreFile();
      const importedTracks = new Set(
        sameScore ? projectStore.getInstruments().flatMap((instrument) => instrument.scoreTracks || []) : []
      );
      const facts = new Map();
      score.tracks.forEach((track, index) => {
        if (!isPercussionTrack(track)) facts.set(index, { ...stringsOfScoreTrack(score, index), bars: barsOfScoreTrack(score, index) });
      });

      const typed = options.map((option) => {
        const role = scoreTrackRole({ name: option.title, isPercussion: option.isPercussion, program: option.program, tuning: option.tuning });
        const track = score.tracks[option.value];
        return { ...option, role, type: typeForRole(role), staffHands: role !== "drums" && stavesWithNotes(track) > 1 };
      });
      const copies = trackCopies(score, typed.map((option) => ({ trackIndex: option.value, kind: kindOfType(option.type) })));
      // A track a merged part of the song took most of its bars from is in that part already.
      const inImported = (option) => {
        const bars = facts.get(option.value)?.bars;
        if (!bars || !importedTracks.size) return false;
        const played = bars.filter((bar) => bar.played).length;
        return [...importedTracks].some((index) => {
          const theirs = facts.get(index)?.bars;
          const shared = theirs ? bars.filter((bar, at) => bar.played && theirs[at]?.key === bar.key).length : 0;
          return index !== option.value && played > 0 && shared >= played * IN_PART_SHARE;
        });
      };
      const withState = typed.map((option) => ({
        ...option,
        imported: importedTracks.has(option.value) || (sameScore && inImported(option)),
        copyOf: copies.get(option.value) ?? null,
      }));
      const rows = initialRows(withState, (option) => option.noteCount > 0 && !option.imported && isPlayableRole(option.role));
      // Tracks that never play different things in one bar are one player's part.
      suggestionsOf(rows, facts).fit
        .filter(({ rows: members }) => members.every((row) => row.selected))
        .forEach((suggestion) => applySuggestion(suggestion, true));
      this.trackFacts = markRaw(facts);
      this.choices = {};
      return rows;
    },
    async parseTracks(event, loadfile) {
      const run = ++this.parseRun;
      const isStale = () => run !== this.parseRun;
      const file = this.resolveSelectedFile(event, loadfile);
      this.resetTracks();
      if (!file) {
        this.originalXmlContent = null;
        this.filteredXmlContent = null;
        return;
      }

      const fileName = file.name.toLowerCase();
      const isMusicXml = fileName.endsWith('.xml') || fileName.endsWith('.musicxml');
      let bytes = null;
      try {
        bytes = new Uint8Array(await file.arrayBuffer());
      } catch (error) {
        if (isStale()) return;
        alert(this.$t(isMusicXml ? "importPart.errors.readMusicXmlFailed" : "importPart.errors.parseFailed", { error: error.message }));
        this.musicXmlFile = null;
        return;
      }
      if (isStale()) return;

      try {
        let options = [];
        if (isMusicXml) {
          // Track names, tunings and programs from the MusicXML itself (alphaTab reads the notes below).
          const text = new TextDecoder().decode(bytes);
          this.originalXmlContent = text;
          this.updateFilteredXmlContent();
          const doc = new DOMParser().parseFromString(text, "application/xml");
          const scoreParts = doc.getElementsByTagName("score-part");
          options = Array.from(scoreParts).map((scorePart, index) => {
            const partId = scorePart.getAttribute("id");
            const title = scorePart.getElementsByTagName("part-name")[0]?.textContent || null;
            let tuning = [];
            if (partId) {
              try {
                tuning = new Tuning().detect(text, partId);
              } catch (err) {
                console.warn('Failed to extract tuning from MusicXML:', err);
              }
            }
            // Unpitched notes make a drum part.
            const part = partId ? Array.from(doc.getElementsByTagName("part")).find((p) => p.getAttribute("id") === partId) : null;
            const isPercussion = Boolean(part && part.getElementsByTagName("unpitched").length);
            const noteCount = part
              ? Array.from(part.getElementsByTagName("note")).filter((note) => !note.getElementsByTagName("rest").length).length
              : 0;
            return { title, value: index, tuning: isPercussion ? [] : tuning || [], isPercussion, noteCount, program: musicXmlProgram(scorePart) };
          });
          if (!options.length) {
            alert(this.$t("importPart.errors.wrongMusicXml"));
            this.musicXmlFile = null;
            return;
          }
        } else {
          // GP, GP5, GPX, GP3, GP4: alphaTab's model
          const score = at.importer.ScoreLoader.loadScoreFromBytes(bytes, new at.Settings());
          options = (score?.tracks || []).map((track, index) => {
            const isPercussion = isPercussionTrack(track);
            const tuning = trackTuning(track);
            return {
              title: track.name || null,
              value: index,
              tuning: tuning.length > 0 && !isPercussion ? tuning : [],
              isPercussion,
              noteCount: alphaTabNoteCount(track),
              program: Number.isInteger(track.playbackInfo?.program) ? track.playbackInfo.program : null,
            };
          });
          if (!options.length) {
            alert(this.$t("importPart.errors.noTracks"));
            this.musicXmlFile = null;
            return;
          }
        }
        const score = this.comparableScore(bytes, options);
        if (isStale()) return;
        if (score.tracks.length !== options.length) throw new Error(`${score.tracks.length} tracks, ${options.length} parts`);
        this.rows = this.finishOptions(options, file, score);
      } catch (error) {
        if (isStale()) return;
        console.error('Error parsing score file:', error);
        alert(this.$t(isMusicXml ? "importPart.errors.wrongMusicXml" : "importPart.errors.parseFailed", { error: error.message }));
        this.musicXmlFile = null;
        this.resetTracks();
        return;
      }
      // Dynamics marks (p, mf, f) mean nothing on a guitar or bass sheet: hidden by default when the file has one.
      this.hideDynamics = this.rows.some((row) => row.type === INSTRUMENT_TYPE.GUITAR || row.type === INSTRUMENT_TYPE.BASS);
    },
    async toStep2() {
      if (!this.rows.length && this.musicXmlFile) {
        await this.parseTracks(null, this.musicXmlFile);
      }
      if (this.rows.length) {
        this.step = 2;
      }
    },
    /** Part names: the part's own (a merged piano: the name without the hand), numbered when it repeats ("Guitar 2"). */
    partNames(parts) {
      const used = new Set(projectStore.getInstruments().map((instrument) => String(instrument.name || "").toLowerCase()));
      return parts.map((part) => {
        // Song data (shown in the game): the score's own name, else the type's English default.
        const base = String(part.name || "").trim() || INSTRUMENT_TYPE_NAME[part.type] || "Piano";
        let name = base;
        for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
        used.add(name.toLowerCase());
        return name;
      });
    },
    /**
     * A part's presets from its tracks' sounds (GM program and name, src/tones/soundPresets.js): a part merged by bars
     * switches to each track's sound where it plays, any other part has its first track's.
     */
    partPresets(part, score, measureStarts) {
      const kind = kindOfType(part.type);
      const soundOf = (trackIndex) => {
        const program = score.tracks[trackIndex]?.playbackInfo?.program;
        return { instrumentId: Number.isInteger(program) ? program : null, trackName: score.tracks[trackIndex]?.name || "" };
      };
      const runs = part.plan ? sourceRuns(part.plan.sources) : [];
      const schedule = runs.length
        ? runsSoundSchedule(runs, measureStarts, soundOf)
        : [{ ...soundOf(part.trackIndexes[0]), time: 0 }];
      return presetsFromSchedule({ schedule, kind, trackName: soundOf(part.trackIndexes[0]).trackName });
    },
    async finishImport() {
      const pickedFile = this.musicXmlFile;
      // The file the song keeps: the author's own, or the score with its repeats written out or merged tracks added.
      let scoreFile = pickedFile;
      const firstNew = projectStore.getInstruments().length;
      const repeatsWrittenOut = this.writesOutRepeats(pickedFile);
      const parts = this.parts.map((part) => ({ ...part, rows: [...part.rows], trackIndexes: [...part.trackIndexes] }));
      const choices = JSON.parse(JSON.stringify(this.choices));
      const musicXmlTunings = this.isMusicXml
        ? this.rows.filter((row) => isStringInstrumentType(row.type)).map((row) => [row.value, row.tuning])
        : [];
      const names = this.partNames(parts);
      const fileForImport = this.isMusicXml && this.hideDynamics && this.originalXmlContent
        // For MusicXML, dynamics can be filtered out
        ? new Blob([this.filteredXmlContent || this.stripDynamicsBlocks(this.originalXmlContent)], { type: "application/xml" })
        : pickedFile;
      this.$emit("close");
      this.$emit("loading", true);

      let fileUrl = null;
      let chords = null;
      try {
        fileUrl = URL.createObjectURL(fileForImport);
        // Every track loaded: the chord pass reads them all (chord names written anywhere, notes for the
        // chords found). The parts get the names in their notes and sheets; the score file stays the author's, without
        // the names.
        await scoreService.loader.loadScore(fileUrl, [-1], { repeatsWrittenOut });
        let score = scoreService.loader.getScore();
        musicXmlTunings.forEach(([trackIndex, tuning]) => applyMusicXmlTuning(score.tracks[trackIndex], tuning));

        // Guitars and basses of one part: one new track, each bar from the track the plan picks (planned again on
        // the loaded score, with the choices made in the table).
        const merges = parts.filter((part) => part.byBars).map((part) => {
          const tracks = part.trackIndexes.map((trackIndex) => ({ partId: trackIndex, bars: barsOfScoreTrack(score, trackIndex) }));
          part.plan = planBarMerge(tracks, choices[part.key]);
          return { part, partIds: part.trackIndexes, plan: part.plan, name: names[parts.indexOf(part)] };
        });
        if (merges.length) {
          const merged = withMergedTracks(score, merges, scoreService.loader.getApi()?.settings);
          scoreService.loader.useScore(merged.score);
          score = merged.score;
          merges.forEach(({ part }, index) => {
            part.importTrack = merged.trackIndexes[index];
          });
        }
        // Repeats written out or tracks merged: the song's bars and tracks are the bars and tracks of this score.
        if (scoreService.loader.playedBars || merges.length) scoreFile = scoreToFile(score);
        const trackIndexesOf = (part) => (part.byBars ? [part.importTrack] : part.trackIndexes);
        chords = applyImportChords(
          score,
          parts.map((part) => ({ trackIndexes: trackIndexesOf(part), type: part.type }))
        ).summary;
        const measureStarts = scoreService.extractor.extractMeasures(score, scoreService.loader.getApi()?.tickCache);

        for (const [index, part] of parts.entries()) {
          this.$emit("progress", this.$t("importPart.progress", { index: index + 1, count: parts.length, name: names[index] }));
          const trackIndexes = trackIndexesOf(part);
          const { instrumentIndex } = await importTrackToProject({
            source: fileUrl,
            trackIndex: trackIndexes[0],
            trackIndexes: trackIndexes.length > 1 ? trackIndexes : null,
            trackHands: trackIndexes.length > 1 && part.hands ? part.hands : null,
            instrumentType: part.type,
            trackName: names[index],
            presets: this.partPresets(part, score, measureStarts),
            useLoadedScore: true,
          });
          // Keyboards have no strings; alphaTab reports a made-up guitar tuning.
          if (!isStringInstrumentType(part.type)) projectStore.getInstruments()[instrumentIndex].tuning = [];
        }
      } catch (error) {
        console.error("Instrument import failed:", error);
        alert(this.$t("importPart.errors.importFailed", { error: error?.message || error }));
      } finally {
        if (fileUrl) {
          URL.revokeObjectURL(fileUrl);
        }
        scoreService.clear();
        this.$emit("loading", false);
      }
      const added = projectStore.getInstruments().length - firstNew;
      if (added <= 0) return;
      // The project keeps one score file (may be GP, GP5, GPX, GP3, GP4 or MusicXML): the newest. Parts imported
      // from the file it replaces lose their track link (`scoreTracks`), so a sheet re-render finds their tracks by
      // the notes instead of reading the wrong tracks of the new file.
      if (projectStore.getScoreFile() !== scoreFile) {
        projectStore.getInstruments().slice(0, firstNew).forEach((instrument) => {
          instrument.scoreTracks = [];
        });
      }
      projectStore.setScoreFile(scoreFile, scoreFile.name);
      this.$emit("imported", { first: firstNew, count: added });
      askAboutFoundChords(chords);
    },
    updateFilteredXmlContent() {
      if (!this.originalXmlContent) {
        this.filteredXmlContent = null;
        return;
      }
      if (!this.hideDynamics) {
        this.filteredXmlContent = this.originalXmlContent;
        return;
      }
      this.filteredXmlContent = this.stripDynamicsBlocks(this.originalXmlContent);
    },
    stripDynamicsBlocks(xmlString) {
      if (!xmlString) {
        return xmlString;
      }
      // Remove every <dynamics>...</dynamics> block so the import ignores dynamic markings
      return xmlString.replace(/<dynamics[\s\S]*?<\/dynamics>/gi, "");
    },
  },
};
</script>

<style scoped>
.import-part__intro {
  margin: 0 0 14px;
  color: var(--lt-text-dim);
  line-height: 1.45;
}
.import-part__file {
  margin: 0 0 6px;
  font-size: 13px;
  color: var(--lt-text-faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.import-part__table {
  background: transparent;
}
.import-part__row td {
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}
.import-part__row :deep(.v-selection-control) {
  flex: none;
}
.import-part__track {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  cursor: pointer;
}
/* The part's instrument colour, as on its lane. */
.import-part__dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--part-color);
}
.import-part__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--lt-text);
}
.import-part__row.is-empty .import-part__name {
  color: var(--lt-text-faint);
}
.import-part__row.is-empty .import-part__track {
  cursor: default;
}
.import-part__note,
.import-part__type {
  flex: none;
  font-size: 13px;
  color: var(--lt-text-faint);
}
.import-part__select :deep(.v-field__input) {
  padding-top: 0;
  padding-bottom: 0;
  min-height: 32px;
  font-size: 13px;
  color: var(--lt-text-dim);
}
.import-part__heading {
  margin: 18px 0 4px;
  font-size: 16px;
  font-weight: 700;
}
.import-part__hint {
  margin: 0 0 4px;
  font-size: 14px;
  color: var(--lt-text-dim);
  overflow-wrap: anywhere;
}
.import-part__part {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 10px;
}
.import-part__part-title {
  color: var(--lt-text);
  overflow-wrap: anywhere;
}
.import-part__alert {
  margin: 6px 0;
}
</style>
