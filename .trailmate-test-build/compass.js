export function normalizeHeading(degrees) {
    return ((degrees % 360) + 360) % 360;
}
export function compassReading(event) {
    const extended = event;
    if (Number.isFinite(extended.webkitCompassHeading)) {
        return { headingDegrees: normalizeHeading(extended.webkitCompassHeading),
            accuracyDegrees: Number.isFinite(extended.webkitCompassAccuracy) ? extended.webkitCompassAccuracy : null,
            source: "webkit-compass" };
    }
    if (event.alpha === null || !Number.isFinite(event.alpha))
        return null;
    const screenAngle = typeof screen !== "undefined" && screen.orientation ? screen.orientation.angle : 0;
    return { headingDegrees: normalizeHeading(360 - event.alpha + screenAngle), accuracyDegrees: null, source: "device-orientation" };
}
export async function requestCompassPermission() {
    if (typeof DeviceOrientationEvent === "undefined")
        return "denied";
    const permissionApi = DeviceOrientationEvent;
    if (typeof permissionApi.requestPermission !== "function")
        return "not-required";
    try {
        const result = await permissionApi.requestPermission();
        return result === "granted" ? "granted" : "denied";
    }
    catch {
        return "denied";
    }
}
