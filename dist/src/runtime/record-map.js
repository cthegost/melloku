"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.VibeRecordMap = exports.RECORD_MAP_ENTRY_BYTES = exports.RECORD_MAP_HEADER_BYTES = exports.MAX_RECORD_MAP_KEY_UNITS = exports.MAX_RECORD_MAP_ENTRIES = void 0;
exports.mapValue = mapValue;
const diagnostics_1 = require("../compiler/diagnostics");
// Fixed caps bound the cost of a single guest lookup even for deliberate
// same-prefix keys. No hash collision or randomized enumeration behaviour.
exports.MAX_RECORD_MAP_ENTRIES = 65_536;
exports.MAX_RECORD_MAP_KEY_UNITS = 4096;
exports.RECORD_MAP_HEADER_BYTES = 24;
exports.RECORD_MAP_ENTRY_BYTES = 64;
/** Insertion-order slots with a deterministic AVL tree over exact strings.
 * New nodes are append-only (no deletion); rotating links never moves slots.
 * A key token is the existing immutable string or WASM string handle. */
class VibeRecordMap {
    nominal;
    nodes = [];
    root = -1;
    recent = -1;
    constructor(nominal, loc, budget) {
        this.nominal = nominal;
        budget.check(loc);
        budget.reserve(exports.RECORD_MAP_HEADER_BYTES, loc);
        budget.check(loc);
    }
    validateKey(key, loc) {
        if (typeof key !== 'string' || key.length > exports.MAX_RECORD_MAP_KEY_UNITS)
            throw new diagnostics_1.VibeError(loc, `Map key must contain at most ${exports.MAX_RECORD_MAP_KEY_UNITS} UTF-16 units`);
    }
    slot(index, loc) {
        if (!Number.isSafeInteger(index) || index < 0 || index >= this.nodes.length)
            throw new diagnostics_1.VibeError(loc, `Map index ${index} out of bounds (length ${this.nodes.length})`);
        return this.nodes[index];
    }
    length(loc, budget) { budget.check(loc); return this.nodes.length; }
    index(key, loc, budget) {
        budget.check(loc);
        this.validateKey(key, loc);
        if (this.recent >= 0 && this.nodes[this.recent].key === key)
            return this.recent;
        let at = this.root;
        while (at >= 0) {
            const n = this.nodes[at];
            if (key === n.key) {
                this.recent = at;
                return at;
            }
            at = key < n.key ? n.left : n.right;
            budget.check(loc);
        }
        return -1;
    }
    get(key, loc, budget) {
        const index = this.index(key, loc, budget);
        if (index < 0)
            throw new diagnostics_1.VibeError(loc, 'Map key not found');
        return this.nodes[index].value;
    }
    getAt(index, loc, budget) { budget.check(loc); return this.slot(index, loc).value; }
    keyAt(index, loc, budget) { budget.check(loc); return this.slot(index, loc).token; }
    setAt(index, value, loc, budget) {
        budget.check(loc);
        this.slot(index, loc).value = value;
        budget.check(loc);
        return value;
    }
    height(i) { return i < 0 ? 0 : this.nodes[i].height; }
    refresh(i) { const n = this.nodes[i]; n.height = 1 + Math.max(this.height(n.left), this.height(n.right)); }
    rotateRight(a) {
        const n = this.nodes[a], b = n.left, m = this.nodes[b];
        n.left = m.right;
        m.right = a;
        this.refresh(a);
        this.refresh(b);
        return b;
    }
    rotateLeft(a) {
        const n = this.nodes[a], b = n.right, m = this.nodes[b];
        n.right = m.left;
        m.left = a;
        this.refresh(a);
        this.refresh(b);
        return b;
    }
    balance(i) {
        const n = this.nodes[i];
        this.refresh(i);
        const d = this.height(n.left) - this.height(n.right);
        if (d > 1) {
            const l = this.nodes[n.left];
            if (this.height(l.left) < this.height(l.right))
                n.left = this.rotateLeft(n.left);
            return this.rotateRight(i);
        }
        if (d < -1) {
            const r = this.nodes[n.right];
            if (this.height(r.right) < this.height(r.left))
                n.right = this.rotateRight(n.right);
            return this.rotateLeft(i);
        }
        return i;
    }
    set(key, token, value, loc, budget) {
        budget.check(loc);
        this.validateKey(key, loc);
        // Common adjacent rows: update cached stable slot directly.
        if (this.recent >= 0 && this.nodes[this.recent].key === key)
            return this.setAt(this.recent, value, loc, budget);
        this.root = this.insert(this.root, key, token, value, loc, budget);
        budget.check(loc);
        return value;
    }
    insert(at, key, token, value, loc, budget) {
        budget.check(loc);
        if (at < 0) {
            if (this.nodes.length === exports.MAX_RECORD_MAP_ENTRIES)
                throw new diagnostics_1.VibeError(loc, 'Map entry limit exceeded');
            budget.reserve(exports.RECORD_MAP_ENTRY_BYTES, loc);
            const id = this.nodes.length;
            this.nodes.push({ key, token, value, left: -1, right: -1, height: 1 });
            this.recent = id;
            return id;
        }
        const n = this.nodes[at];
        if (key === n.key) {
            n.value = value;
            this.recent = at;
            return at;
        }
        // No callbacks, allocations, or budget checks occur during the bounded
        // rotations on the return path. Failed search/reservation commits nothing.
        if (key < n.key)
            n.left = this.insert(n.left, key, token, value, loc, budget);
        else
            n.right = this.insert(n.right, key, token, value, loc, budget);
        return this.balance(at);
    }
}
exports.VibeRecordMap = VibeRecordMap;
function mapValue(map, value, loc) {
    if (!value || !value.isNominal(map.nominal))
        throw new diagnostics_1.VibeError(loc, 'Invalid map element type');
}
