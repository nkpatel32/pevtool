import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { CropBox, CropMode, detectPhotoCrop } from "@/lib/cropDetector";

type OutputFormat = "png" | "jpeg" | "webp";

function clampCrop(crop: CropBox, maxW: number, maxH: number): CropBox {
  const left = Math.max(0, Math.min(maxW - 1, Math.round(crop.left)));
  const top = Math.max(0, Math.min(maxH - 1, Math.round(crop.top)));
  const width = Math.max(1, Math.min(maxW - left, Math.round(crop.width)));
  const height = Math.max(1, Math.min(maxH - top, Math.round(crop.height)));
  return { left, top, width, height };
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");

    if (!file || !(file instanceof File)) {
      return NextResponse.json(
        { error: "No image file provided." },
        { status: 400 }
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

    const baseImage = sharp(inputBuffer, { sequentialRead: true }).rotate();
    const meta = await baseImage.metadata();
    const origWidth = meta.width ?? 0;
    const origHeight = meta.height ?? 0;

    if (origWidth < 1 || origHeight < 1) {
      return NextResponse.json(
        { error: "Unsupported or corrupted image file." },
        { status: 400 }
      );
    }

    let finalCrop: CropBox;
    let confidence: "high" | "medium" | "fallback" = "high";

    const manualCropStr = formData.get("crop")?.toString();
    if (mode === "manual" && manualCropStr) {
      const parsed = JSON.parse(manualCropStr) as CropBox;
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

    let pipeline = sharp(inputBuffer, { sequentialRead: true })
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
      const baseName = file.name.replace(/\.[^.]+$/, "");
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
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to process screenshot.",
      },
      { status: 500 }
    );
  }
}
