"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const projectile_1 = require("../examples/tower-defense/projectile");
const start = { x: 1, y: 2, z: 3 }, end = { x: 5, y: 1, z: -1 };
(0, node_test_1.test)('projectile follows the endpoints and its tangent tracks the arc', () => {
    const first = (0, projectile_1.projectilePath)(start, end, .4, 0), middle = (0, projectile_1.projectilePath)(start, end, .4, .5), last = (0, projectile_1.projectilePath)(start, end, .4, 1);
    node_assert_1.strict.deepEqual(first.position, start);
    node_assert_1.strict.deepEqual(last.position, end);
    node_assert_1.strict.equal(middle.position.y, 1.9);
    node_assert_1.strict.equal(middle.direction.y, -1);
    node_assert_1.strict.ok(first.direction.y > middle.direction.y);
    node_assert_1.strict.ok(last.direction.y < middle.direction.y);
    node_assert_1.strict.equal(first.direction.x, 4);
    node_assert_1.strict.equal(first.direction.z, -4);
    node_assert_1.strict.deepEqual((0, projectile_1.projectilePath)(start, end, .4, -1), first);
    node_assert_1.strict.deepEqual((0, projectile_1.projectilePath)(start, end, .4, 2), last);
});
