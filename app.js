'use strict';

// ==========================================
// 1. 全局状态与配置
// ==========================================
let scene, camera, renderer, orbitControls, transformControls;
let containerMesh, containerEdges, shadowPlane, gridHelper, axesHelper;
let dirLight, pointLight;
let lastBinDimensions = null;
const binWeightSettings = { emptyWeight: 1.5, maxWeight: 21, divisor: 8000 };
let lengthUnit = 'cm';
let weightUnit = 'kg';
let gizmoMode = 'translate';
let currentViewPreset = 'iso';

const SCENE_FLOOR_Y = 0;
const MAX_INVENTORY_QTY = 1000;
const MAX_ITEM_NAME_LENGTH = 80;

let animationFrame = null;
let resizeObserver = null;
let deletedInventory = null;
let deletedPlacement = null;
let inventoryUndoTimer = null;
let placementUndoTimer = null;
let packingController = null;
let bestAutoResult = null;
let solutionAttempt = 0;
let packingSeed = 20260617;
let currentOverlay = null;
const overlayFocus = new Map();
let gizmoJustEnded = false;

// 编辑器草稿规范值 (始终以 cm / kg 保存，切换单位无精度损失)
const editorDraft = { l: 15, w: 10, h: 12, weight: 1.5 };

// 预设产品清单 (尺寸单位 cm，重量单位 kg)
let inventory = [
    { id: 'preset_1', name: '产品A', l: 29, w: 16, h: 8, qty: 9, manualQty: 1, color: '#2858a8', weight: 0.65, ratio: 0, minQty: 0 },
    { id: 'preset_2', name: '产品B', l: 29, w: 13, h: 6, qty: 24, manualQty: 1, color: '#d96b27', weight: 0.37, ratio: 0, minQty: 0 },
    { id: 'preset_3', name: '产品C', l: 29, w: 6, h: 6, qty: 12, manualQty: 1, color: '#1f8a70', weight: 0.19, ratio: 0, minQty: 0 }
];

let placedItems = [];
let selectedPlacedItem = null;
let selectedBoxMesh = null;
let selectionBoxHelper = null;
let activeMode = 'auto';

let autoPackedItems = [];
let autoUnpackedItems = [];
let animationStep = 0;
let animationInterval = null;
let isAnimationPlaying = false;
let renderedItemMeshes = new Map();

const ROTATION_TITLES = ['W-H-D 正立', 'W-D-H 躺卧', 'H-W-D 侧立', 'H-D-W 侧卧', 'D-W-H 平铺', 'D-H-W 横躺'];

// ==========================================
// 2. 基础工具、校验与弹窗管理
// ==========================================
function setWorkspaceStatus(message) {
    const el = document.getElementById('workspace-status');
    if (el) el.textContent = message;
}

function cancelPacking() {
    packingController?.abort();
}

function requestRender() {
    if (renderer && animationFrame === null && !document.hidden) {
        animationFrame = requestAnimationFrame(animateLoop);
    }
}

function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;'
    })[char]);
}

function sceneColor(name) {
    return getComputedStyle(document.body).getPropertyValue('--scene-' + name).trim();
}

function readPreference(key) {
    try { return localStorage.getItem(key); } catch { return null; }
}

function writePreference(key, value) {
    try { localStorage.setItem(key, value); } catch { /* 隐私浏览模式下允许跳过持久化 */ }
}

function getManualBatchQty(item) {
    return item.manualQty !== undefined ? item.manualQty : item.qty;
}

function clearFieldErrors() {
    document.querySelectorAll('.field-error').forEach(el => el.remove());
    document.querySelectorAll('input[aria-invalid="true"]').forEach(input => {
        input.removeAttribute('aria-invalid');
        input.setCustomValidity('');
        input.removeAttribute('aria-describedby');
    });
}

function readNumericInput(id, { min = -Infinity, max = Infinity, integer = false } = {}) {
    const input = document.getElementById(id);
    try {
        const value = Cargo.number(input.value, min, max, integer);
        input.removeAttribute('aria-invalid');
        input.setCustomValidity('');
        document.getElementById(id + '-error')?.remove();
        return value;
    } catch (error) {
        input.setAttribute('aria-invalid', 'true');
        input.setCustomValidity(error.message);
        let helper = document.getElementById(id + '-error');
        if (!helper) {
            helper = document.createElement('span');
            helper.id = id + '-error';
            helper.className = 'field-error';
            input.closest('.input-field')?.appendChild(helper);
        }
        helper.textContent = error.message;
        input.setAttribute('aria-describedby', helper.id);
        input.focus();
        throw new RangeError((input.labels?.[0]?.textContent || id) + '：' + error.message);
    }
}

function readLengthInput(id, minCm, maxCm) {
    const bounds = Units.getBoundsForLength(minCm, maxCm, lengthUnit);
    const displayVal = readNumericInput(id, { min: bounds.min, max: bounds.max });
    const cmVal = Units.fromDisplayLength(displayVal, lengthUnit);
    if (cmVal < minCm && minCm - cmVal < 1e-4) return minCm;
    if (cmVal > maxCm && cmVal - maxCm < 1e-4) return maxCm;
    return cmVal;
}

function readWeightInput(id, minKg, maxKg) {
    const bounds = Units.getBoundsForWeight(minKg, maxKg, weightUnit);
    const displayVal = readNumericInput(id, { min: bounds.min, max: bounds.max });
    const kgVal = Units.fromDisplayWeight(displayVal, weightUnit);
    if (kgVal < minKg && minKg - kgVal < 1e-4) return minKg;
    if (kgVal > maxKg && kgVal - maxKg < 1e-4) return maxKg;
    return kgVal;
}

function invalidateAutoLayout() {
    cancelPacking();
    stopAnimation();
    autoPackedItems = [];
    autoUnpackedItems = [];
    animationStep = 0;
    bestAutoResult = null;
    solutionAttempt = 0;
    packingSeed = 20260617;
    document.getElementById('alternative-pack-btn').disabled = true;
    document.getElementById('restore-best-btn').hidden = true;
    document.getElementById('packing-comparison').textContent = '配置已更新，请重新计算';
    document.getElementById('anim-section').style.display = 'none';
    if (activeMode === 'auto') clearRenderedBoxes();
    setWorkspaceStatus('配置已更新，请重新计算');
}

function openOverlay(id) {
    if (currentOverlay && currentOverlay !== id) closeOverlay(currentOverlay);
    if (currentOverlay !== id) overlayFocus.set(id, document.activeElement);
    currentOverlay = id;
    const modal = document.getElementById(id);
    modal.style.display = id === 'tour-overlay' ? 'block' : 'flex';
    document.querySelector('header').inert = true;
    document.querySelector('main').inert = true;
    requestAnimationFrame(() => {
        if (currentOverlay === id) modal.querySelector('button:not([disabled])')?.focus();
    });
}

function closeOverlay(id) {
    const modal = document.getElementById(id);
    if (!modal || modal.style.display === 'none') return;
    modal.style.display = 'none';
    if (currentOverlay === id) currentOverlay = null;
    document.querySelector('header').inert = false;
    document.querySelector('main').inert = false;
    const target = overlayFocus.get(id);
    if (target?.isConnected && !target.closest('[inert]')) target.focus();
    overlayFocus.delete(id);
}

function showWarningModal(type, title, message, suggestion, listHtml = '') {
    const iconContainer = document.getElementById('modal-icon-container');
    const titleEl = document.getElementById('modal-title');
    const bodyEl = document.getElementById('modal-body-text');

    iconContainer.className = `modal-icon ${type}`;
    if (type === 'error') {
        iconContainer.innerHTML = `
            <svg aria-hidden="true" viewBox="0 0 24 24" style="stroke: var(--danger)">
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="15" y1="9" x2="9" y2="15"></line>
                <line x1="9" y1="9" x2="15" y2="15"></line>
            </svg>
        `;
        titleEl.style.color = 'var(--danger)';
    } else {
        iconContainer.innerHTML = `
            <svg aria-hidden="true" viewBox="0 0 24 24" style="stroke: var(--warning)">
                <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                <line x1="12" y1="9" x2="12" y2="13"></line>
                <line x1="12" y1="17" x2="12.01" y2="17"></line>
            </svg>
        `;
        titleEl.style.color = 'var(--warning)';
    }

    titleEl.innerText = title;
    const parseBold = str => escapeHtml(str || '').replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>').replace(/&lt;(\/?strong)&gt;/g, '<$1>');
    let contentHtml = `<p>${parseBold(message)}</p>`;
    if (listHtml) contentHtml += `<ul class="modal-bullet-list">${listHtml}</ul>`;
    if (suggestion) contentHtml += `<div class="modal-suggestion">${parseBold(suggestion)}</div>`;
    bodyEl.innerHTML = contentHtml;

    openOverlay('warning-modal');
}

// ==========================================
// 3. 单位系统同步与联动
// ==========================================
function applyInputBoundsAndValue(id, canonicalVal, bounds, formattedVal) {
    const input = document.getElementById(id);
    if (!input) return;
    input.min = String(bounds.min);
    input.max = String(bounds.max);
    input.step = String(bounds.step);
    if (canonicalVal !== null && canonicalVal !== undefined) {
        input.value = formattedVal;
    }
}

function syncEditorDraftFromInputs() {
    for (const axis of ['l', 'w', 'h']) {
        const val = Number(document.getElementById('item-' + axis)?.value);
        if (Number.isFinite(val) && val > 0) editorDraft[axis] = Units.fromDisplayLength(val, lengthUnit);
    }
    const wVal = Number(document.getElementById('item-weight')?.value);
    if (Number.isFinite(wVal) && wVal >= 0) editorDraft.weight = Units.fromDisplayWeight(wVal, weightUnit);
}

function syncUnitUI({ preserveDraft = true } = {}) {
    if (preserveDraft) syncEditorDraftFromInputs();

    const lenSelect = document.getElementById('length-unit-select');
    const weightSelect = document.getElementById('weight-unit-select');
    if (lenSelect) lenSelect.value = lengthUnit;
    if (weightSelect) weightSelect.value = weightUnit;

    document.querySelectorAll('.input-unit[data-unit-kind="length"]').forEach(el => { el.textContent = lengthUnit; });
    document.querySelectorAll('.input-unit[data-unit-kind="weight"]').forEach(el => { el.textContent = weightUnit; });

    const unitLabel = document.getElementById('workspace-unit-label');
    if (unitLabel) unitLabel.textContent = `尺寸 ${lengthUnit} / 重量 ${weightUnit}`;

    const binBounds = Units.getBoundsForLength(Cargo.MIN_BIN_CM, Cargo.MAX_DIMENSION_CM, lengthUnit);
    const binDims = lastBinDimensions || { l: 60, w: 40, h: 50 };
    applyInputBoundsAndValue('bin-l', binDims.l, binBounds, Units.formatLength(binDims.l, lengthUnit));
    applyInputBoundsAndValue('bin-w', binDims.w, binBounds, Units.formatLength(binDims.w, lengthUnit));
    applyInputBoundsAndValue('bin-h', binDims.h, binBounds, Units.formatLength(binDims.h, lengthUnit));

    const itemBounds = Units.getBoundsForLength(Cargo.MIN_ITEM_CM, Cargo.MAX_DIMENSION_CM, lengthUnit);
    applyInputBoundsAndValue('item-l', editorDraft.l, itemBounds, Units.formatLength(editorDraft.l, lengthUnit));
    applyInputBoundsAndValue('item-w', editorDraft.w, itemBounds, Units.formatLength(editorDraft.w, lengthUnit));
    applyInputBoundsAndValue('item-h', editorDraft.h, itemBounds, Units.formatLength(editorDraft.h, lengthUnit));

    const emptyWeightBounds = Units.getBoundsForWeight(0, 100000, weightUnit);
    const maxWeightBounds = Units.getBoundsForWeight(0.01, 100000, weightUnit);
    const weightSpec = Units.getWeightSpec(weightUnit);
    const emptyDisplay = Units.formatCleanNumber(Units.toDisplayWeight(binWeightSettings.emptyWeight, weightUnit), Math.max(weightSpec.decimals, 2));
    const maxDisplay = Units.formatCleanNumber(Units.toDisplayWeight(binWeightSettings.maxWeight, weightUnit), Math.max(weightSpec.decimals, 2));
    const itemWeightDisplay = Units.formatCleanNumber(Units.toDisplayWeight(editorDraft.weight, weightUnit), Math.max(weightSpec.decimals, 2));

    applyInputBoundsAndValue('bin-empty-weight', binWeightSettings.emptyWeight, emptyWeightBounds, emptyDisplay);
    applyInputBoundsAndValue('bin-max-weight', binWeightSettings.maxWeight, maxWeightBounds, maxDisplay);
    applyInputBoundsAndValue('item-weight', editorDraft.weight, emptyWeightBounds, itemWeightDisplay);

    clearFieldErrors();
    renderInventoryUI();
    renderPlacedItemsListUI();
    updateManualStatusCard();
    updateManualSliderBounds();
    updateCoordUI();
    updateRotationGridUI();
    updatePackingComparison();
    updateStats();
}

function setLengthUnit(newUnit) {
    if (!Units.isValidLengthUnit(newUnit) || newUnit === lengthUnit) return;
    syncEditorDraftFromInputs();
    lengthUnit = newUnit;
    writePreference('packing_length_unit', lengthUnit);
    syncUnitUI({ preserveDraft: false });
}

function setWeightUnit(newUnit) {
    if (!Units.isValidWeightUnit(newUnit) || newUnit === weightUnit) return;
    syncEditorDraftFromInputs();
    weightUnit = newUnit;
    writePreference('packing_weight_unit', weightUnit);
    syncUnitUI({ preserveDraft: false });
}

// ==========================================
// 4. Three.js 场景、灯光、预设视角与三维拾取
// ==========================================
function disposeMesh(mesh) {
    if (!mesh) return;
    mesh.traverse(child => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
            if (Array.isArray(child.material)) child.material.forEach(m => m?.dispose());
            else child.material.dispose();
        }
    });
}

function stripRotateTrackballHandles(controls) {
    for (const group of [controls._gizmo?.gizmo?.rotate, controls._gizmo?.picker?.rotate]) {
        if (!group) continue;
        for (const child of [...group.children]) {
            if (child.name === 'E' || child.name === 'XYZE') {
                group.remove(child);
                disposeMesh(child);
            }
        }
    }
}

function init3DScene() {
    const container = document.getElementById('canvas-container');
    const width = container.clientWidth || 640;
    const height = container.clientHeight || 480;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(sceneColor('background'));

    camera = new THREE.PerspectiveCamera(45, width / height, 0.5, 2000);
    camera.position.set(70, 70, 100);

    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.setAttribute('aria-label', '三维装箱视图，可使用鼠标或触控旋转与缩放');
    renderer.domElement.setAttribute('role', 'img');
    container.appendChild(renderer.domElement);

    orbitControls = new THREE.OrbitControls(camera, renderer.domElement);
    orbitControls.enableDamping = true;
    orbitControls.dampingFactor = 0.08;
    orbitControls.maxPolarAngle = Math.PI / 2 - 0.02;
    orbitControls.minDistance = 12;
    orbitControls.maxDistance = 500;
    orbitControls.addEventListener('change', requestRender);

    transformControls = new THREE.TransformControls(camera, renderer.domElement);
    transformControls.size = 0.85;
    transformControls.setSpace('world');
    transformControls.setRotationSnap(Math.PI / 2);
    stripRotateTrackballHandles(transformControls);

    transformControls.addEventListener('change', requestRender);
    transformControls.addEventListener('dragging-changed', (event) => {
        orbitControls.enabled = !event.value;
        if (!event.value) {
            gizmoJustEnded = true;
            setTimeout(() => { gizmoJustEnded = false; }, 60);
            if (gizmoMode === 'rotate' && selectedPlacedItem && selectedBoxMesh) {
                commitGizmoRotation();
            }
        }
    });
    transformControls.addEventListener('objectChange', onGizmoDrag);
    scene.add(transformControls);

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.52);
    scene.add(ambientLight);

    dirLight = new THREE.DirectionalLight(0xffffff, 0.72);
    dirLight.position.set(80, 140, 60);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 2048;
    dirLight.shadow.mapSize.height = 2048;
    dirLight.shadow.camera.near = 0.5;
    dirLight.shadow.camera.far = 500;
    const d = 100;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    dirLight.shadow.bias = -0.0005;
    scene.add(dirLight);

    pointLight = new THREE.PointLight(0x6366f1, 0.35, 300);
    pointLight.position.set(-60, 70, -60);
    scene.add(pointLight);

    gridHelper = new THREE.GridHelper(200, 40, sceneColor('grid-major'), sceneColor('grid'));
    gridHelper.position.y = SCENE_FLOOR_Y;
    scene.add(gridHelper);

    axesHelper = new THREE.AxesHelper(24);
    axesHelper.position.set(-28, SCENE_FLOOR_Y + 0.05, -36);
    scene.add(axesHelper);

    const shadowPlaneGeo = new THREE.PlaneGeometry(500, 500);
    const shadowPlaneMat = new THREE.ShadowMaterial({ opacity: 0.14 });
    shadowPlane = new THREE.Mesh(shadowPlaneGeo, shadowPlaneMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = SCENE_FLOOR_Y - 0.05;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    resizeObserver = new ResizeObserver(onWindowResize);
    resizeObserver.observe(container);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) stopAnimation();
        else requestRender();
    });

    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    let pointerDownPos = null;

    const pickBoxAtEvent = (event) => {
        if (activeMode !== 'manual') return;
        const rect = renderer.domElement.getBoundingClientRect();
        mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
        mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(mouse, camera);

        const meshesToIntersect = Array.from(renderedItemMeshes.values());
        const intersects = raycaster.intersectObjects(meshesToIntersect, true);
        if (intersects.length > 0) {
            let clickedMesh = intersects[0].object;
            if (clickedMesh.type === 'LineSegments' && clickedMesh.parent) {
                clickedMesh = clickedMesh.parent;
            }
            for (const [id, mesh] of renderedItemMeshes.entries()) {
                if (mesh === clickedMesh) {
                    selectPlacedItemById(id);
                    return;
                }
            }
        } else {
            selectPlacedItemById(null);
        }
    };

    renderer.domElement.addEventListener('pointerdown', (e) => {
        if (e.button === 0) pointerDownPos = { x: e.clientX, y: e.clientY };
    });
    renderer.domElement.addEventListener('pointerup', (e) => {
        if (!pointerDownPos || e.button !== 0 || activeMode !== 'manual') {
            pointerDownPos = null;
            return;
        }
        const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
        pointerDownPos = null;
        if (dist < 5 && !transformControls.dragging && !gizmoJustEnded && transformControls.axis === null) {
            pickBoxAtEvent(e);
        }
    });
    renderer.domElement.addEventListener('dblclick', (e) => {
        if (activeMode === 'manual') pickBoxAtEvent(e);
    });

    requestRender();
}

function animateLoop() {
    animationFrame = null;
    if (document.hidden || !renderer) return;
    const changed = orbitControls.update();
    renderer.render(scene, camera);
    if (changed) requestRender();
}

function onWindowResize() {
    const container = document.getElementById('canvas-container');
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (!width || !height || !renderer) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    requestRender();
}

function fitCamera(viewPreset = currentViewPreset || 'iso') {
    currentViewPreset = viewPreset;
    document.querySelectorAll('.view-preset-btn').forEach(btn => {
        const active = btn.dataset.view === viewPreset;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
    });
    if (!renderer || !lastBinDimensions) return;
    const { w, h, l } = lastBinDimensions;
    const radius = Math.max(2, Math.hypot(w, h, l) / 2);
    const distance = (radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.18;

    const dirs = {
        iso: new THREE.Vector3(1, 0.85, 1.2),
        front: new THREE.Vector3(0, 0.22, 1.4),
        top: new THREE.Vector3(0, 1.8, 0.14),
        side: new THREE.Vector3(1.4, 0.22, 0)
    };
    const dir = (dirs[viewPreset] || dirs.iso).clone().normalize();

    orbitControls.target.set(0, SCENE_FLOOR_Y + h / 2, 0);
    camera.position.copy(orbitControls.target).add(dir.multiplyScalar(distance));
    camera.near = Math.max(0.1, radius * 0.01);
    camera.far = Math.max(1000, distance * 10);
    camera.updateProjectionMatrix();
    orbitControls.minDistance = Math.max(2, radius * 0.25);
    orbitControls.maxDistance = Math.max(300, distance * 6);
    orbitControls.update();
    requestRender();
}

function updateContainer3D() {
    let l, w, h;
    try {
        l = readLengthInput('bin-l', Cargo.MIN_BIN_CM, Cargo.MAX_DIMENSION_CM);
        w = readLengthInput('bin-w', Cargo.MIN_BIN_CM, Cargo.MAX_DIMENSION_CM);
        h = readLengthInput('bin-h', Cargo.MIN_BIN_CM, Cargo.MAX_DIMENSION_CM);
    } catch (error) {
        showWarningModal('error', '容器参数无效', error.message, '请输入有效的正数尺寸。');
        return;
    }

    const dimensionsChanged = lastBinDimensions &&
        (Math.abs(lastBinDimensions.l - l) > 1e-6 ||
         Math.abs(lastBinDimensions.w - w) > 1e-6 ||
         Math.abs(lastBinDimensions.h - h) > 1e-6);
    lastBinDimensions = { l, w, h };

    if (!scene) {
        updateStats();
        return;
    }

    if (containerMesh) {
        disposeMesh(containerMesh);
        scene.remove(containerMesh);
    }
    if (containerEdges) {
        disposeMesh(containerEdges);
        scene.remove(containerEdges);
    }

    const isWireframeActive = document.getElementById('view-toggle-wireframe').classList.contains('active');
    const opacityValue = isWireframeActive ? 0.0 : (Number(document.getElementById('view-opacity').value) / 100);

    const geometry = new THREE.BoxGeometry(w, h, l);
    const material = new THREE.MeshStandardMaterial({
        color: sceneColor('shell'),
        transparent: true,
        opacity: opacityValue,
        roughness: 0.15,
        metalness: 0.05,
        side: THREE.BackSide,
        depthWrite: false
    });
    containerMesh = new THREE.Mesh(geometry, material);
    containerMesh.position.set(0, SCENE_FLOOR_Y + h / 2, 0);
    scene.add(containerMesh);

    const edgesGeo = new THREE.EdgesGeometry(geometry);
    const edgesMat = new THREE.LineBasicMaterial({ color: sceneColor('edge'), linewidth: 2 });
    containerEdges = new THREE.LineSegments(edgesGeo, edgesMat);
    containerEdges.position.copy(containerMesh.position);
    scene.add(containerEdges);

    const maxDim = Math.max(w, h, l);
    const gridScale = Math.max(0.25, maxDim / 100);
    gridHelper.position.y = SCENE_FLOOR_Y;
    gridHelper.scale.set(gridScale, 1, gridScale);
    shadowPlane.scale.set(gridScale * 2, gridScale * 2, 1);
    shadowPlane.position.y = SCENE_FLOOR_Y - 0.05;

    if (axesHelper) {
        const margin = Math.max(2, maxDim * 0.12);
        const axesScale = Math.max(0.2, (maxDim * 0.35) / 24);
        axesHelper.scale.set(axesScale, axesScale, axesScale);
        axesHelper.position.set(-w / 2 - margin, SCENE_FLOOR_Y + 0.05, -l / 2 - margin);
    }

    if (dirLight) {
        const shadowRange = Math.max(60, maxDim * 1.4);
        dirLight.position.set(maxDim * 1.4, maxDim * 2.2, maxDim * 1.1);
        dirLight.shadow.camera.left = -shadowRange;
        dirLight.shadow.camera.right = shadowRange;
        dirLight.shadow.camera.top = shadowRange;
        dirLight.shadow.camera.bottom = -shadowRange;
        dirLight.shadow.camera.far = Math.max(300, maxDim * 6);
        dirLight.shadow.camera.updateProjectionMatrix();
    }
    if (pointLight) {
        pointLight.position.set(-maxDim, maxDim, -maxDim);
        pointLight.distance = Math.max(200, maxDim * 4);
    }

    orbitControls.target.set(0, SCENE_FLOOR_Y + h / 2, 0);
    updateManualSliderBounds();

    if (dimensionsChanged) {
        invalidateAutoLayout();
        fitCamera();
        if (placedItems.length > 0) {
            placedItems.forEach(item => {
                clampItemPosition(item);
                const mesh = renderedItemMeshes.get(item.id);
                if (mesh) updateMeshPosition(mesh, item);
            });
            checkManualPlacementCollisions();
            renderPlacedItemsListUI();
            updateCoordUI();
            updateRotationGridUI();
        }
    }

    updateStats();
    requestRender();
}

// ==========================================
// 5. 产品清单数据绑定与 UI 操作 (修复 Issue #1)
// ==========================================
function updateInventorySummary() {
    const summaryEl = document.getElementById('inventory-summary');
    if (!summaryEl) return;
    if (activeMode === 'manual') {
        summaryEl.textContent = `${inventory.length} 种 / 已置入 ${placedItems.length} 件`;
    } else {
        const total = inventory.reduce((sum, item) => sum + item.qty, 0);
        summaryEl.textContent = `${inventory.length} 种 / ${total} 件`;
    }
}

function renderInventoryUI() {
    const list = document.getElementById('inventory-items');
    list.innerHTML = inventory.length ? '' : '<p class="empty-list">清单为空。展开“添加产品规格”，加入要装箱的产品。</p>';
    updateInventorySummary();

    inventory.forEach((item, index) => {
        const row = document.createElement('div');
        row.className = 'inventory-item';
        row.style.setProperty('--item-color', item.color);
        const name = escapeHtml(item.name);
        const dimsText = `${Units.formatLength(item.l, lengthUnit)} × ${Units.formatLength(item.w, lengthUnit)} × ${Units.formatLength(item.h, lengthUnit)} ${lengthUnit}`;
        const weightText = Units.formatWeightCompact(item.weight, weightUnit);
        const qtyVal = activeMode === 'manual' ? getManualBatchQty(item) : item.qty;

        row.innerHTML = `
            <div class="item-meta">
                <span class="item-color-indicator"></span>
                <div class="item-details">
                    <span class="item-name" title="${name}">${name}</span>
                    <span class="item-dims">${dimsText} · ${weightText}</span>
                </div>
                <button type="button" class="delete-item-btn" data-index="${index}" aria-label="删除产品 ${name}" title="删除 ${name}">
                    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/></svg>
                </button>
            </div>
            <div class="item-rules">
                <label class="rule-field">
                    <span>配比</span>
                    <input type="number" class="meta-num-input ratio-input" data-index="${index}" value="${item.ratio}" min="0" max="100000" step="1" inputmode="numeric" aria-label="${name} 装箱配比">
                </label>
                <label class="rule-field">
                    <span>最少</span>
                    <input type="number" class="meta-num-input min-qty-input" data-index="${index}" value="${item.minQty}" min="0" max="${MAX_INVENTORY_QTY}" step="1" inputmode="numeric" aria-label="${name} 最少数量">
                </label>
            </div>
            <div class="inventory-actions">
                <div class="item-qty-selector">
                    <button type="button" class="qty-btn dec-btn" data-index="${index}" aria-label="减少 ${name} 数量">−</button>
                    <input type="number" class="qty-input" data-index="${index}" value="${qtyVal}" min="0" max="${MAX_INVENTORY_QTY}" step="1" inputmode="numeric" aria-label="${activeMode === 'manual' ? '本次放入 ' : ''}${name} 数量">
                    <button type="button" class="qty-btn inc-btn" data-index="${index}" aria-label="增加 ${name} 数量">+</button>
                </div>
                ${activeMode === 'manual' ? `<button type="button" class="btn btn-secondary place-one-btn" data-index="${index}" ${qtyVal === 0 ? 'disabled' : ''}>放入${qtyVal}件</button>` : ''}
            </div>`;
        list.appendChild(row);
    });
}

function syncPlaceButton(input) {
    const button = input.closest('.inventory-actions')?.querySelector('.place-one-btn');
    if (!button) return;
    const qty = input.validity.valid ? Number(input.value) : 0;
    const label = `放入${qty}件`;
    if (button.textContent !== label) button.textContent = label;
    button.disabled = qty <= 0;
}

function updateInventoryQuantity(index, value) {
    const item = inventory[index];
    if (!item) return;

    if (activeMode === 'manual') {
        const original = getManualBatchQty(item);
        try {
            item.manualQty = Cargo.number(value, 0, MAX_INVENTORY_QTY, true);
        } catch (error) {
            item.manualQty = original;
            showWarningModal('warning', '数量未更新', error.message);
        }
        const input = document.querySelector(`.qty-input[data-index="${index}"]`);
        if (input) {
            input.value = item.manualQty;
            syncPlaceButton(input);
        }
        updateInventorySummary();
        updateStats();
        return;
    }

    const original = item.qty;
    try {
        item.qty = Cargo.number(value, 0, MAX_INVENTORY_QTY, true);
        Cargo.validateInventory(inventory);
        invalidateAutoLayout();
    } catch (error) {
        item.qty = original;
        showWarningModal('warning', '数量未更新', error.message);
    }
    const input = document.querySelector(`.qty-input[data-index="${index}"]`);
    if (input) input.value = item.qty;
    updateInventorySummary();
    updateStats();
}

function updateInventoryRule(index, field, value) {
    const item = inventory[index];
    if (!item) return;
    const original = item[field];
    const max = field === 'ratio' ? 100000 : MAX_INVENTORY_QTY;
    try {
        item[field] = Cargo.number(value, 0, max, true);
        Cargo.validateInventory(inventory);
    } catch (error) {
        item[field] = original;
        showWarningModal('warning', '配载参数无效', error.message);
    }
    const selector = field === 'ratio' ? '.ratio-input' : '.min-qty-input';
    const input = document.querySelector(`${selector}[data-index="${index}"]`);
    if (input) input.value = item[field];
}

// ==========================================
// 6. 三维渲染盒子物体 (Mesh Helper)
// ==========================================
function createBoxMesh(item) {
    const geometry = new THREE.BoxGeometry(item.rw, item.rh, item.rd);
    const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(item.color),
        roughness: 0.42,
        metalness: 0.08
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const edgesGeo = new THREE.EdgesGeometry(geometry);
    const edgesMat = new THREE.LineBasicMaterial({ color: 0x0f172a, linewidth: 1.5 });
    mesh.add(new THREE.LineSegments(edgesGeo, edgesMat));

    updateMeshPosition(mesh, item);
    return mesh;
}

function updateMeshPosition(mesh, item) {
    const { l: binL, w: binW } = lastBinDimensions;
    const x3d = item.x + item.rw / 2 - binW / 2;
    const y3d = SCENE_FLOOR_Y + item.rh / 2 + item.y;
    const z3d = item.z + item.rd / 2 - binL / 2;
    mesh.position.set(x3d, y3d, z3d);
}

function clearRenderedBoxes() {
    removeSelectionHelper();
    renderedItemMeshes.forEach(mesh => {
        scene?.remove(mesh);
        disposeMesh(mesh);
    });
    renderedItemMeshes.clear();
    if (transformControls) transformControls.detach();
    requestRender();
}

// ==========================================
// 7. 自动装箱模式核心控制逻辑
// ==========================================
async function performParallelPacking(items, binW, binH, binL, options, signal) {
    const configs = [
        { perm: [0, 1, 2], bin: [binW, binH, binL] },
        { perm: [2, 1, 0], bin: [binL, binH, binW] },
        { perm: [1, 0, 2], bin: [binH, binW, binL] },
        { perm: [0, 2, 1], bin: [binW, binL, binH] }
    ];
    let best = null;
    const seen = new Set();

    for (let index = 0; index < configs.length; index++) {
        const config = configs[index];
        if (seen.has(config.bin.join('|'))) continue;
        seen.add(config.bin.join('|'));

        const runOptions = index === 0 ? options : { ...options, excludeSignature: undefined };
        const result = await PackingJobs.run(items, config.bin, runOptions, {
            signal,
            onProgress(value, label) {
                const progress = document.getElementById('loading-progress');
                const pct = (index + value / 100) / configs.length;
                progress.style.transform = 'scaleX(' + pct + ')';
                progress.parentElement.setAttribute('aria-valuenow', String(Math.round(pct * 100)));
                document.getElementById('loading-description').textContent = label + '，姿态 ' + (index + 1) + ' / ' + configs.length;
            }
        });
        if (signal.aborted) throw new DOMException('计算已取消', 'AbortError');
        if (result.noAlternative) continue;

        const packed = result.items.map(item => {
            const pos = [];
            const size = [];
            [item.x, item.y, item.z].forEach((v, i) => { pos[config.perm[i]] = v; });
            [item.rw, item.rh, item.rd].forEach((v, i) => { size[config.perm[i]] = v; });
            const mapped = new Item(item.id, item.name, item.w, item.h, item.d, item.color, item.weight);
            mapped.x = pos[0];
            mapped.y = pos[1];
            mapped.z = pos[2];
            const rotation = Packer.getUniqueOrientations(mapped).find(r =>
                Math.abs(r.rw - size[0]) < 0.001 && Math.abs(r.rh - size[1]) < 0.001 && Math.abs(r.rd - size[2]) < 0.001);
            mapped.setRotation(rotation.rotationType);
            return mapped;
        });

        if (!Packer.validatePackingResult(packed, binW, binH, binL, options.checkStability, options.supportRatio).valid) continue;
        if (options.excludeSignature && Packer.layoutSignature(packed) === options.excludeSignature) continue;
        if (!best || Packer.comparePackings(packed, best.items) > 0) best = { ...result, items: packed };
        if (packed.length === items.length) break;
    }

    if (!best && options.explore) return { noAlternative: true };
    if (!best) throw new Error('未找到有效布局，请检查配置并重试');
    return best;
}

function updatePackingComparison() {
    const el = document.getElementById('packing-comparison');
    if (!el || !bestAutoResult || !autoPackedItems.length) return;
    const metrics = Packer.packingMetrics(autoPackedItems);
    const best = Packer.packingMetrics(bestAutoResult.items);
    const attempt = el.dataset.attempt || '1';
    const seed = el.dataset.seed || String(packingSeed);
    el.textContent =
        `方案 ${attempt}，种子 ${seed}。已装 ${metrics.count} 件，体积 ${Units.formatVolume(metrics.volume, lengthUnit)}，` +
        `堆高 ${Units.formatLength(metrics.height, lengthUnit)} ${lengthUnit}。` +
        `最佳：${best.count} 件 / ${Units.formatVolume(best.volume, lengthUnit)} / ${Units.formatLength(best.height, lengthUnit)} ${lengthUnit}。`;
}

function displayAutoResult(result) {
    stopAnimation();
    autoPackedItems = result.items;
    autoUnpackedItems = result.unpacked;
    clearRenderedBoxes();

    document.getElementById('anim-section').style.display = 'block';
    const slider = document.getElementById('anim-timeline');
    slider.max = autoPackedItems.length;
    animationStep = autoPackedItems.length;
    slider.value = animationStep;

    updateStepUI();
    updateStats();
    showStep(animationStep);

    const isBest = Packer.layoutSignature(autoPackedItems) === Packer.layoutSignature(bestAutoResult.items);
    document.getElementById('restore-best-btn').hidden = isBest;
    const comparisonEl = document.getElementById('packing-comparison');
    comparisonEl.dataset.attempt = String(result.attempt);
    comparisonEl.dataset.seed = String(result.seed);
    updatePackingComparison();
}

async function calculatePacking(explore = false) {
    if (activeMode !== 'auto' || packingController) return;
    stopAnimation();

    let binL, binW, binH;
    try {
        Cargo.validateInventory(inventory);
        binL = readLengthInput('bin-l', Cargo.MIN_BIN_CM, Cargo.MAX_DIMENSION_CM);
        binW = readLengthInput('bin-w', Cargo.MIN_BIN_CM, Cargo.MAX_DIMENSION_CM);
        binH = readLengthInput('bin-h', Cargo.MIN_BIN_CM, Cargo.MAX_DIMENSION_CM);
        const emptyWeight = readWeightInput('bin-empty-weight', 0, 100000);
        const maxWeight = readWeightInput('bin-max-weight', 0.01, 100000);
        const divisor = readNumericInput('bin-divisor', { min: 1, max: 100000 });
        if (maxWeight <= emptyWeight) throw new RangeError('承载上限必须大于箱子空重');
        Object.assign(binWeightSettings, { emptyWeight, maxWeight, divisor });
    } catch (error) {
        showWarningModal('error', '容器参数无效', error.message, '请修正容器尺寸后重试。');
        return;
    }

    const checkStability = document.getElementById('cfg-stability').checked;
    const biggerFirst = document.getElementById('cfg-bigger-first').checked;

    const itemsToPack = [];
    inventory.forEach(inv => {
        for (let i = 0; i < inv.qty; i++) {
            const uniqueId = `auto_${inv.id}_${i}`;
            itemsToPack.push(new Item(uniqueId, inv.name, inv.w, inv.h, inv.l, inv.color, inv.weight));
        }
    });

    if (itemsToPack.length === 0) {
        showWarningModal('warning', '清单为空', '请先添加至少一件产品，再开始装箱。');
        return;
    }

    const previousSignature = Packer.layoutSignature(autoPackedItems);
    const started = performance.now();
    solutionAttempt++;
    packingSeed = explore ? (packingSeed + 0x9e3779b9) >>> 0 : 20260617;

    const controller = new AbortController();
    packingController = controller;
    const button = document.getElementById('run-pack-btn');
    const alternativeButton = document.getElementById('alternative-pack-btn');
    button.disabled = true;
    alternativeButton.disabled = true;
    document.getElementById('restore-best-btn').disabled = true;
    (explore ? alternativeButton : button).setAttribute('aria-busy', 'true');
    setWorkspaceStatus(explore ? '正在搜索其他方案，原布局已保留' : '正在计算装箱方案');
    document.getElementById('loading-progress').style.transform = 'scaleX(0)';
    document.querySelector('.loading-track').setAttribute('aria-valuenow', '0');

    const loadingTimer = setTimeout(() => openOverlay('loading-modal'), 300);
    try {
        const result = await performParallelPacking(itemsToPack, binW, binH, binL, {
            checkStability,
            supportRatio: 0.5,
            biggerFirst,
            seed: packingSeed,
            explore,
            excludeSignature: explore ? previousSignature : undefined
        }, controller.signal);

        if (controller.signal.aborted) return;
        closeOverlay('loading-modal');
        if (result.noAlternative) {
            setWorkspaceStatus('本次搜索未找到不同的有效方案，现有布局已保留');
            return;
        }
        result.attempt = solutionAttempt;
        result.seed = packingSeed;
        const improved = bestAutoResult && Packer.comparePackings(result.items, bestAutoResult.items) > 0;
        if (!bestAutoResult || improved) bestAutoResult = result;
        displayAutoResult(result);

        const elapsed = ((performance.now() - started) / 1000).toFixed(2);
        setWorkspaceStatus((improved ? '找到更优方案' : explore ? '已生成不同方案' : '装箱完成') +
            '，用时 ' + elapsed + ' 秒' + (result.degraded ? '（基础搜索）' : '，已校验边界、碰撞与支撑'));

        if (autoUnpackedItems.length > 0) {
            const unpackedCountMap = new Map();
            autoUnpackedItems.forEach(item => {
                unpackedCountMap.set(item.name, (unpackedCountMap.get(item.name) || 0) + 1);
            });
            const listHtml = Array.from(unpackedCountMap.entries()).map(([name, count]) =>
                `<li class="modal-bullet-item">${escapeHtml(name)}: 未能装入 ${count} 件</li>`
            ).join('');

            showWarningModal(
                'warning',
                '部分货物未能装入',
                `由于产品尺寸超出容器、剩余空间不足或支撑要求未满足，以下产品未能全部装入（已成功装入 ${autoPackedItems.length} 件）：`,
                `建议：您可以适当<strong>减少上述货物的装箱数量</strong>，或者在上方设置中<strong>增大箱子的长宽高尺寸</strong>。`,
                listHtml
            );
        }
    } catch (error) {
        closeOverlay('loading-modal');
        if (error.name !== 'AbortError') {
            setWorkspaceStatus('计算失败，原布局已保留');
            showWarningModal('error', '计算未完成', error.message, '请减少数量或检查浏览器设置后重试。');
        } else {
            setWorkspaceStatus('计算已取消，可以调整参数后重试');
        }
    } finally {
        clearTimeout(loadingTimer);
        if (packingController === controller) packingController = null;
        closeOverlay('loading-modal');
        button.disabled = false;
        button.removeAttribute('aria-busy');
        alternativeButton.removeAttribute('aria-busy');
        alternativeButton.disabled = autoPackedItems.length === 0;
        document.getElementById('restore-best-btn').disabled = false;
    }
}

function showStep(stepCount) {
    for (let i = 0; i < autoPackedItems.length; i++) {
        const item = autoPackedItems[i];
        const hasMesh = renderedItemMeshes.has(item.id);
        if (i < stepCount) {
            if (!hasMesh) {
                const mesh = createBoxMesh(item);
                scene.add(mesh);
                renderedItemMeshes.set(item.id, mesh);
            }
        } else if (hasMesh) {
            const mesh = renderedItemMeshes.get(item.id);
            scene.remove(mesh);
            disposeMesh(mesh);
            renderedItemMeshes.delete(item.id);
        }
    }
    requestRender();
}

function updateStepUI() {
    document.getElementById('step-counter').innerText = `${animationStep} / ${autoPackedItems.length}`;
    document.getElementById('anim-timeline').value = animationStep;
}

function playAnimation() {
    if (isAnimationPlaying) return;
    if (animationStep >= autoPackedItems.length) animationStep = 0;
    isAnimationPlaying = true;
    document.getElementById('anim-play').setAttribute('aria-label', '暂停回放');
    document.getElementById('play-icon').innerHTML = `
        <rect x="6" y="4" width="4" height="16"></rect>
        <rect x="14" y="4" width="4" height="16"></rect>
    `;
    animationInterval = setInterval(() => {
        if (animationStep < autoPackedItems.length) {
            animationStep++;
            showStep(animationStep);
            updateStepUI();
            updateStats();
        } else {
            stopAnimation();
        }
    }, 600);
}

function stopAnimation() {
    isAnimationPlaying = false;
    const playBtn = document.getElementById('anim-play');
    const playIcon = document.getElementById('play-icon');
    if (playBtn) playBtn.setAttribute('aria-label', '播放回放');
    if (playIcon) playIcon.innerHTML = `<polygon points="5 3 19 12 5 21 5 3"></polygon>`;
    if (animationInterval) {
        clearInterval(animationInterval);
        animationInterval = null;
    }
}

// ==========================================
// 8. 手动交互排布、模型翻转与 3D 旋转控制
// ==========================================
async function manuallyPlaceItem(invItem) {
    if (packingController || activeMode !== 'manual') return;
    let quantity;
    try {
        quantity = Cargo.number(getManualBatchQty(invItem), 0, MAX_INVENTORY_QTY, true);
    } catch (error) {
        showWarningModal('warning', '放入数量无效', error.message);
        return;
    }
    if (quantity === 0) return;
    if (placedItems.length + quantity > MAX_INVENTORY_QTY) {
        showWarningModal('warning', '超出数量上限', `本次请求放入 ${quantity} 件，当前最多还可放入 ${MAX_INVENTORY_QTY - placedItems.length} 件。`);
        return;
    }

    const { l: binL, w: binW, h: binH } = lastBinDimensions;
    const checkStability = document.getElementById('cfg-stability')?.checked !== false;
    const prototype = new Item('manual-preview', invItem.name, invItem.w, invItem.h, invItem.l, invItem.color, invItem.weight);
    if (!Packer.getUniqueOrientations(prototype).some(rotation =>
        rotation.rw <= binW && rotation.rh <= binH && rotation.rd <= binL
    )) {
        showWarningModal(
            'error',
            '产品尺寸超出容器',
            `${invItem.name} 在所有旋转方向下都无法放入当前容器。`,
            '请增大容器或调整产品尺寸。'
        );
        return;
    }

    const controller = new AbortController();
    packingController = controller;
    document.querySelectorAll('.place-one-btn').forEach(button => { button.disabled = true; });
    setWorkspaceStatus(`正在放入 ${quantity} 件 ${invItem.name}`);
    document.getElementById('loading-description').textContent = `正在放入 0 / ${quantity} 件`;
    document.getElementById('loading-progress').style.transform = 'scaleX(0)';
    document.querySelector('.loading-track').setAttribute('aria-valuenow', '0');

    const loadingTimer = setTimeout(() => {
        if (!controller.signal.aborted) openOverlay('loading-modal');
    }, 300);

    let added = 0;
    let lastItem = null;
    let lastYield = performance.now();
    try {
        while (added < quantity && placedItems.length < MAX_INVENTORY_QTY && !controller.signal.aborted) {
            const id = `manual_${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`}`;
            const item = new Item(id, invItem.name, invItem.w, invItem.h, invItem.l, invItem.color, invItem.weight);
            const position = Packer.findManualPlacement(item, placedItems, binW, binH, binL, { checkStability });
            if (!position) break;
            item.setRotation(position.rotationType);
            Object.assign(item, position);
            const mesh = createBoxMesh(item);
            scene.add(mesh);
            placedItems.push(item);
            renderedItemMeshes.set(item.id, mesh);
            lastItem = item;
            added++;
            if (performance.now() - lastYield >= 16) {
                document.getElementById('loading-description').textContent = `正在放入 ${added} / ${quantity} 件`;
                document.getElementById('loading-progress').style.transform = `scaleX(${added / quantity})`;
                document.querySelector('.loading-track').setAttribute('aria-valuenow', String(Math.round((added / quantity) * 100)));
                await new Promise(resolve => setTimeout(resolve, 0));
                lastYield = performance.now();
            }
        }
        closeOverlay('loading-modal');
        if (activeMode === 'manual') {
            if (lastItem) selectPlacedItemById(lastItem.id);
            updateInventorySummary();
            setWorkspaceStatus(`${controller.signal.aborted ? '已取消，' : ''}本次已放入 ${added} / ${quantity} 件 ${invItem.name}`);
            if (!controller.signal.aborted && added < quantity) {
                showWarningModal(
                    'warning',
                    '部分物品未能放入',
                    `本次已放入 ${added} / ${quantity} 件，剩余 ${quantity - added} 件未找到满足边界、碰撞与支撑要求的位置。`,
                    '已放入的物品和原有布局已保留；可调整数量、位置或容器尺寸后继续。'
                );
            }
        }
    } catch (error) {
        closeOverlay('loading-modal');
        showWarningModal('error', '批量放入未完成', error.message, `已放入 ${added} 件，原有物品已保留。`);
    } finally {
        clearTimeout(loadingTimer);
        if (packingController === controller) packingController = null;
        closeOverlay('loading-modal');
        document.querySelectorAll('.qty-input').forEach(syncPlaceButton);
        updateStats();
    }
}

function updateManualStatusCard() {
    const statusEl = document.getElementById('manual-status');
    const hud = document.getElementById('manual-selection-hud');
    if (!statusEl) return;

    if (!selectedPlacedItem) {
        statusEl.innerHTML = `<span class="manual-empty-hint">请在 3D 视口单击/双击盒子，或在下方列表中选中模型进行移动与翻转。</span>`;
        if (hud) hud.hidden = true;
        return;
    }

    const safeName = escapeHtml(selectedPlacedItem.name);
    const rwStr = Units.formatLength(selectedPlacedItem.rw, lengthUnit);
    const rhStr = Units.formatLength(selectedPlacedItem.rh, lengthUnit);
    const rdStr = Units.formatLength(selectedPlacedItem.rd, lengthUnit);
    statusEl.innerHTML = `
        <div class="selected-title-row">
            <span class="selected-swatch" style="background-color: ${selectedPlacedItem.color};"></span>
            <span>当前选中: ${safeName}</span>
        </div>
        <div class="selected-dims-line">当前姿态尺寸: ${rwStr} × ${rhStr} × ${rdStr} ${lengthUnit} (宽×高×深)</div>
    `;

    if (hud) {
        hud.hidden = activeMode !== 'manual';
        const hudLabel = document.getElementById('hud-selected-name');
        if (hudLabel) hudLabel.textContent = `${selectedPlacedItem.name} (${rwStr}×${rhStr}×${rdStr} ${lengthUnit})`;
    }
}

function setGizmoMode(mode) {
    gizmoMode = mode === 'rotate' ? 'rotate' : 'translate';
    if (transformControls) {
        transformControls.setMode(gizmoMode);
    }
    const isRotate = gizmoMode === 'rotate';
    for (const [id, active] of [
        ['gizmo-mode-translate', !isRotate],
        ['gizmo-mode-rotate', isRotate],
        ['hud-gizmo-translate', !isRotate],
        ['hud-gizmo-rotate', isRotate]
    ]) {
        const btn = document.getElementById(id);
        if (btn) {
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', String(active));
        }
    }
    requestRender();
}

function createSelectionHelper(mesh) {
    removeSelectionHelper();
    const edgesGeo = new THREE.EdgesGeometry(mesh.geometry);
    const edgesMat = new THREE.LineBasicMaterial({ color: 0x06b6d4, linewidth: 3 });
    selectionBoxHelper = new THREE.LineSegments(edgesGeo, edgesMat);
    selectionBoxHelper.scale.set(1.02, 1.02, 1.02);
    mesh.add(selectionBoxHelper);
}

function removeSelectionHelper() {
    if (selectionBoxHelper) {
        selectionBoxHelper.parent?.remove(selectionBoxHelper);
        disposeMesh(selectionBoxHelper);
    }
    selectionBoxHelper = null;
}

function selectPlacedItemById(id) {
    if (selectedPlacedItem) requestRender();

    if (id === null) {
        selectedPlacedItem = null;
        selectedBoxMesh = null;
        transformControls?.detach();
        removeSelectionHelper();
        document.getElementById('manual-coords-group').style.display = 'none';
        updateManualStatusCard();
        renderPlacedItemsListUI();
        checkManualPlacementCollisions();
        requestRender();
        return;
    }

    selectedPlacedItem = placedItems.find(item => item.id === id) || null;
    selectedBoxMesh = renderedItemMeshes.get(id) || null;

    if (selectedPlacedItem && selectedBoxMesh) {
        transformControls.attach(selectedBoxMesh);
        transformControls.setMode(gizmoMode);
        createSelectionHelper(selectedBoxMesh);
        document.getElementById('manual-coords-group').style.display = 'block';
        updateManualStatusCard();
        updateManualSliderBounds();
        updateCoordUI();
        updateRotationGridUI();
        renderPlacedItemsListUI();
        checkManualPlacementCollisions();
    }
}

function updateManualSliderBounds() {
    if (!selectedPlacedItem || activeMode !== 'manual' || !lastBinDimensions) return;
    const { l: binL, w: binW, h: binH } = lastBinDimensions;
    const spec = Units.getLengthSpec(lengthUnit);

    const bounds = [
        ['slider-x', Math.max(0, Units.toDisplayLength(binW - selectedPlacedItem.rw, lengthUnit))],
        ['slider-y', Math.max(0, Units.toDisplayLength(binH - selectedPlacedItem.rh, lengthUnit))],
        ['slider-z', Math.max(0, Units.toDisplayLength(binL - selectedPlacedItem.rd, lengthUnit))]
    ];

    for (const [id, maxDisplay] of bounds) {
        const slider = document.getElementById(id);
        if (!slider) continue;
        slider.min = '0';
        slider.max = Units.formatCleanNumber(maxDisplay, 4);
        slider.step = String(spec.sliderStep);
    }
}

function updateRotationGridUI() {
    const buttons = document.querySelectorAll('.rotation-btn');
    if (!buttons.length) return;
    const bin = lastBinDimensions || { w: 40, h: 50, l: 60 };
    buttons.forEach(btn => {
        const rot = Number(btn.dataset.rot);
        if (selectedPlacedItem) {
            const [rw, rh, rd] = selectedPlacedItem.getRotatedDimensions(rot);
            const fits = rw <= bin.w + 1e-6 && rh <= bin.h + 1e-6 && rd <= bin.l + 1e-6;
            const dims = `${Units.formatLength(rw, lengthUnit)}×${Units.formatLength(rh, lengthUnit)}×${Units.formatLength(rd, lengthUnit)}`;
            btn.innerHTML = `<span class="rot-label">${ROTATION_TITLES[rot] || rot}</span><span class="rot-dims">${dims}</span>`;
            btn.classList.toggle('active', rot === selectedPlacedItem.rotationType);
            btn.classList.toggle('out-of-bounds', !fits);
            btn.setAttribute('aria-pressed', String(rot === selectedPlacedItem.rotationType));
            btn.title = fits ? `${ROTATION_TITLES[rot]} (${dims} ${lengthUnit})` : '此朝向超出当前容器尺寸';
        } else {
            btn.classList.remove('active', 'out-of-bounds');
            btn.setAttribute('aria-pressed', 'false');
        }
    });
}

function updateCoordUI() {
    if (!selectedPlacedItem) return;

    const xDisp = Units.toDisplayLength(selectedPlacedItem.x, lengthUnit);
    const yDisp = Units.toDisplayLength(selectedPlacedItem.y, lengthUnit);
    const zDisp = Units.toDisplayLength(selectedPlacedItem.z, lengthUnit);

    document.getElementById('slider-x').value = Units.formatCleanNumber(xDisp, 4);
    document.getElementById('slider-y').value = Units.formatCleanNumber(yDisp, 4);
    document.getElementById('slider-z').value = Units.formatCleanNumber(zDisp, 4);

    document.getElementById('val-x').innerText = `${Units.formatLength(selectedPlacedItem.x, lengthUnit)} ${lengthUnit}`;
    document.getElementById('val-y').innerText = `${Units.formatLength(selectedPlacedItem.y, lengthUnit)} ${lengthUnit}`;
    document.getElementById('val-z').innerText = `${Units.formatLength(selectedPlacedItem.z, lengthUnit)} ${lengthUnit}`;

    const row = [...document.querySelectorAll('.manual-item-row')].find(r => r.dataset.itemId === selectedPlacedItem.id);
    if (row) {
        row.querySelector('.manual-item-coords').textContent =
            `x:${Units.formatLength(selectedPlacedItem.x, lengthUnit)} y:${Units.formatLength(selectedPlacedItem.y, lengthUnit)} z:${Units.formatLength(selectedPlacedItem.z, lengthUnit)}`;
    }

    updateRotationGridUI();
}

function clampItemPosition(item) {
    const { l: binL, w: binW, h: binH } = lastBinDimensions;
    item.x = Math.max(0, Math.min(item.x, binW - item.rw));
    item.y = Math.max(0, Math.min(item.y, binH - item.rh));
    item.z = Math.max(0, Math.min(item.z, binL - item.rd));
}

function applyItemRotation(rot, { keepCenter = true } = {}) {
    if (!selectedPlacedItem || !selectedBoxMesh) return false;
    const [rw, rh, rd] = selectedPlacedItem.getRotatedDimensions(rot);
    if (rw > lastBinDimensions.w + 1e-6 || rh > lastBinDimensions.h + 1e-6 || rd > lastBinDimensions.l + 1e-6) {
        showWarningModal('warning', '此朝向超出容器', '当前模型在此朝向下尺寸大于容器空间，请选择其他翻转方向或增大容器。');
        return false;
    }

    const centerX = selectedPlacedItem.x + selectedPlacedItem.rw / 2;
    const centerZ = selectedPlacedItem.z + selectedPlacedItem.rd / 2;

    removeSelectionHelper();
    selectedPlacedItem.setRotation(rot);

    if (keepCenter) {
        selectedPlacedItem.x = centerX - selectedPlacedItem.rw / 2;
        selectedPlacedItem.z = centerZ - selectedPlacedItem.rd / 2;
    }
    clampItemPosition(selectedPlacedItem);

    scene.remove(selectedBoxMesh);
    disposeMesh(selectedBoxMesh);

    const newMesh = createBoxMesh(selectedPlacedItem);
    scene.add(newMesh);
    renderedItemMeshes.set(selectedPlacedItem.id, newMesh);
    selectedBoxMesh = newMesh;

    transformControls.attach(selectedBoxMesh);
    transformControls.setMode(gizmoMode);
    createSelectionHelper(selectedBoxMesh);

    updateManualStatusCard();
    updateManualSliderBounds();
    updateCoordUI();
    checkManualPlacementCollisions();
    updateStats();
    requestRender();
    return true;
}

function flipSelectedItem(axis) {
    if (!selectedPlacedItem || activeMode !== 'manual') return false;
    const nextRot = Item.getFlippedRotation(selectedPlacedItem.rotationType, axis);
    return applyItemRotation(nextRot, { keepCenter: true });
}

function commitGizmoRotation() {
    if (!selectedPlacedItem || !selectedBoxMesh) return;
    const q = selectedBoxMesh.quaternion;
    const vx = new THREE.Vector3(selectedPlacedItem.rw, 0, 0).applyQuaternion(q);
    const vy = new THREE.Vector3(0, selectedPlacedItem.rh, 0).applyQuaternion(q);
    const vz = new THREE.Vector3(0, 0, selectedPlacedItem.rd).applyQuaternion(q);
    const targetRw = Math.abs(vx.x) + Math.abs(vy.x) + Math.abs(vz.x);
    const targetRh = Math.abs(vx.y) + Math.abs(vy.y) + Math.abs(vz.y);
    const targetRd = Math.abs(vx.z) + Math.abs(vy.z) + Math.abs(vz.z);
    const targetRot = Item.findRotationForDimensions(selectedPlacedItem, targetRw, targetRh, targetRd);

    selectedBoxMesh.quaternion.identity();
    if (targetRot !== selectedPlacedItem.rotationType) {
        applyItemRotation(targetRot, { keepCenter: true });
    } else {
        updateMeshPosition(selectedBoxMesh, selectedPlacedItem);
        requestRender();
    }
}

function onCoordSliderChange() {
    if (!selectedPlacedItem || !selectedBoxMesh) return;
    const x = Units.fromDisplayLength(parseFloat(document.getElementById('slider-x').value), lengthUnit);
    const y = Units.fromDisplayLength(parseFloat(document.getElementById('slider-y').value), lengthUnit);
    const z = Units.fromDisplayLength(parseFloat(document.getElementById('slider-z').value), lengthUnit);

    selectedPlacedItem.x = x;
    selectedPlacedItem.y = y;
    selectedPlacedItem.z = z;
    clampItemPosition(selectedPlacedItem);

    updateMeshPosition(selectedBoxMesh, selectedPlacedItem);
    updateCoordUI();
    checkManualPlacementCollisions();
    requestRender();
}

function onGizmoDrag() {
    if (!selectedPlacedItem || !selectedBoxMesh) return;
    if (gizmoMode === 'rotate') {
        requestRender();
        return;
    }

    const { l: binL, w: binW, h: binH } = lastBinDimensions;
    const snapCm = Units.getLengthSpec(lengthUnit).snapCm;

    let rx = selectedBoxMesh.position.x - selectedPlacedItem.rw / 2 + binW / 2;
    let ry = selectedBoxMesh.position.y - selectedPlacedItem.rh / 2 - SCENE_FLOOR_Y;
    let rz = selectedBoxMesh.position.z - selectedPlacedItem.rd / 2 + binL / 2;

    rx = Math.round(rx / snapCm) * snapCm;
    ry = Math.round(ry / snapCm) * snapCm;
    rz = Math.round(rz / snapCm) * snapCm;

    selectedPlacedItem.x = Math.max(0, Math.min(rx, binW - selectedPlacedItem.rw));
    selectedPlacedItem.y = Math.max(0, Math.min(ry, binH - selectedPlacedItem.rh));
    selectedPlacedItem.z = Math.max(0, Math.min(rz, binL - selectedPlacedItem.rd));

    updateMeshPosition(selectedBoxMesh, selectedPlacedItem);
    updateCoordUI();
    checkManualPlacementCollisions();
    updateStats();
}

function dropSelectedPlacedItem() {
    if (!selectedPlacedItem || !selectedBoxMesh) return;
    const landingY = Packer.getGravityDropY(
        selectedPlacedItem,
        placedItems,
        lastBinDimensions.h,
        { maxLandingY: selectedPlacedItem.y }
    );
    if (landingY !== null) {
        selectedPlacedItem.y = landingY;
        updateMeshPosition(selectedBoxMesh, selectedPlacedItem);
        updateCoordUI();
        checkManualPlacementCollisions();
        updateStats();
    }
}

function removeSelectedPlacedItem() {
    if (!selectedPlacedItem) return;
    const id = selectedPlacedItem.id;
    deletedPlacement = selectedPlacedItem;
    document.getElementById('placement-undo').hidden = false;
    clearTimeout(placementUndoTimer);
    placementUndoTimer = setTimeout(() => {
        deletedPlacement = null;
        document.getElementById('placement-undo').hidden = true;
    }, 10000);

    placedItems = placedItems.filter(item => item.id !== id);
    const mesh = renderedItemMeshes.get(id);
    if (mesh) {
        scene.remove(mesh);
        disposeMesh(mesh);
        renderedItemMeshes.delete(id);
    }

    selectPlacedItemById(null);
    updateInventorySummary();
    renderPlacedItemsListUI();
    checkManualPlacementCollisions();
    updateStats();
}

function checkManualPlacementCollisions() {
    if (!lastBinDimensions) return;
    const { l: binL, w: binW, h: binH } = lastBinDimensions;
    const invalidIds = new Set();

    const result = Packer.validatePackingResult(placedItems, binW, binH, binL, document.getElementById('cfg-stability').checked, 0.5);
    for (const error of result.errors) {
        if (error.item) invalidIds.add(error.item.id);
        if (error.itemA) invalidIds.add(error.itemA.id);
        if (error.itemB) invalidIds.add(error.itemB.id);
    }

    document.querySelector('#collision-alert .alert-banner-text').textContent =
        `布局无效：${invalidIds.size} 件存在重叠、越界或支撑不足，请调整`;

    for (const item of placedItems) {
        updatePlacedBoxVisual(item, invalidIds.has(item.id));
    }

    const alertBanner = document.getElementById('collision-alert');
    alertBanner.style.display = invalidIds.size > 0 ? 'flex' : 'none';
}

function updatePlacedBoxVisual(item, isColliding) {
    const mesh = renderedItemMeshes.get(item.id);
    if (!mesh) return;
    if (isColliding) {
        mesh.material.color.setHex(0xef4444);
        mesh.material.transparent = true;
        mesh.material.opacity = 0.65;
        mesh.material.roughness = 0.8;
    } else {
        mesh.material.color.set(new THREE.Color(item.color));
        mesh.material.transparent = false;
        mesh.material.opacity = 1.0;
        mesh.material.roughness = 0.42;
    }
    requestRender();
}

function renderPlacedItemsListUI() {
    const listDiv = document.getElementById('manual-placed-items');
    if (!listDiv) return;
    listDiv.innerHTML = placedItems.length ? '' : '<p class="empty-list">容器内还没有物品。点击清单中的“放入X件”开始排布。</p>';

    placedItems.forEach(item => {
        const div = document.createElement('div');
        const isSelected = selectedPlacedItem && selectedPlacedItem.id === item.id;
        const safeName = escapeHtml(item.name);
        div.className = `manual-item-row ${isSelected ? 'selected' : ''}`;
        div.dataset.itemId = item.id;
        div.tabIndex = 0;
        div.setAttribute('role', 'button');
        div.setAttribute('aria-pressed', String(Boolean(isSelected)));
        div.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                selectPlacedItemById(item.id);
            }
        });
        div.innerHTML = `
            <div class="manual-item-title">
                <span class="manual-item-dot" style="background-color: ${item.color};"></span>
                <span class="manual-item-name">${safeName}</span>
            </div>
            <span class="manual-item-coords">x:${Units.formatLength(item.x, lengthUnit)} y:${Units.formatLength(item.y, lengthUnit)} z:${Units.formatLength(item.z, lengthUnit)}</span>
        `;
        div.addEventListener('click', () => selectPlacedItemById(item.id));
        listDiv.appendChild(div);
    });
}

// ==========================================
// 9. 实时数据统计与配载分配
// ==========================================
function updateStats() {
    const { l: binL, w: binW, h: binH } = lastBinDimensions || { l: 60, w: 40, h: 50 };
    const containerVolCc = binL * binW * binH;
    document.getElementById('stat-container-vol').innerText = Units.formatVolume(containerVolCc, lengthUnit);

    let activeItems = [];
    let unpackCount = 0;
    if (activeMode === 'auto') {
        activeItems = autoPackedItems.slice(0, animationStep);
        unpackCount = autoUnpackedItems.length;
    } else {
        activeItems = placedItems;
    }

    document.getElementById('viewport-empty').hidden = activeItems.length > 0;
    if (renderer) renderer.shadowMap.enabled = activeItems.length <= 200;

    let packedVolCc = 0;
    activeItems.forEach(item => { packedVolCc += item.rw * item.rh * item.rd; });
    document.getElementById('stat-packed-vol').innerText = Units.formatVolume(packedVolCc, lengthUnit);

    const freeVolCc = Math.max(0, containerVolCc - packedVolCc);
    document.getElementById('stat-free-vol').innerText = Units.formatVolume(freeVolCc, lengthUnit);

    const utilization = containerVolCc > 0 ? (packedVolCc / containerVolCc) * 100 : 0;
    const circle = document.getElementById('efficiency-circle');
    const textCircle = document.getElementById('efficiency-val-circle');
    const statusText = document.getElementById('efficiency-status-text');

    circle.style.strokeDashoffset = 220 - (220 * Math.min(100, utilization)) / 100;
    textCircle.innerText = `${utilization.toFixed(1)}%`;

    if (activeItems.length === 0) {
        statusText.innerText = '暂无货物';
        statusText.style.color = 'var(--text-secondary)';
    } else if (utilization < 40) {
        statusText.innerText = '装载空旷';
        statusText.style.color = 'var(--warning)';
    } else if (utilization < 75) {
        statusText.innerText = '利用良好';
        statusText.style.color = 'var(--primary)';
    } else {
        statusText.innerText = '高效满载';
        statusText.style.color = 'var(--success)';
    }

    const totalInventoryQty = inventory.reduce((sum, i) => sum + i.qty, 0);
    document.getElementById('stat-packed-count').innerText = activeMode === 'auto'
        ? `${activeItems.length} / ${totalInventoryQty} 个`
        : `${activeItems.length} 个`;

    const warningSection = document.getElementById('warning-section');
    if (activeMode === 'auto' && unpackCount > 0) {
        warningSection.style.display = 'flex';
        document.getElementById('warning-text').innerText =
            `共有 ${unpackCount} 件货物由于尺寸超限、空间限制或支撑性校验未通过，未能成功装入。请适当调整容器尺寸或减少配置。`;
    } else {
        warningSection.style.display = 'none';
    }

    const { emptyWeight: binEmptyWeight, maxWeight: binMaxWeight, divisor: binDivisor } = binWeightSettings;
    let totalWeight = binEmptyWeight;
    activeItems.forEach(item => { totalWeight += parseFloat(item.weight) || 0; });

    const vTotalWeight = document.getElementById('v-total-weight');
    if (vTotalWeight) {
        const overText = totalWeight > binMaxWeight
            ? `（超重 ${Units.formatWeight(totalWeight - binMaxWeight, weightUnit)}）`
            : '';
        vTotalWeight.innerText = `${Units.formatWeight(totalWeight, weightUnit)} / ${Units.formatWeight(binMaxWeight, weightUnit)}${overText}`;
        vTotalWeight.classList.toggle('danger-weight', totalWeight > binMaxWeight);
    }

    const dimWeightKg = binDivisor > 0 ? containerVolCc / binDivisor : 0;
    const vDimWeight = document.getElementById('v-dim-weight');
    if (vDimWeight) {
        let dimHtml = escapeHtml(Units.formatWeight(dimWeightKg, weightUnit));
        if (dimWeightKg > totalWeight) {
            dimHtml += ` <span class="dim-billing-tag">(按体积泡货计费)</span>`;
        }
        vDimWeight.innerHTML = dimHtml;
    }

    const vLoadedDetails = document.getElementById('v-loaded-details');
    if (vLoadedDetails) {
        const counts = new Map();
        activeItems.forEach(item => { counts.set(item.name, (counts.get(item.name) || 0) + 1); });
        const details = Array.from(counts.entries()).map(([name, count]) => `${name}×${count}`).join(', ');
        vLoadedDetails.innerText = details || '暂无货物';
    }
}

function solveCargoQuantities() {
    try {
        const usedBalancedFallback = !Cargo.hasExplicitRules(inventory);
        const quantities = Cargo.allocate(inventory, {
            l: readLengthInput('bin-l', Cargo.MIN_BIN_CM, Cargo.MAX_DIMENSION_CM),
            w: readLengthInput('bin-w', Cargo.MIN_BIN_CM, Cargo.MAX_DIMENSION_CM),
            h: readLengthInput('bin-h', Cargo.MIN_BIN_CM, Cargo.MAX_DIMENSION_CM),
            emptyWeight: readWeightInput('bin-empty-weight', 0, 100000),
            maxWeight: readWeightInput('bin-max-weight', 0.01, 100000)
        });
        invalidateAutoLayout();
        inventory.forEach((item, i) => { item.qty = quantities[i]; });
        renderInventoryUI();
        updateStats();
        document.getElementById('packing-comparison').textContent = usedBalancedFallback
            ? '未设置配比/最少数量，已按 1:1 均衡分配数量并验证三维排布…'
            : '已按自定义配比与最少数量分配件数并验证三维排布…';
        document.getElementById('run-pack-btn').click();
    } catch (error) {
        showWarningModal('error', '配载数量未更新', error.message, '请检查尺寸、重量、配比和最少数量。');
    }
}

// ==========================================
// 10. 主题同步与模式切换
// ==========================================
function syncThreeTheme() {
    if (!scene) return;
    scene.background.set(sceneColor('background'));

    if (gridHelper) {
        scene.remove(gridHelper);
        disposeMesh(gridHelper);
        gridHelper = new THREE.GridHelper(200, 40, sceneColor('grid-major'), sceneColor('grid'));
        gridHelper.position.y = SCENE_FLOOR_Y;
        const maxDim = Math.max(lastBinDimensions?.w || 40, lastBinDimensions?.h || 50, lastBinDimensions?.l || 60);
        const gridScale = Math.max(0.25, maxDim / 100);
        gridHelper.scale.set(gridScale, 1, gridScale);
        gridHelper.visible = document.getElementById('view-toggle-grid').classList.contains('active');
        scene.add(gridHelper);
    }

    if (containerMesh) containerMesh.material.color.set(sceneColor('shell'));
    if (containerEdges) containerEdges.material.color.set(sceneColor('edge'));
    requestRender();
}

function switchMode(mode) {
    if (activeMode === mode) return;

    cancelPacking();
    activeMode = mode;
    stopAnimation();
    clearRenderedBoxes();

    const tabAuto = document.getElementById('tab-auto');
    const tabManual = document.getElementById('tab-manual');
    const autoPanel = document.getElementById('auto-panel');
    const manualPanel = document.getElementById('manual-panel');
    const qtyLabel = document.getElementById('qty-field-label');
    const qtyInput = document.getElementById('item-qty');
    const hud = document.getElementById('manual-selection-hud');

    if (mode === 'auto') {
        tabAuto.classList.add('active');
        tabAuto.setAttribute('aria-selected', 'true');
        tabManual.classList.remove('active');
        tabManual.setAttribute('aria-selected', 'false');
        autoPanel.style.display = 'block';
        manualPanel.style.display = 'none';
        if (qtyLabel) qtyLabel.textContent = '数量 (Qty)';
        if (qtyInput && qtyInput.value === '1') qtyInput.value = '8';
        if (hud) hud.hidden = true;

        selectedPlacedItem = null;
        selectedBoxMesh = null;
        document.getElementById('collision-alert').style.display = 'none';
        document.getElementById('anim-section').style.display = autoPackedItems.length ? 'block' : 'none';
        showStep(animationStep);
    } else {
        tabAuto.classList.remove('active');
        tabAuto.setAttribute('aria-selected', 'false');
        tabManual.classList.add('active');
        tabManual.setAttribute('aria-selected', 'true');
        autoPanel.style.display = 'none';
        manualPanel.style.display = 'block';
        if (qtyLabel) qtyLabel.textContent = '每次放入';
        if (qtyInput && qtyInput.value === '8') qtyInput.value = '1';

        placedItems.forEach(item => {
            const mesh = createBoxMesh(item);
            scene.add(mesh);
            renderedItemMeshes.set(item.id, mesh);
        });
        selectPlacedItemById(null);
        renderPlacedItemsListUI();
    }

    tabAuto.tabIndex = mode === 'auto' ? 0 : -1;
    tabManual.tabIndex = mode === 'manual' ? 0 : -1;
    const url = new URL(location.href);
    if (mode === 'manual') url.searchParams.set('mode', 'manual');
    else url.searchParams.delete('mode');
    history.replaceState(null, '', url);

    setWorkspaceStatus(mode === 'auto'
        ? '自动装箱，配置后开始计算'
        : '手动排布：单击选中模型，G 移动 / R 旋转环 / X·Y·Z 翻转 90°');

    renderInventoryUI();
    updateStats();
    requestRender();
}

// ==========================================
// 11. 事件绑定与启动初始化
// ==========================================
function bindEvents() {
    document.addEventListener('keydown', event => {
        if (event.key === 'Tab' && currentOverlay) {
            const modal = document.getElementById(currentOverlay);
            const nodes = [...modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"], a[href]')]
                .filter(node => node.getClientRects().length);
            if (!nodes.length) return;
            const first = nodes[0];
            const last = nodes[nodes.length - 1];
            if (event.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
                event.preventDefault();
                first.focus();
            }
            return;
        }

        if (event.key === 'Escape') {
            if (packingController) { cancelPacking(); return; }
            if (document.getElementById('warning-modal').style.display !== 'none') {
                closeOverlay('warning-modal');
            } else if (document.getElementById('about-modal')?.style.display !== 'none') {
                closeOverlay('about-modal');
            } else if (window.isTourOpen?.()) {
                window.closeTour?.(false);
            } else if (activeMode === 'manual' && selectedPlacedItem) {
                selectPlacedItemById(null);
            }
            return;
        }

        if (currentOverlay || activeMode !== 'manual' || !selectedPlacedItem) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

        const key = event.key.toLowerCase();
        if (key === 'g' || key === 'w') {
            event.preventDefault();
            setGizmoMode('translate');
        } else if (key === 'r' || key === 'e') {
            event.preventDefault();
            setGizmoMode('rotate');
        } else if (key === 'x' || key === 'y' || key === 'z') {
            event.preventDefault();
            flipSelectedItem(key);
        } else if (key === 'f') {
            event.preventDefault();
            dropSelectedPlacedItem();
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault();
            removeSelectedPlacedItem();
        }
    });

    document.getElementById('cancel-pack-btn').addEventListener('click', cancelPacking);
    document.getElementById('config-toggle').addEventListener('click', event => {
        const open = document.body.classList.toggle('config-open');
        event.currentTarget.setAttribute('aria-expanded', String(open));
        event.currentTarget.textContent = open ? '收起装箱配置' : '展开装箱配置';
    });

    document.getElementById('undo-inventory-btn').addEventListener('click', () => {
        if (!deletedInventory) return;
        try {
            Cargo.validateInventory([...inventory, deletedInventory.item]);
        } catch (error) {
            showWarningModal('warning', '暂时无法撤销', error.message);
            return;
        }
        inventory.splice(deletedInventory.index, 0, deletedInventory.item);
        deletedInventory = null;
        clearTimeout(inventoryUndoTimer);
        document.getElementById('inventory-undo').hidden = true;
        invalidateAutoLayout();
        renderInventoryUI();
        updateStats();
    });

    document.getElementById('undo-placement-btn').addEventListener('click', () => {
        if (!deletedPlacement) return;
        if (placedItems.length >= MAX_INVENTORY_QTY) {
            showWarningModal('warning', '暂时无法撤销', '已达到 1000 件上限，请先移出部分物品。');
            return;
        }
        placedItems.push(deletedPlacement);
        if (activeMode === 'manual') {
            const mesh = createBoxMesh(deletedPlacement);
            scene.add(mesh);
            renderedItemMeshes.set(deletedPlacement.id, mesh);
            selectPlacedItemById(deletedPlacement.id);
        }
        deletedPlacement = null;
        clearTimeout(placementUndoTimer);
        document.getElementById('placement-undo').hidden = true;
        updateInventorySummary();
        renderPlacedItemsListUI();
        if (activeMode === 'manual') checkManualPlacementCollisions();
        updateStats();
    });

    document.getElementById('warning-modal').addEventListener('click', event => {
        if (event.target.id === 'warning-modal') closeOverlay('warning-modal');
    });
    document.getElementById('modal-close-btn').addEventListener('click', () => closeOverlay('warning-modal'));

    document.getElementById('inventory-items').addEventListener('click', event => {
        const button = event.target.closest('button[data-index]');
        if (!button) return;
        const index = Number(button.dataset.index);
        if (button.classList.contains('place-one-btn')) return manuallyPlaceItem(inventory[index]);
        if (button.classList.contains('delete-item-btn')) {
            deletedInventory = { item: inventory[index], index };
            document.getElementById('inventory-undo').hidden = false;
            clearTimeout(inventoryUndoTimer);
            inventoryUndoTimer = setTimeout(() => {
                deletedInventory = null;
                document.getElementById('inventory-undo').hidden = true;
            }, 10000);
            inventory.splice(index, 1);
            invalidateAutoLayout();
            renderInventoryUI();
            updateStats();
        } else {
            const current = activeMode === 'manual' ? getManualBatchQty(inventory[index]) : inventory[index].qty;
            updateInventoryQuantity(index, current + (button.classList.contains('inc-btn') ? 1 : -1));
        }
    });

    document.getElementById('inventory-items').addEventListener('change', event => {
        const index = Number(event.target.dataset.index);
        if (event.target.matches('.qty-input')) {
            updateInventoryQuantity(index, event.target.value);
        } else if (event.target.matches('.ratio-input')) {
            updateInventoryRule(index, 'ratio', event.target.value);
        } else if (event.target.matches('.min-qty-input')) {
            updateInventoryRule(index, 'minQty', event.target.value);
        }
    });
    document.getElementById('inventory-items').addEventListener('input', event => {
        if (event.target.matches('.qty-input')) syncPlaceButton(event.target);
    });

    for (const axis of ['l', 'w', 'h']) {
        document.getElementById('item-' + axis)?.addEventListener('change', () => {
            const val = Number(document.getElementById('item-' + axis).value);
            if (Number.isFinite(val) && val > 0) editorDraft[axis] = Units.fromDisplayLength(val, lengthUnit);
        });
    }
    document.getElementById('item-weight')?.addEventListener('change', () => {
        const val = Number(document.getElementById('item-weight').value);
        if (Number.isFinite(val) && val >= 0) editorDraft.weight = Units.fromDisplayWeight(val, weightUnit);
    });

    document.getElementById('add-item-btn').addEventListener('click', () => {
        let name, l, w, h, qty, color, weight, ratio, minQty;
        try {
            name = document.getElementById('item-name').value.trim() || '盒子';
            if (name.length > MAX_ITEM_NAME_LENGTH) {
                throw new RangeError(`产品名称不能超过 ${MAX_ITEM_NAME_LENGTH} 个字符`);
            }
            l = readLengthInput('item-l', Cargo.MIN_ITEM_CM, Cargo.MAX_DIMENSION_CM);
            w = readLengthInput('item-w', Cargo.MIN_ITEM_CM, Cargo.MAX_DIMENSION_CM);
            h = readLengthInput('item-h', Cargo.MIN_ITEM_CM, Cargo.MAX_DIMENSION_CM);
            qty = readNumericInput('item-qty', { min: 1, max: MAX_INVENTORY_QTY, integer: true });
            color = document.getElementById('item-color').value;
            weight = readWeightInput('item-weight', 0, 100000);
            ratio = readNumericInput('item-ratio', { min: 0, max: 100000, integer: true });
            minQty = readNumericInput('item-min-qty', { min: 0, max: MAX_INVENTORY_QTY, integer: true });
        } catch (error) {
            showWarningModal('error', '产品参数无效', error.message, '请检查尺寸、重量和数量后重试。');
            return;
        }

        const id = `item_${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`}`;
        const candidate = {
            id,
            name,
            l,
            w,
            h,
            qty: activeMode === 'manual' ? 1 : qty,
            manualQty: activeMode === 'manual' ? qty : 1,
            color,
            weight,
            ratio,
            minQty
        };
        try {
            Cargo.validateInventory([...inventory, candidate]);
        } catch (error) {
            showWarningModal('warning', '产品未添加', error.message);
            return;
        }
        inventory.push(candidate);
        if (activeMode === 'auto') invalidateAutoLayout();
        renderInventoryUI();
        updateStats();

        const ratioInput = document.getElementById('item-ratio');
        const minQtyInput = document.getElementById('item-min-qty');
        ratioInput.value = '0';
        minQtyInput.value = '0';
        ratioInput.disabled = false;
        minQtyInput.disabled = false;
    });

    document.getElementById('run-pack-btn').addEventListener('click', () => calculatePacking());
    document.getElementById('alternative-pack-btn').addEventListener('click', () => calculatePacking(true));
    document.getElementById('restore-best-btn').addEventListener('click', () => {
        if (packingController || !bestAutoResult) return;
        displayAutoResult(bestAutoResult);
        setWorkspaceStatus('已恢复当前数据下找到的最佳方案');
    });

    document.getElementById('anim-play').addEventListener('click', () => (isAnimationPlaying ? stopAnimation() : playAnimation()));
    document.getElementById('anim-next').addEventListener('click', () => {
        stopAnimation();
        if (animationStep < autoPackedItems.length) {
            animationStep++;
            showStep(animationStep);
            updateStepUI();
            updateStats();
        }
    });
    document.getElementById('anim-prev').addEventListener('click', () => {
        stopAnimation();
        if (animationStep > 0) {
            animationStep--;
            showStep(animationStep);
            updateStepUI();
            updateStats();
        }
    });
    document.getElementById('anim-timeline').addEventListener('input', (e) => {
        stopAnimation();
        animationStep = parseInt(e.target.value, 10);
        showStep(animationStep);
        updateStepUI();
        updateStats();
    });

    document.getElementById('slider-x').addEventListener('input', onCoordSliderChange);
    document.getElementById('slider-y').addEventListener('input', onCoordSliderChange);
    document.getElementById('slider-z').addEventListener('input', onCoordSliderChange);

    document.querySelectorAll('.rotation-btn').forEach(btn => {
        btn.addEventListener('click', e => applyItemRotation(Number(e.currentTarget.dataset.rot), { keepCenter: true }));
    });

    for (const [id, axis] of [
        ['btn-flip-x', 'x'], ['btn-flip-y', 'y'], ['btn-flip-z', 'z'],
        ['hud-flip-x', 'x'], ['hud-flip-y', 'y'], ['hud-flip-z', 'z']
    ]) {
        document.getElementById(id)?.addEventListener('click', () => flipSelectedItem(axis));
    }

    for (const [id, mode] of [
        ['gizmo-mode-translate', 'translate'], ['gizmo-mode-rotate', 'rotate'],
        ['hud-gizmo-translate', 'translate'], ['hud-gizmo-rotate', 'rotate']
    ]) {
        document.getElementById(id)?.addEventListener('click', () => setGizmoMode(mode));
    }

    document.getElementById('btn-gravity-drop').addEventListener('click', dropSelectedPlacedItem);
    document.getElementById('hud-drop')?.addEventListener('click', dropSelectedPlacedItem);
    document.getElementById('btn-delete-placed').addEventListener('click', removeSelectedPlacedItem);
    document.getElementById('hud-delete')?.addEventListener('click', removeSelectedPlacedItem);

    document.getElementById('tab-auto').addEventListener('click', () => switchMode('auto'));
    document.getElementById('tab-manual').addEventListener('click', () => switchMode('manual'));
    document.getElementById('tour-modes').addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const mode = event.key === 'Home' ? 'auto' : event.key === 'End' ? 'manual' : activeMode === 'auto' ? 'manual' : 'auto';
        switchMode(mode);
        document.getElementById('tab-' + mode).focus();
    });

    document.getElementById('view-reset-camera').addEventListener('click', () => fitCamera('iso'));
    document.querySelectorAll('.view-preset-btn').forEach(btn => {
        btn.addEventListener('click', e => fitCamera(e.currentTarget.dataset.view || 'iso'));
    });

    document.getElementById('view-toggle-grid').addEventListener('click', e => {
        const btn = e.currentTarget;
        const active = btn.classList.toggle('active');
        btn.setAttribute('aria-pressed', String(active));
        if (gridHelper) gridHelper.visible = active;
        if (axesHelper) axesHelper.visible = active;
        requestRender();
    });

    document.getElementById('view-toggle-wireframe').addEventListener('click', e => {
        const btn = e.currentTarget;
        const active = btn.classList.toggle('active');
        btn.setAttribute('aria-pressed', String(active));
        if (containerMesh) {
            containerMesh.material.opacity = active ? 0.0 : parseFloat(document.getElementById('view-opacity').value) / 100;
            requestRender();
        }
    });

    document.getElementById('view-opacity').addEventListener('input', e => {
        const opacity = parseFloat(e.target.value) / 100;
        if (containerMesh && !document.getElementById('view-toggle-wireframe').classList.contains('active')) {
            containerMesh.material.opacity = opacity;
            requestRender();
        }
    });

    document.getElementById('bin-l').addEventListener('change', updateContainer3D);
    document.getElementById('bin-w').addEventListener('change', updateContainer3D);
    document.getElementById('bin-h').addEventListener('change', updateContainer3D);
    document.getElementById('bin-empty-weight').addEventListener('change', () => {
        try { binWeightSettings.emptyWeight = readWeightInput('bin-empty-weight', 0, 100000); updateStats(); }
        catch (error) { showWarningModal('warning', '参数无效', error.message); }
    });
    document.getElementById('bin-max-weight').addEventListener('change', () => {
        try { binWeightSettings.maxWeight = readWeightInput('bin-max-weight', 0.01, 100000); updateStats(); }
        catch (error) { showWarningModal('warning', '参数无效', error.message); }
    });
    document.getElementById('bin-divisor').addEventListener('change', () => {
        try { binWeightSettings.divisor = readNumericInput('bin-divisor', { min: 1, max: 100000 }); updateStats(); }
        catch (error) { showWarningModal('warning', '参数无效', error.message); }
    });

    document.getElementById('length-unit-select')?.addEventListener('change', e => setLengthUnit(e.target.value));
    document.getElementById('weight-unit-select')?.addEventListener('change', e => setWeightUnit(e.target.value));
    document.getElementById('calc-qty-btn').addEventListener('click', solveCargoQuantities);

    document.getElementById('cfg-stability').addEventListener('change', () => {
        invalidateAutoLayout();
        if (activeMode === 'manual') checkManualPlacementCollisions();
        updateStats();
    });
    document.getElementById('cfg-bigger-first').addEventListener('change', () => {
        invalidateAutoLayout();
        updateStats();
    });
}

window.onload = () => {
    const savedLengthUnit = readPreference('packing_length_unit');
    if (savedLengthUnit && Units.isValidLengthUnit(savedLengthUnit)) lengthUnit = savedLengthUnit;
    const savedWeightUnit = readPreference('packing_weight_unit');
    if (savedWeightUnit && Units.isValidWeightUnit(savedWeightUnit)) weightUnit = savedWeightUnit;

    try {
        init3DScene();
    } catch {
        renderer?.dispose();
        renderer = null;
        scene = null;
        document.querySelector('#viewport-empty p').textContent = '当前环境无法启动三维视图';
        document.querySelector('#viewport-empty span').textContent = '请启用浏览器硬件加速或使用支持 WebGL 的浏览器重试。';
        for (const id of ['run-pack-btn', 'calc-qty-btn', 'tab-manual', 'view-reset-camera', 'view-toggle-grid', 'view-toggle-wireframe', 'view-opacity']) {
            const el = document.getElementById(id);
            if (el) el.disabled = true;
        }
        document.querySelectorAll('.view-preset-btn').forEach(btn => { btn.disabled = true; });
        setWorkspaceStatus('三维视图不可用，请检查浏览器硬件加速');
    }

    bindEvents();
    syncUnitUI({ preserveDraft: false });
    updateContainer3D();
    fitCamera('iso');

    const themeSelect = document.getElementById('theme-toggle');
    const syncTheme = () => {
        applyTheme();
        themeSelect.value = themeMode;
        document.querySelector('meta[name="theme-color"]').content = sceneColor('background');
        syncThreeTheme();
    };
    syncTheme();
    themeSelect.addEventListener('change', () => {
        themeMode = themeSelect.value;
        writePreference('packing_theme_mode', themeMode);
        syncTheme();
    });
    systemThemeQuery.addEventListener('change', () => {
        if (themeMode === 'system') syncTheme();
    });

    for (const id of ['item-ratio', 'item-min-qty']) document.getElementById(id).disabled = false;

    window.initAboutAndTour?.({ openOverlay, closeOverlay, writePreference });

    if (new URLSearchParams(location.search).get('mode') === 'manual') switchMode('manual');
};

window.addEventListener('pagehide', () => {
    cancelPacking();
    stopAnimation();
    if (animationFrame !== null) cancelAnimationFrame(animationFrame);
    animationFrame = null;
    PackingJobs.dispose();
});

window.addEventListener('pageshow', requestRender);
