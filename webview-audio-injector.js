const { ipcRenderer } = require('electron');

let currentVolume = 1.0;

function applyVolume(mediaElement) {
    // Skip tiny differences to avoid redundant writes (and volumechange feedback)
    if (Math.abs(mediaElement.volume - currentVolume) > 0.01) {
        mediaElement.volume = currentVolume;
    }
}

function applyVolumeToAll() {
    document.querySelectorAll('video, audio').forEach(applyVolume);
}

ipcRenderer.on('set-volume', (event, volume) => {
    currentVolume = volume;
    applyVolumeToAll();
});

// Enforce volume on new media elements and when the page tries to change it.
// Capture phase: media events don't bubble, but they can be caught on window.
['loadedmetadata', 'volumechange'].forEach((type) => {
    window.addEventListener(type, (e) => {
        if (e.target.tagName === 'VIDEO' || e.target.tagName === 'AUDIO') {
            applyVolume(e.target);
        }
    }, true);
});

document.addEventListener('DOMContentLoaded', applyVolumeToAll);
