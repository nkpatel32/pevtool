import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { createClient } from "@supabase/supabase-js";
import { CropBox, CropMode, detectPhotoCrop } from "@/lib/cropDetector";

type OutputFormat = "png" | "jpeg" | "webp";

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB
const MAX_INPUT_PIXELS = 40_000_000; // 40 MP (blocks decompression bombs)
const ALLOWED_INPUT_FORMATS = new Set(["png", "jpeg", "webp", "heif", "avif"]);

function clampCrop(crop: CropBox, maxW: number, maxH: number): CropBox {
  const rawLeft = Number.isFinite(crop.left) ? crop.left : 0;
  const rawTop = Number.isFinite(crop.top) ? crop.top : 0;
  const rawWidth = Number.isFinite(crop.width) ? crop.width : maxW;
  const rawHeight = Number.isFinite(crop.height) ? crop.height : maxH;

  const left = Math.max(0, Math.min(maxW - 1, Math.round(rawLeft)));
  const top = Math.max(0, Math.min(maxH - 1, Math.round(rawTop)));
  const width = Math.max(1, Math.min(maxW - left, Math.round(rawWidth)));
  const height = Math.max(1, Math.min(maxH - top, Math.round(rawHeight)));
  return { left, top, width, height };
}

function sanitizeFilename(name: string): string {
  const base = name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9_-]/g, "_");
  return base.slice(0, 64) || "screenshot";
}

export async function POST(request: NextRequest) {
  try {
    const sbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const sbKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (sbUrl && sbKey) {
      const authHeader = request.headers.get("authorization") ?? "";
      const token = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : "";
      if (!token) {
        return NextResponse.json(
          { error: "Authentication required." },
          { status: 401 }
        );
      }
      const supabase = createClient(sbUrl, sbKey);
      const { data: userData, error: authError } =
        await supabase.auth.getUser(token);
      if (authError || !userData.user) {
        return NextResponse.json(
          { error: "Invalid or expired session." },
          { status: 401 }
        );
      }
    }

    const formData = await request.formData();
    const file = formData.get("file");

    if (!file || !(file instanceof File)) {
      return NextResponse.json(
        { error: "No image file provided." },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: "File too large. Maximum allowed size is 15 MB." },
        { status: 413 }
      );
    }

    const mode = (formData.get("mode")?.toString() ?? "auto") as CropMode;
    const formatRaw = (formData.get("format")?.toString() ?? "png").toLowerCase();
    const format: OutputFormat =
      formatRaw === "jpeg" || formatRaw === "jpg"
        ? "jpeg"
        : formatRaw === "webp"
          ? "webp"
          : "png";

    const quality = Math.max(
      10,
      Math.min(100, Number(formData.get("quality")?.toString() ?? "95") || 95)
    );
    const responseType = formData.get("responseType")?.toString() ?? "json";

    const arrayBuffer = await file.arrayBuffer();
    const inputBuffer = Buffer.from(arrayBuffer);

    const baseImage = sharp(inputBuffer, {
      sequentialRead: true,
      limitInputPixels: MAX_INPUT_PIXELS,
    }).rotate();
    const meta = await baseImage.metadata();
    const origWidth = meta.width ?? 0;
    const origHeight = meta.height ?? 0;

    if (
      !meta.format ||
      !ALLOWED_INPUT_FORMATS.has(meta.format) ||
      origWidth < 1 ||
      origHeight < 1
    ) {
      return NextResponse.json(
        { error: "Unsupported or corrupted image file." },
        { status: 400 }
      );
    }

    let finalCrop: CropBox;
    let confidence: "high" | "medium" | "fallback" = "high";

    const manualCropStr = formData.get("crop")?.toString();
    if (mode === "manual" && manualCropStr) {
      let parsed: CropBox;
      try {
        parsed = JSON.parse(manualCropStr) as CropBox;
      } catch {
        return NextResponse.json(
          { error: "Invalid crop coordinates." },
          { status: 400 }
        );
      }
      if (!parsed || typeof parsed !== "object") {
        return NextResponse.json(
          { error: "Invalid crop coordinates." },
          { status: 400 }
        );
      }
      finalCrop = clampCrop(parsed, origWidth, origHeight);
    } else {
      const detected = await detectPhotoCrop(
        inputBuffer,
        mode === "bars-only" || mode === "panel" ? mode : "auto",
        { width: origWidth, height: origHeight }
      );
      finalCrop = clampCrop(detected.crop, origWidth, origHeight);
      confidence = detected.confidence;
    }

    let pipeline = sharp(inputBuffer, {
      sequentialRead: true,
      limitInputPixels: MAX_INPUT_PIXELS,
    })
      .rotate()
      .extract({
        left: finalCrop.left,
        top: finalCrop.top,
        width: finalCrop.width,
        height: finalCrop.height,
      });

    if (format === "jpeg") {
      pipeline = pipeline.jpeg({ quality, mozjpeg: true });
    } else if (format === "webp") {
      pipeline = pipeline.webp({ quality, effort: 3 });
    } else {
      pipeline = pipeline.png({ compressionLevel: 4, effort: 4 });
    }

    const outputBuffer = await pipeline.toBuffer();

    if (responseType === "binary") {
      const baseName = sanitizeFilename(file.name);
      const mimeType =
        format === "jpeg"
          ? "image/jpeg"
          : format === "webp"
            ? "image/webp"
            : "image/png";

      return new NextResponse(new Uint8Array(outputBuffer), {
        status: 200,
        headers: {
          "Content-Type": mimeType,
          "Content-Disposition": `attachment; filename="${baseName}_clean.${format}"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const mimeType =
      format === "jpeg"
        ? "image/jpeg"
        : format === "webp"
          ? "image/webp"
          : "image/png";
    const dataUrl = `data:${mimeType};base64,${outputBuffer.toString("base64")}`;

    return NextResponse.json({
      crop: finalCrop,
      originalWidth: origWidth,
      originalHeight: origHeight,
      outputWidth: finalCrop.width,
      outputHeight: finalCrop.height,
      confidence,
      format,
      sizeBytes: outputBuffer.byteLength,
      dataUrl,
    });
  } catch (err) {
    console.error("Image processing error:", err);
    return NextResponse.json(
      { error: "Failed to process screenshot." },
      { status: 500 }
    );
  }
}
