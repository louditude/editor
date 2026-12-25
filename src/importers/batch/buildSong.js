/** A draft as a finished song file, through the one project the editor has: nothing may be open while this runs. */
import { editorService, buildProjectZipFromStore } from "@/EditorService";
import { importSongDraft } from "@/importers/SongDraftImportService";
import { t } from "@/i18n/t";

export async function buildSong(draft, onProgress) {
  try {
    // The chords it finds from the notes stay, as with "Keep" after a single import.
    await importSongDraft(draft, onProgress);
    onProgress(t("importers.batch.saving"));
    return await buildProjectZipFromStore();
  } finally {
    editorService.clear();
  }
}
