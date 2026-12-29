<script setup lang="ts">
import type { FileManagerPanelModel } from '../useFileManagerPanel'

const props = defineProps<{ model: FileManagerPanelModel }>()
const {
  activeTab,
  clearSelection,
  daqStatus,
  logStore,
  selectedLogCount,
  selectableLogNames,
  isBulkDownloading,
  selectAll,
  downloadSelectedLogs,
  requestBulkDelete,
  isSelected,
  isActiveLog,
  handleFileClick,
  isRenaming,
  formatSize,
  formatLogDate,
  startRename,
  renameValue,
  renameExtension,
  saveRename,
  renameIsValid,
  cancelRename,
  downloadLog,
  isLogActionDisabled,
  deleteTarget,
  handleDeleteTarget,
} = props.model
</script>

<template>
  <div v-if="activeTab === 'logs'" class="tab-pane" @click.self="clearSelection('log')">
    <div class="logs-header">
      <div class="logs-source">
        <span class="logs-label">DAQ Log API</span>
        <span class="logs-target">
          {{ daqStatus.target.host || 'No DAQ selected'
          }}<template v-if="daqStatus.target.port">:{{ daqStatus.target.port }}</template
          >/api/logs
        </span>
      </div>
      <button class="refresh-btn" @click="logStore.fetchLogs" :disabled="logStore.isLoading">
        Refresh
      </button>
    </div>
    <div class="selection-toolbar">
      <button type="button" @click="selectAll('log')" :disabled="selectableLogNames.length === 0">
        Select all
      </button>
      <span v-if="selectedLogCount" class="selection-count">{{ selectedLogCount }} selected</span>
      <button
        v-if="selectedLogCount"
        type="button"
        class="selection-icon-btn"
        :disabled="isBulkDownloading || logStore.downloadingName !== null"
        :title="isBulkDownloading ? 'Saving selected logs…' : 'Download selected logs'"
        :aria-label="isBulkDownloading ? 'Saving selected logs' : 'Download selected logs'"
        @click="downloadSelectedLogs"
      >
        <svg viewBox="0 0 20 20" fill="currentColor" width="15" height="15" aria-hidden="true">
          <path
            fill-rule="evenodd"
            d="M10 2a1 1 0 0 1 1 1v7.586l2.293-2.293a1 1 0 0 1 1.414 1.414l-4 4a1 1 0 0 1-1.414 0l-4-4a1 1 0 0 1 1.414-1.414L9 10.586V3a1 1 0 0 1 1-1Zm-6 14a1 1 0 0 1 1-1h10a1 1 0 1 1 0 2H5a1 1 0 0 1-1-1Z"
            clip-rule="evenodd"
          />
        </svg>
      </button>
      <button
        v-if="selectedLogCount"
        type="button"
        class="bulk-delete-btn selection-icon-btn"
        title="Delete selected logs"
        aria-label="Delete selected logs"
        @click="requestBulkDelete('log')"
      >
        <svg viewBox="0 0 20 20" fill="currentColor" width="14" height="14" aria-hidden="true">
          <path
            fill-rule="evenodd"
            d="M9 2a1 1 0 0 0-.894.553L7.382 4H4a1 1 0 0 0 0 2v10a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V6a1 1 0 1 0 0-2h-3.382l-.724-1.447A1 1 0 0 0 11 2H9zM7 8a1 1 0 0 1 2 0v6a1 1 0 1 1-2 0V8zm5-1a1 1 0 0 0-1 1v6a1 1 0 1 0 2 0V8a1 1 0 0 0-1-1z"
            clip-rule="evenodd"
          />
        </svg>
      </button>
    </div>
    <div v-if="logStore.error" class="error-msg">{{ logStore.error }}</div>
    <div class="file-list" @click.self="clearSelection('log')">
      <div v-if="logStore.isLoading" class="empty-state">
        <p>Loading logs...</p>
      </div>
      <div v-else-if="logStore.availableLogs.length === 0" class="empty-state">
        <p>No DAQ log files were returned by the logger API.</p>
      </div>
      <div
        v-for="log in logStore.availableLogs"
        :key="log.name"
        class="file-item"
        :class="{ 'is-logging': isActiveLog(log), 'is-selected': isSelected('log', log.name) }"
        @click="handleFileClick('log', log.name, $event)"
      >
        <div v-if="!isRenaming('log', log.name)" class="file-info">
          <span class="status-indicator"></span>
          <div class="file-details">
            <span
              class="filename renameable-filename"
              :title="
                isActiveLog(log)
                  ? 'Stop logging before renaming this file'
                  : 'Double-click to rename'
              "
              @dblclick.stop="startRename('log', log.name)"
              >{{ log.name }}</span
            >
            <span class="file-stats">
              <template v-if="typeof log.size === 'number'">{{ formatSize(log.size) }}</template>
              <template v-if="typeof log.size === 'number' && formatLogDate(log)">
                &bull;
              </template>
              <template v-if="formatLogDate(log)">{{ formatLogDate(log) }}</template>
              <template v-if="typeof log.size !== 'number' && !formatLogDate(log)">{{
                log.url
              }}</template>
            </span>
          </div>
        </div>
        <div v-else class="rename-row">
          <input
            v-model="renameValue"
            class="rename-input"
            :aria-label="`New filename stem for ${log.name}`"
            @keydown.enter.prevent="saveRename"
            @keydown.escape.prevent="cancelRename"
          />
          <span class="rename-extension" aria-hidden="true">{{ renameExtension }}</span>
          <button
            class="rename-save-btn"
            :disabled="!renameIsValid || logStore.mutatingName !== null"
            @click.stop="saveRename"
          >
            Save
          </button>
          <button
            class="rename-cancel-btn"
            :disabled="logStore.mutatingName !== null"
            @click.stop="cancelRename"
          >
            Cancel
          </button>
        </div>
        <div v-if="!isRenaming('log', log.name)" class="file-actions">
          <button
            :id="`download-log-${log.name.replace(/\./g, '-')}-btn`"
            class="download-btn"
            :disabled="
              logStore.downloadingName === log.name ||
              logStore.mutatingName !== null ||
              isBulkDownloading
            "
            @click.stop="downloadLog(log.name, log.url)"
            :title="logStore.downloadingName === log.name ? 'Saving…' : 'Download'"
            :aria-label="
              logStore.downloadingName === log.name ? `Saving ${log.name}` : `Download ${log.name}`
            "
          >
            <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16" aria-hidden="true">
              <path
                fill-rule="evenodd"
                d="M10 2a1 1 0 0 1 1 1v7.586l2.293-2.293a1 1 0 0 1 1.414 1.414l-4 4a1 1 0 0 1-1.414 0l-4-4a1 1 0 0 1 1.414-1.414L9 10.586V3a1 1 0 0 1 1-1Zm-6 14a1 1 0 0 1 1-1h10a1 1 0 1 1 0 2H5a1 1 0 0 1-1-1Z"
                clip-rule="evenodd"
              />
            </svg>
          </button>
          <button
            class="delete-btn"
            :disabled="isLogActionDisabled(log)"
            @click.stop="
              ((deleteTarget = { type: 'log', names: [log.name] }),
              handleDeleteTarget(!isActiveLog(log)))
            "
          >
            <svg viewBox="0 0 20 20" fill="currentColor" width="14" height="14" aria-hidden="true">
              <path
                fill-rule="evenodd"
                d="M9 2a1 1 0 0 0-.894.553L7.382 4H4a1 1 0 0 0 0 2v10a2 2 0 0 0 2 2h8a2 2 0 0 0 2 2V6a1 1 0 1 0 0-2h-3.382l-.724-1.447A1 1 0 0 0 11 2H9zM7 8a1 1 0 0 1 2 0v6a1 1 0 1 1-2 0V8zm5-1a1 1 0 0 0-1 1v6a1 1 0 1 0 2 0V8a1 1 0 0 0-1-1z"
                clip-rule="evenodd"
              />
            </svg>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
