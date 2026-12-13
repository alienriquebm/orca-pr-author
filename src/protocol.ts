import type { PanelState } from './types'

declare module 'orca' {
  interface PluginRequests {
    'pr.get': { output: PanelState }
    'pr.refresh': { output: PanelState }
    'pr.copy': { input: { text: string }; output: { ok: boolean } }
  }
  interface PluginPanelEvents {
    'pr.updated': PanelState
  }
}
