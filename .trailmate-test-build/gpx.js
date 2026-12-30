function descendants(root, localName) {
    return Array.from(root.querySelectorAll("*")).filter((element) => element.localName.toLowerCase() === localName.toLowerCase());
}
function firstDescendant(root, localName) {
    return descendants(root, localName)[0];
}
function coordinate(el, attr, min, max) {
    const raw = el.getAttribute(attr);
    if (raw === null || raw.trim() === "")
        throw new Error(`Coordenada GPX ausente: ${attr}.`);
    const value = Number(raw);
    if (!Number.isFinite(value) || value < min || value > max)
        throw new Error(`Coordenada GPX inválida: ${attr}.`);
    return value;
}
function optionalNumber(parent, localName) {
    const raw = firstDescendant(parent, localName)?.textContent?.trim();
    if (!raw)
        return undefined;
    const value = Number(raw);
    return Number.isFinite(value) ? value : undefined;
}
function parsePoint(el) {
    const point = { lat: coordinate(el, "lat", -90, 90), lon: coordinate(el, "lon", -180, 180) };
    const ele = optionalNumber(el, "ele"), time = firstDescendant(el, "time")?.textContent?.trim();
    if (ele !== undefined)
        point.elevationM = ele;
    if (time && Number.isFinite(Date.parse(time)))
        point.time = new Date(time).toISOString();
    return point;
}
export function parseGpx(xml) {
    if (typeof DOMParser === "undefined")
        throw new Error("Importação GPX disponível apenas no navegador.");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (descendants(doc, "parsererror").length)
        throw new Error("O arquivo não contém XML GPX válido.");
    if (doc.documentElement.localName.toLowerCase() !== "gpx")
        throw new Error("O documento não é um arquivo GPX.");
    const all = Array.from(doc.querySelectorAll("*"));
    const points = all.filter((el) => ["trkpt", "rtept"].includes(el.localName.toLowerCase())).map(parsePoint);
    const waypoints = all.filter((el) => el.localName.toLowerCase() === "wpt").map((el, i) => {
        const p = parsePoint(el), children = descendants(el, "name");
        return { ...p, id: `gpx-${i}-${p.lat.toFixed(6)}-${p.lon.toFixed(6)}`,
            name: children[0]?.textContent?.trim() || `Ponto ${i + 1}`,
            description: firstDescendant(el, "desc")?.textContent?.trim() || undefined,
            category: firstDescendant(el, "type")?.textContent?.trim() || undefined,
            createdAt: p.time ?? new Date(0).toISOString() };
    });
    const name = firstDescendant(doc, "metadata") ? firstDescendant(firstDescendant(doc, "metadata"), "name")?.textContent?.trim()
        : firstDescendant(doc, "name")?.textContent?.trim();
    if (!points.length && !waypoints.length)
        throw new Error("O GPX não contém trilhas, rotas ou pontos.");
    return { name: name || "Trilha importada", points, waypoints };
}
function escapeXml(value) {
    return value.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]);
}
export function createGpx(name, points, waypoints = []) {
    const validatePoint = (point) => {
        if (!Number.isFinite(point.lat) || point.lat < -90 || point.lat > 90
            || !Number.isFinite(point.lon) || point.lon < -180 || point.lon > 180) {
            throw new Error("Não é possível exportar um GPX com coordenadas inválidas.");
        }
    };
    points.forEach(validatePoint);
    waypoints.forEach(validatePoint);
    const safeName = escapeXml(name.trim() || "Trilha NEXUS");
    const trackXml = points.map((p) => {
        const ele = Number.isFinite(p.elevationM) ? `<ele>${p.elevationM}</ele>` : "";
        const time = p.time && Number.isFinite(Date.parse(p.time)) ? `<time>${escapeXml(new Date(p.time).toISOString())}</time>` : "";
        return `<trkpt lat="${p.lat}" lon="${p.lon}">${ele}${time}</trkpt>`;
    }).join("");
    const waypointXml = waypoints.map((p) => {
        const ele = Number.isFinite(p.elevationM) ? `<ele>${p.elevationM}</ele>` : "";
        const desc = p.description ? `<desc>${escapeXml(p.description)}</desc>` : "";
        return `<wpt lat="${p.lat}" lon="${p.lon}">${ele}<name>${escapeXml(p.name)}</name>${desc}</wpt>`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="NEXUS GPS AI" xmlns="http://www.topografix.com/GPX/1/1"><metadata><name>${safeName}</name></metadata>${waypointXml}<trk><name>${safeName}</name><trkseg>${trackXml}</trkseg></trk></gpx>`;
}
