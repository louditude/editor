<template>
  <div class="preset-chain-editor">
    <!-- Piano: raw only -->
    <template v-if="instrumentType === 0">
      <p class="text-caption text-medium-emphasis mb-2">
        {{ $t("presetChain.pianoComingSoon") }}
      </p>
      <v-textarea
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

    <!-- Guitar / Bass: visual editor -->
    <template v-else>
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
  getEffectsForInstrument,
  getDefaultDspParams,
} from "@/utils/effectsRegistry";

function serializeChain(elements) {
  const out = elements.map((el) => {
    const ep = el.effectsParams || {};
    const dsp = ep.dspParams || {};
    const payload = {
      Type: el.type || "Effect",
      ID: el.id,
      EffectsParams: {
        IsBypass: !!ep.isBypass,
        DSPParams: { ...dsp },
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
      const id = raw.ID || "";
      const type = (raw.Type || "Effect").toString();
      const ep = raw.EffectsParams || {};
      const effectDef = type === "Effect" ? getEffectByChainId(id) : null;

      let dspParams = ep.DSPParams ? { ...ep.DSPParams } : {};

      if (effectDef && ep.DSPParamValues && Array.isArray(ep.DSPParamValues)) {
        const sorted = [...effectDef.knobs].sort((a, b) => (a.Index ?? 0) - (b.Index ?? 0));
        sorted.forEach((knob, i) => {
          const val = ep.DSPParamValues[i];
          if (val !== undefined && val !== null) {
            dspParams[knob.paramName] = Number(val);
          }
        });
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
        effectsParams: {
          isBypass: !!ep.IsBypass,
          dspParams,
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
  emits: ["update:modelValue"],
  data() {
    return {
      elements: [],
      parseError: null,
      rawOverride: null,
    };
  },
  computed: {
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
        const { elements, error } = parseChain(val);
        this.elements = elements;
        this.parseError = error;
      },
    },
  },
  methods: {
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
