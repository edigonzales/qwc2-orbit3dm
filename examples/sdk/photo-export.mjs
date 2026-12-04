const scale = 1000;

async function api(action, parameters, body) {
    const response = await fetch(`/api/photo-${action}?${new URLSearchParams(parameters)}`, body === undefined
        ? undefined : { method: "POST", body });
    if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error ?? `Fotoexport: HTTP ${response.status}`);
    }
    return response.json();
}

export function deadline(promise, ms = 15000) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Keine Antwort vom Orbit SDK.")), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function readTimestamp(photo) {
    const raw = photo?.getNamedAttributeValue?.("OrbitTimestamp");
    return raw == null ? "" : String(raw);
}

function orbitTimestamp(viewer, photoId) {
    const matching = viewer.getFieldOfViews2D().toArray().find(field => field.properties?.get("photoId") === photoId);
    const viewId = matching?.properties.get("viewId");
    if (viewId == null) return "";
    // SDK 26.2.0 exposes the raw attribute here, but not through onPhotoOpened.
    return readTimestamp(viewer.Yie?.dataStore?.activeWorkspaceState?.findViewerState?.(viewId)?.photo);
}

export function orbitResourceLoader(viewer, crs) {
    // The pinned SDK's public footprint call only searches runs that are open.
    // Retain the overlapping children of the existing, visible workspace groups.
    const store = viewer.Yie?.dataStore;
    if (!store?.activeWorkspace?.workspaceResources || !store.activeWorkspaceState) {
        throw new Error("Orbit-Ressourcengruppen sind nicht verfügbar.");
    }
    const groups = [];
    for (const resource of store.activeWorkspace.workspaceResources) {
        const state = store.activeWorkspaceState.getResourceState(resource);
        if (!state.isOpen || !state.globalLegend.visibility) continue;
        const manager = resource.managedResource?.getMobileProject?.()?.getProjectManager?.();
        if (!manager?.isDynamic()) continue;
        const children = Array.from(manager.getDeclarations(), child => {
            const bounds = manager.getChildBounds(child)?.transformTo(crs)?.getBounds();
            const extent = bounds?.isValid() && [bounds.getMinX(), bounds.getMinY(), bounds.getMaxX(), bounds.getMaxY()];
            return { id: child.id, key: `export-${child.id}`, extent };
        });
        groups.push({ manager, children, pinned: new Set(), ready: true });
    }
    const release = async () => {
        for (const group of groups) {
            for (const child of group.pinned) await group.manager.setFocusResource(child.key, null);
            group.pinned.clear();
        }
    };
    const findPhoto = async (id, resource) => {
        for (const { manager } of groups) {
            const project = Array.from(manager.getOpenProjects()).find(project => String(project.getResource().id) === resource);
            if (project?.findPhotoById) return deadline(project.findPhotoById(id));
        }
        return null;
    };
    return {
        release,
        findPhoto,
        async timestamp(id, resource) {
            return readTimestamp(await findPhoto(id, resource));
        },
        async open(tiles, size, resource = null) {
            let matchingResource = false;
            for (const group of groups) {
                const { manager, children, pinned } = group;
                const required = new Set(children.filter(({ id, extent }) => resource != null
                    ? String(id) === resource
                    : !extent || tiles.some(([x, y]) =>
                        x <= extent[2] && x + size >= extent[0] && y <= extent[3] && y + size >= extent[1])));
                matchingResource ||= required.size > 0;
                for (const child of pinned) {
                    if (!required.has(child)) await manager.setFocusResource(child.key, null);
                }
                for (const child of required) {
                    if (!pinned.has(child)) await manager.setFocusResource(child.key, child.id);
                }
                group.pinned = required;
                if (group.ready && required.size === pinned.size && [...required].every(child => pinned.has(child))) continue;
                group.ready = false;
                await deadline(manager.updateDynamicResources(), 45000);
                await deadline(manager.waitUntilReady(), 45000);
                const opened = new Set(Array.from(manager.getOpenProjects(), project => String(project.getResource().id)));
                if ([...required].some(child => !opened.has(String(child.id)))) {
                    throw new Error("Orbit hat nicht alle Befahrungsläufe für diese Kacheln geladen. Die Inventur kann fortgesetzt werden.");
                }
                group.ready = true;
            }
            if (resource != null && !matchingResource) {
                throw new Error(`Orbit-Ressource ${resource} ist im Viewer nicht verfügbar.`);
            }
        }
    };
}

export function initializePhotoExport(viewer, { Bounds }, crs) {
    const panel = document.getElementById("photo-export");
    const scope = document.getElementById("export-scope");
    const count = document.getElementById("index-photos");
    const sample = document.getElementById("pilot-photos");
    const batch = document.getElementById("export-batch");
    const exportAll = document.getElementById("export-all");
    const stop = document.getElementById("export-stop");
    const status = document.getElementById("export-status");
    let workspace = null;
    let busy = false;
    const update = () => {
        scope.disabled = busy;
        count.disabled = busy || !workspace;
        sample.disabled = busy || !workspace || scope.value !== "pilot";
        batch.disabled = busy || !workspace || scope.value !== "network-focused";
        exportAll.disabled = batch.disabled;
    };
    viewer.onWorkspaceOpened.add(() => {
        workspace = {};
        update();
    });
    viewer.onWorkspaceClosed.add(() => {
        workspace = null;
        update();
    });
    scope.addEventListener("change", update);

    const positions = async (x, y, size) => (await deadline(viewer.getFootprints2D(
        Bounds.fromXY(crs, x, y, x + size, y + size), scale
    ))).toArray().filter(footprint =>
        footprint.objectType === "footprint" && footprint.symbolName === "circle_filled" &&
        footprint.objectId && String(footprint.spatialPoint?.crs) === crs
    );
    const run = action => async () => {
        if (!workspace || busy) return;
        const session = workspace;
        const ensureSession = () => {
            if (workspace !== session) throw new Error("Orbit-Sitzung geschlossen. Nach der Anmeldung kannst du fortfahren.");
        };
        busy = true;
        update();
        try {
            await action(ensureSession);
        } catch (error) {
            status.textContent = error.message ?? String(error);
        } finally {
            busy = false;
            update();
        }
    };

    const savePhoto = async (ensureSession, target, directory, [id, x, y, resource], resources) => {
        ensureSession();
        let timestamp = resources ? await resources.timestamp(id, resource).catch(() => "") : "";
        if (!timestamp) {
            const footprint = (await positions(x - 5, y - 5, 10)).find(candidate =>
                candidate.objectId === id && (resource === undefined || String(candidate.resourceId) === resource));
            if (!footprint) throw new Error(`Orbit findet die erfasste Fotoposition ${id} nicht mehr.`);
            resource = String(footprint.resourceId ?? "");
            await deadline(viewer.openPhoto(footprint), 25000);
            timestamp = orbitTimestamp(viewer, id);
            if (!timestamp) {
                await new Promise(resolve => setTimeout(resolve, 400));
                timestamp = orbitTimestamp(viewer, id);
            }
        }
        if (target === "network-focused" && !timestamp) throw new Error(`Orbit-Zeitwert fehlt für ${id}.`);
        const url = await deadline(viewer.getPhoto(id), 30000);
        ensureSession();
        if (!url?.startsWith("data:image/jpeg;")) throw new Error("Orbit hat für die erfasste Foto-ID kein JPEG geliefert.");
        await api("image", { scope: target, id, directory, timestamp, resource },
            await (await fetch(url)).blob());
        return timestamp;
    };

    count.addEventListener("click", run(async ensureSession => {
        const target = scope.value;
        status.textContent = "Fotopositionen werden gezählt …";
        const plan = await api("plan", { scope: target });
        let completed = plan.done;
        const saveTile = async ([x, y]) => {
            ensureSession();
            let footprints;
            try {
                footprints = await positions(x, y, plan.size);
            } catch {
                await new Promise(resolve => setTimeout(resolve, 1000));
                ensureSession();
                footprints = await positions(x, y, plan.size);
            }
            ensureSession();
            const rows = footprints.map(({ resourceId, objectId, spatialPoint }) =>
                [String(resourceId ?? ""), objectId, spatialPoint.x, spatialPoint.y]);
            await api("tile", { scope: target, x, y }, JSON.stringify(rows));
            completed += 1;
            if (completed === plan.total || completed % 10 === 0) {
                status.textContent = `${completed} von ${plan.total} Kacheln geprüft.`;
            }
        };
        const resources = target === "network-focused" && plan.tiles.length ? orbitResourceLoader(viewer, crs) : null;
        try {
            for (let index = 0; index < plan.tiles.length; index += 3) {
                ensureSession();
                const tiles = plan.tiles.slice(index, index + 3);
                await resources?.open(tiles, plan.size);
                const results = await Promise.allSettled(tiles.map(saveTile));
                const failed = results.find(result => result.status === "rejected");
                if (failed) throw failed.reason;
            }
        } finally {
            await resources?.release();
        }
        const result = await api("finish", { scope: target }, "");
        status.textContent = `${result.photos} Panoramen bis 10 m. ${result.review_10_to_20m} zwischen 10 und 20 m. ` +
            `${result.axes_without_hits.length} Achsobjekte ohne Treffer.`;
    }));

    sample.addEventListener("click", run(async ensureSession => {
        const plan = await api("plan", { scope: "pilot" });
        if (!plan.total || plan.tiles.length) throw new Error("Zähle zuerst die Fotopositionen für den T12-Pilot.");
        if (typeof viewer.getPhoto !== "function") throw new Error("Dieser Orbit-Viewer bietet keinen SDK-JPEG-Abruf.");
        const { tracks } = await api("finish", { scope: "pilot" }, "");
        const selected = ["aufsteigend", "absteigend"].map(direction =>
            tracks.filter(track => track.direction === direction && track.sample.length === 10)
                .sort((a, b) => b.count - a.count)[0]);
        if (selected.some(track => !track)) {
            throw new Error("Für den Pilot fehlt ein Lauf mit mindestens zehn Panoramen in einer der beiden Richtungen.");
        }
        let completed = 0;
        let timestamps = 0;
        for (const track of selected) {
            for (const photo of track.sample) {
                const timestamp = await savePhoto(ensureSession, "pilot", track.direction, photo);
                completed += 1;
                timestamps += Number(Boolean(timestamp));
                status.textContent = `${completed} von 20 Pilotbildern gespeichert. ${timestamps} Orbit-Zeitwerte erfasst.`;
            }
        }
    }));

    const exportPackages = continuous => run(async ensureSession => {
        if (typeof viewer.getPhoto !== "function") throw new Error("Dieser Orbit-Viewer bietet keinen SDK-JPEG-Abruf.");
        const resources = orbitResourceLoader(viewer, crs);
        let paused = false;
        const pause = () => { paused = true; };
        stop.hidden = false;
        stop.addEventListener("click", pause);
        try {
            do {
                ensureSession();
                const job = await api("batch", {});
                if (!job.photos.length) {
                    status.textContent = "Alle JPEGs im Netzindex sind gespeichert.";
                    return;
                }
                let completed = 0;
                for (const photo of job.photos) {
                    if (paused) break;
                    const [, x, y] = photo;
                    ensureSession();
                    await resources.open([[x - 5, y - 5]], 10);
                    await savePhoto(ensureSession, "network-focused", job.batch, photo, resources);
                    completed += 1;
                    status.textContent = `Paket ${job.batch} · ${completed} von ${job.photos.length} ausstehenden JPEGs gespeichert.`;
                }
            } while (continuous && !paused);
            if (paused) status.textContent += " Netzexport pausiert.";
        } finally {
            stop.hidden = true;
            stop.removeEventListener("click", pause);
            await resources.release();
        }
    });
    batch.addEventListener("click", exportPackages(false));
    exportAll.addEventListener("click", exportPackages(true));

    api("plan", { scope: "pilot" }).then(() => { panel.hidden = false; }).catch(() => {});
}
