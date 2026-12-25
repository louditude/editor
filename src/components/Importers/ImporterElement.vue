<template>
  <p v-if="element.type === 'paragraph'" class="importer-element__text">{{ element.text }}</p>
  <h4 v-else-if="element.type === 'heading'" class="importer-element__heading">{{ element.text }}</h4>
  <p v-else-if="element.type === 'note'" class="importer-element__note">{{ element.text }}</p>
  <v-alert v-else-if="element.type === 'alert'" :type="element.kind" density="compact">{{ element.text }}</v-alert>
  <v-divider v-else-if="element.type === 'divider'"></v-divider>

  <div v-else-if="element.type === 'steps'" class="importer-element__steps">
    <v-chip v-for="(item, index) in element.items" :key="index" size="small" :color="index <= element.current ? 'primary' : undefined">{{ item }}</v-chip>
  </div>

  <div v-else-if="element.type === 'progress'" :style="size">
    <p v-if="element.label" class="importer-element__note">{{ element.label }}</p>
    <v-progress-linear :indeterminate="element.value === null" :model-value="(element.value ?? 0) * 100"></v-progress-linear>
  </div>

  <div v-else-if="['row', 'column', 'box'].includes(element.type)" :class="`importer-element__${element.type}`" :style="size">
    <ImporterElement v-for="child in element.content" :key="`${child.key}-${child.type}`" :element="child" />
  </div>

  <AdvancedSection v-else-if="element.type === 'group'" :label="element.label" :default-open="element.open" class="mt-0">
    <div class="importer-element__column">
      <ImporterElement v-for="child in element.content" :key="`${child.key}-${child.type}`" :element="child" />
    </div>
  </AdvancedSection>

  <v-table v-else-if="element.type === 'table'" density="compact" class="importer-element__table">
    <thead v-if="element.columns.length">
      <tr><th v-for="(column, index) in element.columns" :key="index" :style="column.width ? { width: `${column.width}px` } : null">{{ column.title }}</th></tr>
    </thead>
    <tbody>
      <tr v-for="(row, rowIndex) in element.rows" :key="rowIndex">
        <td v-for="(cell, cellIndex) in row" :key="cellIndex">
          <ImporterElement v-for="child in cell" :key="`${child.key}-${child.type}`" :element="child" plain />
        </td>
      </tr>
    </tbody>
  </v-table>

  <v-btn
    v-else-if="element.type === 'button'"
    :color="element.primary ? 'primary' : undefined"
    :variant="element.primary ? 'flat' : 'tonal'"
    :size="plain ? 'small' : 'default'"
    :prepend-icon="element.icon || undefined"
    :disabled="element.disabled || importerWindow.shown.busy"
    @click="send(element.click)"
  >{{ element.label }}</v-btn>

  <img
    v-else-if="element.type === 'image' && url"
    :src="url"
    :alt="element.label"
    class="importer-element__image"
    :class="{ 'is-clickable': element.click !== null }"
    :style="{ ...size, height: element.height ? `${element.height}px` : undefined }"
    @click="onImageClick"
  />
  <div v-else-if="element.type === 'player' && url" :style="size">
    <p v-if="element.label" class="importer-element__note">{{ element.label }}</p>
    <audio :src="url" controls class="importer-element__player" @play="playAlone"></audio>
  </div>

  <v-text-field
    v-else-if="element.type === 'text' || element.type === 'number'"
    :model-value="typed ?? value"
    :type="element.type"
    :label="element.label"
    :placeholder="element.placeholder"
    :prepend-inner-icon="element.icon || undefined"
    :min="element.min"
    :max="element.max"
    :step="element.step"
    :hint="element.hint"
    :persistent-hint="Boolean(element.hint)"
    :hide-details="!element.hint"
    :disabled="element.disabled"
    :variant="plain ? 'underlined' : 'outlined'"
    density="compact"
    autocomplete="off"
    spellcheck="false"
    :style="size"
    @update:model-value="onTyped($event ?? '')"
    @blur="typed = null"
    @keydown.enter.prevent="importerWindow.confirm()"
  ></v-text-field>

  <div v-else-if="element.type === 'slider'" class="importer-element__slider" :style="size">
    <v-slider
      :model-value="value ?? element.min ?? 0"
      :label="element.label"
      :min="element.min ?? 0"
      :max="element.max ?? 100"
      :step="element.step ?? 1"
      :disabled="element.disabled"
      thumb-label
      hide-details
      @update:model-value="change"
    ></v-slider>
  </div>

  <v-checkbox
    v-else-if="element.type === 'switch'"
    :model-value="value"
    :label="element.label"
    :hint="element.hint"
    :persistent-hint="Boolean(element.hint)"
    :hide-details="!element.hint"
    :disabled="element.disabled"
    density="compact"
    :style="size"
    @update:model-value="change($event === true)"
  ></v-checkbox>

  <v-select
    v-else-if="element.type === 'select'"
    :model-value="value || null"
    :items="selectItems"
    :label="element.label"
    :hint="element.hint"
    :persistent-hint="Boolean(element.hint)"
    :hide-details="!element.hint"
    :disabled="element.disabled"
    :variant="plain ? 'underlined' : 'outlined'"
    density="compact"
    :style="size"
    @update:model-value="change"
  ></v-select>

  <div v-else-if="element.type === 'choice' || element.type === 'choices'" :style="size">
    <p v-if="element.label" class="importer-element__note">{{ element.label }}</p>
    <v-list class="importer-element__options py-0">
      <v-list-item
        v-for="option in element.options"
        :key="option.value"
        :active="isChosen(option)"
        :role="element.type === 'choice' ? 'radio' : 'checkbox'"
        :aria-checked="isChosen(option)"
        :disabled="element.disabled"
        class="py-2"
        @click="choose(option)"
      >
        <template v-if="element.type === 'choices' || option.icon || option.image" #prepend>
          <v-icon v-if="element.type === 'choices'" :icon="isChosen(option) ? 'mdi-checkbox-marked' : 'mdi-checkbox-blank-outline'"></v-icon>
          <img v-if="option.image" :src="urlOf(option.image)" alt="" class="importer-element__thumb" />
          <v-icon v-else-if="option.icon" :icon="option.icon"></v-icon>
        </template>
        <v-list-item-title>{{ option.label }}</v-list-item-title>
        <v-list-item-subtitle v-if="option.note">{{ option.note }}</v-list-item-subtitle>
      </v-list-item>
    </v-list>
  </div>

  <div v-else-if="element.type === 'files'" :style="size">
    <p v-if="element.label" class="importer-element__note">{{ element.label }}</p>
    <div v-for="(file, index) in value" :key="index" class="importer-element__file">
      <span>{{ file.name }}</span>
      <v-btn icon="mdi-close" variant="text" size="small" :title="$t('newSong.files.remove')" :disabled="element.disabled" @click="change(value.filter((_, at) => at !== index))"></v-btn>
    </div>
    <v-btn variant="tonal" :disabled="element.disabled" @click="chooseFiles">{{ $t("importers.chooseFile") }}</v-btn>
  </div>

  <StemSplitOptions v-else-if="element.type === 'stems'" :model-value="value" :guitars="element.guitars" :disabled="element.disabled" @update:model-value="change" />

  <AudioFileList v-else-if="element.type === 'audioFiles'" v-model:rows="rows" :multiple="element.max > 1" :max-tracks="element.max" :disabled="element.disabled" :style="size" />
</template>

<script>
/**
 * One element of an importer's window (src/importers/importerWindow.js). A changed value is shown at once and sent to
 * the importer, whose next window repeats it; until a window that knows about the change arrives, ours stays.
 */
import { markRaw } from "vue";
import AdvancedSection from "@/components/AdvancedSection.vue";
import AudioFileList from "@/components/AudioFileList.vue";
import StemSplitOptions from "./StemSplitOptions.vue";
import { openFilesDialog } from "@/utils/domHelpers";

let nextRowId = 1;

export default {
  name: "ImporterElement",
  components: { AdvancedSection, AudioFileList, StemSplitOptions },
  inject: ["importerWindow"],
  props: {
    element: { type: Object, required: true },
    /** In a table cell: smaller, without a frame. */
    plain: { type: Boolean, default: false },
  },
  data() {
    return {
      /** The last change sent and its number, null when none. */
      sent: null,
      /** The text as typed ("1." is no number yet), until the field is left. */
      typed: null,
      /** The rows of `audioFiles` (AudioFileList adds names, lengths and order). */
      rows: this.element.type === "audioFiles" ? this.element.value.map((row) => ({ id: `i${nextRowId++}`, autoName: "", ...row })) : [],
    };
  },
  computed: {
    value() {
      return this.sent && this.sent.seq > this.importerWindow.shown.seq ? this.sent.value : this.element.value;
    },
    size() {
      return { width: this.element.width ? `${this.element.width}px` : undefined, flex: this.element.grow ? "1 1 200px" : undefined, maxWidth: "100%" };
    },
    selectItems() {
      return this.element.options.map((option) => ({ value: option.value, title: option.label, props: { subtitle: option.note || undefined } }));
    },
    url() {
      return this.element.file ? this.urlOf(this.element.file) : "";
    },
  },
  watch: {
    rows: {
      deep: true,
      handler(rows) {
        this.change(rows.map(({ name, file, seconds }) => ({ name, file, seconds })));
      },
    },
  },
  created() {
    /** Blob -> object URL, for as long as this element is there. Not reactive. */
    this.urls = new Map();
  },
  beforeUnmount() {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
  },
  methods: {
    urlOf(file) {
      if (!this.urls.has(file)) this.urls.set(file, URL.createObjectURL(file));
      return this.urls.get(file);
    },
    send(call, value) {
      return this.importerWindow.use(call, value);
    },
    change(value) {
      // Raw: what comes back out of it is sent again, and a reactive object cannot be.
      this.sent = markRaw({ value, seq: this.send(this.element.change, value) });
    },
    onTyped(text) {
      this.typed = text;
      this.change(this.element.type === "number" ? (text === "" ? null : Number(text)) : text);
    },
    isChosen(option) {
      return this.element.type === "choice" ? this.value === option.value : this.value.includes(option.value);
    },
    choose(option) {
      if (this.element.type === "choice") {
        this.change(option.value);
        return;
      }
      const chosen = new Set(this.value);
      if (!chosen.delete(option.value)) chosen.add(option.value);
      this.change(this.element.options.map((entry) => entry.value).filter((value) => chosen.has(value)));
    },
    async chooseFiles() {
      const files = await openFilesDialog({ accept: this.element.extensions.join(",") });
      if (files.length) this.change(this.element.multiple ? [...this.value, ...files] : files.slice(0, 1));
    },
    /** Players of one window are there to be compared: only the last one started sounds. */
    playAlone(event) {
      for (const player of event.currentTarget.closest(".importer-window").querySelectorAll("audio")) if (player !== event.currentTarget) player.pause();
    },
    /** Where in the picture, 0 to 1 each way (a waveform, a page). */
    onImageClick(event) {
      if (this.element.click === null) return;
      const box = event.currentTarget.getBoundingClientRect();
      this.send(this.element.click, { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height });
    },
  },
};
</script>

<style scoped>
.importer-element__text { overflow-wrap: anywhere; }
.importer-element__note { font-size: 14px; color: var(--lt-text-dim); overflow-wrap: anywhere; }
.importer-element__heading { margin-top: 6px; font-size: 16px; font-weight: 700; overflow-wrap: anywhere; }
.importer-element__steps { display: flex; flex-wrap: wrap; gap: 8px; }
.importer-element__row { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.importer-element__column { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.importer-element__box { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px; border: 1px solid var(--lt-line); border-radius: var(--lt-radius); background: var(--lt-card); }
.importer-element__table { background: transparent; }
.importer-element__image { display: block; border-radius: var(--lt-radius); object-fit: contain; }
.importer-element__image.is-clickable { cursor: pointer; }
.importer-element__player { display: block; width: 100%; }
.importer-element__slider { padding: 0 8px; }
.importer-element__options { max-height: 360px; overflow-y: auto; }
.importer-element__thumb { width: 48px; height: 48px; margin-right: 14px; border-radius: 6px; object-fit: cover; }
.importer-element__file { display: flex; align-items: center; gap: 8px; }
.importer-element__file span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--lt-text-dim); }
</style>
