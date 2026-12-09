import type { PanelState } from './types'

declare module 'orca' {
  interface PluginRequests {
    'pr.get': { output: PanelState }
    'pr.refresh': { output: PanelState }
  }
  interface PluginPanelEvents {
    'pr.updated': PanelState
  }
}
