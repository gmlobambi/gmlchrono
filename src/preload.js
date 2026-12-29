// src/preload.js
const { contextBridge, ipcRenderer } = require("electron");

// Décalage horaire réel de Windows, tenu à jour par main.js (null = inconnu)
let systemBias = ipcRenderer.sendSync("get-system-bias");
ipcRenderer.on("system-bias", (e, bias) => { systemBias = bias; });

contextBridge.exposeInMainWorld("gml", {
  // Heure Windows, en ms, POUR L'AFFICHAGE uniquement : new Date(systemNow()) donne
  // la bonne heure locale. Pour mesurer une durée ou dater en ISO, garder Date.now().
  systemNow: () => {
    const now = new Date();
    if (systemBias === null) return now.getTime();
    return now.getTime() + (now.getTimezoneOffset() - systemBias) * 60000;
  },
  getDisplays: () => ipcRenderer.invoke("get-displays"),
  onDisplaysChanged: (cb) => ipcRenderer.on("displays-changed", () => cb()),
  openProjector: (opts) => ipcRenderer.invoke("open-projector", opts),
  isProjectorOpen: () => ipcRenderer.invoke("is-projector-open"),
  sendProjectorUpdate: (payload) => ipcRenderer.send("projector-update", payload),
  onProjectorUpdate: (cb) => ipcRenderer.on("projector-update", (e, data) => cb(data)),
  onProjectorConfig: (cb) => ipcRenderer.on("projector-config", (e, cfg) => cb(cfg)),
  exportCSV: (payload) => ipcRenderer.invoke("export-csv", payload),
  saveHistoryAs: (payload) => ipcRenderer.invoke("save-history-as", payload),
  saveHistoryPdf: (payload) => ipcRenderer.invoke("save-history-pdf", payload),
  getHistory: () => ipcRenderer.invoke("get-history"),
  clearHistory: () => ipcRenderer.invoke("clear-history"),
  saveSession: (data) => ipcRenderer.invoke("save-session", data),
  loadSession: () => ipcRenderer.invoke("load-session"),
  showOpenDialog: (opts) => ipcRenderer.invoke("show-open-dialog", opts),
  saveProgramAs: (payload) => ipcRenderer.invoke("save-program-as", payload),
  openProgramFile: () => ipcRenderer.invoke("open-program-file"),
  readHistoryFile: (p) => ipcRenderer.invoke("read-history-file", p),
  deleteHistoryFile: (p) => ipcRenderer.invoke("delete-history-file", p),
  loadHistoryIntoProgram: (p) => ipcRenderer.invoke("load-history-into-program", p),

  notifyStateUpdate: () => ipcRenderer.send("update-state-request"),


  // Remote helpers
  onRemoteCommand: (cb) => ipcRenderer.on("remote-command", (e, data) => cb(data)),
  broadcastRemote: (cmd) => ipcRenderer.invoke("broadcast-remote", cmd),

  // NEW: deliver server info (ip/port) from main
  onServerInfo: (cb) => ipcRenderer.on("server-info", (e, data) => cb(data)),
  // Mises à jour : main.js signale, l'utilisateur déclenche
  onUpdateState: (cb) => ipcRenderer.on("update-state", (e, state) => cb(state)),
  downloadUpdate: () => ipcRenderer.send("update-download"),
  installUpdate: () => ipcRenderer.send("update-install"),

  getServerInfo: () => ipcRenderer.invoke("get-server-info"),

  // Appareils connectés (télécommandes local + Cloudflare)
  getClients: () => ipcRenderer.invoke("get-clients"),
  onClientsUpdate: (cb) => ipcRenderer.on("clients-update", (e, data) => cb(data)),
  kickClient: (id) => ipcRenderer.send("kick-client", id),
  

   onMenuAction: (cb) => ipcRenderer.on("menu-action", (e, data) => cb(data)),

  // When main asks to save before quit (kept for backward compatibility; we removed prompt in main)
  onRequestSaveBeforeQuit: (cb) => ipcRenderer.on("request-save-before-quit", () => cb()),
  confirmSaveBeforeQuit: () => ipcRenderer.invoke("confirm-save-before-quit"),
   
  cloudflare: {
    start: () => ipcRenderer.invoke('cloudflare:start'),
    stop: () => ipcRenderer.invoke('cloudflare:stop'),
    status: () => ipcRenderer.invoke('cloudflare:status'),
    onUpdate: (callback) => ipcRenderer.on('cloudflare:update', (_, data) => callback(data))
  }
  
});

