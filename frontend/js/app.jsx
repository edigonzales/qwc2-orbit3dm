import React from 'react';

import SearchBox from 'qwc2/components/SearchBox';
import StandardApp from 'qwc2/components/StandardApp';
import BackgroundSwitcherPlugin from 'qwc2/plugins/BackgroundSwitcher';
import BottomBarPlugin from 'qwc2/plugins/BottomBar';
import HomeButtonPlugin from 'qwc2/plugins/HomeButton';
import IdentifyPlugin from 'qwc2/plugins/Identify';
import LayerTreePlugin from 'qwc2/plugins/LayerTree';
import LocateButtonPlugin from 'qwc2/plugins/LocateButton';
import MapPlugin from 'qwc2/plugins/Map';
import LocateSupport from 'qwc2/plugins/map/LocateSupport';
import ThemeSwitcherPlugin from 'qwc2/plugins/ThemeSwitcher';
import TopBarPlugin from 'qwc2/plugins/TopBar';
import {ZoomInPlugin, ZoomOutPlugin} from 'qwc2/plugins/ZoomButtons';
import locale from 'qwc2/static/translations/de-CH.json';
import {createRoot} from 'react-dom/client';

import Orbit3DMPlugin from '../plugins/Orbit3DM/Orbit3DM';
import OrbitAppMenu from '../plugins/Orbit3DM/OrbitAppMenu';
import {createOrbitViewer} from '../plugins/Orbit3DM/sdk.mjs';

import '../icons/build/qwc2-icons.css';
import translations from '../static/translations/de-CH_overrides.json';

const url = new URL(location.href);
for (const key of [...url.searchParams.keys()]) {
    if (key === 'localConfig' || key.startsWith('config:')) url.searchParams.delete(key);
}
if (url.href !== location.href) history.replaceState(null, '', url);

const orbitConfig = process.env.OrbitProfile === 'fixture' ? {
    createViewer: async (container, config, callbacks, signal) => {
        const {createFixtureViewer} = await import('./fixture');
        signal.throwIfAborted();
        return createFixtureViewer(container, config, callbacks);
    }
} : process.env.OrbitProfile === 'bentley' ? {
    publisher: 'https://publisher.orbitgt.com',
    publication: 'demo.mobilemapping',
    demo: true,
    // Published account for the public Bentley SDK demo.
    createViewer: (container, config, callbacks, signal) =>
        createOrbitViewer(container, config, callbacks, signal, {username: 'demo', password: 'demo'})
} : {};

const appConfig = {
    getDefaultLocale: () => url.searchParams.get('lang') || 'de-CH',
    defaultLocaleData: {...locale, messages: {...locale.messages, ...translations.messages}},
    initialState: {defaultState: {}, mobile: {}},
    pluginsDef: {cfg: {Orbit3DMPlugin: orbitConfig}, plugins: {
        MapPlugin: MapPlugin({LocateSupport}),
        HomeButtonPlugin,
        LocateButtonPlugin,
        ZoomInPlugin,
        ZoomOutPlugin,
        BackgroundSwitcherPlugin,
        TopBarPlugin: TopBarPlugin({AppMenu: OrbitAppMenu, Search: SearchBox}),
        BottomBarPlugin,
        ThemeSwitcherPlugin,
        LayerTreePlugin,
        IdentifyPlugin,
        Orbit3DMPlugin
    }}
};

createRoot(document.getElementById('container')).render(<StandardApp appConfig={appConfig} />);
