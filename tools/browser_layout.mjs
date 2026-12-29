import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { waitForStable } from './browser_preview.mjs';

export async function checkProgress(page, baseline, log) {
  await waitForStable(page, '.session-overview');
  const layout = await page.evaluate(() => {
    const table = document.querySelector('.session-overview');
    const viewport = table.closest('.session-scroll');
    const errors = [];
    // A collapsed 1px table border can contribute half a CSS pixel to either cell.
    const epsilon = 0.5;
    const rect = element => element.getBoundingClientRect();
    const inside = (a, b) => a.left >= b.left - epsilon && a.right <= b.right + epsilon &&
      a.top >= b.top - epsilon && a.bottom <= b.bottom + epsilon;
    function check(ok, message) { if (!ok) errors.push(message); }
    function visible(node) {
      return node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
        rect(node).width > 0 && rect(node).height > 0;
    }
    const columns = [...table.rows[0].cells].map(cell => [rect(cell).left, rect(cell).width]);
    check(columns.length === 7 && Math.abs(columns.at(-2)[1] - 14 * parseFloat(getComputedStyle(document.documentElement).fontSize)) <= epsilon,
      'Unexpected progress column width');
    check(document.documentElement.scrollWidth <= innerWidth && viewport.scrollWidth <= viewport.clientWidth &&
      rect(viewport).bottom < innerHeight, 'Table viewport overflow');
    const rows = [...table.rows].map(row => {
      const fragments = [];
      for (const cell of row.cells) {
        const [left, width] = columns[cell.cellIndex];
        check(Math.abs(rect(cell).left - left) <= epsilon && Math.abs(rect(cell).width - width) <= epsilon,
          `Misaligned column ${cell.cellIndex}`);
        const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const text = walker.currentNode;
          if (!text.data.trim() || text.parentElement.closest('.sr')) continue;
          const range = document.createRange();
          range.selectNodeContents(text);
          const lines = [...range.getClientRects()];
          // A font's ink box can extend beyond its line box. Only clipping ancestors
          // constrain the ink inside the cell when the text wraps.
          const clips = [rect(cell)];
          for (let node = text.parentElement; node !== cell; node = node.parentElement) {
            if (getComputedStyle(node).overflow !== 'visible') clips.push(rect(node));
          }
          check(lines.length && visible(text.parentElement) && lines.every(line => line.width && line.height &&
            clips.every(box => inside(line, box))), `Clipped text: ${text.data}`);
          fragments.push(...lines);
        }
        for (const item of cell.querySelectorAll('svg, progress')) {
          check(visible(item) && inside(rect(item), rect(cell)), 'Missing or clipped icon/bar');
          fragments.push(rect(item));
        }
      }
      for (const [i, a] of fragments.entries()) {
        for (const b of fragments.slice(i + 1)) {
          check(Math.min(a.right, b.right) - Math.max(a.left, b.left) <= epsilon ||
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) <= epsilon, 'Overlapping text, icon or bar');
        }
      }
      const result = { height: rect(row).height, fragments: fragments.map(r => [r.x, r.y, r.width, r.height]) };
      if (row.parentElement === table.tHead) return result;
      const progress = row.querySelector('.assignment-progress');
      const cell = progress.closest('td');
      const label = progress.firstElementChild;
      const bar = progress.querySelector('progress');
      const padding = parseFloat(getComputedStyle(cell).paddingTop) + parseFloat(getComputedStyle(cell).paddingBottom);
      const content = rect(label).height + (bar ? parseFloat(getComputedStyle(progress).rowGap) + rect(bar).height : 0);
      check(rect(row).height + epsilon >= padding + Math.max(32, content) &&
        inside(rect(progress), rect(cell)) && inside(rect(label), rect(progress)), 'Clipped progress or unusable row');
      const link = row.querySelector('.session-row-link[href]');
      check(visible(link) && link.tabIndex >= 0 && link.querySelector('svg') &&
        link.contains(document.elementFromPoint(rect(link).x + rect(link).width / 2, rect(link).y + rect(link).height / 2)),
        'Unreachable row link');
      return { ...result, label: label.textContent, content, padding };
    });
    return { columns, rows, errors, width: innerWidth, height: innerHeight };
  });
  if (log) await writeFile(log, JSON.stringify(layout, null, 2));
  assert.equal(layout.errors.length, 0, layout.errors.join(', '));
  if (baseline) {
    for (const [index, [left, width]] of layout.columns.entries()) {
      const [x, w] = baseline[index];
      assert.ok(Math.abs(left - x) <= 0.5 && Math.abs(width - w) <= 0.5,
        `Column ${index} moved or resized: ${x},${w} -> ${left},${width}`);
    }
  }
  return layout.columns;
}
