"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.projectilePath = projectilePath;
// Parabolic flight and its tangent share the same equation, so a projectile
// can orient itself along the path rather than toward its initial target.
function projectilePath(start, end, arc, t) {
    const progress = Math.max(0, Math.min(1, t));
    return {
        position: { x: start.x + (end.x - start.x) * progress, y: start.y + (end.y - start.y) * progress + 4 * arc * progress * (1 - progress), z: start.z + (end.z - start.z) * progress },
        direction: { x: end.x - start.x, y: end.y - start.y + 4 * arc * (1 - 2 * progress), z: end.z - start.z },
    };
}
