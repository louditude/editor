/**
 * Effect registry for preset chain editor.
 * Maps effects.json metadata to chain IDs (DspEffect_X).
 */
import effectsData from "@/../docs/effects.json";

const EFFECT_PREFIX = "Effect_";
const CHAIN_PREFIX = "DspEffect_";

/** @type {Map<string, object>} by chain ID (DspEffect_X) */
const byChainId = new Map();

/** @type {Map<string, object>} by effects.json Key (Effect_X) */
const byEffectKey = new Map();

/** @type {Map<string, {chainId: string, model: number}>} folded effect (DspEffect_X and Effect_X) -> the effect playing it */
const aliases = new Map();

// Build indices and normalize knobs with short param names
for (const effect of effectsData) {
  if (!effect || !effect.Key) continue;

  const chainId = effect.Key.startsWith(EFFECT_PREFIX)
    ? CHAIN_PREFIX + effect.Key.slice(EFFECT_PREFIX.length)
    : effect.Key;

  const normalized = {
    ...effect,
    chainId,
    knobs: (effect.Knobs || []).map((knob) => {
      const shortName = knob.Key?.includes("_")
        ? knob.Key.split("_").pop()
        : knob.Name;
      return {
        ...knob,
        paramName: shortName,
      };
    }),
  };

  byChainId.set(chainId, normalized);
  byEffectKey.set(effect.Key, normalized);
  for (const alias of effect.Aliases || []) {
    const target = { chainId, model: alias.Model };
    aliases.set(alias.Key, target);
    aliases.set(CHAIN_PREFIX + alias.Key.slice(EFFECT_PREFIX.length), target);
  }
}

/**
 * An effect folded into another (game T-450, ADR 0135: the ten recorded guitar cabinets became Models of the Studio
 * cabinet families; effects.json "Aliases"): the effect that plays it and the Model it plays, or null. Its values are
 * the family's without Model (by name, or by index in that order).
 * @param {string} chainId e.g. DspEffect_CabCitrus412
 * @returns {{chainId: string, model: number}|null}
 */
export function resolveEffectAlias(chainId) {
  if (!chainId || typeof chainId !== "string") return null;
  const trimmed = chainId.trim();
  if (byChainId.has(trimmed) || byEffectKey.has(trimmed)) return null;
  return aliases.get(trimmed) ?? null;
}

/**
 * Get effect metadata by chain ID (e.g. DspEffect_StudioCompressor or Effect_StudioCompressor).
 * @param {string} chainId
 * @returns {object|null}
 */
export function getEffectByChainId(chainId) {
  if (!chainId || typeof chainId !== "string") return null;
  const trimmed = chainId.trim();
  return byChainId.get(trimmed) ?? byEffectKey.get(trimmed) ?? null;
}

/**
 * Get effect metadata by effects.json Key (e.g. Effect_StudioCompressor).
 * @param {string} effectKey
 * @returns {object|null}
 */
export function getEffectByKey(effectKey) {
  if (!effectKey || typeof effectKey !== "string") return null;
  return byEffectKey.get(effectKey.trim()) ?? null;
}

/**
 * Get chain ID from effects.json Key.
 * @param {string} effectKey
 * @returns {string}
 */
export function effectKeyToChainId(effectKey) {
  const effect = getEffectByKey(effectKey);
  return effect?.chainId ?? effectKey;
}

/**
 * Get effects available for instrument type.
 * @param {number} instrumentType 0=piano, 1=guitar, 2=bass
 * @returns {Array<{chainId: string, displayName: string, category: string, type: string}>}
 */
export function getEffectsForInstrument(instrumentType) {
  const isBass = instrumentType === 2;
  const isGuitar = instrumentType === 1;

  if (!isBass && !isGuitar) {
    return [];
  }

  const result = [];
  for (const effect of byChainId.values()) {
    if (effect.Bass && !isBass) continue;
    if (!effect.Bass && !isGuitar) continue;

    result.push({
      chainId: effect.chainId,
      displayName: effect.DisplayName || effect.Name || effect.chainId,
      category: effect.Category || "Other",
      type: effect.Type || "Effect",
    });
  }

  result.sort((a, b) => {
    const cat = (a.category || "").localeCompare(b.category || "");
    if (cat !== 0) return cat;
    return (a.displayName || "").localeCompare(b.displayName || "");
  });

  return result;
}

/**
 * Build default DSPParams from effect definition.
 * @param {string} chainId
 * @returns {Record<string, number>}
 */
export function getDefaultDspParams(chainId) {
  const effect = getEffectByChainId(chainId);
  if (!effect?.knobs) return {};

  const params = {};
  for (const knob of effect.knobs) {
    const val = knob.DefaultValue;
    params[knob.paramName] = typeof val === "number" ? val : Number(val) || 0;
  }
  return params;
}
