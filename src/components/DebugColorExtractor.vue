<template>
  <div class="debug-color-extractor">
    <v-card>
      <v-card-title>Debug: Color Extractor</v-card-title>
      <v-card-text>
        <!-- File Upload -->
        <v-file-input
          v-model="imageFile"
          label="Select Image"
          accept="image/*"
          @change="handleFileSelect"
          prepend-icon="mdi-image"
          clearable
        ></v-file-input>

        <!-- Preview Image -->
        <div v-if="imagePreview" class="mt-4 mb-4">
          <div class="text-subtitle-2 mb-2">Image Preview</div>
          <img 
            :src="imagePreview" 
            alt="Preview" 
            style="max-width: 100%; max-height: 400px; border: 1px solid #e0e0e0; border-radius: 4px;"
          />
        </div>

        <!-- Status -->
        <v-alert v-if="status" :type="statusType" class="mt-4">
          {{ status }}
        </v-alert>

        <!-- Error -->
        <v-alert v-if="error" type="error" class="mt-4">
          {{ error }}
        </v-alert>

        <!-- Extracted Colors from Palette -->
        <v-card v-if="extractedColors && extractedColors.palette" class="mt-4">
          <v-card-title>Extracted Colors from Palette (by frequency)</v-card-title>
          <v-card-text>
            <div class="color-grid">
              <div
                v-for="(color, index) in extractedColors.palette"
                :key="index"
                class="color-item"
              >
                <div
                  class="color-box"
                  :style="{ backgroundColor: color.hex }"
                ></div>
                <div class="color-info">
                  <div class="color-hex">{{ color.hex }}</div>
                  <div class="color-hsl">
                    <div>H: {{ color.hsl.h }}°</div>
                    <div>S: {{ color.hsl.s.toFixed(1) }}%</div>
                    <div>L: {{ color.hsl.l.toFixed(1) }}%</div>
                  </div>
                  <div class="color-rgb">
                    RGB: {{ color.rgb.join(', ') }}
                  </div>
                </div>
              </div>
            </div>
          </v-card-text>
        </v-card>

        <!-- Selection Info -->
        <v-card v-if="extractedColors && extractedColors.selection" class="mt-4">
          <v-card-title>Color Selection Process</v-card-title>
          <v-card-text>
            <div v-if="extractedColors.selection.primary">
              <div class="text-subtitle-1 mb-2">Primary</div>
              <div class="selection-item">
                <div class="color-box-large" :style="{ backgroundColor: extractedColors.selection.primary.original.hex }"></div>
                <div class="selection-info">
                  <div><strong>Original:</strong> {{ extractedColors.selection.primary.original.hex }}</div>
                  <div>HSL: H:{{ extractedColors.selection.primary.original.hsl.h }}° S:{{ extractedColors.selection.primary.original.hsl.s.toFixed(1) }}% L:{{ extractedColors.selection.primary.original.hsl.l.toFixed(1) }}%</div>
                  <div><strong>After saturation +0.2:</strong> {{ extractedColors.selection.primary.afterSaturation.hex }}</div>
                  <div>HSL: H:{{ extractedColors.selection.primary.afterSaturation.hsl.h }}° S:{{ extractedColors.selection.primary.afterSaturation.hsl.s.toFixed(1) }}% L:{{ extractedColors.selection.primary.afterSaturation.hsl.l.toFixed(1) }}%</div>
                  <div v-if="extractedColors.selection.primary.afterBrightness">
                    <div><strong>After brightness +30%:</strong> {{ extractedColors.selection.primary.afterBrightness.hex }}</div>
                    <div>HSL: H:{{ extractedColors.selection.primary.afterBrightness.hsl.h }}° S:{{ extractedColors.selection.primary.afterBrightness.hsl.s.toFixed(1) }}% L:{{ extractedColors.selection.primary.afterBrightness.hsl.l.toFixed(1) }}%</div>
                  </div>
                </div>
              </div>
            </div>

            <div v-if="extractedColors.selection.secondary" class="mt-4">
              <div class="text-subtitle-1 mb-2">Secondary</div>
              <div class="selection-item">
                <div class="color-box-large" :style="{ backgroundColor: extractedColors.selection.secondary.original.hex }"></div>
                <div class="selection-info">
                  <div><strong>Original:</strong> {{ extractedColors.selection.secondary.original.hex }}</div>
                  <div>HSL: H:{{ extractedColors.selection.secondary.original.hsl.h }}° S:{{ extractedColors.selection.secondary.original.hsl.s.toFixed(1) }}% L:{{ extractedColors.selection.secondary.original.hsl.l.toFixed(1) }}%</div>
                  <div><strong>After saturation +0.3:</strong> {{ extractedColors.selection.secondary.afterSaturation.hex }}</div>
                  <div>HSL: H:{{ extractedColors.selection.secondary.afterSaturation.hsl.h }}° S:{{ extractedColors.selection.secondary.afterSaturation.hsl.s.toFixed(1) }}% L:{{ extractedColors.selection.secondary.afterSaturation.hsl.l.toFixed(1) }}%</div>
                </div>
              </div>
            </div>

            <div v-if="extractedColors.selection.accent" class="mt-4">
              <div class="text-subtitle-1 mb-2">Accent</div>
              <div class="selection-item">
                <div class="color-box-large" :style="{ backgroundColor: extractedColors.selection.accent.original.hex }"></div>
                <div class="selection-info">
                  <div><strong>Original:</strong> {{ extractedColors.selection.accent.original.hex }}</div>
                  <div>HSL: H:{{ extractedColors.selection.accent.original.hsl.h }}° S:{{ extractedColors.selection.accent.original.hsl.s.toFixed(1) }}% L:{{ extractedColors.selection.accent.original.hsl.l.toFixed(1) }}%</div>
                  <div><strong>After saturation +0.3:</strong> {{ extractedColors.selection.accent.afterSaturation.hex }}</div>
                  <div>HSL: H:{{ extractedColors.selection.accent.afterSaturation.hsl.h }}° S:{{ extractedColors.selection.accent.afterSaturation.hsl.s.toFixed(1) }}% L:{{ extractedColors.selection.accent.afterSaturation.hsl.l.toFixed(1) }}%</div>
                </div>
              </div>
            </div>
          </v-card-text>
        </v-card>

        <!-- Final Colors -->
        <v-card v-if="finalColors" class="mt-4">
          <v-card-title>Final Colors</v-card-title>
          <v-card-text>
            <div class="final-colors-grid">
              <div class="final-color-item">
                <div class="text-subtitle-1 mb-2">Primary</div>
                <div class="color-box-final" :style="{ backgroundColor: finalColors.primary }"></div>
                <div class="color-hex-final">{{ finalColors.primary }}</div>
              </div>
              <div class="final-color-item">
                <div class="text-subtitle-1 mb-2">Secondary</div>
                <div class="color-box-final" :style="{ backgroundColor: finalColors.secondary }"></div>
                <div class="color-hex-final">{{ finalColors.secondary }}</div>
              </div>
              <div class="final-color-item">
                <div class="text-subtitle-1 mb-2">Accent</div>
                <div class="color-box-final" :style="{ backgroundColor: finalColors.accent }"></div>
                <div class="color-hex-final">{{ finalColors.accent }}</div>
              </div>
            </div>
          </v-card-text>
        </v-card>
      </v-card-text>
    </v-card>
  </div>
</template>

<script>
import { ref } from 'vue';
import { extractColorsFromImageDebug } from '@/utils/colorExtractor';

export default {
  name: 'DebugColorExtractor',
  setup() {
    const imageFile = ref(null);
    const imagePreview = ref(null);
    const status = ref('');
    const statusType = ref('info');
    const error = ref('');
    const extractedColors = ref(null);
    const finalColors = ref(null);

    function handleFileSelect(event) {
      error.value = '';
      status.value = '';
      extractedColors.value = null;
      finalColors.value = null;
      imagePreview.value = null;

      const file = event.target?.files?.[0] || imageFile.value;
      if (!file) {
        return;
      }

      // Create preview
      const reader = new FileReader();
      reader.onload = (e) => {
        imagePreview.value = e.target.result;
      };
      reader.readAsDataURL(file);

      // Extract colors
      status.value = 'Extracting colors...';
      statusType.value = 'info';

      extractColorsFromImageDebug(file)
        .then((result) => {
          extractedColors.value = result.debug;
          finalColors.value = {
            primary: result.colors[0],
            secondary: result.colors[1],
            accent: result.colors[2]
          };
          status.value = 'Colors extracted successfully';
          statusType.value = 'success';
        })
        .catch((err) => {
          console.error('Error extracting colors:', err);
          error.value = err.message || 'Failed to extract colors';
          status.value = 'Error extracting colors';
          statusType.value = 'error';
        });
    }

    return {
      imageFile,
      imagePreview,
      status,
      statusType,
      error,
      extractedColors,
      finalColors,
      handleFileSelect
    };
  }
};
</script>

<style scoped>
.debug-color-extractor {
  padding: 20px;
}

.color-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 16px;
  margin-top: 16px;
}

.color-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 12px;
  border: 1px solid #e0e0e0;
  border-radius: 4px;
  background-color: #fafafa;
}

.color-box {
  width: 100%;
  height: 80px;
  border: 1px solid #ccc;
  border-radius: 4px;
  margin-bottom: 8px;
}

.color-info {
  text-align: center;
  width: 100%;
}

.color-hex {
  font-weight: bold;
  font-size: 0.9rem;
  margin-bottom: 4px;
}

.color-hsl {
  font-size: 0.85rem;
  color: #666;
  margin-bottom: 4px;
}

.color-rgb {
  font-size: 0.8rem;
  color: #999;
}

.selection-item {
  display: flex;
  gap: 16px;
  align-items: flex-start;
  padding: 12px;
  border: 1px solid #e0e0e0;
  border-radius: 4px;
  background-color: #fafafa;
}

.color-box-large {
  width: 100px;
  height: 100px;
  border: 1px solid #ccc;
  border-radius: 4px;
  flex-shrink: 0;
}

.selection-info {
  flex: 1;
  font-size: 0.9rem;
}

.selection-info div {
  margin-bottom: 4px;
}

.final-colors-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 24px;
  margin-top: 16px;
}

.final-color-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 16px;
  border: 1px solid #e0e0e0;
  border-radius: 4px;
  background-color: #fafafa;
}

.color-box-final {
  width: 100%;
  height: 120px;
  border: 1px solid #ccc;
  border-radius: 4px;
  margin: 12px 0;
}

.color-hex-final {
  font-weight: bold;
  font-size: 1rem;
}
</style>
