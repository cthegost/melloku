"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.standardLibrary = standardLibrary;
const guest_args_1 = require("../runtime/guest-args");
const f64_array_1 = require("../runtime/f64-array");
const int_array_1 = require("../runtime/int-array");
const compiler_1 = require("../compiler");
const limits_1 = require("../runtime/limits");
const conversion_1 = require("../runtime/conversion");
const strings_1 = require("../runtime/strings");
function standardLibrary(write, readLine, guestArgs) {
    const argv = new guest_args_1.GuestArguments(guestArgs);
    return new Map([
        ['int_array_new', (args, loc, budget = new limits_1.ExecutionBudget()) => { if (args.length !== 1 || typeof args[0] !== 'number')
                throw new compiler_1.VibeError(loc, 'int_array_new expects one int'); return new int_array_1.VibeIntArray(args[0], loc, budget); }],
        ['int_array_length', (args, loc) => { if (args.length !== 1 || !(args[0] instanceof int_array_1.VibeIntArray))
                throw new compiler_1.VibeError(loc, 'int_array_length expects an array'); return args[0].length(); }],
        ['int_array_get', (args, loc) => { if (args.length !== 2 || !(args[0] instanceof int_array_1.VibeIntArray) || typeof args[1] !== 'number')
                throw new compiler_1.VibeError(loc, 'int_array_get expects array and int'); return args[0].get(args[1], loc); }],
        ['int_array_set', (args, loc) => { if (args.length !== 3 || !(args[0] instanceof int_array_1.VibeIntArray) || typeof args[1] !== 'number' || typeof args[2] !== 'number')
                throw new compiler_1.VibeError(loc, 'int_array_set expects array, int, int'); return args[0].set(args[1], args[2], loc); }],
        ['f64_array_new', (args, loc, budget = new limits_1.ExecutionBudget()) => { if (args.length !== 1 || typeof args[0] !== 'number')
                throw new compiler_1.VibeError(loc, 'f64_array_new expects one int'); return new f64_array_1.VibeF64Array(args[0], loc, budget); }],
        ['f64_array_length', (args, loc) => { if (args.length !== 1 || !(args[0] instanceof f64_array_1.VibeF64Array))
                throw new compiler_1.VibeError(loc, 'f64_array_length expects a f64_array'); return args[0].length(); }],
        ['f64_array_get', (args, loc) => { if (args.length !== 2 || !(args[0] instanceof f64_array_1.VibeF64Array) || typeof args[1] !== 'number')
                throw new compiler_1.VibeError(loc, 'f64_array_get expects f64_array and int'); return args[0].get(args[1], loc); }],
        ['f64_array_set', (args, loc) => { if (args.length !== 3 || !(args[0] instanceof f64_array_1.VibeF64Array) || typeof args[1] !== 'number' || typeof args[2] !== 'number')
                throw new compiler_1.VibeError(loc, 'f64_array_set expects f64_array, int, f64'); return args[0].set(args[1], args[2], loc); }],
        ['string_length', (args, loc) => { if (args.length !== 1 || typeof args[0] !== 'string')
                throw new compiler_1.VibeError(loc, 'string_length expects one string'); return (0, strings_1.stringLength)(args[0]); }],
        ['text::find', (args, loc, budget = new limits_1.ExecutionBudget()) => { if (args.length !== 2 || typeof args[0] !== 'string' || typeof args[1] !== 'string')
                throw new compiler_1.VibeError(loc, 'text::find expects two strings'); budget.check(loc); const i = (0, strings_1.stringFind)(args[0], args[1]); budget.check(loc); return i; }],
        ['string_slice', (args, loc, budget = new limits_1.ExecutionBudget()) => { if (args.length !== 3 || typeof args[0] !== 'string' || typeof args[1] !== 'number' || typeof args[2] !== 'number')
                throw new compiler_1.VibeError(loc, 'string_slice expects string, int, int'); return (0, strings_1.stringSlice)(args[0], args[1], args[2], loc, budget); }],
        ['is_int', (args, loc) => { if (args.length !== 1 || typeof args[0] !== 'string')
                throw new compiler_1.VibeError(loc, 'is_int expects one string'); return (0, conversion_1.isInteger)(args[0]); }],
        ['parse_int', (args, loc) => { if (args.length !== 1 || typeof args[0] !== 'string')
                throw new compiler_1.VibeError(loc, 'parse_int expects one string'); return (0, conversion_1.parseInteger)(args[0], loc); }],
        ['to_f64', (args, loc) => { if (args.length !== 1 || typeof args[0] !== 'number' || !Number.isSafeInteger(args[0]))
                throw new compiler_1.VibeError(loc, 'to_f64 expects one int'); return args[0] === 0 ? 0 : args[0]; }],
        ['to_int', (args, loc) => { if (args.length !== 1 || typeof args[0] !== 'number')
                throw new compiler_1.VibeError(loc, 'to_int expects one f64'); return (0, conversion_1.floatToInteger)(args[0], loc); }],
        ['sqrt', (args, loc) => { if (args.length !== 1 || typeof args[0] !== 'number')
                throw new compiler_1.VibeError(loc, 'sqrt expects one f64'); return Math.sqrt(args[0]); }],
        ['is_finite', (args, loc) => { if (args.length !== 1 || typeof args[0] !== 'number')
                throw new compiler_1.VibeError(loc, 'is_finite expects one f64'); return Number.isFinite(args[0]); }],
        ['to_string', (args, loc, budget = new limits_1.ExecutionBudget()) => { if (args.length !== 1 || (typeof args[0] !== 'number' && typeof args[0] !== 'boolean'))
                throw new compiler_1.VibeError(loc, 'to_string expects one int, f64 or bool'); const value = String(args[0]); budget.string(value.length, loc); return value; }],
        ['print', (args, loc, budget = new limits_1.ExecutionBudget()) => { if (args.length !== 1)
                throw new compiler_1.VibeError(loc, `Function 'print' expects 1 argument, got ${args.length}`); const value = args[0]; budget.writeLine(String(value), write, loc); return value; }],
        ['io::arg_count', (args, loc, budget = new limits_1.ExecutionBudget()) => { if (args.length)
                throw new compiler_1.VibeError(loc, 'io::arg_count expects no arguments'); return argv.count(loc, budget); }],
        ['io::arg', (args, loc, budget = new limits_1.ExecutionBudget()) => { if (args.length !== 1 || typeof args[0] !== 'number')
                throw new compiler_1.VibeError(loc, 'io::arg expects one int'); return argv.get(args[0], loc, budget); }],
        ['io::has_line', (args, loc, budget = new limits_1.ExecutionBudget()) => { if (args.length)
                throw new compiler_1.VibeError(loc, 'io::has_line expects no arguments'); return budget.inputAvailable(readLine, loc); }],
        ['read_line', (args, loc, budget = new limits_1.ExecutionBudget()) => { if (args.length !== 0)
                throw new compiler_1.VibeError(loc, `Function 'read_line' expects 0 arguments, got ${args.length}`); return budget.readText(readLine, loc); }],
    ]);
}
