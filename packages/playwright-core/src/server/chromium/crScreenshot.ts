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

import type { Size } from '@isomorphic/types';
import type { ScreenshotExpectation } from '../screenshotter';
import type { CRBrowser } from './crBrowser';

const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'); // PNG signature, IHDR length and type.
const idatTypeOffset = pngHeader.length + 13 + 4 + 4; // IHDR data, CRC and IDAT length.
const fastIDAT = Buffer.from('IDAT\x78\x01', 'latin1');

export function shouldUseFastPNG(browser: CRBrowser, size: Size, expectation: ScreenshotExpectation): boolean {
  if (expectation === 'new') {
    // Fast encoding produces larger files and saves little time on small screenshots.
    const isLocal = browser._isBrowserCollocatedWithServer && browser.attribution.playwright.options.isClientCollocatedWithServer;
    return !!isLocal && size.width * size.height >= 512 * 512;
  }

  // Match the reference encoding so identical screenshots can be compared without decoding.
  // Chromium writes IDAT immediately after IHDR, with a 78 01 zlib header in fast mode.
  // This is only an encoding hint. The comparator still validates and compares the images.
  return expectation.subarray(0, pngHeader.length).equals(pngHeader) &&
      expectation.subarray(idatTypeOffset, idatTypeOffset + fastIDAT.length).equals(fastIDAT);
}
