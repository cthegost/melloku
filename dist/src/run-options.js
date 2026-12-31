"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseRunOptions = parseRunOptions;
const guest_args_1 = require("./runtime/guest-args");
/** Only the first -- separates host flags from guest values. Nothing after
 * it is interpreted as a capability or flag, even if named --output. */
function parseRunOptions(args) {
    let input, output, guestArgs = [];
    for (let i = 0; i < args.length; i++) {
        const flag = args[i];
        if (flag === '--') {
            guestArgs = args.slice(i + 1);
            break;
        }
        if (flag !== '--input' && flag !== '--output')
            throw new Error('Invalid run option: ' + flag);
        const path = args[++i];
        if (!path || path === '--' || path === '--input' || path === '--output')
            throw new Error('Missing path for ' + flag);
        if (flag === '--input') {
            if (input !== undefined)
                throw new Error('Duplicate --input');
            input = path;
        }
        else {
            if (output !== undefined)
                throw new Error('Duplicate --output');
            output = path;
        }
    }
    return { input, output, guestArgs: (0, guest_args_1.snapshotGuestArgs)(guestArgs) };
}
