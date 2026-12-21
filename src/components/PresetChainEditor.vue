<template>
  <div class="preset-chain-editor">
    <!-- Keys: one of the game's keys presets (with a preview), or a custom chain as JSON -->
    <template v-if="instrumentType === 0">
      <div class="d-flex align-center mb-2">
        <v-select
          :model-value="selectedKeysPreset"
          :items="keysPresetItems"
          item-title="title"
          item-value="value"
          :label="$t('presetChain.keysSound')"
          variant="outlined"
          density="comfortable"
          hide-details
          class="flex-grow-1"
          @update:model-value="pickKeysPreset"
        >
          <template #item="{ props: itemProps, item }">
            <v-list-subheader v-if="item.raw.header">{{ item.raw.title }}</v-list-subheader>
            <v-list-item v-else v-bind="itemProps">
              <template v-if="item.raw.preview" #append>
                <v-btn
                  :icon="previewPlaying === item.raw.value ? 'mdi-stop' : 'mdi-play'"
                  variant="text"
                  size="small"
                  :title="previewPlaying === item.raw.value ? $t('presetChain.stopPreview') : $t('presetChain.playPreview')"
                  @click.stop="togglePreview(item.raw.value)"
                />
              </template>
            </v-list-item>
          </template>
        </v-select>
        <v-btn
          v-if="selectedKeysPreset !== CUSTOM_KEYS"
          class="ml-2"
          :icon="previewPlaying === selectedKeysPreset ? 'mdi-stop' : 'mdi-play'"
          variant="tonal"
          :title="previewPlaying === selectedKeysPreset ? $t('presetChain.stopPreview') : $t('presetChain.playPreview')"
          @click="togglePreview(selectedKeysPreset)"
        />
      </div>
      <p class="text-caption text-medium-emphasis mb-2">
        {{ selectedKeysPreset === CUSTOM_KEYS ? $t("presetChain.keysCustomHint") : $t("presetChain.keysHint") }}
      </p>
      <v-textarea
        v-if="selectedKeysPreset === CUSTOM_KEYS"
        :model-value="modelValue"
        @update:model-value="$emit('update:modelValue', $event)"
        :label="$t('presetChain.presetJson')"
        auto-grow
        rows="4"
        outlined
        :hint="$t('presetChain.presetJsonHint')"
        persistent-hint
      />
      <v-expansion-panels v-if="modelValue" class="mt-2" variant="accordion">
        <v-expansion-panel>
          <v-expansion-panel-title>{{ $t("presetChain.rawJson") }}</v-expansion-panel-title>
          <v-expansion-panel-text>
            <pre class="preset-raw-json">{{ modelValue }}</pre>
          </v-expansion-panel-text>
        </v-expansion-panel>
      </v-expansion-panels>
    </template>

    <!-- Guitar / Bass: one of the templates as a start (src/tones/templates.js), then the visual editor -->
    <template v-else>
      <v-select
        :model-value="selectedTone"
        :items="toneItems"
        item-title="title"
        item-value="value"
        :label="$t('presetChain.toneSound')"
        :placeholder="$t('presetChain.tonePick')"
        persistent-placeholder
        variant="outlined"
        density="comfortable"
        hide-details
        class="mb-2"
        @update:model-value="pickTone"
      >
        <template #item="{ props: itemProps, item }">
          <v-list-item v-bind="itemProps" :disabled="item.raw.disabled" />
        </template>
      </v-select>
      <p class="text-caption text-medium-emphasis mb-3">{{ toneHint }}</p>

      <div v-if="parseError" class="mb-3">
        <v-alert type="warning" density="compact" class="mb-2">
          {{ $t("presetChain.invalidJson", { error: parseError }) }}
        </v-alert>
        <v-textarea
          :model-value="rawOverride ?? modelValue"
          @update:model-value="handleRawUpdate($event)"
          :label="$t('presetChain.fixJson')"
          auto-grow
          rows="4"
          outlined
        />
      </div>

      <template v-else>
        <div v-for="(element, idx) in elements" :key="`el-${idx}`" class="mb-3">
          <v-card variant="outlined" class="pa-3">
            <div class="d-flex justify-space-between align-center mb-2">
              <span class="text-subtitle-2 font-weight-medium">
                {{ getElementDisplayName(element, idx) }}
                <v-chip v-if="element.effectsParams?.isBypass" size="x-small" color="grey" class="ml-2">
                  {{ $t("presetChain.bypass") }}
                </v-chip>
              </span>
              <div class="d-flex">
                <v-btn
                  v-if="idx > 0"
                  icon
                  size="x-small"
                  variant="text"
                  @click="moveElement(idx, -1)"
                >
                  <v-icon icon="mdi-arrow-up"></v-icon>
                </v-btn>
                <v-btn
                  v-if="idx < elements.length - 1"
                  icon
                  size="x-small"
                  variant="text"
                  @click="moveElement(idx, 1)"
                >
                  <v-icon icon="mdi-arrow-down"></v-icon>
                </v-btn>
                <v-btn icon size="x-small" color="error" variant="text" @click="removeElement(idx)">
                  <v-icon icon="mdi-delete"></v-icon>
                </v-btn>
              </div>
            </div>

            <!-- Synth: no knobs -->
            <div v-if="element.type === 'Synth'" class="text-caption text-medium-emphasis">
              {{ $t("presetChain.synthNotEditable", { id: element.id }) }}
            </div>

            <!-- Unknown Effect -->
            <div v-else-if="!element.effectDef" class="text-caption text-medium-emphasis">
              {{ $t("presetChain.unknownEffect", { id: element.id }) }}
            </div>

            <!-- Known Effect: knobs -->
            <template v-else>
              <v-switch
                v-model="element.effectsParams.isBypass"
                :label="$t('presetChain.bypass')"
                density="compact"
                hide-details
                class="mb-2"
                @update:model-value="emitChange"
              />
              <div class="effect-knobs">
                <div
                  v-for="knob in element.effectDef.knobs"
                  :key="knob.paramName"
                  class="knob-row mb-2"
                >
                  <label class="text-caption d-block mb-1">{{ knob.Name }}</label>
                  <v-slider
                    v-if="isSliderType(knob)"
                    :model-value="getParamValue(element, knob)"
                    @update:model-value="setParamValue(element, knob, $event)"
                    :min="knob.MinValue"
                    :max="knob.MaxValue"
                    :step="knob.ValueStep || 1"
                    hide-details
                    density="compact"
                  >
                    <template #append>
                      <span class="text-caption">{{ formatParamValue(getParamValue(element, knob), knob) }}</span>
                    </template>
                  </v-slider>
                  <v-select
                    v-else-if="knob.EnumValues?.length"
                    :model-value="getParamValue(element, knob)"
                    @update:model-value="setParamValue(element, knob, $event)"
                    :items="enumItems(knob)"
                    item-title="text"
                    item-value="value"
                    density="compact"
                    hide-details
                    outlined
                  />
                  <v-text-field
                    v-else
                    :model-value="getParamValue(element, knob)"
                    @update:model-value="setParamValue(element, knob, parseFloat($event) || 0)"
                    type="number"
                    :step="knob.ValueStep || 1"
                    density="compact"
                    hide-details
                    outlined
                  >
                    <template v-if="knob.UnitType" #append-inner>
                      <span class="text-caption">{{ knob.UnitType }}</span>
                    </template>
                  </v-text-field>
                </div>
              </div>
            </template>
          </v-card>
        </div>

        <v-menu>
          <template #activator="{ props }">
            <v-btn color="primary" variant="outlined" v-bind="props" class="mt-2">
              <v-icon left icon="mdi-plus"></v-icon>
              {{ $t("presetChain.addEffect") }}
            </v-btn>
          </template>
          <v-list density="compact">
            <v-list-item
              v-for="eff in availableEffects"
              :key="eff.chainId"
              :title="eff.displayName"
              :subtitle="eff.category"
              @click="addEffect(eff.chainId)"
            />
          </v-list>
        </v-menu>

        <v-expansion-panels class="mt-3" variant="accordion">
          <v-expansion-panel>
            <v-expansion-panel-title>{{ $t("presetChain.rawJson") }}</v-expansion-panel-title>
            <v-expansion-panel-text>
              <v-textarea
                :model-value="serialized"
                @update:model-value="handleRawUpdate($event)"
                rows="6"
                outlined
                hide-details
              />
            </v-expansion-panel-text>
          </v-expansion-panel>
        </v-expansion-panels>
      </template>
    </template>
  </div>
</template>

<script>
import { formatNumber } from "@/i18n";
import {
  getEffectByChainId,
  resolveEffectAlias,
  getEffectsForInstrument,
  getDefaultDspParams,
} from "@/utils/effectsRegistry";
import { KEYS_FAMILIES, KEYS_PRESETS } from "@/tones/keysPresets";
import { buildTemplateCode, toneTemplatesFor } from "@/tones/templates";
import { getAssetBaseUrl } from "@/utils/assetBaseUrl";

/** The keys picker's entry for a chain that is none of the game's presets (one the user made in the game). */
const CUSTOM_KEYS = "__custom__";

/** The guitar / bass picker's entry for a chain that is no template (edited, imported, pasted): shown, not pickable. */
const CUSTOM_TONE = "__custom_tone__";

/** A chain as comparable text: the same preset whatever its spacing. */
function chainKey(code) {
  try {
    return JSON.stringify(JSON.parse(code));
  } catch {
    return null;
  }
}

const KEYS_PRESET_BY_CHAIN = new Map(KEYS_PRESETS.map((preset) => [JSON.stringify(preset.chain), preset]));

function serializeChain(elements) {
  const out = elements.map((el) => {
    const ep = el.effectsParams || {};
    const dsp = ep.dspParams || {};
    const payload = {
      Type: el.type || "Effect",
      ID: el.id,
      // A synth's sound in the game's sound browser: without it RHO / LTSYNTH play their default.
      ...(el.sound ? { Sound: el.sound } : {}),
      EffectsParams: {
        IsBypass: !!ep.isBypass,
        DSPParams: { ...dsp },
        // What the expression pedal moves (set in the game's preset editor, game T-470): kept as it is
        ...(ep.pedal ? { Pedal: ep.pedal } : {}),
      },
    };
    return payload;
  });
  return JSON.stringify({ Version: 3, Elements: out });
}

function parseChain(jsonStr) {
  if (!jsonStr || typeof jsonStr !== "string") {
    return { elements: [], error: null };
  }
  const trimmed = jsonStr.trim();
  if (!trimmed) {
    return { elements: [], error: null };
  }
  try {
    const parsed = JSON.parse(trimmed);
    const rawElements = Array.isArray(parsed?.Elements) ? parsed.Elements : [];
    const elements = rawElements.map((raw) => {
      const type = (raw.Type || "Effect").toString();
      // A folded effect's old ID (game T-450: a recorded cabinet is now a Model of its Studio family)
      const alias = type === "Effect" ? resolveEffectAlias(raw.ID || "") : null;
      const id = alias ? alias.chainId : raw.ID || "";
      const ep = raw.EffectsParams || {};
      const effectDef = type === "Effect" ? getEffectByChainId(id) : null;

      let dspParams = ep.DSPParams ? { ...ep.DSPParams } : {};

      if (effectDef && ep.DSPParamValues && Array.isArray(ep.DSPParamValues)) {
        const sorted = [...effectDef.knobs]
          .sort((a, b) => (a.Index ?? 0) - (b.Index ?? 0))
          .filter((knob) => !alias || knob.paramName !== "Model");
        sorted.forEach((knob, i) => {
          const val = ep.DSPParamValues[i];
          if (val !== undefined && val !== null) {
            dspParams[knob.paramName] = Number(val);
          }
        });
      }

      if (alias) {
        dspParams.Model = alias.model;
      }

      if (effectDef) {
        for (const knob of effectDef.knobs) {
          if (dspParams[knob.paramName] === undefined) {
            dspParams[knob.paramName] = knob.DefaultValue ?? 0;
          }
        }
      }

      return {
        type,
        id,
        sound: typeof raw.Sound === "string" ? raw.Sound : "",
        effectsParams: {
          isBypass: !!ep.IsBypass,
          dspParams,
          pedal: ep.Pedal && typeof ep.Pedal === "object" ? ep.Pedal : null,
        },
        effectDef,
      };
    });

    return { elements, error: null };
  } catch (e) {
    return { elements: [], error: e.message };
  }
}

export default {
  name: "PresetChainEditor",
  props: {
    modelValue: {
      type: String,
      default: "",
    },
    instrumentType: {
      type: Number,
      default: 1,
    },
  },
  // template-preset: { key, name } of the keys preset or guitar / bass template just picked, or null for keys Custom
  // (EditInstrument names the preset and keeps its template link)
  emits: ["update:modelValue", "template-preset"],
  data() {
    return {
      elements: [],
      parseError: null,
      rawOverride: null,
      CUSTOM_KEYS,
      customKeys: false,
      previewPlaying: null,
      previewAudio: null,
    };
  },
  computed: {
    /** The keys preset the chain is (an empty chain plays the game's default, the Grand Piano), else Custom. */
    selectedKeysPreset() {
      if (this.customKeys) return CUSTOM_KEYS;
      const code = (this.modelValue || "").trim();
      if (!code) return "GrandPiano";
      return KEYS_PRESET_BY_CHAIN.get(chainKey(code))?.id ?? CUSTOM_KEYS;
    },
    keysPresetItems() {
      const items = [];
      for (const family of KEYS_FAMILIES) {
        items.push({ header: true, title: this.$t(`presetChain.families.${family.id}`), value: `family:${family.id}`, props: { disabled: true } });
        for (const preset of KEYS_PRESETS.filter((p) => p.family === family.id)) {
          items.push({ title: preset.name, value: preset.id, preview: true });
        }
      }
      items.push({ header: true, title: this.$t("presetChain.keysOwn"), value: "family:own", props: { disabled: true } });
      items.push({ title: this.$t("presetChain.keysCustom"), value: CUSTOM_KEYS, preview: false });
      return items;
    },
    /** The templates of this part's instrument (bass parts get the bass ones), each with its chain as comparable text. */
    toneTemplates() {
      return toneTemplatesFor(this.instrumentType === 2 ? "bass" : "guitar").map((template) => ({
        ...template,
        chain: chainKey(buildTemplateCode(template.key)),
      }));
    },
    /** The template the chain is, Custom for any other chain, null for an empty one (the player's default preset plays). */
    selectedTone() {
      const code = (this.modelValue || "").trim();
      if (!code) return null;
      const chain = chainKey(code);
      return this.toneTemplates.find((template) => template.chain === chain)?.key ?? CUSTOM_TONE;
    },
    toneItems() {
      const items = this.toneTemplates.map((template) => ({ title: template.name, value: template.key }));
      if (this.selectedTone === CUSTOM_TONE) {
        items.push({ title: this.$t("presetChain.toneCustom"), value: CUSTOM_TONE, disabled: true });
      }
      return items;
    },
    toneHint() {
      if (this.selectedTone === null) return this.$t("presetChain.toneEmptyHint");
      if (this.selectedTone === CUSTOM_TONE) return this.$t("presetChain.toneCustomHint");
      return this.$t("presetChain.toneHint");
    },
    availableEffects() {
      return getEffectsForInstrument(this.instrumentType);
    },
    serialized() {
      return serializeChain(this.elements);
    },
  },
  watch: {
    modelValue: {
      immediate: true,
      handler(val) {
        this.rawOverride = null;
        // Back on a preset (another preset of the part, or a pasted chain that is one): the picker shows it
        if (this.customKeys && KEYS_PRESET_BY_CHAIN.has(chainKey((val || "").trim()))) this.customKeys = false;
        const { elements, error } = parseChain(val);
        this.elements = elements;
        this.parseError = error;
      },
    },
  },
  beforeUnmount() {
    this.stopPreview();
  },
  methods: {
    pickKeysPreset(value) {
      if (!value || String(value).startsWith("family:")) return;
      if (value === CUSTOM_KEYS) {
        // Keep the chain as a start: the user pastes or edits their own
        this.customKeys = true;
        this.$emit("template-preset", null);
        return;
      }
      const preset = KEYS_PRESETS.find((p) => p.id === value);
      if (!preset) return;
      this.customKeys = false;
      this.$emit("update:modelValue", buildTemplateCode(preset.key));
      this.$emit("template-preset", { key: preset.key, name: preset.name });
    },
    /** A guitar / bass template replaces the chain; its effects stay editable below. */
    pickTone(key) {
      const template = this.toneTemplates.find((t) => t.key === key);
      if (!template) return;
      this.rawOverride = null;
      this.$emit("update:modelValue", buildTemplateCode(template.key));
      this.$emit("template-preset", { key: template.key, name: template.name });
    },
    togglePreview(id) {
      if (this.previewPlaying === id) {
        this.stopPreview();
        return;
      }
      this.stopPreview();
      // One MP3 a preset (public/keys-previews)
      const audio = new Audio(`${getAssetBaseUrl()}keys-previews/${id}.mp3`);
      audio.addEventListener("ended", () => {
        if (this.previewAudio === audio) this.stopPreview();
      });
      this.previewAudio = audio;
      this.previewPlaying = id;
      audio.play().catch(() => {
        if (this.previewAudio === audio) this.stopPreview();
      });
    },
    stopPreview() {
      if (this.previewAudio) {
        this.previewAudio.pause();
        this.previewAudio = null;
      }
      this.previewPlaying = null;
    },
    getElementDisplayName(el, idx) {
      if (el.effectDef) {
        return el.effectDef.DisplayName || el.effectDef.Name || el.id;
      }
      if (el.type === "Synth") {
        return this.$t("presetChain.synthName", { id: el.id });
      }
      return this.$t("presetChain.unknownName", { id: el.id });
    },
    isSliderType(knob) {
      const t = knob.UnitType || "";
      if (t === "enum") return false;
      const range = (knob.MaxValue ?? 0) - (knob.MinValue ?? 0);
      return range <= 200 && range > 0;
    },
    getParamValue(element, knob) {
      const v = element.effectsParams?.dspParams?.[knob.paramName];
      if (v !== undefined && v !== null) return Number(v);
      return knob.DefaultValue ?? 0;
    },
    setParamValue(element, knob, value) {
      const num = typeof value === "number" ? value : parseFloat(value);
      if (!element.effectsParams.dspParams) {
        element.effectsParams.dspParams = {};
      }
      element.effectsParams.dspParams[knob.paramName] = Number.isFinite(num)
        ? num
        : knob.DefaultValue ?? 0;
      this.emitChange();
    },
    formatParamValue(val, knob) {
      const n = Number(val);
      if (!Number.isFinite(n)) return "";
      const u = knob.UnitType || "";
      if (u === "%") return this.$t("presetChain.units.percent", { value: formatNumber(Math.round(n)) });
      // Up to 4 decimals as the value has them, with the language's decimal separator.
      const digits = Math.min((String(n).split(".")[1] || "").length, 4);
      const value = formatNumber(n, digits);
      if (u === "dB") return this.$t("presetChain.units.decibel", { value });
      if (u === "Hz") return this.$t("presetChain.units.hertz", { value });
      if (u === "ms") return this.$t("presetChain.units.milliseconds", { value });
      return value;
    },
    enumItems(knob) {
      const arr = knob.EnumValues || [];
      return arr.map((item) => {
        const v = item.Item2 ?? item.value;
        const num = parseFloat(v);
        return {
          text: item.Item1 ?? item.label ?? String(item),
          value: Number.isFinite(num) ? num : v,
        };
      });
    },
    addEffect(chainId) {
      const defaults = getDefaultDspParams(chainId);
      const effectDef = getEffectByChainId(chainId);
      this.elements.push({
        type: "Effect",
        id: chainId,
        effectsParams: {
          isBypass: false,
          dspParams: { ...defaults },
        },
        effectDef,
      });
      this.emitChange();
    },
    removeElement(idx) {
      this.elements.splice(idx, 1);
      this.emitChange();
    },
    moveElement(idx, delta) {
      const next = idx + delta;
      if (next < 0 || next >= this.elements.length) return;
      const arr = [...this.elements];
      const [removed] = arr.splice(idx, 1);
      arr.splice(next, 0, removed);
      this.elements = arr;
      this.emitChange();
    },
    emitChange() {
      this.rawOverride = null;
      this.$emit("update:modelValue", this.serialized);
    },
    handleRawUpdate(val) {
      this.rawOverride = val;
      const { elements, error } = parseChain(val);
      if (!error) {
        this.elements = elements;
        this.parseError = null;
        this.rawOverride = null;
        this.$emit("update:modelValue", val.trim());
      } else {
        this.parseError = error;
      }
    },
  },
};
</script>

<style scoped>
.preset-raw-json {
  font-size: 12px;
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-all;
}
.knob-row label {
  min-width: 100px;
}
</style>
