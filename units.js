'use strict';

/**
 * 单位换算与格式化模块 - units.js
 * 内部规范单位固定为厘米 (cm) 与千克 (kg)，避免反复切换单位导致浮点累积误差。
 */
const Units = {
    LENGTH_UNITS: {
        cm: { label: 'cm', nameZh: '厘米 (cm)', toCm: 1, step: 0.1, sliderStep: 1, snapCm: 1, decimals: 2 },
        mm: { label: 'mm', nameZh: '毫米 (mm)', toCm: 0.1, step: 1, sliderStep: 5, snapCm: 0.5, decimals: 1 },
        m: { label: 'm', nameZh: '米 (m)', toCm: 100, step: 0.01, sliderStep: 0.01, snapCm: 1, decimals: 3 },
        in: { label: 'in', nameZh: '英寸 (in)', toCm: 2.54, step: 0.1, sliderStep: 0.5, snapCm: 1.27, decimals: 2 },
        ft: { label: 'ft', nameZh: '英尺 (ft)', toCm: 30.48, step: 0.01, sliderStep: 0.05, snapCm: 1.524, decimals: 3 }
    },
    WEIGHT_UNITS: {
        kg: { label: 'kg', nameZh: '千克 (kg)', toKg: 1, step: 0.1, decimals: 1 },
        g: { label: 'g', nameZh: '克 (g)', toKg: 0.001, step: 1, decimals: 0 },
        lb: { label: 'lb', nameZh: '磅 (lb)', toKg: 0.45359237, step: 0.1, decimals: 2 },
        oz: { label: 'oz', nameZh: '盎司 (oz)', toKg: 0.028349523125, step: 0.5, decimals: 1 }
    },

    getLengthSpec(unit) {
        return this.LENGTH_UNITS[unit] || this.LENGTH_UNITS.cm;
    },

    getWeightSpec(unit) {
        return this.WEIGHT_UNITS[unit] || this.WEIGHT_UNITS.kg;
    },

    isValidLengthUnit(unit) {
        return Object.prototype.hasOwnProperty.call(this.LENGTH_UNITS, unit);
    },

    isValidWeightUnit(unit) {
        return Object.prototype.hasOwnProperty.call(this.WEIGHT_UNITS, unit);
    },

    toDisplayLength(cm, unit = 'cm') {
        const spec = this.getLengthSpec(unit);
        if (spec.toCm === 1) return cm;
        return cm / spec.toCm;
    },

    fromDisplayLength(value, unit = 'cm') {
        const spec = this.getLengthSpec(unit);
        if (spec.toCm === 1) return value;
        return value * spec.toCm;
    },

    toDisplayWeight(kg, unit = 'kg') {
        const spec = this.getWeightSpec(unit);
        if (spec.toKg === 1) return kg;
        return kg / spec.toKg;
    },

    fromDisplayWeight(value, unit = 'kg') {
        const spec = this.getWeightSpec(unit);
        if (spec.toKg === 1) return value;
        return value * spec.toKg;
    },

    formatCleanNumber(value, decimals = 2) {
        if (!Number.isFinite(value)) return '0';
        if (Math.abs(value) < 1e-12) return '0';
        let rounded = Number(value.toFixed(decimals));
        if (rounded === 0 && value !== 0) {
            rounded = Number(value.toPrecision(2));
        }
        return String(Object.is(rounded, -0) ? 0 : rounded);
    },

    formatLength(cm, unit = 'cm', compact = true) {
        const spec = this.getLengthSpec(unit);
        const value = this.toDisplayLength(cm, unit);
        if (!compact) return value.toFixed(spec.decimals);
        return this.formatCleanNumber(value, spec.decimals);
    },

    formatWeight(kg, unit = 'kg', fixedDecimals) {
        const spec = this.getWeightSpec(unit);
        const decimals = fixedDecimals !== undefined ? fixedDecimals : spec.decimals;
        const value = this.toDisplayWeight(kg, unit);
        return `${value.toFixed(decimals)} ${spec.label}`;
    },

    formatWeightCompact(kg, unit = 'kg') {
        const spec = this.getWeightSpec(unit);
        const value = this.toDisplayWeight(kg, unit);
        return `${this.formatCleanNumber(value, Math.max(spec.decimals, 3))} ${spec.label}`;
    },

    formatVolume(volumeCm3, lengthUnit = 'cm') {
        if (lengthUnit === 'm') {
            return `${(volumeCm3 / 1e6).toFixed(3)} m³`;
        }
        if (lengthUnit === 'in') {
            return `${(volumeCm3 / 16.387064).toFixed(1)} in³`;
        }
        if (lengthUnit === 'ft') {
            return `${(volumeCm3 / 28316.846592).toFixed(2)} ft³`;
        }
        return `${(volumeCm3 / 1000).toFixed(1)} L`;
    },

    getBoundsForLength(minCm, maxCm, unit = 'cm') {
        const spec = this.getLengthSpec(unit);
        const precision = Math.max(spec.decimals, (unit === 'm' || unit === 'ft') ? 4 : 2);
        const scale = 10 ** precision;
        const min = Math.ceil((minCm / spec.toCm) * scale - 1e-9) / scale;
        const max = Math.floor((maxCm / spec.toCm) * scale + 1e-9) / scale;
        return { min, max, step: spec.step };
    },

    getBoundsForWeight(minKg, maxKg, unit = 'kg') {
        const spec = this.getWeightSpec(unit);
        const precision = Math.max(spec.decimals, 2);
        const scale = 10 ** precision;
        const min = minKg === 0 ? 0 : Math.ceil((minKg / spec.toKg) * scale - 1e-9) / scale;
        const max = Math.floor((maxKg / spec.toKg) * scale + 1e-9) / scale;
        return { min, max, step: spec.step };
    }
};

if (typeof window !== 'undefined') window.Units = Units;
if (typeof module !== 'undefined' && module.exports) module.exports = Units;
