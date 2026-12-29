<script setup lang="ts">
import type { DataSourcePanelModel } from '../useDataSourcePanel'

const props = defineProps<{ model: DataSourcePanelModel }>()
const {
  sourceMode,
  dataSource,
  isBusy,
  stopDataSource,
  stopDaqStreaming,
  disconnectDaq,
  daqConnection,
  canDisconnectDaq,
  isOpen,
  applyLogfileConfig,
  logFilePath,
  connectToDaq,
  daqHost,
  daqPort,
  daqPrimaryActionLabel,
} = props.model
</script>

<template>
  <div class="panel-footer">
    <button
      v-if="sourceMode === 'logfile' && dataSource.status === 'running'"
      id="stop-datasource-btn"
      class="action-btn danger"
      @click="stopDataSource"
      :disabled="isBusy"
    >
      Stop
    </button>
    <button
      v-if="sourceMode === 'zmq' && daqConnection.isConnected"
      id="stop-daq-btn"
      class="action-btn danger"
      @click="stopDaqStreaming"
      :disabled="isBusy"
    >
      Stop
    </button>
    <button
      v-if="sourceMode === 'zmq' && canDisconnectDaq"
      id="disconnect-daq-btn"
      class="action-btn danger"
      @click="disconnectDaq"
      :disabled="isBusy"
    >
      Disconnect
    </button>

    <div class="footer-right">
      <button id="cancel-config-btn" class="action-btn secondary" @click="isOpen = false">
        Close
      </button>
      <button
        v-if="sourceMode === 'logfile'"
        id="apply-config-btn"
        class="action-btn primary"
        :disabled="isBusy || !logFilePath"
        @click="applyLogfileConfig"
      >
        {{ isBusy ? 'Applying...' : 'Apply & Start' }}
      </button>
      <button
        v-else-if="daqConnection.connectionState !== 'connected'"
        id="connect-daq-btn"
        class="action-btn primary"
        :disabled="isBusy || !daqHost || !daqPort"
        @click="connectToDaq"
      >
        {{ daqPrimaryActionLabel }}
      </button>
    </div>
  </div>
</template>
