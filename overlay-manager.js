const { ipcRenderer } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

let sources = [];
let editMode = false;
let menuOpen = false;
let areSourcesHidden = false;
let isInteracting = false; // True while a drag/resize is in flight; suppresses click-through toggling
const wrapperMap = new Map();
let cachedMenuBtns = null;

const canvas = document.getElementById('overlay-canvas');

// --- IPC Listeners ---

ipcRenderer.on('update-sources', (event, newSources) => {
    sources = newSources;
    renderSources(true);
});

ipcRenderer.on('toggle-edit-mode', (event, active) => {
    editMode = active;
    document.body.classList.toggle('editing-mode', active);

    // Apply full-screen semi-transparent black overlay via dedicated element
    const bg = document.getElementById('edit-background');
    if (bg) {
        bg.style.display = active ? 'block' : 'none';
    }

    renderSources(false); // Re-render to show/hide handles, preserve content

    // Fix: Force reset mouse events when edit mode is disabled to prevent blocking
    if (!active) {
        ipcRenderer.send('set-ignore-mouse', true, { forward: true });
    }
});

ipcRenderer.on('toggle-menu', () => {
    toggleMenu(!menuOpen);
});

ipcRenderer.on('toggle-sources-visibility', () => {
    toggleSourcesVisibility();
});

// --- Rendering ---

function renderSources(updateContent = true) {
    // Naive re-render: clear and rebuild.
    // Optimization: Diffing by ID would be better, but MVP first.

    // existing wrappers
    const existingWrappers = Array.from(document.querySelectorAll('.source-wrapper'));
    const existingIds = existingWrappers.map(el => el.dataset.id);
    const newIds = new Set(sources.map(s => s.id));

    // Map for reuse
    const wrapperMap = new Map();
    existingWrappers.forEach(el => {
        if (!newIds.has(el.dataset.id)) {
            el.remove();
        } else {
            wrapperMap.set(el.dataset.id, el);
        }
    });

    // Add or Update
    sources.forEach(source => {
        let wrapper = wrapperMap.get(source.id);
        let webview;

        if (!wrapper) {
            // Create New
            wrapper = document.createElement('div');
            wrapperMap.set(source.id, wrapper);
            wrapper.className = 'source-wrapper';
            wrapper.dataset.id = source.id;

            // Webview
            webview = document.createElement('webview');
            webview.src = source.url;
            webview.setAttribute('allowpopups', 'yes');
            // Disable background throttling for each webview to ensure rendering in transparent window
            webview.setAttribute('webpreferences', 'contextIsolation=no, backgroundThrottling=no');
            webview.setAttribute('partition', 'persist:source-' + source.id);

            // Set preload script for robust audio control
            const preloadPath = path.join(__dirname, 'webview-audio-injector.js');
            webview.setAttribute('preload', pathToFileURL(preloadPath).href);

            // Actually, for custom CSS we need to wait for dom-ready

            webview.addEventListener('dom-ready', () => {
                // Fetch current source state to ensure latest volume is applied
                const currentSource = sources.find(s => s.id === source.id) || source;

                if (currentSource.css) {
                    webview.insertCSS(currentSource.css);
                }
                if (currentSource.audio) {
                    webview.setAudioMuted(currentSource.audio.muted);
                    // Send volume to preload script
                    if (webview.send) {
                        webview.send('set-volume', currentSource.audio.volume / 100);
                    }
                }
                try {
                    webview.setZoomFactor(parseFloat(source.zoom || 1.0));
                } catch (e) { }
            });

            // Append
            wrapper.appendChild(webview);

            // Source Header (Drag Handle + Name + Opacity Control)
            const header = document.createElement('div');
            header.className = 'source-header';

            // Inline styles for header (can be moved to CSS for better management, but keeping inline for simplicity here)
            Object.assign(header.style, {
                position: 'absolute',
                top: '-28px',
                left: '0',
                minWidth: '120px',
                height: '28px',
                background: '#202225', // Discord-like dark
                color: '#dcddde',
                display: editMode ? 'flex' : 'none', // Only show in edit mode
                alignItems: 'center',
                padding: '0 8px',
                cursor: 'move', // Entire header is drag handle
                zIndex: '100',
                borderRadius: '4px 4px 0 0',
                fontSize: '12px',
                userSelect: 'none',
                gap: '8px',
                boxShadow: '0 -2px 5px rgba(0,0,0,0.2)',
                border: '1px solid rgba(255,255,255,0.1)',
                borderBottom: 'none'
            });

            // Burger Icon
            const burger = document.createElement('span');
            burger.innerHTML = '☰';
            burger.style.fontSize = '14px';
            burger.style.opacity = '0.7';
            header.appendChild(burger);

            // Title
            const title = document.createElement('span');
            title.className = 'source-title';
            title.innerText = source.name || 'Source';
            title.style.fontWeight = '600';
            title.style.whiteSpace = 'nowrap';
            title.style.overflow = 'hidden';
            title.style.textOverflow = 'ellipsis';
            title.style.maxWidth = '150px';
            header.appendChild(title);

            // Zoom Slider (Mini)
            const zoomContainer = document.createElement('div');
            zoomContainer.style.display = 'flex';
            zoomContainer.style.alignItems = 'center';
            zoomContainer.style.marginLeft = 'auto'; // Push to right
            zoomContainer.style.marginRight = '10px';
            zoomContainer.title = 'Zoom';

            const zoomIcon = document.createElement('span');
            zoomIcon.innerText = '🔍';
            zoomIcon.style.fontSize = '10px';
            zoomIcon.style.marginRight = '4px';
            zoomContainer.appendChild(zoomIcon);

            const zoomSlider = document.createElement('input');
            zoomSlider.type = 'range';
            zoomSlider.min = '25';
            zoomSlider.max = '300';
            zoomSlider.value = (source.zoom !== undefined ? source.zoom * 100 : 100);
            zoomSlider.style.width = '60px';
            zoomSlider.style.height = '4px';

            zoomSlider.addEventListener('mousedown', (e) => e.stopPropagation()); // Prevent drag
            zoomSlider.addEventListener('input', (e) => {
                const zoom = parseInt(e.target.value) / 100;
                // Apply zoom
                const wv = wrapper.querySelector('webview');
                if (wv && typeof wv.setZoomFactor === 'function') {
                    try { wv.setZoomFactor(zoom); } catch (e) { }
                }

                // Debounce update to main
                if (source._zoomTimeout) clearTimeout(source._zoomTimeout);
                source._zoomTimeout = setTimeout(() => {
                    const s = sources.find(src => src.id === source.id);
                    if (s) {
                        s.zoom = zoom;
                        notifyUpdate();
                    }
                }, 200);
            });

            zoomContainer.appendChild(zoomSlider);
            header.appendChild(zoomContainer);

            // Opacity Slider (Mini)
            const opacityContainer = document.createElement('div');
            opacityContainer.style.display = 'flex';
            opacityContainer.style.alignItems = 'center';
            opacityContainer.title = 'Opacity';

            const opacityIcon = document.createElement('span');
            opacityIcon.innerText = '👁️';
            opacityIcon.style.fontSize = '10px';
            opacityIcon.style.marginRight = '4px';
            opacityContainer.appendChild(opacityIcon);

            const slider = document.createElement('input');
            slider.type = 'range';
            slider.min = '0';
            slider.max = '100';
            slider.value = (source.opacity !== undefined ? source.opacity * 100 : 100);
            slider.style.width = '60px';
            slider.style.height = '4px';

            slider.addEventListener('mousedown', (e) => e.stopPropagation()); // Prevent drag
            slider.addEventListener('input', (e) => {
                const opacity = parseInt(e.target.value) / 100;
                // Apply opacity to webview/wrapper immediately
                wrapper.style.opacity = opacity;

                // Debounce update to main
                if (source._opacityTimeout) clearTimeout(source._opacityTimeout);
                source._opacityTimeout = setTimeout(() => {
                    const s = sources.find(src => src.id === source.id);
                    if (s) {
                        s.opacity = opacity;
                        notifyUpdate();
                    }
                }, 200);
            });

            opacityContainer.appendChild(slider);
            header.appendChild(opacityContainer);

            wrapper.appendChild(header);

            // Handles
            ['nw', 'ne', 'sw', 'se'].forEach(pos => {
                const handle = document.createElement('div');
                handle.className = `resize-handle ${pos}`;
                handle.dataset.pos = pos;
                wrapper.appendChild(handle);
            });

            canvas.appendChild(wrapper);

            // Anti-Flicker Mouse Handling
            wrapper.addEventListener('mouseenter', () => {
                const isInteractive = wrapper.classList.contains('interactive') || wrapper.classList.contains('editing');
                if (isInteractive) {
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

            // Drag Events
            setupDragEvents(wrapper, header);
            // Resize Events are handled by global delegation or specific bind?
            // Since we rebuild, let's bind to handles inside wrapper
            const handles = wrapper.querySelectorAll('.resize-handle');
            handles.forEach(h => setupResizeEvents(h, wrapper));
        } else {
            webview = wrapper.querySelector('webview');
            // Update URL if changed? (Avoid reload if same)
            if (updateContent && webview.src !== source.url && source.url) {
                webview.src = source.url;
            }
        }

        // Apply Properties
        wrapper.style.left = `${source.x}px`;
        wrapper.style.top = `${source.y}px`;
        wrapper.style.width = `${source.width}px`;
        wrapper.style.height = `${source.height}px`;
        wrapper.style.zIndex = source.zIndex;
        if (source.opacity !== undefined) {
            wrapper.style.opacity = source.opacity;
        }
        wrapper.dataset.name = source.name || 'Source';

        // Apply Zoom dynamically
        if (webview && typeof webview.setZoomFactor === 'function') {
            try {
                webview.setZoomFactor(parseFloat(source.zoom || 1.0));
            } catch (e) { }
        }

        // Interactive Mode
        if (source.interact && !editMode) {
            wrapper.classList.add('interactive');
            wrapper.style.pointerEvents = 'auto';
        } else {
            wrapper.classList.remove('interactive');
            // pointer-events handled by css .editing
        }

        // Audio Update
        if (webview && source.audio) {
            webview.setAudioMuted(source.audio.muted);
            // Robust Volume Update via IPC
            if (webview.send) {
                try {
                    webview.send('set-volume', source.audio.volume / 100);
                } catch (e) {
                    // Webview might not be ready yet, handled by dom-ready listener
                }
            }
        }

        // Edit Mode Class
        if (editMode) {
            wrapper.classList.add('editing');
        } else {
            wrapper.classList.remove('editing');
        }

        // Update Header Visibility
        const header = wrapper.querySelector('.source-header');
        if (header) {
            header.style.display = editMode ? 'flex' : 'none';
        }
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

function setupDragEvents(wrapper, handle) {
    let startX, startY, startLeft, startTop;

    // Attach to handle specifically, or entire wrapper in edit mode?
    // Let's attach to handle ALWAYS (even outside edit mode if desired, but user said "when edit mode" in general, but the handle implies persistent).
    // Let's make the handle ALWAYS drag the window if it's visible.
    // If handle is only visible in edit mode (due to css), then it works.
    // But currently handle is always appended. Let's make it respect edit mode or allow drag.
    // User requested "add burger... drag position".

    const onMouseDown = (e) => {
        if (!editMode) return;

        e.preventDefault();
        e.stopPropagation();

        startX = e.clientX;
        startY = e.clientY;
        startLeft = parseInt(wrapper.style.left || 0);
        startTop = parseInt(wrapper.style.top || 0);

        isInteracting = true;

        let isTicking = false;
        let lastEvent = e;

        const updatePosition = (ev) => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;

            const newX = startLeft + dx;
            const newY = startTop + dy;

            wrapper.style.left = `${newX}px`;
            wrapper.style.top = `${newY}px`;

            // Update local model
            const id = wrapper.dataset.id;
            const source = sources.find(s => s.id === id);
            if (source) {
                source.x = newX;
                source.y = newY;
            }
        };

        const onMouseMove = (ev) => {
            lastEvent = ev;
            if (!isTicking) {
                requestAnimationFrame(() => {
                    updatePosition(lastEvent);
                    isTicking = false;
                });
                isTicking = true;
            }
        };

        const onMouseUp = (ev) => {
            if (ev) lastEvent = ev;
            isInteracting = false;
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
            reconcileClickThrough(lastEvent.clientX, lastEvent.clientY);
            // Notify Main to save
            notifyUpdate();
        };

        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    };

    // Attach to handle for dragging
    if (handle) {
        handle.addEventListener('mousedown', onMouseDown);
    }

    // Also attach to wrapper body if in edit mode (legacy behavior)
    wrapper.addEventListener('mousedown', (e) => {
        // If clicking on resize handle or burger handle, ignore here (handled there)
        if (e.target.classList.contains('resize-handle') || e.target.closest('.drag-handle-icon')) return;

        // If strict mode, maybe only handle? But for usability, body drag in edit mode is good.
        onMouseDown(e);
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

        isInteracting = true;

        let rAF = null;
        let latestEv = e;

        const performUpdate = () => {
            if (!latestEv) return;
            const ev = latestEv;

            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;

            let newW = startWidth;
            let newH = startHeight;
            let newX = startLeft;
            let newY = startTop;

            if (pos.includes('e')) newW = startWidth + dx;
            if (pos.includes('s')) newH = startHeight + dy;
            if (pos.includes('w')) {
                newW = startWidth - dx;
                newX = startLeft + dx;
            }
            if (pos.includes('n')) {
                newH = startHeight - dy;
                newY = startTop + dy;
            }

            if (newW < 50) newW = 50;
            if (newH < 50) newH = 50;

            wrapper.style.width = `${newW}px`;
            wrapper.style.height = `${newH}px`;
            wrapper.style.left = `${newX}px`;
            wrapper.style.top = `${newY}px`;

            // Update model
            const id = wrapper.dataset.id;
            const source = sources.find(s => s.id === id);
            if (source) {
                source.width = newW;
                source.height = newH;
                source.x = newX;
                source.y = newY;
            }
            rAF = null;
        };

        const onMouseMove = (ev) => {
            latestEv = ev;
            if (!rAF) {
                rAF = requestAnimationFrame(performUpdate);
            }
        };

        const onMouseUp = (ev) => {
            if (ev) latestEv = ev;
            isInteracting = false;
            if (rAF) {
                cancelAnimationFrame(rAF);
                rAF = null;
            }
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
            reconcileClickThrough(latestEv.clientX, latestEv.clientY);
            notifyUpdate();
        };

        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    });
}

function notifyUpdate() {
    ipcRenderer.send('sources-modified', sources);
}

function setupMenuDrag(container) {
    const bar = container.querySelector('.menu-bar');
    let startX, startY, startRect;

    const onMouseDown = (e) => {
        // Prevent drag if clicking on a button
        if (e.target.closest('button')) return;

        e.preventDefault();
        startX = e.clientX;
        startY = e.clientY;

        // Get current visual position
        startRect = container.getBoundingClientRect();

        // Reset fixed positioning to absolute coordinates
        container.style.bottom = 'auto';
        container.style.transform = 'none';
        container.style.left = `${startRect.left}px`;
        container.style.top = `${startRect.top}px`;

        const onMouseMove = (ev) => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;

            container.style.left = `${startRect.left + dx}px`;
            container.style.top = `${startRect.top + dy}px`;
        };

        const onMouseUp = () => {
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
        };

        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    };

    bar.addEventListener('mousedown', onMouseDown);
}

// --- Menu Logic ---

// Reusing the style injection and menu creation logic from overlay-preload.js
// but simplified for this context.

const menuStyles = `
    #custom-menu-container {
        position: fixed;
        bottom: 20px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 999999;
        font-family: sans-serif;
        pointer-events: auto;
    }

    .menu-bar {
        display: flex;
        gap: 10px;
        padding: 10px 20px;
        background-color: rgba(32, 34, 37, 0.9);
        border-radius: 50px;
        backdrop-filter: blur(5px);
        box-shadow: 0 4px 12px rgba(0,0,0,0.5);
    }

    .menu-btn {
        background: none;
        border: none;
        color: white;
        font-size: 24px;
        cursor: pointer;
        padding: 5px;
        border-radius: 50%;
        transition: transform 0.2s, background 0.2s;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 40px;
        height: 40px;
    }

    .menu-btn:hover {
        transform: scale(1.1);
        background: rgba(255,255,255,0.1);
    }

    .menu-btn.active {
        color: #00b0ff;
        background: rgba(0, 176, 255, 0.1);
    }
`;

function buildMenuUI() {
    if (document.getElementById('custom-menu-container')) return;

    if (!document.getElementById('menu-styles')) {
        const style = document.createElement('style');
        style.id = 'menu-styles';
        style.textContent = menuStyles;
        document.head.appendChild(style);
    }

    const container = document.createElement('div');
    container.id = 'custom-menu-container';

    const bar = document.createElement('div');
    bar.className = 'menu-bar';

    const btns = [
        {
            icon: '👁️',
            action: () => toggleSourcesVisibility(),
            active: () => areSourcesHidden,
            actionName: 'visibility'
        },
        {
            icon: '📐',
            action: () => {
                editMode = !editMode;
                renderSources(false);
                updateMenuState();
            },
            active: () => editMode,
            actionName: 'edit'
        },
        {
            icon: '❌',
            action: () => toggleMenu(false),
            actionName: 'close'
        }
    ];

    btns.forEach(b => {
        const btn = document.createElement('button');
        btn.className = 'menu-btn';
        btn.dataset.action = b.actionName;
        if (b.active && b.active()) btn.classList.add('active');

        if (b.actionName === 'visibility' && areSourcesHidden) {
            btn.innerHTML = '🚫';
            btn.classList.add('active');
        } else {
            btn.innerHTML = b.icon;
        }

        btn.onclick = b.action;
        bar.appendChild(btn);
    });

    cachedMenuBtns = Array.from(bar.querySelectorAll('.menu-btn'));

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
        cachedMenuBtns = null;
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
    if (!cachedMenuBtns || cachedMenuBtns.length === 0) {
        const container = document.getElementById('custom-menu-container');
        if (!container) return;
        cachedMenuBtns = Array.from(container.querySelectorAll('.menu-btn'));
    }
    cachedMenuBtns.forEach(b => {
        const action = b.dataset.action;
        if (action === 'visibility') {
            b.classList.toggle('active', areSourcesHidden);
            b.innerHTML = areSourcesHidden ? '🚫' : '👁️';
        } else if (action === 'edit') {
            b.classList.toggle('active', editMode);
        }
    });
}

function toggleSourcesVisibility() {
    areSourcesHidden = !areSourcesHidden;
    const canvas = document.getElementById('overlay-canvas');
    if (canvas) {
        // We use visibility: hidden so layout is preserved if needed, but display: none is also fine.
        // display: none removes them from flow. visibility: hidden keeps them but invisible.
        // Given 'overlay', visibility: hidden is safer for fixed positioning context quirks sometimes.
        // However, user said 'hide'. Let's use visibility.
        canvas.style.visibility = areSourcesHidden ? 'hidden' : 'visible';
    }
    updateMenuState();
}

// --- Global Tab Logic ---
// --- Global Tab Logic ---
(function setupGlobalTab() {
    // app-control-tab is removed.
    // If we need other initializers, put them here.
})();
