"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.elapsedGameTime = elapsedGameTime;
// Simulation time is independent from rendering and remains bounded after backgrounding.
function elapsedGameTime(elapsed, paused, speed) {
    return paused ? 0 : Math.min(Math.max(0, elapsed), 100) * speed;
}
