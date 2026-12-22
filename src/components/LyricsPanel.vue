<template>
  <aside class="lyrics lt-panel">
    <div class="lyrics__head">
      <div>
        <div class="lt-caption">{{ $t("lyrics.title") }}</div>
        <i18n-t v-if="track" :keypath="byWords ? 'lyrics.wordTimedCount' : 'lyrics.timedCount'" tag="div" class="lyrics__count" scope="global">
          <template #count><b class="lyrics__count-value">{{ doneCount }} / {{ lines.length }}</b></template>
        </i18n-t>
      </div>
      <div class="lyrics__head-buttons">
        <v-btn icon="mdi-undo" variant="text" size="small" :title="$t('lyrics.undo')" :disabled="!editor.undoCount" @click="undo"></v-btn>
        <v-menu>
          <template #activator="{ props }">
            <v-btn v-bind="props" size="small" variant="outlined" prepend-icon="mdi-import" :loading="importing">{{ $t("lyrics.import.button") }}</v-btn>
          </template>
          <v-list density="compact">
            <v-list-item @click="openWriteDialog" :title="$t('lyrics.write.menuItem')" />
            <v-list-item :disabled="!hasProjectScore" @click="importFromScore(null)" :title="$t('lyrics.import.fromProjectScore')" />
            <v-list-item @click="pickScoreFile" :title="$t('lyrics.import.fromScoreFile')" />
          </v-list>
        </v-menu>
        <v-btn size="small" color="primary" @click="$emit('close')">{{ $t("common.done") }}</v-btn>
      </div>
    </div>

    <template v-if="!track">
      <p class="lyrics__text">{{ $t("lyrics.empty") }}</p>
      <v-btn color="primary" prepend-icon="mdi-pencil" @click="openWriteDialog">{{ $t("lyrics.write.button") }}</v-btn>
    </template>

    <template v-else>
      <div class="lyrics__progress"><div :style="{ width: `${(doneCount / lines.length) * 100}%` }"></div></div>
      <v-select
        v-if="tracks.length > 1"
        :model-value="editor.trackIndex"
        :items="trackItems"
        :label="$t('lyrics.track')"
        class="lyrics__track"
        density="compact"
        hide-details
        @update:model-value="pickTrack"
        @update:menu="leaveField"
      />

      <LyricsPreview :track="track" @line="shownIndex = $event" />

      <div v-if="canTime" class="lyrics__mode">
        <v-btn
          v-for="mode in modes"
          :key="mode.text"
          size="small"
          :color="mode.byWords === byWords ? 'primary' : undefined"
          :variant="mode.byWords === byWords ? 'flat' : 'outlined'"
          :aria-pressed="mode.byWords === byWords"
          @click="editor.byWords = mode.byWords"
        >{{ mode.text }}</v-btn>
        <v-btn class="lyrics__speed" size="small" variant="outlined" prepend-icon="mdi-speedometer-slow" :title="$t('lyrics.speed')" @click="nextSpeed">{{ Math.round(speed * 100) }}%</v-btn>
      </div>
      <div v-if="canTime" class="lyrics__next">
        <template v-if="picked">
          <span class="lt-caption">{{ $t("lyrics.tap.progress", { n: editor.lineIndex + 1, total: lines.length }) }}</span>
          <div class="lyrics__next-text">
            <template v-if="byWords"><span v-for="(word, i) in pickedWords" :key="i" class="lyrics__word" :class="word.state">{{ word.text }}</span></template>
            <template v-else>{{ lineText(picked) }}</template>
          </div>
        </template>
        <div v-else class="lyrics__text">{{ nothingPicked }}</div>
      </div>
      <div class="lyrics__transport">
        <v-btn icon="mdi-rewind" variant="text" size="small" :title="$t('lyrics.back', { n: seekSeconds })" @click="seekBy(-seekSeconds)"></v-btn>
        <v-btn :icon="playing ? 'mdi-pause' : 'mdi-play'" variant="outlined" size="small" :title="$t('lyrics.playPause')" @click="$emit('play-pause')"></v-btn>
        <v-btn icon="mdi-fast-forward" variant="text" size="small" :title="$t('lyrics.forward', { n: seekSeconds })" @click="seekBy(seekSeconds)"></v-btn>
        <v-btn
          v-if="canTime"
          class="lyrics__hold"
          color="primary"
          prepend-icon="mdi-gesture-tap-hold"
          :variant="editor.pressed ? 'flat' : 'outlined'"
          :disabled="!picked"
          @pointerdown.prevent="press"
          @pointerup="release"
          @pointerleave="release"
          @pointercancel="release"
        >{{ byWords ? $t("lyrics.tap.press") : $t("lyrics.tap.hold") }}</v-btn>
      </div>
      <p class="lyrics__help">{{ !canTime ? $t("lyrics.tap.scoreTrack") : byWords ? $t("lyrics.tap.helpWords") : $t("lyrics.tap.help") }}</p>

      <div ref="list" class="lyrics__list">
        <div
          v-for="(line, i) in lines"
          :key="i"
          class="lyrics__row"
          :class="{ 'is-picked': i === editor.lineIndex, 'is-shown': i === shownIndex }"
          @click="pick(i)"
          @dblclick="startEdit(i)"
        >
          <button
            v-if="isTimed(line)"
            type="button"
            class="lyrics__time"
            :title="$t('lyrics.line.goTo')"
            @click="emitSeek(lineStart(line) - leadSeconds)"
          >{{ formatTime(lineStart(line)) }}</button>
          <span v-else class="lyrics__time is-untimed" :title="$t('lyrics.line.untimed')">—</span>
          <div v-if="editing === i" class="lyrics__edit" @click.stop @dblclick.stop>
            <v-text-field
              v-model="editText"
              density="compact"
              hide-details
              autofocus
              @keydown.enter.stop="commitEdit"
              @keydown.esc.stop="editing = -1"
              @blur="commitEdit"
            />
            <i18n-t keypath="lyrics.syntaxHelp" tag="p" class="lyrics__help" scope="global">
              <template #dash><code>-</code></template>
              <template #example><code>{{ $t("lyrics.syntaxExample") }}</code></template>
              <template #joined>{{ $t("lyrics.syntaxExampleJoined") }}</template>
              <template #slash><code>/</code></template>
            </i18n-t>
          </div>
          <span v-else class="lyrics__row-text">{{ lineText(line) }}</span>
          <v-icon v-if="hasWords(line)" class="lyrics__row-words" size="16" icon="mdi-dots-horizontal" :title="$t('lyrics.line.byWords')"></v-icon>
        </div>
      </div>

      <!-- What can be done with the picked line; its place is fixed, so the rows do not jump under the pointer. -->
      <div class="lyrics__tools">
        <v-btn size="small" variant="outlined" prepend-icon="mdi-play" :disabled="!pickedTimed" @click="playFromPicked">{{ $t("lyrics.line.playFrom") }}</v-btn>
        <template v-if="canTime">
          <v-btn size="small" variant="outlined" prepend-icon="mdi-map-marker-down" :disabled="!pickedTimed" :title="$t('lyrics.line.startHereHint')" @click="startHere(false)">{{ $t("lyrics.line.startHere") }}</v-btn>
          <v-btn size="small" variant="outlined" prepend-icon="mdi-arrow-expand-right" :disabled="!pickedTimed" :title="$t('lyrics.line.startAllHereHint')" @click="startHere(true)">{{ $t("lyrics.line.startAllHere") }}</v-btn>
        </template>
        <div class="lyrics__tools-icons">
          <v-btn icon="mdi-pencil" size="small" variant="text" :disabled="!picked" :title="$t('lyrics.line.edit')" @click="startEdit(editor.lineIndex)"></v-btn>
          <v-btn v-if="canTime" icon="mdi-timer-off-outline" size="small" variant="text" :disabled="!pickedTimed" :title="$t('lyrics.line.clear')" @click="clearPicked"></v-btn>
          <v-btn icon="mdi-table-merge-cells" size="small" variant="text" :disabled="!picked || editor.lineIndex === lines.length - 1" :title="$t('lyrics.mergeNext')" @click="mergePicked"></v-btn>
          <v-btn icon="mdi-delete" size="small" variant="text" :disabled="!picked" :title="$t('lyrics.deleteLine')" @click="deletePicked"></v-btn>
        </div>
      </div>

      <AdvancedSection v-if="canTime" class="lyrics__fold" :label="$t('lyrics.keys.title')" :default-open="roomForKeys">
        <dl class="lyrics__keys">
          <template v-for="row in keyRows" :key="row.keys">
            <dt>{{ row.keys }}</dt>
            <dd>{{ row.text }}</dd>
          </template>
        </dl>
        <p class="lyrics__help">{{ $t("lyrics.laneHint") }} {{ $t("lyrics.laneHintWords") }}</p>
      </AdvancedSection>

      <AdvancedSection class="lyrics__fold" :label="$t('lyrics.trackSettings')">
        <v-text-field
          :model-value="track.name"
          :label="$t('lyrics.name')"
          density="compact"
          hide-details
          @keydown.enter="leaveField(false)"
          @change="change((t) => (t.name = $event.target.value.trim() || t.name))"
        />
        <v-text-field
          :model-value="track.lang"
          :label="$t('lyrics.language')"
          density="compact"
          hide-details
          @keydown.enter="leaveField(false)"
          @change="change((t) => (t.lang = $event.target.value.trim()))"
        />
        <v-select
          :model-value="track.audioIds"
          :items="audioItems"
          :label="$t('lyrics.vocalAudio')"
          multiple
          chips
          density="compact"
          hide-details
          @update:model-value="(ids) => change((t) => (t.audioIds = [...ids].sort((a, b) => a - b)))"
          @update:menu="leaveField"
        />
        <div class="lyrics__shift">
          <v-text-field v-model.number="shiftSeconds" type="number" step="0.01" :label="$t('lyrics.shiftSeconds')" density="compact" hide-details />
          <v-btn size="small" variant="outlined" @click="applyShift">{{ $t("lyrics.shiftTrack") }}</v-btn>
        </div>
        <p class="lyrics__help">{{ timingLabel }} · {{ $t("lyrics.syllableCount", syllableCount) }}</p>
        <v-btn size="small" color="red-darken-3" variant="outlined" @click="deleteTrack">{{ $t("lyrics.deleteTrack") }}</v-btn>
      </AdvancedSection>
    </template>

    <v-dialog v-model="writeDialog.visible" max-width="640px">
      <v-card>
        <v-card-title>{{ $t("lyrics.write.title") }}</v-card-title>
        <v-card-text>
          <p class="text-caption mb-2">{{ $t("lyrics.write.help") }}</p>
          <v-textarea v-model="writeDialog.text" :label="$t('lyrics.write.label')" rows="12" autofocus hide-details />
        </v-card-text>
        <v-card-actions>
          <v-spacer></v-spacer>
          <v-btn @click="writeDialog.visible = false">{{ $t("common.cancel") }}</v-btn>
          <v-btn color="primary" :disabled="!writeDialog.text.trim()" @click="addWrittenText">{{ $t("lyrics.write.add") }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="chooser.visible" max-width="720px">
      <v-card>
        <v-card-title>{{ chooser.title }}</v-card-title>
        <v-card-text>
          <p v-if="!chooser.items.length" class="text-body-2">{{ $t("lyrics.chooser.nothingFound") }}</p>
          <v-list density="compact">
            <v-list-item v-for="(item, i) in chooser.items" :key="i" :title="item.title" :subtitle="item.subtitle" @click="chooseItem(item)" />
          </v-list>
        </v-card-text>
        <v-card-actions>
          <v-spacer></v-spacer>
          <v-btn @click="chooseItem(null)">{{ $t("common.cancel") }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </aside>
</template>

<script>
import AdvancedSection from "@/components/AdvancedSection.vue";
import LyricsPreview from "@/components/LyricsPreview.vue";
import { projectStore } from "@/store/project";
import { splitLyricsTracks } from "@/utils/partTracks";
import { scoreService } from "@/services/ScoreService";
import { songPlayer } from "@/playback/songPlayer";
import { openFileDialog } from "@/utils/domHelpers";
import { askQuestion } from "@/services/askQuestion";
import { decimalSeparator } from "@/i18n";
import { dropTaps, editLyrics, firstWaitingLine, lyricsEditor, undoLyrics } from "@/composables/useLyricsEditor";
import {
  LYRICS_TIMING_SCORE,
  applyLineEditText,
  clearLineTiming,
  countSyllables,
  hasWordTimes,
  isLineTimed,
  lineDisplayText,
  lineStartTime,
  lineToEditText,
  lineWords,
  lyricsTrackFromText,
  mergeLineWithNext,
  moveLineTo,
  normalizeLyricsTrack,
  setLineTiming,
  setWordTiming,
  shiftLyricsTrack,
} from "@/services/LyricsService";

/** One press of ← or →. */
const SEEK_SECONDS = 3;
/** Going to a line starts a little before it. */
const LEAD_SECONDS = 1;
/** Backspace: the time to get ready for the line again. */
const RETRY_LEAD_SECONDS = 2;
/** What the speed button goes through. */
const SPEEDS = [1, 0.75, 0.5];
/** From this window height on, the list of keys is open without squeezing the lines. */
const TALL_WINDOW_PX = 1000;

/** A dialog or a menu is open (a notice at the bottom is not one). */
const overlayOpen = () => Boolean(document.querySelector(".v-overlay--active:not(.v-snackbar)"));

/**
 * The lyrics of the song, on the right of the main screen, where the checklist is: the waveform, the play button and
 * the lanes stay in reach. Every line is timed by hand: Space goes down when it starts and up when it ends, or, by
 * words, goes down at every word and up at the end of the last one. A line nobody timed has no time, and timing one
 * never moves another. See docs/formats/lyrics.md § Editing.
 */
export default {
  components: { AdvancedSection, LyricsPreview },
  emits: ["close", "play-pause", "seek", "reveal"],
  data() {
    return {
      editor: lyricsEditor,
      playing: false,
      speed: 1,
      /** The line the game would show now, -1 for none. */
      shownIndex: -1,
      /** The line whose text is being edited, -1 for none. */
      editing: -1,
      editText: "",
      shiftSeconds: 0,
      importing: false,
      chooser: { visible: false, title: "", items: [], resolve: null },
      writeDialog: { visible: false, text: "" },
      seekSeconds: SEEK_SECONDS,
      leadSeconds: LEAD_SECONDS,
      roomForKeys: window.innerHeight >= TALL_WINDOW_PX,
    };
  },
  computed: {
    tracks() {
      return projectStore.getLyricsTracks();
    },
    track() {
      return this.tracks[this.editor.trackIndex] || null;
    },
    lines() {
      return this.track?.lines || [];
    },
    byWords() {
      return this.canTime && this.editor.byWords;
    },
    modes() {
      return [{ byWords: false, text: this.$t("lyrics.tap.byLines") }, { byWords: true, text: this.$t("lyrics.tap.byWords") }];
    },
    doneCount() {
      return this.lines.filter(this.byWords ? hasWordTimes : isLineTimed).length;
    },
    /** The picked line's words: pressed already, the next to press, the others. */
    pickedWords() {
      const pressed = this.editor.taps.length;
      return lineWords(this.picked).map(({ first, last }, i) => ({
        text: this.picked.syllables.slice(first, last + 1).map((s) => s.text).join(""),
        state: i < pressed ? "is-pressed" : i === pressed ? "is-next" : "",
      }));
    },
    nothingPicked() {
      if (this.doneCount < this.lines.length) return this.$t("lyrics.tap.pickLine");
      return this.byWords ? this.$t("lyrics.tap.allByWords") : this.$t("lyrics.tap.allTimed");
    },
    picked() {
      return this.lines[this.editor.lineIndex] || null;
    },
    pickedTimed() {
      return isLineTimed(this.picked);
    },
    // Score-timed tracks follow the sync points, a time set by hand would not stay put.
    canTime() {
      return Boolean(this.track) && this.track.timing !== LYRICS_TIMING_SCORE;
    },
    trackItems() {
      return this.tracks.map((t, i) => ({
        title: t.lang
          ? this.$t("lyrics.trackItemWithLanguage", { n: i + 1, name: t.name, lang: t.lang })
          : this.$t("lyrics.trackItem", { n: i + 1, name: t.name }),
        value: i,
      }));
    },
    audioItems() {
      return projectStore.getAudios().map((a, i) => ({ title: a.description || this.$t("lyrics.audioFallback", { n: i + 1 }), value: i }));
    },
    hasProjectScore() {
      return !!projectStore.getScoreFile();
    },
    syllableCount() {
      return countSyllables(this.track);
    },
    timingLabel() {
      return this.canTime ? this.$t("lyrics.timing.audio") : this.$t("lyrics.timing.score");
    },
    keyRows() {
      return [
        { keys: this.$t("lyrics.keys.space"), text: this.byWords ? this.$t("lyrics.keys.word") : this.$t("lyrics.keys.hold") },
        { keys: "Enter", text: this.$t("lyrics.keys.play") },
        { keys: "← →", text: this.$t("lyrics.keys.seek", { n: SEEK_SECONDS }) },
        { keys: "↑ ↓", text: this.$t("lyrics.keys.pick") },
        { keys: "Backspace", text: this.byWords ? this.$t("lyrics.keys.again") : this.$t("lyrics.keys.takeBack") },
      ];
    },
  },
  watch: {
    "editor.lineIndex"() {
      this.revealPicked();
    },
    "editor.byWords"() {
      dropTaps();
      this.editor.lastTimed = -1;
      if (!this.picked) this.editor.lineIndex = firstWaitingLine();
    },
    "editor.trackIndex"() {
      this.editing = -1;
      this.editor.lastTimed = -1;
    },
  },
  mounted() {
    this.playing = songPlayer.isPlaying();
    const syncPlaying = () => {
      this.playing = songPlayer.isPlaying();
    };
    const removals = [
      ...["play", "pause", "ended"].map((name) => songPlayer.on(name, syncPlaying)),
      // The song stopped under the finger: the line ends there. It jumped: the press counts for nothing.
      songPlayer.on("pause", () => this.release()),
      songPlayer.on("seeking", dropTaps),
    ];
    // Capture phase: these keys must not press a focused button or reach the main screen's shortcuts.
    window.addEventListener("keydown", this.onKeyDown, true);
    window.addEventListener("keyup", this.onKeyUp, true);
    window.addEventListener("pointerup", this.onPointerUp, true);
    window.addEventListener("blur", dropTaps);
    this.detach = () => {
      removals.forEach((remove) => remove());
      window.removeEventListener("keydown", this.onKeyDown, true);
      window.removeEventListener("keyup", this.onKeyUp, true);
      window.removeEventListener("pointerup", this.onPointerUp, true);
      window.removeEventListener("blur", dropTaps);
    };
    this.revealPicked();
  },
  beforeUnmount() {
    this.detach?.();
    songPlayer.setRate(1);
  },
  methods: {
    /** An edit other than a press: Backspace has no press to take back any more. */
    change(edit) {
      this.editor.lastTimed = -1;
      editLyrics(edit);
    },
    hasWords: hasWordTimes,
    isTimed: isLineTimed,
    lineStart: lineStartTime,
    lineText: lineDisplayText,
    formatTime(seconds) {
      const s = Math.max(0, Number(seconds) || 0);
      const m = Math.floor(s / 60);
      return `${m}:${(s - m * 60).toFixed(2).padStart(5, "0").replace(".", decimalSeparator())}`;
    },
    undo() {
      this.editing = -1;
      this.editor.lastTimed = -1;
      return undoLyrics();
    },

    // ---------- keys ----------
    typing(target) {
      return Boolean(target?.closest?.("input, textarea, select, [contenteditable]"));
    },
    onKeyDown(event) {
      if (overlayOpen() || this.typing(event.target)) return;
      const take = () => {
        event.preventDefault();
        event.stopImmediatePropagation();
      };
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.code === "KeyZ") {
        // Nothing of ours to undo: the main screen's undo gets it.
        if (this.undo()) take();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey || !this.canTime) return;
      if (event.code === "Space") {
        take();
        if (!event.repeat) this.press();
        return;
      }
      if (event.code === "Backspace") {
        take();
        if (!event.repeat) this.takeBack();
        return;
      }
      // A button or a slider reached with Tab keeps its own keys.
      if (event.target?.closest?.("button, [role=slider]")) return;
      if (event.code === "Enter" || event.code === "NumpadEnter") {
        take();
        if (!event.repeat) this.$emit("play-pause");
      } else if (event.code === "ArrowLeft" || event.code === "ArrowRight") {
        take();
        this.seekBy(event.code === "ArrowLeft" ? -SEEK_SECONDS : SEEK_SECONDS);
      } else if (event.code === "ArrowUp" || event.code === "ArrowDown") {
        take();
        this.pickBy(event.code === "ArrowUp" ? -1 : 1);
      }
    },
    onKeyUp(event) {
      if (event.code !== "Space") return;
      if (!this.editor.pressed && (overlayOpen() || this.typing(event.target) || !this.canTime)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.release();
    },
    /** A clicked button or slider lets go of the keyboard, so the next key is ours again. */
    onPointerUp() {
      this.freeKeyboard("button, [role=slider]");
    },
    /** A settings field is done with (Enter, its list closed): the keyboard is ours again. */
    leaveField(menuOpen) {
      if (!menuOpen) this.freeKeyboard("button, input");
    },
    freeKeyboard(selector) {
      setTimeout(() => {
        const focused = document.activeElement;
        if (focused?.matches(selector) && !overlayOpen()) focused.blur();
      }, 50);
    },

    // ---------- timing ----------
    press() {
      if (this.editor.pressed) return;
      if (!songPlayer.isPlaying()) {
        this.$emit("play-pause");
        return;
      }
      if (!this.picked) return;
      this.editor.taps.push(songPlayer.currentTime());
      this.editor.pressed = true;
    },
    /** Of the line's last press: the line has its time. By words the ones before it only mark where a word starts. */
    release() {
      if (!this.editor.pressed) return;
      this.editor.pressed = false;
      const starts = [...this.editor.taps];
      if (this.byWords && starts.length < this.pickedWords.length) return;
      dropTaps();
      const index = this.editor.lineIndex;
      const to = songPlayer.currentTime();
      if (to < starts[starts.length - 1]) return;
      editLyrics((track) => (this.byWords ? setWordTiming(track, index, starts, to) : setLineTiming(track, index, starts[0], to)));
      // The next line is picked and waits; it gets a time only from its own press.
      this.editor.lineIndex = index + 1 < this.lines.length ? index + 1 : -1;
      this.editor.lastTimed = index;
    },
    /** Backspace by words: the line once more, with what it had before its presses. */
    pressAgain() {
      const index = this.editor.lastTimed;
      const line = this.lines[index] || this.picked;
      if (!isLineTimed(line)) return;
      const start = lineStartTime(line);
      if (index >= 0 && this.undo()) this.pick(index);
      this.emitSeek(start - RETRY_LEAD_SECONDS);
    },
    /** Backspace: the line just timed (else the picked one, else the one before it) loses its time, the song goes back to it. */
    takeBack() {
      if (this.editor.taps.length) {
        // The seek drops the presses
        this.emitSeek(this.editor.taps[0] - RETRY_LEAD_SECONDS);
        return;
      }
      if (this.byWords) {
        this.pressAgain();
        return;
      }
      const candidates = [this.editor.lastTimed, this.editor.lineIndex, this.editor.lineIndex - 1];
      const index = candidates.find((i) => isLineTimed(this.lines[i]));
      if (index === undefined) return;
      const start = lineStartTime(this.lines[index]);
      editLyrics((track) => clearLineTiming(track, index));
      this.pick(index);
      this.emitSeek(start - RETRY_LEAD_SECONDS);
    },
    emitSeek(seconds) {
      this.$emit("seek", Math.max(0, seconds));
    },
    nextSpeed() {
      this.speed = SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length];
      songPlayer.setRate(this.speed);
    },
    seekBy(seconds) {
      this.emitSeek(songPlayer.currentTime() + seconds);
    },

    // ---------- lines ----------
    pickTrack(index) {
      dropTaps();
      this.editor.trackIndex = index;
      this.editor.lineIndex = firstWaitingLine();
    },
    pick(index) {
      dropTaps();
      this.editor.lastTimed = -1;
      this.editor.lineIndex = index;
      // Its block in the lane comes into view; a playing song keeps the view to itself.
      if (this.pickedTimed && !songPlayer.isPlaying()) this.$emit("reveal", lineStartTime(this.picked));
    },
    pickBy(step) {
      const last = this.lines.length - 1;
      const from = this.editor.lineIndex;
      this.pick(from < 0 ? (step < 0 ? last : 0) : Math.max(0, Math.min(last, from + step)));
    },
    revealPicked() {
      this.$nextTick(() => {
        const list = this.$refs.list;
        const row = list?.children[this.editor.lineIndex];
        if (!row) return;
        const top = row.offsetTop - list.offsetTop;
        const spare = row.offsetHeight;
        if (top < list.scrollTop) list.scrollTop = Math.max(0, top - spare);
        else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + row.offsetHeight + spare - list.clientHeight;
      });
    },
    playFromPicked() {
      this.emitSeek(lineStartTime(this.picked) - LEAD_SECONDS);
      if (!songPlayer.isPlaying()) this.$emit("play-pause");
    },
    startHere(later) {
      const index = this.editor.lineIndex;
      this.change((track) => moveLineTo(track, index, songPlayer.currentTime(), { later }));
    },
    clearPicked() {
      const index = this.editor.lineIndex;
      this.change((track) => clearLineTiming(track, index));
    },
    mergePicked() {
      const index = this.editor.lineIndex;
      this.change((track) => mergeLineWithNext(track, index));
    },
    deletePicked() {
      const index = this.editor.lineIndex;
      this.change((track) => track.lines.splice(index, 1));
      this.editor.lineIndex = Math.min(index, this.lines.length - 1);
    },
    startEdit(index) {
      if (this.editing === index) return;
      this.commitEdit();
      this.pick(index);
      this.editText = lineToEditText(this.lines[index]);
      this.editing = index;
    },
    commitEdit() {
      const index = this.editing;
      if (index < 0) return;
      this.editing = -1;
      if (this.editText === lineToEditText(this.lines[index])) return;
      this.change((track) => applyLineEditText(track, index, this.editText));
      this.editor.lineIndex = Math.min(this.editor.lineIndex, this.lines.length - 1);
    },

    // ---------- track ----------
    applyShift() {
      this.change((track) => shiftLyricsTrack(track, this.shiftSeconds));
      this.shiftSeconds = 0;
    },
    async deleteTrack() {
      const sure = await askQuestion({
        message: this.$t("lyrics.confirmDeleteTrack", { name: this.track.name }),
        confirm: this.$t("lyrics.deleteTrackButton"),
        cancel: this.$t("lyrics.keepTrackButton"),
      });
      if (!sure) return;
      this.change((track, tracks) => tracks.splice(tracks.indexOf(track), 1));
      this.editor.lineIndex = firstWaitingLine();
    },
    addTracks(newTracks) {
      const count = this.tracks.length;
      const added = newTracks.map((t, i) => normalizeLyricsTrack(t, count + i)).filter((t) => t.lines.length);
      if (!added.length) {
        alert(this.$t("lyrics.noLyricsFound"));
        return;
      }
      // A song split before its lyrics came: they are sung on its Vocals track.
      if (projectStore.getSongKind() === "split" && projectStore.getAudioCount() > 1) {
        const names = projectStore.getAudios().map((audio) => audio.description);
        const vocals = splitLyricsTracks(names, projectStore.getSplitSource()?.stemMoves);
        added.forEach((track) => {
          if (!track.audioIds.length) track.audioIds = [...vocals];
        });
      }
      this.change((_, tracks) => tracks.push(...added));
      this.pickTrack(count);
    },
    openWriteDialog() {
      this.writeDialog = { visible: true, text: "" };
    },
    addWrittenText() {
      this.writeDialog.visible = false;
      this.addTracks([lyricsTrackFromText(this.writeDialog.text)]);
    },

    // ---------- import ----------
    choose(title, items) {
      return new Promise((resolve) => {
        this.chooser = { visible: true, title, items, resolve };
      });
    },
    chooseItem(item) {
      const resolve = this.chooser.resolve;
      this.chooser = { visible: false, title: "", items: [], resolve: null };
      if (resolve) resolve(item);
    },
    async pickScoreFile() {
      const file = await openFileDialog({ accept: ".gp,.gpx,.gp3,.gp4,.gp5,.gp7,.xml,.musicxml" });
      if (file) await this.importFromScore(file);
    },
    async importFromScore(file) {
      const source = file || projectStore.getScoreFile();
      if (!source) return;
      this.importing = true;
      try {
        const sources = await scoreService.loadScoreLyrics(source);
        const item = await this.choose(
          this.$t("lyrics.chooser.chooseLine"),
          sources.map((s) => ({
            title: this.$t(
              "lyrics.chooser.scoreLine",
              { track: s.trackName, line: s.lineIndex + 1, count: s.syllableCount },
              s.syllableCount
            ),
            subtitle: s.preview,
            source: s,
          }))
        );
        // Only once there are lyrics and a line is picked: the sync points go (score timing).
        if (item && projectStore.getMultiSyncPoints().length) {
          const clear = await askQuestion({
            message: this.$t("lyrics.confirmScoreTiming"),
            confirm: this.$t("lyrics.scoreTimingButton"),
            cancel: this.$t("lyrics.keepSyncPointsButton"),
          });
          if (!clear) return;
          projectStore.clearAllSyncPoints();
        }
        if (item) {
          this.addTracks([
            scoreService.extractLoadedScoreLyrics(item.source.trackIndex, item.source.lineIndex, {
              name: item.source.trackName,
            }),
          ]);
        }
      } catch (error) {
        console.error("Lyrics import from score failed:", error);
        alert(this.$t("lyrics.errors.scoreRead", { error: error.message || error }));
      } finally {
        scoreService.loader.clear();
        this.importing = false;
      }
    },
  },
};
</script>

<style scoped>
.lyrics {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px 14px 14px;
  min-height: 0;
  overflow-y: auto;
}
.lyrics > * {
  flex: none;
}
.lyrics__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px;
}
.lyrics__head-buttons {
  display: flex;
  align-items: center;
  gap: 6px;
}
.lyrics__count {
  line-height: 1.2;
  font-size: 13px;
  font-weight: 500;
  color: var(--lt-text-faint);
  letter-spacing: 0.04em;
}
.lyrics__count-value {
  font-size: 22px;
  font-weight: 700;
  color: var(--lt-text);
  letter-spacing: normal;
}
.lyrics__progress {
  height: 4px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.08);
  overflow: hidden;
}
.lyrics__progress div {
  height: 100%;
  background: var(--lt-paint);
  transition: width 0.4s var(--lt-ease);
}
.lyrics__text {
  margin: 0;
  font-size: 14px;
  line-height: 1.45;
  color: var(--lt-text-dim);
}
.lyrics__help {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--lt-text-faint);
}
.lyrics__transport {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.lyrics__transport > * {
  flex: none;
}
.lyrics__transport > .lyrics__hold {
  /* On a line of its own in a narrow panel */
  flex: 1 1 200px;
  min-width: 0;
}
/* Longer in half of the languages: it wraps instead of leaving its frame. */
.lyrics__hold :deep(.v-btn__content) {
  white-space: normal;
  line-height: 1.15;
}
.lyrics__mode {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.lyrics__speed.v-btn {
  padding: 0 8px;
  margin-left: auto;
}
.lyrics__next {
  min-height: 40px;
}
.lyrics__word {
  margin-right: 0.28em;
}
.lyrics__word.is-pressed {
  color: #ffd54f;
}
.lyrics__word.is-next {
  box-shadow: 0 2px 0 var(--lt-paint-right);
}
.lyrics__next-text {
  font-size: 17px;
  line-height: 1.3;
  color: var(--lt-text);
}
.lyrics > .lyrics__list {
  flex: 1 1 auto;
  min-height: 150px;
  overflow-y: auto;
  border-top: 1px solid var(--lt-line);
  border-bottom: 1px solid var(--lt-line);
}
.lyrics__row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 5px 6px 5px 4px;
  border-left: 3px solid transparent;
  border-radius: 4px;
  font-size: 15px;
  line-height: 1.35;
  color: var(--lt-text-dim);
  cursor: pointer;
}
.lyrics__row:hover {
  background: rgba(255, 255, 255, 0.05);
}
.lyrics__row.is-picked {
  border-left-color: var(--lt-paint-right);
  background: rgba(207, 0, 49, 0.16);
  color: var(--lt-text);
}
.lyrics__row.is-shown .lyrics__time,
.lyrics__row.is-shown .lyrics__row-text {
  color: #ffd54f;
}
.lyrics__time {
  flex: none;
  width: 62px;
  text-align: right;
  font: inherit;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--lt-text);
  cursor: pointer;
}
button.lyrics__time:hover {
  text-decoration: underline;
}
.lyrics__time.is-untimed {
  color: var(--lt-text-faint);
  cursor: inherit;
}
.lyrics__row-text {
  min-width: 0;
  overflow-wrap: anywhere;
  user-select: none;
}
.lyrics__row-words {
  align-self: center;
  margin-left: auto;
  color: var(--lt-text-faint);
}
.lyrics__edit {
  flex: 1;
  min-width: 0;
}
.lyrics__edit .lyrics__help {
  margin-top: 4px;
}
.lyrics__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.lyrics__tools-icons {
  display: flex;
  margin-left: auto;
}
.lyrics__keys {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 2px 10px;
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  color: var(--lt-text-faint);
}
.lyrics__keys dt {
  font-weight: 700;
  color: var(--lt-text-dim);
}
.lyrics__keys dd {
  margin: 0;
}
.lyrics > .lyrics__fold {
  margin-top: 0;
}
.lyrics__fold :deep(.advanced__body) {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
}
.lyrics__shift {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
