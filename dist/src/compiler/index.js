"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.enumType = exports.recordType = exports.recordMapType = exports.recordVectorType = exports.VibeError = void 0;
exports.isRecordVectorType = isRecordVectorType;
exports.isVectorCall = isVectorCall;
exports.isRecordMapType = isRecordMapType;
exports.isMapCall = isMapCall;
exports.isRecordType = isRecordType;
exports.isEnumType = isEnumType;
exports.displayType = displayType;
exports.parseModule = parseModule;
exports.compile = compile;
exports.compileProject = compileProject;
const check_1 = require("./check");
const signatures_1 = require("../stdlib/signatures");
const diagnostics_1 = require("./diagnostics");
var diagnostics_2 = require("./diagnostics");
Object.defineProperty(exports, "VibeError", { enumerable: true, get: function () { return diagnostics_2.VibeError; } });
const recordVectorType = (name) => `vec:${name}`;
exports.recordVectorType = recordVectorType;
function isRecordVectorType(type) { return type.startsWith("vec:"); }
function isVectorCall(name) { return name.startsWith("vec::") && /^vec::(?:new<[A-Za-z_][A-Za-z0-9_]*>|len|push|get|set|pop)$/.test(name); }
const recordMapType = (name) => `map:${name}`;
exports.recordMapType = recordMapType;
function isRecordMapType(type) { return type.startsWith("map:"); }
function isMapCall(name) { return name.startsWith("map::") && /^map::(?:new<[A-Za-z_][A-Za-z0-9_]*>|len|has|index|get|set|get_at|set_at|key_at)$/.test(name); }
const recordType = (name) => `record:${name}`;
exports.recordType = recordType;
function isRecordType(type) { return type.startsWith('record:'); }
const enumType = (name) => `enum:${name}`;
exports.enumType = enumType;
function isEnumType(type) { return type.startsWith('enum:'); }
function displayType(type) { return isRecordMapType(type) ? `map<${type.slice(4)}>` : isRecordVectorType(type) ? `vec<${type.slice(4)}>` : isRecordType(type) ? type.slice(7) : isEnumType(type) ? type.slice(5) : type; }
const keywords = new Set(['import', 'fn', 'let', 'return', 'if', 'else', 'while', 'true', 'false', 'int', 'bool', 'string', 'int_array']);
function lex(source, file) {
    const tokens = [];
    let i = 0, line = 1, column = 1;
    const advance = () => { const c = source[i++] ?? ''; if (c === '\n') {
        line++;
        column = 1;
    }
    else
        column++; return c; };
    while (i < source.length) {
        const c = source[i] ?? '';
        const loc = { file, line, column };
        if (/\s/.test(c)) {
            advance();
            continue;
        }
        if (c === '/' && source[i + 1] === '/') {
            while (i < source.length && source[i] !== '\n')
                advance();
            continue;
        }
        if (c === '"') {
            advance();
            let text = '';
            let closed = false;
            while (i < source.length) {
                const ch = advance();
                if (ch === '"') {
                    closed = true;
                    break;
                }
                if (ch === '\n' || ch === '\r')
                    throw new diagnostics_1.VibeError(loc, 'Unterminated string literal');
                if (ch === '\\') {
                    const escapes = { 'n': '\n', 'r': '\r', 't': '\t', '\\': '\\', '"': '"' };
                    const escaped = advance();
                    const decoded = escapes[escaped];
                    if (decoded === undefined)
                        throw new diagnostics_1.VibeError(loc, `Invalid string escape \\${escaped}`);
                    text += decoded;
                }
                else
                    text += ch;
            }
            if (!closed)
                throw new diagnostics_1.VibeError(loc, 'Unterminated string literal');
            for (const point of text) {
                const code = point.codePointAt(0);
                if (code >= 0xD800 && code <= 0xDFFF)
                    throw new diagnostics_1.VibeError(loc, 'Invalid Unicode scalar in string');
            }
            tokens.push({ text, loc, kind: 'string' });
            continue;
        }
        if (/[A-Za-z_]/.test(c)) {
            let text = '';
            while (i < source.length && /[A-Za-z0-9_]/.test(source[i] ?? ''))
                text += advance();
            tokens.push({ text, loc, kind: 'id' });
            continue;
        }
        if (/[0-9]/.test(c)) {
            let text = '';
            const digits = () => { while (i < source.length && /[0-9]/.test(source[i] ?? ''))
                text += advance(); };
            digits();
            let fraction = false;
            if (source[i] === '.' && /[0-9]/.test(source[i + 1] ?? '')) {
                fraction = true;
                text += advance();
                digits();
            }
            if (source[i] === 'e' || source[i] === 'E') {
                fraction = true;
                text += advance();
                if (source[i] === '+' || source[i] === '-')
                    text += advance();
                if (!/[0-9]/.test(source[i] ?? ''))
                    throw new diagnostics_1.VibeError(loc, 'Invalid f64 exponent');
                digits();
            }
            tokens.push({ text, loc, kind: fraction ? 'f64' : 'int' });
            continue;
        }
        const pair = source.slice(i, i + 2);
        if (['==', '!=', '<=', '>=', '&&', '||'].includes(pair)) {
            advance();
            advance();
            tokens.push({ text: pair, loc, kind: 'symbol' });
            continue;
        }
        if ('(){};,:.=+-*/%!<>'.includes(c)) {
            advance();
            tokens.push({ text: c, loc, kind: 'symbol' });
            continue;
        }
        throw new diagnostics_1.VibeError(loc, `Unexpected character ${JSON.stringify(c)}`);
    }
    tokens.push({ text: '<EOF>', loc: { file, line, column }, kind: 'eof' });
    return tokens;
}
class Parser {
    tokens;
    i = 0;
    constructor(tokens) {
        this.tokens = tokens;
    }
    peek(offset = 0) { return this.tokens[this.i + offset] ?? this.tokens[this.tokens.length - 1]; }
    take() { return this.tokens[this.i++]; }
    match(text) { if (this.peek().kind === 'string' || this.peek().text !== text)
        return false; this.take(); return true; }
    expect(text) { const t = this.peek(); if (!this.match(text))
        throw new diagnostics_1.VibeError(t.loc, `Expected '${text}', got '${t.text}'`); return t; }
    id() { const t = this.peek(); if (t.kind !== 'id' || keywords.has(t.text))
        throw new diagnostics_1.VibeError(t.loc, `Expected identifier, got '${t.text}'`); return this.take(); }
    parse() {
        const imports = [];
        while (this.match('import')) {
            const token = this.peek();
            if (token.kind !== 'string')
                throw new diagnostics_1.VibeError(token.loc, 'Expected import path string');
            this.take();
            if (!token.text || token.text.includes('\0'))
                throw new diagnostics_1.VibeError(token.loc, 'Invalid import path');
            this.expect(';');
            imports.push({ path: token.text, loc: token.loc });
        }
        const functions = [], records = [], enums = [];
        while (this.peek().kind !== 'eof') {
            if (this.peek().kind === 'id' && this.peek().text === 'enum') {
                const loc = this.take().loc, name = this.id().text;
                this.expect('{');
                const variants = [];
                while (!this.match('}')) {
                    const v = this.id();
                    let payload;
                    if (this.match('(')) {
                        payload = this.type();
                        this.expect(')');
                    }
                    this.expect(';');
                    variants.push({ name: v.text, payload, loc: v.loc });
                }
                enums.push({ name, variants, loc });
                continue;
            }
            if (this.peek().kind === 'id' && this.peek().text === 'struct') {
                const loc = this.take().loc, name = this.id().text;
                this.expect('{');
                const fields = [];
                while (!this.match('}')) {
                    const field = this.id();
                    this.expect(':');
                    const type = this.type();
                    this.expect(';');
                    fields.push({ name: field.text, type, loc: field.loc });
                }
                records.push({ name, fields, loc });
                continue;
            }
            const loc = this.expect('fn').loc;
            const name = this.id().text;
            this.expect('(');
            const params = [];
            if ((this.peek().kind === 'string' || this.peek().text !== ')')) {
                do {
                    const param = this.id();
                    this.expect(':');
                    params.push({ name: param.text, type: this.type(), loc: param.loc });
                } while (this.match(','));
            }
            this.expect(')');
            this.expect(':');
            const result = this.type();
            functions.push({ name, params, result, body: this.block(), loc });
        }
        return { imports, functions, ...(records.length ? { records } : {}), ...(enums.length ? { enums } : {}) };
    }
    type() {
        const t = this.peek();
        if (t.kind !== 'id')
            throw new diagnostics_1.VibeError(t.loc, `Expected type, got '${t.text}'`);
        this.take();
        if (t.text === 'int' || t.text === 'f64' || t.text === 'bool' || t.text === 'string' || t.text === 'int_array' || t.text === 'f64_array')
            return t.text;
        if (t.text === 'map' && this.match('<')) {
            const name = this.id().text;
            this.expect('>');
            return (0, exports.recordMapType)(name);
        }
        if (t.text === 'vec' && this.match('<')) {
            const name = this.id().text;
            this.expect('>');
            return (0, exports.recordVectorType)(name);
        }
        return (0, exports.recordType)(t.text);
    }
    block() { this.expect('{'); const out = []; while ((this.peek().kind === 'string' || this.peek().text !== '}') && this.peek().kind !== 'eof')
        out.push(this.stmt()); this.expect('}'); return out; }
    // A legacy call 'match(x);' remains an ordinary expression statement.
    // Only a parenthesized scrutinee followed by an arm block selects match.
    matchAhead() {
        if (this.peek().kind !== 'id' || this.peek().text !== 'match' || this.peek(1).kind !== 'symbol' || this.peek(1).text !== '(')
            return false;
        let depth = 0;
        for (let i = 1; this.peek(i).kind !== 'eof'; i++) {
            const token = this.peek(i);
            if (token.kind !== 'symbol')
                continue;
            if (token.text === '(')
                depth++;
            if (token.text === ')' && --depth === 0)
                return this.peek(i + 1).kind === 'symbol' && this.peek(i + 1).text === '{';
        }
        return false;
    }
    stmt() {
        const t = this.peek();
        if (this.match('let')) {
            const name = this.id().text;
            this.expect('=');
            const value = this.expr();
            this.expect(';');
            return { kind: 'let', name, value, loc: t.loc };
        }
        if (this.match('return')) {
            const value = this.expr();
            this.expect(';');
            return { kind: 'return', value, loc: t.loc };
        }
        if (this.matchAhead()) {
            this.take();
            this.expect('(');
            const value = this.expr();
            this.expect(')');
            this.expect('{');
            const arms = [];
            while (!this.match('}')) {
                const t = this.id();
                this.expect('.');
                const variant = this.id();
                this.expect('(');
                const binding = this.peek().kind === 'symbol' && this.peek().text === ')' ? undefined : this.id().text;
                this.expect(')');
                arms.push({ enumName: t.text, variant: variant.text, binding, body: this.block(), loc: t.loc });
            }
            return { kind: 'match', value, arms, loc: t.loc };
        }
        if (this.match('if')) {
            this.expect('(');
            const condition = this.expr();
            this.expect(')');
            const yes = this.block();
            const no = this.match('else') ? this.block() : [];
            return { kind: 'if', condition, yes, no, loc: t.loc };
        }
        if (this.match('while')) {
            this.expect('(');
            const condition = this.expr();
            this.expect(')');
            return { kind: 'while', condition, body: this.block(), loc: t.loc };
        }
        if (t.kind === 'id' && !keywords.has(t.text) && this.peek(1).text === '=') {
            const name = this.take().text;
            this.take();
            const value = this.expr();
            this.expect(';');
            return { kind: 'assign', name, value, loc: t.loc };
        }
        const value = this.expr();
        this.expect(';');
        return { kind: 'expr', value, loc: t.loc };
    }
    expr(min = 0) { let left = this.unary(); const precedence = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 }; while (this.peek().kind !== 'string' && (precedence[this.peek().text] ?? 0) > min) {
        const op = this.take();
        const right = this.expr(precedence[op.text]);
        left = { kind: 'binary', op: op.text, left, right, loc: op.loc };
    } return left; }
    unary() {
        const t = this.peek();
        if (this.match('!') || this.match('-'))
            return { kind: 'unary', op: t.text, value: this.unary(), loc: t.loc };
        let value = this.primary();
        while (this.match('.')) {
            const field = this.id();
            if (value.kind === 'var' && this.match('(')) {
                const args = [];
                if (this.peek().kind === 'string' || this.peek().text !== ')') {
                    do {
                        args.push(this.expr());
                    } while (this.match(','));
                }
                this.expect(')');
                value = { kind: 'variant', enumName: value.name, variant: field.text, args, loc: field.loc };
            }
            else
                value = { kind: 'field', target: value, name: field.text, loc: field.loc };
        }
        return value;
    }
    primary() {
        const t = this.peek();
        if (this.match('(')) {
            const e = this.expr();
            this.expect(')');
            return e;
        }
        if (t.kind === 'string') {
            this.take();
            return { kind: 'literal', value: t.text, loc: t.loc };
        }
        if (t.kind === 'f64') {
            this.take();
            const value = Number(t.text);
            if (!Number.isFinite(value))
                throw new diagnostics_1.VibeError(t.loc, 'f64 literal out of range');
            return { kind: 'literal', literalType: 'f64', value, loc: t.loc };
        }
        if (t.kind === 'int') {
            this.take();
            const value = Number(t.text);
            if (!Number.isSafeInteger(value))
                throw new diagnostics_1.VibeError(t.loc, 'Integer literal out of range');
            return { kind: 'literal', value, loc: t.loc };
        }
        if (this.match('true'))
            return { kind: 'literal', value: true, loc: t.loc };
        if (this.match('false'))
            return { kind: 'literal', value: false, loc: t.loc };
        let name = this.id().text;
        if (this.peek().text === ':' && this.peek(1).text === ':') {
            this.take();
            this.take();
            const member = this.id();
            name += '::' + member.text;
            if ((name === 'vec::new' || name === 'map::new') && this.match('<')) {
                name += '<' + this.id().text + '>';
                this.expect('>');
            }
            if (this.peek().kind !== 'symbol' || this.peek().text !== '(')
                throw new diagnostics_1.VibeError(member.loc, 'Expected a qualified function call');
        }
        if (!this.match('('))
            return { kind: 'var', name, loc: t.loc };
        const args = [];
        if ((this.peek().kind === 'string' || this.peek().text !== ')')) {
            do {
                args.push(this.expr());
            } while (this.match(','));
        }
        this.expect(')');
        return { kind: 'call', name, args, loc: t.loc };
    }
}
function parseModule(source, file = '<input>') { return new Parser(lex(source, file)).parse(); }
// The parser knows nominal names before their declaration may be imported.
// Resolve enum names once after loading the full program; legacy record
// encoding is retained to keep previous IR and WASM metadata unchanged.
function resolveEnumTypes(program) {
    const names = new Set((program.enums ?? []).map(e => e.name));
    const resolve = (t) => isRecordType(t) && names.has(displayType(t)) ? (0, exports.enumType)(displayType(t)) : t;
    for (const f of program.functions) {
        f.result = resolve(f.result);
        for (const p of f.params)
            p.type = resolve(p.type);
    }
    for (const d of program.records ?? [])
        for (const field of d.fields)
            field.type = resolve(field.type);
    for (const e of program.enums ?? [])
        for (const v of e.variants)
            if (v.payload !== undefined)
                v.payload = resolve(v.payload);
}
function compile(source, file = '<input>') { const unit = parseModule(source, file); if (unit.imports.length)
    throw new diagnostics_1.VibeError(unit.imports[0].loc, 'Imports require a project loader'); const program = { functions: unit.functions, ...(unit.records ? { records: unit.records } : {}), ...(unit.enums ? { enums: unit.enums } : {}) }; resolveEnumTypes(program); (0, check_1.check)(program, signatures_1.standardSignatures, { file, line: 1, column: 1 }); return program; }
// Resolution and reading are injected so compilation does not depend on a filesystem.
function compileProject(entry, load, resolve) {
    const visiting = new Set(), visited = new Set(), functions = [], records = [], enums = [];
    function visit(file, via) {
        if (visiting.has(file))
            throw new diagnostics_1.VibeError(via ?? { file, line: 1, column: 1 }, `Circular import '${file}'`, 'MK_IMPORT');
        if (visited.has(file))
            return;
        let source;
        try {
            source = load(file);
        }
        catch (error) {
            if (!via)
                throw error;
            throw new diagnostics_1.VibeError(via, `Cannot read import '${file}': ${error instanceof Error ? error.message : String(error)}`, 'MK_IMPORT');
        }
        visiting.add(file);
        const unit = parseModule(source, file);
        for (const dependency of unit.imports)
            visit(resolve(file, dependency.path), dependency.loc);
        functions.push(...unit.functions);
        records.push(...(unit.records ?? []));
        enums.push(...(unit.enums ?? []));
        visiting.delete(file);
        visited.add(file);
    }
    visit(entry);
    const program = { functions, ...(records.length ? { records } : {}), ...(enums.length ? { enums } : {}) };
    resolveEnumTypes(program);
    (0, check_1.check)(program, signatures_1.standardSignatures, { file: entry, line: 1, column: 1 });
    return program;
}
