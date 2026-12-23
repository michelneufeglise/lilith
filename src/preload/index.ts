import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { AudioChunk, LilithBridge, LilithEvent } from '@shared/types'

const invoke = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(`lilith:${channel}`, ...args)

const bridge: LilithBridge = {
  getStatus: () => invoke('getStatus'),
  getHistory: () => invoke('getHistory'),
  send: (text, files) => invoke('send', text, files ?? []),
  pickFiles: () => invoke('pickFiles'),
  filePath: (file) => webUtils.getPathForFile(file),
  addProject: () => invoke('addProject'),
  switchProject: (id) => invoke('switchProject', id),
  removeProject: (id) => invoke('removeProject', id),
  getTerminal: () => invoke('getTerminal'),
  runCommand: (command) => invoke('runCommand', command),
  killCommand: (id) => invoke('killCommand', id),
  clearTerminal: () => invoke('clearTerminal'),
  interrupt: () => invoke('interrupt'),
  newConversation: () => invoke('newConversation'),
  answerApproval: (id, allow) => invoke('answerApproval', id, allow),
  setApiKey: (key) => invoke('setApiKey', key),
  clearApiKey: () => invoke('clearApiKey'),
  updateSettings: (patch) => invoke('updateSettings', patch),
  openMcpConfig: () => invoke('openMcpConfig'),
  openGraph: () => invoke('openGraph'),
  reloadMcpConfig: () => invoke('reloadMcpConfig'),
  pickAvatar: () => invoke('pickAvatar'),
  loadAvatar: () => invoke('loadAvatar'),
  onEvent: (handler) => {
    const listener = (_e: IpcRendererEvent, event: LilithEvent) => handler(event)
    ipcRenderer.on('lilith:event', listener)
    return () => ipcRenderer.removeListener('lilith:event', listener)
  },
  speak: (id, text) => invoke('speak', id, text),
  stopSpeaking: () => invoke('stopSpeaking'),
  listenStart: () => invoke('listenStart'),
  listenStop: () => invoke('listenStop'),
  listenCancel: () => invoke('listenCancel'),
  sendMic: (chunk) => ipcRenderer.send('lilith:mic', chunk),
  voiceCommand: (command) => invoke('voiceCommand', command),
  publishVoiceState: (state) => ipcRenderer.send('lilith:voiceState', state),
  getVoiceState: () => invoke('getVoiceState'),
  orbMenu: () => ipcRenderer.send('lilith:orbMenu'),
  orbPresence: (presence) => ipcRenderer.send('lilith:orbPresence', presence),
  showConversation: (openSettings) => invoke('showConversation', openSettings),
  onAudio: (handler) => {
    const listener = (_e: IpcRendererEvent, chunk: AudioChunk) => handler(chunk)
    ipcRenderer.on('lilith:audio', listener)
    return () => ipcRenderer.removeListener('lilith:audio', listener)
  }
}

contextBridge.exposeInMainWorld('lilith', bridge)
