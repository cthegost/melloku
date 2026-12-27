"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const node_assert_1 = require("node:assert");
const node_fs_1 = require("node:fs");
const compiler_1 = require("../src/compiler");
const ir_1 = require("../src/ir");
const wasm_1 = require("../src/wasm");
function rules() { return (0, wasm_1.createWasmRuntime)((0, wasm_1.buildWasm)((0, ir_1.lower)((0, compiler_1.compile)((0, node_fs_1.readFileSync)('examples/tower-defense/game.vibe', 'utf8'), 'tower-defense/game.vibe'))), () => { }); }
(0, node_test_1.test)('tower defense rules cover prices, upgrades, damage, ranges and waves', () => {
    const vm = rules(), c = (n, ...a) => vm.callInt(n, a);
    node_assert_1.strict.equal(c('tower_cost', 1), 65);
    node_assert_1.strict.equal(c('upgrade_cost', 1, 1), 48);
    node_assert_1.strict.ok(c('tower_damage', 2, 1) > c('tower_damage', 1, 1));
    node_assert_1.strict.ok(c('tower_damage', 1, 3) > c('tower_damage', 1, 1));
    node_assert_1.strict.equal(c('in_range', 0, 0, 250, 0, 250), 1);
    node_assert_1.strict.equal(c('in_range', 0, 0, 251, 0, 250), 0);
    for (let wave = 1; wave <= 8; wave++) {
        node_assert_1.strict.ok(c('wave_size', wave) > 0);
        node_assert_1.strict.ok(c('enemy_health', wave, 1) > 0);
    }
    node_assert_1.strict.ok(c('enemy_health', 8, 1) > c('enemy_health', 1, 1));
});
// Asset-only checks are honest skips in the lean release when no third-party pack is present.
const optionalAssetPack = (0, node_fs_1.readdirSync)('examples/tower-defense/assets').some(name => name.endsWith('.glb'));
const modelPackSkip = optionalAssetPack ? false : 'Optional third-party GLB pack deliberately omitted from the core RC';
(0, node_test_1.test)('all supplied models contain their own images for offline play', { skip: modelPackSkip }, () => {
    const dir = 'examples/tower-defense/assets';
    const models = (0, node_fs_1.readdirSync)(dir).filter(name => name.endsWith('.glb'));
    node_assert_1.strict.ok(models.length >= 10);
    for (const name of models) {
        const file = (0, node_fs_1.readFileSync)(`${dir}/${name}`);
        node_assert_1.strict.equal(file.toString('ascii', 0, 4), 'glTF');
        const size = file.readUInt32LE(12);
        const json = JSON.parse(file.subarray(20, 20 + size).toString('utf8'));
        for (const img of json.images ?? [])
            node_assert_1.strict.ok(img.bufferView !== undefined || img.uri?.startsWith('data:'), `${name} has an external texture`);
    }
});
(0, node_test_1.test)('an affordable basic-tower strategy can survive all eight waves', () => {
    const vm = rules(), c = (n, ...a) => vm.callInt(n, a);
    const path = [[-7, -2], [-3, -2], [-3, 1], [0, 1], [0, -2], [4, -2], [4, 2], [7, 2]];
    const lengths = path.slice(1).map((p, i) => Math.hypot(p[0] - path[i][0], p[1] - path[i][1])), total = lengths.reduce((a, b) => a + b, 0);
    function point(p) { let d = p / 100; for (let i = 0; i < lengths.length; i++) {
        const len = lengths[i], a = path[i], b = path[i + 1];
        if (d <= len) {
            const t = d / len;
            return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        }
        d -= len;
    } return path[path.length - 1]; }
    const pads = [[-5, -.35], [-5, -3.65], [-1.4, -3.6], [-1.5, 2.7], [1.6, .1], [2.5, -3.65], [5.6, -.4], [5.5, 3.8]];
    const towers = [], enemies = [], shots = [];
    let gold = 220, lives = 20;
    for (let wave = 1; wave <= 8; wave++) {
        for (let pad = 0; pad < pads.length; pad++)
            if (gold >= c('tower_cost', 1) && !towers.some(t => t.pad === pad)) {
                gold -= c('tower_cost', 1);
                towers.push({ pad, level: 1, cool: 0 });
            }
        for (const t of towers)
            while (t.level < 3 && gold >= c('upgrade_cost', 1, t.level)) {
                gold -= c('upgrade_cost', 1, t.level);
                t.level++;
            }
        let remaining = c('wave_size', wave), timer = 0, tick = 0;
        for (; tick < 20000 && (remaining > 0 || enemies.length > 0); tick++) {
            for (let i = shots.length - 1; i >= 0; i--) {
                const shot = shots[i];
                if (--shot.delay <= 0) {
                    if (enemies.includes(shot.target) && shot.target.health > 0)
                        shot.target.health = c('hit_health', shot.target.health, shot.damage);
                    shots.splice(i, 1);
                }
            }
            if (remaining > 0 && --timer <= 0) {
                const kind = wave < 2 ? 1 : remaining % 7 === 0 ? 2 : remaining % 4 === 0 ? 3 : 1;
                enemies.push({ kind, health: c('enemy_health', wave, kind), progress: 0 });
                remaining--;
                timer = 36;
            }
            for (let i = enemies.length - 1; i >= 0; i--) {
                const e = enemies[i];
                e.progress += c('enemy_speed', e.kind);
                if (e.progress >= total * 100) {
                    enemies.splice(i, 1);
                    lives--;
                }
            }
            for (const t of towers) {
                if (t.cool > 0) {
                    t.cool--;
                    continue;
                }
                const [x, z] = pads[t.pad];
                let target;
                for (const e of enemies) {
                    const [ex, ez] = point(e.progress);
                    if (e.health > 0 && c('in_range', Math.round(x * 100), Math.round(z * 100), Math.round(ex * 100), Math.round(ez * 100), c('tower_range', 1, t.level)) === 1 && (!target || e.progress > target.progress))
                        target = e;
                }
                if (target) {
                    shots.push({ target, delay: 18, damage: c('tower_damage', 1, t.level) });
                    t.cool = c('tower_reload', 1);
                }
            }
            for (let i = enemies.length - 1; i >= 0; i--)
                if (enemies[i].health <= 0) {
                    gold += c('enemy_reward', enemies[i].kind);
                    enemies.splice(i, 1);
                }
            node_assert_1.strict.ok(lives > 0, `lost during wave ${wave}`);
        }
        node_assert_1.strict.ok(tick < 20000, `wave ${wave} did not end`);
        gold += 30 + wave * 5;
    }
    node_assert_1.strict.ok(lives > 0);
});
(0, node_test_1.test)('base upgrades and mine income increase predictably', () => {
    const vm = rules(), c = (n, ...args) => vm.callInt(n, args);
    node_assert_1.strict.equal(c('mine_income', 1), 8);
    node_assert_1.strict.equal(c('mine_income', 5), 40);
    node_assert_1.strict.equal(c('mine_upgrade_cost', 1), 80);
    node_assert_1.strict.equal(c('mine_upgrade_cost', 2), 160);
    node_assert_1.strict.equal(c('fortify_cost', 1), 90);
    node_assert_1.strict.equal(c('base_max_health', 1), 20);
    node_assert_1.strict.equal(c('base_max_health', 2), 25);
    node_assert_1.strict.equal(c('base_max_health', 5), 40);
});
(0, node_test_1.test)('unit walking, defender shooting and catapult animation assets are present', { skip: modelPackSkip }, () => {
    function glb(name) { const file = (0, node_fs_1.readFileSync)(`examples/tower-defense/assets/${name}.glb`); return JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString('utf8')); }
    for (const name of ['character-zombie', 'character-skeleton', 'character-ghost']) {
        node_assert_1.strict.ok(glb(name).animations?.some(clip => clip.name === 'walk'), `${name} has no walk clip`);
        node_assert_1.strict.ok(glb(name).animations?.some(clip => clip.name === 'die'), `${name} has no die clip`);
    }
    node_assert_1.strict.ok(glb('character-keeper').animations?.some(clip => clip.name === 'holding-both-shoot'));
    node_assert_1.strict.ok(glb('weapon-catapult').nodes?.some(node => node.name === 'catapult'));
    node_assert_1.strict.ok(glb('weapon-ballista').nodes?.some(node => node.name === 'arrow'));
});
