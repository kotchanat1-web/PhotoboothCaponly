import { contextBridge, ipcRenderer } from 'electron'
import type { CameraInfo, EventSummary, EventSwitch, ExposureKey, PrinterInfo, PrintSize, RemoteInfo, ShareInfo, SwitchAction, SwitchInfo, StudioCommand, StudioResult, StudioState } from '../shared/studio'
import type { BoothMode, CameraSettingKey, CameraSettingsInfo, EventInfo, TestShot, RpcMethod, Snapshot, UiEvent } from '../shared/types'
import type { PhotoEdit } from '../shared/edit'

type RpcHandler = () => Promise<unknown>
const handlers = new Map<RpcMethod, RpcHandler>()

ipcRenderer.on('rpc:req', async (_e, msg: { id: string; method: RpcMethod }) => {
  const h = handlers.get(msg.method)
  try {
    if (!h) throw new Error(`no handler for ${msg.method}`)
    ipcRenderer.send('rpc:res', { id: msg.id, ok: true, data: await h() })
  } catch (err) {
    ipcRenderer.send('rpc:res', { id: msg.id, ok: false, error: String(err) })
  }
})

const api = {
  getMode: (): Promise<BoothMode> => ipcRenderer.invoke('app:mode'),
  studio: {
    getState: (): Promise<StudioState> => ipcRenderer.invoke('studio:get-state'),
    onState: (cb: (s: StudioState) => void): (() => void) => {
      const fn = (_e: unknown, s: StudioState) => cb(s)
      ipcRenderer.on('studio:state', fn)
      return () => ipcRenderer.removeListener('studio:state', fn)
    },
    command: (cmd: StudioCommand): Promise<StudioResult> => ipcRenderer.invoke('studio:command', cmd),
    remote: (): Promise<RemoteInfo> => ipcRenderer.invoke('studio:remote'),
    resetPairing: (): Promise<void> => ipcRenderer.invoke('studio:reset-pairing'),
    camera: (): Promise<CameraInfo> => ipcRenderer.invoke('studio:camera'),
    /** both answer with an error text, or null when it worked */
    setExposure: (key: ExposureKey, value: string): Promise<string | null> => ipcRenderer.invoke('studio:camera-set', key, value),
    shoot: (): Promise<string | null> => ipcRenderer.invoke('studio:camera-shoot'),
    printer: (): Promise<PrinterInfo> => ipcRenderer.invoke('studio:printer'),
    choosePrinter: (name: string | null): Promise<PrinterInfo> => ipcRenderer.invoke('studio:printer-choose', name),
    /** both answer with an error text, or null when it worked; setup resolves when the driver's window is closed */
    setupPrinter: (size: PrintSize): Promise<string | null> => ipcRenderer.invoke('studio:printer-setup', size),
    testPrint: (size: PrintSize): Promise<string | null> => ipcRenderer.invoke('studio:printer-test', size),
    switches: (): Promise<SwitchInfo> => ipcRenderer.invoke('studio:switches'),
    /** answers with an error text, or null when it worked; reset resolves when the power is back */
    setSwitch: (channel: number, action: SwitchAction): Promise<string | null> => ipcRenderer.invoke('studio:switch-set', channel, action),
    events: (): Promise<EventSummary[]> => ipcRenderer.invoke('studio:events'),
    createEvent: (name: string, sameSettings: boolean, sure: boolean): Promise<EventSwitch> => ipcRenderer.invoke('studio:event-create', name, sameSettings, sure),
    openEvent: (id: string, sure: boolean): Promise<EventSwitch> => ipcRenderer.invoke('studio:event-open', id, sure),
    /** answers with an error text, or null when it worked */
    renameEvent: (name: string): Promise<string | null> => ipcRenderer.invoke('studio:event-rename', name),
    showEventFolder: (): Promise<void> => ipcRenderer.invoke('studio:event-folder'),
    share: (): Promise<ShareInfo> => ipcRenderer.invoke('studio:share'),
    setHidden: (queue: number, hidden: boolean): Promise<void> => ipcRenderer.invoke('studio:set-hidden', queue, hidden),
    /** writes the QR sign and shows it in Explorer */
    saveSign: (): Promise<void> => ipcRenderer.invoke('studio:save-sign')
  },
  getSnapshot: (): Promise<Snapshot> => ipcRenderer.invoke('booth:get-snapshot'),
  onSnapshot: (cb: (s: Snapshot) => void): (() => void) => {
    const fn = (_e: unknown, s: Snapshot) => cb(s)
    ipcRenderer.on('booth:snapshot', fn)
    return () => ipcRenderer.removeListener('booth:snapshot', fn)
  },
  send: (ev: UiEvent): void => ipcRenderer.send('booth:event', ev),
  /** DEC-036: the event page, its sign and its latest rounds (event mode only) */
  event: {
    info: (): Promise<EventInfo> => ipcRenderer.invoke('event:info'),
    rename: (name: string): Promise<void> => ipcRenderer.invoke('event:rename', name),
    newEvent: (name: string): Promise<void> => ipcRenderer.invoke('event:new', name),
    setHidden: (id: string, hidden: boolean): Promise<boolean> => ipcRenderer.invoke('event:hide', id, hidden),
    /** writes the QR sign and shows it in Explorer; answers an error text or null */
    saveSign: (): Promise<string | null> => ipcRenderer.invoke('event:sign'),
    /** DEC-039 */
    camera: (): Promise<CameraSettingsInfo | null> => ipcRenderer.invoke('event:camera'),
    setCamera: (key: CameraSettingKey, value: string): Promise<string | null> => ipcRenderer.invoke('event:camera-set', key, value),
    liveMean: (): Promise<number | null> => ipcRenderer.invoke('event:live-mean'),
    cameraProp: (code: number, value?: number): Promise<unknown> => ipcRenderer.invoke('event:camera-prop', code, value),
    testShot: (): Promise<TestShot | string> => ipcRenderer.invoke('event:test-shot'),
    simulate: (on: boolean): Promise<boolean> => ipcRenderer.invoke('event:simulate', on),
    setEdit: (edit: PhotoEdit): Promise<string | null> => ipcRenderer.invoke('event:set-edit', edit),
    autoExposure: (): Promise<TestShot | string> => ipcRenderer.invoke('event:auto-exposure'),
    applyAdvice: (change: Record<string, string>): Promise<TestShot | string> => ipcRenderer.invoke('event:apply-advice', change)
  },
  /** DEC-035: the live view recorded during the countdown before shot `shot` */
  saveClip: (shot: number, data: ArrayBuffer): Promise<void> => ipcRenderer.invoke('booth:clip', shot, data),
  handleRpc: (method: RpcMethod, h: RpcHandler): void => {
    handlers.set(method, h)
  }
}

export type BoothApi = typeof api
contextBridge.exposeInMainWorld('booth', api)
