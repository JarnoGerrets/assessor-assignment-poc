import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { runPreview, waitForStable } from './browser_preview.mjs';

const injection = process.argv[2];
if (injection) {
  // Exercise the same uncaught-error path and exit code as a required suite.
  await runPreview(injection, async ({ page }) => {
    await page.setContent('<main>Ready</main>');
    await page.addScriptTag({ content: injection === 'exception'
      ? "throw new Error('injected exception')" : "Promise.reject(new Error('injected rejection'))" });
    await waitForStable(page, 'main');
  });
} else {
  for (const kind of ['exception', 'rejection']) {
    const child = spawnSync(process.execPath, [process.argv[1], kind], {
      encoding: 'utf8', windowsHide: true,
      env: { ...process.env, BROWSER_OUTPUT: join(process.env.BROWSER_OUTPUT || '.artifacts/frontend', kind) },
    });
    assert.equal(child.status, 1, child.stderr);
    assert.ok(child.stderr.includes(`FAIL ${kind} (startup) Error: injected ${kind}`), child.stderr);
    console.log(`PASS injected ${kind} failed the suite with exit 1`);
  }

  await runPreview('controls', async ({ page, mark }) => {
    mark('cancel and replace');
    await page.setContent('<main>Ready</main>');
    await page.evaluate(() => {
      const element = document.querySelector('main');
      const animation = element.animate({ transform: ['translateX(10px)', 'none'] }, 10000);
      // Cancel only once the real finished promise has a listener, even on slow runners.
      const finished = animation.finished;
      Object.defineProperty(animation, 'finished', { get() {
        queueMicrotask(() => {
          animation.cancel();
          element.animate({ transform: ['translateX(5px)', 'none'] }, 100)
            .onfinish = () => { element.textContent = 'Replaced'; };
        });
        return finished;
      } });
    });
    assert.equal(await waitForStable(page, 'main'), 1);
    assert.equal(await page.textContent('main'), 'Replaced');
    console.log('PASS one cancellation, replacement completed');

    mark('non-settling screen');
    await page.evaluate(() => document.querySelector('main').animate(
      { transform: ['translateX(5px)', 'none'] }, { duration: 100, iterations: Infinity }));
    await assert.rejects(waitForStable(page, 'main', 300), /main did not stabilize within 300ms/);
    await page.evaluate(() => document.querySelector('main').remove());
    await assert.rejects(waitForStable(page, 'main'), /Missing visible main/);
    console.log('PASS continuous animation timed out at 300ms and missing element was rejected');
  });
}
