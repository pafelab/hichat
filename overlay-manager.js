const { ipcRenderer } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

let sources = [];
let editMode = false;
let menuOpen = false;
let areSourcesHidden = false;
let isInteracting = false; // True while a drag/resize is in flight; suppresses click-through toggling

const canvas = document.getElementById('overlay-canvas');

// --- IPC Listeners ---

ipcRenderer.on('update-sources', (event, newSources) => {
    sources = newSources;
    renderSources(true);
});

ipcRenderer.on('toggle-edit-mode', (event, active) => {
    editMode = active;
    document.body.classList.toggle('editing-mode', active);
    document.getElementById('edit-background').style.display = active ? 'block' : 'none';

    renderSources(false); // Re-render to show/hide handles, preserve content

    // Force reset mouse events when edit mode is disabled to prevent blocking
    if (!active) {
        ipcRenderer.send('set-ignore-mouse', true, { forward: true });
    }
});

ipcRenderer.on('toggle-menu', () => {
    toggleMenu(!menuOpen);
});

ipcRenderer.on('toggle-sources-visibility', toggleSourcesVisibility);

// --- Rendering ---

function setZoom(webview, zoom) {
    try {
        webview.setZoomFactor(zoom);
    } catch (e) { } // Throws until the webview is ready; dom-ready applies it again
}

// Mini slider (icon + range input) for the source header. `apply` runs on every
// input event; the change is saved to the source after a 200 ms pause.
function createHeaderSlider(source, { label, icon, min, max, field, apply }) {
    const container = document.createElement('div');
    container.title = label;

    const iconEl = document.createElement('span');
    iconEl.textContent = icon;

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = min;
    slider.max = max;
    slider.value = (source[field] !== undefined ? source[field] * 100 : 100);

    slider.addEventListener('mousedown', (e) => e.stopPropagation()); // Prevent drag
    let timer;
    slider.addEventListener('input', (e) => {
        const value = parseInt(e.target.value) / 100;
        apply(value);

        clearTimeout(timer);
        timer = setTimeout(() => {
            const s = sources.find(src => src.id === source.id);
            if (s) {
                s[field] = value;
                notifyUpdate();
            }
        }, 200);
    });

    container.append(iconEl, slider);
    return container;
}

// Drag handle with the source name and its zoom/opacity sliders; shown in edit mode only.
function createSourceHeader(source, wrapper, webview) {
    const header = document.createElement('div');
    header.className = 'source-header';
    // Also set at the end of renderSources' loop, but setAudioMuted can throw on a fresh webview before that.
    header.style.display = editMode ? 'flex' : 'none';

    const burger = document.createElement('span');
    burger.textContent = '☰';

    const title = document.createElement('span');
    title.className = 'source-title';
    title.textContent = source.name || 'Source';

    header.append(
        burger,
        title,
        createHeaderSlider(source, {
            label: 'Zoom', icon: '🔍', min: 25, max: 300, field: 'zoom',
            apply: (zoom) => setZoom(webview, zoom)
        }),
        createHeaderSlider(source, {
            label: 'Opacity', icon: '👁️', min: 0, max: 100, field: 'opacity',
            apply: (opacity) => { wrapper.style.opacity = opacity; }
        })
    );
    return header;
}

function createSourceWrapper(source) {
    const wrapper = document.createElement('div');
    wrapper.className = 'source-wrapper';
    wrapper.dataset.id = source.id;

    const webview = document.createElement('webview');
    webview.src = source.url;
    webview.setAttribute('allowpopups', 'yes');
    // Disable background throttling for each webview to ensure rendering in transparent window
    webview.setAttribute('webpreferences', 'contextIsolation=no, backgroundThrottling=no');
    webview.setAttribute('partition', 'persist:source-' + source.id);
    // Preload script for robust audio control
    webview.setAttribute('preload', pathToFileURL(path.join(__dirname, 'webview-audio-injector.js')).href);

    // Custom CSS, audio and zoom can only be applied once the guest page is ready
    webview.addEventListener('dom-ready', () => {
        // Use the current source state so the latest volume is applied
        const currentSource = sources.find(s => s.id === source.id) || source;

        if (currentSource.css) {
            webview.insertCSS(currentSource.css);
        }
        if (currentSource.audio) {
            webview.setAudioMuted(currentSource.audio.muted);
            webview.send('set-volume', currentSource.audio.volume / 100);
        }
        setZoom(webview, parseFloat(source.zoom || 1.0));
    });

    wrapper.appendChild(webview);
    wrapper.appendChild(createSourceHeader(source, wrapper, webview));

    ['nw', 'ne', 'sw', 'se'].forEach(pos => {
        const handle = document.createElement('div');
        handle.className = `resize-handle ${pos}`;
        handle.dataset.pos = pos;
        wrapper.appendChild(handle);
        setupResizeEvents(handle, wrapper);
    });

    canvas.appendChild(wrapper);

    // Anti-Flicker Mouse Handling
    wrapper.addEventListener('mouseenter', () => {
        if (wrapper.classList.contains('interactive') || wrapper.classList.contains('editing')) {
            ipcRenderer.send('set-ignore-mouse', false);
        }
    });
    wrapper.addEventListener('mouseleave', () => {
        // Don't toggle click-through mid-drag: forward:true only forwards
        // mousemove, not mouseup, so a fast drag past the wrapper bounds
        // would otherwise lose the drag.
        if (isInteracting) return;
        ipcRenderer.send('set-ignore-mouse', true, { forward: true });
    });

    setupDragEvents(wrapper);
    return wrapper;
}

function renderSources(updateContent = true) {
    // Reuse wrappers of sources that still exist, drop the rest
    const newIds = new Set(sources.map(s => s.id));
    const wrapperMap = new Map();
    document.querySelectorAll('.source-wrapper').forEach(el => {
        if (newIds.has(el.dataset.id)) {
            wrapperMap.set(el.dataset.id, el);
        } else {
            el.remove();
        }
    });

    sources.forEach(source => {
        let wrapper = wrapperMap.get(source.id);
        if (!wrapper) {
            wrapper = createSourceWrapper(source);
            wrapperMap.set(source.id, wrapper);
        }
        const webview = wrapper.querySelector('webview');
        // Avoid reloading when the URL is unchanged
        if (updateContent && webview.src !== source.url && source.url) {
            webview.src = source.url;
        }

        wrapper.style.left = `${source.x}px`;
        wrapper.style.top = `${source.y}px`;
        wrapper.style.width = `${source.width}px`;
        wrapper.style.height = `${source.height}px`;
        wrapper.style.zIndex = source.zIndex;
        if (source.opacity !== undefined) {
            wrapper.style.opacity = source.opacity;
        }
        wrapper.dataset.name = source.name || 'Source';

        setZoom(webview, parseFloat(source.zoom || 1.0));

        const interactive = source.interact && !editMode;
        wrapper.classList.toggle('interactive', !!interactive);
        if (interactive) {
            wrapper.style.pointerEvents = 'auto';
        }

        if (source.audio) {
            webview.setAudioMuted(source.audio.muted);
            try {
                webview.send('set-volume', source.audio.volume / 100);
            } catch (e) {
                // Webview might not be ready yet, handled by dom-ready listener
            }
        }

        wrapper.classList.toggle('editing', editMode);
        wrapper.querySelector('.source-header').style.display = editMode ? 'flex' : 'none';
    });
}

// --- Interaction Logic ---

// After a drag/resize the cursor may be anywhere; reconcile click-through
// state with what is actually under the cursor.
function reconcileClickThrough(x, y) {
    const el = document.elementFromPoint(x, y);
    if (el) {
        const wrapper = el.closest('.source-wrapper');
        const onInteractive = wrapper && (wrapper.classList.contains('interactive') || wrapper.classList.contains('editing'));
        const onMenu = el.closest('#custom-menu-container');
        if (onInteractive || onMenu) {
            ipcRenderer.send('set-ignore-mouse', false);
            return;
        }
    }
    ipcRenderer.send('set-ignore-mouse', true, { forward: true });
}

// Follows the pointer from `startEvent` until mouseup. `update(ev)` runs at most
// once per animation frame; a pending one is applied on mouseup so the position
// saved by notifyUpdate() is the final one.
function trackPointer(startEvent, update) {
    isInteracting = true;

    let lastEvent = startEvent;
    let frame = null;

    const flush = () => {
        frame = null;
        update(lastEvent);
    };

    const onMouseMove = (ev) => {
        lastEvent = ev;
        if (frame === null) {
            frame = requestAnimationFrame(flush);
        }
    };

    const onMouseUp = (ev) => {
        lastEvent = ev;
        isInteracting = false;
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        // Land the pending frame (at the mouseup position) before notifyUpdate saves the geometry
        if (frame !== null) {
            cancelAnimationFrame(frame);
            flush();
        }
        reconcileClickThrough(ev.clientX, ev.clientY);
        notifyUpdate();
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
}

// Writes the new geometry to the local model of the wrapper's source.
function updateModel(wrapper, geometry) {
    const source = sources.find(s => s.id === wrapper.dataset.id);
    if (source) {
        Object.assign(source, geometry);
    }
}

// Drag the whole wrapper (header and body) in edit mode
function setupDragEvents(wrapper) {
    wrapper.addEventListener('mousedown', (e) => {
        if (!editMode) return;

        e.preventDefault();
        e.stopPropagation();

        const startX = e.clientX;
        const startY = e.clientY;
        const startLeft = parseInt(wrapper.style.left || 0);
        const startTop = parseInt(wrapper.style.top || 0);

        trackPointer(e, (ev) => {
            const x = startLeft + ev.clientX - startX;
            const y = startTop + ev.clientY - startY;

            wrapper.style.left = `${x}px`;
            wrapper.style.top = `${y}px`;
            updateModel(wrapper, { x, y });
        });
    });
}

function setupResizeEvents(handle, wrapper) {
    handle.addEventListener('mousedown', (e) => {
        if (!editMode) return;
        e.preventDefault();
        e.stopPropagation();

        const pos = handle.dataset.pos;
        const startX = e.clientX;
        const startY = e.clientY;
        const startWidth = parseInt(wrapper.style.width || 400);
        const startHeight = parseInt(wrapper.style.height || 300);
        const startLeft = parseInt(wrapper.style.left || 0);
        const startTop = parseInt(wrapper.style.top || 0);

        trackPointer(e, (ev) => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;

            let width = startWidth;
            let height = startHeight;
            let x = startLeft;
            let y = startTop;

            if (pos.includes('e')) width += dx;
            if (pos.includes('s')) height += dy;
            if (pos.includes('w')) {
                width -= dx;
                x += dx;
            }
            if (pos.includes('n')) {
                height -= dy;
                y += dy;
            }

            width = Math.max(width, 50);
            height = Math.max(height, 50);

            wrapper.style.width = `${width}px`;
            wrapper.style.height = `${height}px`;
            wrapper.style.left = `${x}px`;
            wrapper.style.top = `${y}px`;
            updateModel(wrapper, { width, height, x, y });
        });
    });
}

function notifyUpdate() {
    ipcRenderer.send('sources-modified', sources);
}

function setupMenuDrag(container) {
    container.querySelector('.menu-bar').addEventListener('mousedown', (e) => {
        // Prevent drag if clicking on a button
        if (e.target.closest('button')) return;

        e.preventDefault();
        const startX = e.clientX;
        const startY = e.clientY;

        // Switch from the CSS centering to absolute coordinates at the current visual position
        const startRect = container.getBoundingClientRect();
        container.style.bottom = 'auto';
        container.style.transform = 'none';
        container.style.left = `${startRect.left}px`;
        container.style.top = `${startRect.top}px`;

        const onMouseMove = (ev) => {
            container.style.left = `${startRect.left + ev.clientX - startX}px`;
            container.style.top = `${startRect.top + ev.clientY - startY}px`;
        };

        const onMouseUp = () => {
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
        };

        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    });
}

// --- Menu Logic ---

function buildMenuUI() {
    if (document.getElementById('custom-menu-container')) return;

    const container = document.createElement('div');
    container.id = 'custom-menu-container';

    const bar = document.createElement('div');
    bar.className = 'menu-bar';

    const buttons = [
        {
            icon: areSourcesHidden ? '🚫' : '👁️',
            action: toggleSourcesVisibility,
            active: areSourcesHidden
        },
        {
            // Deliberately not routed through the toggle-edit-mode handler: that one
            // sends set-ignore-mouse true, which must not happen while the menu is open.
            icon: '📐',
            action: () => {
                editMode = !editMode;
                renderSources(false);
                updateMenuState();
            },
            active: editMode
        },
        {
            icon: '❌',
            action: () => toggleMenu(false)
        }
    ];

    buttons.forEach(b => {
        const btn = document.createElement('button');
        btn.className = 'menu-btn';
        if (b.active) btn.classList.add('active');
        btn.textContent = b.icon;
        btn.onclick = b.action;
        bar.appendChild(btn);
    });

    container.appendChild(bar);
    document.body.appendChild(container);

    setupMenuDrag(container);
}

function toggleMenu(show) {
    const wasOpen = menuOpen;
    menuOpen = show;

    if (show) {
        // Opening the menu also enters edit mode (shows the dim background and handles).
        if (!wasOpen) {
            ipcRenderer.emit('toggle-edit-mode', null, true);
        }
        buildMenuUI();
        ipcRenderer.send('menu-opened');
    } else {
        const container = document.getElementById('custom-menu-container');
        if (container) container.remove();
        // Closing the menu exits edit mode as well.
        if (wasOpen && editMode) {
            ipcRenderer.emit('toggle-edit-mode', null, false);
        }
        if (!editMode) {
            ipcRenderer.send('menu-closed');
        }
    }
}

function updateMenuState() {
    const container = document.getElementById('custom-menu-container');
    if (!container) return;
    // Rebuild menu UI in place without re-asserting edit mode via toggleMenu().
    container.remove();
    buildMenuUI();
}

function toggleSourcesVisibility() {
    areSourcesHidden = !areSourcesHidden;
    canvas.style.visibility = areSourcesHidden ? 'hidden' : 'visible';
    updateMenuState();
}
