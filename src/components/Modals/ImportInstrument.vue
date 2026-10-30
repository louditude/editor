<template>
  <v-dialog v-model="isVisible" max-width="800px">
    <v-card>
      <v-card-title>{{ $t("importPart.title") }}</v-card-title>
      <v-card-text>
        <v-file-input
            v-if="step === 1"
            :label="$t('importPart.scoreFile')"
            accept=".gp,.gp7,.gp5,.gpx,.gp3,.gp4,.xml,.musicxml"
            v-model="musicXmlFile"
            outlined
            required
            @change="parseTracks"
        ></v-file-input>
        <v-select
            v-if="step === 2"
            :label="$t('importPart.scoreTrack')"
            :items="trackItems"
            v-model="music_xml_track"
            item-title="title"
            item-value="value"
            outlined
            required
        ></v-select>
        <v-select
            v-if="step === 2 && music_xml_track !== null"
            :label="$t('importPart.type')"
            :items="instrumentTypes"
            v-model="instrument_type"
            item-title="text"
            item-value="value"
            outlined
        ></v-select>
        <AdvancedSection v-if="step === 2">
          <v-checkbox
              v-model="hideDynamics"
              :label="$t('importPart.hideDynamics')"
              hide-details
          ></v-checkbox>
        </AdvancedSection>
      </v-card-text>
      <v-card-actions>
        <v-spacer></v-spacer>
        <v-btn @click="cancel">{{ $t("common.cancel") }}</v-btn>
        <v-btn v-if="step === 1" color="primary" @click="toStep2" :disabled="!musicXmlFile">
          {{ $t("importPart.continue") }}
        </v-btn>
        <v-btn v-if="step === 2" color="primary" @click="finishImport" :disabled="!musicXmlFile || (instrument_type === null)">
          {{ $t("importPart.import") }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
import { projectStore } from "@/store/project";
import { ScoreLoaderService } from "@/services/ScoreLoaderService";
import { scoreService } from "@/services/ScoreService";
import { importTrackToProject } from "@/services/ScoreImportService";
import { Tuning } from "@/utils/tuning";
import { isPercussionTrack } from "@/services/drums/drumHits";
import { INSTRUMENT_TYPE } from "@/constants/instrumentTypes";
import AdvancedSection from "@/components/AdvancedSection.vue";

export default {
  components: { AdvancedSection },
  props: {
    visible: Boolean,
  },
  data() {
    return {
      step: 1,
      isVisible: this.visible, // Create local visibility state
      musicXmlFile: null,
      originalXmlContent: null,
      filteredXmlContent: null,
      trackOptions: [],
      music_xml_track: 0,
      instrument_type: null,
      tuning: [40, 45, 50, 55, 59, 64],
      tunerHz: 440,
      sheetH: 0,
      sheetW: 0,
      hideDynamics: false,
    };
  },
  watch: {
    visible(val) {
      this.audioFile = null;
      this.description = "";
      this.isVisible = val; // Sync prop with local state
      this.step = 1;
      this.hideDynamics = false;
      if(!val) {
        this.musicXmlFile = null;
        this.filteredXmlContent = null;
        this.originalXmlContent = null;
        // The track list belongs to the file it was parsed from: kept, the next open (another file
        // picked, another project) listed the old file's tracks and imported by their index.
        this.trackOptions = [];
        this.music_xml_track = null;
      } else {
        const existingScoreFile = projectStore.getScoreFile();
        if(existingScoreFile) {
          // Straight to the track list of the project's score (parsed again: the list is reset on close).
          this.musicXmlFile = existingScoreFile;
          this.toStep2();
        }
      }
    },
    music_xml_track(val) {
      this.instrument_type = null;
      this.hideDynamics = false;
    },
    instrument_type(value) {
      if(value!== null) {
        this.tuning = this.trackOptions[this.music_xml_track].tuning
        if (value === 1 || value === 2) {
          this.hideDynamics = true;
        } else {
          this.hideDynamics = false;
        }
      }
    },
    isVisible(val) {
      if (!val) this.$emit("close"); // Emit event when dialog is closed
    },
    hideDynamics() {
      this.updateFilteredXmlContent();
    },
  },
  computed: {
    /** Score tracks without a name are numbered here, so the number follows the language. */
    trackItems() {
      return this.trackOptions.map((option) => ({
        ...option,
        title: option.title || this.$t("importPart.trackFallback", { n: option.value + 1 }),
      }));
    },
    instrumentTypes: function () {
      if (this.trackOptions[this.music_xml_track]?.isPercussion) {
        return [{text: this.$t("editPart.types.drums"), value: INSTRUMENT_TYPE.DRUMS}];
      }
      if (this.trackOptions[this.music_xml_track]) {
        let len = this.trackOptions[this.music_xml_track].tuning.length;
        switch (len) {
          case 6 :
            return [{text: this.$t("editPart.types.guitar"), value: 1}];
          case 4 :
            return [{text: this.$t("editPart.types.bass"), value: 2}];
        }
      }
      return [{text: this.$t("editPart.types.piano"), value: 0}];
    },
    audioOptions: function() {
      let out = [{value: -1, text: this.$t("importPart.noAudioReference")}];
      projectStore._audios.forEach((audio, index) => {
        out.push({
          text: audio.description || this.$t("editTrack.fallbackName", { n: index + 1 }),
          value: index
        })});
      return out;
    },
    getStringCount: function () {
      let count = 0;
      switch (this.instrument_type){
        case 1:
          count = 6;
          break;
        case 2:
          count = 4;
          break;
        default:
          count = 0;
      }
      return count;
    }
  },
  methods: {
    tuningUpdate(value) {
      //alert(JSON.stringify(value));
    },
    frequencyUpdate(value) {
      //alert(JSON.stringify(value));
    },
    cancel() {
      this.$emit("close");
      this.clear();
    },
    clear(){
      /*this.step = 1;
      this.musicXmlFile = null;
      this.originalXmlContent = null;
      this.filteredXmlContent = null;
      this.trackOptions = [];
      this.instrument_type = 0;
      this.instrument.audio_id = -1;
      this.instrument.difficulty = 0;
      this.instrument.music_xml_file = "";
      this.instrument.json = "";
      this.instrument.description = "";
      this.instrument.sheetH = 0;
      this.instrument.sheetW = 0;*/
    },
    resolveSelectedFile(event, loadfile = null) {
      if (loadfile instanceof Blob) {
        return loadfile;
      }
      if (event instanceof Blob) {
        return event;
      }
      if (Array.isArray(event)) {
        return event[0] || null;
      }
      if (event?.target?.files?.[0]) {
        return event.target.files[0];
      }
      if (this.musicXmlFile instanceof Blob) {
        return this.musicXmlFile;
      }
      return null;
    },
    async parseTracks(event, loadfile) {
      this.instrument_type = null;
      const file = this.resolveSelectedFile(event, loadfile);
      if (!file) {
        this.trackOptions = [];
        this.originalXmlContent = null;
        this.filteredXmlContent = null;
        return;
      }
      this.trackOptions = [];

      const fileName = file.name.toLowerCase();
      const isMusicXml = fileName.endsWith('.xml') || fileName.endsWith('.musicxml');

      if (isMusicXml) {
        // For MusicXML use the legacy parsing path
        const reader = new FileReader();
        await new Promise((resolve) => {
          reader.onload = (e) => {
            const parser = new DOMParser();
            this.originalXmlContent = e.target.result;
            this.updateFilteredXmlContent();

            const doc = parser.parseFromString(e.target.result, "application/xml");
            const scoreParts = doc.getElementsByTagName("score-part");

            this.trackOptions = Array.from(scoreParts).map((scorePart, index) => {
              const partId = scorePart.getAttribute("id");
              const title = scorePart.getElementsByTagName("part-name")[0]?.textContent || null;

              // Find the corresponding <part> by ID and extract tuning using Tuning utility class
              let tuning = [];
              if (partId) {
                try {
                  const tuningDetector = new Tuning();
                  tuning = tuningDetector.detect(e.target.result, partId);
                } catch (err) {
                  console.warn('Failed to extract tuning from MusicXML:', err);
                }
              }
              // Unpitched notes make a drum part.
              const part = partId ? Array.from(doc.getElementsByTagName("part")).find((p) => p.getAttribute("id") === partId) : null;
              const isPercussion = Boolean(part && part.getElementsByTagName("unpitched").length);
              return {
                title,
                value: index,
                tuning: isPercussion ? [] : tuning,
                isPercussion,
              };
            });

            if (!this.trackOptions.length) {
              alert(this.$t("importPart.errors.wrongMusicXml"));
              this.musicXmlFile = null;
            } else {
              this.music_xml_track = this.trackOptions[0].value;
            }
            resolve();
          };
          reader.onerror = () => {
            alert(this.$t("importPart.errors.readMusicXmlFailed"));
            this.musicXmlFile = null;
            this.trackOptions = [];
            resolve();
          };
          reader.readAsText(file);
        });
      } else {
        // For other formats (GP, GP5, GPX, GP3, GP4) use AlphaTab
        const loader = new ScoreLoaderService();
        try {
          const arrayBuffer = await file.arrayBuffer();
          await loader.loadScore(arrayBuffer);

          const score = loader.getScore();
          if (!score || !score.tracks) {
            throw new Error('Failed to load score');
          }

          this.trackOptions = score.tracks.map((track, index) => {
            // Extract tuning from the track
            let tuning = [];
            if (track.staves && track.staves.length > 0 && track.staves[0].tuning) {
              const staffTuning = track.staves[0].tuning;
              // Convert to HIGH-to-LOW order
              for (let i = staffTuning.length - 1; i >= 0; i--) {
                tuning.push(staffTuning[i]);
              }
            }

            const isPercussion = isPercussionTrack(track);
            return {
              title: track.name || null,
              value: index,
              tuning: tuning.length > 0 && !isPercussion ? tuning : [],
              isPercussion
            };
          });

          if (!this.trackOptions.length) {
            alert(this.$t("importPart.errors.noTracks"));
            this.musicXmlFile = null;
          } else {
            this.music_xml_track = this.trackOptions[0].value;
          }

        } catch (error) {
          console.error('Error parsing score file:', error);
          alert(this.$t("importPart.errors.parseFailed", { error: error.message }));
          this.musicXmlFile = null;
          this.trackOptions = [];
        } finally {
          loader.clear();
        }
      }
    },
    importInstrument() {
      this.step = 3;
    },
    async toStep2() {
      if (!this.trackOptions.length && this.musicXmlFile) {
        await this.parseTracks(null, this.musicXmlFile);
      }
      if (this.trackOptions.length) {
        this.step = 2;
      }
    },
    async finishImport() {
      const scoreFile = this.musicXmlFile;
      this.$emit("close");
      this.$emit("loading",true);
      
      let fileForImport = this.musicXmlFile;
      const fileName = this.musicXmlFile.name.toLowerCase();
      const isMusicXml = fileName.endsWith('.xml') || fileName.endsWith('.musicxml');
      
      // For MusicXML, dynamics can be filtered out
      if (isMusicXml && this.hideDynamics && this.originalXmlContent) {
        const sanitisedXml = this.filteredXmlContent || this.stripDynamicsBlocks(this.originalXmlContent);
        fileForImport = new Blob([sanitisedXml], { type: "application/xml" });
      }
      
      let fileUrl = null;
      try {
        fileUrl = URL.createObjectURL(fileForImport);
        await importTrackToProject({
          source: fileUrl,
          trackIndex: this.music_xml_track,
          instrumentType: this.instrument_type,
        });
      } catch (error) {
        console.error("Instrument import failed:", error);
        alert(this.$t("importPart.errors.importFailed", { error: error?.message || error }));
        return;
      } finally {
        if (fileUrl) {
          URL.revokeObjectURL(fileUrl);
        }
        scoreService.clear();
        this.$emit("loading",false);
      }
      // The project keeps one score file (may be GP, GP5, GPX, GP3, GP4 or MusicXML): the newest. Parts imported
      // from the file it replaces lose their track link (`scoreTracks`), so a sheet re-render finds their tracks by
      // the notes instead of reading the wrong tracks of the new file.
      if (projectStore.getScoreFile() !== scoreFile) {
        projectStore.getInstruments().slice(0, -1).forEach((instrument) => {
          instrument.scoreTracks = [];
        });
      }
      projectStore.setScoreFile(scoreFile, scoreFile.name);
      this.$emit("edit",projectStore._instruments.length - 1);
    },
    updateFilteredXmlContent() {
      if (!this.originalXmlContent) {
        this.filteredXmlContent = null;
        return;
      }
      if (!this.hideDynamics) {
        this.filteredXmlContent = this.originalXmlContent;
        return;
      }
      this.filteredXmlContent = this.stripDynamicsBlocks(this.originalXmlContent);
    },
    stripDynamicsBlocks(xmlString) {
      if (!xmlString) {
        return xmlString;
      }
      // Remove every <dynamics>...</dynamics> block so the import ignores dynamic markings
      return xmlString.replace(/<dynamics[\s\S]*?<\/dynamics>/gi, "");
    },
  },
};
</script>
