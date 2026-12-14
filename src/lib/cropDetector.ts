import sharp from "sharp";

export type CropMode = "auto" | "panel" | "bars-only" | "manual";

export interface CropBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DetectionResult {
  crop: CropBox;
  originalWidth: number;
  originalHeight: number;
  detectedBackground: { r: number; g: number; b: number };
  confidence: "high" | "medium" | "fallback";
}

interface RGB {
  r: number;
  g: number;
  b: number;
}

function colorDistance(a: RGB, b: RGB): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Estimates the dominant dark UI background color by sampling the outer edges
 * (top status bar area and bottom/side margins).
 */
function estimateUiBackground(
  data: Buffer,
  width: number,
  height: number,
  channels: number
): RGB {
  const buckets = new Map<
    string,
    { sumR: number; sumG: number; sumB: number; count: number }
  >();

  const samplePixel = (x: number, y: number) => {
    const idx = (y * width + x) * channels;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (maxC > 70 || maxC - minC > 18) return;

    const key = `${r >> 3},${g >> 3},${b >> 3}`;
    const entry = buckets.get(key) ?? { sumR: 0, sumG: 0, sumB: 0, count: 0 };
    entry.sumR += r;
    entry.sumG += g;
    entry.sumB += b;
    entry.count += 1;
    buckets.set(key, entry);
  };

  const stepX = Math.max(1, Math.floor(width / 60));
  const topBand = Math.max(4, Math.floor(height * 0.06));
  const bottomStart = Math.min(height - 1, Math.floor(height * 0.94));

  for (let y = 0; y < topBand; y += 2) {
    for (let x = 0; x < width; x += stepX) samplePixel(x, y);
  }
  for (let y = bottomStart; y < height; y += 2) {
    for (let x = 0; x < width; x += stepX) samplePixel(x, y);
  }

  let best: { sumR: number; sumG: number; sumB: number; count: number } | null =
    null;
  for (const entry of buckets.values()) {
    if (!best || entry.count > best.count) best = entry;
  }

  if (!best || best.count < 8) return { r: 20, g: 20, b: 20 };

  return {
    r: Math.round(best.sumR / best.count),
    g: Math.round(best.sumG / best.count),
    b: Math.round(best.sumB / best.count),
  };
}

/**
 * Builds a 2D per-pixel mask (1 = flat dark UI/letterbox background, 0 = content).
 * Uses BOTH color neutrality/darkness AND local gradient so dark textured photo
 * regions (e.g. dark grass, night sky, shadows) are NOT misclassified as UI chrome.
 */
function buildFlatUiMask(
  data: Buffer,
  w: number,
  h: number,
  channels: number,
  bg: RGB
): Uint8Array {
  const mask = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * channels;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC - minC;

      // Must be dark & low-saturation to be UI chrome / letterbox
      if (maxC > 62 || sat > 16) continue;

      // Local gradient check against right & bottom neighbors
      let grad = 0;
      if (x + 1 < w) {
        const rIdx = idx + channels;
        grad +=
          Math.abs(r - data[rIdx]) +
          Math.abs(g - data[rIdx + 1]) +
          Math.abs(b - data[rIdx + 2]);
      }
      if (y + 1 < h) {
        const bIdx = idx + w * channels;
        grad +=
          Math.abs(r - data[bIdx]) +
          Math.abs(g - data[bIdx + 1]) +
          Math.abs(b - data[bIdx + 2]);
      }

      const nearEstimatedBg = colorDistance({ r, g, b }, bg) <= 18;
      const nearPureBlack = maxC <= 18;

      if ((nearEstimatedBg || nearPureBlack) && grad <= 18) {
        mask[y * w + x] = 1;
      } else if (maxC <= 46 && sat <= 10 && grad <= 8) {
        mask[y * w + x] = 1;
      }
    }
  }

  return mask;
}

/**
 * Finds the longest contiguous interval [start, end) in a 1D boolean array,
 * bridging small gaps up to `maxGap`.
 */
function findBestSegment(
  flags: Uint8Array,
  startIdx: number,
  endIdx: number,
  maxGap: number
): { start: number; end: number; length: number } {
  const len = endIdx - startIdx;
  if (len <= 0) return { start: startIdx, end: endIdx, length: 0 };

  const closed = new Uint8Array(flags);
  let i = startIdx;
  while (i < endIdx) {
    if (closed[i] === 0) {
      let j = i;
      while (j < endIdx && closed[j] === 0) j++;
      if (i > startIdx && j < endIdx && j - i <= maxGap) {
        for (let k = i; k < j; k++) closed[k] = 1;
      }
      i = j;
    } else {
      i++;
    }
  }

  let bestStart = startIdx;
  let bestEnd = startIdx;
  let bestLen = 0;
  let curStart = -1;

  for (let idx = startIdx; idx < endIdx; idx++) {
    if (closed[idx] === 1) {
      if (curStart === -1) curStart = idx;
      const segLen = idx - curStart + 1;
      if (segLen > bestLen) {
        bestLen = segLen;
        bestStart = curStart;
        bestEnd = idx + 1;
      }
    } else {
      curStart = -1;
    }
  }

  return { start: bestStart, end: bestEnd, length: bestLen };
}

/**
 * Strips outer system notification/status bar and system navigation bars
 * (bottom in portrait, left/right in landscape).
 */
function stripSystemBars(
  mask: Uint8Array,
  w: number,
  h: number
): { left: number; top: number; right: number; bottom: number } {
  let top = 0;
  const maxTop = Math.floor(h * 0.11);
  for (let y = 0; y < maxTop; y++) {
    let flat = 0;
    for (let x = 0; x < w; x++) flat += mask[y * w + x];
    if (flat / w >= 0.72) {
      top = y + 1;
    } else if (y > Math.floor(h * 0.02)) {
      break;
    }
  }

  let bottom = h;
  const minBottom = Math.floor(h * 0.89);
  for (let y = h - 1; y >= minBottom; y--) {
    let flat = 0;
    for (let x = 0; x < w; x++) flat += mask[y * w + x];
    if (flat / w >= 0.78) {
      bottom = y;
    } else if (h - y > Math.floor(h * 0.02)) {
      break;
    }
  }

  let left = 0;
  const maxLeft = Math.floor(w * 0.12);
  for (let x = 0; x < maxLeft; x++) {
    let flat = 0;
    for (let y = top; y < bottom; y++) flat += mask[y * w + x];
    if (flat / Math.max(1, bottom - top) >= 0.8) {
      left = x + 1;
    } else if (x > Math.floor(w * 0.02)) {
      break;
    }
  }

  let right = w;
  const minRight = Math.floor(w * 0.88);
  for (let x = w - 1; x >= minRight; x--) {
    let flat = 0;
    for (let y = top; y < bottom; y++) flat += mask[y * w + x];
    if (flat / Math.max(1, bottom - top) >= 0.8) {
      right = x;
    } else if (w - x > Math.floor(w * 0.02)) {
      break;
    }
  }

  return { left, top, right, bottom };
}

/**
 * Crisp 2D photo / Lightroom panel bounding box detector.
 */
export async function detectPhotoCrop(
  imageBuffer: Buffer,
  mode: CropMode = "auto",
  knownSize?: { width: number; height: number }
): Promise<DetectionResult> {
  const image = sharp(imageBuffer, { sequentialRead: true }).rotate();
  let origWidth = knownSize?.width ?? 0;
  let origHeight = knownSize?.height ?? 0;
  if (!origWidth || !origHeight) {
    const metadata = await image.metadata();
    origWidth = metadata.width ?? 0;
    origHeight = metadata.height ?? 0;
  }

  if (origWidth < 10 || origHeight < 10) {
    return {
      crop: { left: 0, top: 0, width: origWidth, height: origHeight },
      originalWidth: origWidth,
      originalHeight: origHeight,
      detectedBackground: { r: 20, g: 20, b: 20 },
      confidence: "fallback",
    };
  }

  // Analyze at ~720px max dimension for 2x faster 2D scanning while keeping ~1-2px accuracy
  const maxDim = 720;
  const scale = Math.min(1, maxDim / Math.max(origWidth, origHeight));
  const w = Math.max(1, Math.round(origWidth * scale));
  const h = Math.max(1, Math.round(origHeight * scale));

  const { data, info } = await image
    .resize(w, h, { fit: "fill", kernel: "nearest" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const channels = info.channels;
  const bg = estimateUiBackground(data, w, h, channels);
  const mask = buildFlatUiMask(data, w, h, channels, bg);
  const sys = stripSystemBars(mask, w, h);

  if (mode === "bars-only") {
    const topY = sys.top > 0 ? sys.top : Math.round(h * 0.04);
    const bottomY = sys.bottom < h ? sys.bottom : Math.round(h * 0.955);
    const crop = scaleCropToOriginal(
      {
        left: sys.left,
        top: topY,
        width: Math.max(1, sys.right - sys.left),
        height: Math.max(1, bottomY - topY),
      },
      w,
      h,
      origWidth,
      origHeight
    );
    return {
      crop,
      originalWidth: origWidth,
      originalHeight: origHeight,
      detectedBackground: bg,
      confidence: "medium",
    };
  }

  const isLandscapeScreen = w > h * 1.08;
  const innerH = Math.max(1, sys.bottom - sys.top);
  const innerW = Math.max(1, sys.right - sys.left);

  if (mode === "panel") {
    // Crop the Lightroom Adjustment Panel (sliders/HSL/WB)
    // In landscape, it's typically on the right side (after the photo gap).
    // In portrait, it's typically in the bottom ~35% above the nav bar.
    if (isLandscapeScreen) {
      // Find columns with sparse slider content (5%..65% non-flat) in the right half
      const colFlags = new Uint8Array(w);
      for (let x = Math.floor(w * 0.45); x < sys.right; x++) {
        let content = 0;
        for (let y = sys.top; y < sys.bottom; y++) {
          if (mask[y * w + x] === 0) content++;
        }
        const ratio = content / innerH;
        if (ratio >= 0.03 && ratio <= 0.65) colFlags[x] = 1;
      }
      const segX = findBestSegment(
        colFlags,
        Math.floor(w * 0.45),
        sys.right,
        Math.round(w * 0.025)
      );
      if (segX.length >= w * 0.15) {
        const crop = scaleCropToOriginal(
          {
            left: segX.start,
            top: sys.top,
            width: segX.length,
            height: innerH,
          },
          w,
          h,
          origWidth,
          origHeight
        );
        return {
          crop,
          originalWidth: origWidth,
          originalHeight: origHeight,
          detectedBackground: bg,
          confidence: "high",
        };
      }
    }
  }

  // "auto" mode: Crisp Photo Bounding Box Detection
  let bestLeft = sys.left;
  let bestRight = sys.right;
  let bestTop = sys.top;
  let bestBottom = sys.bottom;
  let confidence: "high" | "medium" | "fallback" = "high";

  if (isLandscapeScreen) {
    // In landscape Lightroom, photo is a dense vertical block (high non-flat ratio)
    // whereas the adjustment panel on the right is mostly flat dark UI (~75-90% flat).
    const colDense = new Uint8Array(w);
    for (let x = sys.left; x < sys.right; x++) {
      let nonFlat = 0;
      for (let y = sys.top; y < sys.bottom; y++) {
        if (mask[y * w + x] === 0) nonFlat++;
      }
      if (nonFlat / innerH >= 0.42) {
        colDense[x] = 1;
      }
    }

    const segX = findBestSegment(
      colDense,
      sys.left,
      sys.right,
      Math.max(4, Math.round(w * 0.01))
    );

    if (segX.length >= innerW * 0.18) {
      bestLeft = segX.start;
      bestRight = segX.end;
    } else {
      confidence = "medium";
    }

    // Now scan rows strictly inside [bestLeft, bestRight)
    const boxW = Math.max(1, bestRight - bestLeft);
    const rowDense = new Uint8Array(h);
    for (let y = sys.top; y < sys.bottom; y++) {
      let nonFlat = 0;
      for (let x = bestLeft; x < bestRight; x++) {
        if (mask[y * w + x] === 0) nonFlat++;
      }
      if (nonFlat / boxW >= 0.35) {
        rowDense[y] = 1;
      }
    }

    const segY = findBestSegment(
      rowDense,
      sys.top,
      sys.bottom,
      Math.max(4, Math.round(h * 0.015))
    );
    if (segY.length >= innerH * 0.25) {
      bestTop = segY.start;
      bestBottom = segY.end;
    }
  } else {
    // Portrait Lightroom: top toolbar + photo in middle + bottom editing panel
    // Photo rows have high non-flat coverage AND wide contiguous horizontal span.
    const rowDense = new Uint8Array(h);
    for (let y = sys.top; y < sys.bottom; y++) {
      let nonFlat = 0;
      let curRun = 0;
      let maxRun = 0;
      for (let x = sys.left; x < sys.right; x++) {
        if (mask[y * w + x] === 0) {
          nonFlat++;
          curRun++;
          if (curRun > maxRun) maxRun = curRun;
        } else {
          curRun = 0;
        }
      }
      if (nonFlat / innerW >= 0.32 && maxRun / innerW >= 0.25) {
        rowDense[y] = 1;
      }
    }

    const segY = findBestSegment(
      rowDense,
      sys.top,
      sys.bottom,
      Math.max(4, Math.round(h * 0.012))
    );

    if (segY.length >= innerH * 0.2) {
      bestTop = segY.start;
      bestBottom = segY.end;
    } else {
      confidence = "fallback";
      bestTop = Math.round(h * 0.12);
      bestBottom = Math.round(h * 0.78);
    }

    // Refine left & right strictly within [bestTop, bestBottom)
    const boxH = Math.max(1, bestBottom - bestTop);
    const colDense = new Uint8Array(w);
    for (let x = sys.left; x < sys.right; x++) {
      let nonFlat = 0;
      for (let y = bestTop; y < bestBottom; y++) {
        if (mask[y * w + x] === 0) nonFlat++;
      }
      if (nonFlat / boxH >= 0.25) {
        colDense[x] = 1;
      }
    }

    const segX = findBestSegment(
      colDense,
      sys.left,
      sys.right,
      Math.max(3, Math.round(w * 0.01))
    );
    if (segX.length >= innerW * 0.2) {
      bestLeft = segX.start;
      bestRight = segX.end;
    }
  }

  // Final crisp edge snap: trim any lingering >92% flat border rows/cols on all 4 sides
  const snapTrim = () => {
    while (bestTop < bestBottom - 16) {
      let flat = 0;
      for (let x = bestLeft; x < bestRight; x++) flat += mask[bestTop * w + x];
      if (flat / Math.max(1, bestRight - bestLeft) > 0.9) bestTop++;
      else break;
    }
    while (bestBottom > bestTop + 16) {
      let flat = 0;
      for (let x = bestLeft; x < bestRight; x++)
        flat += mask[(bestBottom - 1) * w + x];
      if (flat / Math.max(1, bestRight - bestLeft) > 0.9) bestBottom--;
      else break;
    }
    while (bestLeft < bestRight - 16) {
      let flat = 0;
      for (let y = bestTop; y < bestBottom; y++) flat += mask[y * w + bestLeft];
      if (flat / Math.max(1, bestBottom - bestTop) > 0.9) bestLeft++;
      else break;
    }
    while (bestRight > bestLeft + 16) {
      let flat = 0;
      for (let y = bestTop; y < bestBottom; y++)
        flat += mask[y * w + (bestRight - 1)];
      if (flat / Math.max(1, bestBottom - bestTop) > 0.9) bestRight--;
      else break;
    }
  };
  snapTrim();

  const crop = scaleCropToOriginal(
    {
      left: bestLeft,
      top: bestTop,
      width: Math.max(1, bestRight - bestLeft),
      height: Math.max(1, bestBottom - bestTop),
    },
    w,
    h,
    origWidth,
    origHeight
  );

  return {
    crop,
    originalWidth: origWidth,
    originalHeight: origHeight,
    detectedBackground: bg,
    confidence,
  };
}

function scaleCropToOriginal(
  box: CropBox,
  analysisW: number,
  analysisH: number,
  origW: number,
  origH: number
): CropBox {
  const scaleX = origW / analysisW;
  const scaleY = origH / analysisH;

  const left = Math.max(0, Math.min(origW - 1, Math.round(box.left * scaleX)));
  const top = Math.max(0, Math.min(origH - 1, Math.round(box.top * scaleY)));
  const right = Math.max(
    left + 1,
    Math.min(origW, Math.round((box.left + box.width) * scaleX))
  );
  const bottom = Math.max(
    top + 1,
    Math.min(origH, Math.round((box.top + box.height) * scaleY))
  );

  return {
    left,
    top,
    width: right - left,
    height: bottom - top,
  };
}
