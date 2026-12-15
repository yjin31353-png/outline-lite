'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  load: () => ipcRenderer.invoke('docs:load'),
  save: (docs) => ipcRenderer.invoke('docs:save', docs),
  info: () => ipcRenderer.invoke('app:info'),
  hide: () => ipcRenderer.invoke('app:hide'),
  openData: () => ipcRenderer.invoke('app:openData'),
  copy: (text) => ipcRenderer.invoke('app:copy', text),
  onRemote: (cb) => {
    ipcRenderer.on('docs:remote', (_e, docs) => cb(docs));
  },
  onSync: (cb) => {
    ipcRenderer.on('sync:info', (_e, info) => cb(info));
  },
  cloud: {
    status: () => ipcRenderer.invoke('cloud:status'),
    config: () => ipcRenderer.invoke('cloud:config'),
    saveConfig: (cfg) => ipcRenderer.invoke('cloud:saveConfig', cfg),
    syncNow: () => ipcRenderer.invoke('cloud:syncNow'),
    test: () => ipcRenderer.invoke('cloud:test'),
    onStatus: (cb) => { ipcRenderer.on('cloud:status', (_e, st) => cb(st)); },
  },
  ai: {
    chat: (payload) => ipcRenderer.invoke('ai:chat', payload),
  },
  onOpenDaily: (cb) => {
    ipcRenderer.on('app:openDaily', () => cb());
  },
  setBadge: (n) => ipcRenderer.send('app:badge', n),
  setTheme: (t) => ipcRenderer.send('app:theme', t),
  wall: {
    state: () => ipcRenderer.invoke('wall:state'),
    source: (src) => ipcRenderer.invoke('wall:source', src),
    nav: (op) => ipcRenderer.invoke('wall:nav', op),
    title: (t) => ipcRenderer.send('wall:title', t),
    onChange: (cb) => { ipcRenderer.on('wall:changed', (_e, st) => cb(st)); },
  },
});
