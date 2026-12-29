<script setup lang="ts">
import { useDataSourcePanel } from '../useDataSourcePanel'
import './DataSourcePanel.css'
import DataSourceDaqFields from './DataSourceDaqFields.vue'
import DataSourceLogFields from './DataSourceLogFields.vue'
import DataSourcePanelFooter from './DataSourcePanelFooter.vue'

const panel = useDataSourcePanel()
const {
  dataSource,
  logData,
  isOpen,
  sourceMode,
  openPanel,
  daqStatusColor,
  daqStatusLabel,
  panelError,
  activeDbcLabel,
  isLogIndexing,
  logIndexProgress,
  logIndexStatusText,
} = panel
</script>

<template>
  <div class="data-source-root">
    <button id="datasource-config-btn" class="datasource-trigger" @click="openPanel">
      <span class="status-dot" :style="{ background: daqStatusColor }" />
      <span class="trigger-label">Data Source</span>
      <span
        v-if="dataSource.config.source === 'logfile' && isLogIndexing"
        class="status-spinner"
        aria-hidden="true"
      />
      <span class="trigger-status">{{ daqStatusLabel }}</span>
      <svg class="chevron" viewBox="0 0 20 20" fill="currentColor" width="14" height="14">
        <path
          fill-rule="evenodd"
          d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06z"
        />
      </svg>
    </button>

    <Transition name="fade">
      <div v-if="isOpen" class="backdrop" @click="isOpen = false" />
    </Transition>

    <Transition name="slide-down">
      <div v-if="isOpen" class="config-panel" role="dialog" aria-label="Data Source Configuration">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Data Source</h2>
            <span
              v-if="sourceMode === 'zmq'"
              class="panel-status"
              :style="{ color: daqStatusColor }"
              >● DAQ {{ daqStatusLabel }}</span
            >
            <span v-else class="panel-status log-panel-status" :style="{ color: daqStatusColor }">
              <span>● Log File</span>
              <span v-if="isLogIndexing" class="status-spinner" aria-hidden="true" />
              <span v-if="isLogIndexing || logData.status.status === 'ready'">{{
                logIndexStatusText
              }}</span>
              <span
                v-if="isLogIndexing"
                class="log-index-progress"
                role="progressbar"
                aria-label="Log file indexing progress"
                :aria-valuemin="0"
                :aria-valuemax="100"
                :aria-valuenow="logIndexProgress"
                :aria-valuetext="logIndexStatusText"
              >
                <span class="log-index-progress-bar" :style="{ width: `${logIndexProgress}%` }" />
              </span>
            </span>
          </div>
          <button class="close-btn" @click="isOpen = false" aria-label="Close">×</button>
        </div>

        <Transition name="fade">
          <div v-if="panelError" class="error-banner">
            <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
              <path
                fill-rule="evenodd"
                d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0zm-8-5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0v-4.5A.75.75 0 0 1 10 5zm0 10a1 1 0 1 0 0-2 1 1 0 0 0 0 2z"
              />
            </svg>
            {{ panelError }}
          </div>
        </Transition>

        <div class="field-group">
          <label class="field-label">Source Mode</label>
          <div class="toggle-group">
            <button
              id="source-zmq-btn"
              class="toggle-btn"
              :class="{ active: sourceMode === 'zmq' }"
              @click="sourceMode = 'zmq'"
            >
              Live (DAQ)
            </button>
            <button
              id="source-logfile-btn"
              class="toggle-btn"
              :class="{ active: sourceMode === 'logfile' }"
              @click="sourceMode = 'logfile'"
            >
              Log File
            </button>
          </div>
        </div>

        <DataSourceDaqFields :model="panel" />

        <DataSourceLogFields :model="panel" />

        <div class="field-group">
          <label class="field-label">Active DBC</label>
          <div class="dbc-summary">
            <span class="dbc-name">{{ activeDbcLabel }}</span>
            <span class="field-hint">Manage DBC files from the file manager in the nav bar.</span>
          </div>
        </div>

        <DataSourcePanelFooter :model="panel" />
      </div>
    </Transition>
  </div>
</template>
