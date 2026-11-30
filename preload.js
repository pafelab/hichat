const { contextBridge, ipcRenderer } = require('electron');

const SEND_CHANNELS = ['launch-overlay', 'close-app', 'update-sources-realtime', 'check-for-update', 'quit-and-install'];
const RECEIVE_CHANNELS = ['load-settings', 'sources-modified', 'update-message'];

contextBridge.exposeInMainWorld('api', {
    send: (channel, data) => {
        if (SEND_CHANNELS.includes(channel)) {
            ipcRenderer.send(channel, data);
        }
    },
    on: (channel, func) => {
        if (RECEIVE_CHANNELS.includes(channel)) {
            // Deliberately strip event as it includes `sender`
            ipcRenderer.on(channel, (event, ...args) => func(...args));
        }
    }
});
