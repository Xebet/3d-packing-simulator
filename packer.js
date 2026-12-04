/**
 * 3D装箱模拟器算法核心模块 - packer.js (v2.3 极致优化版)
 * 
 * 升级为：多起点局部搜索最佳适配算法 (Multi-Start Best-Fit Scoring Heuristic)
 * 1. 空间接触面积计算 (Contact Area Maximization)：使箱子自动紧贴容器边角或其他箱子，消除局部空洞。
 * 2. 词典式高度-深度评分模型 (Lexicographical Height-Depth Scoring)：强力压低重心，保证每层平整度，防止不规则凸起。
 * 3. 自适应多策略混合搜索 (Multi-Start Meta-Heuristic)：使用 5 种基础排序策略与 30 次随机打乱，配合不同的轴向压缩权重，秒级内搜索全局最优解。
 */

// 核心常量定义
const EPS_OVERLAP = 0.001;      // 碰撞检测容差
const EPS_CONTACT = 0.01;       // 接触面积计算容差
const EPS_STABILITY = 0.05;     // 稳定性检查容差
const EPS_DIMENSION = 0.001;      // 公共维度检测容差
const DEFAULT_SUPPORT_RATIO = 0.5;  // 默认最低支撑率

// 碰撞检测辅助函数：检查两个三维立方体是否在空间上重叠 (支持旋转后的 rw/rh/rd 尺寸)
function boxesOverlap(a, b, eps = EPS_OVERLAP) {
    const aw = a.rw !== undefined ? a.rw : a.w;
    const ah = a.rh !== undefined ? a.rh : a.h;
    const ad = a.rd !== undefined ? a.rd : a.d;
    const bw = b.rw !== undefined ? b.rw : b.w;
    const bh = b.rh !== undefined ? b.rh : b.h;
    const bd = b.rd !== undefined ? b.rd : b.d;
    return (
        a.x < b.x + bw - eps && a.x + aw > b.x + eps &&
        a.y < b.y + bh - eps && a.y + ah > b.y + eps &&
        a.z < b.z + bd - eps && a.z + ad > b.z + eps
    );
}

// 物品类定义
class Item {
    constructor(id, name, w, h, d, color = '#3b82f6', weight = 0) {
        const dimensions = { w, h, d };
        for (const [axis, value] of Object.entries(dimensions)) {
            if (!Number.isFinite(value) || value <= 0) {
                throw new RangeError(`Item ${axis} must be a finite number greater than 0, got ${value}`);
            }
        }
        if (!Number.isFinite(weight) || weight < 0) {
            throw new RangeError(`Item weight must be a finite non-negative number, got ${weight}`);
        }

        this.id = id;          // 唯一标识符
        this.name = name;      // 名称
        this.w = w;            // 原始宽度
        this.h = h;            // 原始高度
        this.d = d;            // 原始深度
        this.color = color;    // 渲染颜色
        this.weight = weight;  // 重量
        
        // 放置坐标 (以容器左下后角为原点)
        this.x = 0;
        this.y = 0;
        this.z = 0;
        
        // 旋转后的尺寸 (默认不旋转)
        this.rw = w;
        this.rh = h;
        this.rd = d;
        this.rotationType = 0; // 0 到 5 种旋转状态
    }

    // 3轴90度翻转状态映射表 (X: 前后翻 rh<->rd, Y: 水平转 rw<->rd, Z: 左右翻 rw<->rh)
    static FLIP_MAP = {
        x: [1, 0, 3, 2, 5, 4],
        y: [5, 3, 4, 1, 2, 0],
        z: [2, 4, 0, 5, 1, 3]
    };

    // 获取某个旋转状态沿指定世界轴翻转90度后的新朝向索引
    static getFlippedRotation(rotationType, axis) {
        const table = Item.FLIP_MAP[axis];
        if (!table) throw new RangeError(`Unsupported flip axis: ${axis}`);
        const idx = Number.isInteger(rotationType) && rotationType >= 0 && rotationType <= 5 ? rotationType : 0;
        return table[idx];
    }

    // 根据目标外包尺寸匹配最接近的标准朝向索引 (0..5)
    static findRotationForDimensions(item, targetRw, targetRh, targetRd, eps = 0.01) {
        let bestRot = item.rotationType;
        let bestDiff = Infinity;
        for (let rType = 0; rType < 6; rType++) {
            const [rw, rh, rd] = item.getRotatedDimensions(rType);
            const diff = Math.abs(rw - targetRw) + Math.abs(rh - targetRh) + Math.abs(rd - targetRd);
            if (Math.abs(rw - targetRw) <= eps && Math.abs(rh - targetRh) <= eps && Math.abs(rd - targetRd) <= eps) {
                if (diff < bestDiff) {
                    bestDiff = diff;
                    bestRot = rType;
                }
            }
        }
        return bestRot;
    }

    // 获取某个旋转状态下的尺寸
    getRotatedDimensions(rotationType) {
        // 6种旋转朝向定义：
        // 0: [W, H, D] - 原始状态
        // 1: [W, D, H]
        // 2: [H, W, D]
        // 3: [H, D, W]
        // 4: [D, W, H]
        // 5: [D, H, W]
        switch (rotationType) {
            case 0: return [this.w, this.h, this.d];
            case 1: return [this.w, this.d, this.h];
            case 2: return [this.h, this.w, this.d];
            case 3: return [this.h, this.d, this.w];
            case 4: return [this.d, this.w, this.h];
            case 5: return [this.d, this.h, this.w];
            default: return [this.w, this.h, this.d];
        }
    }

    getFlippedRotation(axis) {
        return Item.getFlippedRotation(this.rotationType, axis);
    }

    // 设置旋转状态
    setRotation(rotationType) {
        const [rw, rh, rd] = this.getRotatedDimensions(rotationType);
        this.rw = rw;
        this.rh = rh;
        this.rd = rd;
        this.rotationType = rotationType;
    }
}

// 装箱核心类
class Packer {
    static DEFAULT_SCORE_WEIGHTS = {
        packedCount: 10000000,
        packedVolume: 10,
        maxHeightPenalty: 100,
        contactArea: 0.1,
        w_y: 100000
    };

    // 3D 碰撞检测辅助方法：检查指定空间位置及尺寸是否与任何已放置物体冲突（无临时对象分配，高性能）
    static checkCollision(px, py, pz, rw, rh, rd, placed, eps = EPS_OVERLAP) {
        for (let i = 0; i < placed.length; i++) {
            const p = placed[i];
            if (px < p.x + p.rw - eps && px + rw > p.x + eps &&
                py < p.y + p.rh - eps && py + rh > p.y + eps &&
                pz < p.z + p.rd - eps && pz + rd > p.z + eps) {
                return true;
            }
        }
        return false;
    }

    // 2D 碰撞检测辅助方法：无临时对象分配，高性能
    static checkCollision2D(px, py, rw, rh, placedList, eps = EPS_OVERLAP) {
        for (let i = 0; i < placedList.length; i++) {
            const p = placedList[i];
            if (px < p.x + p.w - eps && px + rw > p.x + eps &&
                py < p.y + p.h - eps && py + rh > p.y + eps) {
                return true;
            }
        }
        return false;
    }

    // Mulberry32 确定性随机数发生器
    static mulberry32(seed) {
        return function() {
            let t = seed += 0x6D2B79F5;
            t = Math.imul(t ^ (t >>> 15), t | 1);
            t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
    }

    // 获取物品独特的非对称三维方向，避免重复计算 (支持缓存优化)
    static getUniqueOrientations(item) {
        if (item._uniqueOrientations) return item._uniqueOrientations;
        const orientations = [];
        const seen = new Set();
        for (let rType = 0; rType < 6; rType++) {
            const [rw, rh, rd] = item.getRotatedDimensions(rType);
            const key = `${rw}_${rh}_${rd}`;
            if (!seen.has(key)) {
                seen.add(key);
                orientations.push({ rw, rh, rd, rotationType: rType });
            }
        }
        item._uniqueOrientations = orientations;
        return orientations;
    }

    // EMS 剪枝与优化函数（基于 Gonçalves & Resende 最大空腔包含剪枝与可行性过滤）
    static pruneSpaces(spacesList, remainingPool, maxSpaces = 200) {
        const typeKeys = new Set();
        const uniqueOrientationSets = [];
        for (let i = 0; i < remainingPool.length; i++) {
            const item = remainingPool[i];
            const key = `${item.w}|${item.h}|${item.d}`;
            if (!typeKeys.has(key)) {
                typeKeys.add(key);
                uniqueOrientationSets.push(Packer.getUniqueOrientations(item));
            }
        }

        const fitCandidates = [];
        for (let i = 0; i < spacesList.length; i++) {
            const s1 = spacesList[i];
            if (s1.w <= EPS_OVERLAP || s1.h <= EPS_OVERLAP || s1.d <= EPS_OVERLAP) {
                continue;
            }

            // A. 空间可容纳性检查 (Fit-check)
            let canFitAny = false;
            for (let j = 0; j < uniqueOrientationSets.length; j++) {
                const orientations = uniqueOrientationSets[j];
                for (let oIdx = 0; oIdx < orientations.length; oIdx++) {
                    const o = orientations[oIdx];
                    if (o.rw <= s1.w + EPS_OVERLAP && o.rh <= s1.h + EPS_OVERLAP && o.rd <= s1.d + EPS_OVERLAP) {
                        canFitAny = true;
                        break;
                    }
                }
                if (canFitAny) break;
            }
            if (!canFitAny) continue;

            fitCandidates.push({ space: s1, vol: s1.w * s1.h * s1.d });
        }

        // B. 按体积降序检查包含关系：大空腔必先进入 pruned，只需与已保留的大空腔比较，避免 O(|S|^2) 冗余扫描
        fitCandidates.sort((a, b) => b.vol - a.vol);
        const pruned = [];
        for (let i = 0; i < fitCandidates.length; i++) {
            const s1 = fitCandidates[i].space;
            let isContained = false;
            for (let j = 0; j < pruned.length; j++) {
                const s2 = pruned[j];
                if (s1.x >= s2.x - EPS_OVERLAP &&
                    s1.y >= s2.y - EPS_OVERLAP &&
                    s1.z >= s2.z - EPS_OVERLAP &&
                    s1.x + s1.w <= s2.x + s2.w + EPS_OVERLAP &&
                    s1.y + s1.h <= s2.y + s2.h + EPS_OVERLAP &&
                    s1.z + s1.d <= s2.z + s2.d + EPS_OVERLAP) {
                    isContained = true;
                    break;
                }
            }
            if (!isContained) {
                pruned.push(s1);
            }
        }

        // C. 排序：鼓励低重心、贴近角落堆放 (按 Y -> Z -> X 升序)
        pruned.sort((a, b) => {
            if (Math.abs(a.y - b.y) > EPS_OVERLAP) return a.y - b.y;
            if (Math.abs(a.z - b.z) > EPS_OVERLAP) return a.z - b.z;
            return a.x - b.x;
        });

        // D. 数量上限截断 (防止 spaces 膨胀)
        if (pruned.length > maxSpaces) {
            return pruned.slice(0, maxSpaces);
        }
        return pruned;
    }

    // 获取空腔底面候选位置：EMS 四角 + 已放置物体边界生成的极点
    static getEMSPositions(s, rw, rd, placed = [], maxPositions = 4) {
        const unique = [];

        const addPosition = (x, z) => {
            if (unique.length >= maxPositions) return;
            // 确保候选点与尺寸摆放后仍在 EMS 容纳范围
            if (x >= s.x - EPS_OVERLAP && z >= s.z - EPS_OVERLAP &&
                x + rw <= s.x + s.w + EPS_OVERLAP && z + rd <= s.z + s.d + EPS_OVERLAP) {
                for (let u = 0; u < unique.length; u++) {
                    if (Math.abs(unique[u].x - x) < EPS_OVERLAP && Math.abs(unique[u].z - z) < EPS_OVERLAP) {
                        return;
                    }
                }
                unique.push({ x, y: s.y, z });
            }
        };

        addPosition(s.x, s.z);
        addPosition(s.x + s.w - rw, s.z);
        addPosition(s.x, s.z + s.d - rd);
        addPosition(s.x + s.w - rw, s.z + s.d - rd);

        if (maxPositions <= 4) {
            return unique;
        }

        for (let i = placed.length - 1; i >= 0 && unique.length < maxPositions; i--) {
            const p = placed[i];
            const sameLayer = p.y <= s.y + EPS_STABILITY && p.y + p.rh > s.y + EPS_OVERLAP;
            const supportLayer = Math.abs((p.y + p.rh) - s.y) < EPS_STABILITY;
            if (!sameLayer && !supportLayer) continue;

            const rightX = p.x + p.rw;
            const leftX = p.x - rw;
            const frontZ = p.z + p.rd;
            const backZ = p.z - rd;

            addPosition(rightX, p.z);
            addPosition(rightX, frontZ - rd);
            addPosition(leftX, p.z);
            addPosition(leftX, frontZ - rd);
            addPosition(p.x, frontZ);
            addPosition(rightX - rw, frontZ);
            addPosition(p.x, backZ);
            addPosition(rightX - rw, backZ);
        }

        unique.sort((a, b) => (a.z !== b.z) ? a.z - b.z : a.x - b.x);
        return unique;
    }

    // 创建 Y-top 支撑哈希索引对象
    static createSupportIndex() {
        return {
            index: new Map(),
            add(item) {
                const key = Math.round((item.y + item.rh) / EPS_STABILITY);
                if (!this.index.has(key)) {
                    this.index.set(key, []);
                }
                this.index.get(key).push(item);
            },
            get(y) {
                const key = Math.round(y / EPS_STABILITY);
                const matches = [];
                // 四舍五入的桶边界可能把实际相差很小的两个高度分到相邻桶，
                // 因此同时查询相邻桶，并使用真实高度差做最终过滤。
                for (let offset = -1; offset <= 1; offset++) {
                    const bucket = this.index.get(key + offset) || [];
                    for (const item of bucket) {
                        if (Math.abs((item.y + item.rh) - y) < EPS_STABILITY) {
                            matches.push(item);
                        }
                    }
                }
                return matches;
            }
        };
    }

    // 自动校验装载结果是否合法，返回 { valid: boolean, errors: Array }
    static validatePackingResult(placed, binW, binH, binD, checkStability = true, supportRatio = DEFAULT_SUPPORT_RATIO) {
        const errors = [];
        const eps = EPS_OVERLAP;
        if (![binW, binH, binD].every(value => Number.isFinite(value) && value > 0) ||
            !Number.isFinite(supportRatio) || supportRatio < 0 || supportRatio > 1 || !Array.isArray(placed)) {
            return { valid: false, errors: [{ type: 'INVALID_INPUT', detail: 'Invalid container, support ratio, or item list' }] };
        }
        const ids = new Set();
        const supportIndex = checkStability ? Packer.createSupportIndex() : null;
        if (supportIndex) placed.forEach(item => { if (item && Number.isFinite(item.y + item.rh)) supportIndex.add(item); });

        for (let i = 0; i < placed.length; i++) {
            const item = placed[i];
            if (!item) {
                errors.push({ type: 'INVALID_GEOMETRY', detail: 'Item is missing' });
                continue;
            }
            if (ids.has(item.id)) errors.push({ type: 'DUPLICATE_ID', item, detail: 'Item ids must be unique' });
            ids.add(item.id);

            if (![item.x, item.y, item.z, item.rw, item.rh, item.rd].every(Number.isFinite) ||
                item.rw <= 0 || item.rh <= 0 || item.rd <= 0) {
                errors.push({ type: 'INVALID_GEOMETRY', item, detail: 'Position and rotated dimensions must be finite; dimensions must be positive' });
                continue;
            }
            
            // 越界检查
            if (item.x < -eps || item.y < -eps || item.z < -eps) {
                errors.push({ type: 'NEGATIVE_POSITION', item, detail: `Position is negative: (${item.x}, ${item.y}, ${item.z})` });
            }
            if (item.x + item.rw > binW + eps || item.y + item.rh > binH + eps || item.z + item.rd > binD + eps) {
                errors.push({ type: 'OUT_OF_BOUNDS', item, detail: `Out of container boundaries: max limit (${binW}, ${binH}, ${binD}), got (${item.x + item.rw}, ${item.y + item.rh}, ${item.z + item.rd})` });
            }

            // 支撑性检查
            if (checkStability && item.y > 0) {
                let supportedArea = 0;
                const bottomArea = item.rw * item.rd;
                const supporters = supportIndex.get(item.y);
                for (const pItem of supporters) {
                    if (pItem === item) continue;
                    const xOverlap = Math.max(0, Math.min(item.x + item.rw, pItem.x + pItem.rw) - Math.max(item.x, pItem.x));
                    const zOverlap = Math.max(0, Math.min(item.z + item.rd, pItem.z + pItem.rd) - Math.max(item.z, pItem.z));
                    supportedArea += xOverlap * zOverlap;
                }
                if ((supportedArea / bottomArea) < supportRatio - eps) {
                    errors.push({ type: 'UNSTABLE', item, detail: `Insufficient support: expected ratio ${supportRatio}, got ${(supportedArea / bottomArea).toFixed(3)}` });
                }
            }
        }

        // Sweep-and-prune：按 X 起点排序，X 轴已分离后即可停止内层扫描。
        const byMinX = placed
            .filter(item => item && [item.x, item.y, item.z, item.rw, item.rh, item.rd].every(Number.isFinite))
            .slice()
            .sort((a, b) => a.x - b.x);
        for (let i = 0; i < byMinX.length; i++) {
            const item = byMinX[i];
            for (let j = i + 1; j < byMinX.length; j++) {
                const other = byMinX[j];
                if (other.x >= item.x + item.rw - eps) break;
                if (boxesOverlap(item, other, eps)) {
                    errors.push({ type: 'OVERLAP', itemA: item, itemB: other, detail: `Overlap detected between items ${item.id} and ${other.id}` });
                }
            }
        }

        return { valid: errors.length === 0, errors };
    }

    constructor(binW, binH, binD) {
        for (const [axis, value] of Object.entries({ binW, binH, binD })) {
            if (!Number.isFinite(value) || value <= 0) {
                throw new RangeError(`${axis} must be a finite number greater than 0, got ${value}`);
            }
        }
        this.binW = binW; // 容器宽度
        this.binH = binH; // 容器高度
        this.binD = binD; // 容器深度
        this.items = [];  // 已成功装入的物品
        this.unpacked = []; // 未能装入的物品
    }

    static shuffled(items, seed) {
        const copy = [...items], random = Packer.mulberry32(seed);
        for (let i = copy.length - 1; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
    }

    static layoutSignature(items) {
        return JSON.stringify(items.map(item => [item.name, item.w, item.h, item.d, item.weight,
            item.x, item.y, item.z, item.rw, item.rh, item.rd].map(value => typeof value === 'number' ? Math.round(value * 10000) / 10000 : value))
            .map(values => JSON.stringify(values)).sort());
    }

    static packingMetrics(items) {
        return { count: items.length, volume: items.reduce((sum, item) => sum + item.rw * item.rh * item.rd, 0),
            height: items.reduce((height, item) => Math.max(height, item.y + item.rh), 0) };
    }

    static comparePackings(a, b) {
        const left = Packer.packingMetrics(a), right = Packer.packingMetrics(b);
        if (left.count !== right.count) return left.count - right.count;
        if (Math.abs(left.volume - right.volume) > EPS_OVERLAP) return left.volume - right.volume;
        return Math.abs(right.height - left.height) > EPS_OVERLAP ? right.height - left.height : 0;
    }

    static assertItems(items) {
        if (!Array.isArray(items) || items.length > 1000) throw new RangeError('Expected an array of at most 1000 items');
        const ids = new Set();
        for (const item of items) {
            if (!(item instanceof Item) || ![item.w, item.h, item.d].every(v => Number.isFinite(v) && v > 0) ||
                !Number.isFinite(item.weight) || item.weight < 0 || ids.has(item.id)) {
                throw new RangeError('Items must have valid dimensions, weights, and unique ids');
            }
            ids.add(item.id);
        }
    }

    // 执行多起点最佳适配装箱算法（多维启发式与局部扰动搜索）
    pack(itemsToPack, options = {}) {
        Packer.assertItems(itemsToPack);
        const checkStability = options.checkStability !== false; // 是否校验重力支撑
        const supportRatio = options.supportRatio !== undefined ? options.supportRatio : DEFAULT_SUPPORT_RATIO; // 支撑面积占比阈值
        if (!Number.isFinite(supportRatio) || supportRatio < 0 || supportRatio > 1) {
            throw new RangeError(`supportRatio must be between 0 and 1, got ${supportRatio}`);
        }

        this.items = [];
        this.unpacked = [];

        // 0. 尝试公维对齐层级回溯策略
        const layerPacked = this.tryLayerBacktrackingPack(itemsToPack, checkStability, supportRatio, options);
        if (layerPacked) {
            const validation = Packer.validatePackingResult(
                layerPacked,
                this.binW,
                this.binH,
                this.binD,
                checkStability,
                supportRatio
            );
            if (validation.valid) {
                this.items = layerPacked;
                this.unpacked = [];
                return;
            }
        }

        // 1. 降级为单线程贪心搜索
        const numTrials = itemsToPack.length > 200 ? 15 : (itemsToPack.length > 100 ? 30 : 60);
        const bestPacking = this.runGreedyPackTrials(itemsToPack, options, 0, numTrials);

        this.items = bestPacking.items;
        this.unpacked = bestPacking.unpacked;
    }

    // 执行子范围区间的贪心装箱试验
    runGreedyPackTrials(itemsToPack, options = {}, startTrial = 0, numTrials = 60) {
        Packer.assertItems(itemsToPack);
        if (!Number.isInteger(startTrial) || startTrial < 0 || !Number.isInteger(numTrials) || numTrials < 1 || numTrials > 1000) throw new RangeError('Invalid trial range');
        const deadline = options.timeBudgetMs === undefined ? Infinity : performance.now() + options.timeBudgetMs;
        if (options.explore) itemsToPack = Packer.shuffled(itemsToPack, options.seed);
        const checkStability = options.checkStability !== false;
        const supportRatio = options.supportRatio !== undefined ? options.supportRatio : DEFAULT_SUPPORT_RATIO;
        if (!Number.isFinite(supportRatio) || supportRatio < 0 || supportRatio > 1) {
            throw new RangeError(`supportRatio must be between 0 and 1, got ${supportRatio}`);
        }

        let bestPacking = { items: [], unpacked: [...itemsToPack], score: -Infinity };
        let bestScore = -Infinity;

        const biggerFirst = options.biggerFirst !== false;
        const largeFirstStrategies = [
            (list) => [...list].sort((a, b) => (b.w * b.h * b.d) - (a.w * a.h * a.d)),
            (list) => [...list].sort((a, b) => Math.max(b.w, b.h, b.d) - Math.max(a.w, a.h, a.d)),
            (list) => [...list].sort((a, b) => b.h - a.h),
            (list) => [...list].sort((a, b) => (b.w * b.d) - (a.w * a.d)),
            (list) => [...list].sort((a, b) => b.w - a.w),
            (list) => [...list].sort((a, b) => b.d - a.d),
            (list) => [...list].sort((a, b) => (b.weight || 0) - (a.weight || 0)),
            (list) => [...list].sort((a, b) => {
                const volA = a.w * a.h * a.d;
                const volB = b.w * b.h * b.d;
                return ((b.weight || 0) / volB) - ((a.weight || 0) / volA);
            }),
            (list) => [...list].sort((a, b) => (a.w * a.h * a.d) - (b.w * b.h * b.d))
        ];
        const smallFirstStrategies = [
            (list) => [...list].sort((a, b) => (a.w * a.h * a.d) - (b.w * b.h * b.d)),
            (list) => [...list].sort((a, b) => Math.min(a.w, a.h, a.d) - Math.min(b.w, b.h, b.d)),
            (list) => [...list].sort((a, b) => a.h - b.h),
            (list) => [...list].sort((a, b) => (a.w * a.d) - (b.w * b.d)),
            (list) => [...list].sort((a, b) => a.w - b.w),
            (list) => [...list].sort((a, b) => a.d - b.d),
            (list) => [...list].sort((a, b) => (a.weight || 0) - (b.weight || 0)),
            (list) => [...list].sort((a, b) => {
                const volA = a.w * a.h * a.d;
                const volB = b.w * b.h * b.d;
                return ((a.weight || 0) / volA) - ((b.weight || 0) / volB);
            }),
            (list) => [...list].sort((a, b) => (b.w * b.h * b.d) - (a.w * a.h * a.d))
        ];
        const strategies = biggerFirst ? largeFirstStrategies : smallFirstStrategies;

        const perturbList = (list, strategyIdx, rng) => {
            const baseSorted = strategies[strategyIdx % strategies.length](list);
            return baseSorted
                .map((item, idx) => ({
                    item,
                    key: idx + (rng() * 16 - 8)
                }))
                .sort((a, b) => a.key - b.key)
                .map(x => x.item);
        };

        const limitEnd = startTrial + numTrials;
        const baseSeed = options.seed !== undefined ? options.seed : 20260617;
        const scoreWeights = { ...Packer.DEFAULT_SCORE_WEIGHTS, ...(options.weights || {}) };
        let lastUnpackedIds = new Set();

        for (let trial = startTrial; trial < limitEnd; trial++) {
            if (trial > startTrial && performance.now() > deadline) break;
            const rng = Packer.mulberry32(baseSeed + trial);
            let sortedItems;
            let lookAheadK = 1;
            
            if (trial < strategies.length * 2) {
                const strategyIdx = trial % strategies.length;
                lookAheadK = trial < strategies.length ? 1 : 8;
                sortedItems = strategies[strategyIdx](itemsToPack);
            } else {
                const strategyIdx = Math.floor(rng() * strategies.length);
                sortedItems = perturbList(itemsToPack, strategyIdx, rng);
                // Squeaky Wheel Optimization: 定期将上次未装入的瓶颈物品优先前置
                if (trial % 4 === 0 && lastUnpackedIds.size > 0) {
                    sortedItems.sort((a, b) => (lastUnpackedIds.has(b.id) ? 1 : 0) - (lastUnpackedIds.has(a.id) ? 1 : 0));
                }
                const kOptions = [1, 2, 4, 8, 12, 16, 24, 32, 48, 9999];
                lookAheadK = kOptions[Math.floor(rng() * kOptions.length)];
            }

            let w_y = scoreWeights.w_y !== undefined ? scoreWeights.w_y : 100000;
            let w_z, w_x;
            if (trial % 3 === 0) {
                w_z = 1000;
                w_x = 1;
            } else if (trial % 3 === 1) {
                w_z = 1;
                w_x = 1000;
            } else {
                w_z = 100;
                w_x = 100;
            }

            const maxSpaces = options.maxSpaces !== undefined ? options.maxSpaces : 200;
            const maxCandidatePositions = options.maxCandidatePositions !== undefined
                ? options.maxCandidatePositions
                : (trial % 5 === 0 ? 16 : 4);
            const currentPacking = this.runSinglePack(sortedItems, checkStability, supportRatio, w_y, w_z, w_x, lookAheadK, maxSpaces, maxCandidatePositions, deadline, biggerFirst);
            lastUnpackedIds = currentPacking.unpacked.length > 0
                ? new Set(currentPacking.unpacked.map(it => it.id))
                : new Set();

            // 自动校验所生成结果的合法性
            const validation = Packer.validatePackingResult(currentPacking.items, this.binW, this.binH, this.binD, checkStability, supportRatio);
            if (!validation.valid) {
                console.warn("Trial result validation failed:", validation.errors);
                continue; // 丢弃非法的解
            }

            const packedCount = currentPacking.items.length;
            let packedVolume = 0;
            let maxHeight = 0;
            for (const item of currentPacking.items) {
                packedVolume += item.rw * item.rh * item.rd;
                if (item.y + item.rh > maxHeight) {
                    maxHeight = item.y + item.rh;
                }
            }
            const totalContact = this.calculateTotalContactArea(currentPacking.items);
            const trialScore = packedCount * scoreWeights.packedCount + 
                               packedVolume * scoreWeights.packedVolume - 
                               maxHeight * scoreWeights.maxHeightPenalty + 
                               totalContact * scoreWeights.contactArea;

            if (options.excludeSignature && Packer.layoutSignature(currentPacking.items) === options.excludeSignature) continue;
            const quality = Packer.comparePackings(currentPacking.items, bestPacking.items);
            if (quality > 0 || (quality === 0 && trialScore > bestScore)) {
                bestScore = trialScore;
                bestPacking = {
                    items: currentPacking.items.map(it => {
                        const clone = new Item(it.id, it.name, it.w, it.h, it.d, it.color, it.weight);
                        clone.x = it.x;
                        clone.y = it.y;
                        clone.z = it.z;
                        clone.setRotation(it.rotationType);
                        return clone;
                    }),
                    unpacked: currentPacking.unpacked.map(it => {
                        return new Item(it.id, it.name, it.w, it.h, it.d, it.color, it.weight);
                    }),
                    score: trialScore
                };
            }
            if (bestPacking.items.length === itemsToPack.length) break;
        }

        return bestPacking;
    }

    // 运行单次装入模拟 (基于 EMS 最大空腔与多物前瞻的最佳适配算法)
    runSinglePack(sortedItems, checkStability, supportRatio, w_y, w_z, w_x, lookAheadK, maxSpaces = 200, maxCandidatePositions = 4, deadline = Infinity, biggerFirst = true) {
        const placed = [];
        const pool = [...sortedItems]; // 待装载货物池

        // 初始时仅有 1 个代表整个容器的最大空腔
        let spaces = [{ x: 0, y: 0, z: 0, w: this.binW, h: this.binH, d: this.binD }];

        // Y-top 支撑校验哈希索引
        const supportIndex = Packer.createSupportIndex();

        const computePoolMinBounds = () => {
            let minDim = Infinity;
            let minVol = Infinity;
            for (let i = 0; i < pool.length; i++) {
                const it = pool[i];
                const dMin = Math.min(it.w, it.h, it.d);
                const vol = it.w * it.h * it.d;
                if (dMin < minDim) minDim = dMin;
                if (vol < minVol) minVol = vol;
            }
            return { minDim, minVol };
        };

        let { minDim, minVol } = computePoolMinBounds();

        // EMS 切割与更新函数（预过滤无法容纳任何剩余货物的细碎切片）
        const placeBoxInEMS = (spacesList, box) => {
            const nextSpaces = [];
            const pushSlice = (x, y, z, w, h, d) => {
                if (w >= minDim - EPS_OVERLAP && h >= minDim - EPS_OVERLAP && d >= minDim - EPS_OVERLAP &&
                    w * h * d >= minVol - EPS_OVERLAP) {
                    nextSpaces.push({ x, y, z, w, h, d });
                }
            };
            for (let i = 0; i < spacesList.length; i++) {
                const s = spacesList[i];
                // 检查 s 是否与 box 在空间上重叠 (相交)
                if (s.x + s.w <= box.x + EPS_OVERLAP || box.x + box.rw <= s.x + EPS_OVERLAP ||
                    s.y + s.h <= box.y + EPS_OVERLAP || box.y + box.rh <= s.y + EPS_OVERLAP ||
                    s.z + s.d <= box.z + EPS_OVERLAP || box.z + box.rd <= s.z + EPS_OVERLAP) {
                    nextSpaces.push(s);
                    continue;
                }

                // 相交，将被 box 切割为最多 6 个子空间
                if (box.x > s.x) {
                    pushSlice(s.x, s.y, s.z, box.x - s.x, s.h, s.d);
                }
                if (box.x + box.rw < s.x + s.w) {
                    pushSlice(box.x + box.rw, s.y, s.z, (s.x + s.w) - (box.x + box.rw), s.h, s.d);
                }
                if (box.y > s.y) {
                    pushSlice(s.x, s.y, s.z, s.w, box.y - s.y, s.d);
                }
                if (box.y + box.rh < s.y + s.h) {
                    pushSlice(s.x, box.y + box.rh, s.z, s.w, (s.y + s.h) - (box.y + box.rh), s.d);
                }
                if (box.z > s.z) {
                    pushSlice(s.x, s.y, s.z, s.w, s.h, box.z - s.z);
                }
                if (box.z + box.rd < s.z + s.d) {
                    pushSlice(s.x, s.y, box.z + box.rd, s.w, s.h, (s.z + s.d) - (box.z + box.rd));
                }
            }

            return Packer.pruneSpaces(nextSpaces, pool, maxSpaces);
        };

        while (pool.length > 0) {
            if (performance.now() > deadline) break;
            let bestChoice = null;
            let maxScore = -Infinity;

            // 限制前瞻窗口范围为：[1, 货物池长度] 之间的有效值
            const k = Math.max(1, Math.min(lookAheadK, pool.length));

            // 1. 尝试从前瞻窗口内的 K 个货物中选取最适配的进行码放
            // 采用货物品质类型去重优化，确保相同规格的货物只被校验一次
            const processedTypesInWindow = new Set();
            for (let i = 0; i < pool.length; i++) {
                if (performance.now() > deadline) break;
                // Only widen the look-ahead when its whole window has no feasible placement.
                if (i === k && bestChoice) break;
                const item = pool[i];
                const itemTypeKey = `${item.w}_${item.h}_${item.d}_${item.weight || 0}`;
                if (processedTypesInWindow.has(itemTypeKey)) continue;
                processedTypesInWindow.add(itemTypeKey);

                const itemVol = item.w * item.h * item.d;
                const uniqueOrientations = Packer.getUniqueOrientations(item);

                for (let sIdx = 0; sIdx < spaces.length; sIdx++) {
                    const s = spaces[sIdx];

                    for (let rIdx = 0; rIdx < uniqueOrientations.length; rIdx++) {
                        const rot = uniqueOrientations[rIdx];
                        const rw = rot.rw;
                        const rh = rot.rh;
                        const rd = rot.rd;

                        // 尺寸可行性检查 (是否能完全放入该 EMS 空腔)
                        if (rw > s.w + EPS_OVERLAP || rh > s.h + EPS_OVERLAP || rd > s.d + EPS_OVERLAP) {
                            continue;
                        }

                        // 获取空腔候选摆放点
                        const candidatePositions = Packer.getEMSPositions(s, rw, rd, placed, maxCandidatePositions);

                        // 腔体贴合度与细缝惩罚
                        let fitBonus = 0;
                        const remW = s.w - rw;
                        const remD = s.d - rd;
                        const remH = s.h - rh;
                        if (Math.abs(remW) < EPS_CONTACT) fitBonus += 250;
                        else if (remW > EPS_CONTACT && remW < minDim - EPS_OVERLAP) fitBonus -= 150;
                        if (Math.abs(remD) < EPS_CONTACT) fitBonus += 250;
                        else if (remD > EPS_CONTACT && remD < minDim - EPS_OVERLAP) fitBonus -= 150;
                        if (Math.abs(remH) < EPS_CONTACT) fitBonus += 250;

                        for (let pIdxCoord = 0; pIdxCoord < candidatePositions.length; pIdxCoord++) {
                            const pos = candidatePositions[pIdxCoord];
                            const px = pos.x;
                            const py = pos.y;
                            const pz = pos.z;

                            // 越界检查 (防止 epsilon 累积误差)
                            if (px + rw > this.binW || py + rh > this.binH || pz + rd > this.binD) {
                                continue;
                            }

                            // 碰撞冲突检查
                            if (Packer.checkCollision(px, py, pz, rw, rh, rd, placed, EPS_OVERLAP)) {
                                continue;
                            }

                            // 重力支撑性检查
                            if (checkStability && py > 0) {
                                let supportedArea = 0;
                                const bottomArea = rw * rd;
                                const supporters = supportIndex.get(py);
                                for (let pIdx = 0; pIdx < supporters.length; pIdx++) {
                                    const pItem = supporters[pIdx];
                                    const xOverlap = Math.max(0, Math.min(px + rw, pItem.x + pItem.rw) - Math.max(px, pItem.x));
                                    const zOverlap = Math.max(0, Math.min(pz + rd, pItem.z + pItem.rd) - Math.max(pz, pItem.z));
                                    supportedArea += xOverlap * zOverlap;
                                }
                                if ((supportedArea / bottomArea) < supportRatio) {
                                    continue;
                                }
                            }

                            // 接触面积与词典式评分（分离 py 基准高度与 rh 扁平惩罚，避免前瞻窗口内小件反超）
                            const contact = this.getContactArea(px, py, pz, rw, rh, rd, placed, item.id);
                            const sizeTie = k > 1 ? (biggerFirst ? itemVol * 2 : -itemVol * 0.5) : 0;
                            const score = -py * w_y - rh * (w_y * 0.005) - (pz + rd) * w_z - (px + rw) * w_x + contact * 10 + fitBonus + sizeTie;

                            if (score > maxScore) {
                                maxScore = score;
                                bestChoice = { poolIndex: i, x: px, y: py, z: pz, rotationType: rot.rotationType, rw, rh, rd, item };
                            }
                        }
                    }
                }
            }

            // C. 提交并放置挑选出来的最优货物，并从剩余池中移除它
            if (bestChoice) {
                const item = bestChoice.item;
                const placedItem = new Item(item.id, item.name, item.w, item.h, item.d, item.color, item.weight);
                placedItem.x = bestChoice.x;
                placedItem.y = bestChoice.y;
                placedItem.z = bestChoice.z;
                placedItem.setRotation(bestChoice.rotationType);
                placed.push(placedItem);

                // 添加至支撑索引
                supportIndex.add(placedItem);

                pool.splice(bestChoice.poolIndex, 1);
                if (pool.length > 0 && (Math.min(item.w, item.h, item.d) <= minDim + EPS_OVERLAP || item.w * item.h * item.d <= minVol + EPS_OVERLAP)) {
                    ({ minDim, minVol } = computePoolMinBounds());
                }

                // 更新 EMS 空腔列表
                spaces = placeBoxInEMS(spaces, placedItem);
            } else {
                // 如果池内剩余任何货物在所有可行空间下均无法码放，则装箱结束
                break;
            }
        }

        return { items: placed, unpacked: pool };
    }

    // 单态高性能接触面积计算 (cm²)
    getContactArea(px, py, pz, rw, rh, rd, placedList, ignoreId) {
        const eps = EPS_CONTACT;
        let contact = 0;

        // 与容器内壁接触
        if (py < eps) contact += rw * rd;
        if (px < eps) contact += rh * rd;
        if (pz < eps) contact += rw * rh;
        if (Math.abs(px + rw - this.binW) < eps) contact += rh * rd;
        if (Math.abs(pz + rd - this.binD) < eps) contact += rw * rh;

        // 与其它放置物品的面接触 (带 AABB 快速排斥)
        for (let i = 0; i < placedList.length; i++) {
            const item = placedList[i];
            if (ignoreId !== undefined && item.id === ignoreId) continue;
            if (item.x > px + rw + eps || item.x + item.rw < px - eps ||
                item.y > py + rh + eps || item.y + item.rh < py - eps ||
                item.z > pz + rd + eps || item.z + item.rd < pz - eps) {
                continue;
            }
            if (item.x === px && item.y === py && item.z === pz && item.rw === rw && item.rh === rh && item.rd === rd) continue;

            if (Math.abs(px + rw - item.x) < eps || Math.abs(item.x + item.rw - px) < eps) {
                const yOverlap = Math.max(0, Math.min(py + rh, item.y + item.rh) - Math.max(py, item.y));
                const zOverlap = Math.max(0, Math.min(pz + rd, item.z + item.rd) - Math.max(pz, item.z));
                contact += yOverlap * zOverlap;
            }
            if (Math.abs(py + rh - item.y) < eps || Math.abs(item.y + item.rh - py) < eps) {
                const xOverlap = Math.max(0, Math.min(px + rw, item.x + item.rw) - Math.max(px, item.x));
                const zOverlap = Math.max(0, Math.min(pz + rd, item.z + item.rd) - Math.max(pz, item.z));
                contact += xOverlap * zOverlap;
            }
            if (Math.abs(pz + rd - item.z) < eps || Math.abs(item.z + item.rd - pz) < eps) {
                const xOverlap = Math.max(0, Math.min(px + rw, item.x + item.rw) - Math.max(px, item.x));
                const yOverlap = Math.max(0, Math.min(py + rh, item.y + item.rh) - Math.max(py, item.y));
                contact += xOverlap * yOverlap;
            }
        }

        return contact;
    }

    // 兼容外部旧调用签名的薄封装
    getPlacementContactArea(boxOrX, placedOrPy, pz, rw, rh, rd, placed, boxId) {
        if (typeof boxOrX === 'object') {
            const box = boxOrX;
            return this.getContactArea(box.x, box.y, box.z, box.rw, box.rh, box.rd, placedOrPy, box.id);
        }
        return this.getContactArea(boxOrX, placedOrPy, pz, rw, rh, rd, placed, boxId);
    }

    // 计算整体装载方案的总体接触面积
    calculateTotalContactArea(placed) {
        let total = 0;
        let wallContact = 0;
        for (let i = 0; i < placed.length; i++) {
            const box = placed[i];
            total += this.getContactArea(box.x, box.y, box.z, box.rw, box.rh, box.rd, placed, box.id);
            if (box.y < EPS_CONTACT) wallContact += box.rw * box.rd;
            if (box.x < EPS_CONTACT) wallContact += box.rh * box.rd;
            if (box.z < EPS_CONTACT) wallContact += box.rw * box.rh;
            if (Math.abs(box.x + box.rw - this.binW) < EPS_CONTACT) wallContact += box.rh * box.rd;
            if (Math.abs(box.z + box.rd - this.binD) < EPS_CONTACT) wallContact += box.rw * box.rh;
        }
        // 箱体之间的接触会从两侧各计算一次，容器壁接触只计算一次。
        return wallContact + (total - wallContact) / 2;
    }

    // Search floor gaps before supported upper levels, leaving existing items untouched.
    static findManualPlacement(item, placed, binW, binH, binD, options = {}) {
        const checkStability = options.checkStability !== false;
        const supportRatio = options.supportRatio !== undefined ? options.supportRatio : DEFAULT_SUPPORT_RATIO;
        const rotations = [...Packer.getUniqueOrientations(item)].sort((a, b) =>
            (b.rotationType === item.rotationType) - (a.rotationType === item.rotationType))
            .map(rotation => ({ ...rotation, active: new Set(), bottom: 0, top: 0 }));
        const levels = [...new Set([0, ...placed.map(p => p.y + p.rh)])].sort((a, b) => a - b);
        const byBottom = [...placed].sort((a, b) => a.y - b.y);
        const byTop = [...placed].sort((a, b) => (a.y + a.rh) - (b.y + b.rh));
        const supportIndex = Packer.createSupportIndex();
        placed.forEach(p => supportIndex.add(p));
        for (const y of levels) {
            for (const rotation of rotations) {
                const { rw, rh, rd, rotationType, active } = rotation;
                if (y < 0 || y + rh > binH + EPS_OVERLAP || rw > binW + EPS_OVERLAP || rd > binD + EPS_OVERLAP) continue;
                // Sweep vertical events instead of rescanning every item at every level.
                while (rotation.bottom < byBottom.length && byBottom[rotation.bottom].y < y + rh - EPS_OVERLAP) active.add(byBottom[rotation.bottom++]);
                while (rotation.top < byTop.length && byTop[rotation.top].y + byTop[rotation.top].rh <= y + EPS_OVERLAP) active.delete(byTop[rotation.top++]);
                const blockers = [...active];
                const supports = (checkStability && y > 0) ? supportIndex.get(y) : [];
                if (checkStability && y > 0 && !supports.length) continue;
                const xs = [...new Set([
                    0,
                    binW - rw,
                    ...blockers.map(p => p.x + p.rw),
                    ...blockers.map(p => p.x - rw),
                    ...supports.flatMap(p => [p.x, p.x + p.rw - rw])
                ])].sort((a, b) => a - b);
                for (const x of xs) {
                    if (x < 0 || x + rw > binW + EPS_OVERLAP) continue;
                    const intervals = blockers.filter(p => p.x < x + rw - EPS_OVERLAP && p.x + p.rw > x + EPS_OVERLAP)
                        .map(p => [Math.max(0, p.z), Math.min(binD, p.z + p.rd)]).sort((a, b) => a[0] - b[0]);
                    const gaps = [];
                    let cursor = 0;
                    for (const [start, end] of intervals) {
                        if (start > cursor) gaps.push([cursor, start]);
                        cursor = Math.max(cursor, end);
                    }
                    if (cursor < binD) gaps.push([cursor, binD]);
                    for (const [start, end] of gaps) {
                        const zs = (!checkStability || y === 0)
                            ? [start]
                            : [...new Set([start, end - rd, ...supports.flatMap(p => [p.z, p.z + p.rd - rd])])].sort((a, b) => a - b);
                        for (const z of zs) {
                            if (z < start - EPS_OVERLAP || z + rd > end + EPS_OVERLAP) continue;
                            if (!checkStability || y === 0) {
                                return { x, y, z, rotationType };
                            }
                            const supportedArea = supports.reduce((area, p) => area +
                                Math.max(0, Math.min(x + rw, p.x + p.rw) - Math.max(x, p.x)) *
                                Math.max(0, Math.min(z + rd, p.z + p.rd) - Math.max(z, p.z)), 0);
                            if (supportedArea / (rw * rd) >= supportRatio - EPS_OVERLAP) {
                                return { x, y, z, rotationType };
                            }
                        }
                    }
                }
            }
        }
        return null;
    }

    // 静态辅助方法：执行重力落底
    // 给定物品在 X-Z 平面的位置与尺寸，计算其在 Y 轴能下落到的最低合法位置
    static getGravityDropY(candidate, placedItems, binH, options = {}) {
        let landingY = 0;
        const maxLandingY = options.maxLandingY === undefined ? Infinity : options.maxLandingY;

        for (const item of placedItems) {
            // 排除待测物自身
            if (item.id === candidate.id) continue;

            // 检测 X-Z 轴投影是否重叠
            const xOverlap = candidate.x < item.x + item.rw && candidate.x + candidate.rw > item.x;
            const zOverlap = candidate.z < item.z + item.rd && candidate.z + candidate.rd > item.z;

            if (xOverlap && zOverlap) {
                const itemTop = item.y + item.rh;
                if (itemTop <= maxLandingY + EPS_STABILITY && itemTop > landingY) {
                    landingY = itemTop;
                }
            }
        }

        // 如果加上盒子高度超过容器高度，则返回 null
        if (landingY + candidate.rh > binH) {
            return null;
        }

        return landingY;
    }

    // 公维对齐层级回溯策略入口
    tryLayerBacktrackingPack(itemsToPack, checkStability, supportRatio, options = {}) {
        return this.tryLayerBacktrackingPackWithPartitions(itemsToPack, checkStability, supportRatio, 0, 30, options);
    }

    // 支持指定组合范围的层级回溯分发策略（支持 Z / X / Y 三轴公维分层 + 记忆化）
    tryLayerBacktrackingPackWithPartitions(itemsToPack, checkStability, supportRatio, startPartition, endPartition, options = {}) {
        if (options.explore) itemsToPack = Packer.shuffled(itemsToPack, options.seed);
        if (!itemsToPack.length || itemsToPack.length > 128) return null;
        const deadline = performance.now() + 10000;
        if (itemsToPack.reduce((sum, item) => sum + item.w * item.h * item.d, 0) > this.binW * this.binH * this.binD + EPS_OVERLAP) return null;

        // 1. 收集所有物品共同持有的唯一特征公维 (去重)
        const commonDims = [];
        const firstItem = itemsToPack[0];
        for (const cand of [firstItem.w, firstItem.h, firstItem.d]) {
            if (commonDims.some(d => Math.abs(d - cand) <= EPS_DIMENSION)) continue;
            let isCommon = true;
            for (let i = 1; i < itemsToPack.length; i++) {
                const item = itemsToPack[i];
                if (Math.abs(item.w - cand) > EPS_DIMENSION && Math.abs(item.h - cand) > EPS_DIMENSION && Math.abs(item.d - cand) > EPS_DIMENSION) {
                    isCommon = false;
                    break;
                }
            }
            if (isCommon) commonDims.push(cand);
        }

        if (!commonDims.length) return null;

        const sliceAxes = [
            { axis: 'z', depth: this.binD, crossW: this.binW, crossH: this.binH, layerStability: checkStability },
            { axis: 'x', depth: this.binW, crossW: this.binD, crossH: this.binH, layerStability: checkStability },
            { axis: 'y', depth: this.binH, crossW: this.binW, crossH: this.binD, layerStability: false }
        ];

        for (const commonDim of commonDims) {
            for (const cfg of sliceAxes) {
                if (performance.now() > deadline) return null;
                const numLayers = Math.floor(cfg.depth / commonDim);
                // shortcut: deep recursion is limited to 64 layers; the greedy solver handles larger layer counts.
                if (numLayers < 1 || numLayers > 64) continue;

                const result = this._solveLayeredAxis(
                    itemsToPack, commonDim, numLayers, cfg,
                    checkStability, supportRatio, startPartition, endPartition, options, deadline
                );
                if (result) return result;
            }
        }

        return null;
    }

    _solveLayeredAxis(itemsToPack, commonDim, numLayers, cfg, checkStability, supportRatio, startPartition, endPartition, options, deadline) {
        const { axis, crossW, crossH, layerStability } = cfg;

        // 提取物品在目标切片轴对齐后的 2D 尺寸与 3D 旋转映射关系
        const items2D = itemsToPack.map(item => {
            let w2d, h2d, rot3d_0, rot3d_2;
            const matchD = Math.abs(item.d - commonDim) <= EPS_DIMENSION;
            const matchH = Math.abs(item.h - commonDim) <= EPS_DIMENSION;

            if (axis === 'z') {
                if (matchD) {
                    w2d = item.w; h2d = item.h; rot3d_0 = 0; rot3d_2 = 2;
                } else if (matchH) {
                    w2d = item.w; h2d = item.d; rot3d_0 = 1; rot3d_2 = 4;
                } else {
                    w2d = item.h; h2d = item.d; rot3d_0 = 3; rot3d_2 = 5;
                }
            } else if (axis === 'x') {
                if (Math.abs(item.w - commonDim) <= EPS_DIMENSION) {
                    w2d = item.d; h2d = item.h; rot3d_0 = 0; rot3d_2 = 1;
                } else if (matchH) {
                    w2d = item.d; h2d = item.w; rot3d_0 = 2; rot3d_2 = 3;
                } else {
                    w2d = item.h; h2d = item.w; rot3d_0 = 4; rot3d_2 = 5;
                }
            } else {
                // axis === 'y': 水平面铺装 (x = sol.x, z = sol.y, y = layerOffset)
                if (matchH) {
                    w2d = item.w; h2d = item.d; rot3d_0 = 0; rot3d_2 = 5;
                } else if (matchD) {
                    w2d = item.w; h2d = item.h; rot3d_0 = 1; rot3d_2 = 3;
                } else {
                    w2d = item.h; h2d = item.d; rot3d_0 = 2; rot3d_2 = 4;
                }
            }

            return {
                typeKey: `${item.w}|${item.h}|${item.d}`,
                name: item.name,
                w2d,
                h2d,
                rot3d_0,
                rot3d_2,
                originalItem: item
            };
        });

        // 按完整几何规格分组
        const itemTypes = [];
        const typeMap = new Map();
        for (const item of items2D) {
            const key = item.typeKey;
            if (!typeMap.has(key)) {
                typeMap.set(key, {
                    key,
                    name: item.name,
                    w2d: item.w2d,
                    h2d: item.h2d,
                    rot3d_0: item.rot3d_0,
                    rot3d_2: item.rot3d_2,
                    originalItems: [],
                    qty: 0
                });
                itemTypes.push(typeMap.get(key));
            }
            typeMap.get(key).originalItems.push(item.originalItem);
            typeMap.get(key).qty++;
        }

        const candidates = this.getPartitions(itemTypes, numLayers, crossW, crossH);
        const partitions = options.explore ? Packer.shuffled(candidates, options.seed) : candidates;
        if (partitions.length === 0) return null;

        const limitStart = Math.max(0, startPartition);
        const limitEnd = Math.min(partitions.length, endPartition);
        const layerMemo = new Map();

        for (let pIdx = limitStart; pIdx < limitEnd; pIdx++) {
            if (performance.now() > deadline) return null;
            const partition = partitions[pIdx];
            let allLayersSuccess = true;
            const layersSolutions = [];

            for (let layerIdx = 0; layerIdx < numLayers; layerIdx++) {
                const layerQtyMap = partition[layerIdx];
                const sigParts = [];
                const layerItems = [];
                for (const type of itemTypes) {
                    const qty = layerQtyMap[type.key] || 0;
                    if (qty > 0) sigParts.push(`${type.key}:${qty}`);
                    for (let q = 0; q < qty; q++) {
                        layerItems.push(type);
                    }
                }
                const layerSig = sigParts.join(';');
                let res = layerMemo.get(layerSig);
                if (!res) {
                    res = this.solve2D(crossW, crossH, layerItems, layerStability, supportRatio, deadline);
                    layerMemo.set(layerSig, res);
                }
                if (!res.success) {
                    allLayersSuccess = false;
                    break;
                }
                layersSolutions.push(res.solutions);
            }

            if (allLayersSuccess) {
                const placed3D = [];
                const typeItemPools = new Map();
                for (const type of itemTypes) {
                    typeItemPools.set(type.key, [...type.originalItems]);
                }

                for (let layerIdx = 0; layerIdx < numLayers; layerIdx++) {
                    const layerOffset = layerIdx * commonDim;
                    const layerSol = layersSolutions[layerIdx];
                    for (const sol of layerSol) {
                        const original = typeItemPools.get(sol.typeKey).pop();
                        const it = new Item(original.id, original.name, original.w, original.h, original.d, original.color, original.weight);
                        if (axis === 'z') {
                            it.x = sol.x;
                            it.y = sol.y;
                            it.z = layerOffset;
                        } else if (axis === 'x') {
                            it.x = layerOffset;
                            it.y = sol.y;
                            it.z = sol.x;
                        } else {
                            it.x = sol.x;
                            it.y = layerOffset;
                            it.z = sol.y;
                        }
                        it.setRotation(sol.rotationType);
                        placed3D.push(it);
                    }
                }

                if (!Packer.validatePackingResult(placed3D, this.binW, this.binH, this.binD, checkStability, supportRatio).valid) continue;

                if (options.excludeSignature && Packer.layoutSignature(placed3D) === options.excludeSignature) continue;
                return placed3D;
            }
        }

        return null;
    }

    // 辅助函数：生成所有合理的层面积分拆组合 (采用对称偏差剪枝优化，杜绝组合数爆炸)
    getPartitions(itemTypes, numLayers, crossW, crossH) {
        const partitions = [];
        if (!Number.isInteger(numLayers) || numLayers < 1 || numLayers > 64 || itemTypes.length > 128) return partitions;
        let visited = 0;
        const maxVisits = 20000;
        const currentPartition = Array.from({ length: numLayers }, () => Object.create(null));
        for (const type of itemTypes) {
            for (let j = 0; j < numLayers; j++) {
                currentPartition[j][type.key] = 0;
            }
        }

        const maxArea = crossW * crossH;

        const searchPartition = (typeIdx) => {
            if (partitions.length >= 5000 || ++visited > maxVisits) return;
            if (typeIdx === itemTypes.length) {
                const layerAreas = [];
                for (let j = 0; j < numLayers; j++) {
                    let area = 0;
                    for (const type of itemTypes) {
                        area += currentPartition[j][type.key] * type.w2d * type.h2d;
                    }
                    if (area > maxArea) return;
                    layerAreas.push(area);
                }
                const clone = currentPartition.map(layer => ({ ...layer }));
                const minArea = Math.min(...layerAreas);
                const maxAreaVal = Math.max(...layerAreas);
                
                // 计算对称性得分 (数值越小代表各层分配的相同货物数量越均匀)
                let symmetryScore = 0;
                for (const type of itemTypes) {
                    const target = type.qty / numLayers;
                    for (let j = 0; j < numLayers; j++) {
                        symmetryScore += Math.abs(clone[j][type.key] - target);
                    }
                }

                partitions.push({ 
                    layers: clone, 
                    diff: maxAreaVal - minArea,
                    symmetryScore: symmetryScore
                });
                return;
            }

            const type = itemTypes[typeIdx];
            const qty = type.qty;
            const avg = qty / numLayers;
            const maxDev = Math.max(1, Math.ceil(avg * 0.4));
            const minQty = Math.max(0, Math.floor(avg - maxDev));
            const maxQty = Math.min(qty, Math.ceil(avg + maxDev));

            const distribute = (layerIdx, remainingQty) => {
                if (partitions.length >= 5000 || ++visited > maxVisits) return;
                if (layerIdx === numLayers - 1) {
                    if (remainingQty >= minQty && remainingQty <= maxQty) {
                        currentPartition[layerIdx][type.key] = remainingQty;
                        searchPartition(typeIdx + 1);
                    }
                    return;
                }

                const startQ = Math.max(minQty, remainingQty - (numLayers - 1 - layerIdx) * maxQty);
                const endQ = Math.min(maxQty, remainingQty - (numLayers - 1 - layerIdx) * minQty);

                for (let q = startQ; q <= endQ && visited <= maxVisits && partitions.length < 5000; q++) {
                    currentPartition[layerIdx][type.key] = q;
                    distribute(layerIdx + 1, remainingQty - q);
                }
            };

            distribute(0, qty);
        };

        searchPartition(0);
        
        // 优先按对称性得分排序，对称性相同时按面积差异排序
        partitions.sort((a, b) => {
            if (Math.abs(a.symmetryScore - b.symmetryScore) > 0.01) {
                return a.symmetryScore - b.symmetryScore;
            }
            return a.diff - b.diff;
        });
        
        return partitions.map(p => p.layers);
    }

    // 辅助函数：2D 稳定回溯求解器（含同类对称破缺剪枝与无字符串枢轴去重）
    solve2D(binW, binH, items, checkStability, supportRatio, deadline = performance.now() + 1500) {
        let solutions = [];
        const placed = [];
        const pool = [...items];

        // backtrack 使用 pop()，这里刻意让小件优先，且同规格连续排列以便对称破缺剪枝。
        pool.sort((a, b) => (b.w2d * b.h2d) - (a.w2d * a.h2d) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

        const totalItemArea = pool.reduce((sum, it) => sum + it.w2d * it.h2d, 0);
        if (totalItemArea > binW * binH + EPS_OVERLAP) {
            return { success: false, solutions: [], nodesVisited: 0 };
        }

        let nodesVisited = 0;
        const maxNodes = 100000;

        const backtrack = () => {
            nodesVisited++;
            if (nodesVisited > maxNodes || (nodesVisited % 128 === 0 && performance.now() > deadline)) return false;

            if (pool.length === 0) {
                solutions = placed.map(p => ({
                    typeKey: p.typeKey,
                    name: p.name,
                    x: p.x,
                    y: p.y,
                    w: p.w,
                    h: p.h,
                    rotationType: p.rotationType,
                    item: p.item
                }));
                return true;
            }

            const item = pool.pop();

            // 同规格对称破缺：若上一个放置的物体规格完全相同，约束后放物体枢轴不早于前者
            let minSameY = -Infinity;
            let minSameX = -Infinity;
            if (placed.length > 0 && placed[placed.length - 1].typeKey === item.key) {
                minSameY = placed[placed.length - 1].y;
                minSameX = placed[placed.length - 1].x;
            }

            const uniquePivots = [{ x: 0, y: 0 }];
            const tryAddPivot = (px, py) => {
                if (px >= binW - EPS_OVERLAP || py >= binH - EPS_OVERLAP) return;
                if (py < minSameY - EPS_OVERLAP) return;
                if (Math.abs(py - minSameY) <= EPS_OVERLAP && px < minSameX - EPS_OVERLAP) return;
                for (let u = 0; u < uniquePivots.length; u++) {
                    if (Math.abs(uniquePivots[u].x - px) < EPS_OVERLAP && Math.abs(uniquePivots[u].y - py) < EPS_OVERLAP) {
                        return;
                    }
                }
                uniquePivots.push({ x: px, y: py });
            };

            if (minSameY > EPS_OVERLAP || (Math.abs(minSameY) <= EPS_OVERLAP && minSameX > EPS_OVERLAP)) {
                uniquePivots.length = 0;
            }

            for (let i = 0; i < placed.length; i++) {
                const p = placed[i];
                tryAddPivot(p.x + p.w, p.y);
                tryAddPivot(p.x, p.y + p.h);
            }

            uniquePivots.sort((a, b) => (a.y !== b.y) ? a.y - b.y : a.x - b.x);

            const isSquare = Math.abs(item.w2d - item.h2d) < 0.01;
            const rotations = isSquare
                ? [{ rw: item.w2d, rh: item.h2d, rot: item.rot3d_0 }]
                : [
                    { rw: item.w2d, rh: item.h2d, rot: item.rot3d_0 },
                    { rw: item.h2d, rh: item.w2d, rot: item.rot3d_2 }
                ];

            for (const r of rotations) {
                for (let pv = 0; pv < uniquePivots.length; pv++) {
                    const pivot = uniquePivots[pv];
                    if (pivot.x + r.rw > binW + EPS_OVERLAP || pivot.y + r.rh > binH + EPS_OVERLAP) continue;

                    // 碰撞冲突检查 (无分配对象，高性能)
                    if (Packer.checkCollision2D(pivot.x, pivot.y, r.rw, r.rh, placed, EPS_OVERLAP)) {
                        continue;
                    }

                    // 2D 支撑性校验
                    if (checkStability && pivot.y > 0) {
                        let supportedWidth = 0;
                        for (let i = 0; i < placed.length; i++) {
                            const p = placed[i];
                            if (Math.abs((p.y + p.h) - pivot.y) < EPS_STABILITY) {
                                const xOverlap = Math.max(0, Math.min(pivot.x + r.rw, p.x + p.w) - Math.max(pivot.x, p.x));
                                supportedWidth += xOverlap;
                            }
                        }
                        if ((supportedWidth / r.rw) < supportRatio) {
                            continue;
                        }
                    }

                    placed.push({
                        typeKey: item.key,
                        name: item.name,
                        x: pivot.x,
                        y: pivot.y,
                        w: r.rw,
                        h: r.rh,
                        rotationType: r.rot,
                        item: item.originalItem
                    });

                    if (backtrack()) return true;

                    placed.pop();
                }
            }

            pool.push(item);
            return false;
        };

        const success = backtrack();
        return { success, solutions, nodesVisited };
    }
}

// 浏览器全局与 Node.js 测试环境双兼容。
if (typeof window !== 'undefined') {
    window.boxesOverlap = boxesOverlap;
    window.Item = Item;
    window.Packer = Packer;
}
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { boxesOverlap, Item, Packer };
}
