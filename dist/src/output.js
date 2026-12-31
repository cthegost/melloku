"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OUTPUT_BUFFER_BYTES = void 0;
exports.makeBufferedOutput = makeBufferedOutput;
exports.withOutput = withOutput;
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const limits_1 = require("./runtime/limits");
exports.OUTPUT_BUFFER_BYTES = 32768;
function isMissing(e) { return e instanceof Error && 'code' in e && e.code === 'ENOENT'; }
function isExists(e) { return e instanceof Error && 'code' in e && e.code === 'EEXIST'; }
function sameFile(a, b) { return a.dev === b.dev && a.ino === b.ino; }
function missingStat(path) {
    try {
        return (0, node_fs_1.lstatSync)(path, { bigint: true });
    }
    catch (e) {
        if (isMissing(e))
            return undefined;
        throw e;
    }
}
function noOutput(path) { if (missingStat(path))
    throw new Error('Output already exists: ' + path); }
// Encode at most one bounded window at a time, never splitting a valid
// surrogate pair. Only initialized bytes are written, including partial writes.
function makeBufferedOutput(fd, check = () => { }) {
    const buffer = Buffer.allocUnsafe(exports.OUTPUT_BUFFER_BYTES), encoder = new TextEncoder();
    let used = 0;
    function flush() {
        if (!used)
            return;
        check();
        let offset = 0;
        while (offset < used) {
            const n = (0, node_fs_1.writeSync)(fd, buffer, offset, used - offset, null);
            if (n <= 0)
                throw new Error('Output write made no progress');
            offset += n;
            check();
        }
        used = 0;
    }
    function write(text) {
        for (let i = 0; i < text.length;) {
            let end = Math.min(text.length, i + exports.OUTPUT_BUFFER_BYTES);
            if (end < text.length && text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff && text.charCodeAt(end) >= 0xdc00 && text.charCodeAt(end) <= 0xdfff)
                end++;
            const part = i === 0 && end === text.length ? text : text.slice(i, end);
            const encoded = encoder.encodeInto(part, buffer.subarray(used));
            if (encoded.read === 0 && used === 0)
                throw new Error('Output encoder made no progress');
            i += encoded.read;
            used += encoded.written;
            if (encoded.read < part.length || used === buffer.length)
                flush();
        }
    }
    return { write, flush };
}
/** Host-selected, no-overwrite publication. The guest supplies text only via
 * its existing budgeted print callback. Hard-link commit requires same FS and
 * never falls back to overwrite-capable rename/copy. Destination directory is
 * trusted; concurrent creation of a final file is safe, hostile replacement
 * of ancestors by a same-user process is outside this host API's guarantees. */
function withOutput(path, options, fn) {
    if (path === undefined)
        return fn(text => process.stdout.write(text));
    const loc = { file: '<output>', line: 1, column: 1 };
    const guard = new limits_1.ExecutionBudget({ timeoutMs: options?.timeoutMs, signal: options?.signal, cancelFlag: options?.cancelFlag });
    const check = () => guard.check(loc);
    check();
    const absolute = (0, node_path_1.resolve)(path), parent = (0, node_fs_1.realpathSync)((0, node_path_1.dirname)(absolute)), target = (0, node_path_1.join)(parent, (0, node_path_1.basename)(absolute));
    const parentIdentity = (0, node_fs_1.lstatSync)(parent, { bigint: true });
    if (!parentIdentity.isDirectory())
        throw new Error('Output parent must be a directory');
    noOutput(target);
    const dir = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)(parent, '.melloku-output-')), temp = (0, node_path_1.join)(dir, 'content.tmp');
    let dirIdentity;
    let fd, fileIdentity, committed = false, failed;
    function close() { if (fd !== undefined) {
        const handle = fd;
        fd = undefined;
        (0, node_fs_1.closeSync)(handle);
    } }
    try {
        dirIdentity = (0, node_fs_1.lstatSync)(dir, { bigint: true });
        check();
        fd = (0, node_fs_1.openSync)(temp, 'wx', 0o600);
        fileIdentity = (0, node_fs_1.fstatSync)(fd, { bigint: true });
        const writer = makeBufferedOutput(fd, check);
        let active = true;
        let result;
        try {
            result = fn(text => { if (!active)
                throw new Error('Output writer closed'); writer.write(text); });
        }
        finally {
            active = false;
        }
        check();
        writer.flush();
        (0, node_fs_1.fsyncSync)(fd);
        check();
        close();
        const p = (0, node_fs_1.lstatSync)(parent, { bigint: true }), d = (0, node_fs_1.lstatSync)(dir, { bigint: true }), f = (0, node_fs_1.lstatSync)(temp, { bigint: true });
        if (!p.isDirectory() || !sameFile(p, parentIdentity) || !d.isDirectory() || !sameFile(d, dirIdentity) || !f.isFile() || !sameFile(f, fileIdentity))
            throw new Error('Output staging path changed');
        check();
        try {
            (0, node_fs_1.linkSync)(temp, target);
        }
        catch (e) {
            if (isExists(e))
                throw new Error('Output already exists: ' + target);
            throw e;
        }
        committed = true;
        return result;
    }
    catch (e) {
        failed = e;
        throw e;
    }
    finally {
        const cleanup = [];
        try {
            close();
        }
        catch (e) {
            cleanup.push(String(e));
        }
        try {
            const currentDir = missingStat(dir);
            if (currentDir) {
                if (!dirIdentity || !currentDir.isDirectory() || !sameFile(currentDir, dirIdentity))
                    throw new Error('Output staging directory changed');
                const currentFile = missingStat(temp);
                if (currentFile) {
                    if (!fileIdentity || !currentFile.isFile() || !sameFile(currentFile, fileIdentity))
                        throw new Error('Output staging file changed');
                    (0, node_fs_1.unlinkSync)(temp);
                }
                (0, node_fs_1.rmdirSync)(dir);
            }
        }
        catch (e) {
            cleanup.push(String(e));
        }
        if (cleanup.length)
            throw new Error((committed ? 'Output published, but cleanup failed' : failed ? 'Output failed: ' + String(failed) + '; cleanup failed' : 'Output cleanup failed') + ': ' + cleanup.join('; '));
    }
}
