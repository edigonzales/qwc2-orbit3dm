import assert from 'node:assert/strict';
import test from 'node:test';

import {createOrbitViewer} from '../plugins/Orbit3DM/sdk.mjs';

const position = {x: 2618468, y: 1240132, crs: '2056'};
const spherical = 'photo_spherical';
const field = (renderMode, photoId, pan, fov = 60, viewId = '1') => ({
    properties: new Map(Object.entries({viewId, renderMode, photoId, pan: String(pan), fov: String(fov)})),
    spatialPoint: position
});

class Signal extends Set {
    remove(listener) {
        this.delete(listener);
    }

    emit(payload) {
        this.forEach(listener => listener(payload));
    }
}

test('Die aktive Orbit-Ansicht liefert Kamerapunkt und Keil zusammen', async t => {
    let sdkViewer;
    let openingCount = 0;
    let camera;
    let closed = 0;
    const constants = {
        LOGIN_MODE: 'loginMode', LOGINMODE_PUBLISHER: 'publisher', LOGIN_HOST: 'loginHost',
        LOGIN_PUBLICATION_NAME: 'publication', STARTUP_PRESET_LOGIN: 'presetLogin',
        STARTUP_CRS: 'crs', STARTUP_ADD_MAPOBJECT_CAMERA_PROPERTIES: 'cameraProperties'
    };
    const frames = new Map();
    let frameId = 0;
    class SDKViewer {
        constructor(_name, _container, options) {
            sdkViewer = this;
            this.options = options;
            this.fields = [];
            this.version = '26.2.0';
            this.Yie = {dataStore: {orbitManager: {orbitViewers: []}}};
            this.onWorkspaceOpened = new Signal();
            this.onWorkspaceClosed = new Signal();
            this.onPhotoOpened = new Signal();
            this.onPhotoClosed = new Signal();
            this.onFieldOfViewsChanged = new Signal();
            this.onViewVectorChanged = new Signal();
        }

        doAction(action) {
            if (action.startsWith('setSetting:sidebarVisible:')) {
                this.Yie.dataStore.showSidebar = this.allowSidebar && action.endsWith(':true');
            }
        }
        close() { closed += 1; }

        getProperty() { return this.version; }

        getFieldOfViews2D() {
            return {toArray: () => this.fields};
        }

        async getFootprints2D(bounds) {
            this.footprintBounds = bounds;
            return {toArray: () => [{
                objectType: 'footprint', symbolName: 'circle_filled', objectId: 'pano', spatialPoint: position
            }]};
        }

        async openPhoto() {
            openingCount += 1;
            this.fields = [field(spherical, 'pano', 60)];
            this.onPhotoOpened.emit();
            return '1';
        }
    }

    const flushFrame = () => {
        const scheduled = [...frames.values()];
        frames.clear();
        scheduled.forEach(callback => callback());
    };
    const globals = {
        window: {orbitgt: {mapping3d: {sdk: {viewer: {
            SDKViewer, AMap: Map, Bounds: {fromXY: (...args) => args}, Constants: constants
        }}}}},
        document: {createElement: () => ({remove() { this.parentNode = null; }}),
            head: {append: script => script.onload()}},
        requestAnimationFrame: callback => {
            frames.set(++frameId, callback);
            return frameId;
        },
        cancelAnimationFrame: id => frames.delete(id)
    };
    Object.assign(globalThis, globals);
    let adapter;
    t.after(() => {
        adapter?.close();
        Object.keys(globals).forEach(key => delete globalThis[key]);
    });
    const container = new EventTarget();
    const shadow = {append(style) { style.parentNode = this; this.style = style; }};
    container.firstElementChild = {shadowRoot: shadow};
    const config = {publisher: 'https://example.test', publication: 'test-publication', searchRadius: 40};
    adapter = await createOrbitViewer(container, config, {
        workspace() {},
        camera(next) {
            camera = next;
        }
    }, new AbortController().signal);
    sdkViewer.onWorkspaceOpened.emit();

    const openNear = async () => {
        const result = adapter.openNear([position.x, position.y]);
        await new Promise(resolve => setImmediate(resolve));
        flushFrame();
        return result;
    };
    assert.equal(await openNear(), 'opened');
    const login = sdkViewer.options.get(constants.STARTUP_PRESET_LOGIN);
    assert.equal(login.get(constants.LOGIN_HOST), config.publisher);
    assert.equal(login.get(constants.LOGIN_PUBLICATION_NAME), config.publication);
    assert.equal(sdkViewer.options.get(constants.STARTUP_CRS), '2056');
    assert.deepEqual(sdkViewer.footprintBounds, ['2056', position.x - 40, position.y - 40, position.x + 40, position.y + 40]);
    assert.deepEqual(camera, {id: 'pano', viewId: '1', x: position.x, y: position.y, pan: 60, fov: 60});

    sdkViewer.fields = [field('photo_streetlevel', 'detail', 160)];
    sdkViewer.onPhotoOpened.emit();
    flushFrame();
    assert.equal(camera, null);

    // The photo event can arrive before the current field of view is available.
    sdkViewer.onPhotoOpened.emit();
    flushFrame();
    assert.equal(camera, null);
    sdkViewer.fields = [field(spherical, 'pano', 120, 42)];
    sdkViewer.onViewVectorChanged.emit();
    flushFrame();
    assert.equal(camera.pan, 120);
    assert.equal(camera.fov, 42);

    sdkViewer.fields = [field(spherical, 'pano', 150, 38)];
    assert.equal(adapter.refreshCamera().pan, 150);
    assert.equal(camera.fov, 38);
    assert.equal(await openNear(), 'opened');
    assert.equal(openingCount, 1);

    sdkViewer.fields = [field(spherical, 'pano', 90, 50, '2'), field('3d', '', 150)];
    sdkViewer.onFieldOfViewsChanged.emit();
    flushFrame();
    assert.equal(camera, null);

    sdkViewer.fields = [field(spherical, 'pano', 150, 38)];
    sdkViewer.onFieldOfViewsChanged.emit();
    flushFrame();
    assert.equal(camera.pan, 150);
    sdkViewer.fields = [];
    sdkViewer.onPhotoClosed.emit();
    flushFrame();
    assert.equal(camera, null);
    assert.equal(await openNear(), 'opened');
    assert.equal(openingCount, 2);
    assert.equal(camera.pan, 60);


    await t.test('Suche ohne Treffer erhält die Aufnahme und Abbruch verwirft alte Footprints', async () => {
        const originalFootprints = sdkViewer.getFootprints2D;
        sdkViewer.getFootprints2D = async () => ({toArray: () => []});
        assert.equal(await openNear(), 'missing');
        assert.equal(camera.id, 'pano');

        const oldFootprints = Promise.withResolvers();
        sdkViewer.getFootprints2D = () => oldFootprints.promise;
        const oldSearch = adapter.openNear([position.x, position.y]);
        assert.equal(await adapter.openNear([position.x, position.y]), 'unavailable');
        sdkViewer.onWorkspaceClosed.emit();
        sdkViewer.onWorkspaceOpened.emit();
        assert.equal(await oldSearch, 'unavailable');
        oldFootprints.resolve(await originalFootprints.call(sdkViewer));
        await new Promise(resolve => setImmediate(resolve));
        flushFrame();
        assert.equal(openingCount, 2);

        const selection = new AbortController();
        const hiddenSearch = adapter.openNear([position.x, position.y], selection.signal);
        selection.abort();
        assert.equal(await hiddenSearch, 'unavailable');
        assert.equal(openingCount, 2);
        sdkViewer.getFootprints2D = originalFootprints;
    });

    await t.test('Späte Bildantwort aus dem alten Workspace kann keine neue Suche abschliessen', async () => {
        const originalOpen = sdkViewer.openPhoto;
        const oldOpen = Promise.withResolvers();
        sdkViewer.openPhoto = () => oldOpen.promise;
        const oldSearch = adapter.openNear([position.x, position.y]);
        await new Promise(resolve => setImmediate(resolve));
        sdkViewer.onWorkspaceClosed.emit();
        sdkViewer.onWorkspaceOpened.emit();
        assert.equal(await oldSearch, 'unavailable');

        sdkViewer.openPhoto = originalOpen;
        const nextSearch = openNear();
        oldOpen.resolve('2');
        assert.equal(await nextSearch, 'opened');
        assert.equal(camera.viewId, '1');
    });

    await t.test('Maximierte Ansicht und Bildübergang haben Vorrang vor dem bisherigen Panorama', () => {
        const state = {openingPhoto: true};
        sdkViewer.Yie.dataStore.activeWorkspaceState = {
            viewerLayout: {getMaximizedView: () => ({id: '2'})},
            findViewerState: () => state
        };
        sdkViewer.fields = [field(spherical, 'pano', 60), field(spherical, 'pano2', 80, 50, '2')];
        assert.equal(adapter.refreshCamera(), null);
        state.openingPhoto = false;
        assert.equal(adapter.refreshCamera().id, 'pano2');
        sdkViewer.fields[1] = field('3d', '', 80, 50, '2');
        assert.equal(adapter.refreshCamera(), null);

        const layout = sdkViewer.Yie.dataStore.activeWorkspaceState.viewerLayout;
        layout.getMaximizedView = () => undefined;
        layout.getAllViewers = () => [{id: '2'}];
        sdkViewer.fields = [field(spherical, 'pano2', 80, 50, '2')];
        sdkViewer.onPhotoClosed.emit();
        flushFrame();
        assert.equal(camera.id, 'pano2');
        delete sdkViewer.Yie.dataStore.activeWorkspaceState;
    });

    await t.test('Ansichtsschalter respektieren die Publikationsfreigabe und entfernen den lokalen Stil', () => {
        const state = {sidebarMode: 2};
        const {dataStore} = sdkViewer.Yie;
        dataStore.activeWorkspaceState = state;
        sdkViewer.Yie.viewStore = {setSidebarMode(mode) { state.sidebarMode = mode; }};
        adapter.setSidebarVisible(false);
        state.sidebarMode = 0;
        assert.equal(adapter.setSidebarVisible(true), false);
        assert.equal(state.sidebarMode, 0);
        sdkViewer.allowSidebar = true;
        assert.equal(adapter.setSidebarVisible(true), true);
        assert.equal(state.sidebarMode, 2);

        adapter.setOverviewVisible(false);
        assert.match(shadow.style.textContent, /\.oviewport\.floating/);
        assert.equal(shadow.style.parentNode, shadow);
        adapter.setOverviewVisible(true);
        assert.equal(shadow.style.parentNode, null);
    });

    await t.test('Lupenfix gilt nur für den genauen planaren Aufruf in SDK 26.2.0', async () => {
        const planar = {isPlanarCamera: () => true, hasAccurateProjection: () => true};
        const hostView = {
            openPhotoObject(renderMode, photo, options) {
                if (renderMode === spherical && photo === planar) return options.startupFocusPosition;
                return options;
            }
        };
        const original = hostView.openPhotoObject;
        sdkViewer.Yie.dataStore.orbitManager.orbitViewers = [hostView];
        sdkViewer.version = '26.2.1';
        sdkViewer.onPhotoOpened.emit();
        assert.equal(hostView.openPhotoObject, original);
        assert.throws(() => hostView.openPhotoObject(spherical, planar), TypeError);
        sdkViewer.version = '26.2.0';
        sdkViewer.onPhotoOpened.emit();
        sdkViewer.onPhotoOpened.emit();
        assert.equal(hostView.openPhotoObject(spherical, planar), undefined);
        assert.equal(hostView.openPhotoObject(spherical, planar, {startupFocusPosition: 5}), 5);
        assert.equal(hostView.openPhotoObject('3d', planar, null), null);

        const lateFootprints = Promise.withResolvers();
        sdkViewer.getFootprints2D = () => lateFootprints.promise;
        const active = adapter.openNear([position.x, position.y]);
        adapter.close();
        adapter.close();
        assert.equal(await active, 'unavailable');
        assert.equal(await adapter.openNear([position.x, position.y]), 'unavailable');
        lateFootprints.resolve({toArray: () => []});
        assert.equal(closed, 1);
        assert.equal(hostView.openPhotoObject, original);
        assert.equal(frames.size, 0);
        for (const event of Object.values(sdkViewer).filter(value => value instanceof Signal)) {
            assert.equal(event.size, 0);
        }
    });
});
