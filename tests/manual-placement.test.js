'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Item, Packer } = require('../packer.js');

function add(placed, dimensions, bin) {
    const item = new Item('manual-' + placed.length, 'Cargo', ...dimensions);
    const before = JSON.stringify(placed);
    const pose = Packer.findManualPlacement(item, placed, ...bin);
    assert.equal(JSON.stringify(placed), before, 'existing items moved');
    if (!pose) return null;
    item.setRotation(pose.rotationType);
    Object.assign(item, pose);
    placed.push(item);
    assert.equal(Packer.validatePackingResult(placed, ...bin).valid, true, 'invalid placement');
    return item;
}

test('issue #1: upright shampoo bottles use adjacent floor space instead of overflowing the origin', () => {
    const placed = [], bin = [40, 25, 30];
    const first = add(placed, [7.5, 17, 23.5], bin);
    const second = add(placed, [7.5, 17, 23.5], bin);
    assert.equal(first.y, 0);
    assert.equal(second.y, 0);
    assert.equal(second.rotationType, 0);
    assert.equal(second.x, first.x + first.rw);
});

test('manual placement fills the floor before stacking and reports a genuinely full container', () => {
    const placed = [], bin = [4, 4, 4];
    for (let i = 0; i < 8; i++) assert.equal(add(placed, [2, 2, 2], bin).y, i < 4 ? 0 : 2);
    assert.equal(add(placed, [2, 2, 2], bin), null);
    assert.equal(placed.length, 8);
});

test('manual placement tries legal rotations and rejects oversized cargo', () => {
    const placed = [], bin = [2, 6, 2];
    const item = add(placed, [6, 2, 2], bin);
    assert.deepEqual([item.rw, item.rh, item.rd], [2, 6, 2]);
    assert.equal(add([], [7, 7, 7], bin), null);
});

test('manual placement refuses unsupported upper positions', () => {
    const placed = [];
    add(placed, [1, 1, 1], [4, 8, 4]);
    assert.equal(add(placed, [4, 4, 4], [4, 8, 4]), null);
});

test('manual placement uses a floor gap below a supported overhead box', () => {
    const left = new Item('left', 'Left', 3, 2, 4);
    const right = new Item('right', 'Right', 3, 2, 4); right.x = 7;
    const overhead = new Item('overhead', 'Overhead', 10, 1, 4); overhead.y = 2;
    const item = add([left, right, overhead], [4, 2, 4], [10, 6, 4]);
    assert.deepEqual([item.x, item.y, item.z], [3, 0, 0]);
});

test('manual upper positions accept the configured 50 percent support threshold', () => {
    const base = new Item('base', 'Base', 2, 1, 4); base.x = 1;
    const item = add([base], [4, 2, 4], [4, 5, 4]);
    assert.equal(item.y, 1);
});

test('manual placement finds floor gaps whose x and z edges belong to different obstacles', () => {
    const a = new Item('a', 'A', 2, 6, 6);
    const b = new Item('b', 'B', 4, 6, 2); b.x = 2;
    const placed = [a, b];
    const item = add(placed, [4, 6, 4], [6, 6, 6]);
    assert.deepEqual([item.x, item.y, item.z], [2, 0, 2]);
});

test('fractional dimensions and irregular existing positions do not create overlap', () => {
    for (let seed = 1; seed <= 20; seed++) {
        const size = 0.1 * seed + 0.01, placed = [];
        const bin = [size * 3, size * 2, size * 2];
        for (let i = 0; i < 12; i++) assert.ok(add(placed, [size, size, size], bin));
        assert.equal(add(placed, [size, size, size], bin), null);
    }
});

test('3-axis 90-degree flips swap expected axes and remain involutions across all 6 rotations', () => {
    const item = new Item('flip', 'FlipBox', 10, 20, 30);
    for (let rot = 0; rot < 6; rot++) {
        item.setRotation(rot);
        const [rw, rh, rd] = [item.rw, item.rh, item.rd];

        const rotX = item.getFlippedRotation('x');
        assert.deepEqual(item.getRotatedDimensions(rotX), [rw, rd, rh]);
        assert.equal(Item.getFlippedRotation(rotX, 'x'), rot);

        const rotY = item.getFlippedRotation('y');
        assert.deepEqual(item.getRotatedDimensions(rotY), [rd, rh, rw]);
        assert.equal(Item.getFlippedRotation(rotY, 'y'), rot);

        const rotZ = item.getFlippedRotation('z');
        assert.deepEqual(item.getRotatedDimensions(rotZ), [rh, rw, rd]);
        assert.equal(Item.getFlippedRotation(rotZ, 'z'), rot);
    }
});

test('Item.findRotationForDimensions resolves exact rotated extents back to canonical rotationType', () => {
    const item = new Item('match', 'MatchBox', 7, 11, 19);
    for (let rot = 0; rot < 6; rot++) {
        const [rw, rh, rd] = item.getRotatedDimensions(rot);
        assert.equal(Item.findRotationForDimensions(item, rw, rh, rd), rot);
    }
});

test('manual placement respects checkStability: false and finds left/right upper gaps', () => {
    const base = new Item('base', 'Base', 2, 2, 4);
    base.x = 6;
    const floating = new Item('top', 'Top', 6, 2, 4);
    const poseStrict = Packer.findManualPlacement(floating, [base], 10, 6, 4, { checkStability: true });
    assert.deepEqual([poseStrict.x, poseStrict.y, poseStrict.z], [0, 0, 0]);

    const floorBlocker = new Item('fb', 'FB', 10, 2, 4);
    const partialSupport = new Item('ps', 'PS', 1, 1, 4);
    partialSupport.y = 2;
    const unsupported = Packer.findManualPlacement(new Item('u', 'U', 4, 2, 4), [floorBlocker, partialSupport], 10, 6, 4, { checkStability: false });
    assert.ok(unsupported !== null && unsupported.y >= 2);
});
