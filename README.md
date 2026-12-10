# 3D 智能装箱模拟器与交互式排布系统

[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-0c6b64?style=flat-square&logo=github)](https://Xebet.github.io/3d-packing-simulator/)
[![Tests](https://github.com/Xebet/3d-packing-simulator/actions/workflows/test.yml/badge.svg)](https://github.com/Xebet/3d-packing-simulator/actions/workflows/test.yml)
[![Offline](https://img.shields.io/badge/Offline-Zero%20Dependencies-2858a8?style=flat-square)](LICENSE)
[![License: MIT](https://img.shields.io/badge/License-MIT-1f8a70?style=flat-square)](LICENSE)

**简体中文** | [English](README_EN.md)

基于 **Three.js** 与 **多核并发 Web Workers** 的高性能三维智能装箱模拟与交互式排布工作台。系统采用 100% 纯前端零后端依赖架构，核心运行时依赖已固定收录于仓库中，支持双击 `index.html` 离线使用，也可通过 GitHub Pages 直接在线访问。

> 🌐 **在线体验（GitHub Pages）**：[https://Xebet.github.io/3d-packing-simulator/](https://Xebet.github.io/3d-packing-simulator/)

---

## 🖥️ 工作台预览

### 浅色工作台（Light Theme）
![3D 智能装箱模拟器浅色工作台](docs/screenshots/workbench-light.png)

### 深色 CAD 工作台（Dark Theme）
![3D 智能装箱模拟器深色工作台](docs/screenshots/workbench-dark.png)

---

## ⚡ 核心特性

### 1. 多核异步并行装箱
* **后台并发计算**：依据用户设备逻辑核心数（通过 `navigator.hardwareConcurrency` 动态调度，最多 8 个 Worker，并为浏览器主线程保留 1 个核心）并发寻优，保持界面操作流畅不卡顿。
* **高响应任务生命周期**：支持随时取消计算并立即清理 Worker 与计时器；在不支持 Web Worker 的受限环境中自动回退至有时间预算的两次主线程策略。
* **平滑进度反馈**：超过短时阈值的计算才会展示进度条弹窗，秒级求解直接呈现三维排布结果。

### 2. 高性能混合求解引擎
* **三轴公维分层回溯求解器 (DFS)**：支持 X / Y / Z 三轴公维切片，配合对称破缺剪枝（Symmetry Breaking）与层结果记忆化（Memoization），显著缩短典型多件套求解耗时。
* **多策略启发式与瓶颈前置 (EMS + SWO)**：结合 Gonçalves & Resende 空腔包含剪枝、贴合/细缝启发评分以及 Squeaky Wheel Optimization（瓶颈物品重排序），压低整体重心并减少内部空隙。
* **重力稳定性校验**：实时校核非落地箱体底部与下方支撑表面的投影重叠率（默认需达到 50% 以上），筛除缺乏有效支撑的悬空布局。

### 3. 智能配载数量（`智能配载数量`）
* **1:1 均衡兜底分配**：当清单内所有产品的 `配比` 与 `最少数量` 均保持默认 `0` 时，点击 **智能配载数量** 自动按 `1:1` 均衡比例计算当前容器可装入的最大数量并立即执行三维装箱。
* **卡片行内配置配比与最少**：每张产品卡片均提供直接可编辑的 **配比** 与 **最少** 输入框（如设为 `3:1` 或指定保底至少装入 `2` 件），无需删改重录即可实时调整配载策略。
* **非破坏性约束提示**：结合容器净承载重量与 75% 安全容积预估后再交由 3D 求解器验证；若单件超尺寸或净承重不足 1 件，会明确提示具体原因，**不会清空既有清单数量**。

### 4. 双模式交互式 3D 工作区
* **自动模式**：一键执行多核智能装箱，提供步骤时间轴控制器分步回放装车顺序，视口顶部连体分段控件支持一键切换 `等轴 / 正视 / 俯视 / 侧视` 及网格、纯线框、外壳透明度调节。
* **手动模式**：手动批次放入数量与自动模式库存解耦，优先填充地面相邻空位再尝试稳定堆叠；单击或双击任意 3D 货物即可激活底部悬浮控制条，配合 **X/Y/Z 三轴 90° 快速翻转**、**世界轴 90° 旋转环手柄 (Gizmo)**、**6 种标准朝向直选** 及键盘快捷键完成精细排布。

| 快捷键 | 功能说明 | 适用模式 |
| --- | --- | --- |
| `G` | 切换 3D 移动拖拽手柄 | 手动交互排布 |
| `R` | 切换 3D 旋转环手柄（90° 步进吸附） | 手动交互排布 |
| `X` / `Y` / `Z` | 分别绕前后 (X)、水平 (Y)、左右 (Z) 轴翻转 90° | 手动交互排布 |
| `F` | 对当前选中货物执行一键重力落底 | 手动交互排布 |
| `Delete` | 将当前选中货物移出容器（10 秒内可撤销） | 手动交互排布 |
| `Esc` | 取消当前选中的货物模型或关闭活动弹窗 | 全局 |

### 5. 无损多单位系统、双主题与无障碍支持
* **无损多单位切换**：顶栏胶囊控件实时切换长度单位（`mm` / `cm` / `m` / `in` / `ft`）与重量单位（`g` / `kg` / `lb` / `oz`），内部统一按标准单位 (`cm` / `kg`) 存储，来回切换零浮点漂移；容积自动格式化为 `L` / `m³` / `in³` / `ft³`。
* **双主题记忆与响应式布局**：默认跟随系统明暗主题并支持实时切换浅色/深色（刷写持久化记忆）；窄屏及移动端提供独立配置折叠栏与零横向溢出排版。
* **交互容错与安全性**：自动/手动模式切换保留各自已有布局，误删产品或移出货物后 10 秒内支持一键撤销；启用严格 CSP（禁用外联请求与内联脚本）。

---

## 📂 项目结构

* `index.html`: 页面骨架与离线 CSP 策略定义。
* `tokens.css` / `base.css` / `style.css`: 日夜双主题设计令牌、基础排版规范与工作台响应式样式。
* `theme.js`: 首次绘制前读取并应用主题偏好（默认跟随系统）。
* `units.js`: 无损多单位换算与体积/重量格式化模块 (`mm/cm/m/in/ft`、`g/kg/lb/oz`)。
* `cargo.js`: 清单参数校验、权重/容积约束下 `1:1` 兜底与自定义配比分配引擎。
* `packer.js`: 核心算法模块（包含 `Item` 三轴翻转映射、`Packer` 三轴公维分层回溯、EMS/SWO 求解与手动补位寻优）。
* `packing-jobs.js`: 可取消 Web Worker 并行调度器、超时回退与几何合法性复检。
* `tour.js`: 双语系统说明弹窗与交互式功能导览模块。
* `app.js`: 应用控制器（管理 Three.js 场景生命周期、事件响应、手动交互控制与表单校验）。
* `test_suite.html`: 可直接在浏览器运行的 13 项集成测试页面。
* `tests/`: Node.js 单元测试、随机并发组合测试与真实浏览器端到端回归脚本。
* `vendor/`: 离线运行所需的固定版本 Three.js 核心库及 `OrbitControls` / `TransformControls`。
* `.github/workflows/test.yml`: GitHub Actions 自动化语法、单元、随机组合及浏览器回归测试工作流。

---

## 🛠️ 本地运行与自动化测试

### 本地离线运行
无需安装任何构建工具或服务端环境：克隆仓库或下载源码压缩包后，直接用现代浏览器打开 `index.html` 即可运行。
```bash
git clone https://github.com/Xebet/3d-packing-simulator.git
cd 3d-packing-simulator
# 双击打开 index.html 即可离线使用
```

### 运行测试套件
在浏览器中打开 `test_suite.html` 可直接执行 13 项集成断言；或使用 Node.js 20+ 运行完整 CI 测试矩阵：

```bash
npm run check         # 7 个核心 JS 模块语法检查
npm test              # 49 项 Node.js 单元与算法回归测试
npm run test:random   # 219 组随机尺寸/数量组合 + 72 次换方案并发测试
```

* **浏览器端到端验证**：本机已安装 Chrome 且配备 `puppeteer-core` 时，可执行 `npm run test:browser`（支持 `CHROME_PATH` 与 `PUPPETEER_ROOT` 环境变量）。详情见[随机测试报告](docs/randomized-testing.md)与[优化与复查记录](docs/optimization-review.md)。

---

## 🔄 更换装箱方案与恢复最佳结果

完成智能计算后，可点击 **换一种方案** 使用新随机种子探索不同的装载顺序、箱体姿态与分层组合。工作台侧栏状态条会同步对比当前方案的装载件数、总容积与堆叠高度，并在需要时一键点击 **恢复最佳方案** 回到当前参数组下找到的最优记录（按“件数最多 → 体积最大 → 堆高最低”排序）。修改容器尺寸、产品清单或算法开关会自动重置旧数据的最佳记录。

---

## ⚠️ 使用边界与隐私说明

- 装箱采用有时间/节点预算的启发式搜索，不保证所有组合均达到数学全局最优；清单总件数上限为 1,000 件。
- 分层回溯适用最多 128 件、64 层规模，超大规模输入自动切换至高速贪心策略；单个 Worker 计算超过 15 秒自动超时保护。
- 50% 底面支撑比例属于几何稳定校验规则，不替代实际物理承重、质心校核或运输安全认证。
- 系统全部计算与数据均保留在当前浏览器本地标签页中，无任何服务端接口或远程统计上报。

---

## 📖 核心数学模型

### 泡货与计费重公式
系统自动换算集装容器的体积折算重量并与整箱实重对比，体积重偏大时标注提示按体积泡货计费：
$$\text{体积折算重 (kg)} = \frac{L(\text{cm}) \times W(\text{cm}) \times H(\text{cm})}{\text{泡货系数 (默认 8000)}}$$

### 重力稳定支撑校验
对于非地面放置（$y > 0$）的任意箱体 $i$，其底面与正下方邻接箱体顶面的投影重叠面积占比必须满足设定阈值：
$$\text{支撑面积比例} = \frac{\sum \text{底面重叠面积}}{\text{箱体 } i \text{ 的底面积}} \ge 0.5$$

---

## 📜 开源协议
本项目基于 [MIT 协议](LICENSE) 开源发布。
