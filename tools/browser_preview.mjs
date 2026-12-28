import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { platform, release } from 'node:os';

const origin = (process.env.FRONTEND_URL || 'http://127.0.0.1:8765').replace(/\/$/, '');
const output = process.env.BROWSER_OUTPUT || fileURLToPath(new URL('../.artifacts/frontend/', import.meta.url));

export async function runPreview(suite, test) {
  await mkdir(output, { recursive: true });
  const executablePath = process.env.CHROME_PATH || [
    chromium.executablePath(),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge',
  ].find(existsSync);
  console.log(`${suite} Node ${process.version} ${platform()} ${release()} browser ${executablePath}`);
  if (!executablePath) throw new Error('Run npm run browser:install --prefix tools or set CHROME_PATH.');
  const browser = await chromium.launch({ executablePath, args: ['--disable-gpu'] });
  console.log(`Chromium ${browser.version()}`);
  let page, timer, failure;
  let scenario = 'startup';
  const mark = name => { scenario = name; };
  try {
    page = await browser.newPage({ deviceScaleFactor: 1 });
    page.setDefaultTimeout(5000);
    const session = await page.context().newCDPSession(page);
    const cdp = (method, params = {}) => {
      if (method === 'Emulation.setDeviceMetricsOverride') {
        console.log('Viewport', params.width, params.height, params.deviceScaleFactor);
      }
      return session.send(method, params);
    };
    const runtimeErrors = [], networkRequests = [];
    session.on('Network.requestWillBeSent', event => networkRequests.push(event.request));
    session.on('Runtime.exceptionThrown', event => runtimeErrors.push(event.exceptionDetails.text));
    page.on('console', message => console.log(`console.${message.type()} ${message.text()}`));
    const fatal = new Promise((_, reject) => {
      page.on('pageerror', error => {
        console.error('pageerror', error);
        reject(error);
      });
      page.on('crash', () => reject(new Error('Chromium page crashed')));
      browser.on('disconnected', () => reject(new Error('Chromium disconnected')));
      timer = setTimeout(() => reject(new Error(`${suite} timed out after 100s`)), 100000);
    });
    await Promise.race([fatal, test({ page, cdp, output, origin, runtimeErrors, networkRequests, mark })]);
  } catch (error) {
    failure = error;
    console.error(`FAIL ${suite} (${scenario})`, error);
    if (page && !page.isClosed()) {
      // A stalled renderer may never answer evaluate, even after the suite has timed out.
      let deadline;
      try {
        const screen = page.evaluate(() => ({
          route: location.hash, width: innerWidth, height: innerHeight, scale: devicePixelRatio,
          scrollWidth: document.documentElement.scrollWidth,
        }));
        console.error('Screen', await Promise.race([screen, new Promise((_, reject) => {
          deadline = setTimeout(() => reject(new Error('Renderer unresponsive')), 2000);
        })]));
        await page.screenshot({ path: join(output, 'failure.png'), timeout: 3000 });
      } catch (diagnostic) { console.warn('Screen unavailable', diagnostic.message); }
      finally { clearTimeout(deadline); }
    }
    throw error;
  } finally {
    clearTimeout(timer);
    try { await browser.close(); }
    catch (error) {
      if (!failure) throw error;
      console.warn('Browser cleanup failed', error.message);
    }
  }
}

// Require consecutive painted frames with unchanged geometry after fonts and transitions settle.
export async function waitForStable(page, selector, timeout = 5000) {
  return page.evaluate(async ({ selector, timeout }) => {
    let timer, stopped = false, cancellations = 0;
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const visible = () => {
      const element = document.querySelector(selector);
      if (!element?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
          !element.getBoundingClientRect().height) throw new Error(`Missing visible ${selector}`);
      return element;
    };
    async function settle() {
      await document.fonts.ready;
      let previous, matches = 0;
      while (!stopped) {
        await frame();
        const element = visible();
        const active = document.getAnimations().filter(a => a.pending || a.playState === 'running' || a.playState === 'paused');
        if (active.length) {
          matches = 0;
          await Promise.all(active.map(async animation => {
            const finished = animation.finished;
            try { await finished; }
            catch (error) {
              // Cancellation resets the play state or replaces the finished promise on restart.
              if (error.name !== 'AbortError' ||
                  (animation.playState !== 'idle' && animation.finished === finished)) throw error;
              cancellations++;
            }
          }));
          continue;
        }
        const boxes = [document.body, element, ...element.querySelectorAll('*')].map(node => {
          const { x, y, width, height } = node.getBoundingClientRect();
          return [x, y, width, height, node.scrollWidth, node.scrollHeight];
        });
        const current = JSON.stringify(boxes);
        matches = previous === current && document.fonts.status === 'loaded' ? matches + 1 : 0;
        if (matches >= 2) return cancellations;
        previous = current;
      }
    }
    try {
      return await Promise.race([settle(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${selector} did not stabilize within ${timeout}ms`)), timeout);
      })]);
    } finally {
      stopped = true;
      clearTimeout(timer);
    }
  }, { selector, timeout });
}
