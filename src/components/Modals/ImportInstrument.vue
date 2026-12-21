<template>
  <!-- Notes file -> parts, several score tracks at once (docs/flows/import-notation.md) -->
  <v-dialog v-model="isVisible" max-width="720px" scrollable>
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
          <p class="import-part__intro">{{ $t("importPart.introTracks") }}</p>
          <div class="import-part__file">{{ musicXmlFile?.name }}</div>
          <div
              v-for="option in trackOptions"
              :key="option.value"
              class="import-part__row"
              :class="{ 'is-empty': !option.noteCount }"
              :style="{ '--part-color': partColor(option.type) }"
          >
            <v-checkbox-btn
                v-model="option.selected"
                :disabled="!option.noteCount"
                :aria-label="trackTitle(option)"
            ></v-checkbox-btn>
            <span class="import-part__dot"></span>
            <!-- Score track names are the author's data; only the fallback is translated. -->
            <span class="import-part__name" :title="trackTitle(option)" @click="toggleTrack(option)">{{ trackTitle(option) }}</span>
            <span v-if="!option.noteCount" class="import-part__note">{{ $t("importPart.noNotes") }}</span>
            <span v-else-if="option.imported" class="import-part__note">{{ $t("importPart.alreadyPart") }}</span>
            <span v-else-if="option.bothHands" class="import-part__note">{{ $t("importPart.bothHands") }}</span>
            <!-- The guess can be wrong; drums (unpitched notes) are always drums. -->
            <span v-if="option.isPercussion" class="import-part__type">{{ typeName(option.type) }}</span>
            <v-select
                v-else
                v-model="option.type"
                :items="trackTypeItems(option)"
                :aria-label="$t('importPart.type')"
                density="compact"
                variant="plain"
                hide-details
                class="import-part__type-select"
            ></v-select>
          </div>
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
        <v-btn v-if="step === 2" color="primary" variant="flat" @click="finishImport" :disabled="!selectedTracks.length">
          {{ $t("importPart.importCount", { count: selectedTracks.length }, selectedTracks.length) }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { ScoreLoaderService } from "@/services/ScoreLoaderService";
import { scoreService } from "@/services/ScoreService";
import { importTrackToProject } from "@/services/ScoreImportService";
import { applyImportChords, scoreToFile } from "@/services/chords/ProjectChordService";
import { askAboutFoundChords } from "@/services/chords/chordQuestion";
import { Tuning, applyMusicXmlTuning, musicXmlProgram } from "@/utils/tuning";
import { isPercussionTrack } from "@/services/drums/drumHits";
import { INSTRUMENT_TYPE, INSTRUMENT_TYPE_NAME, extendedStringCount, instrumentColor, isStringInstrumentType } from "@/constants/instrumentTypes";
import { groupHandTracks, isPlayableRole, scoreTrackRole, typeForRole } from "@/utils/scoreTracks";
import AdvancedSection from "@/components/AdvancedSection.vue";

const TYPE_KEY = {
  [INSTRUMENT_TYPE.PIANO]: "piano",
  [INSTRUMENT_TYPE.GUITAR]: "guitar",
  [INSTRUMENT_TYPE.BASS]: "bass",
  [INSTRUMENT_TYPE.DRUMS]: "drums",
};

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

/**
 * Import parts from a score file (Guitar Pro or MusicXML): every track listed with its type (src/utils/scoreTracks.js),
 * the playable ones with notes ticked, one part per ticked track, a piano's two hands as one (owner 2026-11-09, game
 * ADR 0084). The part's window no longer opens after the import: the song checklist's "Check the parts" opens it.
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
      /** { title, value, trackIndexes, tuning, isPercussion, noteCount, role, type, selected, imported, bothHands? } */
      trackOptions: [],
      hideDynamics: false,
      /** Number of the running parse: one that ends after the dialog closed or another file was picked changes nothing. */
      parseRun: 0,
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
        this.trackOptions = [];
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
    selectedTracks() {
      return this.trackOptions.filter((option) => option.selected && option.noteCount > 0);
    },
  },
  methods: {
    trackTypeItems(option) {
      return [INSTRUMENT_TYPE.GUITAR, INSTRUMENT_TYPE.BASS, INSTRUMENT_TYPE.PIANO].map((type) => {
        const count = extendedStringCount(type, option.tuning);
        const name = this.typeName(type);
        const title = count ? `${name} · ${this.$t("extendedRange.count", { count }, count)}` : name;
        return { title, value: type };
      });
    },
    cancel() {
      this.$emit("close");
    },
    /** Score tracks without a name are numbered here, so the number follows the language. */
    trackTitle(option) {
      return option.title || this.$t("importPart.trackFallback", { n: option.value + 1 });
    },
    typeName(type) {
      return TYPE_KEY[type] ? this.$t(`editPart.types.${TYPE_KEY[type]}`) : "";
    },
    partColor(type) {
      return instrumentColor(type);
    },
    toggleTrack(option) {
      if (option.noteCount) option.selected = !option.selected;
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
    /**
     * The list's first ticks: playable tracks with notes, not a part of this song already (the project's own score
     * file, parts that keep their track link).
     */
    finishOptions(options, file) {
      const sameScore = file === projectStore.getScoreFile();
      const importedTracks = new Set(
        sameScore ? projectStore.getInstruments().flatMap((instrument) => instrument.scoreTracks || []) : []
      );
      const tracks = options.map((option) => {
        const role = scoreTrackRole({ name: option.title, isPercussion: option.isPercussion, program: option.program, tuning: option.tuning });
        return { ...option, role, type: typeForRole(role) };
      });
      return groupHandTracks(tracks).map((option) => {
        const imported = option.trackIndexes.some((index) => importedTracks.has(index));
        return { ...option, imported, selected: option.noteCount > 0 && !imported && isPlayableRole(option.role) };
      });
    },
    async parseTracks(event, loadfile) {
      const run = ++this.parseRun;
      const isStale = () => run !== this.parseRun;
      const file = this.resolveSelectedFile(event, loadfile);
      if (!file) {
        this.trackOptions = [];
        this.originalXmlContent = null;
        this.filteredXmlContent = null;
        return;
      }
      this.trackOptions = [];

      const fileName = file.name.toLowerCase();
      const isMusicXml = fileName.endsWith('.xml') || fileName.endsWith('.musicxml');

      if (isMusicXml) {
        // For MusicXML use the legacy parsing path
        const reader = new FileReader();
        await new Promise((resolve) => {
          reader.onload = (e) => {
            if (isStale()) {
              resolve();
              return;
            }
            const parser = new DOMParser();
            this.originalXmlContent = e.target.result;
            this.updateFilteredXmlContent();

            const doc = parser.parseFromString(e.target.result, "application/xml");
            const scoreParts = doc.getElementsByTagName("score-part");

            const options = Array.from(scoreParts).map((scorePart, index) => {
              const partId = scorePart.getAttribute("id");
              const title = scorePart.getElementsByTagName("part-name")[0]?.textContent || null;

              // Find the corresponding <part> by ID and extract tuning using Tuning utility class
              let tuning = [];
              if (partId) {
                try {
                  const tuningDetector = new Tuning();
                  tuning = tuningDetector.detect(e.target.result, partId);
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
              return {
                title,
                value: index,
                tuning: isPercussion ? [] : tuning || [],
                isPercussion,
                noteCount,
                program: musicXmlProgram(scorePart),
              };
            });

            if (!options.length) {
              alert(this.$t("importPart.errors.wrongMusicXml"));
              this.musicXmlFile = null;
            } else {
              this.trackOptions = this.finishOptions(options, file);
            }
            resolve();
          };
          reader.onerror = () => {
            if (isStale()) {
              resolve();
              return;
            }
            alert(this.$t("importPart.errors.readMusicXmlFailed"));
            this.musicXmlFile = null;
            this.trackOptions = [];
            resolve();
          };
          reader.readAsText(file);
        });
      } else {
        // For other formats (GP, GP5, GPX, GP3, GP4) use AlphaTab
        const loader = new ScoreLoaderService();
        try {
          const arrayBuffer = await file.arrayBuffer();
          await loader.loadScore(arrayBuffer);
          if (isStale()) return;

          const score = loader.getScore();
          if (!score || !score.tracks) {
            throw new Error('Failed to load score');
          }

          const options = score.tracks.map((track, index) => {
            // Extract tuning from the track
            let tuning = [];
            if (track.staves && track.staves.length > 0 && track.staves[0].tuning) {
              const staffTuning = track.staves[0].tuning;
              // Convert to HIGH-to-LOW order
              for (let i = staffTuning.length - 1; i >= 0; i--) {
                tuning.push(staffTuning[i]);
              }
            }

            const isPercussion = isPercussionTrack(track);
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
          } else {
            this.trackOptions = this.finishOptions(options, file);
          }

        } catch (error) {
          if (isStale()) return;
          console.error('Error parsing score file:', error);
          alert(this.$t("importPart.errors.parseFailed", { error: error.message }));
          this.musicXmlFile = null;
          this.trackOptions = [];
        } finally {
          loader.clear();
        }
      }
      if (isStale()) return;
      // Dynamics marks (p, mf, f) mean nothing on a guitar or bass sheet: hidden by default when the file has one.
      this.hideDynamics = this.trackOptions.some((option) => option.type === INSTRUMENT_TYPE.GUITAR || option.type === INSTRUMENT_TYPE.BASS);
    },
    async toStep2() {
      if (!this.trackOptions.length && this.musicXmlFile) {
        await this.parseTracks(null, this.musicXmlFile);
      }
      if (this.trackOptions.length) {
        this.step = 2;
      }
    },
    /** Part names: the track's name, numbered when it repeats ("Guitar", "Guitar 2"). */
    partNames(tracks) {
      const used = new Set(projectStore.getInstruments().map((instrument) => String(instrument.name || "").toLowerCase()));
      return tracks.map((option) => {
        // Song data (shown in the game): the score's own name, else the type's English default.
        const base = String(option.title || "").trim() || INSTRUMENT_TYPE_NAME[option.type] || "Piano";
        let name = base;
        for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
        used.add(name.toLowerCase());
        return name;
      });
    },
    async finishImport() {
      const pickedFile = this.musicXmlFile;
      // The file the song keeps: the author's own, or the score with its repeats written out.
      let scoreFile = pickedFile;
      const firstNew = projectStore.getInstruments().length;
      // A part added from the song's own score counts the bars the way the parts already there do.
      const repeatsWrittenOut = !(firstNew && pickedFile === projectStore.getScoreFile());
      const tracks = this.selectedTracks.map((option) => ({
        trackIndexes: [...option.trackIndexes],
        type: option.type,
      }));
      const musicXmlTunings = this.isMusicXml
        ? this.trackOptions.filter((option) => isStringInstrumentType(option.type)).map((option) => [option.trackIndexes[0], option.tuning])
        : [];
      const names = this.partNames(this.selectedTracks);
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
        const score = scoreService.loader.getScore();
        musicXmlTunings.forEach(([trackIndex, tuning]) => applyMusicXmlTuning(score.tracks[trackIndex], tuning));
        // Repeats written out: the song's bars are the bars of this score, not of the file.
        if (scoreService.loader.playedBars) scoreFile = scoreToFile(score);
        chords = applyImportChords(
          score,
          tracks.map((track) => ({ trackIndexes: track.trackIndexes, type: track.type }))
        ).summary;
        for (const [index, track] of tracks.entries()) {
          this.$emit("progress", this.$t("importPart.progress", { index: index + 1, count: tracks.length, name: names[index] }));
          const { instrumentIndex } = await importTrackToProject({
            source: fileUrl,
            trackIndex: track.trackIndexes[0],
            trackIndexes: track.trackIndexes.length > 1 ? track.trackIndexes : null,
            instrumentType: track.type,
            trackName: names[index],
            useLoadedScore: true,
          });
          // Keyboards have no strings; alphaTab reports a made-up guitar tuning.
          if (!isStringInstrumentType(track.type)) projectStore.getInstruments()[instrumentIndex].tuning = [];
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
.import-part__row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}
.import-part__row :deep(.v-selection-control) {
  flex: none;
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
  cursor: pointer;
}
.import-part__row.is-empty .import-part__name {
  color: var(--lt-text-faint);
  cursor: default;
}
.import-part__note,
.import-part__type {
  flex: none;
  font-size: 13px;
  color: var(--lt-text-faint);
}
.import-part__type {
  min-width: 96px;
  padding-right: 8px;
  text-align: right;
}
.import-part__type-select {
  flex: 0 0 110px;
}
.import-part__type-select :deep(.v-field__input) {
  padding-top: 0;
  padding-bottom: 0;
  min-height: 32px;
  font-size: 13px;
  color: var(--lt-text-dim);
}
</style>
