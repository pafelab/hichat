// --- State ---

let sources = [];
let selectedSourceId = null;
let globalSettings = {
    menuShortcut: 'Shift+F1',
    toggleShortcut: 'Shift+F2',
    hideFromObs: false,
    language: 'en'
};

// --- DOM Elements ---
const sourceListEl = document.getElementById('source-list');
const propForm = document.getElementById('properties-form');
const noSelectionMsg = document.getElementById('no-selection-msg');
const launchBtn = document.getElementById('launch');
const launchAllBtn = document.getElementById('launch-all');
const closeBtn = document.getElementById('close-app');
const statusEl = document.getElementById('status');
const launchTipEl = document.getElementById('launch-tip');

const propInputs = {
    name: document.getElementById('prop-name'),
    url: document.getElementById('prop-url'),
    width: document.getElementById('prop-width'),
    height: document.getElementById('prop-height'),
    x: document.getElementById('prop-x'),
    y: document.getElementById('prop-y'),
    muted: document.getElementById('prop-muted'),
    volume: document.getElementById('prop-volume'),
    opacity: document.getElementById('prop-opacity'),
    zoom: document.getElementById('prop-zoom'),
    interact: document.getElementById('prop-interact'),
    css: document.getElementById('prop-css')
};

const settingsInputs = {
    menuShortcut: document.getElementById('menu-shortcut'),
    toggleShortcut: document.getElementById('toggle-shortcut'),
    hideFromObs: document.getElementById('hide-from-obs'),
};

const customSelect = document.querySelector('.custom-select');
const customOptions = document.querySelectorAll('.custom-option');
const currentLangText = document.getElementById('current-lang-text');
const currentFlag = document.getElementById('current-flag');

const updateStatusText = document.getElementById('update-status-text');
const updateProgress = document.getElementById('update-progress');
const downloadProgressBar = document.getElementById('download-progress-bar');
const restartUpdateBtn = document.getElementById('restart-update-btn');
const checkUpdateBtn = document.getElementById('check-update-btn');

// --- Helpers ---
function generateId() {
    return Math.random().toString(36).slice(2, 11);
}

function setStatus(msg, isError = false) {
    statusEl.innerText = msg;
    statusEl.className = isError ? 'error' : '';
    setTimeout(() => {
        statusEl.innerText = '';
        statusEl.className = '';
    }, 3000);
}

function getSelectedSource() {
    return sources.find(s => s.id === selectedSourceId);
}

// Debounced push of the current state to the main process (live overlay update).
let notifyTimeout;
function notifyMain() {
    clearTimeout(notifyTimeout);
    notifyTimeout = setTimeout(() => {
        window.api.send('update-sources-realtime', {
            sources,
            settings: globalSettings
        });
    }, 200);
}

// --- Localization ---
function getTranslation(key) {
    const lang = globalSettings.language || 'en';
    return translations[lang] ? (translations[lang][key] || translations['en'][key]) : translations['en'][key];
}

// [selector, translation key]: the element's text is replaced.
const TEXT_BINDINGS = [
    ['[data-tab="sources"]', 'tabSources'],
    ['[data-tab="settings"]', 'tabSettings'],
    ['.source-list-panel .panel-header h2', 'panelSources'],
    ['#add-source-btn', 'btnAdd'],
    ['.properties-panel .panel-header h2', 'panelProperties'],
    ['#no-selection-msg', 'msgNoSelection'],
    ['#prop-interact ~ span', 'labelInteractive'],
    ['#menu-shortcut ~ small', 'descMenuShortcut'],
    ['#toggle-shortcut ~ small', 'descToggleShortcut'],
    ['#hide-from-obs ~ span', 'labelHideObs'],
    ['.form-group:has(#hide-from-obs) small', 'descHideObs'], // the <small> is a sibling of the label, not of the input
    ['#update-title', 'updateTitle'],
    ['#check-update-btn', 'btnCheckUpdate'],
    ['#restart-update-btn', 'btnRestart'],
    ['.tips-box h3', 'tipsTitle'],
    ['#launch', 'btnOpenNew'],
    ['#launch-all', 'btnOpenAll'],
    ['#delete-source-btn', 'btnDelete']
];

// [input id, translation key]: the text of that field's label is replaced.
const LABEL_BINDINGS = [
    ['prop-name', 'labelName'],
    ['prop-url', 'labelUrl'],
    ['prop-width', 'labelWidth'],
    ['prop-height', 'labelHeight'],
    ['prop-x', 'labelX'],
    ['prop-y', 'labelY'],
    ['prop-volume', 'labelAudio'],
    ['prop-css', 'labelCustomCss'],
    ['menu-shortcut', 'labelMenuShortcut'],
    ['toggle-shortcut', 'labelToggleShortcut'],
    ['language-select', 'labelLanguage']
];

// Labels without a matching `for` attribute are the first label of the input's form group.
function labelFor(inputId) {
    return document.querySelector(`label[for="${inputId}"]`)
        || document.getElementById(inputId).closest('.form-group').querySelector('label');
}

function markLanguageOption(option) {
    currentLangText.innerText = option.innerText.trim();
    currentFlag.src = option.dataset.flag;
    customOptions.forEach(opt => opt.classList.toggle('selected', opt === option));
}

function updateLanguage(lang) {
    if (!translations[lang]) lang = 'en';
    const t = translations[lang];

    document.title = t.appTitle;
    document.querySelector('h1').innerHTML = '🎨 ' + t.appTitle;
    TEXT_BINDINGS.forEach(([selector, key]) => {
        document.querySelector(selector).innerText = t[key];
    });
    LABEL_BINDINGS.forEach(([inputId, key]) => {
        labelFor(inputId).innerText = t[key];
    });

    document.getElementById('add-source-btn').title = t.btnAdd;
    closeBtn.innerText = '❌ ' + t.btnClose;

    // These labels hold a nested value element / input, so only their text node is replaced.
    document.getElementById('prop-muted').parentNode.lastChild.textContent = ' ' + t.labelMute;
    labelFor('prop-opacity').firstChild.textContent = t.labelOpacity + ': ';
    labelFor('prop-zoom').firstChild.textContent = t.labelZoom + ': ';

    // Tips contain markup. The language names in the dropdown are intentionally not translated.
    document.querySelectorAll('.tips-box ul li').forEach((li, i) => {
        li.innerHTML = t['tip' + (i + 1)];
    });
}

// --- Source Management ---

function addSource() {
    const newSource = {
        id: generateId(),
        name: 'New Source',
        url: '',
        width: 400,
        height: 600,
        x: 50,
        y: 50,
        zIndex: sources.length + 1,
        audio: { muted: false, volume: 100 },
        opacity: 1.0,
        zoom: 1.0,
        interact: false,
        css: ''
    };
    sources.push(newSource);
    renderSourceList();
    selectSource(newSource.id);
    notifyMain();
}

function removeSource(id) {
    if (confirm('Are you sure you want to delete this source?')) {
        sources = sources.filter(s => s.id !== id);
        if (selectedSourceId === id) {
            selectSource(null);
        }
        renderSourceList();
        notifyMain();
    }
}

function moveSource(direction) {
    if (!selectedSourceId) return;
    const idx = sources.findIndex(s => s.id === selectedSourceId);
    if (idx === -1) return;

    const target = direction === 'up' ? idx - 1 : idx + 1;
    if (target >= 0 && target < sources.length) {
        [sources[idx], sources[target]] = [sources[target], sources[idx]];
    }

    // Z-Index follows list order
    sources.forEach((s, i) => s.zIndex = i + 1);

    renderSourceList();
    notifyMain();
}

function selectSource(id) {
    selectedSourceId = id;
    renderSourceList(); // Update active class

    if (id) {
        const source = getSelectedSource();
        if (source) {
            loadSourceToForm(source);
            propForm.style.display = 'block';
            noSelectionMsg.style.display = 'none';
        }
    } else {
        propForm.style.display = 'none';
        noSelectionMsg.style.display = 'block';
    }
}

function loadSourceToForm(source) {
    const volume = source.audio?.volume || 100;
    const opacity = source.opacity !== undefined ? source.opacity : 1.0;
    const zoom = source.zoom !== undefined ? source.zoom : 1.0;

    propInputs.name.value = source.name || '';
    propInputs.url.value = source.url || '';
    propInputs.width.value = source.width || 400;
    propInputs.height.value = source.height || 600;
    propInputs.x.value = source.x || 0;
    propInputs.y.value = source.y || 0;
    propInputs.muted.checked = source.audio?.muted || false;
    propInputs.volume.value = volume;
    document.getElementById('prop-volume-val').innerText = volume + '%';

    propInputs.opacity.value = Math.round(opacity * 100);
    document.getElementById('prop-opacity-val').innerText = Math.round(opacity * 100) + '%';

    propInputs.zoom.value = zoom;
    document.getElementById('prop-zoom-val').innerText = zoom.toFixed(1);

    propInputs.interact.checked = source.interact || false;
    propInputs.css.value = source.css || '';
}

function updateSelectedSourceFromForm() {
    const source = getSelectedSource();
    if (!source) return;

    source.name = propInputs.name.value;
    source.url = propInputs.url.value;
    source.width = parseInt(propInputs.width.value) || 100;
    source.height = parseInt(propInputs.height.value) || 100;
    source.x = parseInt(propInputs.x.value) || 0;
    source.y = parseInt(propInputs.y.value) || 0;
    source.interact = propInputs.interact.checked;
    source.css = propInputs.css.value;

    if (!source.audio) source.audio = {};
    source.audio.muted = propInputs.muted.checked;
    source.audio.volume = parseInt(propInputs.volume.value);

    source.opacity = parseInt(propInputs.opacity.value) / 100;
    source.zoom = parseFloat(propInputs.zoom.value);

    const item = document.querySelector(`.source-item[data-id="${selectedSourceId}"] .source-name`);
    if (item) item.innerText = source.name;
}

// Reuses existing <li> nodes (keyed by source id) instead of rebuilding the list.
function renderSourceList() {
    const existingNodes = new Map([...sourceListEl.children].map(li => [li.dataset.id, li]));

    sources.forEach((source, i) => {
        let li = existingNodes.get(source.id);

        if (!li) {
            li = document.createElement('li');
            li.dataset.id = source.id;

            li.innerHTML = `
                <span class="source-name"></span>
                <div class="source-actions">
                    <button class="icon-btn delete-btn" title="Remove">🗑️</button>
                </div>
            `;

            li.onclick = () => selectSource(source.id);
            li.querySelector('.delete-btn').onclick = (e) => {
                e.stopPropagation();
                removeSource(source.id);
            };
        }

        li.className = `source-item ${source.id === selectedSourceId ? 'active' : ''}`;
        li.querySelector('.source-name').innerText = source.name || 'Source';

        const currentChildAtIndex = sourceListEl.children[i];
        if (currentChildAtIndex !== li) {
            sourceListEl.insertBefore(li, currentChildAtIndex || null);
        }

        existingNodes.delete(source.id);
    });

    existingNodes.forEach(node => node.remove());
}

// --- Event Listeners ---

document.getElementById('add-source-btn').addEventListener('click', addSource);
document.getElementById('move-up-btn').addEventListener('click', () => moveSource('up'));
document.getElementById('move-down-btn').addEventListener('click', () => moveSource('down'));

document.getElementById('delete-source-btn').addEventListener('click', () => {
    if (selectedSourceId) {
        removeSource(selectedSourceId);
    }
});

Object.values(propInputs).forEach(input => {
    input.addEventListener('input', () => {
        updateSelectedSourceFromForm();
        if (input === propInputs.volume) {
            document.getElementById('prop-volume-val').innerText = input.value + '%';
        }
        if (input === propInputs.opacity) {
            document.getElementById('prop-opacity-val').innerText = input.value + '%';
        }
        if (input === propInputs.zoom) {
            document.getElementById('prop-zoom-val').innerText = parseFloat(input.value).toFixed(1);
        }
        notifyMain();
    });
});

Object.entries(settingsInputs).forEach(([key, input]) => {
    const isCheckbox = input.type === 'checkbox';
    input.addEventListener(isCheckbox ? 'change' : 'input', () => {
        globalSettings[key] = isCheckbox ? input.checked : input.value;
        notifyMain();
    });
});

// Language Custom Select Logic
customSelect.querySelector('.custom-select__trigger').addEventListener('click', () => {
    customSelect.classList.toggle('open');
});

document.addEventListener('click', (e) => {
    if (!customSelect.contains(e.target)) {
        customSelect.classList.remove('open');
    }
});

customOptions.forEach(option => {
    option.addEventListener('click', () => {
        globalSettings.language = option.dataset.value;
        updateLanguage(globalSettings.language);
        notifyMain();

        markLanguageOption(option);
        customSelect.classList.remove('open');
    });
});

// CSS Presets
const PRESETS = {
    yt: `/* YouTube Chat Minimalist */
body { background-color: transparent !important; }
yt-live-chat-renderer { background-color: transparent !important; }
yt-live-chat-text-message-renderer {
    font-family: 'Inter', sans-serif;
    font-size: 14px;
    color: #ffffff !important;
    text-shadow: 1px 1px 2px rgba(0,0,0,0.8);
}
yt-live-chat-header-renderer,
yt-live-chat-message-input-renderer {
    display: none !important;
}`,
    twitch: `/* Twitch Chat Minimalist */
body { background-color: transparent !important; }
.chat-room { background: transparent !important; }
.chat-line__message {
    font-family: 'Inter', sans-serif;
    color: #ffffff !important;
    text-shadow: 1px 1px 2px rgba(0,0,0,0.8);
}
.stream-chat-header,
.chat-input {
    display: none !important;
}`,
    sl: `body { background: transparent; overflow: hidden; }`
};

Object.entries(PRESETS).forEach(([key, css]) => {
    document.getElementById(`preset-${key}`).addEventListener('click', () => {
        if (selectedSourceId) {
            propInputs.css.value = css;
            updateSelectedSourceFromForm();
            notifyMain();
        }
    });
});

// Tab Switching
const tabBtns = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');

tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        tabBtns.forEach(b => b.classList.remove('active'));
        tabContents.forEach(c => c.classList.remove('active'));

        btn.classList.add('active');
        document.getElementById(btn.dataset.tab).classList.add('active');
    });
});

function handleLaunch(type) {
    // type: 'all' or 'new'
    if (sources.length === 0) {
        setStatus('Please add at least one source.', true);
        return;
    }

    let payloadSources = sources;
    let isTemporary = false;

    if (type === 'new') {
        if (!selectedSourceId) {
            setStatus('Please select a source to open.', true);
            return;
        }
        const source = getSelectedSource();
        if (source) {
            payloadSources = [source];
            isTemporary = true;
        }
    }

    launchBtn.disabled = true;
    launchAllBtn.disabled = true;
    launchBtn.innerText = '🚀 ...';
    launchAllBtn.innerText = '🚀 ...';

    window.api.send('launch-overlay', {
        sources: payloadSources,
        settings: globalSettings,
        options: { temporary: isTemporary }
    });

    const menuKey = globalSettings.menuShortcut || 'Shift+F1';
    const toggleKey = globalSettings.toggleShortcut || 'Shift+F2';
    launchTipEl.innerHTML = getTranslation('msgLaunchTip')
        .replace('{menuKey}', menuKey)
        .replace('{toggleKey}', toggleKey);
    launchTipEl.style.display = 'block';
    setTimeout(() => {
        launchTipEl.style.display = 'none';
    }, 5000);

    setStatus(getTranslation('statusLaunched'));
    setTimeout(() => {
        launchBtn.disabled = false;
        launchAllBtn.disabled = false;
        launchBtn.innerText = getTranslation('btnOpenNew');
        launchAllBtn.innerText = getTranslation('btnOpenAll');
    }, 2000);
}

launchBtn.addEventListener('click', () => handleLaunch('new'));
launchAllBtn.addEventListener('click', () => handleLaunch('all'));
closeBtn.addEventListener('click', () => window.api.send('close-app'));

checkUpdateBtn.addEventListener('click', () => {
    window.api.send('check-for-update');
    checkUpdateBtn.disabled = true;
    updateStatusText.innerText = getTranslation('msgChecking');
});

restartUpdateBtn.addEventListener('click', () => window.api.send('quit-and-install'));

// --- IPC Inbound ---

window.api.on('load-settings', (data) => {
    if (data.sources) {
        sources = data.sources;

        // Auto-Cascade Fix: multiple sources at the default position (50,50) are
        // offset from each other so they are visible individually.
        let cascadeCount = 0;
        sources.forEach(s => {
            if (s.x === 50 && s.y === 50) {
                const offset = cascadeCount * 20;
                s.x += offset;
                s.y += offset;
                cascadeCount++;
            }
        });

        if (cascadeCount > 1) {
            notifyMain();
        }

        renderSourceList();
    }
    if (data.settings) {
        globalSettings = data.settings;
        settingsInputs.menuShortcut.value = globalSettings.menuShortcut || 'Shift+F1';
        settingsInputs.toggleShortcut.value = globalSettings.toggleShortcut || 'Shift+F2';
        settingsInputs.hideFromObs.checked = globalSettings.hideFromObs || false;

        const option = document.querySelector(`.custom-option[data-value="${globalSettings.language}"]`);
        if (option) markLanguageOption(option);
        updateLanguage(globalSettings.language || 'en');
    }

    // Legacy single-url config
    if ((!sources || sources.length === 0) && data.url) {
        addSource();
        const s = sources[0];
        s.name = 'Legacy Chat';
        s.url = data.url;
        s.css = data.css;
        s.x = data.x;
        s.y = data.y;
        s.width = data.width;
        s.height = data.height;
        renderSourceList();
        notifyMain();
    }
});

// The overlay reports sources the user moved/resized there.
window.api.on('sources-modified', (newSources) => {
    newSources.forEach(ns => {
        const local = sources.find(s => s.id === ns.id);
        if (local) {
            ['x', 'y', 'width', 'height'].forEach(key => local[key] = ns[key]);
        }
    });

    const current = getSelectedSource();
    if (current) loadSourceToForm(current);
});

// data: { state: string, message?: string, progress?: number }
window.api.on('update-message', (data) => {
    switch (data.state) {
        case 'checking':
            updateStatusText.innerText = getTranslation('msgChecking');
            checkUpdateBtn.disabled = true;
            updateProgress.style.display = 'none';
            break;
        case 'update-available':
            updateStatusText.innerText = getTranslation('msgUpdateAvailable');
            updateProgress.style.display = 'block';
            downloadProgressBar.style.width = '0%';
            break;
        case 'update-not-available':
            updateStatusText.innerText = getTranslation('msgUpdateNotAvailable');
            checkUpdateBtn.disabled = false;
            updateProgress.style.display = 'none';
            break;
        case 'error':
            updateStatusText.innerText = getTranslation('msgUpdateError') + (data.message ? ': ' + data.message : '');
            checkUpdateBtn.disabled = false;
            updateProgress.style.display = 'none';
            break;
        case 'download-progress':
            if (data.progress !== undefined) {
                downloadProgressBar.style.width = data.progress + '%';
                updateStatusText.innerText = getTranslation('msgUpdateAvailable') + ' ' + Math.round(data.progress) + '%';
            }
            break;
        case 'update-downloaded':
            updateStatusText.innerText = getTranslation('msgUpdateDownloaded');
            updateProgress.style.display = 'none';
            checkUpdateBtn.style.display = 'none';
            restartUpdateBtn.style.display = 'inline-block';
            break;
    }
});
