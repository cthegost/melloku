"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readLineFromFd = readLineFromFd;
const node_fs_1 = require("node:fs");
// Read only up to the requested line, keeping interactive prompts responsive.
function readLineFromFd(fd, maxBytes = 1024 * 1024) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0)
        throw new RangeError('Invalid stdin line limit');
    const bytes = [];
    const byte = Buffer.alloc(1);
    while (true) {
        const count = (0, node_fs_1.readSync)(fd, byte, 0, 1, null);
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
