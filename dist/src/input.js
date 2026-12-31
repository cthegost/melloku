"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readLineFromFd = readLineFromFd;
exports.makeLineReader = makeLineReader;
exports.withLineInput = withLineInput;
const node_fs_1 = require("node:fs");
// Read only up to the requested line, keeping interactive prompts responsive.
function readLineFromFd(fd, maxBytes = 1024 * 1024) {
    return readInteractiveLine(fd, maxBytes);
}
function readInteractiveLine(fd, maxBytes, first) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0)
        throw new RangeError('Invalid stdin line limit');
    const bytes = [];
    const byte = Buffer.alloc(1);
    while (true) {
        let count;
        if (first === undefined)
            count = (0, node_fs_1.readSync)(fd, byte, 0, 1, null);
        else {
            count = first < 0 ? 0 : 1;
            byte[0] = first;
            first = undefined;
        }
        if (count === 0) {
            if (bytes.length === 0)
                throw new Error('End of input');
            break;
        }
        if (byte[0] === 10) {
            if (bytes[bytes.length - 1] === 13)
                bytes.pop();
            break;
        }
        if (bytes.length >= maxBytes)
            throw new Error('Input line byte limit exceeded');
        bytes.push(byte[0]);
    }
    try {
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(bytes));
    }
    catch {
        throw new Error('Invalid UTF-8 input');
    }
}
// A stateful reader owns its buffer, not the descriptor. Interactive stdin must
// not consume bytes belonging to the next shell command; explicit input files
// are private to the runner and can be prefetched in bounded blocks.
function makeLineReader(fd, chunkSize = 1, maxBytes = 1024 * 1024) {
    if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > 65536)
        throw new RangeError('Invalid input chunk size');
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > 1024 * 1024)
        throw new RangeError('Invalid input line limit');
    const buffer = Buffer.allocUnsafe(chunkSize);
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    let pos = 0, used = 0, ended = false;
    function available() {
        if (pos < used)
            return true;
        if (ended)
            return false;
        used = (0, node_fs_1.readSync)(fd, buffer, 0, buffer.length, null);
        pos = 0;
        if (used === 0)
            ended = true;
        return used !== 0;
    }
    function decode(data, terminated) {
        const n = data.length;
        try {
            return decoder.decode(terminated && n > 0 && data[n - 1] === 13 ? data.subarray(0, n - 1) : data);
        }
        catch {
            throw new Error('Invalid UTF-8 input');
        }
    }
    function read() {
        let parts, bytes = 0;
        while (available()) {
            const window = buffer.subarray(pos, used), lf = window.indexOf(10);
            const n = lf < 0 ? window.length : lf;
            if (n > maxBytes - bytes)
                throw new Error('Input line byte limit exceeded');
            pos += n + (lf < 0 ? 0 : 1);
            if (!parts && lf >= 0)
                return decode(window.subarray(0, n), true);
            if (!parts || bytes + n > parts.length) {
                const capacity = Math.min(maxBytes, Math.max(bytes + n, 128, parts ? parts.length * 2 : 0));
                const grown = Buffer.allocUnsafe(capacity);
                if (parts)
                    parts.copy(grown, 0, 0, bytes);
                parts = grown;
            }
            window.copy(parts, bytes, 0, n);
            bytes += n;
            if (lf >= 0)
                return decode(parts.subarray(0, bytes), true);
        }
        if (!parts)
            throw new Error('End of input');
        return decode(parts.subarray(0, bytes), false);
    }
    return Object.assign(read, { hasLine: available });
}
// No guest file-open primitive. Only a host-supplied path grants one read
// capability. A regular file can be streamed; its whole size is never allocated.
function withLineInput(path, fn) {
    if (path === undefined) {
        const first = Buffer.alloc(1);
        let peek;
        function hasLine() { if (peek === undefined)
            peek = (0, node_fs_1.readSync)(0, first, 0, 1, null) ? first[0] : -1; return peek >= 0; }
        return fn(Object.assign(() => { const b = peek; peek = undefined; return readInteractiveLine(0, 1024 * 1024, b); }, { hasLine }));
    }
    const fd = (0, node_fs_1.openSync)(path, node_fs_1.constants.O_RDONLY | (node_fs_1.constants.O_NONBLOCK ?? 0));
    try {
        if (!(0, node_fs_1.fstatSync)(fd).isFile())
            throw new Error('Input path must be a regular file');
        return fn(makeLineReader(fd, 32768));
    }
    finally {
        (0, node_fs_1.closeSync)(fd);
    }
}
