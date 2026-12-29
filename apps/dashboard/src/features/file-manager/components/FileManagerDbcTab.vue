<script setup lang="ts">
import type { FileManagerPanelModel } from '../useFileManagerPanel'

const props = defineProps<{ model: FileManagerPanelModel }>()
const {
  activeTab,
  clearSelection,
  dbcStore,
  selectedDbcCount,
  selectAll,
  requestBulkDelete,
  isSelected,
  handleFileClick,
  isRenaming,
  formatSize,
  formatDate,
  startRename,
  renameValue,
  renameExtension,
  saveRename,
  renameIsValid,
  cancelRename,
  isDbcActionDisabled,
  deleteTarget,
  handleDeleteTarget,
  handleDbcUpload,
} = props.model
</script>

<template>
  <div v-if="activeTab === 'dbc'" class="tab-pane" @click.self="clearSelection('dbc')">
    <div class="upload-section">
      <label class="upload-btn">
        <svg viewBox="0 0 20 20" fill="currentColor" width="16" height="16">
          <path
            fill-rule="evenodd"
            d="M10 3a1 1 0 0 1 1 1v5h5a1 1 0 1 1 0 2h-5v5a1 1 0 1 1-2 0v-5H4a1 1 0 1 1 0-2h5V4a1 1 0 0 1 1-1z"
            clip-rule="evenodd"
          />
        </svg>
        Upload DBC
        <input type="file" accept=".dbc" @change="handleDbcUpload" hidden />
      </label>
    </div>
    <div class="selection-toolbar">
      <button
        type="button"
        @click="selectAll('dbc')"
        :disabled="dbcStore.availableDbcs.length === 0"
      >
        Select all
      </button>
      <span v-if="selectedDbcCount" class="selection-count">{{ selectedDbcCount }} selected</span>
      <button
        v-if="selectedDbcCount"
        type="button"
        class="bulk-delete-btn selection-icon-btn"
        title="Delete selected DBCs"
        aria-label="Delete selected DBCs"
        @click="requestBulkDelete('dbc')"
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

    <div v-if="dbcStore.error" class="error-msg">{{ dbcStore.error }}</div>

    <div class="file-list" @click.self="clearSelection('dbc')">
      <div v-if="dbcStore.availableDbcs.length === 0" class="empty-state">
        <p>No DBC files uploaded yet.</p>
      </div>
      <div
        v-for="filename in dbcStore.availableDbcs"
        :key="filename.name"
        class="file-item"
        :class="{
          'is-active': dbcStore.activeDbc === filename.name,
          'is-selected': isSelected('dbc', filename.name),
        }"
        @click="handleFileClick('dbc', filename.name, $event)"
      >
        <div v-if="!isRenaming('dbc', filename.name)" class="file-info">
          <span class="status-indicator"></span>
          <div class="file-details">
            <span
              class="filename renameable-filename"
              title="Double-click to rename"
              @dblclick.stop="startRename('dbc', filename.name)"
              >{{ filename.name }}</span
            >
            <span class="file-stats"
              >{{ formatSize(filename.size) }} &bull; {{ formatDate(filename.mtime) }}</span
            >
          </div>
        </div>
        <div v-else class="rename-row">
          <input
            v-model="renameValue"
            class="rename-input"
            :aria-label="`New filename stem for ${filename.name}`"
            @keydown.enter.prevent="saveRename"
            @keydown.escape.prevent="cancelRename"
          />
          <span class="rename-extension" aria-hidden="true">{{ renameExtension }}</span>
          <button
            class="rename-save-btn"
            :disabled="!renameIsValid || dbcStore.mutatingName !== null"
            @click.stop="saveRename"
          >
            Save
          </button>
          <button
            class="rename-cancel-btn"
            :disabled="dbcStore.mutatingName !== null"
            @click.stop="cancelRename"
          >
            Cancel
          </button>
        </div>
        <div v-if="!isRenaming('dbc', filename.name)" class="file-actions">
          <button
            class="delete-btn"
            :disabled="isDbcActionDisabled()"
            @click.stop="
              ((deleteTarget = { type: 'dbc', names: [filename.name] }), handleDeleteTarget(true))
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
