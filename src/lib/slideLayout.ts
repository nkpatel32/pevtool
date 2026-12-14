export interface LayoutImageInput {
  id: string;
  name: string;
  src: string;
  naturalWidth: number;
  naturalHeight: number;
}

export interface PositionedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type GridLayoutMode = "smart" | 1 | 2 | 3;

export function isLandscapeImage(w: number, h: number): boolean {
  if (!w || !h) return false;
  return w / h > 1.12;
}

/**
 * Packs any number of cropped images (even 5, 6, 10+) into balanced carousel slides:
 * - 1 Landscape + 2 Portrait/Square -> 3 images on one slide (1 wide + 2 below)
 * - Landscape -> max 2 images per slide (stacked)
 * - Portrait / Square -> max 4 images per slide (2x2 grid)
 */
export function packImagesIntoSlides<T extends LayoutImageInput>(
  images: T[]
): T[][] {
  if (images.length === 0) return [];

  const remaining = [...images];
  const groups: T[][] = [];

  while (remaining.length > 0) {
    // Rule 1: Check next 3 items for 1 Landscape + 2 Portrait/Square
    if (remaining.length >= 3) {
      const trio = remaining.slice(0, 3);
      const landscapes = trio.filter((i) =>
        isLandscapeImage(i.naturalWidth, i.naturalHeight)
      );
      const portraits = trio.filter(
        (i) => !isLandscapeImage(i.naturalWidth, i.naturalHeight)
      );
      if (landscapes.length === 1 && portraits.length === 2) {
        groups.push([landscapes[0], portraits[0], portraits[1]]);
        remaining.splice(0, 3);
        continue;
      }
    }

    const first = remaining[0];
    const firstIsLand = isLandscapeImage(first.naturalWidth, first.naturalHeight);

    // Rule 2: Landscape -> up to 2 per slide
    if (firstIsLand) {
      if (
        remaining.length >= 2 &&
        isLandscapeImage(remaining[1].naturalWidth, remaining[1].naturalHeight)
      ) {
        groups.push([remaining[0], remaining[1]]);
        remaining.splice(0, 2);
      } else if (remaining.length === 2) {
        groups.push([remaining[0], remaining[1]]);
        remaining.splice(0, 2);
      } else {
        groups.push([remaining[0]]);
        remaining.splice(0, 1);
      }
      continue;
    }

    // Rule 3: Portrait / Square -> up to 4 per slide
    const batch: T[] = [];
    while (
      remaining.length > 0 &&
      batch.length < 4 &&
      !isLandscapeImage(remaining[0].naturalWidth, remaining[0].naturalHeight)
    ) {
      // If we already have 2 portraits and the next 3 would form a 1L+2P trio, stop at 2
      if (
        batch.length === 2 &&
        remaining.length >= 3 &&
        isLandscapeImage(remaining[0].naturalWidth, remaining[0].naturalHeight)
      ) {
        break;
      }
      batch.push(remaining.shift()!);
    }
    groups.push(batch);
  }

  return groups;
}

function fitInsideCell(
  natW: number,
  natH: number,
  cellX: number,
  cellY: number,
  cellW: number,
  cellH: number
): PositionedRect {
  const ratio = natW > 0 && natH > 0 ? natW / natH : 1;
  let drawW = cellW;
  let drawH = drawW / ratio;
  if (drawH > cellH) {
    drawH = cellH;
    drawW = drawH * ratio;
  }
  return {
    x: Math.round(cellX + (cellW - drawW) / 2),
    y: Math.round(cellY + (cellH - drawH) / 2),
    width: Math.round(drawW),
    height: Math.round(drawH),
  };
}

/**
 * Computes exact pixel coordinates for a slide's images using smart aspect-aware rules
 * or an explicit column count override.
 */
export function computeSmartSlideRects(
  images: LayoutImageInput[],
  mode: GridLayoutMode,
  gap: number,
  topMargin: number,
  bottomMargin: number,
  canvasW: number,
  canvasH: number
): PositionedRect[] {
  const count = images.length;
  if (count === 0) return [];

  const sidePad = 56;
  const availW = canvasW - sidePad * 2;
  const availH = Math.max(220, canvasH - topMargin - bottomMargin);

  // Special Smart Layout: 3 images with 1 Landscape + 2 Portrait/Square
  if (mode === "smart" && count === 3) {
    const landIdx = images.findIndex((i) =>
      isLandscapeImage(i.naturalWidth, i.naturalHeight)
    );
    const landCount = images.filter((i) =>
      isLandscapeImage(i.naturalWidth, i.naturalHeight)
    ).length;

    if (landCount === 1 && landIdx !== -1) {
      const topH = Math.round((availH - gap) * 0.44);
      const botH = availH - gap - topH;
      const halfW = (availW - gap) / 2;

      const rects: PositionedRect[] = new Array(3);
      let portraitSlot = 0;

      images.forEach((img, idx) => {
        if (idx === landIdx) {
          rects[idx] = fitInsideCell(
            img.naturalWidth,
            img.naturalHeight,
            sidePad,
            topMargin,
            availW,
            topH
          );
        } else {
          const colX = sidePad + portraitSlot * (halfW + gap);
          rects[idx] = fitInsideCell(
            img.naturalWidth,
            img.naturalHeight,
            colX,
            topMargin + topH + gap,
            halfW,
            botH
          );
          portraitSlot++;
        }
      });

      return rects;
    }
  }

  // Special Smart Layout: 2 images
  if (mode === "smart" && count === 2) {
    const anyLand = images.some((i) =>
      isLandscapeImage(i.naturalWidth, i.naturalHeight)
    );
    // Landscape -> 1 col x 2 rows (stacked); Portrait/Square -> 2 cols x 1 row (side-by-side)
    const cols = anyLand ? 1 : 2;
    const rows = anyLand ? 2 : 1;
    const cellW = (availW - gap * (cols - 1)) / cols;
    const cellH = (availH - gap * (rows - 1)) / rows;

    return images.map((img, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      return fitInsideCell(
        img.naturalWidth,
        img.naturalHeight,
        sidePad + col * (cellW + gap),
        topMargin + row * (cellH + gap),
        cellW,
        cellH
      );
    });
  }

  // General Grid (Smart 1, 4, etc. or manual 1/2/3 col override)
  const cols =
    mode === "smart"
      ? count === 1
        ? 1
        : count <= 4
          ? 2
          : 3
      : mode;
  const rows = Math.ceil(count / cols);
  const cellW = (availW - gap * (cols - 1)) / cols;
  const cellH = (availH - gap * (rows - 1)) / rows;

  return images.map((img, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    return fitInsideCell(
      img.naturalWidth,
      img.naturalHeight,
      sidePad + col * (cellW + gap),
      topMargin + row * (cellH + gap),
      cellW,
      cellH
    );
  });
}
