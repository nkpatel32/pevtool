"use client";
/* eslint-disable @next/next/no-img-element */

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import JSZip from "jszip";
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Download,
  FolderArchive,
  Heart,
  ImagePlus,
  Layers,
  LayoutGrid,
  Loader2,
  Magnet,
  Maximize2,
  MessageCircle,
  Plus,
  Redo2,
  Send,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import {
  computeSmartSlideRects,
  GridLayoutMode,
  packImagesIntoSlides,
} from "@/lib/slideLayout";
import {
  CustomFontRecord,
  FontStyleKey,
  FREE_FONT_LIBRARY,
  getFontOption,
  GOOGLE_FONTS_URL,
  loadSavedCustomFonts,
  persistCustomFonts,
  registerCustomFontFace,
} from "@/lib/fontLibrary";
import {
  SavedComposerConfig,
  SavedComposerSlide,
} from "@/lib/supabasePresets";
import { loadComposerDraft, saveComposerDraft } from "@/lib/draftStore";
import SmoothColorPicker from "./SmoothColorPicker";

export interface ComposerInputImage {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
}

type AspectPreset = "4:5" | "1:1" | "9:16";
type IconKind =
  | "heart"
  | "comment"
  | "share"
  | "bookmark"
  | "arrow-right"
  | "sparkles";

interface BaseLayer {
  id: string;
  zIndex: number;
  x: number;
  y: number;
}

type GlassEffectMode = "none" | "blend" | "frosted" | "clear" | "blur";

interface ImageLayer extends BaseLayer {
  type: "image";
  name: string;
  src: string;
  foregroundSrc?: string;
  naturalWidth: number;
  naturalHeight: number;
  width: number;
  height: number;
  borderWidth: number;
  borderColor: string;
  borderRadius: number;
  shadow: boolean;
  fitMode?: "cover" | "contain";
  glassEffect?: GlassEffectMode;
}

interface TextLayer extends BaseLayer {
  type: "text";
  text: string;
  fontSize: number;
  fontStyle: FontStyleKey;
  color: string;
  align: "left" | "center" | "right";
  shadow: boolean;
  maxWidth: number;
  letterSpacing?: number;
  pillBg?: string | null;
  strokeWidth?: number;
  strokeColor?: string;
}

const CURATED_GRADIENTS: Array<{ name: string; css: string; stops: [string, string, string] }> = [
  { name: "Emerald", css: "linear-gradient(135deg, #061814 0%, #0d2e26 50%, #071112 100%)", stops: ["#061814", "#0d2e26", "#071112"] },
  { name: "Midnight", css: "linear-gradient(135deg, #090d16 0%, #141e30 50%, #0b0f17 100%)", stops: ["#090d16", "#141e30", "#0b0f17"] },
  { name: "Charcoal", css: "linear-gradient(135deg, #161210 0%, #2b211c 50%, #110e0d 100%)", stops: ["#161210", "#2b211c", "#110e0d"] },
  { name: "Rose", css: "linear-gradient(135deg, #160c14 0%, #2a1423 50%, #0d0a10 100%)", stops: ["#160c14", "#2a1423", "#0d0a10"] },
  { name: "Ocean", css: "linear-gradient(135deg, #071521 0%, #0e2a42 50%, #08101a 100%)", stops: ["#071521", "#0e2a42", "#08101a"] },
  { name: "Amber", css: "linear-gradient(135deg, #18130a 0%, #302412 50%, #110d08 100%)", stops: ["#18130a", "#302412", "#110d08"] },
  { name: "Plum", css: "linear-gradient(135deg, #120c1d 0%, #24163b 50%, #0c0914 100%)", stops: ["#120c1d", "#24163b", "#0c0914"] },
  { name: "Noir", css: "linear-gradient(135deg, #08080a 0%, #16161a 50%, #050507 100%)", stops: ["#08080a", "#16161a", "#050507"] },
];

const TEXT_PILL_OPTIONS: Array<{ label: string; value: string | null }> = [
  { label: "None", value: null },
  { label: "Dark", value: "rgba(0, 0, 0, 0.65)" },
  { label: "Frost", value: "rgba(255, 255, 255, 0.16)" },
  { label: "Sky", value: "rgba(14, 165, 233, 0.25)" },
  { label: "Amber", value: "rgba(245, 158, 11, 0.25)" },
];

interface IconLayer extends BaseLayer {
  type: "icon";
  icon: IconKind;
  size: number;
  color: string;
  strokeWidth: number;
}

type CanvasLayer = ImageLayer | TextLayer | IconLayer;

interface SlideData {
  id: string;
  layers: CanvasLayer[];
  bgColor: string;
  bgGradient?: string | null;
  bgImageSrc: string | null;
  bgBlur: number;
  bgDim: number;
}

interface CopiedPhotoStyle {
  borderWidth: number;
  borderColor: string;
  borderRadius: number;
  shadow: boolean;
  fitMode?: "cover" | "contain";
  glassEffect?: GlassEffectMode;
}

export interface SlideComposerHandle {
  loadCroppedImages: (images: ComposerInputImage[]) => void;
  setCopiedSize: (size: { width: number; height: number }) => void;
  exportPresetState: () => SavedComposerConfig;
  renderThumbnail: () => Promise<string | null>;
  applyPresetState: (
    preset: SavedComposerConfig,
    options: { loadImages: boolean; loadOverlays: boolean }
  ) => void;
}

let layerUidCounter = 1;
function nextUid(prefix: string): string {
  return `${prefix}-${layerUidCounter++}`;
}

const CANVAS_SIZES: Record<AspectPreset, { w: number; h: number; label: string }> = {
  "4:5": { w: 1080, h: 1350, label: "4:5 Carousel (1080×1350)" },
  "1:1": { w: 1080, h: 1080, label: "1:1 Square (1080×1080)" },
  "9:16": { w: 1080, h: 1920, label: "9:16 Story (1080×1920)" },
};

function createEmptySlide(
  bgImageSrc: string | null = null,
  bgColor = "#121417",
  bgBlur = 24,
  bgDim = 45
): SlideData {
  return {
    id: nextUid("slide"),
    layers: [],
    bgColor,
    bgImageSrc,
    bgBlur,
    bgDim,
  };
}

function renderIconSvg(
  icon: IconKind,
  size: number,
  color: string,
  strokeWidth: number
) {
  const props = { size, color, strokeWidth };
  switch (icon) {
    case "heart":
      return <Heart {...props} />;
    case "comment":
      return <MessageCircle {...props} />;
    case "share":
      return <Send {...props} />;
    case "bookmark":
      return <Bookmark {...props} />;
    case "arrow-right":
      return <ChevronRight {...props} />;
    case "sparkles":
      return <Sparkles {...props} />;
  }
}

function drawVectorIcon(
  ctx: CanvasRenderingContext2D,
  icon: IconKind,
  x: number,
  y: number,
  size: number,
  color: string,
  strokeWidth: number
) {
  ctx.save();
  ctx.translate(x, y);
  const scale = size / 24;
  ctx.scale(scale, scale);
  ctx.strokeStyle = color;
  ctx.fillStyle = "transparent";
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (icon === "heart") {
    const p = new Path2D(
      "M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"
    );
    ctx.stroke(p);
  } else if (icon === "comment") {
    const p = new Path2D("M7.9 20A9 9 0 1 0 4 16.1L2 22Z");
    ctx.stroke(p);
  } else if (icon === "share") {
    const p1 = new Path2D(
      "M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z"
    );
    const p2 = new Path2D("m21.854 2.147-10.94 10.939");
    ctx.stroke(p1);
    ctx.stroke(p2);
  } else if (icon === "bookmark") {
    const p = new Path2D("m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z");
    ctx.stroke(p);
  } else if (icon === "arrow-right") {
    const p = new Path2D("m9 18 6-6-6-6");
    ctx.stroke(p);
  } else if (icon === "sparkles") {
    const p = new Path2D(
      "M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"
    );
    ctx.stroke(p);
  }

  ctx.restore();
}

const IMAGE_CACHE = new Map<string, HTMLImageElement>();

function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = IMAGE_CACHE.get(src);
  if (cached && cached.complete) {
    return Promise.resolve(cached);
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (IMAGE_CACHE.size > 200) {
        const firstKey = IMAGE_CACHE.keys().next().value;
        if (firstKey) IMAGE_CACHE.delete(firstKey);
      }
      IMAGE_CACHE.set(src, img);
      resolve(img);
    };
    img.onerror = reject;
    img.src = src;
  });
}

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const result: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (paragraph === "") {
      result.push("");
      continue;
    }
    const words = paragraph.split(/(\s+)/);
    let currentLine = "";
    for (const part of words) {
      const testLine = currentLine + part;
      if (ctx.measureText(testLine).width <= maxWidth || currentLine === "") {
        currentLine = testLine;
      } else {
        result.push(currentLine.trimEnd());
        currentLine = part.trimStart();
      }
    }
    if (currentLine !== "") {
      result.push(currentLine);
    }
  }
  return result;
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const iw = img.naturalWidth || w;
  const ih = img.naturalHeight || h;
  const scale = Math.max(w / iw, h / ih);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (iw - sw) / 2;
  const sy = (ih - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function drawImageContain(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const iw = img.naturalWidth || w;
  const ih = img.naturalHeight || h;
  const scale = Math.min(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
}

async function renderSlideToDataUrl(
  slide: SlideData,
  canvasSize: { w: number; h: number },
  fmt: "png" | "jpeg",
  customFonts: CustomFontRecord[] = []
): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = canvasSize.w;
  canvas.height = canvasSize.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.fillStyle = slide.bgColor;
  ctx.fillRect(0, 0, canvasSize.w, canvasSize.h);

  if (slide.bgGradient) {
    const preset = CURATED_GRADIENTS.find((g) => g.css === slide.bgGradient);
    if (preset) {
      const grad = ctx.createLinearGradient(0, 0, canvasSize.w, canvasSize.h);
      grad.addColorStop(0, preset.stops[0]);
      grad.addColorStop(0.5, preset.stops[1]);
      grad.addColorStop(1, preset.stops[2]);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvasSize.w, canvasSize.h);
    }
  }

  if (slide.bgImageSrc) {
    const bgImg = await loadImage(slide.bgImageSrc);
    const scale = Math.max(
      canvasSize.w / bgImg.naturalWidth,
      canvasSize.h / bgImg.naturalHeight
    );
    const drawW = bgImg.naturalWidth * scale;
    const drawH = bgImg.naturalHeight * scale;
    const dx = (canvasSize.w - drawW) / 2;
    const dy = (canvasSize.h - drawH) / 2;

    ctx.save();
    if (slide.bgBlur > 0) {
      ctx.filter = `blur(${slide.bgBlur}px)`;
    }
    ctx.drawImage(bgImg, dx - 20, dy - 20, drawW + 40, drawH + 40);
    ctx.restore();

    if (slide.bgDim > 0) {
      ctx.fillStyle = `rgba(0, 0, 0, ${slide.bgDim / 100})`;
      ctx.fillRect(0, 0, canvasSize.w, canvasSize.h);
    }
  }

  type RenderItem =
    | { kind: "image-base"; layer: ImageLayer; z: number }
    | { kind: "image-fg"; layer: ImageLayer; z: number }
    | { kind: "other"; layer: TextLayer | IconLayer; z: number };

  const renderItems: RenderItem[] = [];
  for (const layer of slide.layers) {
    if (layer.type === "image") {
      renderItems.push({ kind: "image-base", layer, z: layer.zIndex });
      if (layer.foregroundSrc) {
        renderItems.push({ kind: "image-fg", layer, z: layer.zIndex + 10 });
      }
    } else {
      renderItems.push({ kind: "other", layer, z: layer.zIndex });
    }
  }
  renderItems.sort((a, b) => a.z - b.z);

  if (typeof document !== "undefined" && document.fonts) {
    await document.fonts.ready;
    for (const layer of slide.layers) {
      if (layer.type === "text") {
        const fontOpt = getFontOption(layer.fontStyle, customFonts);
        try {
          await document.fonts.load(
            `${fontOpt.weight} ${layer.fontSize}px ${fontOpt.cssFamily}`
          );
        } catch {
          // Ignore individual font load errors
        }
      }
    }
  }

  for (const item of renderItems) {
    if (item.kind === "image-base") {
      const layer = item.layer;
      const img = await loadImage(layer.src);
      ctx.save();

      const glass = layer.glassEffect ?? "none";

      if (layer.shadow && glass === "none") {
        ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
        ctx.shadowBlur = 28;
        ctx.shadowOffsetY = 10;
      }

      const r = Math.min(layer.borderRadius, layer.width / 2, layer.height / 2);
      ctx.beginPath();
      ctx.roundRect(layer.x, layer.y, layer.width, layer.height, r);
      if (glass === "none") {
        ctx.fillStyle = layer.borderColor;
        ctx.fill();
      }

      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      ctx.save();
      ctx.clip();

      if (glass === "none") {
        if (layer.fitMode === "contain") {
          drawImageContain(ctx, img, layer.x, layer.y, layer.width, layer.height);
        } else {
          drawImageCover(ctx, img, layer.x, layer.y, layer.width, layer.height);
        }
      } else {
        // 1. For Frosted / Clear / Blur, render blurred background inside the card clip
        if (glass === "frosted" || glass === "clear" || glass === "blur") {
          const extraBlur =
            glass === "frosted" ? 20 : glass === "blur" ? 26 : 4;
          ctx.fillStyle = slide.bgColor;
          ctx.fillRect(layer.x, layer.y, layer.width, layer.height);
          if (slide.bgGradient) {
            const preset = CURATED_GRADIENTS.find(
              (g) => g.css === slide.bgGradient
            );
            if (preset) {
              const grad = ctx.createLinearGradient(
                0,
                0,
                canvasSize.w,
                canvasSize.h
              );
              grad.addColorStop(0, preset.stops[0]);
              grad.addColorStop(0.5, preset.stops[1]);
              grad.addColorStop(1, preset.stops[2]);
              ctx.fillStyle = grad;
              ctx.fillRect(layer.x, layer.y, layer.width, layer.height);
            }
          }
          if (slide.bgImageSrc) {
            const bgImg = await loadImage(slide.bgImageSrc);
            const scale = Math.max(
              canvasSize.w / bgImg.naturalWidth,
              canvasSize.h / bgImg.naturalHeight
            );
            const drawW = bgImg.naturalWidth * scale;
            const drawH = bgImg.naturalHeight * scale;
            const dx = (canvasSize.w - drawW) / 2;
            const dy = (canvasSize.h - drawH) / 2;
            ctx.save();
            ctx.filter = `blur(${slide.bgBlur + extraBlur}px)`;
            ctx.drawImage(bgImg, dx - 20, dy - 20, drawW + 40, drawH + 40);
            ctx.restore();
            if (slide.bgDim > 0) {
              ctx.fillStyle = `rgba(0, 0, 0, ${slide.bgDim / 100})`;
              ctx.fillRect(layer.x, layer.y, layer.width, layer.height);
            }
          }

          if (glass === "frosted") {
            const sheen = ctx.createLinearGradient(
              layer.x,
              layer.y,
              layer.x + layer.width,
              layer.y + layer.height
            );
            sheen.addColorStop(0, "rgba(255,255,255,0.18)");
            sheen.addColorStop(0.55, "rgba(255,255,255,0.04)");
            sheen.addColorStop(1, "rgba(255,255,255,0.12)");
            ctx.fillStyle = sheen;
            ctx.fillRect(layer.x, layer.y, layer.width, layer.height);
          } else if (glass === "clear") {
            const gloss = ctx.createLinearGradient(
              layer.x,
              layer.y,
              layer.x + layer.width,
              layer.y + layer.height
            );
            gloss.addColorStop(0, "rgba(255,255,255,0.22)");
            gloss.addColorStop(0.4, "rgba(255,255,255,0.02)");
            gloss.addColorStop(1, "rgba(255,255,255,0.14)");
            ctx.fillStyle = gloss;
            ctx.fillRect(layer.x, layer.y, layer.width, layer.height);
          } else if (glass === "blur") {
            ctx.fillStyle = "rgba(255,255,255,0.08)";
            ctx.fillRect(layer.x, layer.y, layer.width, layer.height);
          }
        }

        // 2. Smart Screen Blend: knocks out dark UI background while keeping sliders & text crisp!
        ctx.save();
        ctx.globalCompositeOperation = "screen";
        ctx.filter = "contrast(1.28) brightness(1.06)";
        if (layer.fitMode === "contain") {
          drawImageContain(ctx, img, layer.x, layer.y, layer.width, layer.height);
        } else {
          drawImageCover(ctx, img, layer.x, layer.y, layer.width, layer.height);
        }
        ctx.restore();

        // 3. Subtle glass rim
        ctx.beginPath();
        ctx.roundRect(
          layer.x + 1,
          layer.y + 1,
          layer.width - 2,
          layer.height - 2,
          Math.max(0, r - 1)
        );
        ctx.lineWidth = glass === "clear" ? 2 : 1.5;
        ctx.strokeStyle =
          glass === "clear"
            ? "rgba(255,255,255,0.52)"
            : glass === "frosted"
              ? "rgba(255,255,255,0.36)"
              : glass === "blur"
                ? "rgba(255,255,255,0.22)"
                : "rgba(255,255,255,0.26)";
        ctx.stroke();
      }

      if (layer.borderWidth > 0) {
        ctx.beginPath();
        ctx.roundRect(layer.x, layer.y, layer.width, layer.height, r);
        ctx.lineWidth = layer.borderWidth * 2;
        ctx.strokeStyle = layer.borderColor;
        ctx.stroke();
      }
      ctx.restore();

      ctx.restore();
    } else if (item.kind === "image-fg") {
      const layer = item.layer;
      if (!layer.foregroundSrc) continue;
      const fgImg = await loadImage(layer.foregroundSrc);
      const r = Math.min(layer.borderRadius, layer.width / 2, layer.height / 2);

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(layer.x, layer.y, layer.width, layer.height, r);
      ctx.clip();
      if (layer.fitMode === "contain") {
        drawImageContain(ctx, fgImg, layer.x, layer.y, layer.width, layer.height);
      } else {
        drawImageCover(ctx, fgImg, layer.x, layer.y, layer.width, layer.height);
      }
      if (layer.borderWidth > 0) {
        ctx.beginPath();
        ctx.roundRect(layer.x, layer.y, layer.width, layer.height, r);
        ctx.lineWidth = layer.borderWidth * 2;
        ctx.strokeStyle = layer.borderColor;
        ctx.stroke();
      }
      ctx.restore();
    } else if (item.layer.type === "text") {
      const layer = item.layer;
      const fontOpt = getFontOption(layer.fontStyle, customFonts);
      ctx.save();
      ctx.font = `${fontOpt.weight} ${layer.fontSize}px ${fontOpt.cssFamily}`;
      if ("letterSpacing" in ctx) {
        (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing =
          `${layer.letterSpacing ?? 0}px`;
      }
      ctx.textBaseline = "top";
      ctx.textAlign = layer.align;

      const padX = layer.pillBg ? 22 : 0;
      const padY = layer.pillBg ? 12 : 0;
      const innerMaxW = Math.max(40, layer.maxWidth - padX * 2);
      const halfLeading = layer.fontSize * 0.075;
      const lines = wrapCanvasLines(ctx, layer.text, innerMaxW);

      if (layer.pillBg) {
        const boxH = Math.max(layer.fontSize * 1.15, lines.length * layer.fontSize * 1.15) + padY * 2;
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(layer.x, layer.y, layer.maxWidth, boxH, 18);
        ctx.fillStyle = layer.pillBg;
        ctx.fill();
        ctx.restore();
      }

      ctx.fillStyle = layer.color;
      if (layer.shadow) {
        ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
        ctx.shadowBlur = 16;
        ctx.shadowOffsetY = 4;
      }

      const anchorX =
        layer.align === "center"
          ? layer.x + layer.maxWidth / 2
          : layer.align === "right"
            ? layer.x + layer.maxWidth - padX
            : layer.x + padX;

      lines.forEach((line, idx) => {
        const lineY = layer.y + padY + halfLeading + idx * layer.fontSize * 1.15;
        if (layer.strokeWidth && layer.strokeWidth > 0) {
          ctx.save();
          ctx.lineJoin = "round";
          ctx.miterLimit = 2;
          ctx.lineWidth = layer.strokeWidth * 2;
          ctx.strokeStyle = layer.strokeColor ?? "#000000";
          ctx.strokeText(line, anchorX, lineY);
          ctx.restore();
        }
        ctx.fillText(line, anchorX, lineY);
      });
      ctx.restore();
    } else if (item.layer.type === "icon") {
      const layer = item.layer;
      drawVectorIcon(
        ctx,
        layer.icon,
        layer.x,
        layer.y,
        layer.size,
        layer.color,
        layer.strokeWidth
      );
    }
  }

  const mime = fmt === "jpeg" ? "image/jpeg" : "image/png";
  return canvas.toDataURL(mime, 0.95);
}

const SlideComposer = forwardRef<SlideComposerHandle>(
  function SlideComposer(_props, ref) {
    const [aspect, setAspect] = useState<AspectPreset>("4:5");
    const canvasSize = CANVAS_SIZES[aspect];

    const [slides, setSlides] = useState<SlideData[]>(() => [
      createEmptySlide(),
    ]);
    const [history, setHistory] = useState<{
      past: SlideData[][];
      future: SlideData[][];
    }>({ past: [], future: [] });
    const [activeSlideIdx, setActiveSlideIdx] = useState(0);
    const [sidebarTab, setSidebarTab] = useState<"grid" | "text" | "bg">("grid");
    const [watermarkHandle, setWatermarkHandle] = useState("@photoeditingvibes");
    const [watermarkCorner, setWatermarkCorner] = useState<
      "bottom-center" | "bottom-left" | "bottom-right" | "top-center"
    >("bottom-center");
    const [watermarkFontSize, setWatermarkFontSize] = useState(30);
    const [watermarkColor, setWatermarkColor] = useState("#ffffff");
    const [watermarkStrokeWidth, setWatermarkStrokeWidth] = useState(0);
    const [watermarkStrokeColor, setWatermarkStrokeColor] = useState("#000000");
    const [watermarkFontStyle, setWatermarkFontStyle] =
      useState<FontStyleKey>("caption");
    const [watermarkPillBg, setWatermarkPillBg] = useState<string | null>(
      "rgba(0, 0, 0, 0.45)"
    );
    const [copiedStyle, setCopiedStyle] = useState<CopiedPhotoStyle | null>(
      null
    );
    const [copiedSize, setCopiedSize] = useState<{
      width: number;
      height: number;
    } | null>(null);
    const [copiedOverlays, setCopiedOverlays] = useState<
      Array<TextLayer | IconLayer>
    >([]);

    const [gridMode, setGridMode] = useState<GridLayoutMode>("smart");
    const [gridGap, setGridGap] = useState(24);
    const [gridTopOffset, setGridTopOffset] = useState(240);
    const gridBottomOffset = 120;
    const [globalBorderWidth, setGlobalBorderWidth] = useState(4);
    const [globalBorderColor, setGlobalBorderColor] = useState("#ffffff");
    const [globalBorderRadius, setGlobalBorderRadius] = useState(18);

    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const selectedId = selectedIds[selectedIds.length - 1] ?? null;
    const setSelectedId = useCallback((id: string | null) => {
      setSelectedIds(id ? [id] : []);
    }, []);
    const [isExporting, setIsExporting] = useState(false);
    const [magneticSync, setMagneticSync] = useState(true);
    const [snapGuides, setSnapGuides] = useState<{ v: number[]; h: number[] }>({
      v: [],
      h: [],
    });
    const [pendingExtraImages, setPendingExtraImages] = useState<
      ComposerInputImage[] | null
    >(null);
    const [previewScale, setPreviewScale] = useState(0.4);
    const [extractingId, setExtractingId] = useState<string | null>(null);
    const [customFonts, setCustomFonts] = useState<CustomFontRecord[]>([]);
    const [fullscreenUrl, setFullscreenUrl] = useState<string | null>(null);
    const [isFullscreenLoading, setIsFullscreenLoading] = useState(false);
    const [contextMenu, setContextMenu] = useState<{
      x: number;
      y: number;
      imageId: string;
    } | null>(null);

    const stageViewportRef = useRef<HTMLDivElement>(null);
    const stageRef = useRef<HTMLDivElement>(null);
    const bgFileRef = useRef<HTMLInputElement>(null);
    const extraImgRef = useRef<HTMLInputElement>(null);
    const fontFileRef = useRef<HTMLInputElement>(null);
    const dragSnapshotRef = useRef<SlideData[] | null>(null);

    const dragStateRef = useRef<{
      id: string;
      mode: "move" | "resize";
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
      origW: number;
      origH: number;
      origPositions: Record<string, { x: number; y: number }>;
      origImageSizes: Record<
        string,
        { x: number; y: number; width: number; height: number }
      >;
    } | null>(null);

    // Measure available viewport around the stage and scale the 1:1 native canvas cleanly
    useEffect(() => {
      const vp = stageViewportRef.current;
      if (!vp) return;
      const updateScale = () => {
        const rect = vp.getBoundingClientRect();
        if (rect.width <= 20 || rect.height <= 20) return;
        const pad = 24;
        const s = Math.min(
          (rect.width - pad) / canvasSize.w,
          (rect.height - pad) / canvasSize.h
        );
        if (s > 0.05) setPreviewScale(s);
      };
      updateScale();
      const ro = new ResizeObserver(updateScale);
      ro.observe(vp);
      return () => ro.disconnect();
    }, [canvasSize.h, canvasSize.w]);

    // Load Google Fonts + saved custom fonts in the browser
    useEffect(() => {
      const id = "pev-google-fonts";
      if (!document.getElementById(id)) {
        const link = document.createElement("link");
        link.id = id;
        link.rel = "stylesheet";
        link.href = GOOGLE_FONTS_URL;
        document.head.appendChild(link);
      }

      const saved = loadSavedCustomFonts();
      if (saved.length > 0) {
        Promise.all(
          saved.map((f) => registerCustomFontFace(f).catch(() => undefined))
        ).then(() => {
          setCustomFonts(saved);
        });
      }

      try {
        const savedHandle = localStorage.getItem("pev_watermark_handle");
        if (savedHandle) {
          Promise.resolve().then(() => setWatermarkHandle(savedHandle));
        }
      } catch {
        // ignore storage errors
      }
    }, []);

    const draftReadyRef = useRef(false);
    const slidesRef = useRef(slides);
    useEffect(() => {
      slidesRef.current = slides;
    }, [slides]);
    useEffect(() => {
      let active = true;
      loadComposerDraft()
        .then((draft) => {
          if (!active || !draft || !draft.slides?.length) return;
          const hasContent = draft.slides.some(
            (s) => Array.isArray(s.layers) && s.layers.length > 0
          );
          if (!hasContent) return;
          const cur = slidesRef.current;
          if (cur.length > 1 || (cur[0] && cur[0].layers.length > 0)) return;
          setAspect(draft.aspect ?? "4:5");
          setGridMode(draft.gridMode ?? "smart");
          setGridGap(draft.gridGap ?? 24);
          setGridTopOffset(draft.gridTopOffset ?? 240);
          setGlobalBorderWidth(draft.globalBorderWidth ?? 4);
          setGlobalBorderColor(draft.globalBorderColor ?? "#ffffff");
          setGlobalBorderRadius(draft.globalBorderRadius ?? 18);
          setSlides(
            draft.slides.map((s) => ({
              id: s.id || nextUid("slide"),
              bgColor: s.bgColor || "#121417",
              bgGradient: s.bgGradient ?? null,
              bgImageSrc: s.bgImageSrc ?? null,
              bgBlur: s.bgBlur ?? 24,
              bgDim: s.bgDim ?? 45,
              layers: (s.layers ?? []).map((l) => ({
                ...(l as unknown as CanvasLayer),
              })),
            }))
          );
        })
        .catch(() => undefined)
        .finally(() => {
          if (active) draftReadyRef.current = true;
        });
      return () => {
        active = false;
      };
    }, []);

    useEffect(() => {
      if (!draftReadyRef.current) return;
      if (!slides.some((s) => s.layers.length > 0)) return;
      const timer = setTimeout(() => {
        void saveComposerDraft({
          aspect,
          gridMode,
          gridGap,
          gridTopOffset,
          globalBorderWidth,
          globalBorderColor,
          globalBorderRadius,
          slides: slides.map((s) => ({
            id: s.id,
            bgColor: s.bgColor,
            bgGradient: s.bgGradient ?? null,
            bgImageSrc: s.bgImageSrc,
            bgBlur: s.bgBlur,
            bgDim: s.bgDim,
            layers: s.layers.map((l) => ({ ...l })),
          })),
        }).catch(() => undefined);
      }, 1000);
      return () => clearTimeout(timer);
    }, [
      aspect,
      globalBorderColor,
      globalBorderRadius,
      globalBorderWidth,
      gridGap,
      gridMode,
      gridTopOffset,
      slides,
    ]);

    const handleImportCustomFont = async (file: File) => {
      const cleanName = file.name.replace(/\.[^.]+$/, "").trim() || "CustomFont";
      const familyName = `Custom_${cleanName.replace(/[^a-zA-Z0-9_-]/g, "_")}_${Date.now()}`;
      const key = `custom-${Date.now()}`;

      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

      const record: CustomFontRecord = {
        key,
        label: cleanName,
        familyName,
        dataUrl,
      };

      await registerCustomFontFace(record);
      const next = [...customFonts, record];
      setCustomFonts(next);
      try {
        persistCustomFonts(next);
      } catch {
        // Storage quota full; font still works for current session
      }
      if (selectedLayer?.type === "text") {
        updateSelected({ fontStyle: key });
      }
    };

    const deleteCustomFont = (key: string) => {
      const next = customFonts.filter((f) => f.key !== key);
      setCustomFonts(next);
      try {
        persistCustomFonts(next);
      } catch {
        // ignore
      }
      if (selectedLayer?.type === "text" && selectedLayer.fontStyle === key) {
        updateSelected({ fontStyle: "display" });
      }
    };

    const safeSlideIdx = Math.min(activeSlideIdx, Math.max(0, slides.length - 1));
    const currentSlide = slides[safeSlideIdx] ?? slides[0];

    const commitSlides = useCallback(
      (updater: (prev: SlideData[]) => SlideData[], record = true) => {
        setSlides((prev) => {
          const next = updater(prev);
          if (record && next !== prev) {
            setHistory((h) => ({
              past: [...h.past.slice(-39), prev],
              future: [],
            }));
          }
          return next;
        });
      },
      []
    );

    const undo = useCallback(() => {
      setHistory((h) => {
        if (h.past.length === 0) return h;
        const previous = h.past[h.past.length - 1];
        setSlides((cur) => {
          setHistory((latest) => ({
            past: latest.past.slice(0, -1),
            future: [cur, ...latest.future.slice(0, 39)],
          }));
          return previous;
        });
        return h;
      });
    }, []);

    const redo = useCallback(() => {
      setHistory((h) => {
        if (h.future.length === 0) return h;
        const nextSlideState = h.future[0];
        setSlides((cur) => {
          setHistory((latest) => ({
            past: [...latest.past.slice(-39), cur],
            future: latest.future.slice(1),
          }));
          return nextSlideState;
        });
        return h;
      });
    }, []);

    const updateCurrentSlide = useCallback(
      (updater: (slide: SlideData) => SlideData, record = true) => {
        commitSlides(
          (prev) =>
            prev.map((s, idx) => (idx === safeSlideIdx ? updater(s) : s)),
          record
        );
      },
      [commitSlides, safeSlideIdx]
    );

    const copySelectedOverlays = useCallback(() => {
      const overlays = currentSlide.layers.filter(
        (l): l is TextLayer | IconLayer =>
          selectedIds.includes(l.id) &&
          (l.type === "text" || l.type === "icon")
      );
      if (overlays.length > 0) {
        setCopiedOverlays(overlays.map((o) => ({ ...o })));
      }
    }, [currentSlide.layers, selectedIds]);

    const pasteOverlaysToCurrentSlide = useCallback(() => {
      if (copiedOverlays.length === 0) return;
      const cloned = copiedOverlays.map((o) => ({
        ...o,
        id: nextUid(o.type === "text" ? "txt" : "ico"),
      }));
      updateCurrentSlide((slide) => ({
        ...slide,
        layers: [...slide.layers, ...cloned],
      }));
      setSelectedIds(cloned.map((c) => c.id));
    }, [copiedOverlays, updateCurrentSlide]);

    const pasteOverlaysToAllSlides = useCallback(() => {
      if (copiedOverlays.length === 0) return;
      commitSlides((prev) =>
        prev.map((slide) => ({
          ...slide,
          layers: [
            ...slide.layers,
            ...copiedOverlays.map((o) => ({
              ...o,
              id: nextUid(o.type === "text" ? "txt" : "ico"),
            })),
          ],
        }))
      );
    }, [commitSlides, copiedOverlays]);

    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
          e.preventDefault();
          redo();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
          const hasOverlay = currentSlide.layers.some(
            (l) =>
              selectedIds.includes(l.id) &&
              (l.type === "text" || l.type === "icon")
          );
          if (hasOverlay) {
            e.preventDefault();
            copySelectedOverlays();
          }
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") {
          if (copiedOverlays.length > 0) {
            e.preventDefault();
            pasteOverlaysToCurrentSlide();
          }
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
          if (selectedIds.length > 0) {
            e.preventDefault();
            const newIds: string[] = [];
            commitSlides((prev) =>
              prev.map((s, idx) => {
                if (idx !== safeSlideIdx) return s;
                const clones = s.layers
                  .filter((l) => selectedIds.includes(l.id))
                  .map((l) => {
                    const id = nextUid(l.type);
                    newIds.push(id);
                    return {
                      ...l,
                      id,
                      x: l.x + 24,
                      y: l.y + 24,
                      zIndex: l.zIndex + 1,
                    } as CanvasLayer;
                  });
                return { ...s, layers: [...s.layers, ...clones] };
              })
            );
            if (newIds.length > 0) setSelectedIds(newIds);
          }
        } else if (
          !fullscreenUrl &&
          selectedIds.length > 0 &&
          (e.key === "ArrowUp" ||
            e.key === "ArrowDown" ||
            e.key === "ArrowLeft" ||
            e.key === "ArrowRight")
        ) {
          e.preventDefault();
          const step = e.shiftKey ? 10 : 1;
          const dx =
            e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
          const dy =
            e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
          const selSet = new Set(selectedIds);
          commitSlides((prev) =>
            prev.map((s, idx) =>
              idx === safeSlideIdx
                ? {
                  ...s,
                  layers: s.layers.map((l) =>
                    selSet.has(l.id) ? { ...l, x: l.x + dx, y: l.y + dy } : l
                  ),
                }
                : s
            )
          );
        } else if (
          (e.key === "Backspace" || e.key === "Delete") &&
          selectedIds.length > 0
        ) {
          e.preventDefault();
          const delSet = new Set(selectedIds);
          commitSlides((prev) =>
            prev.map((s, idx) =>
              idx === safeSlideIdx
                ? { ...s, layers: s.layers.filter((l) => !delSet.has(l.id)) }
                : s
            )
          );
          setSelectedIds([]);
        }
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    }, [
      commitSlides,
      copiedOverlays.length,
      copySelectedOverlays,
      currentSlide.layers,
      fullscreenUrl,
      pasteOverlaysToCurrentSlide,
      redo,
      safeSlideIdx,
      selectedIds,
      undo,
    ]);

    const buildSlidesFromImages = useCallback(
      (allImages: ComposerInputImage[]) => {
        if (allImages.length === 0) return;

        const groups = packImagesIntoSlides(
          allImages.map((img) => ({
            id: img.id,
            name: img.name,
            src: img.dataUrl,
            naturalWidth: img.width || 800,
            naturalHeight: img.height || 1000,
          }))
        );

        const sharedBg = currentSlide?.bgImageSrc ?? allImages[0].dataUrl;

        const newSlides: SlideData[] = groups.map((group) => {
          const rects = computeSmartSlideRects(
            group,
            "smart",
            gridGap,
            gridTopOffset,
            gridBottomOffset,
            canvasSize.w,
            canvasSize.h
          );

          const imgLayers: ImageLayer[] = group.map((g, idx) => ({
            id: nextUid("img"),
            type: "image",
            name: g.name,
            src: g.src,
            naturalWidth: g.naturalWidth,
            naturalHeight: g.naturalHeight,
            x: rects[idx].x,
            y: rects[idx].y,
            width: rects[idx].width,
            height: rects[idx].height,
            zIndex: 10 + idx,
            borderWidth: globalBorderWidth,
            borderColor: globalBorderColor,
            borderRadius: globalBorderRadius,
            shadow: true,
          }));

          return {
            id: nextUid("slide"),
            layers: imgLayers,
            bgColor: currentSlide?.bgColor ?? "#121417",
            bgGradient: currentSlide?.bgGradient ?? null,
            bgImageSrc: sharedBg,
            bgBlur: currentSlide?.bgBlur ?? 24,
            bgDim: currentSlide?.bgDim ?? 45,
          };
        });

        commitSlides(() => newSlides);
        setActiveSlideIdx(0);
        setGridMode("smart");
        setSelectedId(newSlides[0]?.layers[0]?.id ?? null);
      },
      [
        canvasSize.h,
        canvasSize.w,
        commitSlides,
        currentSlide?.bgBlur,
        currentSlide?.bgColor,
        currentSlide?.bgDim,
        currentSlide?.bgGradient,
        currentSlide?.bgImageSrc,
        globalBorderColor,
        globalBorderRadius,
        globalBorderWidth,
        gridBottomOffset,
        gridGap,
        gridTopOffset,
        setSelectedId,
      ]
    );

    useImperativeHandle(
      ref,
      () => ({
        loadCroppedImages(incomingImages: ComposerInputImage[]) {
          buildSlidesFromImages(incomingImages);
        },
        setCopiedSize(size: { width: number; height: number }) {
          setCopiedSize(size);
        },
        exportPresetState(): SavedComposerConfig {
          return {
            aspect,
            gridMode,
            gridGap,
            gridTopOffset,
            globalBorderWidth,
            globalBorderColor,
            globalBorderRadius,
            slides: slides.map((s) => ({
              id: s.id,
              bgColor: s.bgColor,
              bgGradient: s.bgGradient ?? null,
              bgImageSrc: s.bgImageSrc,
              bgBlur: s.bgBlur,
              bgDim: s.bgDim,
              layers: s.layers.map((l) => ({ ...l })),
            })),
          };
        },
        async renderThumbnail(): Promise<string | null> {
          if (!slides[0] || slides[0].layers.length === 0) return null;
          return renderSlideToDataUrl(
            slides[0],
            { w: 360, h: Math.round(360 * (canvasSize.h / canvasSize.w)) },
            "jpeg",
            customFonts
          );
        },
        applyPresetState(
          preset: SavedComposerConfig,
          options: { loadImages: boolean; loadOverlays: boolean }
        ) {
          setAspect(preset.aspect ?? "4:5");
          setGridMode(preset.gridMode ?? "smart");
          setGridGap(preset.gridGap ?? 24);
          setGridTopOffset(preset.gridTopOffset ?? 240);
          setGlobalBorderWidth(preset.globalBorderWidth ?? 4);
          setGlobalBorderColor(preset.globalBorderColor ?? "#ffffff");
          setGlobalBorderRadius(preset.globalBorderRadius ?? 18);

          const presetSlides: SavedComposerSlide[] = preset.slides ?? [];
          if (presetSlides.length === 0) return;

          if (options.loadImages) {
            const restored: SlideData[] = presetSlides.map((s) => ({
              id: s.id || nextUid("slide"),
              bgColor: s.bgColor ?? "#121417",
              bgImageSrc: s.bgImageSrc ?? null,
              bgBlur: s.bgBlur ?? 24,
              bgDim: s.bgDim ?? 45,
              layers: ((s.layers ?? []) as unknown as CanvasLayer[]).filter(
                (l) => options.loadOverlays || l.type === "image"
              ),
            }));
            commitSlides(() => restored);
            setActiveSlideIdx(0);
            setSelectedIds([]);
          } else {
            // Keep existing images on current slides, apply border/corner/bg & optionally text/icons
            const tpl0 = presetSlides[0];
            commitSlides((prev) =>
              prev.map((slide, idx) => {
                const tpl = presetSlides[idx] ?? tpl0;
                const existingImgs = slide.layers
                  .filter((l): l is ImageLayer => l.type === "image")
                  .map((img) => ({
                    ...img,
                    borderWidth: preset.globalBorderWidth ?? img.borderWidth,
                    borderColor: preset.globalBorderColor ?? img.borderColor,
                    borderRadius: preset.globalBorderRadius ?? img.borderRadius,
                  }));
                const nextOverlays = options.loadOverlays
                  ? (tpl.layers ?? [])
                    .filter((l) => l.type !== "image")
                    .map((l) => ({
                      ...(l as unknown as CanvasLayer),
                      id: nextUid(String(l.type ?? "layer")),
                    }))
                  : slide.layers.filter((l) => l.type !== "image");
                return {
                  ...slide,
                  bgColor: tpl.bgColor ?? slide.bgColor,
                  bgGradient: tpl.bgGradient ?? slide.bgGradient ?? null,
                  bgBlur: tpl.bgBlur ?? slide.bgBlur,
                  bgDim: tpl.bgDim ?? slide.bgDim,
                  layers: [...existingImgs, ...nextOverlays],
                };
              })
            );
          }
        },
      }),
      [
        aspect,
        buildSlidesFromImages,
        canvasSize.h,
        canvasSize.w,
        commitSlides,
        customFonts,
        globalBorderColor,
        globalBorderRadius,
        globalBorderWidth,
        gridGap,
        gridMode,
        gridTopOffset,
        setSelectedIds,
        slides,
      ]
    );

    const applyGridToCurrentSlide = (
      nextMode = gridMode,
      nextGap = gridGap,
      nextTop = gridTopOffset
    ) => {
      updateCurrentSlide((slide) => {
        const imgs = slide.layers.filter(
          (l): l is ImageLayer => l.type === "image"
        );
        const others = slide.layers.filter((l) => l.type !== "image");
        const rects = computeSmartSlideRects(
          imgs,
          nextMode,
          nextGap,
          nextTop,
          gridBottomOffset,
          canvasSize.w,
          canvasSize.h
        );
        const arranged = imgs.map((img, idx) => ({
          ...img,
          x: rects[idx].x,
          y: rects[idx].y,
          width: rects[idx].width,
          height: rects[idx].height,
        }));
        return { ...slide, layers: [...others, ...arranged] };
      });
    };

    const smartRepackAllSlides = () => {
      const allImgs: ComposerInputImage[] = [];
      slides.forEach((s) => {
        s.layers.forEach((l) => {
          if (l.type === "image") {
            allImgs.push({
              id: l.id,
              name: l.name,
              dataUrl: l.src,
              width: l.naturalWidth,
              height: l.naturalHeight,
            });
          }
        });
      });
      if (allImgs.length > 0) {
        buildSlidesFromImages(allImgs);
      }
    };

    const autoPairSlides = () => {
      const allImgs: ImageLayer[] = [];
      slides.forEach((s) => {
        s.layers.forEach((l) => {
          if (l.type === "image") allImgs.push(l);
        });
      });
      if (allImgs.length === 0) return;

      const paired: SlideData[] = [];
      for (let i = 0; i < allImgs.length; i += 2) {
        const chunk = allImgs.slice(i, i + 2);
        const rects = computeSmartSlideRects(
          chunk,
          1,
          gridGap,
          gridTopOffset,
          gridBottomOffset,
          canvasSize.w,
          canvasSize.h
        );
        const layers: ImageLayer[] = chunk.map((img, idx) => ({
          ...img,
          id: nextUid("img"),
          x: rects[idx].x,
          y: rects[idx].y,
          width: rects[idx].width,
          height: rects[idx].height,
          zIndex: 10 + idx,
        }));
        paired.push({
          id: nextUid("slide"),
          layers,
          bgColor: currentSlide.bgColor,
          bgGradient: currentSlide.bgGradient ?? null,
          bgImageSrc: chunk[0].src,
          bgBlur: currentSlide.bgBlur,
          bgDim: currentSlide.bgDim,
        });
      }
      commitSlides(() => paired);
      setActiveSlideIdx(0);
      setSelectedIds([]);
    };

    const stampWatermarkOnAllSlides = () => {
      const text = watermarkHandle.trim();
      if (!text) return;
      try {
        localStorage.setItem("pev_watermark_handle", text);
      } catch {
        // ignore storage errors
      }
      const maxWidth = 440;
      const x =
        watermarkCorner === "bottom-left"
          ? 60
          : watermarkCorner === "bottom-right"
            ? canvasSize.w - maxWidth - 60
            : Math.round((canvasSize.w - maxWidth) / 2);
      const y =
        watermarkCorner === "top-center" ? 56 : canvasSize.h - 108;
      const align =
        watermarkCorner === "bottom-left"
          ? "left"
          : watermarkCorner === "bottom-right"
            ? "right"
            : "center";

      commitSlides((prev) =>
        prev.map((slide) => {
          const withoutOldWm = slide.layers.filter(
            (l) => !l.id.startsWith("wm-")
          );
          const maxZ = withoutOldWm.reduce((m, l) => Math.max(m, l.zIndex), 20);
          const wmLayer: TextLayer = {
            id: nextUid("wm"),
            type: "text",
            text,
            fontSize: watermarkFontSize,
            fontStyle: watermarkFontStyle,
            color: watermarkColor,
            align,
            shadow: true,
            maxWidth,
            letterSpacing: 1,
            pillBg: watermarkPillBg,
            strokeWidth: watermarkStrokeWidth,
            strokeColor: watermarkStrokeColor,
            x,
            y,
            zIndex: maxZ + 10,
          };
          return {
            ...slide,
            layers: [...withoutOldWm, wmLayer],
          };
        })
      );
    };

    const applyGlobalBorders = (
      bw = globalBorderWidth,
      bc = globalBorderColor,
      br = globalBorderRadius,
      recordHistory = true
    ) => {
      const updater = (prev: SlideData[]) =>
        prev.map((slide) => ({
          ...slide,
          layers: slide.layers.map((l) =>
            l.type === "image"
              ? { ...l, borderWidth: bw, borderColor: bc, borderRadius: br }
              : l
          ),
        }));
      if (recordHistory) {
        commitSlides(updater);
      } else {
        setSlides(updater);
      }
    };

    const copySelectedPhotoStyle = () => {
      if (!selectedLayer || selectedLayer.type !== "image") return;
      setCopiedStyle({
        borderWidth: selectedLayer.borderWidth,
        borderColor: selectedLayer.borderColor,
        borderRadius: selectedLayer.borderRadius,
        shadow: selectedLayer.shadow,
        fitMode: selectedLayer.fitMode,
        glassEffect: selectedLayer.glassEffect ?? "none",
      });
      setCopiedSize({
        width: selectedLayer.width,
        height: selectedLayer.height,
      });
    };

    const pasteStyleToSelected = () => {
      if (!copiedStyle || !selectedLayer || selectedLayer.type !== "image") return;
      updateSelected(copiedStyle);
    };

    const pasteSizeToSelected = () => {
      if (!copiedSize || !selectedLayer || selectedLayer.type !== "image") return;
      const maxW = canvasSize.w - 80;
      const maxH = canvasSize.h - 80;
      let w = copiedSize.width;
      let h = copiedSize.height;
      if (w > maxW || h > maxH) {
        const s = Math.min(maxW / w, maxH / h);
        w = Math.round(w * s);
        h = Math.round(h * s);
      }
      updateSelected({ width: Math.max(40, w), height: Math.max(40, h) });
    };

    const pasteSizeToAllSlides = () => {
      if (!copiedSize) return;
      const maxW = canvasSize.w - 80;
      const maxH = canvasSize.h - 80;
      let w = copiedSize.width;
      let h = copiedSize.height;
      if (w > maxW || h > maxH) {
        const s = Math.min(maxW / w, maxH / h);
        w = Math.round(w * s);
        h = Math.round(h * s);
      }
      commitSlides((prev) =>
        prev.map((slide) => ({
          ...slide,
          layers: slide.layers.map((l) =>
            l.type === "image"
              ? { ...l, width: Math.max(40, w), height: Math.max(40, h) }
              : l
          ),
        }))
      );
    };

    const pasteStyleToAllSlides = () => {
      if (!copiedStyle) return;
      commitSlides((prev) =>
        prev.map((slide) => ({
          ...slide,
          layers: slide.layers.map((l) =>
            l.type === "image" ? { ...l, ...copiedStyle } : l
          ),
        }))
      );
    };

    const applyBackgroundToAllSlides = () => {
      commitSlides((prev) =>
        prev.map((slide) => ({
          ...slide,
          bgColor: currentSlide.bgColor,
          bgGradient: currentSlide.bgGradient ?? null,
          bgImageSrc: currentSlide.bgImageSrc,
          bgBlur: currentSlide.bgBlur,
          bgDim: currentSlide.bgDim,
        }))
      );
    };

    // Drag / Resize handlers on stage (rAF-throttled for smooth 60fps)
    useEffect(() => {
      let rafId: number | null = null;
      let latestEvent: PointerEvent | null = null;

      const applyMove = () => {
        rafId = null;
        const e = latestEvent;
        const st = dragStateRef.current;
        const stage = stageRef.current;
        if (!e || !st || !stage) return;

        const rect = stage.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;

        const dx = ((e.clientX - st.startClientX) / rect.width) * canvasSize.w;
        const dy = ((e.clientY - st.startClientY) / rect.height) * canvasSize.h;
        const useMagnet = magneticSync && !e.altKey;

        if (st.mode === "move") {
          let finalDx = dx;
          let finalDy = dy;
          const vGuides: number[] = [];
          const hGuides: number[] = [];

          if (useMagnet) {
            const primaryOrig = st.origPositions[st.id];
            const primaryLayer = currentSlide.layers.find((l) => l.id === st.id);
            if (primaryOrig && primaryLayer) {
              const pW =
                primaryLayer.type === "image"
                  ? primaryLayer.width
                  : primaryLayer.type === "text"
                    ? primaryLayer.maxWidth
                    : primaryLayer.size;
              const pH =
                primaryLayer.type === "image"
                  ? primaryLayer.height
                  : primaryLayer.type === "text"
                    ? primaryLayer.fontSize * 1.2
                    : primaryLayer.size;

              const curLeft = primaryOrig.x + dx;
              const curCenterX = curLeft + pW / 2;
              const curRight = curLeft + pW;

              const curTop = primaryOrig.y + dy;
              const curCenterY = curTop + pH / 2;
              const curBottom = curTop + pH;

              const xTargets = [canvasSize.w / 2, 56, canvasSize.w - 56];
              const yTargets = [canvasSize.h / 2, 56, canvasSize.h - 56];

              currentSlide.layers.forEach((other) => {
                if (st.origPositions[other.id]) return;
                const oW =
                  other.type === "image"
                    ? other.width
                    : other.type === "text"
                      ? other.maxWidth
                      : other.size;
                const oH =
                  other.type === "image"
                    ? other.height
                    : other.type === "text"
                      ? other.fontSize * 1.2
                      : other.size;
                xTargets.push(other.x, other.x + oW / 2, other.x + oW);
                yTargets.push(other.y, other.y + oH / 2, other.y + oH);
              });

              const SNAP = 10;
              let bestXDiff = SNAP + 1;
              let snapXDelta = 0;
              let matchedX: number | null = null;
              for (const t of xTargets) {
                for (const edge of [curLeft, curCenterX, curRight]) {
                  const diff = Math.abs(t - edge);
                  if (diff < bestXDiff) {
                    bestXDiff = diff;
                    snapXDelta = t - edge;
                    matchedX = t;
                  }
                }
              }
              if (matchedX !== null) {
                finalDx += snapXDelta;
                vGuides.push(matchedX);
              }

              let bestYDiff = SNAP + 1;
              let snapYDelta = 0;
              let matchedY: number | null = null;
              for (const t of yTargets) {
                for (const edge of [curTop, curCenterY, curBottom]) {
                  const diff = Math.abs(t - edge);
                  if (diff < bestYDiff) {
                    bestYDiff = diff;
                    snapYDelta = t - edge;
                    matchedY = t;
                  }
                }
              }
              if (matchedY !== null) {
                finalDy += snapYDelta;
                hGuides.push(matchedY);
              }
            }
          }

          setSnapGuides({ v: vGuides, h: hGuides });
          updateCurrentSlide(
            (slide) => ({
              ...slide,
              layers: slide.layers.map((layer) => {
                if (st.origPositions[layer.id]) {
                  const orig = st.origPositions[layer.id];
                  return {
                    ...layer,
                    x: Math.round(orig.x + finalDx),
                    y: Math.round(orig.y + finalDy),
                  };
                }
                return layer;
              }),
            }),
            false
          );
          return;
        }

        // Resize mode: resize only the selected image (or multi-selected images),
        // snapping magnetically to sibling edges, widths, and heights like Canva.
        const targetLayer = currentSlide.layers.find((l) => l.id === st.id);
        if (!targetLayer || targetLayer.type !== "image") return;

        const aspectRatio =
          targetLayer.naturalWidth > 0 && targetLayer.naturalHeight > 0
            ? targetLayer.naturalWidth / targetLayer.naturalHeight
            : st.origW / st.origH;

        let newW = Math.max(60, Math.round(st.origW + dx));
        let newH = Math.round(newW / aspectRatio);
        const vGuides: number[] = [];
        const hGuides: number[] = [];

        if (useMagnet) {
          const rightEdge = st.origX + newW;
          const bottomEdge = st.origY + newH;
          const SNAP = 10;

          // Snap right edge / width to canvas or sibling images
          if (Math.abs(rightEdge - (canvasSize.w - 56)) <= SNAP) {
            newW = Math.max(60, canvasSize.w - 56 - st.origX);
            newH = Math.round(newW / aspectRatio);
            vGuides.push(canvasSize.w - 56);
          } else if (Math.abs(rightEdge - canvasSize.w / 2) <= SNAP) {
            newW = Math.max(60, Math.round(canvasSize.w / 2 - st.origX));
            newH = Math.round(newW / aspectRatio);
            vGuides.push(canvasSize.w / 2);
          } else {
            for (const other of currentSlide.layers) {
              if (other.id === st.id || other.type !== "image") continue;
              if (Math.abs(rightEdge - (other.x + other.width)) <= SNAP) {
                newW = Math.max(60, other.x + other.width - st.origX);
                newH = Math.round(newW / aspectRatio);
                vGuides.push(other.x + other.width);
                break;
              }
              if (Math.abs(rightEdge - other.x) <= SNAP) {
                newW = Math.max(60, other.x - st.origX);
                newH = Math.round(newW / aspectRatio);
                vGuides.push(other.x);
                break;
              }
              if (Math.abs(newW - other.width) <= SNAP) {
                newW = other.width;
                newH = Math.round(newW / aspectRatio);
                vGuides.push(st.origX + newW);
                break;
              }
            }
          }

          // Snap bottom edge / height to sibling images
          for (const other of currentSlide.layers) {
            if (other.id === st.id || other.type !== "image") continue;
            if (Math.abs(bottomEdge - (other.y + other.height)) <= SNAP) {
              newH = Math.max(60, other.y + other.height - st.origY);
              newW = Math.max(60, Math.round(newH * aspectRatio));
              hGuides.push(other.y + other.height);
              break;
            }
            if (Math.abs(newH - other.height) <= SNAP) {
              newH = Math.max(60, other.height);
              newW = Math.max(60, Math.round(newH * aspectRatio));
              hGuides.push(st.origY + newH);
              break;
            }
          }
        }

        const scaleFactor = st.origW > 0 ? newW / st.origW : 1;
        setSnapGuides({ v: vGuides, h: hGuides });

        updateCurrentSlide(
          (slide) => ({
            ...slide,
            layers: slide.layers.map((layer) => {
              if (layer.id === st.id && layer.type === "image") {
                return { ...layer, width: newW, height: newH };
              }
              // Only resize other images if explicitly multi-selected with Ctrl+Click
              if (
                selectedIds.includes(layer.id) &&
                layer.type === "image" &&
                st.origImageSizes[layer.id]
              ) {
                const orig = st.origImageSizes[layer.id];
                return {
                  ...layer,
                  width: Math.max(60, Math.round(orig.width * scaleFactor)),
                  height: Math.max(60, Math.round(orig.height * scaleFactor)),
                };
              }
              return layer;
            }),
          }),
          false
        );
      };

      const onMove = (e: PointerEvent) => {
        if (!dragStateRef.current) return;
        latestEvent = e;
        if (rafId === null) {
          rafId = requestAnimationFrame(applyMove);
        }
      };

      const onUp = () => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
        setSnapGuides({ v: [], h: [] });
        if (dragStateRef.current && dragSnapshotRef.current) {
          const snap = dragSnapshotRef.current;
          setHistory((h) => ({
            past: [...h.past.slice(-39), snap],
            future: [],
          }));
        }
        dragStateRef.current = null;
        dragSnapshotRef.current = null;
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      return () => {
        if (rafId !== null) cancelAnimationFrame(rafId);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
    }, [canvasSize.h, canvasSize.w, currentSlide.layers, magneticSync, selectedIds, updateCurrentSlide]);

    const addExtraImages = (files: FileList) => {
      const fileArr = Array.from(files).filter((f) =>
        f.type.startsWith("image/")
      );
      if (fileArr.length === 0) return;

      Promise.all(
        fileArr.map(
          (file) =>
            new Promise<ComposerInputImage>((resolve) => {
              const reader = new FileReader();
              reader.onload = async () => {
                const dataUrl = reader.result as string;
                const img = await loadImage(dataUrl);
                resolve({
                  id: nextUid("upload"),
                  name: file.name,
                  dataUrl,
                  width: img.naturalWidth,
                  height: img.naturalHeight,
                });
              };
              reader.readAsDataURL(file);
            })
        )
      ).then((loaded) => {
        if (loaded.length === 0) return;
        // If Slide 1 is completely empty, place directly on Slide 1
        if (slides.length === 1 && currentSlide.layers.length === 0) {
          buildSlidesFromImages(loaded);
          return;
        }
        setPendingExtraImages(loaded);
      });
    };

    const insertImagesIntoCurrentSlide = (loaded: ComposerInputImage[]) => {
      updateCurrentSlide((slide) => {
        const existingImgs = slide.layers.filter(
          (l): l is ImageLayer => l.type === "image"
        );
        const others = slide.layers.filter((l) => l.type !== "image");
        const newImgs: ImageLayer[] = loaded.map((img, idx) => ({
          id: nextUid("img"),
          type: "image",
          name: img.name,
          src: img.dataUrl,
          naturalWidth: img.width || 800,
          naturalHeight: img.height || 1000,
          x: 0,
          y: 0,
          width: 400,
          height: 500,
          zIndex: 10 + existingImgs.length + idx,
          borderWidth: globalBorderWidth,
          borderColor: globalBorderColor,
          borderRadius: globalBorderRadius,
          shadow: true,
        }));
        const allImgs = [...existingImgs, ...newImgs];
        const rects = computeSmartSlideRects(
          allImgs,
          gridMode,
          gridGap,
          gridTopOffset,
          gridBottomOffset,
          canvasSize.w,
          canvasSize.h
        );
        const arranged = allImgs.map((img, idx) => ({
          ...img,
          x: rects[idx].x,
          y: rects[idx].y,
          width: rects[idx].width,
          height: rects[idx].height,
        }));
        return {
          ...slide,
          bgImageSrc: slide.bgImageSrc ?? loaded[0].dataUrl,
          layers: [...others, ...arranged],
        };
      });
      setPendingExtraImages(null);
    };

    const insertImagesIntoNewSlide = (loaded: ComposerInputImage[]) => {
      const rects = computeSmartSlideRects(
        loaded.map((img) => ({
          id: img.id,
          name: img.name,
          src: img.dataUrl,
          naturalWidth: img.width || 800,
          naturalHeight: img.height || 1000,
        })),
        "smart",
        gridGap,
        gridTopOffset,
        gridBottomOffset,
        canvasSize.w,
        canvasSize.h
      );
      const newLayers: ImageLayer[] = loaded.map((img, idx) => ({
        id: nextUid("img"),
        type: "image",
        name: img.name,
        src: img.dataUrl,
        naturalWidth: img.width || 800,
        naturalHeight: img.height || 1000,
        x: rects[idx].x,
        y: rects[idx].y,
        width: rects[idx].width,
        height: rects[idx].height,
        zIndex: 10 + idx,
        borderWidth: globalBorderWidth,
        borderColor: globalBorderColor,
        borderRadius: globalBorderRadius,
        shadow: true,
      }));
      const newSlide: SlideData = {
        id: nextUid("slide"),
        layers: newLayers,
        bgColor: currentSlide.bgColor,
        bgImageSrc: currentSlide.bgImageSrc ?? loaded[0].dataUrl,
        bgBlur: currentSlide.bgBlur,
        bgDim: currentSlide.bgDim,
      };
      commitSlides((prev) => [...prev, newSlide]);
      setActiveSlideIdx(slides.length);
      setSelectedId(newLayers[0]?.id ?? null);
      setPendingExtraImages(null);
    };

    const insertImagesAsIndividualSlides = (loaded: ComposerInputImage[]) => {
      const createdSlides: SlideData[] = loaded.map((img) => {
        const rects = computeSmartSlideRects(
          [
            {
              id: img.id,
              name: img.name,
              src: img.dataUrl,
              naturalWidth: img.width || 800,
              naturalHeight: img.height || 1000,
            },
          ],
          "smart",
          gridGap,
          gridTopOffset,
          gridBottomOffset,
          canvasSize.w,
          canvasSize.h
        );
        const layer: ImageLayer = {
          id: nextUid("img"),
          type: "image",
          name: img.name,
          src: img.dataUrl,
          naturalWidth: img.width || 800,
          naturalHeight: img.height || 1000,
          x: rects[0].x,
          y: rects[0].y,
          width: rects[0].width,
          height: rects[0].height,
          zIndex: 10,
          borderWidth: globalBorderWidth,
          borderColor: globalBorderColor,
          borderRadius: globalBorderRadius,
          shadow: true,
        };
        return {
          id: nextUid("slide"),
          layers: [layer],
          bgColor: currentSlide.bgColor,
          bgImageSrc: currentSlide.bgImageSrc ?? img.dataUrl,
          bgBlur: currentSlide.bgBlur,
          bgDim: currentSlide.bgDim,
        };
      });

      const firstNewIdx = slides.length;
      commitSlides((prev) => [...prev, ...createdSlides]);
      setActiveSlideIdx(firstNewIdx);
      setSelectedId(createdSlides[0]?.layers[0]?.id ?? null);
      setPendingExtraImages(null);
    };

    const moveSelectedImageToNewSlide = (imageId: string) => {
      const target = currentSlide.layers.find(
        (l): l is ImageLayer => l.id === imageId && l.type === "image"
      );
      if (!target) return;

      const singleRects = computeSmartSlideRects(
        [target],
        "smart",
        gridGap,
        gridTopOffset,
        gridBottomOffset,
        canvasSize.w,
        canvasSize.h
      );
      const movedLayer: ImageLayer = {
        ...target,
        x: singleRects[0].x,
        y: singleRects[0].y,
        width: singleRects[0].width,
        height: singleRects[0].height,
        zIndex: 10,
      };
      const newSlide: SlideData = {
        id: nextUid("slide"),
        layers: [movedLayer],
        bgColor: currentSlide.bgColor,
        bgImageSrc: currentSlide.bgImageSrc ?? target.src,
        bgBlur: currentSlide.bgBlur,
        bgDim: currentSlide.bgDim,
      };

      commitSlides((prev) => {
        const updated = prev.map((s, idx) => {
          if (idx !== safeSlideIdx) return s;
          const remainingImgs = s.layers.filter(
            (l): l is ImageLayer => l.type === "image" && l.id !== imageId
          );
          const others = s.layers.filter((l) => l.type !== "image");
          const rects = computeSmartSlideRects(
            remainingImgs,
            gridMode,
            gridGap,
            gridTopOffset,
            gridBottomOffset,
            canvasSize.w,
            canvasSize.h
          );
          const arranged = remainingImgs.map((img, i) => ({
            ...img,
            x: rects[i].x,
            y: rects[i].y,
            width: rects[i].width,
            height: rects[i].height,
          }));
          return { ...s, layers: [...others, ...arranged] };
        });
        return [...updated, newSlide];
      });
      setActiveSlideIdx(slides.length);
      setSelectedId(movedLayer.id);
    };

    const addTextLayer = (preset: "heading" | "script" | "caption") => {
      const id = nextUid("txt");
      const layer: TextLayer =
        preset === "heading"
          ? {
            id,
            type: "text",
            text: "BASICS",
            fontSize: 110,
            fontStyle: "display",
            color: "#f5b642",
            align: "center",
            shadow: true,
            maxWidth: 920,
            x: Math.round(canvasSize.w / 2 - 460),
            y: 55,
            zIndex: 30,
          }
          : preset === "script"
            ? {
              id,
              type: "text",
              text: "Adjustment",
              fontSize: 64,
              fontStyle: "script",
              color: "#ffffff",
              align: "center",
              shadow: true,
              maxWidth: 700,
              x: Math.round(canvasSize.w / 2 - 350),
              y: 155,
              zIndex: 31,
            }
            : {
              id,
              type: "text",
              text: "Follow for more · @yourhandle",
              fontSize: 30,
              fontStyle: "display",
              color: "#e4e4e7",
              align: "center",
              shadow: true,
              maxWidth: 800,
              x: Math.round(canvasSize.w / 2 - 400),
              y: canvasSize.h - 90,
              zIndex: 32,
            };

      updateCurrentSlide((s) => ({ ...s, layers: [...s.layers, layer] }));
      setSelectedId(id);
    };

    const addIconLayer = (icon: IconKind, offsetX = 0, offsetY = 0) => {
      const id = nextUid("ico");
      const layer: IconLayer = {
        id,
        type: "icon",
        icon,
        size: 72,
        color: "#ffffff",
        strokeWidth: 2,
        x: Math.round(canvasSize.w / 2 - 36 + offsetX),
        y: Math.round(canvasSize.h / 2 - 36 + offsetY),
        zIndex: 40,
      };
      updateCurrentSlide((s) => ({ ...s, layers: [...s.layers, layer] }));
      setSelectedId(id);
    };

    const addEngagementRow = () => {
      const icons: IconKind[] = ["heart", "comment", "share", "bookmark"];
      const spacing = 145;
      const totalW = (icons.length - 1) * spacing + 76;
      const startX = Math.round((canvasSize.w - totalW) / 2);
      const y = Math.round(canvasSize.h * 0.48);

      const newIcons: IconLayer[] = icons.map((icon, idx) => ({
        id: nextUid(`ico-${idx}`),
        type: "icon",
        icon,
        size: 76,
        color: "#ffffff",
        strokeWidth: 2,
        x: startX + idx * spacing,
        y,
        zIndex: 40 + idx,
      }));

      updateCurrentSlide((s) => ({ ...s, layers: [...s.layers, ...newIcons] }));
      setSelectedId(newIcons[0].id);
    };

    const selectedLayer = useMemo(
      () => currentSlide.layers.find((l) => l.id === selectedId) ?? null,
      [currentSlide.layers, selectedId]
    );

    const sortedLayers = useMemo(
      () => [...currentSlide.layers].sort((a, b) => a.zIndex - b.zIndex),
      [currentSlide.layers]
    );

    const updateSelected = (patch: Partial<CanvasLayer>) => {
      if (!selectedId) return;
      updateCurrentSlide((slide) => ({
        ...slide,
        layers: slide.layers.map((l) =>
          l.id === selectedId ? ({ ...l, ...patch } as CanvasLayer) : l
        ),
      }));
    };

    const sendLayerBehindImages = (id: string) => {
      updateCurrentSlide((slide) => {
        const minImgZ = slide.layers
          .filter((l) => l.type === "image")
          .reduce((m, l) => Math.min(m, l.zIndex), 10);
        return {
          ...slide,
          layers: slide.layers.map((l) =>
            l.id === id ? { ...l, zIndex: minImgZ - 2 } : l
          ),
        };
      });
    };

    const bringLayerToFront = (id: string) => {
      updateCurrentSlide((slide) => {
        const maxZ = slide.layers.reduce((m, l) => Math.max(m, l.zIndex), 10);
        return {
          ...slide,
          layers: slide.layers.map((l) =>
            l.id === id ? { ...l, zIndex: maxZ + 20 } : l
          ),
        };
      });
    };

    const sendLayerBehindSubject = (id: string) => {
      updateCurrentSlide((slide) => {
        const targetImg = slide.layers.find(
          (l): l is ImageLayer => l.type === "image" && Boolean(l.foregroundSrc)
        );
        const baseZ = targetImg ? targetImg.zIndex + 2 : 12;
        return {
          ...slide,
          layers: slide.layers.map((l) =>
            l.id === id ? { ...l, zIndex: baseZ } : l
          ),
        };
      });
    };

    const extractSubjectForImage = async (imageId: string) => {
      const target = currentSlide.layers.find(
        (l): l is ImageLayer => l.id === imageId && l.type === "image"
      );
      if (!target) return;

      setExtractingId(imageId);
      try {
        const { removeBackground } = await import("@imgly/background-removal");
        const blob = await removeBackground(target.src);
        const fgDataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.readAsDataURL(blob);
        });

        updateCurrentSlide((slide) => ({
          ...slide,
          layers: slide.layers.map((l) => {
            if (l.id === imageId && l.type === "image") {
              return { ...l, foregroundSrc: fgDataUrl };
            }
            // Automatically tuck existing text layers between base image & subject cutout!
            if (l.type === "text" && l.zIndex > target.zIndex + 9) {
              return { ...l, zIndex: target.zIndex + 2 };
            }
            return l;
          }),
        }));
      } catch (err) {
        console.error("Subject extraction failed:", err);
      } finally {
        setExtractingId(null);
      }
    };

    const exportCurrentSlide = async (fmt: "png" | "jpeg") => {
      setIsExporting(true);
      try {
        const dataUrl = await renderSlideToDataUrl(
          currentSlide,
          canvasSize,
          fmt,
          customFonts
        );
        if (!dataUrl) return;
        const a = document.createElement("a");
        a.href = dataUrl;
        a.download = `pev_slide_${safeSlideIdx + 1}.${fmt}`;
        a.click();
      } finally {
        setIsExporting(false);
      }
    };

    const exportAllSlidesZip = async () => {
      setIsExporting(true);
      try {
        const zip = new JSZip();
        for (let i = 0; i < slides.length; i++) {
          const dataUrl = await renderSlideToDataUrl(
            slides[i],
            canvasSize,
            "png",
            customFonts
          );
          const base64 = dataUrl.split(",")[1];
          zip.file(`slide_${i + 1}.png`, base64, { base64: true });
        }
        const blob = await zip.generateAsync({ type: "blob" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `pev_carousel_${slides.length}_slides.zip`;
        a.click();
        URL.revokeObjectURL(url);
      } finally {
        setIsExporting(false);
      }
    };

    const openFullscreenForSlide = useCallback(
      async (idx: number) => {
        const target = slides[idx];
        if (!target) return;
        setActiveSlideIdx(idx);
        setIsFullscreenLoading(true);
        if (!fullscreenUrl) setFullscreenUrl("loading");
        try {
          const url = await renderSlideToDataUrl(
            target,
            canvasSize,
            "png",
            customFonts
          );
          setFullscreenUrl(url);
        } finally {
          setIsFullscreenLoading(false);
        }
      },
      [canvasSize, customFonts, fullscreenUrl, slides]
    );

    useEffect(() => {
      if (!fullscreenUrl) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          setFullscreenUrl(null);
        } else if (e.key === "ArrowLeft" && slides.length > 1) {
          const prevIdx = (safeSlideIdx - 1 + slides.length) % slides.length;
          void openFullscreenForSlide(prevIdx);
        } else if (e.key === "ArrowRight" && slides.length > 1) {
          const nextIdx = (safeSlideIdx + 1) % slides.length;
          void openFullscreenForSlide(nextIdx);
        }
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [fullscreenUrl, openFullscreenForSlide, safeSlideIdx, slides.length]);

    const startLayerPointerDown = (
      e: React.PointerEvent,
      layer: CanvasLayer
    ) => {
      e.stopPropagation();
      const isMulti = e.ctrlKey || e.metaKey || e.shiftKey;
      let nextIds: string[];
      if (isMulti) {
        if (selectedIds.includes(layer.id)) {
          nextIds = selectedIds.filter((id) => id !== layer.id);
        } else {
          nextIds = [...selectedIds, layer.id];
        }
      } else if (selectedIds.includes(layer.id) && selectedIds.length > 1) {
        nextIds = selectedIds;
      } else {
        nextIds = [layer.id];
      }
      setSelectedIds(nextIds);

      if (!nextIds.includes(layer.id)) return;
      const origPositions: Record<string, { x: number; y: number }> = {};
      currentSlide.layers.forEach((l) => {
        if (nextIds.includes(l.id)) {
          origPositions[l.id] = { x: l.x, y: l.y };
        }
      });

      dragSnapshotRef.current = slides;
      dragStateRef.current = {
        id: layer.id,
        mode: "move",
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: layer.x,
        origY: layer.y,
        origW: layer.type === "image" ? layer.width : 0,
        origH: layer.type === "image" ? layer.height : 0,
        origPositions,
        origImageSizes: {},
      };
    };

    useEffect(() => {
      if (!contextMenu) return;
      const closeMenu = () => setContextMenu(null);
      window.addEventListener("click", closeMenu);
      return () => window.removeEventListener("click", closeMenu);
    }, [contextMenu]);

    const applyImageFitAction = (
      imageId: string,
      action: "fill-slide" | "fit-slide" | "cover" | "contain"
    ) => {
      updateCurrentSlide((slide) => ({
        ...slide,
        layers: slide.layers.map((l) => {
          if (l.id !== imageId || l.type !== "image") return l;
          if (action === "fill-slide") {
            return {
              ...l,
              x: 0,
              y: 0,
              width: canvasSize.w,
              height: canvasSize.h,
              borderWidth: 0,
              borderRadius: 0,
              fitMode: "cover",
            };
          }
          if (action === "fit-slide") {
            const pad = 56;
            const availW = canvasSize.w - pad * 2;
            const availH = canvasSize.h - pad * 2;
            const ratio =
              l.naturalWidth > 0 && l.naturalHeight > 0
                ? l.naturalWidth / l.naturalHeight
                : l.width / l.height;
            let w = availW;
            let h = w / ratio;
            if (h > availH) {
              h = availH;
              w = h * ratio;
            }
            return {
              ...l,
              x: Math.round((canvasSize.w - w) / 2),
              y: Math.round((canvasSize.h - h) / 2),
              width: Math.round(w),
              height: Math.round(h),
              fitMode: "contain",
            };
          }
          return { ...l, fitMode: action };
        }),
      }));
      setContextMenu(null);
    };

    const currentImgCount = currentSlide.layers.filter(
      (l) => l.type === "image"
    ).length;

    return (
      <div className="flex-1 min-h-0 flex flex-col gap-3">
        {/* Multi-Slide Carousel Bar */}
        <div className="bg-[#12141a] border border-zinc-800/90 rounded-2xl px-4 py-2 flex items-center justify-between gap-3 shrink-0">
          <div className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto pb-0.5">
            {slides.map((s, idx) => {
              const imgCount = s.layers.filter((l) => l.type === "image").length;
              const active = idx === safeSlideIdx;
              return (
                <div
                  key={s.id}
                  onClick={() => {
                    setActiveSlideIdx(idx);
                    setSelectedId(null);
                  }}
                  className={`group inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition shrink-0 cursor-pointer ${active
                    ? "border-sky-500 bg-sky-500/15 text-white"
                    : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                    }`}
                >
                  <span>Slide {idx + 1}</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">
                    {imgCount}
                  </span>
                  {slides.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        commitSlides((prev) => prev.filter((_, i) => i !== idx));
                        if (activeSlideIdx >= slides.length - 1) {
                          setActiveSlideIdx(Math.max(0, slides.length - 2));
                        }
                        setSelectedId(null);
                      }}
                      className="ml-0.5 text-zinc-500 hover:text-red-400 opacity-0 group-hover:opacity-100 transition cursor-pointer"
                      title={`Delete Slide ${idx + 1}`}
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}

            <button
              onClick={() => {
                const newS = createEmptySlide(
                  currentSlide.bgImageSrc,
                  currentSlide.bgColor,
                  currentSlide.bgBlur,
                  currentSlide.bgDim
                );
                commitSlides((prev) => [...prev, newS]);
                setActiveSlideIdx(slides.length);
                setSelectedId(null);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-dashed border-zinc-700 text-zinc-400 hover:text-white hover:border-zinc-500 transition shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Slide
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 mr-1">
              <button
                onClick={undo}
                disabled={history.past.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-zinc-800 text-zinc-200 transition cursor-pointer"
                title="Undo (Ctrl+Z)"
              >
                <Undo2 className="w-3.5 h-3.5" />
                Undo
              </button>
              <button
                onClick={redo}
                disabled={history.future.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-zinc-800 text-zinc-200 transition cursor-pointer"
                title="Redo (Ctrl+Y)"
              >
                <Redo2 className="w-3.5 h-3.5" />
                Redo
              </button>
            </div>

            <button
              onClick={smartRepackAllSlides}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-amber-400/15 text-amber-300 border border-amber-400/30 hover:bg-amber-400/25 transition cursor-pointer"
              title="Automatically split all images into 2/3/4-photo slides based on orientation"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Smart Pack Slides
            </button>

            <button
              onClick={autoPairSlides}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 transition cursor-pointer"
              title="Auto-pair every 2 consecutive images (e.g. Photo + Sliders) per slide"
            >
              <LayoutGrid className="w-3.5 h-3.5 text-sky-400" />
              Pair 2/Slide
            </button>

            {slides.length > 1 && (
              <button
                onClick={exportAllSlidesZip}
                disabled={isExporting}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-zinc-950 transition cursor-pointer"
              >
                {isExporting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FolderArchive className="w-3.5 h-3.5" />
                )}
                Export All ({slides.length} Slides .zip)
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          <input
            ref={bgFileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                const reader = new FileReader();
                reader.onload = () => {
                  const src = reader.result as string;
                  setSlides((prev) =>
                    prev.map((s) => ({ ...s, bgImageSrc: src }))
                  );
                };
                reader.readAsDataURL(f);
              }
              e.target.value = "";
            }}
          />
          <input
            ref={extraImgRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) addExtraImages(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={fontFileRef}
            type="file"
            accept=".ttf,.otf,.woff,.woff2"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportCustomFont(f);
              e.target.value = "";
            }}
          />

          {/* Center / Left Interactive Slide Stage */}
          <div className="lg:col-span-7 xl:col-span-8 min-h-0 bg-[#12141a] border border-zinc-800/90 rounded-2xl overflow-hidden flex flex-col">
            <div className="px-4 py-3 border-b border-zinc-800/80 bg-[#151821] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {(Object.keys(CANVAS_SIZES) as AspectPreset[]).map((key) => (
                  <button
                    key={key}
                    onClick={() => setAspect(key)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${aspect === key
                      ? "border-sky-500 bg-sky-500/15 text-sky-300"
                      : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                      }`}
                  >
                    {key}
                  </button>
                ))}
                <span className="text-xs text-zinc-500 ml-1">
                  Slide {safeSlideIdx + 1} · {currentImgCount} photo
                  {currentImgCount === 1 ? "" : "s"}
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {copiedOverlays.length > 0 && (
                  <div className="inline-flex items-center gap-1 bg-zinc-900 border border-emerald-500/40 rounded-lg px-1.5 py-1">
                    <button
                      onClick={pasteOverlaysToCurrentSlide}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 cursor-pointer"
                      title="Paste copied text/icons onto this slide (Ctrl+V)"
                    >
                      <ClipboardPaste className="w-3 h-3" />
                      Paste ({copiedOverlays.length})
                    </button>
                    {slides.length > 1 && (
                      <button
                        onClick={pasteOverlaysToAllSlides}
                        className="px-2 py-0.5 rounded text-xs font-medium bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 cursor-pointer"
                        title="Paste onto all slides"
                      >
                        All Slides
                      </button>
                    )}
                    <button
                      onClick={() => setCopiedOverlays([])}
                      className="p-0.5 text-zinc-400 hover:text-white cursor-pointer"
                      title="Clear copied items"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}
                <button
                  onClick={() => setMagneticSync((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${magneticSync
                    ? "border-rose-500/50 bg-rose-500/15 text-rose-300"
                    : "border-zinc-800 bg-zinc-800 text-zinc-400 hover:text-zinc-200"
                    }`}
                  title="Magnetic Snap & Auto-Adapt Sibling Sizes (Hold Alt while dragging for temporary freehand)"
                >
                  <Magnet className="w-3.5 h-3.5" />
                  Magnetic {magneticSync ? "ON" : "OFF"}
                </button>
                <button
                  onClick={() => void openFullscreenForSlide(safeSlideIdx)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition cursor-pointer"
                  title="Fullscreen Preview"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  Fullscreen
                </button>
                <button
                  onClick={() => extraImgRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  Add Images
                </button>
                <button
                  onClick={() => exportCurrentSlide("png")}
                  disabled={isExporting}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-zinc-950 transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Slide
                </button>
                <button
                  onClick={() => exportCurrentSlide("jpeg")}
                  disabled={isExporting}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition cursor-pointer"
                >
                  JPG
                </button>
              </div>
            </div>

            <div
              ref={stageViewportRef}
              className="flex-1 min-h-0 p-3 bg-[#0a0b0e] flex items-center justify-center overflow-hidden"
            >
              <div
                className="relative overflow-hidden rounded-xl shadow-2xl border border-zinc-800 shrink-0"
                style={{
                  width: `${Math.round(canvasSize.w * previewScale)}px`,
                  height: `${Math.round(canvasSize.h * previewScale)}px`,
                }}
              >
                <div
                  ref={stageRef}
                  onClick={() => setSelectedId(null)}
                  className="relative overflow-hidden select-none"
                  style={{
                    width: `${canvasSize.w}px`,
                    height: `${canvasSize.h}px`,
                    transform: `scale(${previewScale})`,
                    transformOrigin: "top left",
                    backgroundColor: currentSlide.bgColor,
                    backgroundImage: currentSlide.bgGradient || undefined,
                  }}
                >
                  {currentSlide.bgImageSrc && (
                    <>
                      <img
                        src={currentSlide.bgImageSrc}
                        alt="Background"
                        className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                        style={{
                          filter:
                            currentSlide.bgBlur > 0
                              ? `blur(${currentSlide.bgBlur}px)`
                              : undefined,
                          transform: "scale(1.08)",
                          willChange: "transform, filter",
                        }}
                      />
                      <div
                        className="absolute inset-0 pointer-events-none"
                        style={{
                          backgroundColor: `rgba(0,0,0,${currentSlide.bgDim / 100})`,
                        }}
                      />
                    </>
                  )}

                  {currentSlide.layers.length === 0 && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-16 text-zinc-400 pointer-events-none">
                      <LayoutGrid className="w-24 h-24 text-zinc-600 mb-6" />
                      <p className="text-3xl font-medium text-zinc-300">
                        Slide {safeSlideIdx + 1} Ready ({canvasSize.w}×{canvasSize.h})
                      </p>
                      <p className="text-xl text-zinc-500 mt-3 max-w-xl">
                        Crop screenshots in Tab 1 and click &ldquo;Compose Grid&rdquo; — 5, 6, or more photos automatically split into 2, 3, or 4-photo slides!
                      </p>
                    </div>
                  )}

                  {sortedLayers.map((layer) => {
                    const isSelected = selectedIds.includes(layer.id);

                    if (layer.type === "image") {
                      const glass = layer.glassEffect ?? "none";
                      const isGlassBlended = glass !== "none";
                      return (
                        <React.Fragment key={layer.id}>
                          {/* Glass Backdrop Layer (rendered behind blended slider UI) */}
                          {(glass === "frosted" ||
                            glass === "clear" ||
                            glass === "blur") && (
                              <div
                                className="absolute pointer-events-none box-border"
                                style={{
                                  left: `${layer.x}px`,
                                  top: `${layer.y}px`,
                                  width: `${layer.width}px`,
                                  height: `${layer.height}px`,
                                  zIndex: layer.zIndex,
                                  borderRadius: `${layer.borderRadius}px`,
                                  backdropFilter:
                                    glass === "frosted"
                                      ? "blur(20px)"
                                      : glass === "blur"
                                        ? "blur(26px)"
                                        : "blur(4px)",
                                  WebkitBackdropFilter:
                                    glass === "frosted"
                                      ? "blur(20px)"
                                      : glass === "blur"
                                        ? "blur(26px)"
                                        : "blur(4px)",
                                  background:
                                    glass === "frosted"
                                      ? "linear-gradient(135deg, rgba(255,255,255,0.18) 0%, rgba(255,255,255,0.04) 55%, rgba(255,255,255,0.12) 100%)"
                                      : glass === "clear"
                                        ? "linear-gradient(135deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.02) 40%, rgba(255,255,255,0.14) 100%)"
                                        : "rgba(255,255,255,0.08)",
                                  boxShadow:
                                    glass === "clear"
                                      ? "inset 0 0 0 2px rgba(255,255,255,0.52)"
                                      : glass === "frosted"
                                        ? "inset 0 0 0 1.5px rgba(255,255,255,0.36)"
                                        : "inset 0 0 0 1.5px rgba(255,255,255,0.22)",
                                }}
                              />
                            )}

                          <div
                            onClick={(e) => e.stopPropagation()}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setSelectedId(layer.id);
                              setContextMenu({
                                x: e.clientX,
                                y: e.clientY,
                                imageId: layer.id,
                              });
                            }}
                            onPointerDown={(e) => {
                              if (e.button === 2) return;
                              startLayerPointerDown(e, layer);
                            }}
                            className={`absolute cursor-move box-border ${isSelected ? "ring-4 ring-sky-400" : ""
                              }`}
                            style={{
                              left: `${layer.x}px`,
                              top: `${layer.y}px`,
                              width: `${layer.width}px`,
                              height: `${layer.height}px`,
                              zIndex: isGlassBlended
                                ? layer.zIndex + 1
                                : layer.zIndex,
                              borderRadius: `${layer.borderRadius}px`,
                              border:
                                layer.borderWidth > 0
                                  ? `${layer.borderWidth}px solid ${layer.borderColor}`
                                  : isGlassBlended
                                    ? "1.5px solid rgba(255,255,255,0.26)"
                                    : "none",
                              boxShadow:
                                layer.shadow && !isGlassBlended
                                  ? "0 10px 28px rgba(0,0,0,0.55)"
                                  : undefined,
                              overflow: "hidden",
                              mixBlendMode: isGlassBlended ? "screen" : undefined,
                            }}
                          >
                            <img
                              src={layer.src}
                              alt={layer.name}
                              className={`w-full h-full pointer-events-none ${layer.fitMode === "contain"
                                ? "object-contain"
                                : "object-cover"
                                }`}
                              style={
                                isGlassBlended
                                  ? {
                                    filter: "contrast(1.28) brightness(1.06)",
                                  }
                                  : undefined
                              }
                            />
                            {isSelected && (
                              <div
                                onPointerDown={(e) => {
                                  e.stopPropagation();
                                  const origImageSizes: Record<
                                    string,
                                    { x: number; y: number; width: number; height: number }
                                  > = {};
                                  currentSlide.layers.forEach((l) => {
                                    if (l.type === "image" && l.id !== layer.id) {
                                      origImageSizes[l.id] = {
                                        x: l.x,
                                        y: l.y,
                                        width: l.width,
                                        height: l.height,
                                      };
                                    }
                                  });
                                  dragSnapshotRef.current = slides;
                                  dragStateRef.current = {
                                    id: layer.id,
                                    mode: "resize",
                                    startClientX: e.clientX,
                                    startClientY: e.clientY,
                                    origX: layer.x,
                                    origY: layer.y,
                                    origW: layer.width,
                                    origH: layer.height,
                                    origPositions: {},
                                    origImageSizes,
                                  };
                                }}
                                className="absolute bottom-2 right-2 w-7 h-7 rounded bg-sky-400 border-2 border-zinc-950 cursor-nwse-resize"
                                title="Drag to resize"
                              />
                            )}
                          </div>

                          {/* Foreground Subject Cutout (allows Text Behind Object!) */}
                          {layer.foregroundSrc && (
                            <div
                              className="absolute pointer-events-none box-border"
                              style={{
                                left: `${layer.x}px`,
                                top: `${layer.y}px`,
                                width: `${layer.width}px`,
                                height: `${layer.height}px`,
                                zIndex: layer.zIndex + 10,
                                borderRadius: `${layer.borderRadius}px`,
                                border:
                                  layer.borderWidth > 0
                                    ? `${layer.borderWidth}px solid ${layer.borderColor}`
                                    : "none",
                                overflow: "hidden",
                              }}
                            >
                              <img
                                src={layer.foregroundSrc}
                                alt="Subject cutout"
                                className={`w-full h-full ${layer.fitMode === "contain"
                                  ? "object-contain"
                                  : "object-cover"
                                  }`}
                              />
                            </div>
                          )}
                        </React.Fragment>
                      );
                    }

                    if (layer.type === "text") {
                      return (
                        <div
                          key={layer.id}
                          onClick={(e) => e.stopPropagation()}
                          onPointerDown={(e) => startLayerPointerDown(e, layer)}
                          className={`absolute cursor-move whitespace-pre-wrap leading-[1.15] box-border ${isSelected
                            ? "outline-4 outline-dashed outline-sky-400"
                            : ""
                            }`}
                          style={{
                            left: `${layer.x}px`,
                            top: `${layer.y}px`,
                            width: `${layer.maxWidth}px`,
                            zIndex: layer.zIndex,
                            color: layer.color,
                            textAlign: layer.align,
                            fontFamily: getFontOption(
                              layer.fontStyle,
                              customFonts
                            ).cssFamily,
                            fontWeight: Number(
                              getFontOption(layer.fontStyle, customFonts).weight
                            ),
                            fontSize: `${layer.fontSize}px`,
                            letterSpacing: layer.letterSpacing
                              ? `${layer.letterSpacing}px`
                              : undefined,
                            backgroundColor: layer.pillBg || undefined,
                            padding: layer.pillBg ? "12px 22px" : undefined,
                            borderRadius: layer.pillBg ? "18px" : undefined,
                            backdropFilter: layer.pillBg ? "blur(8px)" : undefined,
                            WebkitTextStroke:
                              layer.strokeWidth && layer.strokeWidth > 0
                                ? `${layer.strokeWidth}px ${layer.strokeColor ?? "#000000"}`
                                : undefined,
                            paintOrder:
                              layer.strokeWidth && layer.strokeWidth > 0
                                ? "stroke fill"
                                : undefined,
                            textShadow: layer.shadow
                              ? "0 4px 16px rgba(0,0,0,0.65)"
                              : undefined,
                          }}
                        >
                          {layer.text}
                        </div>
                      );
                    }

                    return (
                      <div
                        key={layer.id}
                        onClick={(e) => e.stopPropagation()}
                        onPointerDown={(e) => startLayerPointerDown(e, layer)}
                        className={`absolute cursor-move ${isSelected ? "ring-4 ring-sky-400 rounded-lg" : ""
                          }`}
                        style={{
                          left: `${layer.x}px`,
                          top: `${layer.y}px`,
                          zIndex: layer.zIndex,
                        }}
                      >
                        {renderIconSvg(
                          layer.icon,
                          layer.size,
                          layer.color,
                          layer.strokeWidth
                        )}
                      </div>
                    );
                  })}

                  {/* Canva-style Magnetic Snap Guide Lines */}
                  {snapGuides.v.map((x, idx) => (
                    <div
                      key={`vg-${idx}`}
                      className="absolute top-0 bottom-0 w-0.5 bg-rose-500/90 pointer-events-none z-50"
                      style={{ left: `${x}px` }}
                    />
                  ))}
                  {snapGuides.h.map((y, idx) => (
                    <div
                      key={`hg-${idx}`}
                      className="absolute left-0 right-0 h-0.5 bg-rose-500/90 pointer-events-none z-50"
                      style={{ top: `${y}px` }}
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Right Control Panels */}
          <div className="lg:col-span-5 xl:col-span-4 min-h-0 flex flex-col gap-2.5 overflow-y-auto pr-1">
            {/* Clean Tabbed Inspector Switcher */}
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#12141a] border border-zinc-800/90 shrink-0">
              <button
                onClick={() => setSidebarTab("grid")}
                className={`py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${sidebarTab === "grid"
                  ? "bg-sky-500/20 text-sky-300 border border-sky-500/40"
                  : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                  }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Layout
              </button>
              <button
                onClick={() => setSidebarTab("text")}
                className={`py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${sidebarTab === "text"
                  ? "bg-sky-500/20 text-sky-300 border border-sky-500/40"
                  : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                  }`}
              >
                <Type className="w-3.5 h-3.5" />
                Text &amp; Icons
              </button>
              <button
                onClick={() => setSidebarTab("bg")}
                className={`py-1.5 px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${sidebarTab === "bg"
                  ? "bg-sky-500/20 text-sky-300 border border-sky-500/40"
                  : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                  }`}
              >
                <ImagePlus className="w-3.5 h-3.5" />
                Background
              </button>
            </div>

            {/* Background & Blur */}
            {sidebarTab === "bg" && (
              <div className="bg-[#12141a] border border-zinc-800/90 rounded-2xl p-3.5 flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">
                    Background &amp; Blur
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => bgFileRef.current?.click()}
                      className="text-xs px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                    >
                      {currentSlide.bgImageSrc ? "Change Photo" : "Upload Photo"}
                    </button>
                    {currentSlide.bgImageSrc && (
                      <button
                        onClick={() =>
                          updateCurrentSlide((s) => ({ ...s, bgImageSrc: null }))
                        }
                        className="text-xs text-zinc-400 hover:text-red-400 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                    {slides.length > 1 && (
                      <button
                        onClick={applyBackgroundToAllSlides}
                        className="text-xs px-2 py-1 rounded-lg bg-sky-500/15 text-sky-300 border border-sky-500/30 hover:bg-sky-500/25 cursor-pointer"
                        title="Copy this slide background to all slides"
                      >
                        Apply All
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <label className="text-xs text-zinc-400 flex items-center gap-2">
                    Solid
                    <SmoothColorPicker
                      value={currentSlide.bgColor}
                      onChange={(color) =>
                        updateCurrentSlide((s) => ({
                          ...s,
                          bgColor: color,
                        }))
                      }
                      className="w-7 h-7 rounded bg-transparent border-0 cursor-pointer"
                    />
                  </label>
                  {currentSlide.bgImageSrc && (
                    <>
                      <label className="flex-1 text-xs text-zinc-400 flex flex-col gap-1">
                        Blur ({currentSlide.bgBlur}px)
                        <input
                          type="range"
                          min={0}
                          max={50}
                          value={currentSlide.bgBlur}
                          onChange={(e) =>
                            updateCurrentSlide((s) => ({
                              ...s,
                              bgBlur: Number(e.target.value),
                            }))
                          }
                          className="accent-sky-500"
                        />
                      </label>
                      <label className="flex-1 text-xs text-zinc-400 flex flex-col gap-1">
                        Dim ({currentSlide.bgDim}%)
                        <input
                          type="range"
                          min={0}
                          max={85}
                          value={currentSlide.bgDim}
                          onChange={(e) =>
                            updateCurrentSlide((s) => ({
                              ...s,
                              bgDim: Number(e.target.value),
                            }))
                          }
                          className="accent-sky-500"
                        />
                      </label>
                    </>
                  )}
                </div>

                <div className="flex flex-col gap-1.5 pt-1 border-t border-zinc-800/80">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-zinc-400">
                      Gradient Presets
                    </span>
                    {currentSlide.bgGradient && (
                      <button
                        onClick={() =>
                          updateCurrentSlide((s) => ({ ...s, bgGradient: null }))
                        }
                        className="text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                      >
                        Clear Gradient
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {CURATED_GRADIENTS.map((grad) => (
                      <button
                        key={grad.name}
                        onClick={() =>
                          updateCurrentSlide((s) => ({
                            ...s,
                            bgGradient: grad.css,
                            bgImageSrc: null,
                          }))
                        }
                        className={`h-7 rounded-lg border text-[10px] font-medium text-white/90 transition cursor-pointer ${currentSlide.bgGradient === grad.css
                          ? "border-sky-400 ring-1 ring-sky-400/50"
                          : "border-zinc-700 hover:border-zinc-500"
                          }`}
                        style={{ backgroundImage: grad.css }}
                        title={grad.name}
                      >
                        {grad.name}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Grid, Borders & Corners */}
            {sidebarTab === "grid" && (
              <div className="bg-[#12141a] border border-zinc-800/90 rounded-2xl p-3.5 flex flex-col gap-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">
                    Grid, Borders &amp; Corners
                  </h3>
                  <button
                    onClick={() => applyGridToCurrentSlide()}
                    className="text-xs px-2.5 py-1 rounded-lg bg-sky-500/15 text-sky-300 border border-sky-500/30 hover:bg-sky-500/25 cursor-pointer"
                  >
                    Re-Align Slide
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {(["smart", 1, 2, 3] as GridLayoutMode[]).map((col) => (
                    <button
                      key={String(col)}
                      onClick={() => {
                        setGridMode(col);
                        applyGridToCurrentSlide(col);
                      }}
                      className={`py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${gridMode === col
                        ? "border-sky-500 bg-sky-500/15 text-sky-300"
                        : "border-zinc-800 bg-zinc-900 text-zinc-400"
                        }`}
                    >
                      {col === "smart" ? "Smart" : `${col} Col`}
                    </button>
                  ))}
                </div>

                <p className="text-[11px] text-zinc-500 leading-relaxed">
                  Smart mode: 2 stacked if landscape, 4 in 2×2 if portrait/square, or 1 wide + 2 portrait for 3-photo mixed slides.
                </p>

                <div className="grid grid-cols-2 gap-3">
                  <label className="text-[11px] text-zinc-400 flex flex-col gap-1">
                    Grid Gap ({gridGap}px)
                    <input
                      type="range"
                      min={0}
                      max={64}
                      value={gridGap}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setGridGap(v);
                        applyGridToCurrentSlide(gridMode, v);
                      }}
                      className="accent-sky-500"
                    />
                  </label>

                  <label className="text-[11px] text-zinc-400 flex flex-col gap-1">
                    Top Space ({gridTopOffset}px)
                    <input
                      type="range"
                      min={40}
                      max={500}
                      value={gridTopOffset}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setGridTopOffset(v);
                        applyGridToCurrentSlide(gridMode, gridGap, v);
                      }}
                      className="accent-sky-500"
                    />
                  </label>

                  <label className="text-[11px] text-zinc-400 flex flex-col gap-1">
                    Border Width ({globalBorderWidth}px)
                    <input
                      type="range"
                      min={0}
                      max={20}
                      value={globalBorderWidth}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setGlobalBorderWidth(v);
                        applyGlobalBorders(v, globalBorderColor, globalBorderRadius);
                      }}
                      className="accent-sky-500"
                    />
                  </label>

                  <label className="text-[11px] text-zinc-400 flex flex-col gap-1">
                    Corner Radius ({globalBorderRadius}px)
                    <input
                      type="range"
                      min={0}
                      max={60}
                      value={globalBorderRadius}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setGlobalBorderRadius(v);
                        applyGlobalBorders(globalBorderWidth, globalBorderColor, v);
                      }}
                      className="accent-sky-500"
                    />
                  </label>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs text-zinc-400">Border Color</span>
                  <div className="flex items-center gap-2">
                    {["#ffffff", "#000000", "#f5b642", "#38bdf8"].map((c) => (
                      <button
                        key={c}
                        onClick={() => {
                          setGlobalBorderColor(c);
                          applyGlobalBorders(
                            globalBorderWidth,
                            c,
                            globalBorderRadius
                          );
                        }}
                        className="w-5 h-5 rounded-full border border-zinc-600 cursor-pointer"
                        style={{ backgroundColor: c }}
                      />
                    ))}
                    <SmoothColorPicker
                      value={globalBorderColor}
                      onChange={(color) => {
                        setGlobalBorderColor(color);
                        applyGlobalBorders(
                          globalBorderWidth,
                          color,
                          globalBorderRadius,
                          false
                        );
                      }}
                      className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Add Text & Icons */}
            {sidebarTab === "text" && (
              <div className="bg-[#12141a] border border-zinc-800/90 rounded-2xl p-3.5 flex flex-col gap-2.5">
                <h3 className="text-sm font-semibold text-white">
                  Text &amp; Icon Arrange
                </h3>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    onClick={() => addTextLayer("heading")}
                    className="py-1.5 px-2 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Type className="w-3.5 h-3.5 text-amber-400" />
                    Heading
                  </button>
                  <button
                    onClick={() => addTextLayer("script")}
                    className="py-1.5 px-2 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Type className="w-3.5 h-3.5 text-sky-400" />
                    Script
                  </button>
                  <button
                    onClick={() => addTextLayer("caption")}
                    className="py-1.5 px-2 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Type className="w-3.5 h-3.5 text-zinc-400" />
                    Caption
                  </button>
                </div>

                <button
                  onClick={addEngagementRow}
                  className="w-full py-2 px-3 rounded-xl text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Heart className="w-3.5 h-3.5 text-rose-400" />
                  Add Instagram Icon Row (Like · Comment · Share · Save)
                </button>

                <div className="flex items-center justify-between gap-1.5">
                  {(
                    [
                      "heart",
                      "comment",
                      "share",
                      "bookmark",
                      "arrow-right",
                      "sparkles",
                    ] as IconKind[]
                  ).map((ico) => (
                    <button
                      key={ico}
                      onClick={() => addIconLayer(ico)}
                      className="flex-1 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 flex items-center justify-center text-zinc-200 cursor-pointer"
                      title={`Add ${ico} icon`}
                    >
                      {renderIconSvg(ico, 16, "#e4e4e7", 2)}
                    </button>
                  ))}
                </div>

                <div className="pt-2 border-t border-zinc-800/80 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-zinc-300">
                      Brand Watermark Stamp
                    </span>
                    <span className="text-[10px] text-zinc-500">
                      All Slides
                    </span>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={watermarkHandle}
                      onChange={(e) => setWatermarkHandle(e.target.value)}
                      placeholder="@yourhandle"
                      className="flex-1 min-w-0 bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-sky-500"
                    />
                    <select
                      value={watermarkCorner}
                      onChange={(e) =>
                        setWatermarkCorner(
                          e.target.value as
                          | "bottom-center"
                          | "bottom-left"
                          | "bottom-right"
                          | "top-center"
                        )
                      }
                      className="bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1.5 text-[11px] text-zinc-200"
                    >
                      <option value="bottom-center">Bottom</option>
                      <option value="bottom-left">Bottom-L</option>
                      <option value="bottom-right">Bottom-R</option>
                      <option value="top-center">Top</option>
                    </select>
                  </div>
                  <button
                    onClick={stampWatermarkOnAllSlides}
                    className="w-full py-1.5 px-3 rounded-lg text-xs font-medium bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 cursor-pointer"
                  >
                    Stamp Handle on All Slides ({slides.length})
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[11px] text-zinc-400 flex flex-col gap-1">
                    Size ({watermarkFontSize}px)
                    <input
                      type="range"
                      min={16}
                      max={80}
                      value={watermarkFontSize}
                      onChange={(e) =>
                        setWatermarkFontSize(Number(e.target.value))
                      }
                      className="accent-sky-500"
                    />
                  </label>
                  <label className="text-[11px] text-zinc-400 flex flex-col gap-1">
                    Font
                    <select
                      value={watermarkFontStyle}
                      onChange={(e) =>
                        setWatermarkFontStyle(e.target.value as FontStyleKey)
                      }
                      className="bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1 text-[11px] text-white"
                    >
                      {FREE_FONT_LIBRARY.map((font) => (
                        <option key={font.key} value={font.key}>
                          {font.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] text-zinc-400 flex items-center gap-1.5">
                    Color
                    <SmoothColorPicker
                      value={watermarkColor}
                      onChange={setWatermarkColor}
                      className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                    />
                  </label>
                  <label className="text-[11px] text-zinc-400 flex items-center gap-1.5 flex-1">
                    Stroke ({watermarkStrokeWidth}px)
                    <input
                      type="range"
                      min={0}
                      max={8}
                      value={watermarkStrokeWidth}
                      onChange={(e) =>
                        setWatermarkStrokeWidth(Number(e.target.value))
                      }
                      className="accent-sky-500 flex-1 min-w-0"
                    />
                  </label>
                  <SmoothColorPicker
                    value={watermarkStrokeColor}
                    onChange={setWatermarkStrokeColor}
                    title="Watermark stroke color"
                    className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                  />
                </div>
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] text-zinc-400">Pill</span>
                  <div className="flex gap-1">
                    {[
                      { label: "None", val: null },
                      { label: "Dark", val: "rgba(0, 0, 0, 0.45)" },
                      { label: "Frost", val: "rgba(255, 255, 255, 0.16)" },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => setWatermarkPillBg(opt.val)}
                        className={`px-2 py-0.5 rounded text-[10px] border cursor-pointer ${
                          watermarkPillBg === opt.val
                            ? "border-sky-500 bg-sky-500/15 text-sky-300"
                            : "border-zinc-800 bg-zinc-900 text-zinc-400"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Selected Layer Inspector */}
            {selectedLayer && (
              <div className="bg-[#12141a] border border-sky-500/40 rounded-2xl p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-sky-400" />
                    {selectedIds.length > 1
                      ? `${selectedIds.length} Selected`
                      : `Selected ${selectedLayer.type.toUpperCase()}`}
                  </h3>
                  <button
                    onClick={() => {
                      const delSet = new Set(selectedIds);
                      updateCurrentSlide((s) => ({
                        ...s,
                        layers: s.layers.filter((l) => !delSet.has(l.id)),
                      }));
                      setSelectedIds([]);
                    }}
                    className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1 cursor-pointer"
                    title="Delete selected (Backspace)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete{selectedIds.length > 1 ? ` (${selectedIds.length})` : ""}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => sendLayerBehindImages(selectedLayer.id)}
                    className="py-1.5 px-2 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <ArrowDown className="w-3.5 h-3.5 text-amber-400" />
                    Behind Card
                  </button>
                  <button
                    onClick={() => bringLayerToFront(selectedLayer.id)}
                    className="py-1.5 px-2 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5 text-sky-400" />
                    Bring to Front
                  </button>
                </div>

                {(selectedLayer.type === "text" ||
                  selectedLayer.type === "icon") && (
                    <button
                      onClick={copySelectedOverlays}
                      className="w-full py-1.5 px-2 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
                      title="Copy selected text/icon arrangement to paste on other slides (Ctrl+C)"
                    >
                      <Copy className="w-3.5 h-3.5 text-sky-400" />
                      Copy Text / Icon Arrangement (Ctrl+C)
                    </button>
                  )}

                {selectedLayer.type === "text" &&
                  currentSlide.layers.some(
                    (l) => l.type === "image" && Boolean(l.foregroundSrc)
                  ) && (
                    <button
                      onClick={() => sendLayerBehindSubject(selectedLayer.id)}
                      className="w-full py-1.5 px-2 rounded-lg text-xs font-medium bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/30 text-amber-300 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Put Text Behind Object / Subject
                    </button>
                  )}

                {selectedLayer.type === "text" && (
                  <div className="flex flex-col gap-2.5">
                    <textarea
                      rows={2}
                      value={selectedLayer.text}
                      onChange={(e) => updateSelected({ text: e.target.value })}
                      className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-sky-500"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-zinc-400 flex flex-col gap-1">
                        Size ({selectedLayer.fontSize}px)
                        <input
                          type="range"
                          min={18}
                          max={200}
                          value={selectedLayer.fontSize}
                          onChange={(e) =>
                            updateSelected({ fontSize: Number(e.target.value) })
                          }
                          className="accent-sky-500"
                        />
                      </label>
                      <label className="text-[11px] text-zinc-400 flex flex-col gap-1">
                        <span className="flex items-center justify-between">
                          <span>Font Style</span>
                          <button
                            type="button"
                            onClick={() => fontFileRef.current?.click()}
                            className="text-[10px] text-sky-400 hover:text-sky-300 cursor-pointer"
                            title="Import .ttf, .otf, .woff, or .woff2 font"
                          >
                            + Import Font
                          </button>
                        </span>
                        <select
                          value={selectedLayer.fontStyle}
                          onChange={(e) =>
                            updateSelected({
                              fontStyle: e.target.value as FontStyleKey,
                            })
                          }
                          className="bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1 text-xs text-white"
                        >
                          {customFonts.length > 0 && (
                            <optgroup label="My Saved Fonts">
                              {customFonts.map((cf) => (
                                <option key={cf.key} value={cf.key}>
                                  {cf.label}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {(
                            [
                              "Display",
                              "Script",
                              "Serif",
                              "Sans & Mono",
                            ] as const
                          ).map((cat) => (
                            <optgroup key={cat} label={cat}>
                              {FREE_FONT_LIBRARY.filter(
                                (f) => f.category === cat
                              ).map((font) => (
                                <option key={font.key} value={font.key}>
                                  {font.label}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </label>
                    </div>
                    {customFonts.some(
                      (cf) => cf.key === selectedLayer.fontStyle
                    ) && (
                        <button
                          type="button"
                          onClick={() => deleteCustomFont(selectedLayer.fontStyle)}
                          className="text-[11px] text-red-400 hover:text-red-300 self-end cursor-pointer"
                        >
                          Remove Saved Font
                        </button>
                      )}
                    <div className="flex items-center justify-between">
                      <label className="text-xs text-zinc-400 flex items-center gap-2">
                        Color
                        <SmoothColorPicker
                          value={selectedLayer.color}
                          onChange={(color) => updateSelected({ color })}
                          className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                        />
                      </label>
                      <div className="flex gap-1">
                        {(["left", "center", "right"] as const).map((al) => (
                          <button
                            key={al}
                            onClick={() => updateSelected({ align: al })}
                            className={`px-2 py-1 rounded text-[11px] capitalize border cursor-pointer ${selectedLayer.align === al
                              ? "border-sky-500 bg-sky-500/15 text-sky-300"
                              : "border-zinc-800 bg-zinc-900 text-zinc-400"
                              }`}
                          >
                            {al}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2 pt-1 border-t border-zinc-800/80">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[11px] text-zinc-400 flex items-center gap-1.5 flex-1">
                          Stroke ({selectedLayer.strokeWidth ?? 0}px)
                          <input
                            type="range"
                            min={0}
                            max={10}
                            value={selectedLayer.strokeWidth ?? 0}
                            onChange={(e) =>
                              updateSelected({
                                strokeWidth: Number(e.target.value),
                              })
                            }
                            className="accent-sky-500 flex-1 min-w-0"
                          />
                        </label>
                        <label className="text-[11px] text-zinc-400 flex items-center gap-1">
                          Color
                          <SmoothColorPicker
                            value={selectedLayer.strokeColor ?? "#000000"}
                            onChange={(color) =>
                              updateSelected({ strokeColor: color })
                            }
                            className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                          />
                        </label>
                      </div>

                      <label className="text-[11px] text-zinc-400 flex flex-col gap-1">
                        Letter Spacing ({selectedLayer.letterSpacing ?? 0}px)
                        <input
                          type="range"
                          min={-2}
                          max={20}
                          value={selectedLayer.letterSpacing ?? 0}
                          onChange={(e) =>
                            updateSelected({
                              letterSpacing: Number(e.target.value),
                            })
                          }
                          className="accent-sky-500"
                        />
                      </label>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-zinc-400">
                          Pill Badge
                        </span>
                        <div className="flex items-center gap-1">
                          {TEXT_PILL_OPTIONS.map((opt) => (
                            <button
                              key={opt.label}
                              onClick={() =>
                                updateSelected({ pillBg: opt.value })
                              }
                              className={`px-2 py-0.5 rounded text-[10px] border cursor-pointer ${(selectedLayer.pillBg ?? null) === opt.value
                                ? "border-sky-500 bg-sky-500/15 text-sky-300"
                                : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                                }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {selectedLayer.type === "icon" && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] text-zinc-400 flex flex-col gap-1">
                      Size ({selectedLayer.size}px)
                      <input
                        type="range"
                        min={24}
                        max={180}
                        value={selectedLayer.size}
                        onChange={(e) =>
                          updateSelected({ size: Number(e.target.value) })
                        }
                        className="accent-sky-500"
                      />
                    </label>
                    <label className="text-[11px] text-zinc-400 flex items-center gap-2">
                      Color
                      <SmoothColorPicker
                        value={selectedLayer.color}
                        onChange={(color) => updateSelected({ color })}
                        className="w-7 h-7 bg-transparent border-0 cursor-pointer"
                      />
                    </label>
                  </div>
                )}

                {selectedLayer.type === "image" && (
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[11px] text-zinc-400">
                        Smart Blend &amp; Glass Effect
                      </span>
                      <div className="grid grid-cols-5 gap-1">
                        {(
                          [
                            { id: "none", label: "Orig" },
                            { id: "blend", label: "Blend" },
                            { id: "frosted", label: "Frosted" },
                            { id: "clear", label: "Clear" },
                            { id: "blur", label: "Blur" },
                          ] as const
                        ).map((fx) => (
                          <button
                            key={fx.id}
                            onClick={() =>
                              updateSelected({
                                glassEffect: fx.id,
                                ...(fx.id !== "none" ? { borderWidth: 0 } : {}),
                              })
                            }
                            className={`py-1.5 px-1 rounded-lg text-[10px] font-medium border transition cursor-pointer ${(selectedLayer.glassEffect ?? "none") === fx.id
                              ? "border-sky-500 bg-sky-500/20 text-sky-300"
                              : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700"
                              }`}
                          >
                            {fx.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-[11px] text-zinc-400 flex flex-col gap-1">
                        Border ({selectedLayer.borderWidth}px)
                        <input
                          type="range"
                          min={0}
                          max={24}
                          value={selectedLayer.borderWidth}
                          onChange={(e) =>
                            updateSelected({
                              borderWidth: Number(e.target.value),
                            })
                          }
                          className="accent-sky-500"
                        />
                      </label>
                      <label className="text-[11px] text-zinc-400 flex flex-col gap-1">
                        Corner ({selectedLayer.borderRadius}px)
                        <input
                          type="range"
                          min={0}
                          max={60}
                          value={selectedLayer.borderRadius}
                          onChange={(e) =>
                            updateSelected({
                              borderRadius: Number(e.target.value),
                            })
                          }
                          className="accent-sky-500"
                        />
                      </label>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] text-zinc-400 flex items-center gap-2">
                        Border Color
                        <SmoothColorPicker
                          value={selectedLayer.borderColor}
                          onChange={(color) =>
                            updateSelected({ borderColor: color })
                          }
                          className="w-6 h-6 bg-transparent border-0 cursor-pointer"
                        />
                      </label>
                      <label className="text-[11px] text-zinc-400 flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedLayer.shadow}
                          onChange={(e) =>
                            updateSelected({ shadow: e.target.checked })
                          }
                          className="accent-sky-500"
                        />
                        Shadow
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-zinc-800">
                      <button
                        onClick={copySelectedPhotoStyle}
                        className="py-1.5 px-2 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5 text-sky-400" />
                        Copy Style &amp; Size
                      </button>
                      <button
                        onClick={pasteStyleToSelected}
                        disabled={!copiedStyle}
                        className="py-1.5 px-2 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-zinc-800 text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <ClipboardPaste className="w-3.5 h-3.5 text-emerald-400" />
                        Paste Style
                      </button>
                    </div>
                    {copiedSize && (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={pasteSizeToSelected}
                          className="py-1.5 px-2 rounded-lg text-xs bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 font-medium cursor-pointer"
                        >
                          Paste Size ({copiedSize.width}×{copiedSize.height})
                        </button>
                        <button
                          onClick={pasteSizeToAllSlides}
                          className="py-1.5 px-2 rounded-lg text-xs bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 font-medium cursor-pointer"
                        >
                          Paste Size All
                        </button>
                      </div>
                    )}

                    {currentImgCount > 1 && (
                      <button
                        onClick={() =>
                          moveSelectedImageToNewSlide(selectedLayer.id)
                        }
                        className="w-full py-1.5 px-2 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
                        title="Separate this photo onto its own single slide"
                      >
                        <Plus className="w-3.5 h-3.5 text-amber-400" />
                        Move to New Single Slide
                      </button>
                    )}
                    {copiedStyle && (
                      <button
                        onClick={pasteStyleToAllSlides}
                        className="w-full py-1.5 px-2 rounded-lg text-xs bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-medium cursor-pointer"
                      >
                        Paste Style to All Photos (All Slides)
                      </button>
                    )}

                    <div className="pt-1 border-t border-zinc-800 flex flex-col gap-1.5">
                      <button
                        onClick={() => extractSubjectForImage(selectedLayer.id)}
                        disabled={extractingId === selectedLayer.id}
                        className="w-full py-2 px-3 rounded-lg text-xs font-semibold bg-amber-400/15 hover:bg-amber-400/25 disabled:opacity-60 border border-amber-400/35 text-amber-300 flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        {extractingId === selectedLayer.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Extracting Subject...
                          </>
                        ) : selectedLayer.foregroundSrc ? (
                          <>
                            <Sparkles className="w-3.5 h-3.5" />
                            Re-Extract Subject Cutout
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5" />
                            Extract Subject (Text Behind Object)
                          </>
                        )}
                      </button>
                      {selectedLayer.foregroundSrc && (
                        <p className="text-[11px] text-emerald-400 text-center">
                          Subject extracted — drag any text behind the object!
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Fullscreen Preview Modal (Grid & Slide Composer) */}
        {fullscreenUrl && (
          <div
            onClick={() => setFullscreenUrl(null)}
            className="fixed inset-0 z-50 bg-black/95 backdrop-blur-sm flex flex-col p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex items-center justify-between gap-4 pb-3 border-b border-zinc-800/80 shrink-0"
            >
              <div className="flex items-center gap-3">
                <span className="text-sm font-semibold text-white">
                  Slide {safeSlideIdx + 1} of {slides.length}
                </span>
                <span className="text-xs text-zinc-400">
                  {canvasSize.w}×{canvasSize.h} ({aspect})
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => exportCurrentSlide("png")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-zinc-950 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export PNG
                </button>
                <button
                  onClick={() => setFullscreenUrl(null)}
                  className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                  title="Close (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              className="flex-1 min-h-0 flex items-center justify-center relative py-4"
            >
              {slides.length > 1 && (
                <button
                  onClick={() => {
                    const prevIdx =
                      (safeSlideIdx - 1 + slides.length) % slides.length;
                    void openFullscreenForSlide(prevIdx);
                  }}
                  className="absolute left-2 p-3 rounded-full bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 text-white cursor-pointer z-10"
                  title="Previous Slide (←)"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              {isFullscreenLoading || fullscreenUrl === "loading" ? (
                <div className="flex items-center gap-2 text-zinc-300 text-sm">
                  <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
                  Rendering high-res preview...
                </div>
              ) : (
                <img
                  src={fullscreenUrl}
                  alt={`Slide ${safeSlideIdx + 1} preview`}
                  className="max-h-full max-w-full object-contain rounded-xl shadow-2xl border border-zinc-800"
                />
              )}

              {slides.length > 1 && (
                <button
                  onClick={() => {
                    const nextIdx = (safeSlideIdx + 1) % slides.length;
                    void openFullscreenForSlide(nextIdx);
                  }}
                  className="absolute right-2 p-3 rounded-full bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 text-white cursor-pointer z-10"
                  title="Next Slide (→)"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Add Images Destination Prompt */}
        {pendingExtraImages && (
          <div
            onClick={() => setPendingExtraImages(null)}
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-[#12141a] border border-zinc-800 rounded-2xl p-5 shadow-2xl flex flex-col gap-4"
            >
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Add {pendingExtraImages.length} Image
                  {pendingExtraImages.length === 1 ? "" : "s"}
                </h3>
                <p className="text-xs text-zinc-400 mt-1">
                  Choose where to place the new photo
                  {pendingExtraImages.length === 1 ? "" : "s"}:
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <button
                  onClick={() =>
                    insertImagesAsIndividualSlides(pendingExtraImages)
                  }
                  className="w-full py-2.5 px-3 rounded-xl text-xs font-semibold bg-amber-400 hover:bg-amber-300 text-zinc-950 cursor-pointer"
                >
                  1 Image per Slide ({pendingExtraImages.length} Individual Slide
                  {pendingExtraImages.length === 1 ? "" : "s"})
                </button>
                <button
                  onClick={() =>
                    insertImagesIntoCurrentSlide(pendingExtraImages)
                  }
                  className="w-full py-2.5 px-3 rounded-xl text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-zinc-950 cursor-pointer"
                >
                  Add to Current Slide (Slide {safeSlideIdx + 1} Grid)
                </button>
                <button
                  onClick={() => insertImagesIntoNewSlide(pendingExtraImages)}
                  className="w-full py-2.5 px-3 rounded-xl text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-white cursor-pointer"
                >
                  Add Together on 1 New Slide (Slide {slides.length + 1})
                </button>
                <button
                  onClick={() => setPendingExtraImages(null)}
                  className="w-full py-2 px-3 rounded-xl text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}
        {/* Right-Click Context Menu on Image */}
        {contextMenu && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 w-56 bg-[#151821] border border-zinc-700/90 rounded-xl shadow-2xl py-1.5 text-xs text-zinc-200"
            style={{
              left: `${Math.min(contextMenu.x, typeof window !== "undefined" ? window.innerWidth - 235 : contextMenu.x)}px`,
              top: `${Math.min(contextMenu.y, typeof window !== "undefined" ? window.innerHeight - 250 : contextMenu.y)}px`,
            }}
          >
            <button
              onClick={() =>
                applyImageFitAction(contextMenu.imageId, "fill-slide")
              }
              className="w-full text-left px-3 py-2 hover:bg-zinc-800 flex items-center justify-between cursor-pointer"
            >
              <span>Fill Entire Slide</span>
              <span className="text-[10px] text-zinc-400">Full Bleed</span>
            </button>
            <button
              onClick={() =>
                applyImageFitAction(contextMenu.imageId, "fit-slide")
              }
              className="w-full text-left px-3 py-2 hover:bg-zinc-800 flex items-center justify-between cursor-pointer"
            >
              <span>Fit Inside Slide</span>
              <span className="text-[10px] text-zinc-400">Keep Margins</span>
            </button>
            <div className="my-1 border-t border-zinc-800" />
            <button
              onClick={() => applyImageFitAction(contextMenu.imageId, "cover")}
              className="w-full text-left px-3 py-2 hover:bg-zinc-800 flex items-center justify-between cursor-pointer"
            >
              <span>Fill Box (Cover)</span>
              <span className="text-[10px] text-sky-400">Crop Fill</span>
            </button>
            <button
              onClick={() =>
                applyImageFitAction(contextMenu.imageId, "contain")
              }
              className="w-full text-left px-3 py-2 hover:bg-zinc-800 flex items-center justify-between cursor-pointer"
            >
              <span>Fit Box (Contain)</span>
              <span className="text-[10px] text-emerald-400">No Crop</span>
            </button>
            <div className="my-1 border-t border-zinc-800" />
            <button
              onClick={() => {
                const img = currentSlide.layers.find(
                  (l): l is ImageLayer =>
                    l.id === contextMenu.imageId && l.type === "image"
                );
                if (img) {
                  updateCurrentSlide((s) => ({ ...s, bgImageSrc: img.src }));
                }
                setContextMenu(null);
              }}
              className="w-full text-left px-3 py-2 hover:bg-zinc-800 cursor-pointer"
            >
              Set as Blurred Background
            </button>
            {currentImgCount > 1 && (
              <button
                onClick={() => {
                  moveSelectedImageToNewSlide(contextMenu.imageId);
                  setContextMenu(null);
                }}
                className="w-full text-left px-3 py-2 hover:bg-zinc-800 cursor-pointer"
              >
                Move to New Single Slide
              </button>
            )}
            <button
              onClick={() => {
                updateCurrentSlide((s) => ({
                  ...s,
                  layers: s.layers.filter((l) => l.id !== contextMenu.imageId),
                }));
                setSelectedIds((prev) =>
                  prev.filter((id) => id !== contextMenu.imageId)
                );
                setContextMenu(null);
              }}
              className="w-full text-left px-3 py-2 hover:bg-zinc-800 text-red-400 cursor-pointer"
            >
              Delete Image
            </button>
          </div>
        )}
      </div>
    );
  }
);

export default SlideComposer;
