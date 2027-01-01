/**
 * Copyright (c) Microsoft Corporation.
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

import { PNG } from 'pngjs';
import zlib from 'node:zlib';

import type { ImageData } from '@isomorphic/imageUtils';

const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const rgbFormat = Buffer.from([8, 2, 0, 0, 0]);
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');

// Equal filtered scanlines with the same RGB layout imply equal pixels, even
// when the PNGs have different compression levels or chunk boundaries.
export function decodeScreenshotPNGs(actual: Buffer, expected: Buffer): [ImageData, ImageData] | null {
  const a = readRows(actual);
  const b = readRows(expected);
  if (a && b && a.width === b.width && a.height === b.height && a.rows.equals(b.rows))
    return null;
  return [a ? expandRows(a) : PNG.sync.read(actual), b ? expandRows(b) : PNG.sync.read(expected)];
}

type RGBRows = { rows: Buffer, width: number, height: number };

// Chromium writes opaque screenshots as non-interlaced RGB with only IHDR,
// IDAT and IEND chunks. Leave all other PNGs and error reporting to pngjs.
function readRows(buffer: Buffer): RGBRows | undefined {
  if (typeof zlib.crc32 !== 'function' || buffer.length < 57 || !buffer.subarray(0, 16).equals(pngHeader) ||
      !buffer.subarray(24, 29).equals(rgbFormat) || !buffer.subarray(-12).equals(pngEnd))
    return;
  if (zlib.crc32(buffer.subarray(12, 29)) !== buffer.readUInt32BE(29))
    return;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const size = (width * 3 + 1) * height;
  if (!width || !height || width > 65536 || size > 64 * 1024 * 1024)
    return;

  const chunks: Buffer[] = [];
  const limit = buffer.length - 12;
  for (let offset = 33; offset < limit;) {
    if (chunks.length >= 4096 || offset + 12 > limit || buffer.readUInt32BE(offset + 4) !== 0x49444154)
      return;
    const crcOffset = offset + 8 + buffer.readUInt32BE(offset);
    if (crcOffset + 4 > limit || zlib.crc32(buffer.subarray(offset + 4, crcOffset)) !== buffer.readUInt32BE(crcOffset))
      return;
    chunks.push(buffer.subarray(offset + 8, crcOffset));
    offset = crcOffset + 4;
  }
  let rows: Buffer;
  try {
    // One byte of spare space avoids a second allocation at the exact chunk boundary.
    rows = zlib.inflateSync(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks), {
      chunkSize: Math.max(64, size + 1), maxOutputLength: size,
    });
  } catch {
    return;
  }
  if (rows.length !== size)
    return;
  for (let i = 0; i < size; i += width * 3 + 1) {
    if (rows[i] > 4)
      return;
  }
  return { rows, width, height };
}

function expandRows({ rows, width, height }: RGBRows): ImageData {
  const stride = width * 4;
  const data = Buffer.allocUnsafe(stride * height);
  const zeros = Buffer.alloc(width * 3);
  let src = 0;
  let dst = 0;
  for (let y = 0; y < height; ++y) {
    const filter = rows[src++];
    // The Up filter stores deltas from the previous row. Identical rows are
    // common on web pages and we can copy them directly in RGBA format.
    if (filter === 2 && y && rows.subarray(src, src + width * 3).equals(zeros)) {
      data.copyWithin(dst, dst - stride, dst);
      dst += stride;
      src += width * 3;
      continue;
    }
    for (let x = 0; x < width; ++x) {
      for (let c = 0; c < 3; ++c) {
        const left = x ? data[dst - 4] : 0;
        const up = y ? data[dst - stride] : 0;
        let value = rows[src++];
        if (filter === 1)
          value += left;
        else if (filter === 2)
          value += up;
        else if (filter === 3)
          value += (left + up) >> 1;
        else if (filter === 4)
          value += paeth(left, up, x && y ? data[dst - stride - 4] : 0);
        data[dst++] = value;
      }
      data[dst++] = 255;
    }
  }
  return { width, height, data };
}

function paeth(left: number, up: number, corner: number): number {
  const p = left + up - corner;
  const a = Math.abs(p - left);
  const b = Math.abs(p - up);
  const c = Math.abs(p - corner);
  return a <= b && a <= c ? left : b <= c ? up : corner;
}
