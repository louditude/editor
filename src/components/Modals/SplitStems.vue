<template>
  <!--
    "Split" on the active audio lane (owner 2026-12-06): any track, two ways. By the stem model (the stems the track does
    not have give their sound to another one) or by the notes of the picked parts. See docs/architecture/stem-engine.md
  -->
  <v-dialog :model-value="visible" max-width="620px" @update:model-value="(open) => !open && $emit('close')">
    <v-card>
      <v-card-title>{{ $t("splitStems.title", { track: trackName }) }}</v-card-title>
      <v-card-text>
        <v-radio-group v-model="mode" hide-details class="split-track__modes">
          <v-radio value="stems">
            <template #label>
              <div>
                <div><strong>{{ $t("lanes.splitIntoStems") }}</strong></div>
                <div class="text-medium-emphasis">{{ $t("splitStems.modeStemsHint") }}</div>
              </div>
            </template>
          </v-radio>
          <v-radio value="notes" class="mt-2">
            <template #label>
              <div>
                <div><strong>{{ $t("lanes.splitByNotes") }}</strong></div>
                <div class="text-medium-emphasis">{{ $t("splitStems.modeNotesHint") }}</div>
              </div>
            </template>
          </v-radio>
        </v-radio-group>
        <v-divider class="my-4"></v-divider>

        <template v-if="mode === 'stems'">
          <p>{{ $t(wholeSong ? "splitStems.intro" : "splitStems.introTrack", { track: trackName }) }}</p>
          <StemMoveOptions v-model="stemMoves" class="mt-3" />
          <template v-if="wholeSong">
            <v-checkbox v-model="splitGuitars" :disabled="guitarParts.length < 2 || guitarGone" density="compact" hide-details class="mt-2">
              <template #label>
                <template v-if="guitarParts.length >= 2">
                  {{ $t("splitStems.splitGuitarsParts", { parts: guitarParts.map((part) => part.name).join(", ") }) }}
                </template>
                <template v-else>{{ $t("splitStems.splitGuitars") }}</template>
              </template>
            </v-checkbox>
            <p v-if="guitarParts.length < 2" class="text-caption text-medium-emphasis ml-8">
              {{ $t("splitStems.needsTwoGuitars", { action: $t("lanes.importPart") }) }}
            </p>
          </template>
          <p class="text-body-2 mt-3">{{ $t("splitStems.result", { tracks: stemTrackNames.join(", ") }) }}</p>
          <v-alert v-if="!stemsFit" type="warning" density="compact" class="mt-3">
            {{ $t("splitStems.noRoom", { max: maxTracks, count: tracksAfterStems }) }}
          </v-alert>
        </template>

        <template v-else>
          <p>{{ $t("splitByNotes.intro", { track: trackName }) }}</p>
          <template v-if="parts.length >= 2">
            <div class="split-track__parts mt-3">
              <!-- Part names are song data: shown as they are. -->
              <v-checkbox
                v-for="part in parts"
                :key="part.index"
                v-model="picked"
                :value="part.index"
                :label="partLabel(part)"
                density="compact"
                hide-details
              ></v-checkbox>
            </div>
            <p v-if="picked.length < 2" class="text-caption text-medium-emphasis mt-2">{{ $t("splitByNotes.pickTwo") }}</p>
            <p v-else class="text-body-2 mt-2">{{ $t("splitByNotes.result", { count: notesResultCount }, notesResultCount) }}</p>
          </template>
          <p v-else class="text-body-2 mt-3">{{ $t("splitByNotes.fewParts", { action: $t("lanes.importPart") }) }}</p>
          <v-alert v-if="room < 2" type="warning" density="compact" class="mt-3">
            {{ $t("splitByNotes.noRoom", { max: maxTracks }) }}
          </v-alert>
          <p class="text-body-2 mt-3">{{ $t("splitByNotes.links") }}</p>
          <p class="text-caption text-medium-emphasis mt-2">{{ $t("splitByNotes.how", { action: $t("lanes.splitIntoStems") }) }}</p>
          <p class="text-caption text-medium-emphasis mt-1">{{ $t("splitByNotes.rest") }}</p>
        </template>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="$emit('close')">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="primary" variant="flat" :disabled="!canStart" @click="start">{{ $t("splitStems.start") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { guitarPartsForSplit, partsForSplit } from "@/stemEngine/guitarParts";
import { MAX_GAME_AUDIO_TRACKS, STEM_AUDIO_ROLE_ORDER } from "@/constants/stemAudio";
import { INSTRUMENT_TYPE } from "@/constants/instrumentTypes";
import StemMoveOptions from "@/components/StemMoveOptions.vue";

/** INSTRUMENT_TYPE -> the instrument word under the part (instrumentTypes.*). */
const TYPE_KEYS = {
  [INSTRUMENT_TYPE.GUITAR]: "lanes.instrumentTypes.guitar",
  [INSTRUMENT_TYPE.BASS]: "lanes.instrumentTypes.bass",
  [INSTRUMENT_TYPE.PIANO]: "lanes.instrumentTypes.piano",
};

export default {
  components: { StemMoveOptions },
  props: {
    visible: { type: Boolean, default: false },
    audioIndex: { type: Number, default: -1 },
  },
  emits: ["close", "split", "split-notes"],
  data() {
    return {
      /** "stems": the stem model; "notes": the picked parts' notes (Split by notes). */
      mode: "stems",
      splitGuitars: true,
      stemMoves: {},
      picked: [],
    };
  },
  computed: {
    maxTracks() {
      return MAX_GAME_AUDIO_TRACKS;
    },
    trackName() {
      return projectStore.getAudios()[this.audioIndex]?.description || this.$t("splitStems.thisTrack");
    },
    /** The song's single track: the stems replace the mix and every part points at its stem (StemApplyService). */
    wholeSong() {
      return projectStore.getAudioCount() === 1;
    },
    guitarParts() {
      return this.visible && this.wholeSong ? guitarPartsForSplit(projectStore.getInstruments()) : [];
    },
    /** "No guitar": no Guitar stem to split by part. */
    guitarGone() {
      return Boolean(this.stemMoves.guitar);
    },
    /** The tracks the stem model leaves (stem names are track names: English, docs/architecture/localization.md). */
    stemTrackNames() {
      return STEM_AUDIO_ROLE_ORDER.filter((role) => !this.stemMoves[role.toLowerCase()]);
    },
    /** Audio tracks of the song once the stems replace this track (a guitar split stays within the room by itself). */
    tracksAfterStems() {
      return projectStore.getAudioCount() - 1 + this.stemTrackNames.length;
    },
    stemsFit() {
      return this.tracksAfterStems <= MAX_GAME_AUDIO_TRACKS;
    },
    parts() {
      return this.visible ? partsForSplit(projectStore.getInstruments()) : [];
    },
    /** New tracks the song can take in place of this one (the game plays at most MAX_GAME_AUDIO_TRACKS). */
    room() {
      return MAX_GAME_AUDIO_TRACKS - (projectStore.getAudioCount() - 1);
    },
    /** One track per picked part and one for the rest, as far as there is room (the sidecar shares out the rest). */
    notesResultCount() {
      return Math.max(2, Math.min(this.room, this.picked.length + 1));
    },
    canStart() {
      if (this.mode === "stems") return this.stemsFit;
      return this.picked.length >= 2 && this.room >= 2;
    },
  },
  watch: {
    visible(open) {
      if (!open) return;
      this.mode = "stems";
      this.splitGuitars = true;
      this.stemMoves = {};
      // The parts that play over this track are the ones most likely in it.
      const linked = this.parts.filter((part) =>
        (projectStore.getInstruments()[part.index]?.audioIds || []).map(Number).includes(this.audioIndex)
      );
      this.picked = linked.length >= 2 ? linked.map((part) => part.index) : [];
    },
  },
  methods: {
    partLabel(part) {
      const kind = TYPE_KEYS[part.type];
      return kind ? `${part.name} · ${this.$t(kind)}` : part.name;
    },
    start() {
      if (!this.canStart) return;
      // Read the parts before closing: the lists are only computed while the dialog is open.
      if (this.mode === "stems") {
        const splitGuitars = this.wholeSong && this.splitGuitars && this.guitarParts.length >= 2 && !this.guitarGone;
        this.$emit("split", { audioIndex: this.audioIndex, splitGuitars, stemMoves: { ...this.stemMoves } });
      } else {
        const parts = this.parts.filter((part) => this.picked.includes(part.index));
        this.$emit("split-notes", { audioIndex: this.audioIndex, parts, maxTracks: this.notesResultCount });
      }
      this.$emit("close");
    },
  },
};
</script>

<style scoped>
.split-track__parts {
  max-height: 260px;
  overflow-y: auto;
}
</style>
