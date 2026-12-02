const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gsmDesktop', {
  backupDatabase: () => ipcRenderer.invoke('gsm:backup-db'),
  restoreDatabase: () => ipcRenderer.invoke('gsm:restore-db'),
  openUserDataFolder: () => ipcRenderer.invoke('gsm:open-user-data'),
  getDbPath: () => ipcRenderer.invoke('gsm:get-db-path'),
  saveReportPdf: (payload) => ipcRenderer.invoke('gsm:report-save-pdf', payload),
  printReport: (payload) => ipcRenderer.invoke('gsm:report-print', payload),
  openFile: (filePath) => ipcRenderer.invoke('gsm:open-file', filePath),
  revealFile: (filePath) => ipcRenderer.invoke('gsm:reveal-file', filePath),
});
