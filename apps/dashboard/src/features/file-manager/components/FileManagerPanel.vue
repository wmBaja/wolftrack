<script setup lang="ts">
import { useFileManagerPanel } from '../useFileManagerPanel'
import FileManagerLogsTab from './FileManagerLogsTab.vue'
import FileManagerDbcTab from './FileManagerDbcTab.vue'
import './FileManagerPanel.css'

const panel = useFileManagerPanel()
const { isOpen, activeTab, togglePanel, showLogsTab, clearSelection } = panel
defineExpose({ togglePanel })
</script>

<template>
  <div class="file-manager-root">
    <Transition name="slide-right">
      <div v-if="isOpen" class="file-manager-drawer">
        <!-- Header -->
        <div class="drawer-header">
          <h2 class="drawer-title">File Manager</h2>
          <button class="close-btn" @click="isOpen = false" aria-label="Close">✕</button>
        </div>

        <!-- Tabs -->
        <div class="tabs">
          <button
            id="file-manager-logs-tab"
            class="tab-btn"
            :class="{ active: activeTab === 'logs' }"
            @click="showLogsTab"
          >
            Logs
          </button>
          <button
            class="tab-btn"
            :class="{ active: activeTab === 'dbc' }"
            @click="activeTab = 'dbc'"
          >
            DBC
          </button>
        </div>

        <!-- Content -->
        <div
          class="drawer-content"
          @click.self="activeTab === 'logs' ? clearSelection('log') : clearSelection('dbc')"
        >
          <FileManagerLogsTab v-if="activeTab === 'logs'" :model="panel" />
          <FileManagerDbcTab v-if="activeTab === 'dbc'" :model="panel" />
        </div>
      </div>
    </Transition>

    <!-- Backdrop -->
    <Transition name="fade">
      <div v-if="isOpen" class="backdrop" @click="isOpen = false"></div>
    </Transition>
  </div>
</template>
