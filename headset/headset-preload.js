/**
 * CelyaVox - Preload de la fenêtre cachée du casque (headset.html)
 * Pont minimal entre le pilote HID et le processus principal.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('headsetBridge', {
  // Bouton du casque → processus principal → page (app/Phone)
  emit: (event, payload) => ipcRenderer.send('headset:event', { event, payload }),
  // État de l'appel envoyé par la page → voyants/sonnerie du casque
  onCallState: (cb) => ipcRenderer.on('headset:call-state', (_e, state) => cb(state)),
  // Journalisation dans le log de l'application
  log: (message) => ipcRenderer.send('headset:log', String(message)),
});
