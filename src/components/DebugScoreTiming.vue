<template>
  <div class="debug-score-timing">
    <v-card>
      <v-card-title>Debug: Score Timing & Cursor Position</v-card-title>
      <v-card-text>
        <!-- File Upload -->
        <v-file-input
          v-model="scoreFile"
          label="Select GP5 file"
          accept=".gp5,.gpx,.gp3,.gp4"
          @change="handleFileSelect"
          prepend-icon="mdi-file-music"
        ></v-file-input>

        <!-- Track Selection -->
        <v-select
          v-if="tracks.length > 0"
          v-model="selectedTrackIndex"
          :items="tracks"
          item-title="name"
          item-value="index"
          label="Select Track"
          @update:model-value="onTrackChange"
        ></v-select>

        <!-- Status -->
        <v-alert v-if="status" :type="statusType" class="mt-4">
          {{ status }}
        </v-alert>

        <!-- Error -->
        <v-alert v-if="error" type="error" class="mt-4">
          {{ error }}
        </v-alert>

        <!-- AlphaTab Container -->
        <div ref="alphatabContainer" class="alphatab-container mt-4"></div>

        <!-- Debug Info -->
        <v-expansion-panels v-if="debugInfo" class="mt-4">
          <v-expansion-panel title="Score Info">
            <v-expansion-panel-text>
              <div><strong>Title:</strong> {{ debugInfo.scoreTitle }}</div>
              <div><strong>Artist:</strong> {{ debugInfo.scoreArtist }}</div>
              <div><strong>Tracks:</strong> {{ debugInfo.tracksCount }}</div>
              <div><strong>Selected Track:</strong> {{ debugInfo.selectedTrackName }}</div>
              <div><strong>Tempo:</strong> {{ debugInfo.tempo }} BPM</div>
              <div><strong>Time Signature:</strong> {{ debugInfo.timeSignature }}</div>
            </v-expansion-panel-text>
          </v-expansion-panel>

          <v-expansion-panel title="Tick Cache Info">
            <v-expansion-panel-text>
              <div><strong>Total Ticks:</strong> {{ debugInfo.totalTicks }}</div>
              <div><strong>Duration (seconds):</strong> {{ debugInfo.durationSeconds?.toFixed(2) }}</div>
              <div><strong>Ticks per Quarter:</strong> {{ debugInfo.ticksPerQuarter }}</div>
            </v-expansion-panel-text>
          </v-expansion-panel>

          <v-expansion-panel title="Notes (first 20)">
            <v-expansion-panel-text>
              <div v-for="(note, idx) in debugInfo.notes?.slice(0, 20)" :key="idx" class="note-debug-item">
                <div><strong>Note {{ idx + 1 }}:</strong></div>
                <div>String: {{ note.string }}, Fret: {{ note.fret }}</div>
                <div>Start Time: {{ note.startTime?.toFixed(3) }}s (tick: {{ note.startTick }})</div>
                <div>Duration: {{ note.duration?.toFixed(3) }}s (tick: {{ note.durationTicks }})</div>
                <div>End Time: {{ note.endTime?.toFixed(3) }}s</div>
                <div>MIDI: {{ note.midi }}</div>
                <v-divider v-if="idx < 19" class="my-2"></v-divider>
              </div>
              <div v-if="debugInfo.notes?.length > 20" class="mt-2">
                ... and {{ debugInfo.notes.length - 20 }} more notes
              </div>
            </v-expansion-panel-text>
          </v-expansion-panel>

          <v-expansion-panel title="Measures">
            <v-expansion-panel-text>
              <div v-for="(measure, idx) in debugInfo.measures?.slice(0, 10)" :key="idx" class="measure-debug-item">
                <div><strong>Measure {{ idx + 1 }}:</strong></div>
                <div>Start Time: {{ measure.startTime?.toFixed(3) }}s (tick: {{ measure.startTick }})</div>
                <div>End Time: {{ measure.endTime?.toFixed(3) }}s (tick: {{ measure.endTick }})</div>
                <div>Duration: {{ measure.duration?.toFixed(3) }}s</div>
                <v-divider v-if="idx < 9" class="my-2"></v-divider>
              </div>
              <div v-if="debugInfo.measures?.length > 10" class="mt-2">
                ... and {{ debugInfo.measures.length - 10 }} more measures
              </div>
            </v-expansion-panel-text>
          </v-expansion-panel>

          <v-expansion-panel title="Beats (first 20)">
            <v-expansion-panel-text>
              <div v-for="(beat, idx) in debugInfo.beats?.slice(0, 20)" :key="idx" class="beat-debug-item">
                <div><strong>Beat {{ idx + 1 }}:</strong></div>
                <div>Start Time: {{ beat.startTime?.toFixed(3) }}s</div>
                <div>Measure: {{ beat.measure }}</div>
                <v-divider v-if="idx < 19" class="my-2"></v-divider>
              </div>
              <div v-if="debugInfo.beats?.length > 20" class="mt-2">
                ... and {{ debugInfo.beats.length - 20 }} more beats
              </div>
            </v-expansion-panel-text>
          </v-expansion-panel>

          <v-expansion-panel title="Cursor Position Debug">
            <v-expansion-panel-text>
              <div class="mb-4">
                <v-btn @click="testCursorAtTime(0)" class="mr-2">Test at 0s</v-btn>
                <v-btn @click="testCursorAtTime(5)" class="mr-2">Test at 5s</v-btn>
                <v-btn @click="testCursorAtTime(10)" class="mr-2">Test at 10s</v-btn>
                <v-btn @click="testCursorAtTime(20)" class="mr-2">Test at 20s</v-btn>
              </div>
              <v-text-field
                v-model.number="testTime"
                label="Test Time (seconds)"
                type="number"
                step="0.1"
                class="mb-2"
              ></v-text-field>
              <v-btn @click="testCursorAtTime(testTime)" class="mb-4">Test Cursor at Time</v-btn>
              
              <div v-if="cursorDebugInfo">
                <div><strong>Time:</strong> {{ cursorDebugInfo.time }}s</div>
                <div><strong>Tick:</strong> {{ cursorDebugInfo.tick }}</div>
                <div><strong>Measure Index:</strong> {{ cursorDebugInfo.measureIndex }}</div>
                <div><strong>Beat Index:</strong> {{ cursorDebugInfo.beatIndex }}</div>
                <div><strong>Note Index:</strong> {{ cursorDebugInfo.noteIndex }}</div>
                <div><strong>Current Note:</strong> {{ cursorDebugInfo.currentNote ? `String ${cursorDebugInfo.currentNote.string}, Fret ${cursorDebugInfo.currentNote.fret}` : 'None' }}</div>
              </div>
            </v-expansion-panel-text>
          </v-expansion-panel>
        </v-expansion-panels>
      </v-card-text>
    </v-card>
  </div>
</template>

<script>
import { ref, onMounted, onUnmounted } from 'vue';
import { AlphaTabApi } from '@coderline/alphatab';
import { ScoreLoaderService } from '@/services/ScoreLoaderService';
import { ScoreDataExtractor } from '@/services/ScoreDataExtractor';

export default {
  name: 'DebugScoreTiming',
  setup() {
    const alphatabContainer = ref(null);
    const scoreFile = ref(null);
    const selectedTrackIndex = ref(0);
    const tracks = ref([]);
    const status = ref('');
    const statusType = ref('info');
    const error = ref('');
    const debugInfo = ref(null);
    const cursorDebugInfo = ref(null);
    const testTime = ref(0);

    let api = null;
    let loader = null;
    let extractor = null;
    let currentScore = null;
    let currentTickCache = null;

    onMounted(() => {
      loader = new ScoreLoaderService();
      extractor = new ScoreDataExtractor();
    });

    onUnmounted(() => {
      if (api) {
        api.destroy();
        api = null;
      }
      if (loader) {
        loader.clear();
        loader = null;
      }
    });

    async function handleFileSelect(event) {
      error.value = '';
      status.value = 'Loading file...';
      statusType.value = 'info';

      const file = event.target?.files?.[0] || scoreFile.value;
      if (!file) {
        return;
      }

      try {
        // Initialize AlphaTab
        if (!alphatabContainer.value) {
          error.value = 'Container not ready';
          return;
        }

        await loader.initialize(alphatabContainer.value);
        api = loader.getApi();

        // Load score
        const arrayBuffer = await file.arrayBuffer();
        await loader.loadScore(arrayBuffer);

        currentScore = loader.getScore();
        currentTickCache = api.tickCache;

        if (!currentScore || !currentTickCache) {
          throw new Error('Failed to load score or tickCache');
        }

        // Get tracks
        tracks.value = currentScore.tracks.map((track, index) => ({
          index,
          name: track.name || `Track ${index + 1}`
        }));

        if (tracks.value.length > 0) {
          selectedTrackIndex.value = 0;
          await loadTrackData(0);
        }

        status.value = 'File loaded successfully';
        statusType.value = 'success';
      } catch (err) {
        console.error('Error loading file:', err);
        error.value = err.message || 'Failed to load file';
        status.value = 'Error loading file';
        statusType.value = 'error';
      }
    }

    async function loadTrackData(trackIndex) {
      try {
        const track = currentScore.tracks[trackIndex];
        if (!track) {
          throw new Error(`Track ${trackIndex} not found`);
        }
        window.debugTrack = track;

        // Use ScoreDataExtractor to extract all data (same as ScoreService does)
        const tuning = extractor.extractTuning(track);
        const notesRaw = extractor.extractNotes(track, currentScore, currentTickCache, tuning);
        const measuresRaw = extractor.extractMeasures(currentScore, currentTickCache);
        const beatsRaw = extractor.extractBeats(currentScore, currentTickCache);

        // Get score info
        const tempo = currentScore.tempo || 120;
        const timeSignature = currentScore.timeSignature || '4/4';
        const ticksPerQuarter = currentScore.ticksPerQuarter || 480;

        // Calculate total duration
        const totalTicks = currentTickCache?.endTick || 0;
        const durationSeconds = totalTicks / (ticksPerQuarter * (tempo / 60));

        // Process notes - extract from groups and flatten (for display)
        const notesFlat = [];
        notesRaw.forEach((noteGroup) => {
          if (noteGroup.g && Array.isArray(noteGroup.g)) {
            noteGroup.g.forEach(note => {
              notesFlat.push({
                string: note.string,
                fret: note.fret,
                midi: note.midi,
                startTime: note.time || 0,
                duration: note.duration || 0,
                endTime: (note.time || 0) + (note.duration || 0),
                measure: note.measure
              });
            });
          }
        });

        // Process measures - convert array of times to objects with start/end (for display)
        const measuresProcessed = [];
        for (let i = 0; i < measuresRaw.length; i++) {
          const startTime = measuresRaw[i];
          const endTime = i + 1 < measuresRaw.length ? measuresRaw[i + 1] : durationSeconds;
          
          // Get ticks from masterBar
          let startTick = 0;
          let endTick = 0;
          if (currentScore.masterBars && currentScore.masterBars[i]) {
            const masterBarLookup = currentTickCache.getMasterBar(currentScore.masterBars[i]);
            if (masterBarLookup) {
              startTick = masterBarLookup.start;
              endTick = masterBarLookup.end;
            }
          }

          measuresProcessed.push({
            index: i,
            startTime: startTime,
            endTime: endTime,
            duration: endTime - startTime,
            startTick: startTick,
            endTick: endTick
          });
        }

        // Process beats - flatten beats array from extractBeats (for display)
        const beatsFlat = [];
        beatsRaw.forEach((beatGroup, groupIndex) => {
          if (beatGroup.data && Array.isArray(beatGroup.data)) {
            beatGroup.data.forEach((beatTime, beatIndex) => {
              beatsFlat.push({
                index: beatsFlat.length,
                startTime: beatTime,
                measure: groupIndex
              });
            });
          }
        });

        // Build debug info
        debugInfo.value = {
          scoreTitle: currentScore.title || 'Unknown',
          scoreArtist: currentScore.artist || 'Unknown',
          tracksCount: currentScore.tracks?.length || 0,
          selectedTrackName: track.name || `Track ${trackIndex}`,
          tempo,
          timeSignature,
          totalTicks,
          durationSeconds,
          ticksPerQuarter,
          notes: notesFlat,
          measures: measuresProcessed,
          beats: beatsFlat
        };

        // Render track
        if (api.tracks && api.tracks.length > trackIndex) {
          // Configure staff for non-piano
          if (track.staves && track.staves.length > 0) {
            track.staves.forEach(staff => {
              if (staff) {
                staff.showTablature = true;
                staff.showStandardNotation = false;
              }
            });
          }

          api.renderTracks([api.tracks[trackIndex]]);
        } else {
          api.render();
        }

        status.value = `Track ${trackIndex} loaded`;
        statusType.value = 'success';
      } catch (err) {
        console.error('Error loading track data:', err);
        error.value = err.message || 'Failed to load track data';
        status.value = 'Error loading track data';
        statusType.value = 'error';
      }
    }

    async function onTrackChange(trackIndex) {
      await loadTrackData(trackIndex);
    }

    function testCursorAtTime(timeInSeconds) {
      if (!currentTickCache || !debugInfo.value) {
        error.value = 'Score not loaded';
        return;
      }

      try {
        // Use extractor's ticksToSeconds in reverse - find tick for time
        const ticksPerQuarter = debugInfo.value.ticksPerQuarter;
        const tempo = debugInfo.value.tempo;
        
        // Simple approximation - better would be to use extractor.ticksToSeconds in reverse
        const ticksPerSecond = ticksPerQuarter * (tempo / 60);
        const targetTick = Math.floor(timeInSeconds * ticksPerSecond);

        // Find measure by time
        let measureIndex = -1;
        for (let i = 0; i < debugInfo.value.measures.length; i++) {
          const measure = debugInfo.value.measures[i];
          if (timeInSeconds >= measure.startTime && timeInSeconds < measure.endTime) {
            measureIndex = i;
            break;
          }
        }

        // Find beat by time (beats from extractBeats are just time points)
        let beatIndex = -1;
        for (let i = 0; i < debugInfo.value.beats.length; i++) {
          const beat = debugInfo.value.beats[i];
          const nextBeat = i + 1 < debugInfo.value.beats.length ? debugInfo.value.beats[i + 1] : null;
          const beatEndTime = nextBeat ? nextBeat.startTime : timeInSeconds + 1;
          if (timeInSeconds >= beat.startTime && timeInSeconds < beatEndTime) {
            beatIndex = i;
            break;
          }
        }

        // Find note by time
        let noteIndex = -1;
        let currentNote = null;
        for (let i = 0; i < debugInfo.value.notes.length; i++) {
          const note = debugInfo.value.notes[i];
          const noteEndTime = note.startTime + note.duration;
          if (timeInSeconds >= note.startTime && timeInSeconds < noteEndTime) {
            noteIndex = i;
            currentNote = note;
            break;
          }
        }

        cursorDebugInfo.value = {
          time: timeInSeconds,
          tick: targetTick,
          measureIndex: measureIndex >= 0 ? measureIndex : null,
          beatIndex: beatIndex >= 0 ? beatIndex : null,
          noteIndex: noteIndex >= 0 ? noteIndex : null,
          currentNote: currentNote
        };

        // Try to set cursor position in AlphaTab
        if (api && api.cursor) {
          try {
            // Convert time to tick and set cursor
            api.cursor.tick = targetTick;
            api.cursor.update();
            api.cursor.show();
          } catch (err) {
            console.warn('Could not set cursor position:', err);
          }
        }
      } catch (err) {
        console.error('Error testing cursor:', err);
        error.value = err.message || 'Failed to test cursor position';
      }
    }

    return {
      alphatabContainer,
      scoreFile,
      selectedTrackIndex,
      tracks,
      status,
      statusType,
      error,
      debugInfo,
      cursorDebugInfo,
      testTime,
      handleFileSelect,
      onTrackChange,
      testCursorAtTime
    };
  }
};
</script>

<style scoped>
.debug-score-timing {
  padding: 20px;
}

.alphatab-container {
  width: 100%;
  min-height: 400px;
  border: 1px solid #e0e0e0;
  border-radius: 4px;
  overflow: auto;
  background-color: #fff;
  position: relative;
}

.note-debug-item,
.measure-debug-item,
.beat-debug-item {
  padding: 8px;
  margin-bottom: 8px;
  background-color: #f5f5f5;
  border-radius: 4px;
  font-size: 0.9rem;
}

.note-debug-item div,
.measure-debug-item div,
.beat-debug-item div {
  margin: 2px 0;
}
</style>
