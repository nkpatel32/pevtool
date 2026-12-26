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
 * Estimates the dominant dark UI background color from outer status/nav zones.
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
    if (maxC > 75 || maxC - minC > 18) return;

    const key = `${r >> 3},${g >> 3},${b >> 3}`;
    const entry = buckets.get(key) ?? { sumR: 0, sumG: 0, sumB: 0, count: 0 };
    entry.sumR += r;
    entry.sumG += g;
    entry.sumB += b;
    entry.count += 1;
    buckets.set(key, entry);
  };

  const stepX = Math.max(1, Math.floor(width / 64));
  const topBand = Math.max(4, Math.floor(height * 0.07));
  const bottomStart = Math.min(height - 1, Math.floor(height * 0.93));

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

  if (!best || best.count < 8) return { r: 24, g: 24, b: 24 };

  return {
    r: Math.round(best.sumR / best.count),
    g: Math.round(best.sumG / best.count),
    b: Math.round(best.sumB / best.count),
  };
}

/**
 * 2D per-pixel mask: 1 = flat dark UI/letterbox background, 0 = photo/content.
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

      if (maxC > 68 || sat > 16) continue;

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

      const nearEstimatedBg = colorDistance({ r, g, b }, bg) <= 20;
      const nearPureBlack = maxC <= 18;

      if ((nearEstimatedBg || nearPureBlack) && grad <= 18) {
        mask[y * w + x] = 1;
      } else if (maxC <= 56 && sat <= 10 && grad <= 10) {
        mask[y * w + x] = 1;
      }
    }
  }

  return mask;
}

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
 * Detects outer system notification/status bar and system navigation bar
 * (top/bottom in portrait, top + left/right in landscape).
 */
function stripSystemBars(
  mask: Uint8Array,
  w: number,
  h: number
): { left: number; top: number; right: number; bottom: number } {
  const isLandscape = w > h * 1.08;

  // Top status bar: scan up to 10% height
  let top = 0;
  const maxTop = Math.floor(h * 0.1);
  const minStatus = Math.floor(h * 0.025);
  for (let y = 0; y < maxTop; y++) {
    let flat = 0;
    for (let x = 0; x < w; x++) flat += mask[y * w + x];
    if (flat / w >= 0.7) {
      top = y + 1;
    } else if (y >= minStatus) {
      break;
    }
  }

  // Bottom navigation bar (mainly portrait, up to 9% height)
  let bottom = h;
  const minBottom = Math.floor(h * (isLandscape ? 0.94 : 0.91));
  const minNav = Math.floor(h * 0.02);
  for (let y = h - 1; y >= minBottom; y--) {
    let flat = 0;
    for (let x = 0; x < w; x++) flat += mask[y * w + x];
    if (flat / w >= 0.74) {
      bottom = y;
    } else if (h - y >= minNav) {
      break;
    }
  }

  // Left & Right system navigation / cutout margins (mainly landscape, up to 10% width)
  let left = 0;
  const maxLeft = Math.floor(w * (isLandscape ? 0.1 : 0.05));
  for (let x = 0; x < maxLeft; x++) {
    let flat = 0;
    for (let y = top; y < bottom; y++) flat += mask[y * w + x];
    if (flat / Math.max(1, bottom - top) >= 0.78) {
      left = x + 1;
    } else if (x >= Math.floor(w * 0.015)) {
      break;
    }
  }

  let right = w;
  const minRight = Math.floor(w * (isLandscape ? 0.9 : 0.95));
  for (let x = w - 1; x >= minRight; x--) {
    let flat = 0;
    for (let y = top; y < bottom; y++) flat += mask[y * w + x];
    if (flat / Math.max(1, bottom - top) >= 0.78) {
      right = x;
    } else if (w - x >= Math.floor(w * 0.015)) {
      break;
    }
  }

  return { left, top, right, bottom };
}

/**
 * Locates the dense photo bounding box inside the system-bar-stripped region.
 */
function findPhotoBox(
  mask: Uint8Array,
  w: number,
  h: number,
  sys: { left: number; top: number; right: number; bottom: number }
): {
  left: number;
  top: number;
  right: number;
  bottom: number;
  confidence: "high" | "medium" | "fallback";
} {
  const isLandscapeScreen = w > h * 1.08;
  const innerH = Math.max(1, sys.bottom - sys.top);
  const innerW = Math.max(1, sys.right - sys.left);

  let bestLeft = sys.left;
  let bestRight = sys.right;
  let bestTop = sys.top;
  let bestBottom = sys.bottom;
  let confidence: "high" | "medium" | "fallback" = "high";

  if (isLandscapeScreen) {
    // Photo in landscape has high vertical non-flat density (>= 45%),
    // whereas slider panels on the right are mostly flat dark UI.
    const colDense = new Uint8Array(w);
    for (let x = sys.left; x < sys.right; x++) {
      let nonFlat = 0;
      for (let y = sys.top; y < sys.bottom; y++) {
        if (mask[y * w + x] === 0) nonFlat++;
      }
      if (nonFlat / innerH >= 0.45) {
        colDense[x] = 1;
      }
    }

    const segX = findBestSegment(
      colDense,
      sys.left,
      sys.right,
      Math.max(4, Math.round(w * 0.012))
    );

    if (segX.length >= innerW * 0.18) {
      bestLeft = segX.start;
      bestRight = segX.end;
    } else {
      confidence = "medium";
    }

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
    // Portrait: top toolbar + photo in middle + bottom editing panel.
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
      if (nonFlat / innerW >= 0.34 && maxRun / innerW >= 0.28) {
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
      bestBottom = Math.round(h * 0.76);
    }

    const boxH = Math.max(1, bestBottom - bestTop);
    const colDense = new Uint8Array(w);
    for (let x = sys.left; x < sys.right; x++) {
      let nonFlat = 0;
      for (let y = bestTop; y < bestBottom; y++) {
        if (mask[y * w + x] === 0) nonFlat++;
      }
      if (nonFlat / boxH >= 0.28) {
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

  // Crisp edge trim: remove lingering >88% flat border rows/cols
  while (bestTop < bestBottom - 16) {
    let flat = 0;
    for (let x = bestLeft; x < bestRight; x++) flat += mask[bestTop * w + x];
    if (flat / Math.max(1, bestRight - bestLeft) > 0.88) bestTop++;
    else break;
  }
  while (bestBottom > bestTop + 16) {
    let flat = 0;
    for (let x = bestLeft; x < bestRight; x++)
      flat += mask[(bestBottom - 1) * w + x];
    if (flat / Math.max(1, bestRight - bestLeft) > 0.88) bestBottom--;
    else break;
  }
  while (bestLeft < bestRight - 16) {
    let flat = 0;
    for (let y = bestTop; y < bestBottom; y++) flat += mask[y * w + bestLeft];
    if (flat / Math.max(1, bestBottom - bestTop) > 0.88) bestLeft++;
    else break;
  }
  while (bestRight > bestLeft + 16) {
    let flat = 0;
    for (let y = bestTop; y < bestBottom; y++)
      flat += mask[y * w + (bestRight - 1)];
    if (flat / Math.max(1, bestBottom - bestTop) > 0.88) bestRight--;
    else break;
  }

  return {
    left: bestLeft,
    top: bestTop,
    right: bestRight,
    bottom: bestBottom,
    confidence,
  };
}

/**
 * Crisp 2D photo / editor panel / system bar detector.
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
      detectedBackground: { r: 24, g: 24, b: 24 },
      confidence: "fallback",
    };
  }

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
    const topY = sys.top > 0 ? sys.top : Math.round(h * 0.042);
    const bottomY = sys.bottom < h ? sys.bottom : Math.round(h * 0.958);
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

  const photo = findPhotoBox(mask, w, h, sys);
  const isLandscapeScreen = w > h * 1.08;

  if (mode === "panel") {
    if (isLandscapeScreen) {
      // Landscape: panel sits to the right (or left) of the detected photo
      const rightSpace = sys.right - photo.right;
      const leftSpace = photo.left - sys.left;
      const pLeft =
        rightSpace >= leftSpace ? Math.min(sys.right - 20, photo.right + 4) : sys.left;
      const pRight =
        rightSpace >= leftSpace ? sys.right : Math.max(sys.left + 20, photo.left - 4);

      if (pRight - pLeft >= w * 0.14) {
        // Trim outer pure-empty margins
        let trimL = pLeft;
        let trimR = pRight;
        let trimT = sys.top;
        let trimB = sys.bottom;
        const pH = Math.max(1, trimB - trimT);
        while (trimL < trimR - 20) {
          let nonFlat = 0;
          for (let y = trimT; y < trimB; y++) if (mask[y * w + trimL] === 0) nonFlat++;
          if (nonFlat / pH < 0.03) trimL++;
          else break;
        }
        while (trimR > trimL + 20) {
          let nonFlat = 0;
          for (let y = trimT; y < trimB; y++) if (mask[y * w + (trimR - 1)] === 0) nonFlat++;
          if (nonFlat / pH < 0.03) trimR--;
          else break;
        }
        const pW = Math.max(1, trimR - trimL);
        while (trimT < trimB - 20) {
          let nonFlat = 0;
          for (let x = trimL; x < trimR; x++) if (mask[trimT * w + x] === 0) nonFlat++;
          if (nonFlat / pW < 0.03) trimT++;
          else break;
        }
        while (trimB > trimT + 20) {
          let nonFlat = 0;
          for (let x = trimL; x < trimR; x++) if (mask[(trimB - 1) * w + x] === 0) nonFlat++;
          if (nonFlat / pW < 0.03) trimB--;
          else break;
        }

        const crop = scaleCropToOriginal(
          {
            left: trimL,
            top: trimT,
            width: Math.max(1, trimR - trimL),
            height: Math.max(1, trimB - trimT),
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
    } else {
      // Portrait: editor slider panel sits BELOW the detected photo
      let trimT = Math.min(sys.bottom - 20, photo.bottom + 4);
      let trimB = sys.bottom;
      let trimL = sys.left;
      let trimR = sys.right;

      if (trimB - trimT < h * 0.12) {
        trimT = Math.round(h * 0.62);
      }

      const pW = Math.max(1, trimR - trimL);
      while (trimT < trimB - 20) {
        let nonFlat = 0;
        for (let x = trimL; x < trimR; x++) if (mask[trimT * w + x] === 0) nonFlat++;
        if (nonFlat / pW < 0.025) trimT++;
        else break;
      }
      while (trimB > trimT + 20) {
        let nonFlat = 0;
        for (let x = trimL; x < trimR; x++) if (mask[(trimB - 1) * w + x] === 0) nonFlat++;
        if (nonFlat / pW < 0.025) trimB--;
        else break;
      }
      const pH = Math.max(1, trimB - trimT);
      while (trimL < trimR - 20) {
        let nonFlat = 0;
        for (let y = trimT; y < trimB; y++) if (mask[y * w + trimL] === 0) nonFlat++;
        if (nonFlat / pH < 0.025) trimL++;
        else break;
      }
      while (trimR > trimL + 20) {
        let nonFlat = 0;
        for (let y = trimT; y < trimB; y++) if (mask[y * w + (trimR - 1)] === 0) nonFlat++;
        if (nonFlat / pH < 0.025) trimR--;
        else break;
      }

      const crop = scaleCropToOriginal(
        {
          left: trimL,
          top: trimT,
          width: Math.max(1, trimR - trimL),
          height: Math.max(1, trimB - trimT),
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

  const crop = scaleCropToOriginal(
    {
      left: photo.left,
      top: photo.top,
      width: Math.max(1, photo.right - photo.left),
      height: Math.max(1, photo.bottom - photo.top),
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
    confidence: photo.confidence,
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
