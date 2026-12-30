const STORAGE_KEY = "nexus-trailmate-waypoints-v1";
export function readWaypoints(storage) {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw)
        return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter(isWaypoint) : [];
    }
    catch {
        return [];
    }
}
export function saveWaypoint(storage, input) {
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `wpt-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    const waypoint = { ...input, id, createdAt: new Date().toISOString() };
    storage.setItem(STORAGE_KEY, JSON.stringify([...readWaypoints(storage), waypoint]));
    return waypoint;
}
export function deleteWaypoint(storage, id) {
    storage.setItem(STORAGE_KEY, JSON.stringify(readWaypoints(storage).filter((p) => p.id !== id)));
}
function isWaypoint(value) {
    if (!value || typeof value !== "object")
        return false;
    const p = value;
    return typeof p.id === "string" && typeof p.name === "string" && typeof p.lat === "number"
        && p.lat >= -90 && p.lat <= 90 && typeof p.lon === "number" && p.lon >= -180 && p.lon <= 180
        && typeof p.createdAt === "string";
}
