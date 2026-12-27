"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.canPlace = canPlace;
// Distances and map bounds are expressed in world units; a tower occupies a circle.
function canPlace(point, route, towers, enemies) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.z) || Math.abs(point.x) > 7.15 || Math.abs(point.z) > 4.15)
        return false;
    if (Math.hypot(point.x - 7, point.z - 2) < 1.5 || Math.hypot(point.x + 7, point.z + 2) < 1.1)
        return false;
    for (let i = 0; i < route.length - 1; i++) {
        const a = route[i], b = route[i + 1], dx = b.x - a.x, dz = b.z - a.z, denom = dx * dx + dz * dz;
        const t = denom === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / denom));
        if (Math.hypot(point.x - (a.x + t * dx), point.z - (a.z + t * dz)) < 1.03)
            return false;
    }
    if (towers.some(other => Math.hypot(point.x - other.x, point.z - other.z) < 1.2))
        return false;
    if (enemies.some(other => Math.hypot(point.x - other.x, point.z - other.z) < .8))
        return false;
    return true;
}
