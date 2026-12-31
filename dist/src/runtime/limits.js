"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ExecutionBudget = exports.DEFAULT_EXECUTION_LIMITS = exports.MAX_CALL_DEPTH = void 0;
exports.readMellokuEnvironment = readMellokuEnvironment;
exports.executionOptionsFromEnv = executionOptionsFromEnv;
const diagnostics_1 = require("../compiler/diagnostics");
// Includes main; native functions do not consume a VIBE call frame.
exports.MAX_CALL_DEPTH = 256;
exports.DEFAULT_EXECUTION_LIMITS = Object.freeze({
    maxSteps: 5_000_000,
    maxAllocationBytes: 64 * 1024 * 1024,
    maxOutputBytes: 1024 * 1024,
});
function executionLimit(name, value) {
    if (!Number.isSafeInteger(value) || value < 0)
        throw new RangeError(name + ' must be a non-negative safe integer');
    return value;
}
/** Read a version-compatible environment alias. A defined empty value is not
 * the same as an unset value. Conflicts are errors, never silently preferred. */
function readMellokuEnvironment(env, legacyName) {
    const name = 'MELLOKU_' + legacyName.slice('VIBE_'.length);
    const legacy = env[legacyName], current = env[name];
    if (legacy !== undefined && current !== undefined && legacy !== current)
        throw new RangeError(`Conflicting environment variables ${name} and ${legacyName}`);
    if (current !== undefined)
        return { name, value: current };
    if (legacy !== undefined)
        return { name: legacyName, value: legacy };
    return undefined;
}
/** Parse CLI/portable runner limits without depending on Node in the browser host. */
function executionOptionsFromEnv(env) {
    function read(legacyName) {
        const option = readMellokuEnvironment(env, legacyName);
        if (option === undefined)
            return undefined;
        const { name, value } = option;
        if (!/^\d+$/.test(value))
            throw new RangeError(name + ' must contain decimal digits');
        return executionLimit(name, Number(value));
    }
    return {
        maxSteps: read('VIBE_MAX_STEPS'), maxAllocationBytes: read('VIBE_MAX_ALLOCATION_BYTES'),
        maxOutputBytes: read('VIBE_MAX_OUTPUT_BYTES'), timeoutMs: read('VIBE_TIMEOUT_MS'),
    };
}
/** Logical payload bytes, not a process heap limit. Native callbacks are trusted. */
class ExecutionBudget {
    steps;
    allocation;
    output;
    interruptible;
    until;
    signal;
    cancelFlag;
    constructor(options = {}) {
        this.steps = executionLimit('maxSteps', options.maxSteps ?? exports.DEFAULT_EXECUTION_LIMITS.maxSteps);
        this.allocation = executionLimit('maxAllocationBytes', options.maxAllocationBytes ?? exports.DEFAULT_EXECUTION_LIMITS.maxAllocationBytes);
        this.output = executionLimit('maxOutputBytes', options.maxOutputBytes ?? exports.DEFAULT_EXECUTION_LIMITS.maxOutputBytes);
        this.interruptible = options.signal !== undefined || options.cancelFlag !== undefined || options.timeoutMs !== undefined;
        this.signal = options.signal;
        if (options.cancelFlag !== undefined) {
            const flag = options.cancelFlag;
            if (!(flag instanceof Int32Array) || flag.length < 1 || typeof SharedArrayBuffer === 'undefined' || !(flag.buffer instanceof SharedArrayBuffer))
                throw new TypeError('cancelFlag must be a non-empty shared Int32Array');
            this.cancelFlag = flag;
        }
        if (options.timeoutMs !== undefined)
            this.until = performance.now() + executionLimit('timeoutMs', options.timeoutMs);
    }
    check(loc) {
        if (this.signal?.aborted || (this.cancelFlag && Atomics.load(this.cancelFlag, 0) !== 0))
            throw new diagnostics_1.VibeError(loc, 'Execution cancelled');
        if (this.until !== undefined && performance.now() >= this.until)
            throw new diagnostics_1.VibeError(loc, 'Execution deadline exceeded');
    }
    supportsQuietFastPath() { return !this.interruptible; }
    /** Deliberately transfer remaining exact fuel to a quiet WASM instance.
     * Any accidental subsequent host step fails closed (host remainder zero).
     * Interactive signal/cancel/deadline runs keep the original meter. */
    takeQuietFuel() {
        if (this.interruptible)
            return undefined;
        const remaining = this.steps;
        this.steps = 0;
        return remaining;
    }
    step(loc) {
        if (this.interruptible)
            this.check(loc);
        if (this.steps === 0)
            throw new diagnostics_1.VibeError(loc, 'Execution step limit exceeded');
        this.steps--;
    }
    reserve(bytes, loc) {
        if (bytes > this.allocation)
            throw new diagnostics_1.VibeError(loc, 'Execution allocation limit exceeded');
        this.allocation -= bytes;
    }
    /** Logical binary payload transferred to the host by an explicit typed
     * result API. Text and binary payload share the invocation output budget. */
    reserveBinaryOutput(bytes, loc) {
        executionLimit('binary output bytes', bytes);
        this.check(loc);
        if (bytes > this.output)
            throw new diagnostics_1.VibeError(loc, 'Execution output limit exceeded');
        this.output -= bytes;
        this.check(loc);
    }
    string(units, loc) { this.reserve(16 + 2 * units, loc); }
    concat(a, b, loc) {
        this.string(a.length + b.length, loc);
        return a + b;
    }
    /** Count UTF-8 bytes incl LF without constructing an oversized encoded buffer. */
    writeLine(value, write, loc) {
        this.check(loc);
        if (value.length + 1 > this.output)
            throw new diagnostics_1.VibeError(loc, 'Execution output limit exceeded');
        let bytes = 1;
        for (let i = 0; i < value.length; i++) {
            const c = value.charCodeAt(i);
            if (c <= 0x7f)
                bytes++;
            else if (c <= 0x7ff)
                bytes += 2;
            else if (c >= 0xd800 && c <= 0xdbff && i + 1 < value.length && value.charCodeAt(i + 1) >= 0xdc00 && value.charCodeAt(i + 1) <= 0xdfff) {
                bytes += 4;
                i++;
            }
            else
                bytes += 3;
            if (bytes > this.output)
                throw new diagnostics_1.VibeError(loc, 'Execution output limit exceeded');
        }
        this.check(loc);
        this.output -= bytes;
        write(value + '\n');
        this.check(loc);
    }
    inputAvailable(read, loc) {
        this.check(loc);
        if (!read?.hasLine)
            throw new diagnostics_1.VibeError(loc, 'Input lookahead unavailable');
        let ready;
        try {
            ready = read.hasLine();
        }
        catch (e) {
            if (e instanceof diagnostics_1.VibeError)
                throw e;
            throw new diagnostics_1.VibeError(loc, e instanceof Error ? e.message : String(e));
        }
        this.check(loc);
        if (typeof ready !== 'boolean')
            throw new diagnostics_1.VibeError(loc, 'Input lookahead returned an invalid result');
        return ready;
    }
    readText(read, loc) {
        this.check(loc);
        if (!read)
            throw new diagnostics_1.VibeError(loc, 'Input is unavailable');
        let value;
        try {
            value = read();
        }
        catch (error) {
            if (error instanceof diagnostics_1.VibeError)
                throw error;
            throw new diagnostics_1.VibeError(loc, error instanceof Error ? error.message : String(error));
        }
        this.check(loc);
        this.string(value.length, loc);
        return value;
    }
}
exports.ExecutionBudget = ExecutionBudget;
