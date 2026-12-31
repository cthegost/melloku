"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.callMap = callMap;
const diagnostics_1 = require("../compiler/diagnostics");
const record_1 = require("./record");
const record_map_1 = require("./record-map");
// Shared by the AST and IR runtimes (checked guest programs only).
function callMap(name, args, loc, budget) {
    if (name.startsWith('map::new<')) {
        if (args.length)
            throw new diagnostics_1.VibeError(loc, 'Invalid map constructor arguments');
        return new record_map_1.VibeRecordMap(name.slice(9, -1), loc, budget);
    }
    const m = args[0], k = args[1], v = args[2];
    if (!(m instanceof record_map_1.VibeRecordMap))
        throw new diagnostics_1.VibeError(loc, 'Invalid map access');
    if (name === 'map::len' && args.length === 1)
        return m.length(loc, budget);
    if (args.length === 2) {
        if (typeof k === 'string') {
            if (name === 'map::index')
                return m.index(k, loc, budget);
            if (name === 'map::has')
                return m.index(k, loc, budget) >= 0;
            if (name === 'map::get')
                return m.get(k, loc, budget);
        }
        if (typeof k === 'number') {
            if (name === 'map::get_at')
                return m.getAt(k, loc, budget);
            if (name === 'map::key_at')
                return m.keyAt(k, loc, budget);
        }
    }
    if (args.length === 3 && v instanceof record_1.VibeRecord) {
        if (name === 'map::set' && typeof k === 'string') {
            (0, record_map_1.mapValue)(m, v, loc);
            return m.set(k, k, v, loc, budget);
        }
        if (name === 'map::set_at' && typeof k === 'number') {
            (0, record_map_1.mapValue)(m, v, loc);
            return m.setAt(k, v, loc, budget);
        }
    }
    throw new diagnostics_1.VibeError(loc, 'Invalid map operation arguments');
}
