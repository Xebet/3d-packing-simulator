# 3D Packing Simulator & Interactive Layout System

[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-0c6b64?style=flat-square&logo=github)](https://Xebet.github.io/3d-packing-simulator/)
[![Tests](https://github.com/Xebet/3d-packing-simulator/actions/workflows/test.yml/badge.svg)](https://github.com/Xebet/3d-packing-simulator/actions/workflows/test.yml)
[![Offline](https://img.shields.io/badge/Offline-Zero%20Dependencies-2858a8?style=flat-square)](LICENSE)
[![License: MIT](https://img.shields.io/badge/License-MIT-1f8a70?style=flat-square)](LICENSE)

[简体中文](README.md) | **English**

A high-performance, responsive 3D bin packing simulator and interactive layout workbench powered by **Three.js** and **parallel multi-core Web Workers**. It runs 100% client-side with zero runtime network dependencies, ships pinned vendor libraries for instant offline use (`index.html`), and deploys seamlessly on GitHub Pages.

> 🌐 **Live Demo (GitHub Pages)**: [https://Xebet.github.io/3d-packing-simulator/](https://Xebet.github.io/3d-packing-simulator/)

---

## 🖥️ Workbench Preview

### Light Theme Workbench
![3D Packing Simulator Light Theme Workbench](docs/screenshots/workbench-light.png)

### Dark Theme CAD Workbench
![3D Packing Simulator Dark Theme CAD Workbench](docs/screenshots/workbench-dark.png)

---

## ⚡ Key Features

### 1. Multi-Core Asynchronous Parallel Packer
* **Background Web Workers**: Offloads packing search to background `Web Workers` scaled via `navigator.hardwareConcurrency` (up to 8 workers, reserving one logical core for the browser UI thread).
* **Responsive & Cancellable Execution**: Search runs in abortable background jobs that cleanly terminate workers and timers on cancel. Environments without Workers gracefully fall back to bounded main-thread trials.
* **Non-Flashing Progress Feedback**: Deferred progress modal avoids visual flicker on sub-second runs while reporting live completion stages for heavy jobs.

### 2. High-Performance Packing Engine
* **Multi-Axis Layer Backtracking Solver (DFS)**: Slices the container along X, Y, or Z common-dimension axes with symmetry breaking and layer memoization for rapid multi-SKU packing.
* **Multi-Start EMS + SWO Heuristics**: Uses Gonçalves & Resende empty maximal space containment pruning, flush-fit / dead-sliver scoring, and Squeaky Wheel Optimization to lower centers of gravity and minimize voids.
* **Stability Check**: Validates geometric bottom contact area (`>= 50%` overlap with boxes underneath) so elevated boxes never float unrealistically.

### 3. Smart Quantity Allocation (`智能配载数量`)
* **Automatic 1:1 Balanced Fallback**: When all SKUs retain default `Ratio = 0` and `Min Qty = 0`, clicking **Smart Allocation** automatically distributes a balanced `1:1` mix sized to fit the container and runs the 3D solver immediately.
* **Inline Per-SKU Rules**: Edit `Ratio` (`配比`) and `Min Qty` (`最少`) directly inside every product card in the sidebar without deleting or recreating items.
* **Non-Destructive Constraint Validation**: Estimates allocation within net payload weight and a 75% safety volume cap before 3D verification; impossible minimum or payload constraints report clear diagnostics without wiping existing quantities.

### 4. Dual-Mode Interactive 3D Workspace
* **Auto Mode**: Computes optimal packings in parallel with a step-by-step animation playback timeline, connected camera presets (`Iso / Front / Top / Side`), grid/wireframe segmented toggles, and shell opacity control.
* **Manual Mode**: Decouples batch insert counts from Auto Mode totals; fills available floor gaps before supported upper levels. Click any box in the 3D scene to reveal the floating quick-control HUD with **3-axis 90° flip buttons (`X`/`Y`/`Z`)**, **90°-snapped world Rotate Gizmo rings (`R`)**, **6-orientation grid**, and keyboard shortcuts.

| Shortcut | Action | Scope |
| --- | --- | --- |
| `G` | Switch Gizmo to 3D Translate mode | Manual Layout Mode |
| `R` | Switch Gizmo to 90°-snapped Rotate rings | Manual Layout Mode |
| `X` / `Y` / `Z` | Flip selected box 90° around X / Y / Z axis | Manual Layout Mode |
| `F` | Gravity drop selected box onto floor/support | Manual Layout Mode |
| `Delete` | Remove selected box from container (10s Undo) | Manual Layout Mode |
| `Esc` | Deselect box or dismiss open modal | Global |

### 5. Lossless Multi-Unit System, Themes & Accessibility
* **Lossless Unit Switching**: Switch length (`mm` / `cm` / `m` / `in` / `ft`) and weight (`g` / `kg` / `lb` / `oz`) units live from the header capsule bar without floating-point drift; volumes automatically format in `L`, `m³`, `in³`, or `ft³`.
* **Light/Dark CAD Themes & Responsive UI**: Follows system appearance by default with live `Light / Dark / System` override persistence, collapsible mobile sidebar configuration, and zero horizontal overflow from `320px` to `1920px+`.
* **Layout Preservation & Undo**: Auto and Manual layouts survive mode switches; deleting SKUs or removing boxes offers a 10-second Undo bar. Strict offline CSP blocks remote connections and inline scripts.

---

## 📂 Project Architecture

* `index.html`: Application skeleton and strict offline Content Security Policy.
* `tokens.css` / `base.css` / `style.css`: Light/dark CAD design tokens, typography hierarchy, and responsive workbench styles.
* `theme.js`: Applies persisted or system theme preference before first paint.
* `units.js`: Lossless length (`mm/cm/m/in/ft`) and weight (`g/kg/lb/oz`) conversion and volume formatting.
* `cargo.js`: Pure inventory validation, 1:1 fallback allocation, and weight/volume constraint checks.
* `packer.js`: Core algorithm module with `Item` 3-axis flip maps, `Packer` multi-axis layer DFS, EMS/SWO heuristics, and manual placement solver.
* `packing-jobs.js`: Cancellable multi-worker orchestrator, bounded fallback, and result verification.
* `tour.js`: Bilingual About dialog and interactive step-by-step guide.
* `app.js`: Workbench controller managing Three.js rendering, gizmo interaction, validation, and UI state.
* `test_suite.html`: 13 integrated browser algorithm tests runnable directly offline.
* `tests/`: Node.js regression suite (49 unit/integration tests), randomized multi-thread test runner (219+72 cases), and Puppeteer E2E suite.
* `vendor/`: Pinned offline Three.js runtime, `OrbitControls`, and `TransformControls`.
* `.github/workflows/test.yml`: GitHub Actions CI matrix running syntax, unit, randomized, and browser verification.

---

## 🛠️ Local Usage & Testing

### Offline Usage
Zero build tools or servers required: clone or download the repository and open `index.html` directly in any modern browser.
```bash
git clone https://github.com/Xebet/3d-packing-simulator.git
cd 3d-packing-simulator
# Open index.html directly in your browser
```

### Running Tests
Open `test_suite.html` in any browser to execute the 13 built-in visual checks, or run the full Node.js 20+ CI test suite:

```bash
npm run check         # Syntax verification across all 7 JS modules
npm test              # 49 Node.js unit & packing regression tests
npm run test:random   # 219 randomized container/SKU trials + 72 alternative searches
```

* **Headless Browser Verification**: With Chrome and `puppeteer-core` available locally or via `PUPPETEER_ROOT` / `CHROME_PATH`, run `npm run test:browser`. See [the randomized test report](docs/randomized-testing.md) and [optimization review](docs/optimization-review.md) for details.

---

## 🔄 Alternative Layouts & Restoring the Best Result

After packing, click **Alternative Layout** (`换一种方案`) next to Smart Allocation to explore another seed, packing order, orientation, and layer split. The status readout compares packed item count, filled volume, and stack height, and **Restore Best** (`恢复最佳方案`) returns to the best result ranked by count, volume, and lower stack height. Editing inputs resets the saved best snapshot.

---

## ⚠️ Limits & Privacy

- Packing uses bounded heuristic searches rather than exhaustive proofs of global optimality; total inventory is capped at 1,000 items.
- Layer backtracking covers up to 128 items and 64 layers before switching to fast greedy search; each worker has a 15-second timeout budget.
- The 50% bottom overlap threshold is a geometric support heuristic and does not replace structural load-bearing or transport safety certification.
- All computations run locally in the browser tab with zero server endpoints or telemetry.

---

## 📖 Core Algorithmic Details

### Volumetric Weight Formula
Computes dimensional weight alongside actual total cargo weight to flag volume-based carrier billing:
$$\text{Dimensional Weight (kg)} = \frac{L(\text{cm}) \times W(\text{cm}) \times H(\text{cm})}{\text{Volumetric Divisor (default 8000)}}$$

### Gravity Support Validation
For any elevated item $i$ at height $y > 0$, bottom overlap against items directly below must satisfy the threshold:
$$\text{Support Ratio} = \frac{\sum \text{Area}(\text{Overlap with supporting items})}{\text{Base Area of Item } i} \ge 0.5$$

---

## 📜 License
Released under the [MIT License](LICENSE).
