"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_fs_1 = require("node:fs");
const compiler_1 = require("../src/compiler");
const runtime_1 = require("../src/runtime");
const stdlib_1 = require("../src/stdlib");
for (const [file, expected] of [
    ['examples/fibonacci.vibe', '0\n1\n1\n2\n3\n5\n8\n13\n21\n34\n'],
    ['examples/gcd.vibe', '21\n'],
    ['examples/primes.vibe', '2\n3\n5\n7\n11\n13\n17\n19\n23\n29\n'],
])
    (0, node_test_1.test)(`example ${file}`, () => {
        let output = '';
        const program = (0, compiler_1.compile)((0, node_fs_1.readFileSync)(file, 'utf8'), file);
        node_assert_1.strict.equal((0, runtime_1.run)(program, (0, stdlib_1.standardLibrary)(text => { output += text; })), 0);
        node_assert_1.strict.equal(output, expected);
    });
