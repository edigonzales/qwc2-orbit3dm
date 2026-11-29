import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';

import {addLayerFeatures, LayerRole, removeLayer} from 'qwc2/actions/layers';
import {panTo} from 'qwc2/actions/map';
import MapButton from 'qwc2/components/MapButton';
import MapSelection from 'qwc2/components/MapSelection';
import ResizeableWindow from 'qwc2/components/ResizeableWindow';
import ReducerIndex from 'qwc2/reducers/index';
import CoordinatesUtils from 'qwc2/utils/CoordinatesUtils';
import LocaleUtils from 'qwc2/utils/LocaleUtils';
import PropTypes from 'prop-types';
import {useDispatch, useSelector} from 'react-redux';

import {cameraFeatures, defaultSearchRadius, orbitMapCrs} from './geometry.mjs';
import {createOrbitViewer} from './sdk.mjs';

import './Orbit3DM.css';

const cameraLayer = 'orbit3dm-camera';
const targetLayer = 'orbit3dm-target';
const tr = (key, ...args) => LocaleUtils.tr('orbit3dm.' + key, ...args);
const SET_VISIBLE = 'ORBIT3DM_SET_VISIBLE';

export const setOrbit3DMVisible = visible => ({type: SET_VISIBLE, visible});

ReducerIndex.register('orbit3dm', (state = false, action) => action.type === SET_VISIBLE ? action.visible : state);

function ViewerPanel({publisher, publication, searchRadius, boundedSearch, createViewer, demo, visible, onClose}) {
    const dispatch = useDispatch();
    const map = useSelector(state => state.map);
    const mapTaskActive = useSelector(state => Boolean(state.task?.id || state.task?.blocked));
    const [dock, setDock] = useState(() => matchMedia('(max-width: 840px)').matches ? 'bottom' : 'right');
    const [windowDock, setWindowDock] = useState(dock);
    const [workspace, setWorkspace] = useState('loading');
    const [viewer, setViewer] = useState(null);
    const [camera, setCamera] = useState(null);
    const [hasPhoto, setHasPhoto] = useState(false);
    const [sidebarVisible, setSidebarVisible] = useState(false);
    const [sidebarUnavailable, setSidebarUnavailable] = useState(false);
    const [overviewVisible, setOverviewVisible] = useState(true);
    const [selecting, setSelecting] = useState(false);
    const [status, setStatus] = useState(null);
    const [attempt, setAttempt] = useState(0);
    const [searching, setSearching] = useState(false);
    const [previous, setPrevious] = useState(false);
    const activeSearch = useRef(null);
    const host = useRef(null);
    const cameraRef = useRef(null);

    useEffect(() => {
        const query = matchMedia('(max-width: 840px)');
        const update = event => setDock(event.matches ? 'bottom' : 'right');
        query.addEventListener('change', update);
        return () => query.removeEventListener('change', update);
    }, []);

    // A visibility transition updates QWC2 split margins. The portal keeps the SDK mounted.
    useLayoutEffect(() => setWindowDock(dock), [dock]);

    useEffect(() => {
        const abort = new AbortController();
        let instance;
        let observer;
        const container = host.current;
        async function initialize() {
            setViewer(null);
            if (!publisher || !publication) {
                setWorkspace('error');
                return;
            }
            setWorkspace('loading');
            const callbacks = {
                workspace(open) {
                    if (abort.signal.aborted) return;
                    activeSearch.current?.abort();
                    activeSearch.current = null;
                    setSearching(false);
                    setWorkspace(open ? 'ready' : 'login');
                    setStatus(null);
                    setCamera(null);
                    cameraRef.current = null;
                    setHasPhoto(false);
                    setSidebarUnavailable(false);
                    setPrevious(false);
                    dispatch(removeLayer(targetLayer));
                },
                camera(next) {
                    if (abort.signal.aborted) return;
                    cameraRef.current = next;
                    setCamera(next);
                    if (next) setHasPhoto(true);
                }
            };
            instance = await createViewer(container, {publisher, publication, searchRadius, boundedSearch}, callbacks, abort.signal);
            if (abort.signal.aborted) {
                instance.close();
                return;
            }
            setViewer(instance);
            // Workspace may already have opened with the fixture.
            setWorkspace(current => current === 'loading' ? (demo ? 'connecting' : 'login') : current);
            function resize() {
                if (container.clientWidth && container.clientHeight) instance.resize(container.clientWidth, container.clientHeight);
            }
            observer = new ResizeObserver(resize);
            observer.observe(container);
            resize();
        }
        initialize().catch(() => {
            if (!abort.signal.aborted) setWorkspace('error');
        });
        return () => {
            abort.abort();
            activeSearch.current?.abort();
            activeSearch.current = null;
            observer?.disconnect();
            instance?.close();
        };
    }, [attempt, publisher, publication, searchRadius, boundedSearch, createViewer, demo, dispatch]);

    useEffect(() => () => {
        dispatch(removeLayer(cameraLayer));
        dispatch(removeLayer(targetLayer));
    }, [dispatch]);

    useEffect(() => {
        if (visible && camera) {
            dispatch(addLayerFeatures({id: cameraLayer, projection: orbitMapCrs, role: LayerRole.SELECTION},
                cameraFeatures(camera), true));
        } else dispatch(removeLayer(cameraLayer));
    }, [camera, visible, dispatch]);

    useEffect(() => {
        if (workspace === 'ready' && viewer?.setSidebarVisible) {
            const shown = viewer.setSidebarVisible(sidebarVisible);
            setSidebarUnavailable(sidebarVisible && !shown);
        }
    }, [viewer, workspace, sidebarVisible]);

    useEffect(() => {
        if (workspace === 'ready') viewer?.setOverviewVisible?.(overviewVisible);
    }, [viewer, workspace, overviewVisible]);

    useLayoutEffect(() => {
        if (!visible) {
            activeSearch.current?.abort();
            activeSearch.current = null;
            setSearching(false);
            dispatch(removeLayer(targetLayer));
        }
        if (!visible || mapTaskActive || workspace !== 'ready') setSelecting(false);
    }, [dispatch, mapTaskActive, visible, workspace]);

    async function choose(coordinates) {
        setSelecting(false);
        if (!visible || !viewer || workspace !== 'ready' || activeSearch.current) return;
        const target = CoordinatesUtils.reproject(coordinates, map.projection, orbitMapCrs);
        if (!target?.every(Number.isFinite)) return;

        const request = new AbortController();
        activeSearch.current = request;
        setPrevious(false);
        setSearching(true);
        setStatus(null);
        dispatch(removeLayer(targetLayer));
        let result;
        try {
            result = await viewer.openNear(target, request.signal);
        } catch {
            result = 'unavailable';
        }
        if (request.signal.aborted || request !== activeSearch.current) return;
        activeSearch.current = null;
        setSearching(false);
        if (result === 'opened') return;

        setPrevious(Boolean(cameraRef.current));
        setStatus(result === 'missing' ? tr('missing', searchRadius) : tr('photoError'));
        if (result === 'missing') {
            dispatch(addLayerFeatures({id: targetLayer, projection: orbitMapCrs, role: LayerRole.SELECTION}, [{
                id: 'search-target', type: 'Feature', crs: orbitMapCrs, properties: {}, styleName: 'default',
                geometry: {type: 'Point', coordinates: target},
                styleOptions: {circleRadius: 6, strokeWidth: 2, strokeColor: [143, 61, 8, 1], fillColor: [255, 183, 78, 0.35]}
            }], true));
        }
    }

    const ready = workspace === 'ready';
    const notice = status || (searching ? tr('searching') : null);
    const covered = ready && (!hasPhoto || searching);
    return (
        <ResizeableWindow detachable={false} dockable={windowDock}
            icon="camera" initialHeight={Math.round(innerHeight * 0.50)}
            initialWidth={Math.max(320, Math.round(innerWidth * 0.43))}
            initiallyDocked onClose={onClose} scrollable={false} splitScreenWhenDocked title={tr('title')} usePortal visible={visible && windowDock === dock}>
            <div className="orbit3dm-panel" onKeyDown={event => {
                if (event.key === 'Escape' && selecting) {
                    event.stopPropagation();
                    setSelecting(false);
                }
            }}>
                <div className="orbit3dm-toolbar">
                    <button aria-pressed={selecting} disabled={!ready || mapTaskActive || searching}
                        onClick={() => setSelecting(current => !current)} title={mapTaskActive ? tr('pickWhileTaskActive') : undefined}
                        type="button">{tr('pick')}</button>
                    <button disabled={!ready || searching} onClick={() => choose(map.center)}
                        type="button">{tr('center')}</button>
                    <button disabled={!camera || searching} onClick={() => {
                        const current = viewer?.refreshCamera();
                        if (current) dispatch(panTo([current.x, current.y], orbitMapCrs));
                    }} type="button">{tr('showCamera')}</button>
                    {ready && viewer?.setSidebarVisible && (
                        <details className="orbit3dm-view-options">
                            <summary>{tr('viewOptions')}</summary>
                            <div>
                                <label>
                                    <input checked={sidebarVisible && !sidebarUnavailable} disabled={sidebarUnavailable}
                                        onChange={event => setSidebarVisible(event.target.checked)} type="checkbox" />
                                    {tr('sidebar')}
                                </label>
                                <label>
                                    <input checked={overviewVisible} onChange={event => setOverviewVisible(event.target.checked)}
                                        type="checkbox" />
                                    {tr('overview')}
                                </label>
                                {sidebarUnavailable && <small role="status">{tr('sidebarUnavailable')}</small>}
                            </div>
                        </details>
                    )}
                </div>
                {selecting && <div className="orbit3dm-message" role="status">{tr('pickPrompt')}</div>}
                {notice && <div className="orbit3dm-message" role="status">{notice}{previous ? ' · ' + tr('previous') : ''}</div>}
                {demo && ready && <div className="orbit3dm-message">{tr('demo')}</div>}
                <div className="orbit3dm-stage">
                    <div className="orbit3dm-view" ref={host} />
                    {covered && <div className="orbit3dm-cover">{searching ? tr('searching') : tr('choose')}</div>}
                    {workspace === 'loading' && <div className="orbit3dm-cover">{tr('loading')}</div>}
                    {workspace === 'connecting' && <div className="orbit3dm-message orbit3dm-connection" role="status">{tr('connecting')}</div>}
                    {workspace === 'login' && <div className="orbit3dm-message orbit3dm-connection" role="status">{tr('login')}</div>}
                    {workspace === 'error' && <div className="orbit3dm-cover" role="alert">
                        {tr('sdkError')} <button onClick={() => setAttempt(count => count + 1)} type="button">{tr('retry')}</button>
                    </div>}
                </div>
            </div>
            <MapSelection active={visible && selecting && ready && !mapTaskActive}
                drawCondition={event => event.originalEvent.button === 0 && event.originalEvent.isPrimary !== false}
                geometryChanged={geometry => geometry && selecting && !mapTaskActive && choose(geometry.coordinates)}
                geomType="Point" hideGeometry />
        </ResizeableWindow>
    );
}

export default function Orbit3DM({
    publisher, publication, buttonPosition = 5,
    searchRadius = defaultSearchRadius, boundedSearch = false,
    createViewer = createOrbitViewer, demo = false
}) {
    const dispatch = useDispatch();
    const visible = useSelector(state => state.orbit3dm);
    const [hasOpened, setHasOpened] = useState(false);
    const setVisible = next => dispatch(setOrbit3DMVisible(next));
    const radius = Number.isFinite(searchRadius) && searchRadius > 0 ? searchRadius : defaultSearchRadius;
    useEffect(() => {
        if (visible) setHasOpened(true);
    }, [visible]);
    return (
        <>
            <MapButton active={visible} icon="camera" onClick={() => setVisible(!visible)}
                buttonRef={button => {
                    button?.setAttribute('aria-label', tr('title'));
                    button?.setAttribute('aria-expanded', String(visible));
                }}
                position={buttonPosition} tooltip={tr('title')} />
            {(visible || hasOpened) && <ViewerPanel boundedSearch={boundedSearch} createViewer={createViewer} demo={demo} onClose={() => setVisible(false)}
                publication={publication} publisher={publisher} searchRadius={radius} visible={visible} />}
        </>
    );
}

Orbit3DM.propTypes = {
    boundedSearch: PropTypes.bool,
    buttonPosition: PropTypes.number,
    createViewer: PropTypes.func,
    demo: PropTypes.bool,
    publication: PropTypes.string.isRequired,
    publisher: PropTypes.string.isRequired,
    searchRadius: PropTypes.number
};
