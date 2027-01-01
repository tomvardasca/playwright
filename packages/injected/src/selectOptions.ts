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

import { MultiMap } from '@isomorphic/multimap';
import { normalizeWhiteSpace } from '@isomorphic/stringUtils';

export type OptionToSelect = Node | { valueOrLabel?: string, value?: string, label?: string, index?: number };

export function createOptionMatcher(requests: OptionToSelect[]) {
  const remaining = new Set(requests);
  const values = new MultiMap<string, OptionToSelect>();
  const labels = new MultiMap<string, OptionToSelect>();
  const other = new Set<OptionToSelect>();

  for (const request of remaining) {
    if (request instanceof Node || request.index !== undefined || requests.length === 1) {
      other.add(request);
      continue;
    }
    const { valueOrLabel, value, label } = request;
    if (valueOrLabel !== undefined && value === undefined && label === undefined) {
      values.set(valueOrLabel, request);
      labels.set(normalizeWhiteSpace(valueOrLabel), request);
    } else if (value !== undefined && label === undefined && valueOrLabel === undefined) {
      values.set(value, request);
    } else if (label !== undefined && value === undefined && valueOrLabel === undefined) {
      labels.set(normalizeWhiteSpace(label), request);
    } else {
      other.add(request);
    }
  }

  // A string may match a value on one option and a label on another.
  // Consume each request only at its first match in document order.
  function consume(map: MultiMap<string, OptionToSelect>, key: string) {
    for (const request of map.get(key))
      remaining.delete(request);
    map.deleteAll(key);
  }

  function take(option: HTMLOptionElement, index: number) {
    const before = remaining.size;
    if (values.size)
      consume(values, option.value);
    if (labels.size)
      consume(labels, normalizeWhiteSpace(option.label));
    for (const request of other) {
      if (matchesOption(option, index, request)) {
        remaining.delete(request);
        other.delete(request);
      }
    }
    return remaining.size < before;
  }

  return { take, remaining };
}

function matchesOption(option: HTMLOptionElement, index: number, request: OptionToSelect): boolean {
  if (request instanceof Node)
    return option === request;
  const matchesLabel = (label: string) => label === option.label || normalizeWhiteSpace(label) === normalizeWhiteSpace(option.label);
  return (request.index === undefined || request.index === index) &&
    (request.value === undefined || request.value === option.value) &&
    (request.label === undefined || matchesLabel(request.label)) &&
    (request.valueOrLabel === undefined || request.valueOrLabel === option.value || matchesLabel(request.valueOrLabel));
}
