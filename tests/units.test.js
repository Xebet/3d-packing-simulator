'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Units = require('../units.js');

test('default cm and kg conversions are exact identities', () => {
    assert.equal(Units.toDisplayLength(29, 'cm'), 29);
    assert.equal(Units.fromDisplayLength(29, 'cm'), 29);
    assert.equal(Units.toDisplayWeight(0.65, 'kg'), 0.65);
    assert.equal(Units.fromDisplayWeight(0.65, 'kg'), 0.65);
});

test('length and weight conversions round-trip accurately across all supported units', () => {
    for (const unit of ['mm', 'cm', 'm', 'in', 'ft']) {
        const display = Units.toDisplayLength(60, unit);
        const back = Units.fromDisplayLength(display, unit);
        assert.ok(Math.abs(back - 60) < 1e-9, `Failed length round-trip for ${unit}`);
    }
    for (const unit of ['g', 'kg', 'lb', 'oz']) {
        const display = Units.toDisplayWeight(21, unit);
        const back = Units.fromDisplayWeight(display, unit);
        assert.ok(Math.abs(back - 21) < 1e-9, `Failed weight round-trip for ${unit}`);
    }
});

test('volume and weight formatting matches unit expectations', () => {
    assert.equal(Units.formatVolume(120000, 'cm'), '120.0 L');
    assert.equal(Units.formatVolume(120000, 'mm'), '120.0 L');
    assert.equal(Units.formatVolume(1000000, 'm'), '1.000 m³');
    assert.match(Units.formatVolume(16.387064, 'in'), /^1\.0 in³$/);
    assert.match(Units.formatVolume(28316.846592, 'ft'), /^1\.00 ft³$/);

    assert.equal(Units.formatWeight(0, 'kg'), '0.0 kg');
    assert.equal(Units.formatWeight(1.5, 'g'), '1500 g');
    assert.equal(Units.formatWeightCompact(0.65, 'kg'), '0.65 kg');
    assert.equal(Units.formatLength(0.01, 'm'), '0.0001');
});

test('converted input bounds always map back inside canonical limits', () => {
    for (const unit of Object.keys(Units.LENGTH_UNITS)) {
        const bounds = Units.getBoundsForLength(5, 2000, unit);
        assert.ok(Units.fromDisplayLength(bounds.min, unit) >= 5 - 1e-9);
        assert.ok(Units.fromDisplayLength(bounds.max, unit) <= 2000 + 1e-9);
    }
    for (const unit of Object.keys(Units.WEIGHT_UNITS)) {
        const bounds = Units.getBoundsForWeight(0.01, 100000, unit);
        assert.ok(Units.fromDisplayWeight(bounds.min, unit) >= 0.01 - 1e-9);
        assert.ok(Units.fromDisplayWeight(bounds.max, unit) <= 100000 + 1e-9);
    }
});
