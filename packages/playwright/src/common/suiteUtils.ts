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

import path from 'path';

import { calculateSha1 } from '@utils/crypto';
import { toPosixPath } from '@utils/fileUtils';

import { createFileMatcher, forceRegExp, parseLocationArg } from '../util';
import { maxRetries } from './retries';

import type { FullProjectInternal } from './config';
import type { RetriesEntry } from './retries';
import type { Suite, TestCase } from './test';
import type { Matcher, TestCaseFilter } from '../util';

export function filterTestsRemoveEmptySuites(suite: Suite, filter: TestCaseFilter): boolean {
  const filteredSuites = suite.suites.filter(child => filterTestsRemoveEmptySuites(child, filter));
  const filteredTests = suite.tests.filter(filter);
  const entries = new Set([...filteredSuites, ...filteredTests]);
  suite._entries = suite._entries.filter(e => entries.has(e)); // Preserve the order.
  return !!suite._entries.length;
}

// A worker runs a single project and repeatEach index. Index the original declarations
// so that single-test groups can clone just the test and its ancestors.
export class WorkerTestIndex {
  private _testsByFile = new WeakMap<Suite, Map<string, TestCase | undefined>>();
  private _positions = new WeakMap<Suite | TestCase, number>();

  constructor(private _project: FullProjectInternal, private _repeatEachIndex: number) {}

  get(fileSuite: Suite, testId: string): TestCase | undefined {
    const fileId = calculateFileId(this._project, fileSuite);
    let tests = this._testsByFile.get(fileSuite);
    if (!tests) {
      tests = this._index(fileSuite, fileId);
      this._testsByFile.set(fileSuite, tests);
    }
    const test = tests.get(testId);
    if (!test)
      return;

    // _detach leaves parent links intact. A stale selection must use the current full suite.
    for (let child: TestCase | Suite = test; child !== fileSuite;) {
      const parent: Suite | undefined = child.parent;
      if (!parent || parent._entries[this._positions.get(child)!] !== child)
        return;
      child = parent;
    }
    if (calculateTestId(this._project, fileId, test, this._repeatEachIndex) === testId)
      return test;
  }

  private _index(fileSuite: Suite, fileId: string) {
    const tests = new Map<string, TestCase | undefined>();
    const visit = (suite: Suite): boolean => {
      // Cloning a sibling with conditional retries can invoke user-defined RegExp accessors.
      if (suite !== fileSuite && suite._retries?.some(entry => entry.condition))
        return false;
      for (const [index, entry] of suite._entries.entries()) {
        this._positions.set(entry, index);
        if (entry.type === 'test') {
          const id = calculateTestId(this._project, fileId, entry, this._repeatEachIndex);
          // Fall back to the full suite if worker declarations have duplicate ids.
          tests.set(id, tests.has(id) ? undefined : entry);
        } else if (!visit(entry)) {
          return false;
        }
      }
      return true;
    };
    if (!visit(fileSuite))
      tests.clear();
    return tests;
  }
}

export function bindFileSuiteToProject(project: FullProjectInternal, suite: Suite, onlyTest?: TestCase): Suite {
  const fileId = calculateFileId(project, suite);
  const result = onlyTest ? cloneTestWithParents(onlyTest) : suite._deepClone();
  result._fileId = fileId;

  // Assign test properties with project-specific values.
  result.forEachTest((test, suite) => {
    suite._fileId = fileId;
    test.id = calculateTestId(project, fileId, test, 0);
    test._projectId = project.id;

    // Inherit properties from parent suites.
    let inheritedRetries: RetriesEntry[] | undefined;
    let inheritedTimeout: number | undefined;
    for (let parentSuite: Suite | undefined = suite; parentSuite; parentSuite = parentSuite.parent) {
      if (parentSuite._staticAnnotations.length)
        test.annotations.unshift(...parentSuite._staticAnnotations);
      if (parentSuite._parallelMode === 'serial')
        test.annotations.unshift({ type: 'serial', location: parentSuite.location });
      if (parentSuite._locks.length)
        test._locks.push(...parentSuite._locks);
      if (inheritedRetries === undefined && parentSuite._retries !== undefined)
        inheritedRetries = parentSuite._retries;
      if (inheritedTimeout === undefined && parentSuite._timeout !== undefined)
        inheritedTimeout = parentSuite._timeout;
    }
    test._retries = inheritedRetries ?? project.retries;
    test.retries = maxRetries(test._retries);
    test.timeout = inheritedTimeout ?? project.project.timeout;

    // Skip annotations imply skipped expectedStatus.
    if (test.annotations.some(a => a.type === 'skip' || a.type === 'fixme'))
      test.expectedStatus = 'skipped';

    // We only compute / set digest in the runner.
    if (test._poolDigest)
      test._workerHash = `${project.id}-${test._poolDigest}-0`;
  });

  return result;
}

export function applyRepeatEachIndex(project: FullProjectInternal, fileSuite: Suite, repeatEachIndex: number) {
  // Assign test properties with project-specific values.
  fileSuite.forEachTest((test, suite) => {
    if (repeatEachIndex) {
      test.id = calculateTestId(project, suite._fileId!, test, repeatEachIndex);
      test.repeatEachIndex = repeatEachIndex;

      if (test._poolDigest)
        test._workerHash = `${project.id}-${test._poolDigest}-${repeatEachIndex}`;
    }
  });
}

export function filterOnly(suite: Suite) {
  if (!suite._getOnlyItems().length)
    return;
  const suiteFilter = (suite: Suite) => suite._only;
  const testFilter = (test: TestCase) => test._only;
  return filterSuiteWithOnlySemantics(suite, suiteFilter, testFilter);
}

function filterSuiteWithOnlySemantics(suite: Suite, suiteFilter: (suite: Suite) => boolean, testFilter: TestCaseFilter) {
  const onlySuites = suite.suites.filter(child => filterSuiteWithOnlySemantics(child, suiteFilter, testFilter) || suiteFilter(child));
  const onlyTests = suite.tests.filter(testFilter);
  const onlyEntries = new Set([...onlySuites, ...onlyTests]);
  if (onlyEntries.size) {
    suite._entries = suite._entries.filter(e => onlyEntries.has(e)); // Preserve the order.
    return true;
  }
  return false;
}

export function createFiltersFromArguments(args: string[]): { fileFilter: Matcher, testFilter: TestCaseFilter } {
  const matchers = args.map(arg => {
    const parsed = parseLocationArg(arg);
    const fileMatcher = createFileMatcher(forceRegExp(parsed.file));
    const locationMatcher = (file: string, line: number, column: number) => fileMatcher(file) && (parsed.line === line || parsed.line === null) && (parsed.column === column || parsed.column === null);
    return { fileMatcher, locationMatcher };
  });

  const fileFilter = (file: string) => matchers.some(m => m.fileMatcher(file));
  const locationMatcher = (file: string, line: number, column: number) => matchers.some(m => m.locationMatcher(file, line, column));
  const testFilter = (test: TestCase) => {
    // If any suite matches the filter, always include all tests.
    for (let suite: Suite | undefined = test.parent; suite; suite = suite.parent) {
      if (suite.location && locationMatcher(suite.location.file, suite.location.line, suite.location.column))
        return true;
    }
    return locationMatcher(test.location.file, test.location.line, test.location.column);
  };
  return { fileFilter, testFilter };
}

function calculateFileId(project: FullProjectInternal, suite: Suite) {
  const relativeFile = path.relative(project.project.testDir, suite.location!.file);
  return calculateSha1(toPosixPath(relativeFile)).slice(0, 20);
}

function calculateTestId(project: FullProjectInternal, fileId: string, test: TestCase, repeatEachIndex: number) {
  // The file suite is not yet attached to the project, so we only get file, describe and test titles.
  const [file, ...titles] = test.titlePath();
  const suffix = repeatEachIndex ? ` (repeat:${repeatEachIndex})` : '';
  const testIdExpression = `[project=${project.id}]${toPosixPath(file)}\x1e${titles.join('\x1e')}${suffix}`;
  return fileId + '-' + calculateSha1(testIdExpression).slice(0, 20);
}

function cloneTestWithParents(test: TestCase): Suite {
  let suite = test.parent._clone();
  suite._addTest(test._clone());
  for (let parent = test.parent.parent; parent; parent = parent.parent) {
    const clone = parent._clone();
    clone._addSuite(suite);
    suite = clone;
  }
  return suite;
}
