<template>
  <v-dialog persistent v-model="isVisible" max-width="900px">
    <v-card>
      <v-card-title>{{ $t("importSongsterr.title") }}</v-card-title>
      <v-card-text>
        <v-chip-group class="mb-3">
          <v-chip :color="step >= 1 ? 'primary' : undefined" size="small">{{ $t("importSongsterr.stepLink") }}</v-chip>
          <v-chip :color="step >= 2 ? 'primary' : undefined" size="small">{{ $t("importSongsterr.stepParts") }}</v-chip>
        </v-chip-group>

        <!-- Step 1: link -->
        <template v-if="step === 1">
          <v-text-field
            v-model="url"
            :label="$t('importSongsterr.linkLabel')"
            placeholder="https://www.songsterr.com/a/wsa/queen-bohemian-rhapsody-tab-s270"
            prepend-inner-icon="mdi-link-variant"
            :disabled="loading"
            autofocus
            @keyup.enter="loadOverview"
          ></v-text-field>

          <v-alert v-if="tools && !tools.ffmpeg" type="warning" density="compact" class="mt-2">
            {{ $t("importSongsterr.ffmpegMissing") }}
            <template #append>
              <v-btn size="small" variant="tonal" :loading="installing" @click="installFfmpeg">{{ $t("importSongsterr.install") }}</v-btn>
            </template>
          </v-alert>
          <v-alert v-if="tools && !tools.ytDlp" type="warning" density="compact" class="mt-2">
            {{ $t("importSongsterr.ytDlpMissing") }}
            <template #append>
              <v-btn size="small" variant="tonal" :loading="installing" @click="installYtDlp">{{ $t("importSongsterr.install") }}</v-btn>
            </template>
          </v-alert>
        </template>

        <!-- Step 2: tracks -> parts -->
        <template v-else-if="step === 2 && overview">
          <div class="text-subtitle-1 mb-1">{{ overview.artist }} — {{ overview.title }}</div>
          <div class="text-caption text-medium-emphasis mb-3">
            {{ $t("importSongsterr.songIds", { songId: overview.songId, revision: overview.revisionId }) }}
          </div>

          <p class="text-body-2 text-medium-emphasis mb-2">
            {{ $t("importSongsterr.tracksHint") }}
          </p>

          <v-table density="compact" class="songsterr-tracks">
            <thead>
              <tr>
                <th style="width: 48px"></th>
                <th>{{ $t("importSongsterr.columnTrack") }}</th>
                <th style="width: 130px">{{ $t("importSongsterr.columnType") }}</th>
                <th style="width: 170px">{{ $t("importSongsterr.columnHand") }}</th>
                <th style="width: 100px">{{ $t("importSongsterr.columnPart") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.partId">
                <td>
                  <v-checkbox-btn
                    v-model="row.checked"
                    :disabled="loading"
                    density="compact"
                  ></v-checkbox-btn>
                </td>
                <td>
                  <span class="text-medium-emphasis mr-1">#{{ row.partId }}</span>
                  {{ row.role || row.instrument }}
                  <!-- Songsterr's own kind when the track is imported as another one ("Other" as Piano) -->
                  <span v-if="row.importAs !== row.kind" class="text-caption text-medium-emphasis ml-1">{{ $t("importSongsterr.sourceKind", { kind: kindLabel(row.kind) }) }}</span>
                </td>
                <td>
                  <!-- What the track becomes: any track with pitched notes can be a keys part (importKindsFor) -->
                  <v-select
                    v-if="row.importKinds.length > 1"
                    v-model="row.importAs"
                    :items="row.importKinds.map((kind) => ({ value: kind, title: trackKindLabel(row, kind) }))"
                    item-title="title"
                    item-value="value"
                    :disabled="!row.checked || loading"
                    density="compact"
                    variant="underlined"
                    hide-details
                  ></v-select>
                  <span v-else>{{ trackKindLabel(row, row.importAs) }}</span>
                </td>
                <td>
                  <!-- Keys only: which hand plays the track; "no hand" (the default) guesses nothing -->
                  <v-select
                    v-if="row.importAs === 'piano'"
                    v-model="row.handChoice"
                    :items="handItems"
                    item-title="title"
                    item-value="value"
                    :disabled="!row.checked || loading"
                    density="compact"
                    variant="underlined"
                    hide-details
                  ></v-select>
                </td>
                <td>
                  <v-select
                    v-model="row.part"
                    :items="partNumbers"
                    :disabled="!row.checked || loading"
                    density="compact"
                    variant="underlined"
                    hide-details
                  ></v-select>
                </td>
              </tr>
            </tbody>
          </v-table>

          <template v-if="comparing">
            <v-progress-linear indeterminate class="mt-2"></v-progress-linear>
            <div class="text-caption text-medium-emphasis mt-1">{{ $t("importSongsterr.comparing") }}</div>
          </template>
          <p v-else-if="comparisonFailed" class="text-caption text-medium-emphasis mt-2">{{ $t("importSongsterr.compareFailed") }}</p>

          <div v-if="suggestionRows.length" class="mt-4">
            <div class="text-subtitle-2">{{ $t("importSongsterr.suggestionsHeading") }}</div>
            <p class="text-caption text-medium-emphasis mb-1">{{ $t("importSongsterr.suggestionsHint") }}</p>
            <v-checkbox
              v-for="suggestion in suggestionRows"
              :key="suggestion.key"
              :model-value="suggestion.applied"
              :label="suggestion.label"
              density="compact"
              hide-details
              :disabled="loading"
              @update:model-value="toggleSuggestion(suggestion, $event)"
            ></v-checkbox>
          </div>

          <div class="mt-4">
            <div class="text-subtitle-2 mb-1">{{ $t("importSongsterr.partsHeading", { count: parts.length }) }}</div>
            <p v-if="!parts.length" class="text-body-2 text-medium-emphasis">{{ $t("importSongsterr.nothingSelected") }}</p>
            <div v-for="(part, index) in parts" :key="index" class="text-body-2">
              {{ index + 1 }}. {{ part.label }}
              <span class="text-medium-emphasis">
                · {{ kindLabel(part.kind) }}
                · {{ partSourceText(part) }}
              </span>
              <div v-if="handsText(part)" class="ml-4 text-caption text-medium-emphasis">{{ handsText(part) }}</div>
              <div v-if="part.oneHandOnly" class="ml-4 text-caption text-medium-emphasis">{{ $t("importSongsterr.handsIncomplete") }}</div>
              <div v-if="part.fromTab" class="ml-4 text-caption text-medium-emphasis">{{ $t("importSongsterr.keysFromTab", { action: $t("pianoPart.button") }) }}</div>
              <div v-if="part.plan" class="ml-4">
                <div class="text-caption text-medium-emphasis">{{ barsSummary(part) }}</div>
                <div v-if="!part.plan.conflicts.length" class="text-caption text-medium-emphasis">{{ $t("importSongsterr.noSharedBars") }}</div>
                <v-alert v-else type="warning" density="compact" class="mt-1">
                  <div>{{ $t("importSongsterr.sharedBars", { count: part.plan.conflictBars }, part.plan.conflictBars) }}</div>
                  <div v-if="part.losesMost" class="mt-1">{{ $t("importSongsterr.losesMost") }}</div>
                  <div class="bar-conflicts mt-1">
                    <div v-for="conflict in part.plan.conflicts" :key="conflict.startBar" class="bar-conflict">
                      <span>{{ conflictLabel(conflict) }}</span>
                      <v-select
                        :model-value="conflict.winner"
                        :items="conflictItems(conflict)"
                        item-title="title"
                        item-value="value"
                        density="compact"
                        variant="underlined"
                        hide-details
                        :disabled="loading"
                        @update:model-value="chooseWinner(part, conflict, $event)"
                      ></v-select>
                    </div>
                  </div>
                </v-alert>
              </div>
            </div>
          </div>

          <v-select
            v-model="videoId"
            :items="clipItems"
            item-title="title"
            item-value="value"
            :label="audioSource === 'file' ? $t('importSongsterr.syncSource') : $t('importSongsterr.audioSyncSource')"
            density="compact"
            class="mt-4"
            :disabled="loading"
          ></v-select>

          <v-radio-group v-model="audioSource" inline density="compact" hide-details :disabled="loading">
            <v-radio :label="$t('importSongsterr.audioFromYoutube')" value="youtube" class="mr-4"></v-radio>
            <v-radio :label="$t('importSongsterr.audioFromFile')" value="file"></v-radio>
          </v-radio-group>

          <!-- One file (the mix) or the song's tracks, dropped or chosen, in the order they become audio tracks -->
          <template v-if="audioSource === 'file'">
            <p class="text-caption text-medium-emphasis mt-2 mb-2">
              {{ $t("importSongsterr.audioFileHint", { max: maxAudioTracks }) }}
            </p>
            <AudioFileList v-model:rows="audioRows" multiple :max-tracks="maxAudioTracks" :disabled="loading" />
          </template>

          <AdvancedSection v-else>
            <v-select
              v-model="cookiesFromBrowser"
              :items="cookieItems"
              item-title="title"
              item-value="value"
              :label="$t('importSongsterr.cookies')"
              density="compact"
              class="mt-2"
              :hint="$t('importSongsterr.cookiesHint')"
              persistent-hint
              :disabled="loading"
            ></v-select>
          </AdvancedSection>

          <v-checkbox
            v-if="showStemSplitOption"
            v-model="splitStems"
            :label="$t('importSongsterr.splitStems')"
            density="compact"
            hide-details
            :disabled="loading"
          ></v-checkbox>
          <v-checkbox
            v-if="showStemSplitOption && guitarParts.length >= 2"
            v-model="splitGuitars"
            :label="$t('importSongsterr.splitGuitars', { parts: guitarParts.map((part) => part.label).join(', ') })"
            density="compact"
            hide-details
            class="mt-n2 ml-8"
            :disabled="loading || !splitStems || Boolean(stemMoves.guitar)"
          ></v-checkbox>
          <StemMoveOptions
            v-if="showStemSplitOption"
            v-model="stemMoves"
            class="ml-8 mt-2"
            :disabled="loading || !splitStems"
          />
        </template>

        <v-alert v-if="error" type="error" density="compact" class="mt-3">{{ error }}</v-alert>
        <v-alert v-if="partsError && step === 2" type="warning" density="compact" class="mt-3">{{ partsError }}</v-alert>

        <template v-if="loading">
          <v-progress-linear indeterminate class="mt-3"></v-progress-linear>
          <div v-if="progress" class="text-caption text-medium-emphasis mt-1">{{ progress }}</div>
        </template>
      </v-card-text>

      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn v-if="step === 2" :disabled="loading" @click="step = 1">{{ $t("common.back") }}</v-btn>
        <!-- While preparing, Cancel stops the download / conversion (it stayed locked until they gave up). -->
        <v-btn @click="loading ? cancelPrepare() : close()">{{ $t("common.cancel") }}</v-btn>
        <v-btn
          v-if="step === 1"
          color="primary"
          :disabled="!url.trim() || loading"
          @click="loadOverview"
        >
          {{ $t("common.next") }}
        </v-btn>
        <v-btn
          v-if="step === 2"
          color="primary"
          :disabled="!canImport || loading"
          @click="onConfirm"
        >
          {{ $t("importSongsterr.import") }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { getSongsterrBridge, isElectronStemSplitAvailable } from '@/platform/electronShell';
import { INSTRUMENT_TYPE, extendedStringCount } from '@/constants/instrumentTypes';
import AdvancedSection from '@/components/AdvancedSection.vue';
import StemMoveOptions from '@/components/StemMoveOptions.vue';
import AudioFileList from '@/components/AudioFileList.vue';
import { MAX_GAME_AUDIO_TRACKS } from '@/constants/stemAudio';
import { audioRowsReady } from '@/utils/audioFileRows';
import { errorText, resultError } from '@/i18n/errors';
import { markRaw } from 'vue';
import { losesMost, mergesByBars, planBarMerge, suggestBarMerges, tracksFit } from '@/songsterr/barMerge';

/** Manifest instrument codes, shared by the editor and the game (src/constants/instrumentTypes.js). */
const TYPE_BY_KIND = {
  piano: INSTRUMENT_TYPE.PIANO,
  guitar: INSTRUMENT_TYPE.GUITAR,
  bass: INSTRUMENT_TYPE.BASS,
  drums: INSTRUMENT_TYPE.DRUMS,
};

/** The Hand column's choices as note hands (src/services/pianoPart/hands.js); "none" picks no hand. */
const HAND_CODE = { right: 'R', left: 'L' };

/** Track kinds with a label (importSongsterr.kinds.*); shown only, the part keeps Songsterr's own name. */
const KNOWN_KINDS = ['guitar', 'bass', 'piano', 'drums', 'vocals', 'other'];

/** Songsterr clip features with a label (importSongsterr.clipFeatures.*). */
const KNOWN_FEATURES = ['official', 'alternative', 'backing', 'solo', 'playthrough'];

/** yt-dlp --cookies-from-browser values; Firefox first (Chromium cookies on Windows often fail to decrypt). */
const COOKIE_ITEMS = [
  { value: '', title: '' },
  { value: 'firefox', title: 'Firefox' },
  { value: 'chrome', title: 'Chrome' },
  { value: 'edge', title: 'Edge' },
  { value: 'brave', title: 'Brave' },
  { value: 'opera', title: 'Opera' },
  { value: 'vivaldi', title: 'Vivaldi' },
  { value: 'chromium', title: 'Chromium' },
  { value: 'safari', title: 'Safari' },
];

const COOKIES_STORAGE_KEY = 'songsterrImport.cookiesFromBrowser';

function loadCookiesChoice() {
  try {
    const value = window.localStorage.getItem(COOKIES_STORAGE_KEY) || '';
    return COOKIE_ITEMS.some((item) => item.value === value) ? value : '';
  } catch {
    return '';
  }
}

function saveCookiesChoice(value) {
  try {
    window.localStorage.setItem(COOKIES_STORAGE_KEY, value || '');
  } catch {
    // Storage blocked: the choice is simply not remembered.
  }
}

/** Original first, then re-uploads; backing/solo are different performances. */
const FEATURE_RANK = { official: 0, alternative: 1, backing: 2, solo: 3, playthrough: 4 };

export default {
  components: { AdvancedSection, StemMoveOptions, AudioFileList },
  props: {
    visible: {
      type: Boolean,
      default: false,
    },
  },
  emits: ['close', 'confirm'],
  data() {
    return {
      isVisible: this.visible,
      step: 1,
      url: '',
      loading: false,
      installing: false,
      error: null,
      progress: '',
      tools: null,
      overview: null,
      rows: [],
      /** The song's guitars and basses bar by bar (barMerge.js compareEntries), not reactive: read many times. */
      comparison: null,
      comparing: false,
      comparisonFailed: false,
      /** Part key (its partIds joined) -> conflict `startBar` -> the partId that plays it. */
      barChoices: {},
      videoId: null,
      splitStems: isElectronStemSplitAvailable(),
      splitGuitars: isElectronStemSplitAvailable(),
      stemMoves: {},
      audioSource: 'youtube',
      /** "Use my audio files": AudioFileList's rows ({ id, file, name, autoName, seconds }), in track order. */
      audioRows: [],
      cookiesFromBrowser: loadCookiesChoice(),
      unsubscribeProgress: null,
    };
  },
  computed: {
    /** Browser names are brands; only "None" is translated. */
    cookieItems() {
      return COOKIE_ITEMS.map((item) => (item.value ? item : { ...item, title: this.$t('importSongsterr.cookiesNone') }));
    },
    maxAudioTracks() {
      return MAX_GAME_AUDIO_TRACKS;
    },
    /** Own audio as several tracks: they are the stems already, nothing to split. */
    ownTracks() {
      return this.audioSource === 'file' && this.audioRows.length > 1;
    },
    showStemSplitOption() {
      return isElectronStemSplitAvailable() && !this.ownTracks;
    },
    /** Guitar parts being imported: "Split guitars by part" needs two or more. */
    guitarParts() {
      return this.parts.filter((part) => part.type === INSTRUMENT_TYPE.GUITAR);
    },
    partNumbers() {
      const count = Math.max(1, this.rows.length);
      return Array.from({ length: count }, (_, index) => index + 1);
    },
    /** The Hand column of a keys track: "no hand" first, the default (owner 2026-11-12). */
    handItems() {
      return [
        { value: 'none', title: this.$t('importSongsterr.handNone') },
        { value: 'right', title: this.$t('importSongsterr.handRight') },
        { value: 'left', title: this.$t('importSongsterr.handLeft') },
      ];
    },
    comparisonById() {
      return new Map((this.comparison || []).map((track) => [track.partId, track]));
    },
    /** Merges the comparison suggests, whether applied or not. */
    suggestionRows() {
      if (!this.comparison?.length) return [];
      const rowById = new Map(this.rows.map((row) => [row.partId, row]));
      // A guitar or bass imported as keys is merged note by note, never by bars: no suggestion holds it.
      const asItself = (row) => row && row.importAs === row.kind;
      return suggestBarMerges(this.comparison, this.preferredTracks())
        .filter((suggestion) => suggestion.partIds.every((partId) => asItself(rowById.get(partId))))
        .map((suggestion) => {
          const rows = suggestion.partIds.map((partId) => rowById.get(partId));
          return {
            key: suggestion.partIds.join('+'),
            partIds: suggestion.partIds,
            label: rows.map((row) => this.trackLabel(row)).join(' + '),
            applied: rows.every((row) => row.checked && row.part === rows[0].part),
          };
        });
    },
    /** Checked rows grouped by part number, in part-number order. */
    parts() {
      const byPart = new Map();
      for (const row of this.rows) {
        if (!row.checked) continue;
        if (!byPart.has(row.part)) byPart.set(row.part, []);
        byPart.get(row.part).push(row);
      }

      return [...byPart.keys()]
        .sort((a, b) => a - b)
        .map((number) => {
          // Right hand on top, like a grand staff (the hand picked in the Hand column).
          const members = byPart
            .get(number)
            .slice()
            .sort((a, b) => (a.handChoice === 'right' ? -1 : 0) - (b.handChoice === 'right' ? -1 : 0));
          const kinds = [...new Set(members.map((member) => member.importAs))];
          const byBars = members.length > 1 && kinds.length === 1 && mergesByBars(kinds[0]);
          // By bars the track that plays most leads: it names the part and wins the bars they share.
          if (byBars) members.sort((a, b) => this.playedBars(b.partId) - this.playedBars(a.partId));
          const head = members[0];
          const label =
            members.length > 1
              ? head.base || head.role || head.instrument
              : head.role || head.instrument;

          const partIds = members.map((member) => member.partId);
          const key = partIds.join('+');
          const facts = members.map((member) => this.comparisonById.get(member.partId) ?? { ...member, capo: 0 });
          const misfit = byBars && facts.some((track) => !tracksFit(facts[0], track));
          const compared = byBars && !misfit && members.every((member) => this.comparisonById.has(member.partId));
          const plan = compared ? planBarMerge(facts, this.barChoices[key]) : null;

          const keys = head.importAs === 'piano';
          // Keys made of several tracks: the hand of each ("R" / "L" / null), same order as partIds.
          const hands = keys ? members.map((member) => HAND_CODE[member.handChoice] ?? null) : null;
          const handCount = hands ? new Set(hands.filter(Boolean)).size : 0;

          return {
            number,
            label,
            kind: head.importAs,
            kinds,
            type: TYPE_BY_KIND[head.importAs],
            partIds,
            key,
            byBars,
            misfit,
            plan,
            losesMost: Boolean(plan && losesMost(plan)),
            hands,
            // Hands come out only with both (finalizeHands): one hand picked, for one track or several, gives none.
            oneHandOnly: keys && handCount === 1,
            // A guitar or bass tab played on the keys keeps its notes as written (bends, harmonics, dead notes).
            fromTab: keys && members.some((member) => member.kind === 'guitar' || member.kind === 'bass'),
          };
        });
    },
    partsError() {
      const mixed = this.parts.find((part) => part.kinds.length > 1);
      if (mixed) {
        // "Guitar and Bass" in the editor's language.
        const kinds = new Intl.ListFormat(this.$i18n.locale, { type: 'conjunction' }).format(
          mixed.kinds.map((kind) => this.kindLabel(kind))
        );
        return this.$t('importSongsterr.mixedKinds', { part: mixed.number, kinds });
      }
      const misfit = this.parts.find((part) => part.misfit);
      if (misfit) {
        const tracks = misfit.partIds.map((id) => `#${id}`).join(', ');
        return this.$t('importSongsterr.tracksDoNotFit', { part: misfit.number, tracks });
      }
      return null;
    },
    clipItems() {
      const clips = (this.overview?.clips || [])
        .slice()
        .sort((a, b) => (FEATURE_RANK[a.feature] ?? 9) - (FEATURE_RANK[b.feature] ?? 9));
      return clips.map((clip) => ({
        value: clip.videoId,
        title: this.$t(
          'importSongsterr.clipItem',
          {
            feature: KNOWN_FEATURES.includes(clip.feature) ? this.$t(`importSongsterr.clipFeatures.${clip.feature}`) : clip.feature,
            count: clip.barCount,
            video: clip.videoId,
          },
          clip.barCount
        ),
      }));
    },
    canImport() {
      if (this.audioSource === 'file' && !audioRowsReady(this.audioRows, { multiple: true, maxTracks: this.maxAudioTracks })) return false;
      return this.parts.length > 0 && !this.partsError && Boolean(this.videoId);
    },
  },
  watch: {
    visible(val) {
      this.isVisible = val;
      if (val) {
        this.checkTools();
      } else {
        this.reset();
      }
    },
    isVisible(val) {
      if (!val) this.$emit('close');
    },
  },
  mounted() {
    if (this.visible) this.checkTools();
  },
  beforeUnmount() {
    this.stopProgress();
  },
  methods: {
    kindLabel(kind) {
      return KNOWN_KINDS.includes(kind) ? this.$t(`importSongsterr.kinds.${kind}`) : kind;
    },
    trackKindLabel(row, kind) {
      const name = this.kindLabel(kind);
      const count = extendedStringCount(TYPE_BY_KIND[kind], row.tuning);
      return count ? `${name} · ${this.$t("extendedRange.count", { count }, count)}` : name;
    },
    trackLabel(row) {
      return `#${row.partId} ${row.role || row.instrument}`;
    },
    /** Songsterr's most played guitar and bass: they lead the suggestions, and theirs are applied at once. */
    preferredTracks() {
      return [this.overview?.popular?.guitar, this.overview?.popular?.bass].filter((value) => Number.isInteger(value));
    },
    playedBars(partId) {
      return this.comparisonById.get(partId)?.bars.filter((bar) => bar.played).length ?? 0;
    },
    /** "Right hand: #10 · Left hand: #8" for a keys part of several tracks with hands picked. */
    handsText(part) {
      if (!part.hands || part.partIds.length < 2 || !part.hands.some(Boolean)) return '';
      const of = (code) => part.partIds.filter((_, index) => part.hands[index] === code).map((id) => `#${id}`).join(', ');
      return [
        of('R') && this.$t('importSongsterr.handsRight', { tracks: of('R') }),
        of('L') && this.$t('importSongsterr.handsLeft', { tracks: of('L') }),
      ].filter(Boolean).join(' · ');
    },
    partSourceText(part) {
      if (part.partIds.length === 1) return this.$t('importSongsterr.singleTrack', { track: part.partIds[0] });
      const tracks = part.partIds.map((id) => `#${id}`).join(' + ');
      return this.$t(part.byBars ? 'importSongsterr.mergedByBars' : 'importSongsterr.mergedTracks', { tracks });
    },
    barsSummary(part) {
      return part.partIds
        .map((partId) => this.$t('importSongsterr.trackKeepsBars', { track: `#${partId}`, ...part.plan.stats[partId] }))
        .join(' · ');
    },
    conflictLabel(conflict) {
      const from = conflict.startBar + 1;
      const to = conflict.endBar + 1;
      const range = from === to ? this.$t('importSongsterr.barOne', { bar: from }) : this.$t('importSongsterr.barRange', { from, to });
      return conflict.section ? `${range} · ${conflict.section}` : range;
    },
    conflictItems(conflict) {
      return conflict.partIds.map((partId) => ({
        value: partId,
        title: this.trackLabel(this.rows.find((row) => row.partId === partId)),
      }));
    },
    chooseWinner(part, conflict, partId) {
      this.barChoices = {
        ...this.barChoices,
        [part.key]: { ...this.barChoices[part.key], [conflict.startBar]: partId },
      };
    },
    /** Ticks the tracks of a suggestion into one part, or back to their own. */
    toggleSuggestion(suggestion, applied) {
      const rows = suggestion.partIds.map((partId) => this.rows.find((row) => row.partId === partId));
      rows.forEach((row, index) => {
        if (applied) {
          row.checked = true;
          row.part = rows[0].part;
        } else {
          row.part = row.ownPart;
          if (index > 0) row.checked = false;
        }
      });
    },
    /** Compares the tracks in the background: step 2 is usable meanwhile (an import without it merges the same way). */
    async compareTracks() {
      const { songId } = this.overview;
      this.comparison = null;
      this.comparisonFailed = false;
      this.barChoices = {};
      const compare = this.bridge().compareTracks;
      if (!compare) return;

      this.comparing = true;
      try {
        const result = await compare(songId);
        if (this.overview?.songId !== songId || result?.cancelled) return;
        if (!result?.ok) throw resultError(result, this.$t('importSongsterr.readFailed'));
        this.comparison = markRaw(result.tracks);
        this.applyPreferredSuggestions();
      } catch (error) {
        if (this.overview?.songId === songId) this.comparisonFailed = true;
        console.warn('[songsterr] tracks not compared:', error);
      } finally {
        if (this.overview?.songId === songId) this.comparing = false;
      }
    },
    /** Preselects the merges of the main guitar and bass, unless the author has already changed the table. */
    applyPreferredSuggestions() {
      if (this.rows.some((row) => row.checked !== row.ownChecked || row.part !== row.ownPart)) return;
      const preferred = this.preferredTracks();
      this.suggestionRows
        .filter((suggestion) => suggestion.partIds.some((partId) => preferred.includes(partId)))
        .forEach((suggestion) => this.toggleSuggestion(suggestion, true));
    },
    bridge() {
      const bridge = getSongsterrBridge();
      if (!bridge) throw new Error(this.$t('importSongsterr.desktopOnly'));
      return bridge;
    },
    startProgress() {
      this.stopProgress();
      this.progress = '';
      this.unsubscribeProgress = this.bridge().onProgress((message) => {
        // Already in the editor's language: the main process words it (electron/songsterr-ipc.cjs).
        if (message) this.progress = message;
      });
    },
    stopProgress() {
      if (this.unsubscribeProgress) {
        this.unsubscribeProgress();
        this.unsubscribeProgress = null;
      }
    },
    async checkTools() {
      try {
        const result = await this.bridge().tools();
        this.tools = result?.ok ? result : null;
      } catch (error) {
        this.error = errorText(error);
      }
    },
    async installYtDlp() {
      this.installing = true;
      this.error = null;
      try {
        const result = await this.bridge().installYtDlp();
        if (!result?.ok) throw resultError(result, this.$t('importSongsterr.ytDlpInstallFailed'));
        await this.checkTools();
      } catch (error) {
        this.error = errorText(error);
      } finally {
        this.installing = false;
      }
    },
    async installFfmpeg() {
      this.installing = true;
      this.error = null;
      try {
        const result = await this.bridge().installFfmpeg();
        if (!result?.ok) throw resultError(result, this.$t('importSongsterr.ffmpegInstallFailed'));
        await this.checkTools();
      } catch (error) {
        this.error = errorText(error);
      } finally {
        this.installing = false;
      }
    },
    async loadOverview() {
      if (!this.url.trim() || this.loading) return;
      this.loading = true;
      this.error = null;
      try {
        const result = await this.bridge().overview(this.url.trim());
        if (!result?.ok) throw resultError(result, this.$t('importSongsterr.readFailed'));
        this.overview = result.overview;
        this.rows = this.buildRows(result.overview);
        this.videoId = this.clipItems[0]?.value ?? null;
        if (!this.overview.clips?.length) {
          this.error = this.$t('importSongsterr.noClip');
        }
        this.step = 2;
        this.compareTracks();
      } catch (error) {
        this.error = errorText(error);
      } finally {
        this.loading = false;
      }
    },
    /**
     * One row per Songsterr track. Part numbers follow the suggested grouping
     * (split piano hands share a number); only Songsterr's most-played guitar
     * and bass are ticked by default, and the merges found for them (applyPreferredSuggestions).
     */
    buildRows(overview) {
      const partByTrack = new Map();
      (overview.groups || []).forEach((group, index) => {
        group.partIds.forEach((partId) => partByTrack.set(partId, index + 1));
      });

      const preselected = new Set(
        [overview.popular?.guitar, overview.popular?.bass].filter((value) => Number.isInteger(value))
      );

      // A track outside the suggested parts (a synth, a vocal melody) gets a part of its own: ticked later, it must
      // not join part 1.
      let nextPart = (overview.groups || []).length + 1;
      return (overview.tracks || []).map((track) => {
        const checked = track.supported && preselected.has(track.partId);
        const part = partByTrack.get(track.partId) ?? nextPart++;
        const importKinds = track.importKinds?.length ? track.importKinds : [track.kind];
        return {
          ...track,
          importKinds,
          importAs: track.importAs || importKinds[0],
          // A hand only where the track's name says it ("Piano LH"); else "no hand" (owner 2026-11-12)
          handChoice: track.hand || 'none',
          checked,
          part,
          ownChecked: checked,
          ownPart: part,
        };
      });
    },
    async onConfirm() {
      if (!this.canImport || this.loading) return;
      if (this.audioSource === 'youtube') saveCookiesChoice(this.cookiesFromBrowser);
      this.loading = true;
      this.error = null;
      this.startProgress();

      const parts = this.parts.map(({ label, kind, type, partIds, byBars, hands }) => ({
        label,
        kind,
        type,
        // Merged by bars they come back as one track, under the head's id.
        partIds: byBars ? partIds.slice(0, 1) : partIds,
        // A plain array (IPC and the import read it): the picked hand per track of a keys part.
        ...(hands ? { hands: [...hands] } : {}),
      }));
      const partIds = [...new Set(this.parts.flatMap((part) => part.partIds))];
      // A plain copy of the choices: Electron cannot send Vue's reactive objects.
      const barMerges = this.parts
        .filter((part) => part.byBars)
        .map((part) => ({ partIds: part.partIds, choices: { ...this.barChoices[part.key] } }));

      try {
        const prepared = await this.bridge().prepare({
          songId: this.overview.songId,
          partIds,
          barMerges,
          videoId: this.videoId,
          // Own files stay here: the import adds them as they are (main reads no path of the renderer's).
          audio:
            this.audioSource === 'file'
              ? { source: 'file' }
              : { source: 'youtube', cookiesFromBrowser: this.cookiesFromBrowser || undefined },
        });
        if (prepared?.cancelled) return;
        if (!prepared?.ok) throw resultError(prepared, this.$t('importSongsterr.importFailed'));

        this.$emit('confirm', {
          prepared,
          parts,
          // One file is the "Full song"; several keep their names and the order of the list.
          audioFiles:
            this.audioSource === 'file'
              ? this.audioRows.map((row) => ({ file: row.file, name: this.audioRows.length > 1 ? row.name.trim() : '' }))
              : null,
          splitStems: this.showStemSplitOption && this.splitStems,
          splitGuitars: this.showStemSplitOption && this.splitStems && this.guitarParts.length >= 2 && this.splitGuitars,
          stemMoves: this.showStemSplitOption && this.splitStems ? this.stemMoves : {},
        });
      } catch (error) {
        this.error = errorText(error);
      } finally {
        this.stopProgress();
        this.loading = false;
      }
    },
    close() {
      this.isVisible = false;
    },
    async cancelPrepare() {
      this.progress = this.$t('importSongsterr.cancelling');
      await this.bridge().cancelPrepare?.();
    },
    reset() {
      this.stopProgress();
      if (this.comparing) getSongsterrBridge()?.cancelPrepare?.();
      this.step = 1;
      this.loading = false;
      this.error = null;
      this.progress = '';
      this.overview = null;
      this.rows = [];
      this.comparison = null;
      this.comparing = false;
      this.comparisonFailed = false;
      this.barChoices = {};
      this.videoId = null;
      this.splitStems = isElectronStemSplitAvailable();
      this.splitGuitars = isElectronStemSplitAvailable();
      this.stemMoves = {};
      this.audioSource = 'youtube';
      this.audioRows = [];
      this.cookiesFromBrowser = loadCookiesChoice();
    },
  },
};
</script>

<style scoped>
.songsterr-tracks td {
  vertical-align: middle;
}

.bar-conflicts {
  max-height: 220px;
  overflow-y: auto;
}

.bar-conflict {
  display: flex;
  align-items: center;
  gap: 12px;
}

.bar-conflict > span {
  flex: 1;
}

.bar-conflict > .v-select {
  flex: 0 0 240px;
}
</style>
