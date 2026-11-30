const { app, BrowserWindow, ipcMain, screen, globalShortcut, session } = require('electron');
const path = require('path');
const fs = require('fs');
const log = require('electron-log');

let autoUpdater;
try {
    ({ autoUpdater } = require('electron-updater'));
    autoUpdater.logger = log;
    autoUpdater.logger.transports.file.level = 'info';
} catch (e) {
    console.warn('Failed to load electron-updater. Auto-updates will be disabled.');
    const EventEmitter = require('events');
    autoUpdater = new EventEmitter();
    autoUpdater.checkForUpdates = () => Promise.resolve(null);
    autoUpdater.quitAndInstall = () => {};
}

let configWindow;
let overlayWindow;

const CONFIG_PATH = path.join(app.getPath('userData'), 'config.json');

let cachedConfig = { sources: [], settings: {} };

async function loadConfig() {
    try {
        const data = await fs.promises.readFile(CONFIG_PATH, 'utf-8');
        cachedConfig = JSON.parse(data);
        return cachedConfig;
    } catch (error) {
        if (error.code !== 'ENOENT') {
            console.error('Error loading config:', error);
        }
    }
    return { sources: [], settings: {} };
}

let saveTimeout;
async function saveConfig(data) {
    cachedConfig = data;
    // Cancel a pending debounced write so it cannot overwrite this newer save
    if (saveTimeout) {
        clearTimeout(saveTimeout);
        saveTimeout = null;
    }
    try {
        await fs.promises.writeFile(CONFIG_PATH, JSON.stringify(data, null, 2));
    } catch (error) {
        console.error('Error saving config:', error);
    }
}

function debouncedSaveConfig(data) {
    cachedConfig = data; // Memory updates immediately; only the disk write is debounced
    if (saveTimeout) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
        saveTimeout = null;
        saveConfig(data);
    }, 1000);
}

function createConfigWindow() {
    if (configWindow && !configWindow.isDestroyed()) {
        configWindow.focus();
        return;
    }

    configWindow = new BrowserWindow({
        width: 900,
        height: 700,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true
        }
    });

    configWindow.loadFile('index.html');

    configWindow.webContents.on('did-finish-load', async () => {
        const config = await loadConfig();
        configWindow.webContents.send('load-settings', config);
    });

    configWindow.on('closed', () => {
        configWindow = null;
    });
}

function createOverlayWindow() {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
        return overlayWindow;
    }

    const { width, height } = screen.getPrimaryDisplay().workAreaSize;

    overlayWindow = new BrowserWindow({
        x: 0,
        y: 0,
        width,
        height,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        skipTaskbar: true,
        hasShadow: false,
        webPreferences: {
            nodeIntegration: true, // Required for overlay-manager to require('electron')
            contextIsolation: false,
            webviewTag: true, // Required for <webview>
            backgroundThrottling: false // Prevent throttling when not focused
        }
    });

    overlayWindow.setAlwaysOnTop(true, 'screen-saver');

    // Click-through by default; overlay-manager requests interaction when needed (edit mode, menu, interactive source)
    overlayWindow.setIgnoreMouseEvents(true, { forward: true });

    overlayWindow.loadFile('overlay-container.html');

    overlayWindow.webContents.on('ipc-message', (event, channel, ...args) => {
        if (channel === 'menu-opened') {
            overlayWindow.setIgnoreMouseEvents(false);
        } else if (channel === 'menu-closed') {
            overlayWindow.setIgnoreMouseEvents(true, { forward: true });
        } else if (channel === 'set-ignore-mouse') {
            overlayWindow.setIgnoreMouseEvents(args[0], args[1]);
        } else if (channel === 'sources-modified') {
            // Overlay edited sources: persist and mirror to the settings window
            const sources = args[0];
            if (cachedConfig) {
                cachedConfig.sources = sources;
                saveConfig(cachedConfig);
            }
            sendToConfig('sources-modified', sources);
        }
    });

    overlayWindow.on('closed', () => {
        overlayWindow = null;
    });

    return overlayWindow;
}

function sendToOverlay(channel, ...args) {
    if (overlayWindow && !overlayWindow.isDestroyed()) {
        overlayWindow.webContents.send(channel, ...args);
    }
}

function sendToConfig(channel, ...args) {
    if (configWindow && !configWindow.isDestroyed()) {
        configWindow.webContents.send(channel, ...args);
    }
}

function applyContentProtection(win, settings) {
    if (settings && settings.hideFromObs !== undefined) {
        win.setContentProtection(settings.hideFromObs);
    }
}

// --- IPC Handlers ---

ipcMain.on('launch-overlay', (event, data) => {
    // data = { sources: [], settings: {}, options: { temporary: boolean } }
    if (!data.options || !data.options.temporary) {
        saveConfig(data);
    }

    globalShortcut.unregisterAll();
    const settings = data.settings || {};
    const shortcut = settings.menuShortcut || 'Shift+F1';
    const toggleShortcut = settings.toggleShortcut || 'Shift+F2';

    try {
        globalShortcut.register(shortcut, () => sendToOverlay('toggle-menu'));
        globalShortcut.register(toggleShortcut, () => sendToOverlay('toggle-sources-visibility'));
    } catch (err) {
        console.error('Failed to register shortcut:', err);
    }

    const win = createOverlayWindow();
    applyContentProtection(win, settings);

    const sendSources = () => win.webContents.send('update-sources', data.sources);
    if (win.webContents.isLoading()) {
        win.webContents.once('did-finish-load', sendSources);
    } else {
        sendSources();
    }
});

ipcMain.on('update-sources-realtime', (event, data) => {
    debouncedSaveConfig(data);

    if (overlayWindow && !overlayWindow.isDestroyed()) {
        applyContentProtection(overlayWindow, data.settings);
        overlayWindow.webContents.send('update-sources', data.sources);
    }
});

ipcMain.on('close-app', () => {
    app.quit();
});

// --- Auto Update Logic ---

ipcMain.on('check-for-update', () => {
    if (!app.isPackaged) {
        // Dev mode: simulate "no update" (nothing to simulate without a window)
        if (configWindow) {
            sendToConfig('update-message', { state: 'checking' });
            setTimeout(() => sendToConfig('update-message', { state: 'update-not-available' }), 2000);
        }
        return;
    }

    autoUpdater.checkForUpdates();
    sendToConfig('update-message', { state: 'checking' });
});

ipcMain.on('quit-and-install', () => {
    autoUpdater.quitAndInstall();
});

autoUpdater.on('update-available', (info) => {
    log.info('Update available:', info);
    sendToConfig('update-message', { state: 'update-available' });
});

autoUpdater.on('update-not-available', (info) => {
    log.info('Update not available:', info);
    sendToConfig('update-message', { state: 'update-not-available' });
});

autoUpdater.on('error', (err) => {
    log.error('Update error:', err);
    sendToConfig('update-message', { state: 'error', message: err.message });
});

autoUpdater.on('download-progress', (progressObj) => {
    sendToConfig('update-message', { state: 'download-progress', progress: progressObj.percent });
});

autoUpdater.on('update-downloaded', () => {
    log.info('Update downloaded');
    sendToConfig('update-message', { state: 'update-downloaded' });
});

// App Lifecycle

// Webview/iframe embedding needs these response headers removed
const STRIPPED_HEADERS = [
    'x-frame-options',
    'content-security-policy',
    'frame-ancestors',
    'strict-transport-security'
];

function configureSession(sess) {
    sess.webRequest.onHeadersReceived((details, callback) => {
        const responseHeaders = Object.assign({}, details.responseHeaders);
        for (const header of Object.keys(responseHeaders)) {
            if (STRIPPED_HEADERS.includes(header.toLowerCase())) {
                delete responseHeaders[header];
            }
        }
        callback({ cancel: false, responseHeaders });
    });
}

app.whenReady().then(() => {
    configureSession(session.defaultSession);
    // Partitioned webview sessions are created later
    app.on('session-created', configureSession);

    createConfigWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createConfigWindow();
        }
    });
});

app.on('will-quit', () => {
    globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
