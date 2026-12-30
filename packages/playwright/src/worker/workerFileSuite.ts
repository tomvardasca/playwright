/**
 * Copyright Microsoft Corporation. All rights reserved.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { MultiMap } from '@isomorphic/multimap';

import { suiteUtils } from '../common';

import type { config, ipc, test } from '../common';

type Position = { parent: test.Suite, index: number, title: string, parentPosition?: Position };
type Declaration = { test: test.TestCase, order: number, position: Position };

export class WorkerFileSuite {
  private _testsById = new MultiMap<string, Declaration>();
  private _fileIds = new Map<test.Suite, string>();

  constructor(readonly source: test.Suite, private _project: config.FullProjectInternal, private _repeatEachIndex: number) {}

  bind(entries: ReadonlyMap<string, ipc.TestEntry>): test.Suite {
    const group = this._testsById.size ? this._cloneGroup(entries.keys()) : undefined;
    const suite = group ?? this.source._deepClone();
    suiteUtils.applyProject(this._project, suite);
    if (this._repeatEachIndex)
      suiteUtils.applyRepeatEachIndex(this._project, suite, this._repeatEachIndex);
    if (!group)
      this._index(suite, entries.size);
    suiteUtils.filterTestsRemoveEmptySuites(suite, test => entries.has(test.id));
    return suite;
  }

  private _index(suite: test.Suite, groupSize: number) {
    // The first binding is a full clone in declaration order. Index the source
    // tests, never the clones that will acquire fixture pools and runtime state.
    this._testsById.clear();
    this._fileIds.clear();
    const bound = suite.allTests();
    if (groupSize >= bound.length)
      return;
    let order = 0;
    const visit = (parent: test.Suite, parentPosition?: Position) => {
      parent._entries.forEach((entry, index) => {
        const position = { parent, index, title: entry.title, parentPosition };
        if (entry.type !== 'test') {
          visit(entry, position);
          return;
        }
        this._testsById.set(bound[order].id, { test: entry, order, position });
        // A suite keeps its file id even if all its direct tests are filtered out.
        this._fileIds.set(parent, bound[order].parent._fileId!);
        ++order;
      });
    };
    visit(this.source);
  }

  private _cloneGroup(ids: Iterable<string>): test.Suite | undefined {
    // Fall back to a full binding if the loaded suite changed between groups.
    const selected: Declaration[] = [];
    for (const id of ids) {
      const matches = this._testsById.get(id);
      if (!matches.length || !matches.every(isCurrent))
        return;
      selected.push(...matches);
    }

    // Share ancestors within a group for beforeAll/afterAll, never between groups.
    const clones = new Map<test.Suite, test.Suite>();
    const cloneSuite = (suite: test.Suite): test.Suite => {
      let clone = clones.get(suite);
      if (!clone) {
        clone = suite._clone();
        clone._fileId = this._fileIds.get(suite);
        clones.set(suite, clone);
        if (suite.parent)
          cloneSuite(suite.parent)._addSuite(clone);
      }
      return clone;
    };

    // The worker may declare the same tests in a different order than the runner.
    selected.sort((a, b) => a.order - b.order);
    for (const { test } of selected)
      cloneSuite(test.parent)._addTest(test._clone());
    return cloneSuite(this.source);
  }
}

function isCurrent(declaration: Declaration) {
  let entry: test.Suite | test.TestCase = declaration.test;
  for (let pos: Position | undefined = declaration.position; pos; pos = pos.parentPosition) {
    if (entry.title !== pos.title || entry.parent !== pos.parent || pos.parent._entries[pos.index] !== entry)
      return false;
    entry = pos.parent;
  }
  return true;
}
