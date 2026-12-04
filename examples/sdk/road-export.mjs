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

const SESSION_ERRORS = new Set([
    "closed_due_to_inactivity", "closed_due_to_sdk", "not_logged_in", "invalid_session", "renew_session_failed",
]);

export function orbitSessionExpired(viewer, error) {
    return SESSION_ERRORS.has(viewer.Yie?.loginStore?.lastSessionError?.code) ||
        SESSION_ERRORS.has(error?.code) || Number(error?.status ?? error?.statusCode ?? error?.code) === 401 ||
        /\b401\b|unauthori[sz]ed|session (?:expired|closed)|not logged in/i.test(error?.message ?? "");
}

async function sdkRequest(action, checkSession) {
    for (let attempt = 0; ; attempt++) {
        checkSession();
        try {
            return await action();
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
    let loader;
    let workspace = null;
    let running = false;
    let reopened = false;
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

    async function recover() {
        loader = null;
        if (!reopened && workspace && typeof viewer.openSession === "function") {
            reopened = true;
            await request("session", { session: "wieder verbinden" });
            show("Orbit-Sitzung wird erneuert …");
            const opened = await deadline(viewer.openSession(), 30000).catch(() => false);
            if (opened && workspace) return true;
        }
        await request("session", { session: "Anmeldung in Safari erforderlich" });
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
                const url = await sdkRequest(() => deadline(viewer.getPhoto(id), 30000), checkSession);
                checkSession();
                if (!url?.startsWith("data:image/jpeg;")) {
                    throw new Error("Kein verarbeitetes SDK-JPEG. Die Bildausrichtung ist offen.");
                }
                fields = { ...keys, timestamp: String(timestamp), ...processedProjection(photo) };
                jpeg = await (await fetch(url)).blob();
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
        reopened = false;
    }

    async function run(resume = false) {
        if (running || completed) return;
        running = true;
        try {
            while (workspace) {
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
            await recover();
        } catch (error) {
            show(error instanceof TypeError ? "Lokaler Exportserver nicht erreichbar. Prüfe das Terminal."
                : error.message, true);
        } finally {
            running = false;
        }
    }

    viewer.onWorkspaceOpened.add(() => {
        workspace = {};
        loader = null;
        reopened = false;
        void run();
    });
    viewer.onWorkspaceClosed.add(() => {
        workspace = null;
        loader = null;
        if (!running && !completed) show("Melde dich im Orbit Viewer erneut an.");
    });
    resumeButton.addEventListener("click", () => {
        if (workspace) void run(true);
        else show("Melde dich im Orbit Viewer erneut an.");
    });
}
