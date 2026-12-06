import { deadline, orbitResourceLoader } from "./photo-export.mjs";

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const vector = value => [value.getX(), value.getY(), value.getZ()];

export function processedProjection(photo) {
    // SDK 26.2.0 returns a processed image/jpeg from getPhoto(). Its projection
    // is distinct from the original camera projection in both Däniken runs.
    const projection = photo.run.getCachedPhotoProjection(photo, true);
    const camera = projection.getCamera();
    const width = camera.getWidth();
    const height = camera.getHeight();
    if (camera.getType() !== 0 || height <= 0 || width !== 2 * height ||
        camera.getOriginX() !== 0.5 || camera.getOriginY() !== 0.5) {
        throw new Error("Die SDK-Projektion ist kein zentriertes sphärisches 2:1-Panorama.");
    }
    const position = projection.getPosition();
    const ray = position.constructor.create();
    projection.getDirectionWorld(0, width / 2, height / 2, ray);
    return { crs: String(projection.getPositionCRS()), position: vector(position), ray: vector(ray) };
}

function reuseTileCanvas(ImageType, decoding, trackTile) {
    const fromImageElement = ImageType.fromImageElement;
    if (typeof fromImageElement !== "function" || typeof ImageType.prototype?.createGraphics !== "function" ||
        !ImageType.TYPE_3BYTE_RGB) return;

    // The pinned SDK allocates a canvas for each tile it converts to a BufferedImage.
    const graphics = new ImageType(1, 1, ImageType.TYPE_3BYTE_RGB).createGraphics();
    const GraphicsType = graphics.constructor;
    const context = graphics.getCanvasGraphics?.();
    if (!context?.canvas || typeof GraphicsType.createCanvasGraphics !== "function") return;
    const canvas = context.canvas;
    const getImageData = context.getImageData.bind(context);
    let readback;
    context.getImageData = (...args) => {
        const pixels = getImageData(...args);
        readback = pixels.data.buffer;
        return pixels;
    };

    const convertTile = function (element, alpha) {
        const width = element?.width;
        const height = element?.height;
        if (!decoding() || !element?.src?.startsWith("blob:") || element.isConnected ||
            !(width > 0 && width <= 1024 && height > 0 && height <= 1024)) {
            return fromImageElement.call(this, element, alpha);
        }
        if (canvas.width < width) canvas.width = width;
        if (canvas.height < height) canvas.height = height;
        context.clearRect(0, 0, width, height);

        // Keep the SDK's pixel conversion and confine the override to this synchronous call.
        const createCanvasGraphics = GraphicsType.createCanvasGraphics;
        GraphicsType.createCanvasGraphics = () => context;
        try {
            const image = fromImageElement.call(this, element, alpha);
            trackTile(element, image);
            return image;
        } finally {
            GraphicsType.createCanvasGraphics = createCanvasGraphics;
            readback?.transfer?.(0);
            readback = null;
        }
    };
    ImageType.fromImageElement = convertTile;
    return () => {
        if (ImageType.fromImageElement === convertTile) ImageType.fromImageElement = fromImageElement;
        canvas.width = 0;
        canvas.height = 0;
    };
}

export function createOrbitTileDecoder() {
    let activeReads = 0;
    let generation = 0;
    let restore;
    let convertedTile;

    function trackTile(element, image) {
        const tile = { element, image };
        convertedTile = tile;
        // Ignore conversions outside the export that have no matching SDK progress event.
        queueMicrotask(() => {
            if (convertedTile === tile) convertedTile = null;
        });
    }

    const monitor = {
        newTask() {},
        position() {
            // The SDK calls position synchronously after copying the tile into the panorama.
            const tile = convertedTile;
            convertedTile = null;
            if (tile) {
                URL.revokeObjectURL(tile.element.src);
                tile.element.removeAttribute("src");
                tile.image.imageElement = null;
                tile.image.data.buffer.transfer?.(0);
            }
            return true;
        },
        finishTask() {},
    };

    return {
        async read(load) {
            const current = generation;
            activeReads++;
            try {
                const image = await load(monitor);
                if (image && restore === undefined && current === generation) {
                    // A viewer with a different decoder can continue on its own SDK path.
                    restore = reuseTileCanvas(image.constructor, () => activeReads > 0, trackTile) ?? null;
                }
                return image;
            } finally {
                activeReads--;
            }
        },
        release() {
            generation++;
            restore?.();
            restore = undefined;
            convertedTile = null;
        },
    };
}

export function createPanoramaJpegEncoder() {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    let pixels;
    let pending = Promise.resolve();

    return {
        encode(image) {
            // Download workers share one encoder and one RGBA buffer.
            const result = pending.then(async () => {
                const width = image.getWidth();
                const height = image.getHeight();
                const source = image.data;
                try {
                    if (pixels?.width !== width || pixels.height !== height) {
                        canvas.width = width;
                        canvas.height = height;
                        pixels = context.createImageData(width, height);
                    }
                    image.readPixelsRGBA2(pixels.data);
                } finally {
                    // SDK 26.2.0 allocates a private BGR array for this decoded panorama.
                    // Detach it after the copy so it can be reclaimed before JPEG encoding.
                    const buffer = source?.buffer;
                    if (source?.byteOffset === 0 && source.byteLength === buffer?.byteLength) {
                        buffer.transfer?.(0);
                    }
                }
                context.putImageData(pixels, 0, 0);
                const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.85));
                return blob?.type === "image/jpeg" ? blob : null;
            });
            pending = result.then(() => {}, () => {});
            return result;
        },
        release() {
            pending = pending.then(() => {
                pixels = null;
                canvas.width = 0;
                canvas.height = 0;
            });
            return pending;
        },
    };
}

export async function readPanoramaJpeg(viewer, photo, id, encoder, tiles) {
    if (viewer.getProperty?.("JS_SDK_VERSION") === "26.2.0") {
        const sdk = viewer.Yie;
        const resources = sdk?.dataStore?.activeWorkspace?.workspaceResources ?? [];
        for (const resource of resources) {
            const mobileResource = resource.managedResource?.constructor;
            if (typeof mobileResource?.getPhotoImage !== "function") continue;
            // Use the same processed image level and JPEG settings as SDK getPhoto().
            const image = await tiles.read(monitor => mobileResource.getPhotoImage(photo, 0, monitor));
            return image ? encoder.encode(image) : null;
        }
        const snapshots = sdk?.snapshotStore;
        if (typeof snapshots?.getPhotoBlob === "function") {
            const blob = await snapshots.getPhotoBlob(null, photo);
            return blob?.type === "image/jpeg" ? blob : null;
        }
    }
    const url = await viewer.getPhoto(id);
    return url?.startsWith("data:image/jpeg;") ? (await fetch(url)).blob() : null;
}

const SESSION_ERRORS = new Set([
    "closed_due_to_inactivity", "closed_due_to_sdk", "not_logged_in", "invalid_session", "renew_session_failed", "http_401",
]);
const LOGIN_ERRORS = new Set([
    "invalid_credentials", "invalid_grant", "password_force_change", "publication_no_permission",
    "publication_password_required", "publication_orbit_account_required", "publication_bentley_account_required",
]);
const SESSION_RETRY_DELAYS = [0, 2000, 10000, 30000];

export function orbitSessionExpired(viewer, error) {
    const loginStore = viewer.Yie?.loginStore;
    return Boolean(loginStore?.lastSessionError) ||
        loginStore?.activeLogin?.workspaceSession?.isValid?.() === false ||
        SESSION_ERRORS.has(error?.code) ||
        Number(error?.status ?? error?.statusCode ?? error?.rawResponse?.status ?? error?.code) === 401 ||
        /\b401\b|unauthori[sz]ed|session (?:expired|closed)|not logged in/i.test(error?.errorMessage ?? error?.message ?? "");
}

async function sdkRequest(action, checkSession) {
    for (let attempt = 0; ; attempt++) {
        checkSession();
        try {
            const result = await action();
            checkSession();
            return result;
        } catch (error) {
            checkSession(error);
            const status = Number(error?.status ?? error?.statusCode ?? error?.code);
            const transient = status === 429 || status >= 500 ||
                /network|timeout|Keine Antwort vom Orbit SDK|\b(429|50[0234])\b/i.test(error?.message ?? "");
            if (!transient || attempt === 2) throw error;
            const retryAfter = error?.headers?.get?.("Retry-After");
            const delay = retryAfter ? Math.max(Number(retryAfter) * 1000 || 0, Date.parse(retryAfter) - Date.now() || 0) : 0;
            // An extended rate limit is recorded for a later retry.
            if (delay > 30000) throw error;
            await wait(Math.max(delay, 1250 * 2 ** attempt));
        }
    }
}

class SessionEnded extends Error {}

function browserClient() {
    const key = "orbit-road-export-client";
    const id = sessionStorage.getItem(key) ?? crypto.randomUUID();
    sessionStorage.setItem(key, id);
    return id;
}

export function initializeRoadExport(viewer, crs) {
    const panel = document.getElementById("road-export");
    const status = document.getElementById("road-status");
    const resumeButton = document.getElementById("road-resume");
    const client = browserClient();
    const encoder = createPanoramaJpegEncoder();
    const tiles = createOrbitTileDecoder();
    let loader;
    let workspace = null;
    let running = false;
    let renewalAttempts = 0;
    let completed = false;

    panel.hidden = false;
    const show = (message, canResume = false) => {
        status.textContent = message;
        resumeButton.hidden = !canResume;
    };

    async function request(action, fields, jpeg) {
        const json = JSON.stringify({ client, ...fields });
        const body = jpeg ? new Blob([json, "\n", jpeg], { type: "application/octet-stream" }) : json;
        const response = await fetch(`/api/road/${action}`, {
            method: "POST", headers: { "Content-Type": jpeg ? body.type : "application/json" }, body,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? `Lokaler Exportserver: HTTP ${response.status}`);
        return result;
    }

    async function release() {
        const previous = loader;
        loader = null;
        if (workspace && previous) await deadline(previous.release()).catch(() => {});
    }

    // A session can expire while the publication remains open in SDK 26.2.0.
    // Reopen it through the same API the viewer uses to continue.
    async function recover() {
        loader = null;
        const interruptedWorkspace = workspace;
        const hasWorkspace = () => Boolean(workspace || viewer.Yie?.dataStore?.activeWorkspace);
        const workspaceReopened = () => workspace && workspace !== interruptedWorkspace && !orbitSessionExpired(viewer);
        const loginStore = viewer.Yie?.loginStore;
        if (hasWorkspace() && typeof viewer.openSession === "function" &&
            renewalAttempts < SESSION_RETRY_DELAYS.length) {
            await request("session", { session: "wieder verbinden" });
            while (hasWorkspace() && renewalAttempts < SESSION_RETRY_DELAYS.length) {
                const attempt = renewalAttempts++;
                show(`Orbit-Sitzung wird automatisch erneuert · Versuch ${attempt + 1}/${SESSION_RETRY_DELAYS.length}`);
                if (SESSION_RETRY_DELAYS[attempt]) await wait(SESSION_RETRY_DELAYS[attempt]);
                if (workspaceReopened()) return true;
                if (!hasWorkspace()) break;
                try {
                    const opened = await deadline(viewer.openSession(), 20000);
                    if (opened && hasWorkspace() && !orbitSessionExpired(viewer)) {
                        workspace ??= {};
                        return true;
                    }
                } catch (error) {
                    if (LOGIN_ERRORS.has(error?.code) ||
                        /no login available/i.test(error?.errorMessage ?? error?.message ?? "")) break;
                }
                // The SDK may only expose a rejected renewal on its login store.
                if (LOGIN_ERRORS.has(loginStore?.lastLoginError?.code)) break;
            }
        }
        await request("session", { session: "Anmeldung in Safari erforderlich" });
        if (workspaceReopened()) return true;
        show("Melde dich im Orbit Viewer erneut an. Falls nötig, lade den Tab neu.", true);
        return false;
    }

    async function processWave(wave) {
        const currentWorkspace = workspace;
        const checkSession = error => {
            if (!workspace || currentWorkspace !== workspace || orbitSessionExpired(viewer, error)) {
                throw new SessionEnded();
            }
        };
        checkSession();
        loader ??= orbitResourceLoader(viewer, crs);
        await sdkRequest(() => loader.open([], 0, wave.photos[0].resource), checkSession);

        const results = await Promise.allSettled(wave.photos.map(async ({ id, resource }) => {
            const keys = { lease: wave.lease, id, resource };
            let jpeg, fields;
            try {
                const photo = await sdkRequest(() => loader.findPhoto(id, resource), checkSession);
                if (!photo) throw new Error("Orbit findet diese Foto-ID im Befahrungslauf nicht.");
                const timestamp = photo.getNamedAttributeValue("OrbitTimestamp");
                if (timestamp == null || timestamp === "") throw new Error("Orbit-Aufnahmezeit fehlt.");
                jpeg = await sdkRequest(() => deadline(readPanoramaJpeg(viewer, photo, id, encoder, tiles), 30000), checkSession);
                if (!jpeg) {
                    throw new Error("Kein verarbeitetes SDK-JPEG. Die Bildausrichtung ist offen.");
                }
                fields = { ...keys, timestamp: String(timestamp), ...processedProjection(photo) };
            } catch (error) {
                if (error instanceof SessionEnded) throw error;
                checkSession(error);
                return request("failure", { ...keys, error: error.message ?? String(error) });
            }
            return request("image", fields, jpeg);
        }));
        const failure = results.find(result => result.status === "rejected" && !(result.reason instanceof SessionEnded));
        if (failure) throw failure.reason;
        if (results.some(result => result.status === "rejected")) throw new SessionEnded();
        if (results.some(result => !result.value.accepted)) {
            throw new Error("Die lokale Arbeitsgruppe ist abgelaufen. Fahre im selben Safari-Tab fort.");
        }
        renewalAttempts = 0;
    }

    async function run(resume = false) {
        if (running || completed) return;
        running = true;
        try {
            while (true) {
                if ((!workspace || orbitSessionExpired(viewer)) && !await recover()) return;
                const wave = await request("next", { resume });
                resume = false;
                if (wave.busy) {
                    show("Ein anderer Safari-Tab bearbeitet den Export.", true);
                    return;
                }
                const summary = `${wave.written} geprüft · ${wave.failed} Fehler · ${wave.perMinute} Bilder/min`;
                if (wave.phase === "angehalten") {
                    show(`Export im Terminal angehalten · ${summary}`);
                    await release();
                    return;
                }
                if (wave.phase === "beendet") {
                    completed = true;
                    const total = (wave.bytes / 1e9).toFixed(2);
                    show(`Exportlauf beendet · ${summary} · ${total} GB SDK-JPEGs`);
                    await release();
                    return;
                }
                if (wave.phase === "pausiert") {
                    const message = `Kontrollpause · nächste Achse FID ${wave.axis} · ${summary}`;
                    show(message);
                    await release();
                    show(message, true);
                    return;
                }
                show(`Achse FID ${wave.axis} · ${summary}`);
                try {
                    await processWave(wave);
                } catch (error) {
                    if (!(error instanceof SessionEnded)) throw error;
                    if (!await recover()) return;
                }
            }
        } catch (error) {
            show(error instanceof TypeError ? "Lokaler Exportserver nicht erreichbar. Prüfe das Terminal."
                : error.message, true);
        } finally {
            tiles.release();
            void encoder.release();
            running = false;
        }
    }

    viewer.onWorkspaceOpened.add(() => {
        workspace = {};
        loader = null;
        renewalAttempts = 0;
        void run();
    });
    viewer.onWorkspaceClosed.add(() => {
        workspace = null;
        loader = null;
        if (!running && !completed) show("Melde dich im Orbit Viewer erneut an.");
    });
    resumeButton.addEventListener("click", () => {
        if (running) return;
        renewalAttempts = 0;
        void run(true);
    });
}
