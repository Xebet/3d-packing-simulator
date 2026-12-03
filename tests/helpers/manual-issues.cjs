'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

module.exports = async (browser, url) => {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewport({ width: 1440, height: 900 });
    const setup = async (qty = 1, bin = [40, 25, 30], dimensions = [7.5, 17, 23.5]) => {
        await page.goto(url, { waitUntil: 'load' });
        await page.evaluate(({ qty, bin, dimensions }) => {
            for (const [id, value] of [['bin-w', bin[0]], ['bin-h', bin[1]], ['bin-l', bin[2]]]) {
                const el = document.getElementById(id);
                el.value = value; el.dispatchEvent(new Event('change', { bubbles: true }));
            }
            inventory = [{ id: 'shampoo', name: '洗发水', w: dimensions[0], h: dimensions[1], l: dimensions[2],
                color: '#635bff', weight: 1.5, qty, ratio: 0, minQty: 0 }];
            switchMode('manual'); renderInventoryUI();
        }, { qty, bin, dimensions });
    };
    const settle = () => page.waitForFunction(() => packingController === null, { timeout: 60000 });
    const valid = () => page.evaluate(() => Packer.validatePackingResult(placedItems,
        lastBinDimensions.w, lastBinDimensions.h, lastBinDimensions.l).valid);
    try {
        await setup();
        await page.click('.qty-input', { clickCount: 3 });
        await page.keyboard.press('Backspace');
        await page.keyboard.type('3');
        assert.equal(await page.$eval('.place-one-btn', el => el.textContent), '放入3件');
        // The real click blurs the input: replacing the row here used to swallow that click.
        await page.click('.place-one-btn');
        await settle();
        assert.equal(await page.evaluate(() => placedItems.length), 3, JSON.stringify(await page.evaluate(() => ({
            quantity: inventory[0].qty, status: document.getElementById('workspace-status').textContent,
            modal: currentOverlay, warning: document.getElementById('modal-body-text').textContent
        }))));
        assert.equal(await page.evaluate(() => placedItems.every(item => item.y === 0 && item.rotationType === 0)), true);
        assert.equal(await valid(), true);
        await page.click('.inc-btn');
        assert.equal(await page.$eval('.place-one-btn', el => el.textContent), '放入4件');
        await page.click('.dec-btn');
        assert.equal(await page.$eval('.place-one-btn', el => el.textContent), '放入3件');
        console.log('PASS issue #1: typed and stepped quantities control the batch with a single click');

        for (const value of ['', '-1', '1.5', '1001']) {
            await page.$eval('.qty-input', (el, value) => {
                el.value = value; el.dispatchEvent(new Event('input', { bubbles: true }));
            }, value);
            assert.equal(await page.$eval('.place-one-btn', el => el.disabled), true);
            await page.$eval('.qty-input', el => el.dispatchEvent(new Event('change', { bubbles: true })));
            assert.equal(await page.evaluate(() => placedItems.length), 3);
            await page.click('#modal-close-btn');
        }
        await page.$eval('.qty-input', el => { el.value = 0; el.dispatchEvent(new Event('change', { bubbles: true })); });
        assert.equal(await page.$eval('.place-one-btn', el => el.disabled), true);
        assert.equal(await page.evaluate(() => placedItems.length), 3);
        console.log('PASS invalid and zero quantities do not insert cargo');

        await setup();
        await page.click('.place-one-btn'); await settle();
        const original = await page.evaluate(() => JSON.stringify(placedItems));
        await page.click('.place-one-btn'); await settle();
        assert.equal(await page.evaluate(() => placedItems.length), 2);
        assert.equal(await page.evaluate(() => JSON.stringify(placedItems.slice(0, 1))), original);
        assert.equal(await page.evaluate(() => placedItems[1].y), 0);
        assert.equal(await valid(), true);
        if (process.env.BROWSER_ARTIFACT_DIR) await page.screenshot({ path: path.join(process.env.BROWSER_ARTIFACT_DIR, 'issue-1-manual-fixed.png'), fullPage: true });
        console.log('PASS issue #1: a second tall bottle uses free floor space and keeps the first unchanged');

        await setup(3, [15, 17, 23.5]);
        await page.click('.place-one-btn'); await settle();
        assert.equal(await page.evaluate(() => placedItems.length), 2);
        assert.match(await page.$eval('#modal-body-text', el => el.textContent), /2 \/ 3/);
        assert.equal(await valid(), true);
        await page.click('#modal-close-btn');
        const full = await page.evaluate(() => JSON.stringify(placedItems));
        await page.click('.place-one-btn'); await settle();
        assert.equal(await page.evaluate(() => JSON.stringify(placedItems)), full);
        assert.match(await page.$eval('#modal-body-text', el => el.textContent), /0 \/ 3/);
        await page.click('#modal-close-btn');
        console.log('PASS partial and full-container batches report exact counts and preserve prior cargo');

        await setup(1, [5, 10, 5], [10, 5, 5]);
        await page.click('.place-one-btn'); await settle();
        assert.equal(await page.evaluate(() => placedItems.length), 1);
        assert.equal(await valid(), true);
        await setup(1, [5, 10, 5], [11, 11, 11]);
        await page.click('.place-one-btn'); await settle();
        assert.equal(await page.evaluate(() => placedItems.length), 0);
        assert.match(await page.$eval('#modal-title', el => el.textContent), /超出容器/);
        await page.click('#modal-close-btn');
        console.log('PASS manual insertion rotates when necessary and rejects oversized cargo');

        await setup(1000, [5, 500, 5], [5, 0.5, 5]);
        await page.evaluate(() => {
            window.actualManualFinder = Packer.findManualPlacement;
            Packer.findManualPlacement = function(...args) {
                const start = performance.now();
                while (performance.now() - start < 1) { /* Keep the batch open for cancellation on fast CPUs. */ }
                return window.actualManualFinder.apply(this, args);
            };
            window.manualTicks = 0;
            window.manualTickTimer = setInterval(() => window.manualTicks++, 5);
        });
        await page.click('.place-one-btn');
        await page.waitForSelector('#loading-modal', { visible: true });
        await page.click('#cancel-pack-btn');
        await settle();
        const cancelledCount = await page.evaluate(() => placedItems.length);
        assert.ok(cancelledCount > 0 && cancelledCount < 1000);
        assert.ok(await page.evaluate(() => window.manualTicks > 2), 'batch blocked the event loop');
        assert.match(await page.$eval('#workspace-status', el => el.textContent), /已取消/);
        assert.equal(await page.$eval('main', el => el.inert), false);
        assert.equal(await valid(), true);
        await page.evaluate(() => { clearInterval(window.manualTickTimer); Packer.findManualPlacement = window.actualManualFinder; });
        await page.click('.place-one-btn');
        assert.equal(await page.evaluate(() => placedItems.length), cancelledCount);
        assert.match(await page.$eval('#modal-title', el => el.textContent), /数量上限/);
        await page.click('#modal-close-btn');
        console.log('PASS large batches yield to the UI, support cancellation, and enforce the total item cap');

        await setup(1000, [5, 500, 5], [5, 0.5, 5]);
        const switched = await page.evaluate(async () => {
            const finder = Packer.findManualPlacement;
            Packer.findManualPlacement = function(...args) {
                const start = performance.now();
                while (performance.now() - start < 1) { /* Ensure the operation reaches a yielding point. */ }
                return finder.apply(this, args);
            };
            try {
                const pending = manuallyPlaceItem(inventory[0]);
                switchMode('auto');
                await pending;
                return { mode: activeMode, meshes: renderedItemMeshes.size, count: placedItems.length, busy: packingController !== null };
            } finally { Packer.findManualPlacement = finder; }
        });
        assert.equal(switched.mode, 'auto');
        assert.equal(switched.meshes, 0);
        assert.equal(switched.busy, false);
        assert.ok(switched.count > 0 && switched.count < 1000);
        await page.click('#tab-manual');
        assert.equal(await page.evaluate(() => renderedItemMeshes.size), switched.count);
        assert.equal(await valid(), true);
        console.log('PASS mode changes cancel pending batches without adding manual meshes to auto mode');
        assert.deepEqual(errors, []);
    } finally { await page.close(); }
};
