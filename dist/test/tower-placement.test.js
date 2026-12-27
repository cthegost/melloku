"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const placement_1 = require("../examples/tower-defense/placement");
const route = [{ x: -7, z: -2 }, { x: -3, z: -2 }, { x: -3, z: 1 }, { x: 0, z: 1 }, { x: 0, z: -2 }, { x: 4, z: -2 }, { x: 4, z: 2 }, { x: 7, z: 2 }];
(0, node_test_1.test)('free placement respects road, bounds, spawn, base, enemies and existing towers', () => {
    node_assert_1.strict.equal((0, placement_1.canPlace)({ x: -5, z: 0 }, route, [], []), true);
    node_assert_1.strict.equal((0, placement_1.canPlace)({ x: 1.75, z: 3.5 }, route, [], []), true);
    node_assert_1.strict.equal((0, placement_1.canPlace)({ x: -5, z: -2 }, route, [], []), false);
    node_assert_1.strict.equal((0, placement_1.canPlace)({ x: 7.5, z: 0 }, route, [], []), false);
    node_assert_1.strict.equal((0, placement_1.canPlace)({ x: 6.5, z: 2.5 }, route, [], []), false);
    node_assert_1.strict.equal((0, placement_1.canPlace)({ x: -5, z: 0 }, route, [{ x: -4.5, z: 0 }], []), false);
    node_assert_1.strict.equal((0, placement_1.canPlace)({ x: -5, z: 0 }, route, [], [{ x: -5, z: .5 }]), false);
    node_assert_1.strict.equal((0, placement_1.canPlace)({ x: NaN, z: 0 }, route, [], []), false);
});
