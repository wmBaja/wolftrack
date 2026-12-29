import { computed, ref, watch } from 'vue'
import { useDataSourceStore } from '@/core/stores/dataSourceStore'
import {
  useDaqConnectionStore,
  type DaqTarget,
} from '@/features/data-source/stores/daqConnectionStore'
import { useDbcStore } from '@/core/stores/dbcStore'
import { useLiveDataStore } from '@/core/stores/liveDataStore'
import { useLogDataStore } from '@/core/stores/logDataStore'

export function useDataSourcePanel() {
  const dataSource = useDataSourceStore()
  const daqConnection = useDaqConnectionStore()
  const dbcStore = useDbcStore()
  const liveData = useLiveDataStore()
  const logData = useLogDataStore()

  watch(
    () => [dataSource.config.source, dataSource.status],
    ([source, status]) => {
      if (source === 'logfile' && status === 'running') {
        logData.startPollingStatus()
      } else {
        logData.stopPolling()
        if (source === 'logfile' && status !== 'running') {
          logData.stopPlayback()
        }
      }
    },
    { immediate: true },
  )

  const isOpen = ref(false)
  const sourceMode = ref<'zmq' | 'logfile'>(dataSource.config.source)
  const logFilePath = ref<string>(dataSource.config.log_file ?? '')
  const playbackSpeed = ref<number>(dataSource.config.playback_speed ?? 0.0)
  const liveBufferWindowSeconds = ref<number>(dataSource.config.live_buffer_window_seconds ?? 15)
  const daqHost = ref<string>(daqConnection.target.host)
  const daqPort = ref<number>(daqConnection.target.port || 5000)
  const logFileBlob = ref<File | null>(null)

  function isCurrentDaqTarget(host: string, port: number) {
    return daqConnection.target.host === host.trim() && daqConnection.target.port === Number(port)
  }

  function syncDraftState() {
    sourceMode.value = dataSource.config.source
    logFilePath.value = dataSource.config.log_file ?? ''
    playbackSpeed.value = dataSource.config.playback_speed ?? 0.0
    liveBufferWindowSeconds.value = dataSource.config.live_buffer_window_seconds ?? 15
    daqHost.value = daqConnection.target.host
    daqPort.value = daqConnection.target.port || 5000
    logFileBlob.value = null
  }

  function openPanel() {
    syncDraftState()
    dbcStore.fetchDbcs()
    isOpen.value = true
  }

  function handleLogFileChange(event: Event) {
    const file = (event.target as HTMLInputElement).files?.[0]
    if (!file) return

    logFileBlob.value = file
    logFilePath.value = file.name
  }

  function syncDaqTargetDraft() {
    daqConnection.target.host = daqHost.value.trim()
    daqConnection.target.port = Number(daqPort.value)
  }

  function prepareForNewStream() {
    if (Object.keys(liveData.buffers).length === 0) {
      return true
    }

    const proceed = window.confirm(
      'Starting a new session will clear existing data on the dashboard. Continue?',
    )
    if (!proceed) return false

    liveData.clearBuffers()
    return true
  }

  async function applyLogfileConfig() {
    if (!prepareForNewStream()) return

    await dataSource.applyConfig(
      {
        source: 'logfile',
        log_file: logFilePath.value || null,
        playback_speed: playbackSpeed.value,
      },
      {
        logFileBlob: logFileBlob.value,
      },
    )

    if (dataSource.status !== 'error') {
      await dbcStore.fetchSignals()
    }
  }

  async function connectToDaq() {
    const isResumingReadyStream =
      daqConnection.connectionState === 'ready' && isCurrentDaqTarget(daqHost.value, daqPort.value)
    if (!isResumingReadyStream && !prepareForNewStream()) return

    syncDaqTargetDraft()

    await dataSource.applyConfig(
      {
        source: 'zmq',
        log_file: null,
        playback_speed: 0.0,
        live_buffer_window_seconds: liveBufferWindowSeconds.value,
      },
      {
        logFileBlob: null,
      },
    )

    if (dataSource.status === 'error') return

    const connected = await daqConnection.connect({ autostart: isResumingReadyStream })
    if (connected) {
      await dbcStore.fetchSignals()
    }
  }

  async function stopDaqStreaming() {
    await daqConnection.stopStreaming()
  }

  async function disconnectDaq() {
    await daqConnection.disconnect()
  }

  async function stopDataSource() {
    await dataSource.stop()
    if (dataSource.status === 'stopped') {
      logData.stopPolling()
      logData.clearBuffers()
    }
  }

  async function discoverDaqs() {
    await daqConnection.discoverServices()
  }

  function useTarget(target: DaqTarget) {
    daqConnection.selectTarget(target)
    daqHost.value = target.host
    daqPort.value = target.port
  }

  const canStartReadyStream = computed(() => {
    return (
      daqConnection.connectionState === 'ready' && isCurrentDaqTarget(daqHost.value, daqPort.value)
    )
  })

  const canDisconnectDaq = computed(() => {
    return (
      daqConnection.connectionState === 'connected' || daqConnection.connectionState === 'ready'
    )
  })

  const isLiveBufferWindowLocked = computed(() => {
    return sourceMode.value === 'zmq' && daqConnection.isConnected
  })

  const daqPrimaryActionLabel = computed(() => {
    if (isBusy.value) {
      return canStartReadyStream.value ? 'Starting...' : 'Connecting...'
    }

    return canStartReadyStream.value ? 'Start' : 'Connect'
  })

  const daqStatusColor = computed(() => {
    if (dataSource.config.source === 'logfile') {
      if (logData.status.status === 'loading') return 'var(--color-warning)'
      if (logData.status.status === 'ready' && logData.isPlaying) return 'var(--color-success)'
      if (logData.status.status === 'ready') return 'var(--color-blue-text)'
      return 'var(--color-muted)'
    }

    switch (daqConnection.connectionState) {
      case 'connected':
        return 'var(--color-success)'
      case 'ready':
        return 'var(--color-blue-text)'
      case 'checking':
      case 'connecting':
      case 'discovering':
        return 'var(--color-warning)'
      case 'error':
        return 'var(--color-danger)'
      default:
        return 'var(--color-muted)'
    }
  })

  const daqStatusLabel = computed(() => {
    if (dataSource.config.source === 'logfile') {
      if (logData.status.status === 'loading') return 'Indexing'
      if (logData.status.status === 'ready') {
        if (logData.isPlaying) return 'Playing'
        if (logData.currentTime >= logData.status.end_ts && logData.status.end_ts > 0)
          return 'Finished'
        return 'Ready'
      }
      return 'Idle'
    }

    switch (daqConnection.connectionState) {
      case 'connected':
        return 'Streaming'
      case 'ready':
        return 'Ready'
      case 'checking':
        return 'Checking'
      case 'connecting':
        return 'Connecting'
      case 'discovering':
        return 'Discovering'
      case 'error':
        return 'Error'
      default:
        return 'Disconnected'
    }
  })

  const panelError = computed(() => daqConnection.error || dataSource.error)
  const isBusy = computed(() => {
    return (
      dataSource.status === 'loading' ||
      daqConnection.connectionState === 'checking' ||
      daqConnection.connectionState === 'connecting' ||
      daqConnection.connectionState === 'discovering'
    )
  })

  const healthSummary = computed(() => {
    const health = daqConnection.health
    if (!health) return null

    const sessionState =
      daqConnection.loggingStatus === 'starting'
        ? 'active'
        : daqConnection.loggingStatus === 'stopping'
          ? 'idle'
          : daqConnection.loggingActive
            ? 'active'
            : typeof health.session === 'boolean'
              ? health.session
                ? 'active'
                : 'idle'
              : 'idle'

    return {
      session: sessionState,
      can: health.can_connected ? 'ready' : 'offline',
      dbc: health.dbc_loaded ? 'loaded' : 'missing',
    }
  })

  const activeDbcLabel = computed(() => dbcStore.activeDbc || 'No DBC selected')

  function clampProgress(value: number) {
    if (!Number.isFinite(value)) return 0

    return Math.min(100, Math.max(0, Math.round(value)))
  }

  const isLogIndexing = computed(() => logData.status.status === 'loading')
  const logIndexProgress = computed(() => {
    if (logData.status.status === 'ready') return 100

    return clampProgress(logData.status.progress)
  })
  const logIndexStatusText = computed(() => {
    if (isLogIndexing.value) return `Indexing (${logIndexProgress.value}%)`
    if (logData.status.status === 'ready') return 'Indexed (100%)'

    return 'Idle'
  })

  return {
    dataSource,
    daqConnection,
    dbcStore,
    liveData,
    logData,
    isOpen,
    sourceMode,
    logFilePath,
    playbackSpeed,
    liveBufferWindowSeconds,
    daqHost,
    daqPort,
    logFileBlob,
    isCurrentDaqTarget,
    syncDraftState,
    openPanel,
    handleLogFileChange,
    syncDaqTargetDraft,
    prepareForNewStream,
    applyLogfileConfig,
    connectToDaq,
    stopDaqStreaming,
    disconnectDaq,
    stopDataSource,
    discoverDaqs,
    useTarget,
    canStartReadyStream,
    canDisconnectDaq,
    isLiveBufferWindowLocked,
    daqPrimaryActionLabel,
    daqStatusColor,
    daqStatusLabel,
    panelError,
    isBusy,
    healthSummary,
    activeDbcLabel,
    clampProgress,
    isLogIndexing,
    logIndexProgress,
    logIndexStatusText,
  }
}

export type DataSourcePanelModel = ReturnType<typeof useDataSourcePanel>
