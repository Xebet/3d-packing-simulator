'use strict';

/**
 * 关于弹窗与交互式功能导览模块 - tour.js
 */
(function () {
    let currentTourStep = 0;
    let tourResizeHandler = null;
    let tourOpen = false;

    const TOUR_STEPS = [
        {
            element: null,
            titleZh: '欢迎使用 3D 智能装箱模拟器',
            titleEn: 'Welcome to 3D Packing Simulator',
            descZh: '这是一个 100% 离线运行的高性能三维装箱与交互式排布工作台。接下来将快速引导您了解容器配置、单位切换、自动计算与手动翻转排布功能。',
            descEn: 'An offline 3D bin packing workbench powered by parallel Web Workers and Three.js. Let us walk through unit switching, solver controls, and manual 3D flipping.'
        },
        {
            element: '#tour-container-config',
            titleZh: '1. 容器参数与单位切换',
            titleEn: '1. Container Settings & Units',
            descZh: '在此设置容器长宽高、空重、承载上限与泡货系数；顶部导航栏支持实时切换长度单位 (mm / cm / m / in / ft) 与重量单位 (g / kg / lb / oz)。',
            descEn: 'Configure container dimensions, tare weight, payload limit, and volumetric divisor. Use the header selectors to switch length and weight units losslessly.'
        },
        {
            element: '#tour-modes',
            titleZh: '2. 自动与手动双模式',
            titleEn: '2. Auto & Manual Modes',
            descZh: '自动模式调用多核 Worker 并发寻优并支持分步回放；手动模式支持按件/批量放入可用空位，并通过 3D 拖拽手柄与三轴 90° 翻转精调每个模型。',
            descEn: 'Auto mode runs multi-core solvers with step-by-step playback. Manual mode places batches into free gaps and lets you drag, rotate, and flip boxes in 3D.'
        },
        {
            element: '#auto-panel',
            titleZh: '3. 智能计算与多方案对比',
            titleEn: '3. Smart Solver & Alternatives',
            descZh: '可勾选重力支撑校验 (≥ 50%) 与大件优先，一键计算配载数量或执行智能装箱，完成后可点击“换一种方案”对比不同方案并随时恢复最佳方案。',
            descEn: 'Toggle 50% support checks and big-first priority, allocate quantities automatically, run the solver, explore alternative layouts, or restore the best layout.'
        },
        {
            element: '#tour-box-config',
            titleZh: '4. 产品清单管理',
            titleEn: '4. Cargo Inventory',
            descZh: '展开“添加产品规格”可录入产品尺寸、颜色、单重、配比与最少数量；每张产品卡片均支持直接修改配比、最少数量与件数，删除后 10 秒内可撤销，手动模式下可一键放入指定件数。',
            descEn: 'Expand the product editor to add new SKUs. Adjust quantities inline, undo accidental deletions within 10s, or insert batches directly in Manual Mode.'
        },
        {
            element: '#canvas-container',
            titleZh: '5. 三维工作区与快捷操控',
            titleEn: '5. 3D Viewport & Flip Controls',
            descZh: '左键旋转视角、右键平移、滚轮缩放，顶部工具栏支持等轴/正视/俯视/侧视快速切换。手动模式下单击或双击模型可选中，按 G 移动、R 旋转环、X/Y/Z 翻转 90°、F 一键落底。',
            descEn: 'Drag to orbit, right-drag to pan, scroll to zoom, and switch camera presets. In Manual Mode, click a box then use G (move), R (rotate rings), X/Y/Z (90° flip), or F (drop).'
        },
        {
            element: '#about-toggle',
            titleZh: '6. 公式说明与随时重开指南',
            titleEn: '6. Formulas & Reopening This Guide',
            descZh: '点击右上角“关于 / About”可查看泡货折重与支撑率计算公式，也可随时重新打开本使用指南。',
            descEn: 'Open About at any time to review volumetric weight and stability formulas or relaunch this walkthrough.'
        }
    ];

    function initAboutAndTour(deps) {
        const { openOverlay, closeOverlay, writePreference } = deps;
        const aboutToggle = document.getElementById('about-toggle');
        const aboutModal = document.getElementById('about-modal');
        const aboutCloseBtn = document.getElementById('about-close-btn');
        const aboutGithubBtn = document.getElementById('about-github-btn');
        const aboutTabZh = document.getElementById('about-tab-zh');
        const aboutTabEn = document.getElementById('about-tab-en');
        const aboutContentZh = document.getElementById('about-content-zh');
        const aboutContentEn = document.getElementById('about-content-en');
        const aboutTourBtn = document.getElementById('about-tour-btn');

        const tourOverlay = document.getElementById('tour-overlay');
        const tourHighlight = document.getElementById('tour-highlight');
        const tourTooltip = document.getElementById('tour-tooltip');
        const tourSkipBtn = document.getElementById('tour-skip-btn');
        const tourBackBtn = document.getElementById('tour-back-btn');
        const tourNextBtn = document.getElementById('tour-next-btn');

        if (aboutToggle && aboutModal) {
            aboutToggle.addEventListener('click', () => {
                openOverlay('about-modal');
                requestAnimationFrame(() => aboutCloseBtn?.focus());
            });
        }
        if (aboutCloseBtn && aboutModal) {
            aboutCloseBtn.addEventListener('click', () => closeOverlay('about-modal'));
            aboutModal.addEventListener('click', (event) => {
                if (event.target === aboutModal) closeOverlay('about-modal');
            });
        }
        if (aboutTabZh && aboutTabEn && aboutContentZh && aboutContentEn) {
            aboutTabZh.addEventListener('click', () => {
                aboutTabZh.classList.add('active');
                aboutTabEn.classList.remove('active');
                aboutContentZh.style.display = 'flex';
                aboutContentEn.style.display = 'none';
            });
            aboutTabEn.addEventListener('click', () => {
                aboutTabEn.classList.add('active');
                aboutTabZh.classList.remove('active');
                aboutContentEn.style.display = 'flex';
                aboutContentZh.style.display = 'none';
            });
        }
        if (aboutGithubBtn) {
            aboutGithubBtn.addEventListener('click', () => {
                window.open('https://github.com/Xebet/3d-packing-simulator', '_blank', 'noopener,noreferrer');
            });
        }

        function positionTooltip(targetEl) {
            if (!tourTooltip || !tourHighlight) return;
            if (!targetEl) {
                tourTooltip.style.top = '50%';
                tourTooltip.style.left = '50%';
                tourTooltip.style.transform = 'translate(-50%, -50%)';
                tourHighlight.style.width = '0px';
                tourHighlight.style.height = '0px';
                tourHighlight.style.top = '50%';
                tourHighlight.style.left = '50%';
                tourHighlight.style.boxShadow = '0 0 0 9999px var(--overlay-scrim)';
                return;
            }

            const rect = targetEl.getBoundingClientRect();
            const padding = 6;
            tourHighlight.style.top = `${rect.top - padding}px`;
            tourHighlight.style.left = `${rect.left - padding}px`;
            tourHighlight.style.width = `${rect.width + padding * 2}px`;
            tourHighlight.style.height = `${rect.height + padding * 2}px`;
            tourHighlight.style.boxShadow = '0 0 0 9999px var(--overlay-scrim)';

            const tooltipWidth = Math.min(360, window.innerWidth - 32);
            const gap = 14;
            tourTooltip.style.transform = 'none';

            const spaceRight = window.innerWidth - rect.right;
            const spaceLeft = rect.left;
            const spaceBottom = window.innerHeight - rect.bottom;
            let tTop;
            let tLeft;

            if (spaceRight > tooltipWidth + gap) {
                tLeft = rect.right + gap;
                tTop = rect.top + (rect.height - tourTooltip.offsetHeight) / 2;
            } else if (spaceLeft > tooltipWidth + gap) {
                tLeft = rect.left - tooltipWidth - gap;
                tTop = rect.top + (rect.height - tourTooltip.offsetHeight) / 2;
            } else if (spaceBottom > 220) {
                tLeft = rect.left + (rect.width - tooltipWidth) / 2;
                tTop = rect.bottom + gap;
            } else {
                tLeft = rect.left + (rect.width - tooltipWidth) / 2;
                tTop = rect.top - tourTooltip.offsetHeight - gap;
            }

            tLeft = Math.max(12, Math.min(tLeft, window.innerWidth - tooltipWidth - 12));
            tTop = Math.max(12, Math.min(tTop, window.innerHeight - tourTooltip.offsetHeight - 12));
            tourTooltip.style.top = `${tTop}px`;
            tourTooltip.style.left = `${tLeft}px`;
        }

        function showTourStep(index) {
            currentTourStep = index;
            const step = TOUR_STEPS[index];
            const targetEl = step.element ? document.querySelector(step.element) : null;

            const badge = document.getElementById('tour-step-badge');
            const title = document.getElementById('tour-step-title');
            const desc = document.getElementById('tour-step-desc');

            if (badge) badge.textContent = `步骤 ${index + 1} / ${TOUR_STEPS.length} (Step ${index + 1} / ${TOUR_STEPS.length})`;
            if (title) {
                title.textContent = '';
                title.append(document.createTextNode(step.titleZh), document.createElement('br'), document.createTextNode(step.titleEn));
            }
            if (desc) {
                desc.textContent = '';
                const zhP = document.createElement('p');
                zhP.textContent = step.descZh;
                const hr = document.createElement('hr');
                const enP = document.createElement('p');
                enP.textContent = step.descEn;
                desc.append(zhP, hr, enP);
            }

            if (tourBackBtn) tourBackBtn.style.display = index === 0 ? 'none' : 'inline-flex';
            if (tourNextBtn) tourNextBtn.textContent = index === TOUR_STEPS.length - 1 ? '完成 / Finish' : '下一步 / Next';

            tourTooltip?.classList.remove('active');
            if (targetEl) {
                targetEl.scrollIntoView({ block: 'center', inline: 'nearest' });
                setTimeout(() => {
                    positionTooltip(targetEl);
                    tourTooltip?.classList.add('active');
                }, 180);
            } else {
                positionTooltip(null);
                tourTooltip?.classList.add('active');
            }
        }

        function startTour() {
            currentTourStep = 0;
            if (matchMedia('(max-width: 60rem)').matches && !document.body.classList.contains('config-open')) {
                document.getElementById('config-toggle')?.click();
            }
            closeOverlay('about-modal');
            closeOverlay('warning-modal');
            openOverlay('tour-overlay');
            tourOpen = true;
            document.body.style.overflow = 'hidden';
            showTourStep(0);

            tourResizeHandler = () => {
                const step = TOUR_STEPS[currentTourStep];
                const targetEl = step.element ? document.querySelector(step.element) : null;
                positionTooltip(targetEl);
            };
            window.addEventListener('resize', tourResizeHandler);
        }

        function endTour(completed) {
            if (!tourOpen && tourOverlay?.style.display === 'none') return;
            tourOpen = false;
            closeOverlay('tour-overlay');
            document.body.style.overflow = '';
            if (tourResizeHandler) {
                window.removeEventListener('resize', tourResizeHandler);
                tourResizeHandler = null;
            }
            if (completed) writePreference('packing_simulator_tour_completed', 'true');
        }

        window.isTourOpen = () => tourOpen;
        window.closeTour = endTour;

        tourSkipBtn?.addEventListener('click', () => endTour(true));
        tourBackBtn?.addEventListener('click', () => {
            if (currentTourStep > 0) showTourStep(currentTourStep - 1);
        });
        tourNextBtn?.addEventListener('click', () => {
            if (currentTourStep < TOUR_STEPS.length - 1) showTourStep(currentTourStep + 1);
            else endTour(true);
        });
        aboutTourBtn?.addEventListener('click', startTour);
    }

    window.initAboutAndTour = initAboutAndTour;
})();
