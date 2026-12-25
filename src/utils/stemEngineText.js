/** What the stem engine says about itself, in the editor's language (StemSplit.vue, BatchImport.vue). */
import { formatNumber } from "@/i18n";
import { errorText } from "@/i18n/errors";
import { t } from "@/i18n/t";

/** Engine package sets (src/stemEngine/engine.js VARIANTS) -> stemEngine.variants.* */
const VARIANT_KEYS = { "win-x64-cuda": "nvidiaGpu", "win-x64-cpu": "cpu", "linux-x64-cuda": "nvidiaGpu", "linux-x64-cpu": "cpu", "mac-arm64": "appleSilicon", "mac-x64": "intelMac" };

/** Install steps with a label (stemEngine.install.*; `step` of engine.js installEngine's progress). */
const INSTALL_STEPS = ["starting", "installer", "python", "engine", "verify", "bestModel", "fastModel", "ready"];

// torch ("not enough memory", "CUDA out of memory"), ffmpeg ("Cannot allocate memory"), Python (MemoryError)
// and Windows' silent crash (0xC0000005, exit code 3221225477): seen with ~6 GB of memory free.
const LOW_MEMORY_ERROR = /memory|allocat|0xC0000005|3221225477|-1073741819/i;

/** Does the engine's own English text read like a lack of memory (RAM or video memory)? */
export const isLowMemory = (text) => LOW_MEMORY_ERROR.test(text);

/** Why a split failed, in one line. */
export const splitErrorText = (error) => (isLowMemory(error?.message) ? `${t("stems.lowMemory")} ${t("stems.lowMemoryAdvice")}` : errorText(error, t("stems.unknownError")));

/** "NVIDIA GPU acceleration", "CPU" ... for an engine package set; `fallback` for one without a label. */
export function variantText(variant, fallback) {
  const key = VARIANT_KEYS[variant];
  return key ? t(`stemEngine.variants.${key}`) : fallback || "";
}

/** "3,6 GB", "750 MB" (choice.js formatBytes, with the language's decimal separator). */
export function bytesText(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return t("stems.megabytes", { value: formatNumber(0) });
  if (bytes >= 1e9) return t("stems.gigabytes", { value: formatNumber(bytes / 1e9, 1) });
  return t("stems.megabytes", { value: formatNumber(Math.max(1, Math.round(bytes / 1e6))) });
}

/** What the installation is doing now. */
export function installText({ step, params, label }) {
  return INSTALL_STEPS.includes(step) ? t(`stemEngine.install.${step}`, { variant: variantText(params?.variant, "") }) : label;
}

/** "1.2 GB of 2.9 GB" */
export const installAmountText = ({ done, total }) => t("stems.installAmount", { done: bytesText(done), total: bytesText(total) });
