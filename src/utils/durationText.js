import { t } from "@/i18n/t";

/**
 * "about 2 h 30 min", "about 15 min", "under a minute" in the editor's language. src/stemEngine/choice.js
 * formatDuration is the English copy for Node, which has no translator.
 */
export function durationText(seconds) {
  if (!Number.isFinite(seconds) || seconds < 60) return t("stems.duration.underMinute");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t("stems.duration.minutes", { minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? t("stems.duration.hoursMinutes", { hours, minutes: rest }) : t("stems.duration.hours", { hours });
}
