<template>
  <v-dialog persistent v-model="isVisible" max-width="640px">
    <v-card>
      <v-card-title>{{ $t("importPsarc.title") }}</v-card-title>
      <v-card-text>
        <v-chip-group class="mb-3">
          <v-chip :color="step >= 1 ? 'primary' : undefined" size="small">{{ $t("importPsarc.stepFile") }}</v-chip>
          <v-chip :color="step >= 2 ? 'primary' : undefined" size="small">{{ $t("importPsarc.stepSong") }}</v-chip>
        </v-chip-group>
        <template v-if="step === 1">
          <v-file-input
            v-model="selectedFile"
            :label="$t('importPsarc.chooseFile')"
            accept=".psarc"
            prepend-icon=""
            prepend-inner-icon="mdi-file-music"
            show-size
            :disabled="loading"
            @update:model-value="onFileSelected"
          ></v-file-input>
          <v-file-input
            v-if="isTwoFilesMode"
            v-model="selectedSongsFile"
            :label="$t('importPsarc.chooseSongsFile')"
            accept=".psarc"
            prepend-icon=""
            prepend-inner-icon="mdi-file-music"
            show-size
            class="mt-2"
            :disabled="loading"
            @update:model-value="onSongsFileSelected"
          ></v-file-input>
          <v-alert v-if="error" type="error" density="compact" class="mt-2">
            {{ error }}
          </v-alert>
          <v-alert v-else-if="psarc && !isTwoFilesMode" type="success" density="compact" class="mt-2">
            {{ $t("importPsarc.loadedEntries", psarc.entries.length) }}
          </v-alert>
          <v-alert v-else-if="psarc && isTwoFilesMode && songsPsarc" type="success" density="compact" class="mt-2">
            {{ $t("importPsarc.twoFilesLoaded") }}
          </v-alert>
          <v-alert v-else-if="psarc && isTwoFilesMode && !songsPsarc" type="warning" density="compact" class="mt-2">
            {{ $t("importPsarc.twoFilesNeedSongs") }}
          </v-alert>
          <v-progress-linear v-if="loading" indeterminate class="mt-2"></v-progress-linear>
        </template>
        <template v-else-if="step === 2">
          <p class="text-body-2 text-medium-emphasis">{{ $t("importPsarc.selectSong") }}</p>
          <v-alert v-if="error" type="error" density="compact" class="mt-2">{{ error }}</v-alert>
          <p v-else-if="songList.length === 0 && !loading" class="text-body-2">{{ $t("importPsarc.noSongs") }}</p>
          <v-list v-else-if="songList.length" class="py-0">
            <v-list-item
              v-for="song in songList"
              :key="song.songKey"
              :active="selectedSongKey === song.songKey"
              @click="selectedSongKey = song.songKey"
              class="py-2"
            >
              <v-list-item-title>{{ song.displayName }}</v-list-item-title>
              <v-list-item-subtitle v-if="song.arrangements.length">
                {{ song.arrangements.join(', ') }}
              </v-list-item-subtitle>
            </v-list-item>
          </v-list>
          <v-checkbox
            v-if="stemSplitAvailable || stemSplitLocked"
            v-model="splitStems"
            @click.capture="onStemSplitClick"
            density="compact"
            hide-details
            class="mt-1"
            :disabled="loading"
          >
            <template #label>
              {{ $t("importPsarc.splitStems") }}
            </template>
          </v-checkbox>
          <v-checkbox
            v-if="(stemSplitAvailable || stemSplitLocked) && guitarPartCount >= 2"
            v-model="splitGuitars"
            @click.capture="onStemSplitClick"
            density="compact"
            hide-details
            class="mt-n2 ml-8"
            :disabled="loading || (!splitStems && !stemSplitLocked) || Boolean(stemMoves.guitar)"
          >
            <template #label>
              {{ $t("importPsarc.splitGuitars", { parts: guitarPartNames }) }}
            </template>
          </v-checkbox>
          <StemMoveOptions
            v-if="stemSplitAvailable"
            v-model="stemMoves"
            class="ml-8 mt-2"
            :disabled="loading || !splitStems"
          />
          <AdvancedSection>
            <v-checkbox
              v-model="cutSilence"
              :label="$t('importPsarc.cutSilence')"
              density="compact"
              hide-details
              :disabled="loading"
            ></v-checkbox>
            <v-text-field
              v-model.number="startBeatShift"
              type="number"
              :label="$t('importPsarc.startBeatShift')"
              density="compact"
              hide-details
              class="mt-3"
              :disabled="loading"
            ></v-text-field>
          </AdvancedSection>
          <v-progress-linear v-if="loading" indeterminate class="mt-2"></v-progress-linear>
        </template>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn v-if="step === 2" @click="step = 1">{{ $t("common.back") }}</v-btn>
        <v-btn @click="close">{{ $t("common.cancel") }}</v-btn>
        <v-btn
          v-if="step === 1"
          color="primary"
          :disabled="!canGoToStep2 || loading"
          @click="goToStep2"
        >
          {{ $t("common.next") }}
        </v-btn>
        <v-btn
          v-if="step === 2"
          color="primary"
          :disabled="!selectedSongKey || loading"
          @click="onConfirm"
        >
          {{ $t("importPsarc.import") }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { readPsarc, getSongsFromPsarc, getSongMetadata, getCoverDdsFromPsarc } from '@/psarc';
import { ddsToPngDataUrl } from '@/utils/ddsToPng';
import { isFullEdition } from '@/platform/edition';
import { isElectronStemSplitAvailable } from '@/platform/electronShell';
import { FULL_FEATURES, isFullFeatureLocked, requireFullVersion } from '@/platform/fullVersionGate';
import { guitarArrangementCount } from '@/stemEngine/guitarParts';
import AdvancedSection from '@/components/AdvancedSection.vue';
import StemMoveOptions from '@/components/StemMoveOptions.vue';
import { errorText } from '@/i18n/errors';

function defaultSplitStemsForPlatform() {
  return isFullEdition() && isElectronStemSplitAvailable();
}

export default {
  components: { AdvancedSection, StemMoveOptions },
  props: {
    visible: {
      type: Boolean,
      default: false,
    },
    initialFile: {
      type: File,
      default: null,
    },
  },
  data() {
    return {
      isVisible: this.visible,
      step: 1,
      selectedFile: null,
      loading: false,
      error: null,
      psarc: null,
      psarcRawBytes: null, // Store raw PSARC bytes for GP5 conversion
      isTwoFilesMode: false,
      selectedSongsFile: null,
      songsPsarc: null,
      songList: [],
      selectedSongKey: null,
      songMetadata: null,
      coverDataUrl: null,
      cutSilence: true,
      splitStems: defaultSplitStemsForPlatform(),
      splitGuitars: defaultSplitStemsForPlatform(),
      stemMoves: {},
      startBeatShift: 0,
    };
  },
  computed: {
    stemSplitAvailable() {
      return isFullEdition() && isElectronStemSplitAvailable();
    },
    /** Light edition: the checkbox is shown with a lock and never turns on. */
    stemSplitLocked() {
      return isFullFeatureLocked();
    },
    canGoToStep2() {
      if (!this.psarc) return false;
      if (!this.isTwoFilesMode) return true;
      return Boolean(this.songsPsarc);
    },
    selectedSong() {
      if (!this.selectedSongKey || !this.songList.length) return null;
      return this.songList.find((s) => s.songKey === this.selectedSongKey) || null;
    },
    /** Guitar arrangements of the selected song: "Split guitars by part" needs two or more. */
    guitarPartCount() {
      return guitarArrangementCount(this.selectedSong?.arrangements);
    },
    guitarPartNames() {
      return (this.selectedSong?.arrangements || []).filter((name) => guitarArrangementCount([name])).join(', ');
    },
  },
  watch: {
    visible(val) {
      this.isVisible = val;
      if (val && this.initialFile) {
        this.$nextTick(() => {
          this.selectedFile = this.initialFile;
          this.onFileSelected(this.initialFile);
        });
      }
      if (!val) {
        this.reset();
      }
    },
    isVisible(val) {
      if (!val) this.$emit('close');
    },
  },
  methods: {
    onStemSplitClick(e) {
      // Light edition: cancel the click so the checkbox never toggles, and show the dialog.
      if (!requireFullVersion(FULL_FEATURES.stemSplit)) e.preventDefault();
    },
    reset() {
      this.step = 1;
      this.selectedFile = null;
      this.loading = false;
      this.error = null;
      this.psarc = null;
      this.psarcRawBytes = null;
      this.isTwoFilesMode = false;
      this.selectedSongsFile = null;
      this.songsPsarc = null;
      this.songList = [];
      this.selectedSongKey = null;
      this.songMetadata = null;
      this.coverDataUrl = null;
      this.cutSilence = true;
      this.splitStems = defaultSplitStemsForPlatform();
      this.splitGuitars = defaultSplitStemsForPlatform();
      this.stemMoves = {};
      this.startBeatShift = 0;
    },
    async onFileSelected(files) {
      this.error = null;
      this.psarc = null;
      this.psarcRawBytes = null;
      this.isTwoFilesMode = false;
      this.selectedSongsFile = null;
      this.songsPsarc = null;
      const file = Array.isArray(files) ? files[0] : files;
      if (!file) return;
      this.loading = true;
      try {
        const buffer = await file.arrayBuffer();
        this.psarcRawBytes = buffer; // Store raw bytes for GP5 conversion
        const result = await readPsarc(buffer);
        this.psarc = result;
        const normalizedName = String(file.name || '').toLowerCase();
        this.isTwoFilesMode = normalizedName === 'rs1compatibilitydlc_p.psarc';
      } catch (e) {
        this.error = errorText(e, this.$t('importPsarc.errors.loadFile'));
      } finally {
        this.loading = false;
      }
    },
    async onSongsFileSelected(files) {
      this.error = null;
      this.songsPsarc = null;
      const file = Array.isArray(files) ? files[0] : files;
      if (!file) return;

      const normalizedName = String(file.name || '').toLowerCase();
      if (normalizedName !== 'songs.psarc') {
        this.error = this.$t('importPsarc.errors.secondFileName');
        return;
      }

      this.loading = true;
      try {
        const buffer = await file.arrayBuffer();
        const result = await readPsarc(buffer);
        this.songsPsarc = result;
      } catch (e) {
        this.error = errorText(e, this.$t('importPsarc.errors.loadSongsFile'));
      } finally {
        this.loading = false;
      }
    },
    async goToStep2() {
      if (!this.canGoToStep2) return;
      this.error = null;
      this.loading = true;
      try {
        this.songList = await getSongsFromPsarc(this.psarc);
        this.step = 2;
        if (this.songList.length === 1) {
          this.selectedSongKey = this.songList[0].songKey;
        }
      } catch (e) {
        this.error = errorText(e, this.$t('importPsarc.errors.readSongList'));
      } finally {
        this.loading = false;
      }
    },
    async onConfirm() {
      if (!this.psarc || !this.selectedSongKey) return;
      this.error = null;
      this.loading = true;
      try {
        // Load metadata and cover for the confirm event
        const [metadata, ddsBuf] = await Promise.all([
          getSongMetadata(this.psarc, this.selectedSongKey),
          getCoverDdsFromPsarc(this.psarc, this.selectedSongKey),
        ]);
        
        this.songMetadata = metadata || null;
        if (ddsBuf && ddsBuf.length > 0) {
          try {
            this.coverDataUrl = await ddsToPngDataUrl(ddsBuf);
          } catch (_) {
            this.coverDataUrl = null;
          }
        }
        
        this.$emit('confirm', {
          psarc: this.psarc,
          psarcRawBytes: this.psarcRawBytes, // Add raw bytes for GP5 conversion
          songKey: this.selectedSongKey,
          song: this.selectedSong,
          metadata: this.songMetadata,
          coverDataUrl: this.coverDataUrl,
          cutSilence: this.cutSilence,
          splitStems: this.stemSplitAvailable ? this.splitStems : false,
          splitGuitars: this.stemSplitAvailable && this.splitStems && this.guitarPartCount >= 2 ? this.splitGuitars : false,
          stemMoves: this.stemSplitAvailable && this.splitStems ? this.stemMoves : {},
          startBeatShift: Math.trunc(Number(this.startBeatShift) || 0),
          twoFilesMode: this.isTwoFilesMode,
          audioPsarc: this.isTwoFilesMode ? this.songsPsarc : null,
        });
        this.close();
      } catch (e) {
        this.error = errorText(e, this.$t('importPsarc.errors.loadSongData'));
      } finally {
        this.loading = false;
      }
    },
    close() {
      this.isVisible = false;
    },
  },
};
</script>
