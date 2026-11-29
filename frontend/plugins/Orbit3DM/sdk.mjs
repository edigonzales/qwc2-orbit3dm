import {defaultSearchRadius, distance, nearestFootprint, orbitCrs, square} from './geometry.mjs';

const sdkVersion = '26.2.0';
const sdkUrl = `https://cdn.3dmapping.cloud/${sdkVersion}/javascript/viewer_sdk_javascript.js`;
const mode = 'photo_spherical';
let loadingSdk;

function loadSdk() {
    if (!loadingSdk) {
        loadingSdk = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = sdkUrl;
            script.onload = () => {
                const sdk = window.orbitgt?.mapping3d?.sdk?.viewer;
                if (sdk) resolve(sdk);
                else {
                    script.remove();
                    reject(new Error('Orbit SDK did not initialise'));
                }
            };
            script.onerror = () => {
                script.remove();
                reject(new Error('Orbit SDK could not load'));
            };
            document.head.append(script);
        }).catch(error => {
            loadingSdk = null;
            throw error;
        });
    }
    return loadingSdk;
}

async function withTimeout(promise, ms, signal) {
    let timer;
    let abort;
    try {
        signal.throwIfAborted();
        return await Promise.race([promise, new Promise((_, reject) => {
            abort = () => reject(signal.reason);
            signal.addEventListener('abort', abort, {once: true});
            timer = setTimeout(() => reject(new Error('Orbit request timed out')), ms);
        })]);
    } finally {
        clearTimeout(timer);
        if (abort) signal.removeEventListener('abort', abort);
    }
}

export async function createOrbitViewer(container, config, callbacks, signal, credentials) {
    const sdk = await loadSdk();
    signal.throwIfAborted();
    const {AMap, Bounds, Constants, SDKViewer} = sdk;
    const {searchRadius = defaultSearchRadius} = config;
    const login = new AMap();
    login.set(Constants.LOGIN_MODE, Constants.LOGINMODE_PUBLISHER);
    login.set(Constants.LOGIN_HOST, config.publisher);
    login.set(Constants.LOGIN_PUBLICATION_NAME, config.publication);
    if (credentials) {
        login.set(Constants.LOGIN_USERNAME, credentials.username);
        login.set(Constants.LOGIN_PASSWORD, credentials.password);
    }
    const options = new AMap();
    options.set(credentials ? Constants.STARTUP_AUTO_LOGIN : Constants.STARTUP_PRESET_LOGIN, login);
    options.set(Constants.STARTUP_CRS, orbitCrs);
    options.set(Constants.STARTUP_ADD_MAPOBJECT_CAMERA_PROPERTIES, true);
    if (config.boundedSearch) {
        const state = JSON.stringify({photoMaxSearchDistanceStreetlevelSpherical: searchRadius,
            photoSearchCenterStreetlevelSpherical: 'focus', photoSearchDimensionsStreetlevelSpherical: '2d',
            sphericalStreetlevelSortingMethod: 3});
        options.set(Constants.STARTUP_WORKSPACE_STATE, state);
    }
    const viewer = new SDKViewer('Orbit3DM', container, options);
    const subscriptions = [];
    let ready = false;
    let lastPanorama = null;
    let camera = null;
    let activeViewId;
    let search = null;
    let closed = false;
    let pending = null;
    let frame = null;
    let sidebarMode = 1;
    let overviewStyle;
    const patchedPhotoViews = new Map();

    // The public field-of-view API exposes geometry for every view. These 26.2.0
    // internals supply the active layout, transitional state and sidebar mode.
    const internals = () => viewer.getProperty?.('JS_SDK_VERSION') === sdkVersion ? viewer.Yie : undefined;
    const nativeViews = () => internals()?.dataStore?.orbitManager?.orbitViewers ?? [];


    const subscribe = (event, listener) => {
        event.add(listener);
        subscriptions.push(() => event.remove(listener));
    };
    function readCamera(viewId) {
        const fields = viewer.getFieldOfViews2D().toArray().filter(item => item.properties?.get('renderMode'));
        const workspaceState = internals()?.dataStore?.activeWorkspaceState;
        const layout = workspaceState?.viewerLayout;
        if (layout?.getAllViewers?.(false).every(view => view.id !== activeViewId)) activeViewId = undefined;
        const selectedId = viewId ?? layout?.getMaximizedView()?.id ?? activeViewId ??
            (fields.length === 1 ? fields[0].properties.get('viewId') : undefined);
        if (selectedId == null || workspaceState?.findViewerState?.(selectedId)?.openingPhoto) return null;
        const selected = fields.find(item => item.properties.get('viewId') === selectedId);
        if (selected?.properties.get('renderMode') !== mode) return null;

        const id = selected.properties.get('photoId');
        const {x, y, crs} = selected.spatialPoint ?? {};
        const pan = parseFloat(selected.properties.get('pan'));
        const fov = parseFloat(selected.properties.get('fov'));
        if (!id || String(crs) !== orbitCrs || ![x, y, pan, fov].every(Number.isFinite) || fov <= 0) return null;
        return {id, viewId: selected.properties.get('viewId'), x, y, pan, fov};
    }

    function publishCamera(next) {
        if (next) lastPanorama = next;
        if (next !== camera && (!next || !camera || Object.keys(next).some(key => next[key] !== camera[key]))) {
            camera = next;
            callbacks.camera(next);
        }
        return camera;
    }

    function refreshCamera() {
        if (!ready || pending || signal.aborted || !lastPanorama) return null;
        return publishCamera(readCamera());
    }

    function scheduleCamera() {
        if (!ready || closed || frame !== null) return;
        frame = requestAnimationFrame(() => {
            frame = null;
            if (!pending) {
                refreshCamera();
            } else if (!pending.signal.aborted && pending.viewId != null) {
                const next = readCamera(pending.viewId);
                if (next && (!pending.id || next.id === pending.id)) {
                    pending.finish(pending.target && distance(pending.target, [next.x, next.y]) > searchRadius ? 'mismatch' : next);
                }
            }
        });
    }

    function selectViewport(event) {
        if (!ready) return;
        const target = event.composedPath()[0];
        const view = nativeViews().find(item => !item.view.isReference() &&
            item.view.getMapViewerContext()?.getElement()?.contains(target));
        if (view) {
            activeViewId = view.view.getViewerId();
            scheduleCamera();
        }
    }

    function setOverviewVisible(show) {
        if (show) {
            overviewStyle?.remove();
            return;
        }
        if (!internals()) return;
        if (!overviewStyle) {
            overviewStyle = document.createElement('style');
            // Orbit 26.2 puts the reference-map resize button inside its floating viewport.
            overviewStyle.textContent = '.oviewport.floating:has(.resize-toggle) { display: none !important; }';
        }
        const root = container.firstElementChild?.shadowRoot ?? container;
        root.append(overviewStyle);
    }

    function setSidebarVisible(show) {
        const {dataStore, viewStore} = internals() ?? {};
        if (!show) {
            sidebarMode = dataStore?.activeWorkspaceState?.sidebarMode || sidebarMode;
            viewer.doAction('setSetting:sidebarVisible:false');
            return false;
        }
        viewer.doAction('setSetting:sidebarPosition:left');
        viewer.doAction('setSetting:sidebarVisible:true');
        if (!dataStore?.showSidebar || !dataStore.activeWorkspaceState || !viewStore?.setSidebarMode) return false;
        if (!dataStore.activeWorkspaceState.sidebarMode) viewStore.setSidebarMode(sidebarMode);
        return true;
    }
    function fixPlanarPhotoHotspot() {
        // The 26.2.0 native spherical hotspot calls the accurate planar branch without
        // options. That branch reads startupFocusPosition after loading the detail.
        const views = nativeViews();
        for (const view of patchedPhotoViews.keys()) {
            if (!views.includes(view)) restorePlanarPhotoHotspot(view);
        }
        for (const view of views) {
            const original = view.openPhotoObject;
            if (patchedPhotoViews.has(view) || typeof original !== 'function') continue;
            const patched = function (renderMode, photo, options) {
                const needsOptions = renderMode === mode && options == null &&
                    photo?.isPlanarCamera?.() && photo.hasAccurateProjection?.();
                return original.call(this, renderMode, photo, needsOptions ? {} : options);
            };
            view.openPhotoObject = patched;
            patchedPhotoViews.set(view, {original, patched});
        }
    }

    function restorePlanarPhotoHotspot(view) {
        const {original, patched} = patchedPhotoViews.get(view);
        if (view.openPhotoObject === patched) view.openPhotoObject = original;
        patchedPhotoViews.delete(view);
    }

    function resetWorkspace(open) {
        search?.abort();
        search = null;
        pending = null;
        if (frame !== null) cancelAnimationFrame(frame);
        frame = null;
        lastPanorama = null;
        camera = null;
        activeViewId = undefined;
        ready = open;
        for (const view of patchedPhotoViews.keys()) restorePlanarPhotoHotspot(view);
    }

    subscribe(viewer.onWorkspaceOpened, () => {
        resetWorkspace(true);
        callbacks.workspace(true);
    });
    subscribe(viewer.onWorkspaceClosed, () => {
        resetWorkspace(false);
        callbacks.workspace(false);
    });
    subscribe(viewer.onPhotoOpened, () => {
        if (!ready) return;
        fixPlanarPhotoHotspot();
        scheduleCamera();
    });
    subscribe(viewer.onPhotoClosed, scheduleCamera);
    subscribe(viewer.onFieldOfViewsChanged, scheduleCamera);
    subscribe(viewer.onViewVectorChanged, scheduleCamera);
    container.addEventListener('focusin', selectViewport);
    container.addEventListener('pointerdown', selectViewport, true);

    async function openAndWait(target, id, requestSignal, open) {
        const active = {target, id, signal: requestSignal};
        pending = active;
        try {
            const opened = new Promise((resolve, reject) => {
                active.finish = resolve;
                Promise.resolve().then(() => {
                    requestSignal.throwIfAborted();
                    return open();
                }).then(viewId => {
                    if (pending !== active || requestSignal.aborted) return;
                    if (viewId == null) resolve(id ? 'unavailable' : 'missing');
                    else {
                        active.viewId = viewId;
                        scheduleCamera();
                    }
                }, reject);
            });
            return await withTimeout(opened, 15000, requestSignal);
        } catch {
            return 'unavailable';
        } finally {
            if (pending === active) pending = null;
        }
    }

    function close() {
        if (closed) return;
        closed = true;
        resetWorkspace(false);
        subscriptions.forEach(unsubscribe => unsubscribe());
        container.removeEventListener('focusin', selectViewport);
        container.removeEventListener('pointerdown', selectViewport, true);
        overviewStyle?.remove();
        viewer.close();
    }

    // Register signals before initialisation completes, including for automatic login.
    try {
        await viewer.isReady;
        signal.throwIfAborted();
    } catch (error) {
        close();
        throw error;
    }

    return {
        refreshCamera,
        setSidebarVisible,
        setOverviewVisible,
        resize(width, height) {
            viewer.setSize(width, height);
        },
        async openNear(target, selectionSignal) {
            if (!ready || search || selectionSignal?.aborted || signal.aborted) return 'unavailable';
            const current = new AbortController();
            search = current;
            const requestSignal = AbortSignal.any([signal, current.signal, ...(selectionSignal ? [selectionSignal] : [])]);
            try {
                const points = await withTimeout(
                    viewer.getFootprints2D(Bounds.fromXY(orbitCrs, ...square(target, searchRadius)), 1000), 10000, requestSignal
                );
                requestSignal.throwIfAborted();
                const footprint = nearestFootprint(points.toArray(), target, searchRadius);
                if (!footprint && !config.boundedSearch) return 'missing';
                const visible = refreshCamera();
                if (footprint && visible?.id === footprint.objectId &&
                    distance(target, [visible.x, visible.y]) <= searchRadius) return 'opened';

                const previous = lastPanorama;
                publishCamera(null);
                const result = footprint
                    ? await openAndWait(target, footprint.objectId, requestSignal, () => viewer.openPhoto(footprint))
                    : await openAndWait(target, null, requestSignal,
                        () => viewer.addView(sdk.Coordinate.fromXY(orbitCrs, ...target), mode, true));
                requestSignal.throwIfAborted();
                if (typeof result === 'object') {
                    activeViewId = result.viewId;
                    publishCamera(result);
                    return 'opened';
                }
                if ((result === 'mismatch' || result === 'unavailable') && previous) {
                    const restore = new AMap();
                    restore.set(Constants.STARTUP_PHOTO_ID, previous.id);
                    const restored = await openAndWait(null, previous.id, requestSignal,
                        () => viewer.addViewWithOptions(undefined, undefined, true, restore));
                    requestSignal.throwIfAborted();
                    if (typeof restored === 'object') {
                        activeViewId = restored.viewId;
                        publishCamera(restored);
                    } else {
                        lastPanorama = null;
                    }
                } else if (result === 'missing') {
                    publishCamera(visible);
                }
                return result === 'mismatch' ? 'unavailable' : result;
            } catch {
                return 'unavailable';
            } finally {
                if (search === current) search = null;
            }
        },
        close
    };
}
