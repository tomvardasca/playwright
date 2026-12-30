/**
 * Copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import fs from 'fs';
import path from 'path';
import { contextTest as test, expect } from '../config/browserTest';

test.slow();
test.use({ viewport: { width: 1280, height: 720 } });

test.beforeEach(({}, { config, project }) => {
  test.skip(project.ignoreSnapshots || ['all', 'changed'].includes(config.updateSnapshots), 'Requires screenshot comparisons without rebasing.');
});

for (const kind of ['page', 'locator']) {
  test(`compare ${kind} screenshots as the selected transaction changes`, async ({ page }, testInfo) => {
    const rows = Array.from({ length: 24 }, (_, i) =>
      `<tr><td>Deposit ${i + 1}</td><td>$100</td><td>$${100_000 + i * 100}</td></tr>`);
    await page.setContent(`
      <!doctype html>
      <style>
        body { margin: 60px; }
        table { width: 100%; border-spacing: 0; font: 16px/24px monospace; }
        th, td { padding: 0 12px; text-align: left; }
        tr:nth-child(even) { background: #edf2fa; }
        tr.selected { background: #164996; color: white; }
      </style>
      <table>
        <thead><tr><th>Transaction</th><th>Amount</th><th>Balance</th></tr></thead>
        <tbody>${rows.join('')}</tbody>
      </table>
    `);
    const target = kind === 'page' ? page : page.locator('table');
    const selectRow = (index: number) => page.evaluate(index => {
      document.querySelectorAll('tbody tr').forEach((row, i) => row.classList.toggle('selected', i === index));
    }, index);

    // Capture each reference once in a private directory so concurrent runs cannot share baselines.
    fs.mkdirSync(testInfo.snapshotDir, { recursive: true });
    const dir = fs.mkdtempSync(path.join(testInfo.snapshotDir, 'ledger-'));
    const snapshot = (index: number) => [path.basename(dir), `row-${index}.png`];
    const indices = [0, rows.length - 1];
    try {
      for (const index of indices) {
        await selectRow(index);
        await target.screenshot({ path: testInfo.snapshotPath(...snapshot(index)), scale: 'css' });
      }
      for (let i = 0; i < 50; ++i) {
        for (const index of indices) {
          await selectRow(index);
          await expect(target).toHaveScreenshot(snapshot(index), { threshold: 0 });
        }
      }
      // The last row is selected. Reusing the first successful comparison must fail here.
      await expect(target).not.toHaveScreenshot(snapshot(0), { threshold: 0 });
    } finally {
      // Other workers may be creating their own references under the same snapshot directory.
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}
