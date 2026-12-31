"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_os_1 = require("node:os");
const project_1 = require("../src/project");
const cli = (0, node_path_1.resolve)('dist/src/cli.js'), fixture = (0, node_path_1.resolve)('examples/options-frame-report');
function temp(t) { const d = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), 'melloku-project-')); t.after(() => (0, node_fs_1.rmSync)(d, { recursive: true, force: true })); return d; }
function call(args, cwd, env = {}) {
    const clean = { ...process.env };
    for (const k of Object.keys(clean))
        if (/^(VIBE|MELLOKU)_/.test(k))
            delete clean[k];
    const r = (0, node_child_process_1.spawnSync)(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', timeout: 15000, input: 'wrong ambient input\n', env: { ...clean, ...env } });
    node_assert_1.strict.ifError(r.error);
    node_assert_1.strict.equal(r.signal, null);
    return r;
}
function put(p, s) { (0, node_fs_1.mkdirSync)((0, node_path_1.dirname)(p), { recursive: true }); (0, node_fs_1.writeFileSync)(p, s); }
const main = 'fn main():int{return 0;}';
const single = { schemaVersion: 1, entry: 'main.mku', modules: ['main.mku'], tests: [{ name: 'zero', stdout: '', result: 0 }] };
function setup(d, source = main, m = single) { put((0, node_path_1.join)(d, 'main.mku'), source); const p = (0, node_path_1.join)(d, 'melloku.json'); put(p, JSON.stringify(m)); return p; }
function tree(root, dir = root) {
    const out = {};
    for (const entry of (0, node_fs_1.readdirSync)(dir, { withFileTypes: true })) {
        const p = (0, node_path_1.join)(dir, entry.name);
        if (entry.isDirectory())
            Object.assign(out, tree(root, p));
        else
            out[(0, node_path_1.relative)(root, p)] = (0, node_fs_1.readFileSync)(p).toString('base64');
    }
    return out;
}
(0, node_test_1.test)('real two-module frame report checks and runs both backends from unrelated working directory without stdin', t => {
    const dir = temp(t), p = (0, node_path_1.join)(fixture, 'melloku.json');
    const check = call(['project', 'check', p], dir);
    node_assert_1.strict.equal(check.status, 0, check.stderr);
    node_assert_1.strict.match(check.stdout, /2 source module/);
    const run = call(['project', 'test', p], dir);
    node_assert_1.strict.equal(run.status, 0, run.stderr);
    node_assert_1.strict.equal(run.stdout, 'PASS empty (AST + WASM)\nPASS filtered-unicode (AST + WASM)\n2 case(s) passed\n');
    node_assert_1.strict.deepEqual((0, node_fs_1.readdirSync)(dir), []);
});
(0, node_test_1.test)('new project package is byte-exact across roots, manifest module ordering and ambient build flags; runner accepts host capabilities', t => {
    const d = temp(t), artifacts = [];
    for (const [i, n] of ['first', 'different project root'].entries()) {
        const root = (0, node_path_1.join)(d, n);
        (0, node_fs_1.cpSync)(fixture, root, { recursive: true });
        const p = (0, node_path_1.join)(root, 'melloku.json'), m = JSON.parse((0, node_fs_1.readFileSync)(p, 'utf8'));
        if (i) {
            m.modules.reverse();
            put(p, JSON.stringify(m));
        }
        const out = (0, node_path_1.join)(d, 'out' + i), r = call(['project', 'build', p, out], d, i ? { MELLOKU_WASM_METER: 'inline', VIBE_WASM_ARITHMETIC: 'host' } : {});
        node_assert_1.strict.equal(r.status, 0, r.stderr);
        artifacts.push(out);
        const meta = JSON.parse((0, node_fs_1.readFileSync)((0, node_path_1.join)(out, 'program.json'), 'utf8'));
        node_assert_1.strict.ok(meta.locations.every((l) => m.modules.includes(l.file)));
        const written = (0, node_path_1.join)(d, 'report' + i);
        const runner = (0, node_child_process_1.spawnSync)(process.execPath, [(0, node_path_1.join)(out, 'run.cjs'), '--input', (0, node_path_1.join)(root, 'frames.tsv'), '--output', written, '--', '20', '🎥 тест'], { cwd: d, encoding: 'utf8' });
        node_assert_1.strict.equal(runner.status, 0, runner.stderr);
        node_assert_1.strict.equal((0, node_fs_1.readFileSync)(written, 'utf8'), (0, node_fs_1.readFileSync)((0, node_path_1.join)(fixture, 'expected.txt'), 'utf8'));
        const old = tree(out), again = call(['project', 'build', p, out], d);
        node_assert_1.strict.equal(again.status, 1);
        node_assert_1.strict.deepEqual(tree(out), old);
    }
    node_assert_1.strict.deepEqual(tree(artifacts[0]), tree(artifacts[1]));
});
(0, node_test_1.test)('paths resolve as source IDs, import once across a diamond, use mixed extensions, no upward escape or ambient discovery', t => {
    const d = temp(t), m = { ...single, entry: 'src/main.mku', modules: ['src/main.mku', 'lib/a.mku', 'lib/b.vibe', 'lib/shared.vibe'] };
    put((0, node_path_1.join)(d, 'src/main.mku'), 'import "../lib/a.mku";import "../lib/b.vibe";fn main():int{return a()+b()-4;}');
    for (const n of ['a', 'b'])
        put((0, node_path_1.join)(d, 'lib/' + n + (n === 'a' ? '.mku' : '.vibe')), 'import "./shared.vibe";fn ' + n + '():int{return shared();}');
    put((0, node_path_1.join)(d, 'lib/shared.vibe'), 'fn shared():int{return 2;}');
    const p = (0, node_path_1.join)(d, 'project.json');
    put(p, JSON.stringify(m));
    node_assert_1.strict.equal(call(['project', 'test', p], d).status, 0);
    put((0, node_path_1.join)(d, 'private.mku'), 'this is not valid source');
    for (const imp of ['../private.mku', '../../x.mku', '/tmp/x.mku', 'C:/x.mku']) {
        put((0, node_path_1.join)(d, 'src/main.mku'), 'import "' + imp + '";fn main():int{return 0;}');
        node_assert_1.strict.throws(() => (0, project_1.loadProject)(p), /Undeclared|project-relative|Invalid project import/);
    }
    put((0, node_path_1.join)(d, 'src/main.mku'), main);
    node_assert_1.strict.throws(() => (0, project_1.loadProject)(p), /Unreachable/);
});
(0, node_test_1.test)('manifest schema fails closed, declares no guest file capabilities, enforces module and test limits', t => {
    const d = temp(t);
    const invalid = [null, { ...single, schemaVersion: 2 }, { ...single, step: 'shell' }, { ...single, modules: [] }, { ...single, modules: ['main.mku', 'MAIN.mku'] },
        { ...single, modules: Array(65).fill('main.mku') }, { ...single, tests: [] }, { ...single, tests: Array(33).fill(single.tests[0]) },
        { ...single, tests: [single.tests[0], single.tests[0]] }, { ...single, tests: [{ ...single.tests[0], input: 'file' }] },
        { ...single, tests: [{ ...single.tests[0], lines: ['a\nb'] }] }, { ...single, tests: [{ ...single.tests[0], args: Array(129).fill('') }] },
        ...['../x.mku', './main.mku', 'C:/x.mku', 'main.js', 'con.mku', '/a.mku', 'a//b.mku', 'a\\b.mku'].map(entry => ({ ...single, entry, modules: [entry] }))];
    for (const m of invalid) {
        const p = setup(d, main, m);
        node_assert_1.strict.throws(() => (0, project_1.loadProject)(p));
    }
});
(0, node_test_1.test)('regular UTF-8 bounded source reads: exact per-file limit, excess total, malformed bytes and oversize manifest', t => {
    const d = temp(t), p = setup(d);
    put((0, node_path_1.join)(d, 'main.mku'), main.padEnd(1024 * 1024));
    node_assert_1.strict.equal((0, project_1.loadProject)(p).sources, 1);
    put((0, node_path_1.join)(d, 'main.mku'), main.padEnd(1024 * 1024 + 1));
    node_assert_1.strict.throws(() => (0, project_1.loadProject)(p), /limit/);
    put((0, node_path_1.join)(d, 'main.mku'), Buffer.from([255]));
    node_assert_1.strict.throws(() => (0, project_1.loadProject)(p), /encoded|encoding/i);
    const files = ['main.mku', 'a.mku', 'b.mku', 'c.mku', 'd.mku'];
    put(p, JSON.stringify({ ...single, modules: files }));
    put((0, node_path_1.join)(d, 'main.mku'), (files.slice(1).map(x => 'import "' + x + '";').join('') + main).padEnd(1024 * 1024));
    for (const n of files.slice(1))
        put((0, node_path_1.join)(d, n), ('fn ' + (0, node_path_1.basename)(n, '.mku') + '():int{return 1;}').padEnd(1024 * 1024));
    node_assert_1.strict.throws(() => (0, project_1.loadProject)(p), /limit/);
    put(p, ' '.repeat(128 * 1024 + 1));
    node_assert_1.strict.throws(() => (0, project_1.loadProject)(p), /limit/);
});
(0, node_test_1.test)('manifest and module symlinks (including intermediate directory) are refused', t => {
    const d = temp(t), p = setup(d), link = (0, node_path_1.join)(d, 'link.json');
    try {
        (0, node_fs_1.symlinkSync)(p, link);
    }
    catch (e) {
        if (process.platform === 'win32') {
            t.skip('symlink permission unavailable');
            return;
        }
        throw e;
    }
    node_assert_1.strict.throws(() => (0, project_1.loadProject)(link), /Symlink/);
    (0, node_fs_1.mkdirSync)((0, node_path_1.join)(d, 'other'));
    put((0, node_path_1.join)(d, 'other/a.mku'), main);
    for (const id of ['alias.mku', 'aliasdir/a.mku']) {
        if (id === 'alias.mku')
            (0, node_fs_1.symlinkSync)((0, node_path_1.join)(d, 'other/a.mku'), (0, node_path_1.join)(d, id));
        else
            (0, node_fs_1.symlinkSync)((0, node_path_1.join)(d, 'other'), (0, node_path_1.join)(d, 'aliasdir'), 'dir');
        put(p, JSON.stringify({ ...single, entry: id, modules: [id] }));
        node_assert_1.strict.throws(() => (0, project_1.loadProject)(p), /Symlink/);
    }
});
(0, node_test_1.test)('case comparisons check complete stdout, return values, exact argument/line isolation and strict resource limits', t => {
    const d = temp(t), p = setup(d, 'fn main():int{while(io::has_line()){print(read_line());}return io::arg_count();}', {
        ...single, tests: [{ name: 'one', lines: ['😀', ''], args: ['--output', 'not-a-file'], stdout: '😀\n\n', result: 2 }, single.tests[0]]
    });
    const run = () => call(['project', 'test', p], d);
    node_assert_1.strict.equal(run().status, 0);
    node_assert_1.strict.equal((0, node_fs_1.existsSync)((0, node_path_1.join)(d, 'not-a-file')), false);
    for (const [stdout, result, expected] of [['😀\n', 2, /stdout mismatch/], ['😀\n\nx', 2, /ended/], ['😀\n\n', 1, /expected main result/]]) {
        const m = JSON.parse((0, node_fs_1.readFileSync)(p, 'utf8'));
        m.tests[0].stdout = stdout;
        m.tests[0].result = result;
        put(p, JSON.stringify(m));
        const r = run();
        node_assert_1.strict.equal(r.status, 1);
        node_assert_1.strict.match(r.stderr, expected);
        node_assert_1.strict.match(r.stderr, /one \[AST\]/);
    }
    setup(d, 'fn main():int{while(true){}return 0;}');
    const limit = call(['project', 'test', p], d, { MELLOKU_MAX_STEPS: '5' });
    node_assert_1.strict.equal(limit.status, 1);
    node_assert_1.strict.match(limit.stderr, /step limit/);
});
(0, node_test_1.test)('check never runs the app; failed builds do not touch output; invalid CLI shape is usage failure', t => {
    const d = temp(t), p = setup(d, 'fn main():int{return 1/0;}');
    node_assert_1.strict.equal(call(['project', 'check', p], d).status, 0);
    const trap = call(['project', 'test', p], d);
    node_assert_1.strict.equal(trap.status, 1);
    node_assert_1.strict.match(trap.stderr, /Division by zero/);
    put((0, node_path_1.join)(d, 'main.mku'), 'fn main():int{return missing();}');
    const out = (0, node_path_1.join)(d, 'new');
    node_assert_1.strict.equal(call(['project', 'build', p, out], d).status, 1);
    node_assert_1.strict.equal((0, node_fs_1.existsSync)(out), false);
    for (const args of [['test'], ['no', p], ['build', p], ['check', p, 'extra']])
        node_assert_1.strict.equal(call(['project', ...args], d).status, 2);
});
