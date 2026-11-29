import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

import {chromium} from 'playwright-core';

test('QWC-Menü, Kartenauswahl und Orbit-Fenster im Browser', {timeout: 60000}, async t => {
    const frontend = fileURLToPath(new URL('../', import.meta.url));
    const server = spawn(process.execPath, ['node_modules/webpack/bin/webpack.js', 'serve', '--mode', 'development', '--port', '0'], {
        cwd: frontend, env: {...process.env, ORBIT_PROFILE: 'fixture'}, stdio: ['ignore', 'pipe', 'pipe']
    });
    t.after(async () => {
        if (server.exitCode !== null || server.signalCode !== null) return;
        const exited = once(server, 'exit');
        server.kill();
        await exited;
    });
    const listening = new Promise((resolve, reject) => {
        server.once('error', reject);
        server.once('exit', code => reject(new Error('Webpack exited before listening (' + code + ')')));
        server.stderr.on('data', chunk => {
            const address = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
            if (address) resolve(address);
        });
    });
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({viewport: {width: 1240, height: 850}, locale: 'de-CH'});
    page.setDefaultTimeout(10000);
    page.setDefaultNavigationTimeout(12000);
    const base = await listening;

    // Use QWC2's actual EPSG:3857 map and its standard feature transformation.
    await page.route(/\/map\/themes\.json(?:\?|$)/, async route => {
        const response = await route.fetch();
        const result = await response.json();
        const theme = result.themes.items.find(item => item.id === result.themes.defaultTheme);
        theme.mapCrs = 'EPSG:3857';
        theme.sublayers = [];
        theme.backgroundLayers = [];
        await route.fulfill({response, json: result});
    });
    const start = '839620,5975653';
    await page.goto(base + '/map/?t=default&c=' + encodeURIComponent(start) + '&s=1890', {waitUntil: 'domcontentloaded'});
    const menu = page.getByText('Karte & Werkzeuge', {exact: true});
    const menuItem = text => page.locator('.appmenu-menu-item-label').filter({hasText: new RegExp('^' + text + '$')});
    const camera = page.getByRole('button', {name: 'Strassenbilder'});
    const image = page.locator('.orbit-fixture');
    const center = page.getByRole('button', {name: 'Kartenmitte'});
    const pick = page.getByRole('button', {name: 'Aufnahme wählen'});
    const showCamera = page.getByRole('button', {name: 'Auf Karte zeigen'});
    const readyCamera = showCamera.and(page.locator('button:enabled'));
    const map = page.locator('.ol-viewport');

    await map.locator('canvas').first().waitFor();

    await menu.click();
    await menuItem('Ebenen und Legende').click();
    await menu.click();
    await page.getByText('Werkzeuge', {exact: true}).click();
    await menuItem('Strassenbilder').click();
    assert.equal(await pick.isEnabled(), false);
    await page.waitForURL(url => url.searchParams.get('c') === start && url.searchParams.has('l'));
    await center.click();
    try {
        await readyCamera.waitFor();
    } catch (error) {
        t.diagnostic('Karten-URL: ' + page.url());
        t.diagnostic('Orbit: ' + (await page.locator('.orbit3dm-panel').innerText()).replace(/\s+/g, ' '));
        throw error;
    }
    const session = await image.elementHandle();

    const rightWindow = page.locator('.resizeable-window-split-right').filter({has: image});
    await rightWindow.waitFor();
    await page.setViewportSize({width: 760, height: 820});
    await page.locator('.resizeable-window-docked-bottom').filter({has: image}).waitFor();
    await page.setViewportSize({width: 1240, height: 850});
    await rightWindow.waitFor();

    await rightWindow.locator('[title="Schliessen"]').click();
    await image.waitFor({state: 'hidden'});
    await camera.click();
    await image.waitFor({state: 'visible'});
    assert.equal(await image.evaluate((element, original) => element === original, session), true);
    assert.equal(await pick.isEnabled(), false);
    await showCamera.click();
    // The viewport stores Web Mercator positions. The fixture points are in LV95.
    await page.waitForURL(url => url.searchParams.get('c') === '839626,5975651');

    await page.getByRole('button', {name: 'Bild wechseln'}).click();
    await showCamera.click();
    await page.waitForURL(url => url.searchParams.get('c') === '839642,5975678');

    await page.locator('#LayerTree .sidebar-titlebar-closeicon').click();
    await pick.click();
    assert.equal(await pick.getAttribute('aria-pressed'), 'true');
    const {x, y, width, height} = await map.boundingBox();
    await map.click({position: {x: width / 2, y: height / 2}});
    await page.getByRole('button', {name: 'Aufnahme wählen', pressed: false}).waitFor();

    await page.mouse.move(x + width * 0.8, y + height * 0.45);
    await page.mouse.down();
    await page.mouse.move(x + width * 0.3, y + height * 0.45, {steps: 8});
    await page.mouse.up();
    await page.waitForURL(url => url.searchParams.get('c') !== '839642,5975678');
    await center.click();
    await page.getByText(/Keine Aufnahme im Umkreis von 50 m/).waitFor();
    assert.equal(await image.evaluate((element, original) => element === original, session), true);
    assert.equal(await showCamera.isEnabled(), true);
});
