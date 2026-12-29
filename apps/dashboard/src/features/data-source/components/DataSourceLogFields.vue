<script setup lang="ts">
import type { DataSourcePanelModel } from '../useDataSourcePanel'

const props = defineProps<{ model: DataSourcePanelModel }>()
const { sourceMode, logFilePath, playbackSpeed, handleLogFileChange } = props.model
</script>

<template>
  <Transition name="fade">
    <div v-if="sourceMode === 'logfile'" class="field-group">
      <label class="field-label" for="logfile-input"
        >Log File <span class="required">*</span></label
      >
      <div class="file-picker-row">
        <input
          id="logfile-input"
          class="text-input mono"
          type="text"
          v-model="logFilePath"
          placeholder="Upload a log file"
        />
        <div class="browse-btn-wrapper">
          <button id="logfile-browse-btn" class="browse-btn" type="button">Browse...</button>
          <input
            type="file"
            accept=".blf,.log,.mf4,.asc"
            @change="handleLogFileChange"
            class="browse-input-overlay"
          />
        </div>
      </div>
    </div>
  </Transition>
  <Transition name="fade">
    <div v-if="sourceMode === 'logfile'" class="field-group">
      <label class="field-label" for="playback-speed-input">
        Playback Speed
        <span class="optional">{{ playbackSpeed <= 0 ? '(instant)' : `${playbackSpeed}x` }}</span>
      </label>
      <div class="speed-row">
        <input
          id="playback-speed-input"
          type="range"
          min="0"
          max="10"
          step="0.25"
          v-model.number="playbackSpeed"
          class="speed-slider"
        />
        <input
          type="number"
          min="0"
          step="0.25"
          v-model.number="playbackSpeed"
          class="speed-input"
          aria-label="Playback speed value"
        />
      </div>
      <p class="field-hint">Set to 0 for instant playback.</p>
    </div>
  </Transition>
</template>
