<template>
  <!-- Song checklist, separate tracks: which part plays over which track (docs/flows/new-song.md) -->
  <v-dialog :model-value="visible" max-width="680px" scrollable @update:model-value="(open) => !open && $emit('close')">
    <v-card class="part-tracks">
      <v-card-title>{{ $t("partTracks.title") }}</v-card-title>
      <v-card-text>
        <p class="part-tracks__intro">{{ $t("partTracks.intro") }}</p>
        <div class="part-tracks__head lt-caption">
          <span>{{ $t("partTracks.part") }}</span>
          <span>{{ $t("partTracks.tracks") }}</span>
        </div>
        <div v-for="row in rows" :key="row.index" class="part-tracks__row" :style="{ '--part-color': row.color }">
          <div class="part-tracks__part">
            <span class="part-tracks__dot"></span>
            <div class="part-tracks__names">
              <!-- The part's name is song data (shown in the game); only its type is translated. -->
              <div class="part-tracks__name" :title="row.name">{{ row.name }}</div>
              <div class="part-tracks__type">{{ row.typeName }}</div>
            </div>
          </div>
          <v-select
            v-model="row.audioIds"
            :items="trackItems"
            multiple
            chips
            closable-chips
            density="compact"
            variant="outlined"
            hide-details
            :placeholder="$t('partTracks.noTrack')"
            class="part-tracks__select"
          ></v-select>
        </div>
        <p v-if="unlinkedCount" class="part-tracks__note">{{ $t("partTracks.unlinkedNote", { count: unlinkedCount }, unlinkedCount) }}</p>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="$emit('close')">{{ $t("common.cancel") }}</v-btn>
        <v-btn color="primary" variant="flat" @click="save">{{ $t("partTracks.save") }}</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { instrumentColor, INSTRUMENT_TYPE } from "@/constants/instrumentTypes";
import { guessPartTracks } from "@/utils/partTracks";
import { refreshLinkedLoudnessCurves } from "@/services/PresetLoudnessService";

const TYPE_KEY = {
  [INSTRUMENT_TYPE.PIANO]: "piano",
  [INSTRUMENT_TYPE.GUITAR]: "guitar",
  [INSTRUMENT_TYPE.BASS]: "bass",
  [INSTRUMENT_TYPE.DRUMS]: "drums",
};

/**
 * Every part with the audio tracks it plays over (`audioIds`): the game turns those tracks down while the part
 * is played, so the player hears their own playing instead. Parts without tracks yet start from a guess by the
 * names (src/utils/partTracks.js). Saving marks every part as linked (`audioLinked`, the checklist step).
 */
export default {
  props: {
    visible: { type: Boolean, default: false },
  },
  emits: ["close"],
  data() {
    return { rows: [] };
  },
  computed: {
    trackItems() {
      return projectStore.getAudios().map((audio, index) => ({
        // Track names are the song's own data; only the fallback is translated.
        title: audio.description || this.$t("lanes.trackFallback", { n: index + 1 }),
        value: index,
      }));
    },
    unlinkedCount() {
      return this.rows.filter((row) => !row.audioIds.length).length;
    },
  },
  watch: {
    visible: {
      immediate: true,
      handler(open) {
        if (open) this.load();
      },
    },
  },
  methods: {
    load() {
      const instruments = projectStore.getInstruments();
      const guesses = guessPartTracks(instruments, projectStore.getAudios().map((audio) => audio.description));
      this.rows = instruments.map((instrument, index) => {
        const typeKey = TYPE_KEY[instrument.type];
        const current = (instrument.audioIds || []).filter((id) => id < projectStore.getAudioCount());
        return {
          index,
          instrument,
          name: instrument.name,
          typeName: typeKey ? this.$t(`editPart.types.${typeKey}`) : "",
          color: instrumentColor(instrument.type),
          // A part already linked keeps its tracks (also an empty choice); the others start from the guess.
          audioIds: instrument.audioLinked || current.length ? [...current] : [...guesses[index]],
        };
      });
    },
    save() {
      const instruments = projectStore.getInstruments();
      this.rows.forEach((row) => {
        // The part itself, not its index: the list may have changed while the dialog was open.
        if (!instruments.includes(row.instrument)) return;
        row.instrument.audioIds = [...new Set(row.audioIds)].sort((a, b) => a - b);
        row.instrument.audioLinked = true;
      });
      // Each part's loudness target follows its own tracks (game auto-leveling).
      refreshLinkedLoudnessCurves();
      this.$emit("close");
    },
  },
};
</script>

<style scoped>
.part-tracks__intro {
  margin: 0 0 16px;
  color: var(--lt-text-dim);
  line-height: 1.45;
}
.part-tracks__head,
.part-tracks__row {
  display: grid;
  grid-template-columns: minmax(140px, 200px) 1fr;
  gap: 12px;
  align-items: center;
}
.part-tracks__head {
  margin-bottom: 6px;
  color: var(--lt-text-faint);
}
.part-tracks__row {
  padding: 6px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}
.part-tracks__part {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
/* The part's instrument colour, as on its lane. */
.part-tracks__dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--part-color);
}
.part-tracks__names {
  min-width: 0;
}
.part-tracks__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--lt-text);
}
.part-tracks__type {
  font-size: 12px;
  color: var(--lt-text-faint);
}
.part-tracks__note {
  margin: 12px 0 0;
  font-size: 13px;
  color: var(--lt-text-faint);
}
</style>
