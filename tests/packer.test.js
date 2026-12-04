'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { boxesOverlap, Item, Packer } = require('../packer.js');

test('rejects invalid item and container dimensions', () => {
    assert.throws(() => new Item('bad', 'Bad', 0, 1, 1), RangeError);
    assert.throws(() => new Item('bad', 'Bad', 1, -1, 1), RangeError);
    assert.throws(() => new Packer(1, Number.NaN, 1), RangeError);
});

test('packs same-name items with different dimensions without overlap', () => {
    const items = [
        new Item('same-1', 'Same', 2, 2, 2),
        new Item('same-2', 'Same', 3, 2, 2)
    ];
    const packer = new Packer(4, 4, 2);
    packer.pack(items, { checkStability: false });

    const validation = Packer.validatePackingResult(packer.items, 4, 4, 2, false);
    assert.equal(packer.items.length, 2);
    assert.equal(validation.valid, true, JSON.stringify(validation.errors));
});

test('support index checks adjacent tolerance buckets', () => {
    const index = Packer.createSupportIndex();
    const support = new Item('support', 'Support', 1, 10.024, 1);
    index.add(support);

    assert.deepEqual(index.get(10.026).map(item => item.id), ['support']);
    assert.equal(index.get(10.2).length, 0);
});

test('gravity drop ignores projected items above the current item', () => {
    const candidate = new Item('candidate', 'Candidate', 2, 2, 2);
    candidate.y = 5;
    const above = new Item('above', 'Above', 2, 2, 2);
    above.y = 10;

    assert.equal(Packer.getGravityDropY(candidate, [above], 20, { maxLandingY: candidate.y }), 0);
});

test('boxesOverlap treats adjacent boxes as non-overlapping', () => {
    const a = { x: 0, y: 0, z: 0, w: 2, h: 2, d: 2 };
    const b = { x: 2, y: 0, z: 0, w: 2, h: 2, d: 2 };
    const c = { x: 1, y: 0, z: 0, w: 2, h: 2, d: 2 };
    assert.equal(boxesOverlap(a, b), false);
    assert.equal(boxesOverlap(a, c), true);
});

test('seeded greedy trials are deterministic', () => {
    const makeItems = () => [
        new Item('a', 'A', 9, 7, 5),
        new Item('b', 'B', 8, 6, 4),
        new Item('c', 'C', 7, 5, 3),
        new Item('d', 'D', 6, 4, 2)
    ];
    const first = new Packer(20, 20, 20).runGreedyPackTrials(makeItems(), { seed: 42 }, 20, 3);
    const second = new Packer(20, 20, 20).runGreedyPackTrials(makeItems(), { seed: 42 }, 20, 3);
    const project = result => result.items.map(item => [item.id, item.x, item.y, item.z, item.rotationType]);
    assert.deepEqual(project(first), project(second));
});

test('representative 49-item layout remains valid', () => {
    const items = [];
    for (let i = 0; i < 9; i++) items.push(new Item(`A_${i}`, 'A', 16, 8, 29));
    for (let i = 0; i < 24; i++) items.push(new Item(`B_${i}`, 'B', 13, 6, 29));
    for (let i = 0; i < 16; i++) items.push(new Item(`C_${i}`, 'C', 6, 6, 29));

    const packer = new Packer(40, 50, 60);
    packer.pack(items, { checkStability: true, supportRatio: 0.5 });
    const validation = Packer.validatePackingResult(packer.items, 40, 50, 60, true, 0.5);
    assert.equal(packer.items.length, 49);
    assert.equal(validation.valid, true, JSON.stringify(validation.errors));
});

test('layer search rejects extreme layer counts instead of recursing on the UI thread', () => {
    const packer = new Packer(10, 10, 500);
    const start = performance.now();
    assert.equal(packer.tryLayerBacktrackingPack([new Item('tiny', 'Tiny', 0.01, 0.01, 0.01)], true, 0.5), null);
    assert.deepEqual(packer.getPartitions([], 50000, 10, 10), []);
    assert.ok(performance.now() - start < 500);
});
test('layout validation rejects invalid containers, missing geometry and duplicate ids', () => {
    const a = new Item('same', 'A', 1, 1, 1), b = new Item('same', 'B', 1, 1, 1);
    b.x = 1;
    assert.equal(Packer.validatePackingResult([a], NaN, 2, 2).valid, false);
    assert.equal(Packer.validatePackingResult([null], 2, 2, 2).valid, false);
    assert.equal(Packer.validatePackingResult([a, b], 2, 2, 2).valid, false);
    assert.throws(() => new Packer(2, 2, 2).pack([a, b]));
});
test('nearly equal layer dimensions never create overlapping layers', () => {
    const input = [new Item('a', 'A', 2, 2, 2), new Item('b', 'B', 2.08, 2.08, 2.08)];
    const result = new Packer(4, 4, 4.08).tryLayerBacktrackingPack(input, false, 0.5);
    assert.equal(result, null);
});
test('time-limited greedy search accounts for every item even when stopped', () => {
    const items = Array.from({ length: 100 }, (_, i) => new Item(String(i), 'A', 1, 1, 1));
    const result = new Packer(10, 10, 10).runGreedyPackTrials(items, { timeBudgetMs: -1 }, 0, 1);
    assert.equal(result.items.length + result.unpacked.length, 100);
    assert.equal(Packer.validatePackingResult(result.items, 10, 10, 10).valid, true);
});

test('layer backtracking supports X-axis and Y-axis common dimensions directly', () => {
    const items49 = [];
    for (let i = 0; i < 9; i++) items49.push(new Item(`A_${i}`, 'A', 16, 8, 29));
    for (let i = 0; i < 24; i++) items49.push(new Item(`B_${i}`, 'B', 13, 6, 29));
    for (let i = 0; i < 16; i++) items49.push(new Item(`C_${i}`, 'C', 6, 6, 29));

    const xPacker = new Packer(60, 50, 40);
    const xResult = xPacker.tryLayerBacktrackingPack(items49, true, 0.5);
    assert.ok(xResult !== null && xResult.length === 49);
    assert.equal(Packer.validatePackingResult(xResult, 60, 50, 40, true, 0.5).valid, true);

    const flatItems = Array.from({ length: 8 }, (_, i) => new Item(`F_${i}`, 'Flat', 10, 5, 10));
    const yPacker = new Packer(20, 10, 20);
    const yResult = yPacker.tryLayerBacktrackingPack(flatItems, true, 0.5);
    assert.ok(yResult !== null && yResult.length === 8);
    assert.equal(Packer.validatePackingResult(yResult, 20, 10, 20, true, 0.5).valid, true);
});

test('49-item layered solve completes rapidly due to symmetry breaking and memoization', () => {
    const items = [];
    for (let i = 0; i < 9; i++) items.push(new Item(`A_${i}`, 'A', 16, 8, 29));
    for (let i = 0; i < 24; i++) items.push(new Item(`B_${i}`, 'B', 13, 6, 29));
    for (let i = 0; i < 16; i++) items.push(new Item(`C_${i}`, 'C', 6, 6, 29));

    const start = performance.now();
    const packer = new Packer(40, 50, 60);
    packer.pack(items, { checkStability: true, supportRatio: 0.5 });
    const elapsed = performance.now() - start;
    assert.equal(packer.items.length, 49);
    assert.ok(elapsed < 500, `Expected < 500ms, got ${elapsed.toFixed(1)}ms`);
});
