<script setup lang="ts">
import type { DataSourcePanelModel } from '../useDataSourcePanel'

const props = defineProps<{ model: DataSourcePanelModel }>()
const {
  sourceMode,
  daqHost,
  daqPort,
  isBusy,
  discoverDaqs,
  liveBufferWindowSeconds,
  isLiveBufferWindowLocked,
  healthSummary,
  daqConnection,
  useTarget,
} = props.model
</script>

<template>
  <template v-if="sourceMode === 'zmq'">
    <div class="field-group">
      <label class="field-label" for="daq-host-input">DAQ Flask Server</label>
      <div class="server-row">
        <input
          id="daq-host-input"
          v-model="daqHost"
          class="text-input"
          type="text"
          placeholder="Host or IP address"
        />
        <input
          id="daq-port-input"
          v-model.number="daqPort"
          class="port-input"
          type="number"
          min="1"
          max="65535"
          placeholder="5000"
        />
        <button class="secondary-inline-btn" :disabled="isBusy" @click="discoverDaqs">
          Discover
        </button>
      </div>
      <p class="field-hint">
        Connect to the DAQ Flask API, validate health, then resolve the live ZMQ endpoint.
      </p>
    </div>

    <div class="field-group">
      <label class="field-label" for="live-buffer-window-input">
        Live Buffer Window
        <span class="optional">({{ liveBufferWindowSeconds }}s)</span>
      </label>
      <div class="speed-row">
        <input
          id="live-buffer-window-input"
          type="range"
          min="1"
          max="120"
          step="0.5"
          v-model.number="liveBufferWindowSeconds"
          class="speed-slider"
          :disabled="isLiveBufferWindowLocked"
        />
        <input
          id="live-buffer-window-number-input"
          type="number"
          min="1"
          step="0.5"
          v-model.number="liveBufferWindowSeconds"
          class="speed-input"
          :disabled="isLiveBufferWindowLocked"
          aria-label="Live buffer window seconds"
        />
      </div>
      <p class="field-hint">Only keep the most recent seconds of live DAQ data in chart memory.</p>
    </div>

    <div v-if="healthSummary" class="health-grid">
      <div class="health-card">
        <span class="health-label">Session</span>
        <strong>{{ healthSummary.session }}</strong>
      </div>
      <div class="health-card">
        <span class="health-label">CAN</span>
        <strong>{{ healthSummary.can }}</strong>
      </div>
      <div class="health-card">
        <span class="health-label">DBC</span>
        <strong>{{ healthSummary.dbc }}</strong>
      </div>
    </div>

    <div v-if="daqConnection.recentTargets.length" class="field-group">
      <label class="field-label">Recent Targets</label>
      <div class="chip-list">
        <button
          v-for="recentTarget in daqConnection.recentTargets"
          :key="`${recentTarget.host}:${recentTarget.port}`"
          class="chip-btn"
          @click="useTarget(recentTarget)"
        >
          {{ recentTarget.label || recentTarget.host }}:{{ recentTarget.port }}
        </button>
      </div>
    </div>

    <div v-if="daqConnection.discoveries.length" class="field-group">
      <label class="field-label">Discovered DAQs</label>
      <div class="chip-list">
        <button
          v-for="service in daqConnection.discoveries"
          :key="service.id"
          class="chip-btn highlight"
          @click="useTarget(service)"
        >
          {{ service.label || service.host }}:{{ service.port }}
        </button>
      </div>
    </div>
  </template>
</template>
