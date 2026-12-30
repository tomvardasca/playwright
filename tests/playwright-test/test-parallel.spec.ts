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

import { test, expect, countTimes } from './playwright-test-fixtures';

test('test.describe.parallel should throw inside test.describe.serial', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'a.test.ts': `
      import { test, expect } from '@playwright/test';
      test.describe.serial('serial suite', () => {
        test.describe.parallel('parallel suite', () => {
        });
      });
    `,
  });
  expect(result.exitCode).toBe(1);
  expect(result.output).toContain('Error: describe.parallel cannot be nested inside describe.serial');
  expect(result.output).toContain('a.test.ts:4');
});

test('test.describe.parallel should work', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'a.test.ts': `
      import { test, expect } from '@playwright/test';
      test.describe.parallel('parallel suite', () => {
        test('test1', async ({}, testInfo) => {
          console.log('\\n%% worker=' + testInfo.workerIndex);
          await new Promise(f => setTimeout(f, 1000));
        });
        test('test2', async ({}, testInfo) => {
          console.log('\\n%% worker=' + testInfo.workerIndex);
          await new Promise(f => setTimeout(f, 1000));
        });
        test.describe('inner suite', () => {
          test('test3', async ({}, testInfo) => {
            console.log('\\n%% worker=' + testInfo.workerIndex);
            await new Promise(f => setTimeout(f, 1000));
          });
        });
      });
    `,
  }, { workers: 3 });
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(3);
  expect(result.output).toContain('%% worker=0');
  expect(result.output).toContain('%% worker=1');
  expect(result.output).toContain('%% worker=2');
});

test('test.describe.parallel should work in file', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'a.test.ts': `
      import { test, expect } from '@playwright/test';
      test.describe.configure({ mode: 'parallel' });
      test('test1', async ({}, testInfo) => {
        console.log('\\n%% worker=' + testInfo.workerIndex);
        await new Promise(f => setTimeout(f, 1000));
      });
      test('test2', async ({}, testInfo) => {
        console.log('\\n%% worker=' + testInfo.workerIndex);
        await new Promise(f => setTimeout(f, 1000));
      });
      test.describe('inner suite', () => {
        test('test3', async ({}, testInfo) => {
          console.log('\\n%% worker=' + testInfo.workerIndex);
          await new Promise(f => setTimeout(f, 1000));
        });
      });
    `,
  }, { workers: 3 });
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(3);
  expect(result.output).toContain('%% worker=0');
  expect(result.output).toContain('%% worker=1');
  expect(result.output).toContain('%% worker=2');
});

test('test.describe.parallel should work in describe', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'a.test.ts': `
      import { test, expect } from '@playwright/test';
      test.describe('parallel suite', () => {
        test.describe.configure({ mode: 'parallel' });
        test('test1', async ({}, testInfo) => {
          console.log('\\n%% worker=' + testInfo.workerIndex);
          await new Promise(f => setTimeout(f, 1000));
        });
        test('test2', async ({}, testInfo) => {
          console.log('\\n%% worker=' + testInfo.workerIndex);
          await new Promise(f => setTimeout(f, 1000));
        });
        test.describe('inner suite', () => {
          test('test3', async ({}, testInfo) => {
            console.log('\\n%% worker=' + testInfo.workerIndex);
            await new Promise(f => setTimeout(f, 1000));
          });
        });
      });
    `,
  }, { workers: 3 });
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(3);
  expect(result.output).toContain('%% worker=0');
  expect(result.output).toContain('%% worker=1');
  expect(result.output).toContain('%% worker=2');
});

test('config.fullyParallel should work', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'playwright.config.ts': `
      export default { fullyParallel: true };
    `,
    'a.test.ts': `
      import { test, expect } from '@playwright/test';
      test('test1', async ({}, testInfo) => {
        console.log('\\n%% worker=' + testInfo.workerIndex);
        await new Promise(f => setTimeout(f, 1000));
      });
      test('test2', async ({}, testInfo) => {
        console.log('\\n%% worker=' + testInfo.workerIndex);
        await new Promise(f => setTimeout(f, 1000));
      });
      test.describe('inner suite', () => {
        test('test3', async ({}, testInfo) => {
          console.log('\\n%% worker=' + testInfo.workerIndex);
          await new Promise(f => setTimeout(f, 1000));
        });
      });
    `,
  }, { workers: 3 });
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(3);
  expect(result.output).toContain('%% worker=0');
  expect(result.output).toContain('%% worker=1');
  expect(result.output).toContain('%% worker=2');
});

test('should only clone the selected test for each parallel group', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'a.test.ts': `
      import { test } from '@playwright/test';
      import { test as model } from 'playwright/lib/common';

      const cloned = [];
      const clone = model.TestCase.prototype._clone;
      model.TestCase.prototype._clone = function() {
        cloned.push(this.title);
        return clone.call(this);
      };
      for (const title of ['first', 'excluded', 'last'])
        test(title, () => console.log('%%' + cloned.splice(0).join(',')));
    `,
  }, { 'workers': 1, 'fully-parallel': true, 'grep': 'first|last' });
  expect(result.exitCode).toBe(0);
  expect(result.outputLines).toEqual(['first', 'last']);
});

test('should discover a detached test before running its parallel group', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'a.test.ts': `
      import { test } from '@playwright/test';
      import { testLoader } from 'playwright/lib/common';
      test('first', async () => {
        const file = await testLoader.loadTestFile(__filename);
        file._detach(file.suites[0]);
      });
      test.describe('later', () => test('second', () => console.log('%%detached')));
    `,
  }, { 'workers': 1, 'fully-parallel': true });
  expect(result.exitCode).toBe(1);
  expect(result.output).toContain('Test not found in the worker process');
  expect(result.outputLines).toEqual([]);
});

test('should find a renamed test in a later parallel group', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'a.test.ts': `
      import { test } from '@playwright/test';
      import { testLoader } from 'playwright/lib/common';
      test('first', async () => {
        const file = await testLoader.loadTestFile(__filename);
        const [, a, b] = file.tests;
        [a.title, b.title] = [b.title, a.title];
      });
      test('second', () => console.log('%%second'));
      test('third', () => console.log('%%third'));
    `,
  }, { 'workers': 1, 'fully-parallel': true });
  expect(result.exitCode).toBe(0);
  expect(result.outputLines).toEqual(['third', 'second']);
});

test('should preserve retry condition errors from excluded parallel groups', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'a.test.ts': `
      import { test } from '@playwright/test';
      test('included', () => console.log('%%included'));
      test.describe('excluded', () => {
        const condition = /error/;
        if (process.env.TEST_WORKER_INDEX)
          Object.defineProperty(condition, 'source', { get() { throw new Error('Cannot serialize retry condition'); } });
        test.describe.configure({ retries: [{ count: 1, condition }] });
        test('second', () => {});
      });
    `,
  }, { 'workers': 1, 'fully-parallel': true, 'grep': 'included' });
  expect(result.exitCode).toBe(1);
  expect(result.output).toContain('Error: Cannot serialize retry condition');
  expect(result.outputLines).toEqual([]);
});

test('should preserve nested fixture overrides in repeated parallel groups', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'a.test.ts': `
      import { test as base } from '@playwright/test';
      const test = base.extend({ value: 'default' });
      test.describe('outer', () => {
        test.beforeEach(({ value }, info) => console.log('%%' + info.repeatEachIndex + ':' + value));
        for (const value of ['one', 'two']) {
          test.describe(value, () => {
            test.use({ value });
            test('inner', () => {});
          });
        }
      });
    `,
  }, { 'workers': 1, 'fully-parallel': true, 'repeat-each': 2 });
  expect(result.exitCode).toBe(0);
  expect(result.outputLines).toEqual(['0:one', '0:two', '1:one', '1:two']);
});

test('project.fullyParallel should work', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'playwright.config.ts': `
      export default { projects: [ { fullyParallel: true } ] };
    `,
    'a.test.ts': `
      import { test, expect } from '@playwright/test';
      test('test1', async ({}, testInfo) => {
        console.log('\\n%% worker=' + testInfo.workerIndex);
        await new Promise(f => setTimeout(f, 1000));
      });
      test('test2', async ({}, testInfo) => {
        console.log('\\n%% worker=' + testInfo.workerIndex);
        await new Promise(f => setTimeout(f, 1000));
      });
      test.describe('inner suite', () => {
        test('test3', async ({}, testInfo) => {
          console.log('\\n%% worker=' + testInfo.workerIndex);
          await new Promise(f => setTimeout(f, 1000));
        });
      });
    `,
  }, { workers: 3 });
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(3);
  expect(result.output).toContain('%% worker=0');
  expect(result.output).toContain('%% worker=1');
  expect(result.output).toContain('%% worker=2');
});

test('parallel mode should minimize running beforeAll/afterAll hooks', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'a.test.ts': `
      import { test, expect } from '@playwright/test';
      test.describe.configure({ mode: 'parallel' });
      test.beforeAll(() => {
        console.log('\\n%%beforeAll');
      });
      test.afterAll(() => {
        console.log('\\n%%afterAll');
      });
      test('test1', () => {});
      test('test2', () => {});
      test('test3', () => {});
      test('test4', () => {});
    `,
  }, { workers: 1 });
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(4);
  expect(countTimes(result.output, '%%beforeAll')).toBe(1);
  expect(countTimes(result.output, '%%afterAll')).toBe(1);
});

test('parallel mode should minimize running beforeAll/afterAll hooks 2', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'a.test.ts': `
      import { test, expect } from '@playwright/test';
      test.describe.configure({ mode: 'parallel' });
      test.beforeAll(() => {
        console.log('\\n%%beforeAll');
      });
      test.afterAll(() => {
        console.log('\\n%%afterAll');
      });
      test('test1', () => {});
      test('test2', () => {});
      test('test3', () => {});
      test('test4', () => {});
    `,
  }, { workers: 2 });
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(4);
  expect(countTimes(result.output, '%%beforeAll')).toBe(2);
  expect(countTimes(result.output, '%%afterAll')).toBe(2);
});

test('parallel mode should display worker count taking project workers into account', async ({ runInlineTest }) => {
  const result = await runInlineTest({
    'playwright.config.ts': `
      export default {
        workers: 10,
        fullyParallel: true,
        projects: [
          { name: 'project1', workers: 3 },
        ],
      };
    `,
    'a.test.ts': `
      import { test, expect } from '@playwright/test';
      test('test1', () => {});
      test('test2', () => {});
      test('test3', () => {});
      test('test4', () => {});
    `,
  }, { workers: 10 });
  expect(result.exitCode).toBe(0);
  expect(result.passed).toBe(4);
  expect(result.output).toContain('Running 4 tests using 3 workers');

  // Multiple parallel projects
  const result2 = await runInlineTest({
    'playwright.config.ts': `
      export default {
        workers: 12,
        fullyParallel: true,
        projects: [
          { name: 'project1', workers: 3 },
          { name: 'project2', workers: 4 },
          { name: 'project3', workers: 4 },
        ],
      };
    `,
    'a.test.ts': `
      import { test, expect } from '@playwright/test';
      test('test1', () => {});
      test('test2', () => {});
      test('test3', () => {});
      test('test4', () => {});
    `,
  }, { workers: 12 });
  expect(result2.exitCode).toBe(0);
  expect(result2.passed).toBe(12);
  expect(result2.output).toContain('Running 12 tests using 11 workers');
});
