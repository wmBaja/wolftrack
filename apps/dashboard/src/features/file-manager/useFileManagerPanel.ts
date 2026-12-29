import { computed, ref, onBeforeUnmount, onMounted, watch } from 'vue'
import { confirmDialog } from '@/core/dialog'
import { useDbcStore } from '@/core/stores/dbcStore'
import { useLogStore } from '@/features/file-manager/stores/logStore'
import { useDaqStatusStore } from '@/core/stores/daqStatusStore'

export function useFileManagerPanel() {
  const dbcStore = useDbcStore()
  const logStore = useLogStore()
  const daqStatus = useDaqStatusStore()

  const isOpen = ref(false)
  const activeTab = ref<'logs' | 'dbc'>('dbc')
  const renameTarget = ref<{ type: 'log' | 'dbc'; name: string } | null>(null)
  const renameValue = ref('')
  const deleteTarget = ref<{ type: 'log' | 'dbc'; names: string[] } | null>(null)
  const selectedLogNames = ref<string[]>([])
  const selectedDbcNames = ref<string[]>([])
  const selectionAnchor = ref<{ type: 'log' | 'dbc'; name: string } | null>(null)
  const isBulkDownloading = ref(false)

  watch(
    () => daqStatus.logRefreshRevision,
    () => {
      if (isOpen.value && activeTab.value === 'logs') void logStore.fetchLogs()
    },
  )

  const selectedLogCount = computed(() => selectedLogNames.value.length)
  const selectedDbcCount = computed(() => selectedDbcNames.value.length)
  const selectableLogNames = computed(() =>
    logStore.availableLogs.filter((log) => !isActiveLog(log)).map((log) => log.name),
  )

  const renameIsValid = computed(() => {
    if (!renameTarget.value) return false
    const { type, name } = renameTarget.value
    const newName = renameFilename.value
    const isValid =
      type === 'log' ? logStore.isValidLogFilename(newName) : dbcStore.isValidDbcFilename(newName)
    return isValid && newName !== name
  })

  const renameExtension = computed(() => {
    if (!renameTarget.value) return ''
    return renameTarget.value.name.slice(renameTarget.value.name.lastIndexOf('.'))
  })

  const renameFilename = computed(() => `${renameValue.value}${renameExtension.value}`)

  function togglePanel() {
    isOpen.value = !isOpen.value
    if (isOpen.value) {
      dbcStore.fetchDbcs()
      if (activeTab.value === 'logs') {
        logStore.fetchLogs()
      }
    }
  }

  // DBC Tab logic
  function handleDbcUpload(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (file) {
      dbcStore.uploadDbc(file)
    }
  }

  function selectDbc(filename: string) {
    dbcStore.selectDbc(filename)
  }

  function showLogsTab() {
    activeTab.value = 'logs'
    if (isOpen.value) {
      logStore.fetchLogs()
    }
  }

  function downloadLog(name: string, url: string) {
    logStore.downloadLog({ name, url })
  }

  async function downloadSelectedLogs() {
    if (isBulkDownloading.value) return

    const selectedLogs = logStore.availableLogs.filter((log) =>
      selectedLogNames.value.includes(log.name),
    )
    if (selectedLogs.length === 0) return

    isBulkDownloading.value = true
    try {
      for (const log of selectedLogs) {
        await logStore.downloadLog(log)
      }
    } finally {
      isBulkDownloading.value = false
    }
  }

  function startRename(type: 'log' | 'dbc', name: string) {
    if (
      (type === 'log' && (isActiveLog({ name }) || logStore.mutatingName !== null)) ||
      (type === 'dbc' && dbcStore.mutatingName !== null)
    )
      return

    renameTarget.value = { type, name }
    renameValue.value = name.slice(0, name.lastIndexOf('.'))
  }

  function cancelRename() {
    renameTarget.value = null
    renameValue.value = ''
  }

  async function saveRename() {
    if (!renameTarget.value || !renameIsValid.value) return

    const { type, name } = renameTarget.value
    const renamed =
      type === 'log'
        ? await logStore.renameLog(name, renameFilename.value)
        : await dbcStore.renameDbc(name, renameFilename.value)

    if (renamed) cancelRename()
  }

  async function confirmDelete() {
    if (!deleteTarget.value) return

    const { type, names } = deleteTarget.value
    const deletedNames: string[] = []
    for (const name of names) {
      const deleted =
        type === 'log' ? await logStore.deleteLog(name) : await dbcStore.deleteDbc(name)
      if (deleted) deletedNames.push(name)
    }

    if (type === 'log') {
      selectedLogNames.value = selectedLogNames.value.filter((name) => !deletedNames.includes(name))
    } else {
      selectedDbcNames.value = selectedDbcNames.value.filter((name) => !deletedNames.includes(name))
    }
    deleteTarget.value = null
  }

  function toggleFileSelection(type: 'log' | 'dbc', name: string) {
    const selected = type === 'log' ? selectedLogNames.value : selectedDbcNames.value
    const next = selected.includes(name)
      ? selected.filter((selectedName) => selectedName !== name)
      : [...selected, name]

    if (type === 'log') selectedLogNames.value = next
    else selectedDbcNames.value = next
  }

  function getSelectableNames(type: 'log' | 'dbc') {
    return type === 'log' ? selectableLogNames.value : dbcStore.availableDbcs.map((dbc) => dbc.name)
  }

  function handleFileClick(type: 'log' | 'dbc', name: string, event: MouseEvent) {
    if (type === 'log' && isActiveLog({ name })) return

    const names = getSelectableNames(type)
    const selected = type === 'log' ? selectedLogNames.value : selectedDbcNames.value
    const anchor = selectionAnchor.value?.type === type ? selectionAnchor.value.name : null

    if (event.shiftKey && anchor && names.includes(anchor)) {
      const start = Math.min(names.indexOf(anchor), names.indexOf(name))
      const end = Math.max(names.indexOf(anchor), names.indexOf(name))
      const next = [...new Set([...selected, ...names.slice(start, end + 1)])]
      if (type === 'log') selectedLogNames.value = next
      else selectedDbcNames.value = next
      return
    }

    selectionAnchor.value = { type, name }
    if (event.ctrlKey || event.metaKey) {
      toggleFileSelection(type, name)
    } else if (type === 'dbc') {
      selectDbc(name)
    }
  }

  function isSelected(type: 'log' | 'dbc', name: string) {
    return (type === 'log' ? selectedLogNames.value : selectedDbcNames.value).includes(name)
  }

  function selectAll(type: 'log' | 'dbc') {
    const availableNames =
      type === 'log' ? selectableLogNames.value : dbcStore.availableDbcs.map((dbc) => dbc.name)

    if (type === 'log') selectedLogNames.value = availableNames
    else selectedDbcNames.value = availableNames
  }

  function clearSelection(type: 'log' | 'dbc') {
    if (type === 'log') selectedLogNames.value = []
    else selectedDbcNames.value = []
    if (selectionAnchor.value?.type === type) selectionAnchor.value = null
  }

  function requestBulkDelete(type: 'log' | 'dbc') {
    const names =
      type === 'log'
        ? selectedLogNames.value.filter((name) => selectableLogNames.value.includes(name))
        : selectedDbcNames.value
    if (names.length > 0) deleteTarget.value = { type, names: [...names] }
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !isOpen.value) return

    if (renameTarget.value) {
      cancelRename()
      return
    }

    clearSelection(activeTab.value === 'logs' ? 'log' : 'dbc')
  }

  function isRenaming(type: 'log' | 'dbc', name: string) {
    return renameTarget.value?.type === type && renameTarget.value.name === name
  }

  function isLogActionDisabled(log: { name: string; active?: boolean }) {
    return isActiveLog(log) || logStore.mutatingName !== null
  }

  function isDbcActionDisabled() {
    return dbcStore.mutatingName !== null
  }

  function formatSize(bytes: number) {
    if (bytes === 0) return '0 B'
    const k = 1024
    const sizes = ['B', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i]
  }

  function formatDate(timestamp: number) {
    const date = timestamp > 1_000_000_000_000 ? new Date(timestamp) : new Date(timestamp * 1000)

    return date.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    })
  }

  function formatLogDate(log: { name: string; mtime?: number }) {
    if (typeof log.mtime === 'number') {
      return formatDate(log.mtime)
    }

    return null
  }

  function getLogTimestamp(log: { name: string; mtime?: number }) {
    if (typeof log.mtime === 'number') {
      return log.mtime > 1_000_000_000_000 ? log.mtime : log.mtime * 1000
    }

    return Number.NEGATIVE_INFINITY
  }

  function getActiveLogName() {
    const explicitlyActive = logStore.availableLogs.find((log) => log.active)
    if (explicitlyActive) {
      return explicitlyActive.name
    }

    if (daqStatus.loggingStatus !== 'active' && daqStatus.loggingStatus !== 'starting') {
      return null
    }

    if (logStore.availableLogs.length === 0) {
      return null
    }

    return logStore.availableLogs.reduce((latest, log) => {
      return getLogTimestamp(log) > getLogTimestamp(latest) ? log : latest
    }).name
  }

  function isActiveLog(log: { name: string; active?: boolean }) {
    return getActiveLogName() === log.name
  }

  async function handleDeleteTarget(allowed: boolean) {
    if (!allowed) {
      await confirmDialog('Error', 'Stop logging before deleting this file')
      deleteTarget.value = null
      return
    }

    if (!deleteTarget.value) return

    const message =
      deleteTarget.value.names.length === 1
        ? `Delete ${deleteTarget.value.names[0]}? This cannot be undone.`
        : `Delete ${deleteTarget.value.names.length} selected files? This cannot be undone.`

    const ok = await confirmDialog('Delete Log File', message, {
      confirmText: 'Delete',
      danger: true,
    })

    if (ok) {
      await confirmDelete()
    }

    deleteTarget.value = null
  }

  onMounted(() => {
    window.addEventListener('keydown', handleKeydown)
    dbcStore.fetchDbcs()
    dbcStore.fetchSignals()
  })

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', handleKeydown)
  })

  return {
    dbcStore,
    logStore,
    daqStatus,
    isOpen,
    activeTab,
    renameTarget,
    renameValue,
    deleteTarget,
    selectedLogNames,
    selectedDbcNames,
    selectionAnchor,
    isBulkDownloading,
    selectedLogCount,
    selectedDbcCount,
    selectableLogNames,
    renameIsValid,
    renameExtension,
    renameFilename,
    togglePanel,
    handleDbcUpload,
    selectDbc,
    showLogsTab,
    downloadLog,
    downloadSelectedLogs,
    startRename,
    cancelRename,
    saveRename,
    confirmDelete,
    toggleFileSelection,
    getSelectableNames,
    handleFileClick,
    isSelected,
    selectAll,
    clearSelection,
    requestBulkDelete,
    handleKeydown,
    isRenaming,
    isLogActionDisabled,
    isDbcActionDisabled,
    formatSize,
    formatDate,
    formatLogDate,
    getLogTimestamp,
    getActiveLogName,
    isActiveLog,
    handleDeleteTarget,
  }
}

export type FileManagerPanelModel = ReturnType<typeof useFileManagerPanel>
