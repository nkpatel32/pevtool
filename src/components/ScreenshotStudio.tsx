"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import JSZip from "jszip";
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Cloud,
  Copy,
  Crop,
  Download,
  Eye,
  FolderArchive,
  GripVertical,
  ImagePlus,
  LayoutGrid,
  Loader2,
  LogIn,
  LogOut,
  Maximize2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import SlideComposer, {
  ComposerInputImage,
  SlideComposerHandle,
} from "./SlideComposer";
import PresetsModal, { PresetLoadOptions } from "./PresetsModal";
import { PresetRecord } from "@/lib/supabasePresets";
import {
  clearLoginTimestamp,
  ensureLoginTimestamp,
  getSupabaseClient,
  isSessionExpired,
  isSupabaseConfigured,
} from "@/lib/supabaseClient";

type CropMode = "auto" | "panel" | "bars-only" | "manual";
type OutputFormat = "png" | "jpeg" | "webp";

interface CropBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface ProcessedItem {
  id: string;
  file: File;
  originalUrl: string;
  processedUrl: string | null;
  crop: CropBox | null;
  originalWidth: number;
  originalHeight: number;
  outputWidth: number;
  outputHeight: number;
  confidence: "high" | "medium" | "fallback" | null;
  mode: CropMode;
  status: "processing" | "done" | "error";
  error?: string;
  sizeBytes?: number;
}

type DragEdge = "top" | "bottom" | "left" | "right" | null;

async function runWithConcurrency(
  tasks: Array<() => Promise<void>>,
  limit = 3
): Promise<void> {
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (idx < tasks.length) {
      const current = idx++;
      await tasks[current]();
    }
  });
  await Promise.all(workers);
}

function formatBytes(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const MAX_UPLOAD_BYTES = 3.5 * 1024 * 1024;

async function compressFileForUpload(file: File): Promise<File> {
  if (file.size <= MAX_UPLOAD_BYTES) return file;
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = objectUrl;
    });
    const maxDim = 3600;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, w, h);

    for (const q of [0.92, 0.85, 0.75]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", q)
      );
      if (blob && (blob.size <= MAX_UPLOAD_BYTES || q === 0.75)) {
        const baseName = file.name.replace(/\.[^.]+$/, "") || "screenshot";
        return new File([blob], `${baseName}.jpg`, { type: "image/jpeg" });
      }
    }
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export default function ScreenshotStudio() {
  const [items, setItems] = useState<ProcessedItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectedId = selectedIds[selectedIds.length - 1] ?? null;
  const setSelectedId = useCallback(
    (updater: string | null | ((prev: string | null) => string | null)) => {
      setSelectedIds((prevIds) => {
        const prevSingle = prevIds[prevIds.length - 1] ?? null;
        const next =
          typeof updater === "function" ? updater(prevSingle) : updater;
        return next ? [next] : [];
      });
    },
    []
  );
  const [format, setFormat] = useState<OutputFormat>("png");
  const [quality, setQuality] = useState<number>(95);
  const defaultMode: CropMode = "auto";
  const [viewTab, setViewTab] = useState<"overlay" | "result">("overlay");
  const [appTab, setAppTab] = useState<"crop" | "compose">("crop");
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [copiedCrop, setCopiedCrop] = useState<CropBox | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [draggedItemId, setDraggedItemId] = useState<string | null>(null);
  const [dragOverItemId, setDragOverItemId] = useState<string | null>(null);
  const router = useRouter();
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!profileOpen) return;
    const onDown = (e: PointerEvent) => {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(e.target as Node)
      ) {
        setProfileOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProfileOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [profileOpen]);
  const [authChecked, setAuthChecked] = useState(false);
  const accessTokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      Promise.resolve().then(() => setAuthChecked(true));
      return;
    }
    const supabase = getSupabaseClient();

    const enforceMaxSession = async () => {
      if (isSessionExpired()) {
        clearLoginTimestamp();
        await supabase.auth.signOut();
        router.replace("/login");
        return true;
      }
      return false;
    };

    supabase.auth.getSession().then(async ({ data }) => {
      if (!data.session) {
        clearLoginTimestamp();
        router.replace("/login");
        return;
      }
      if (await enforceMaxSession()) return;
      ensureLoginTimestamp();
      accessTokenRef.current = data.session.access_token;
      setUserEmail(data.session.user?.email ?? null);
      setAuthChecked(true);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        clearLoginTimestamp();
        accessTokenRef.current = null;
        setUserEmail(null);
        setAuthChecked(false);
        router.replace("/login");
        return;
      }
      ensureLoginTimestamp();
      accessTokenRef.current = session.access_token;
      setUserEmail(session.user?.email ?? null);
      setAuthChecked(true);
    });

    const intervalId = setInterval(() => {
      void enforceMaxSession();
    }, 60_000);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void enforceMaxSession();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      subscription.unsubscribe();
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [router]);

  const composerRef = useRef<SlideComposerHandle>(null);
  const [cropAspectLock, setCropAspectLock] = useState<
    "free" | "4:5" | "1:1" | "16:9"
  >("free");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const overlayImgRef = useRef<HTMLImageElement>(null);
  const dragEdgeRef = useRef<DragEdge>(null);
  const trimDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const itemsRef = useRef<ProcessedItem[]>([]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const selectedItem = items.find((item) => item.id === selectedId) ?? items[0] ?? null;

  const processItemOnServer = useCallback(
    async (
      id: string,
      file: File,
      mode: CropMode,
      fmt: OutputFormat,
      qual: number,
      manualCrop?: CropBox
    ) => {
      setItems((prev) =>
        prev.map((it) =>
          it.id === id ? { ...it, status: "processing", mode, error: undefined } : it
        )
      );

      try {
        let uploadFile = file;
        if (uploadFile.size === 0) {
          const existing = itemsRef.current.find((it) => it.id === id);
          if (existing?.originalUrl) {
            const imgRes = await fetch(existing.originalUrl);
            const blob = await imgRes.blob();
            uploadFile = new File([blob], file.name || "screenshot.png", {
              type: blob.type || "image/png",
            });
          }
        }
        uploadFile = await compressFileForUpload(uploadFile);

        const fd = new FormData();
        fd.append("file", uploadFile);
        fd.append("mode", mode);
        fd.append("format", fmt);
        fd.append("quality", String(qual));
        if (mode === "manual" && manualCrop) {
          fd.append("crop", JSON.stringify(manualCrop));
        }

        const res = await fetch("/api/process", {
          method: "POST",
          headers: accessTokenRef.current
            ? { Authorization: `Bearer ${accessTokenRef.current}` }
            : undefined,
          body: fd,
        });

        const rawText = await res.text();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let data: any = {};
        try {
          data = rawText ? JSON.parse(rawText) : {};
        } catch {
          throw new Error(
            res.status === 413
              ? "Image is too large for server upload (over 4.5 MB)."
              : rawText || `Server error (${res.status})`
          );
        }
        if (!res.ok) {
          throw new Error(data.error || `Processing failed (${res.status})`);
        }

        setItems((prev) =>
          prev.map((it) =>
            it.id === id
              ? {
                  ...it,
                  processedUrl: data.dataUrl,
                  crop: data.crop,
                  originalWidth: data.originalWidth,
                  originalHeight: data.originalHeight,
                  outputWidth: data.outputWidth,
                  outputHeight: data.outputHeight,
                  confidence: data.confidence,
                  sizeBytes: data.sizeBytes,
                  status: "done",
                }
              : it
          )
        );
      } catch (err) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === id
              ? {
                  ...it,
                  status: "error",
                  error: err instanceof Error ? err.message : "Unknown error",
                }
              : it
          )
        );
      }
    },
    []
  );

  const addFiles = useCallback(
    (fileList: FileList | File[]) => {
      const files = Array.from(fileList).filter((f) =>
        f.type.startsWith("image/")
      );
      if (files.length === 0) return;

      const newItems: ProcessedItem[] = files.map((file) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        originalUrl: URL.createObjectURL(file),
        processedUrl: null,
        crop: null,
        originalWidth: 0,
        originalHeight: 0,
        outputWidth: 0,
        outputHeight: 0,
        confidence: null,
        mode: defaultMode,
        status: "processing",
      }));

      setItems((prev) => [...prev, ...newItems]);
      setSelectedId((prev) => prev ?? newItems[0].id);

      void runWithConcurrency(
        newItems.map(
          (item) => () =>
            processItemOnServer(item.id, item.file, defaultMode, format, quality)
        ),
        3
      );
    },
    [defaultMode, format, processItemOnServer, quality, setSelectedId]
  );

  // Support Ctrl+V paste of screenshots
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const clipboardFiles = e.clipboardData?.files;
      if (clipboardFiles && clipboardFiles.length > 0) {
        addFiles(clipboardFiles);
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [addFiles]);

  // Fullscreen keyboard navigation (Esc, Left, Right)
  useEffect(() => {
    if (!isFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsFullscreen(false);
      } else if (e.key === "ArrowLeft" && items.length > 1) {
        const idx = items.findIndex((i) => i.id === selectedItem?.id);
        const prevIdx = (idx - 1 + items.length) % items.length;
        setSelectedId(items[prevIdx].id);
      } else if (e.key === "ArrowRight" && items.length > 1) {
        const idx = items.findIndex((i) => i.id === selectedItem?.id);
        const nextIdx = (idx + 1) % items.length;
        setSelectedId(items[nextIdx].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen, items, selectedItem?.id, setSelectedId]);

  const handleModeChange = (mode: CropMode) => {
    if (!selectedItem) return;
    if (mode === "manual") {
      setItems((prev) =>
        prev.map((it) => (it.id === selectedItem.id ? { ...it, mode: "manual" } : it))
      );
      return;
    }
    void processItemOnServer(
      selectedItem.id,
      selectedItem.file,
      mode,
      format,
      quality
    );
  };

  const updateManualCrop = useCallback(
    (nextCrop: CropBox, triggerServer: boolean) => {
      if (!selectedItem) return;
      const clamped: CropBox = {
        left: Math.max(0, Math.min(selectedItem.originalWidth - 10, Math.round(nextCrop.left))),
        top: Math.max(0, Math.min(selectedItem.originalHeight - 10, Math.round(nextCrop.top))),
        width: Math.max(10, Math.round(nextCrop.width)),
        height: Math.max(10, Math.round(nextCrop.height)),
      };
      clamped.width = Math.min(
        selectedItem.originalWidth - clamped.left,
        clamped.width
      );
      clamped.height = Math.min(
        selectedItem.originalHeight - clamped.top,
        clamped.height
      );

      setItems((prev) =>
        prev.map((it) =>
          it.id === selectedItem.id
            ? { ...it, mode: "manual", crop: clamped }
            : it
        )
      );

      if (triggerServer) {
        if (trimDebounceRef.current) clearTimeout(trimDebounceRef.current);
        trimDebounceRef.current = setTimeout(() => {
          void processItemOnServer(
            selectedItem.id,
            selectedItem.file,
            "manual",
            format,
            quality,
            clamped
          );
        }, 220);
      }
    },
    [format, processItemOnServer, quality, selectedItem]
  );

  // Pointer drag handling for interactive crop edges
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!dragEdgeRef.current || !overlayImgRef.current || !selectedItem?.crop) return;
      const rect = overlayImgRef.current.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const scaleX = selectedItem.originalWidth / rect.width;
      const scaleY = selectedItem.originalHeight / rect.height;
      const relX = Math.max(0, Math.min(rect.width, e.clientX - rect.left)) * scaleX;
      const relY = Math.max(0, Math.min(rect.height, e.clientY - rect.top)) * scaleY;

      const cur = selectedItem.crop;
      const right = cur.left + cur.width;
      const bottom = cur.top + cur.height;

      let next = { ...cur };
      const ratioMap: Record<"4:5" | "1:1" | "16:9", number> = {
        "4:5": 4 / 5,
        "1:1": 1,
        "16:9": 16 / 9,
      };
      const lockedRatio =
        cropAspectLock !== "free" ? ratioMap[cropAspectLock] : null;

      if (dragEdgeRef.current === "top") {
        const newTop = Math.min(bottom - 20, Math.max(0, Math.round(relY)));
        const newH = bottom - newTop;
        if (lockedRatio) {
          const newW = Math.min(
            selectedItem.originalWidth,
            Math.max(20, Math.round(newH * lockedRatio))
          );
          const centerX = cur.left + cur.width / 2;
          const newLeft = Math.max(
            0,
            Math.min(
              selectedItem.originalWidth - newW,
              Math.round(centerX - newW / 2)
            )
          );
          next = { left: newLeft, top: newTop, width: newW, height: newH };
        } else {
          next = { ...cur, top: newTop, height: newH };
        }
      } else if (dragEdgeRef.current === "bottom") {
        const newBottom = Math.max(cur.top + 20, Math.min(selectedItem.originalHeight, Math.round(relY)));
        const newH = newBottom - cur.top;
        if (lockedRatio) {
          const newW = Math.min(
            selectedItem.originalWidth,
            Math.max(20, Math.round(newH * lockedRatio))
          );
          const centerX = cur.left + cur.width / 2;
          const newLeft = Math.max(
            0,
            Math.min(
              selectedItem.originalWidth - newW,
              Math.round(centerX - newW / 2)
            )
          );
          next = { ...cur, left: newLeft, width: newW, height: newH };
        } else {
          next = { ...cur, height: newH };
        }
      } else if (dragEdgeRef.current === "left") {
        const newLeft = Math.min(right - 20, Math.max(0, Math.round(relX)));
        const newW = right - newLeft;
        if (lockedRatio) {
          const newH = Math.min(
            selectedItem.originalHeight,
            Math.max(20, Math.round(newW / lockedRatio))
          );
          const centerY = cur.top + cur.height / 2;
          const newTop = Math.max(
            0,
            Math.min(
              selectedItem.originalHeight - newH,
              Math.round(centerY - newH / 2)
            )
          );
          next = { left: newLeft, top: newTop, width: newW, height: newH };
        } else {
          next = { ...cur, left: newLeft, width: newW };
        }
      } else if (dragEdgeRef.current === "right") {
        const newRight = Math.max(cur.left + 20, Math.min(selectedItem.originalWidth, Math.round(relX)));
        const newW = newRight - cur.left;
        if (lockedRatio) {
          const newH = Math.min(
            selectedItem.originalHeight,
            Math.max(20, Math.round(newW / lockedRatio))
          );
          const centerY = cur.top + cur.height / 2;
          const newTop = Math.max(
            0,
            Math.min(
              selectedItem.originalHeight - newH,
              Math.round(centerY - newH / 2)
            )
          );
          next = { ...cur, top: newTop, width: newW, height: newH };
        } else {
          next = { ...cur, width: newW };
        }
      }

      updateManualCrop(next, false);
    };

    const handlePointerUp = () => {
      if (!dragEdgeRef.current) return;
      dragEdgeRef.current = null;
      if (selectedItem?.crop) {
        void processItemOnServer(
          selectedItem.id,
          selectedItem.file,
          "manual",
          format,
          quality,
          selectedItem.crop
        );
      }
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [cropAspectLock, format, processItemOnServer, quality, selectedItem, updateManualCrop]);

  const handleReprocessAll = (newFmt = format, newQual = quality) => {
    void runWithConcurrency(
      items.map(
        (it) => () =>
          processItemOnServer(
            it.id,
            it.file,
            it.mode,
            newFmt,
            newQual,
            it.mode === "manual" && it.crop ? it.crop : undefined
          )
      ),
      3
    );
  };

  const downloadSingle = (item: ProcessedItem) => {
    if (!item.processedUrl) return;
    const baseName = item.file.name.replace(/\.[^.]+$/, "");
    const a = document.createElement("a");
    a.href = item.processedUrl;
    a.download = `${baseName}_clean.${format}`;
    a.click();
  };

  const downloadAllZip = async () => {
    const ready = items.filter((it) => it.processedUrl);
    if (ready.length === 0) return;

    setIsZipping(true);
    try {
      const zip = new JSZip();
      for (const it of ready) {
        if (!it.processedUrl) continue;
        const base64 = it.processedUrl.split(",")[1];
        const baseName = it.file.name.replace(/\.[^.]+$/, "");
        zip.file(`${baseName}_clean.${format}`, base64, { base64: true });
      }
      const blob = await zip.generateAsync({ type: "blob" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `pev_clean_${Date.now()}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsZipping(false);
    }
  };

  const removeItem = (id: string) => {
    setItems((prev) => {
      const target = prev.find((it) => it.id === id);
      if (target) URL.revokeObjectURL(target.originalUrl);
      const next = prev.filter((it) => it.id !== id);
      if (selectedId === id) {
        setSelectedId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const clearAll = () => {
    items.forEach((it) => URL.revokeObjectURL(it.originalUrl));
    setItems([]);
    setSelectedId(null);
  };

  const sendCroppedToComposer = () => {
    const ready: ComposerInputImage[] = items
      .filter((it) => it.processedUrl)
      .map((it) => ({
        id: `${it.id}-${it.outputWidth}x${it.outputHeight}`,
        name: it.file.name,
        dataUrl: it.processedUrl!,
        width: it.outputWidth,
        height: it.outputHeight,
      }));
    if (ready.length > 0) {
      composerRef.current?.loadCroppedImages(ready);
    }
    setAppTab("compose");
  };

  const copySelectedCropSize = () => {
    if (!selectedItem?.crop) return;
    setCopiedCrop(selectedItem.crop);
    composerRef.current?.setCopiedSize({
      width: selectedItem.crop.width,
      height: selectedItem.crop.height,
    });
  };

  const pasteCropToSelected = () => {
    if (!copiedCrop || !selectedItem) return;
    updateManualCrop(copiedCrop, true);
  };

  const pasteCropToAll = () => {
    if (!copiedCrop) return;
    items.forEach((it) => {
      const left = Math.max(0, Math.min(it.originalWidth - 10, copiedCrop.left));
      const top = Math.max(0, Math.min(it.originalHeight - 10, copiedCrop.top));
      const width = Math.min(it.originalWidth - left, copiedCrop.width);
      const height = Math.min(it.originalHeight - top, copiedCrop.height);
      const clamped = { left, top, width: Math.max(10, width), height: Math.max(10, height) };
      void processItemOnServer(it.id, it.file, "manual", format, quality, clamped);
    });
  };

  const cropPct =
    selectedItem?.crop && selectedItem.originalWidth > 0
      ? {
          left: (selectedItem.crop.left / selectedItem.originalWidth) * 100,
          top: (selectedItem.crop.top / selectedItem.originalHeight) * 100,
          width: (selectedItem.crop.width / selectedItem.originalWidth) * 100,
          height: (selectedItem.crop.height / selectedItem.originalHeight) * 100,
        }
      : null;

  const bottomTrimPx =
    selectedItem?.crop && selectedItem.originalHeight > 0
      ? selectedItem.originalHeight - (selectedItem.crop.top + selectedItem.crop.height)
      : 0;
  const rightTrimPx =
    selectedItem?.crop && selectedItem.originalWidth > 0
      ? selectedItem.originalWidth - (selectedItem.crop.left + selectedItem.crop.width)
      : 0;

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#0c0d10] text-zinc-100 flex flex-col items-center justify-center gap-4">
        <img
          src="/logo.png"
          alt="Photo Editing Vibes"
          className="w-16 h-16 rounded-full object-cover ring-2 ring-amber-400/50 shadow-xl"
        />
        <div className="flex items-center gap-2 text-sm text-zinc-300">
          <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
          <span>Checking session...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen lg:h-screen bg-[#0c0d10] text-zinc-100 flex flex-col lg:overflow-hidden">
      {/* Top Navbar */}
      <header className="border-b border-zinc-800/80 bg-[#111318]/90 backdrop-blur shrink-0 z-30">
        <div className="max-w-[1600px] mx-auto px-4 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src="/logo.png"
              alt="Photo Editing Vibes"
              className="w-9 h-9 rounded-full object-cover ring-1 ring-amber-400/50 shadow-lg"
            />
            <div>
              <h1 className="text-base font-semibold tracking-tight text-white">
                Photo Editing Vibes
              </h1>
              <p className="text-xs text-zinc-400 hidden sm:block">
                Auto-remove status bars, editor toolbars &amp; navigation bars
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 bg-zinc-900 p-1 rounded-xl border border-zinc-800">
            <button
              onClick={() => setAppTab("crop")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                appTab === "crop"
                  ? "bg-zinc-800 text-white shadow"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Crop className="w-3.5 h-3.5 text-sky-400" />
              1. Crop Screenshots
            </button>
            <button
              onClick={() => setAppTab("compose")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                appTab === "compose"
                  ? "bg-zinc-800 text-white shadow"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5 text-amber-400" />
              2. Grid &amp; Slide Composer
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => {
                const curState = composerRef.current?.exportPresetState();
                const hasComposerImgs = curState?.slides?.some((s) =>
                  s.layers.some((l) => l.type === "image")
                );
                if (!hasComposerImgs) {
                  const ready: ComposerInputImage[] = items
                    .filter((it) => it.processedUrl)
                    .map((it) => ({
                      id: `${it.id}-${it.outputWidth}x${it.outputHeight}`,
                      name: it.file.name,
                      dataUrl: it.processedUrl!,
                      width: it.outputWidth,
                      height: it.outputHeight,
                    }));
                  if (ready.length > 0) {
                    composerRef.current?.loadCroppedImages(ready);
                  }
                }
                setPresetsOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-200 transition cursor-pointer"
              title="Save or load Presets"
            >
              <Cloud className="w-3.5 h-3.5 text-sky-400" />
              Presets
            </button>
            {userEmail ? (
              <div ref={profileMenuRef} className="relative">
                <button
                  onClick={() => setProfileOpen((v) => !v)}
                  className="w-8 h-8 rounded-full bg-gradient-to-br from-sky-500/25 to-emerald-500/25 hover:from-sky-500/35 hover:to-emerald-500/35 border border-sky-500/40 text-sky-200 text-xs font-semibold flex items-center justify-center transition cursor-pointer"
                  title={`Account: ${userEmail}`}
                  aria-label="Account profile"
                >
                  {userEmail.charAt(0).toUpperCase()}
                </button>
                {profileOpen && (
                  <div className="absolute right-0 mt-2 w-64 rounded-xl bg-[#12141a] border border-zinc-800 shadow-2xl p-3 z-50 flex flex-col gap-2.5">
                    <div className="flex items-center gap-2.5 pb-2.5 border-b border-zinc-800">
                      <div className="w-8 h-8 rounded-full bg-gradient-to-br from-sky-500/25 to-emerald-500/25 border border-sky-500/40 text-sky-200 text-xs font-semibold flex items-center justify-center shrink-0">
                        {userEmail.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                          Signed in as
                        </div>
                        <div
                          className="text-xs font-medium text-zinc-200 truncate"
                          title={userEmail}
                        >
                          {userEmail}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        setProfileOpen(false);
                        if (isSupabaseConfigured()) {
                          void getSupabaseClient().auth.signOut();
                        }
                      }}
                      className="w-full py-1.5 px-2.5 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-red-500/15 border border-zinc-800 hover:border-red-500/40 text-zinc-200 hover:text-red-300 flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <Link
                href="/login"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 transition"
              >
                <LogIn className="w-3.5 h-3.5 text-sky-400" />
                Sign In
              </Link>
            )}
            {appTab === "crop" && items.length > 0 && (
              <>
                <button
                  onClick={sendCroppedToComposer}
                  disabled={items.every((i) => !i.processedUrl)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-zinc-950 transition cursor-pointer"
                >
                  Compose Grid
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  Add More
                </button>
                {items.length > 1 && (
                  <button
                    onClick={downloadAllZip}
                    disabled={isZipping || items.every((i) => !i.processedUrl)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-zinc-950 transition cursor-pointer"
                  >
                    {isZipping ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FolderArchive className="w-3.5 h-3.5" />
                    )}
                    Download All ({items.filter((i) => i.processedUrl).length})
                  </button>
                )}
                <button
                  onClick={clearAll}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-400 hover:text-red-400 hover:bg-zinc-800/80 transition cursor-pointer"
                  title="Clear all"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = "";
        }}
      />

      <main className="flex-1 min-h-0 max-w-[1600px] w-full mx-auto px-4 py-3 flex flex-col gap-3">
        <div className={appTab === "compose" ? "flex-1 min-h-0 flex flex-col" : "hidden"}>
          <SlideComposer ref={composerRef} />
        </div>
        <div className={appTab === "crop" ? "flex-1 min-h-0 flex flex-col gap-3" : "hidden"}>
        {/* Empty / Upload Dropzone */}
        {items.length === 0 ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingOver(true);
            }}
            onDragLeave={() => setIsDraggingOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingOver(false);
              if (e.dataTransfer.files) addFiles(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`flex-1 min-h-[460px] rounded-2xl border-2 border-dashed transition flex flex-col items-center justify-center p-8 text-center cursor-pointer ${
              isDraggingOver
                ? "border-sky-400 bg-sky-500/10"
                : "border-zinc-800 bg-[#12141a] hover:border-zinc-700 hover:bg-[#151821]"
            }`}
          >
            <img
              src="/logo.png"
              alt="Photo Editing Vibes"
              className="w-20 h-20 rounded-full object-cover mb-5 ring-2 ring-amber-400/40 shadow-xl"
            />
            <h2 className="text-xl font-semibold text-white mb-2">
              Upload Mobile Screenshots
            </h2>
            <p className="text-sm text-zinc-400 max-w-md mb-6">
              Drag &amp; drop one or multiple screenshots here, click to browse, or press{" "}
              <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-zinc-300 text-xs">
                Ctrl + V
              </kbd>{" "}
              to paste.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-zinc-400">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-zinc-900 border border-zinc-800">
                <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                Auto-strips notification &amp; nav bars
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-zinc-900 border border-zinc-800">
                <Crop className="w-3.5 h-3.5 text-emerald-400" />
                Removes editor UI toolbars
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-zinc-900 border border-zinc-800">
                <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
                Interactive edge fine-tuning
              </span>
            </div>
          </div>
        ) : (
          selectedItem && (
            <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-4">
              {/* Left Vertical Batch Queue Sidebar */}
              {items.length > 1 && (
                <aside className="w-full lg:w-44 shrink-0 bg-[#12141a] border border-zinc-800/90 rounded-2xl p-2 flex lg:flex-col gap-2 overflow-x-auto lg:overflow-x-hidden lg:overflow-y-auto">
                  <div className="hidden lg:flex items-center justify-between px-1.5 py-1 text-[11px] font-medium text-zinc-400 shrink-0">
                    <span>Screenshots</span>
                    <span className="text-zinc-500">
                      {selectedIds.length > 1
                        ? `${selectedIds.length} sel / ${items.length}`
                        : items.length}
                    </span>
                  </div>
                  {items.map((item, idx) => {
                    const isSelected =
                      selectedIds.includes(item.id) ||
                      (selectedIds.length === 0 && item.id === selectedItem?.id);
                    const draggingGroup =
                      draggedItemId !== null &&
                      (selectedIds.includes(draggedItemId)
                        ? selectedIds.includes(item.id)
                        : draggedItemId === item.id);
                    const isDragTarget =
                      dragOverItemId === item.id && !draggingGroup;
                    return (
                      <div
                        key={item.id}
                        draggable
                        onDragStart={(e) => {
                          setDraggedItemId(item.id);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", item.id);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                          if (dragOverItemId !== item.id) {
                            setDragOverItemId(item.id);
                          }
                        }}
                        onDragLeave={() => {
                          if (dragOverItemId === item.id) {
                            setDragOverItemId(null);
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const fromId =
                            draggedItemId || e.dataTransfer.getData("text/plain");
                          if (fromId && fromId !== item.id) {
                            const movingIds = selectedIds.includes(fromId)
                              ? selectedIds
                              : [fromId];
                            if (!movingIds.includes(item.id)) {
                              setItems((prev) => {
                                const fromOrigIdx = prev.findIndex(
                                  (p) => p.id === fromId
                                );
                                const toOrigIdx = prev.findIndex(
                                  (p) => p.id === item.id
                                );
                                if (fromOrigIdx === -1 || toOrigIdx === -1)
                                  return prev;
                                const movingSet = new Set(movingIds);
                                const movedItems = prev.filter((p) =>
                                  movingSet.has(p.id)
                                );
                                const remaining = prev.filter(
                                  (p) => !movingSet.has(p.id)
                                );
                                const dropIdx = remaining.findIndex(
                                  (p) => p.id === item.id
                                );
                                if (dropIdx === -1) return prev;
                                const insertAt =
                                  fromOrigIdx < toOrigIdx
                                    ? dropIdx + 1
                                    : dropIdx;
                                remaining.splice(insertAt, 0, ...movedItems);
                                return remaining;
                              });
                            }
                          }
                          setDraggedItemId(null);
                          setDragOverItemId(null);
                        }}
                        onDragEnd={() => {
                          setDraggedItemId(null);
                          setDragOverItemId(null);
                        }}
                        onClick={(e) => {
                          if (e.ctrlKey || e.metaKey || e.shiftKey) {
                            setSelectedIds((prev) => {
                              const base =
                                prev.length > 0
                                  ? prev
                                  : selectedItem
                                    ? [selectedItem.id]
                                    : [];
                              if (base.includes(item.id)) {
                                return base.length > 1
                                  ? base.filter((id) => id !== item.id)
                                  : base;
                              }
                              return [...base, item.id];
                            });
                          } else {
                            setSelectedId(item.id);
                          }
                        }}
                        className={`group relative shrink-0 w-24 lg:w-full h-24 rounded-xl overflow-hidden border transition cursor-grab active:cursor-grabbing ${
                          draggingGroup
                            ? "opacity-45 scale-95 border-zinc-600"
                            : isDragTarget
                              ? "border-amber-400 ring-2 ring-amber-400/60 scale-[0.98]"
                              : isSelected
                                ? "border-sky-500 ring-2 ring-sky-500/30"
                                : "border-zinc-800 hover:border-zinc-700"
                        }`}
                        title="Ctrl+Click to select multiple · Drag to reorder"
                      >
                        <img
                          src={item.processedUrl ?? item.originalUrl}
                          alt={item.file.name}
                          className="w-full h-full object-cover pointer-events-none"
                        />
                        <div className="absolute top-1 left-1 w-5 h-5 rounded bg-black/60 text-zinc-300 opacity-0 group-hover:opacity-100 flex items-center justify-center transition pointer-events-none">
                          <GripVertical className="w-3 h-3" />
                        </div>
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-1.5 py-1 flex items-center justify-between pointer-events-none">
                          <span className="text-[10px] font-medium text-zinc-200 truncate">
                            #{idx + 1}
                          </span>
                          {item.status === "processing" ? (
                            <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
                          ) : item.status === "done" ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : (
                            <span className="text-[10px] text-red-400">Err</span>
                          )}
                        </div>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            removeItem(item.id);
                          }}
                          className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-zinc-300 hover:text-white opacity-0 group-hover:opacity-100 flex items-center justify-center text-xs transition"
                          title="Remove"
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                </aside>
              )}

              {/* Center Preview Stage */}
              <div className="flex-1 min-w-0 min-h-0 bg-[#12141a] border border-zinc-800/90 rounded-2xl overflow-hidden flex flex-col">
                {/* Stage Toolbar */}
                <div className="px-4 py-2.5 border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-3 bg-[#151821] shrink-0">
                    <div className="flex items-center gap-1 bg-zinc-900 p-1 rounded-lg border border-zinc-800">
                      <button
                        onClick={() => setViewTab("overlay")}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition cursor-pointer ${
                          viewTab === "overlay"
                            ? "bg-zinc-800 text-white shadow"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <Crop className="w-3.5 h-3.5" />
                        Crop Overlay
                      </button>
                      <button
                        onClick={() => setViewTab("result")}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition cursor-pointer ${
                          viewTab === "result"
                            ? "bg-zinc-800 text-white shadow"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Clean Output
                      </button>
                    </div>

                    <div className="flex items-center gap-2.5 flex-wrap text-xs text-zinc-400">
                      <div className="inline-flex items-center gap-0.5 bg-zinc-900 border border-zinc-800 rounded-lg p-0.5">
                        {(["free", "4:5", "1:1", "16:9"] as const).map((ratioKey) => (
                          <button
                            key={ratioKey}
                            onClick={() => {
                              setCropAspectLock(ratioKey);
                              if (
                                ratioKey !== "free" &&
                                selectedItem.crop &&
                                selectedItem.originalWidth > 0
                              ) {
                                const rMap = { "4:5": 4 / 5, "1:1": 1, "16:9": 16 / 9 };
                                const r = rMap[ratioKey];
                                const cur = selectedItem.crop;
                                let w = cur.width;
                                let h = Math.round(w / r);
                                if (h > selectedItem.originalHeight) {
                                  h = selectedItem.originalHeight;
                                  w = Math.round(h * r);
                                }
                                if (w > selectedItem.originalWidth) {
                                  w = selectedItem.originalWidth;
                                  h = Math.round(w / r);
                                }
                                const cx = cur.left + cur.width / 2;
                                const cy = cur.top + cur.height / 2;
                                const left = Math.max(
                                  0,
                                  Math.min(selectedItem.originalWidth - w, Math.round(cx - w / 2))
                                );
                                const top = Math.max(
                                  0,
                                  Math.min(selectedItem.originalHeight - h, Math.round(cy - h / 2))
                                );
                                updateManualCrop({ left, top, width: w, height: h }, true);
                              }
                            }}
                            className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition cursor-pointer ${
                              cropAspectLock === ratioKey
                                ? "bg-sky-500/20 text-sky-300 border border-sky-500/40"
                                : "text-zinc-400 hover:text-zinc-200 border border-transparent"
                            }`}
                            title={`Crop aspect lock: ${ratioKey === "free" ? "Freeform" : ratioKey}`}
                          >
                            {ratioKey === "free" ? "Free" : ratioKey}
                          </button>
                        ))}
                      </div>
                      {selectedItem.originalWidth > 0 && (
                        <span>
                          Original:{" "}
                          <strong className="text-zinc-200">
                            {selectedItem.originalWidth}×{selectedItem.originalHeight}
                          </strong>
                        </span>
                      )}
                      {selectedItem.outputWidth > 0 && (
                        <span>
                          Clean:{" "}
                          <strong className="text-sky-400">
                            {selectedItem.outputWidth}×{selectedItem.outputHeight}
                          </strong>
                        </span>
                      )}
                      <button
                        onClick={() => setIsFullscreen(true)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium transition cursor-pointer"
                        title="Fullscreen Preview"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        Fullscreen
                      </button>
                    </div>
                  </div>

                  {/* Image Canvas */}
                  <div className="flex-1 min-h-0 p-4 flex items-center justify-center bg-[#0a0b0e] relative overflow-hidden select-none">
                    {selectedItem.status === "error" ? (
                      <div className="text-center text-red-400 text-sm">
                        {selectedItem.error || "Failed to process image."}
                      </div>
                    ) : viewTab === "overlay" ? (
                      <div className="relative inline-block max-h-[calc(100vh-12rem)]">
                        <img
                          ref={overlayImgRef}
                          src={selectedItem.originalUrl}
                          alt="Original screenshot"
                          className="max-h-[calc(100vh-12rem)] w-auto block rounded shadow-2xl pointer-events-none"
                        />

                        {/* Dimmed outer areas + Interactive Crop Box */}
                        {cropPct && (
                          <>
                            {/* Top mask */}
                            <div
                              className="absolute left-0 right-0 top-0 bg-black/65 pointer-events-none"
                              style={{ height: `${cropPct.top}%` }}
                            />
                            {/* Bottom mask */}
                            <div
                              className="absolute left-0 right-0 bottom-0 bg-black/65 pointer-events-none"
                              style={{
                                height: `${Math.max(0, 100 - cropPct.top - cropPct.height)}%`,
                              }}
                            />
                            {/* Left mask */}
                            <div
                              className="absolute left-0 bg-black/65 pointer-events-none"
                              style={{
                                top: `${cropPct.top}%`,
                                height: `${cropPct.height}%`,
                                width: `${cropPct.left}%`,
                              }}
                            />
                            {/* Right mask */}
                            <div
                              className="absolute right-0 bg-black/65 pointer-events-none"
                              style={{
                                top: `${cropPct.top}%`,
                                height: `${cropPct.height}%`,
                                width: `${Math.max(0, 100 - cropPct.left - cropPct.width)}%`,
                              }}
                            />

                            {/* Active Crop Frame */}
                            <div
                              className="absolute border-2 border-sky-400 shadow-[0_0_0_1px_rgba(0,0,0,0.4)]"
                              style={{
                                left: `${cropPct.left}%`,
                                top: `${cropPct.top}%`,
                                width: `${cropPct.width}%`,
                                height: `${cropPct.height}%`,
                              }}
                            >
                              {/* Top Drag Handle */}
                              <div
                                onPointerDown={(e) => {
                                  e.preventDefault();
                                  dragEdgeRef.current = "top";
                                }}
                                className="absolute -top-2 left-1/2 -translate-x-1/2 w-12 h-3.5 flex items-center justify-center cursor-ns-resize group"
                                title="Drag to adjust top edge"
                              >
                                <span className="w-8 h-1 rounded-full bg-sky-400 group-hover:bg-white shadow" />
                              </div>

                              {/* Bottom Drag Handle */}
                              <div
                                onPointerDown={(e) => {
                                  e.preventDefault();
                                  dragEdgeRef.current = "bottom";
                                }}
                                className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-12 h-3.5 flex items-center justify-center cursor-ns-resize group"
                                title="Drag to adjust bottom edge"
                              >
                                <span className="w-8 h-1 rounded-full bg-sky-400 group-hover:bg-white shadow" />
                              </div>

                              {/* Left Drag Handle */}
                              <div
                                onPointerDown={(e) => {
                                  e.preventDefault();
                                  dragEdgeRef.current = "left";
                                }}
                                className="absolute -left-2 top-1/2 -translate-y-1/2 h-12 w-3.5 flex items-center justify-center cursor-ew-resize group"
                                title="Drag to adjust left edge"
                              >
                                <span className="h-8 w-1 rounded-full bg-sky-400 group-hover:bg-white shadow" />
                              </div>

                              {/* Right Drag Handle */}
                              <div
                                onPointerDown={(e) => {
                                  e.preventDefault();
                                  dragEdgeRef.current = "right";
                                }}
                                className="absolute -right-2 top-1/2 -translate-y-1/2 h-12 w-3.5 flex items-center justify-center cursor-ew-resize group"
                                title="Drag to adjust right edge"
                              >
                                <span className="h-8 w-1 rounded-full bg-sky-400 group-hover:bg-white shadow" />
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    ) : selectedItem.processedUrl ? (
                      <img
                        src={selectedItem.processedUrl}
                        alt="Clean cropped result"
                        className="max-h-[calc(100vh-12rem)] w-auto block rounded shadow-2xl"
                      />
                    ) : (
                      <div className="flex items-center gap-2 text-zinc-400 text-sm">
                        <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
                        Processing screenshot...
                      </div>
                    )}

                    {selectedItem.status === "processing" && viewTab === "overlay" && (
                      <div className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-zinc-900/90 border border-zinc-700 text-xs text-sky-300 flex items-center gap-1.5">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Processing...
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Control Panel */}
                <div className="w-full lg:w-80 xl:w-[340px] shrink-0 min-h-0 lg:overflow-y-auto flex flex-col gap-2 pr-0.5">
                  {/* Detection Mode */}
                  <div className="bg-[#12141a] border border-zinc-800/90 rounded-2xl p-3 flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-white">
                        Removal Mode
                      </h3>
                      {selectedItem.confidence && (
                        <span
                          className={`text-[11px] px-2 py-0.5 rounded-full border ${
                            selectedItem.confidence === "high"
                              ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                              : selectedItem.confidence === "medium"
                                ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                                : "bg-zinc-800 text-zinc-400 border-zinc-700"
                          }`}
                        >
                          {selectedItem.confidence === "high"
                            ? "Auto Detected"
                            : selectedItem.confidence === "medium"
                              ? "Trimmed"
                              : "Fallback"}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-1.5">
                      <button
                        onClick={() => handleModeChange("auto")}
                        className={`text-left px-2.5 py-2 rounded-xl border transition cursor-pointer ${
                          selectedItem.mode === "auto"
                            ? "border-sky-500 bg-sky-500/10 text-white"
                            : "border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-zinc-700"
                        }`}
                      >
                        <div className="text-xs font-semibold flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                          Smart Auto-Detect (Photo)
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-0.5 leading-tight">
                          Removes notification bar, editor toolbars, nav bar &amp; dark borders
                        </div>
                      </button>

                      <button
                        onClick={() => handleModeChange("panel")}
                        className={`text-left px-2.5 py-2 rounded-xl border transition cursor-pointer ${
                          selectedItem.mode === "panel"
                            ? "border-sky-500 bg-sky-500/10 text-white"
                            : "border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-zinc-700"
                        }`}
                      >
                        <div className="text-xs font-semibold flex items-center gap-1.5">
                          <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
                          Editor Panel (Sliders)
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-0.5 leading-tight">
                          Crops only the Hue/Saturation/Exposure adjustment panel
                        </div>
                      </button>

                      <button
                        onClick={() => handleModeChange("bars-only")}
                        className={`text-left px-2.5 py-2 rounded-xl border transition cursor-pointer ${
                          selectedItem.mode === "bars-only"
                            ? "border-sky-500 bg-sky-500/10 text-white"
                            : "border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-zinc-700"
                        }`}
                      >
                        <div className="text-xs font-semibold">
                          System Bars Only
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-0.5 leading-tight">
                          Strips only top notification bar &amp; bottom system navigation bar
                        </div>
                      </button>
                    </div>
                  </div>

                  {/* Fine-Tune Edges */}
                  {selectedItem.crop && selectedItem.originalHeight > 0 && (
                    <div className="bg-[#12141a] border border-zinc-800/90 rounded-2xl p-3 flex flex-col gap-2">
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-semibold text-white">
                          Fine-Tune Trim (px)
                        </h3>
                        <button
                          onClick={() => handleModeChange("auto")}
                          className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reset Auto
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-zinc-400">
                            Top Removed (px)
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={selectedItem.originalHeight - 20}
                            value={selectedItem.crop.top}
                            onChange={(e) => {
                              const newTop = Number(e.target.value) || 0;
                              const curBottom =
                                selectedItem.crop!.top + selectedItem.crop!.height;
                              updateManualCrop(
                                {
                                  ...selectedItem.crop!,
                                  top: newTop,
                                  height: Math.max(20, curBottom - newTop),
                                },
                                true
                              );
                            }}
                            className="bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-sky-500"
                          />
                        </label>

                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-zinc-400">
                            Bottom Removed (px)
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={selectedItem.originalHeight - 20}
                            value={bottomTrimPx}
                            onChange={(e) => {
                              const trimB = Math.max(0, Number(e.target.value) || 0);
                              const newHeight = Math.max(
                                20,
                                selectedItem.originalHeight -
                                  selectedItem.crop!.top -
                                  trimB
                              );
                              updateManualCrop(
                                { ...selectedItem.crop!, height: newHeight },
                                true
                              );
                            }}
                            className="bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-sky-500"
                          />
                        </label>

                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-zinc-400">
                            Left Removed (px)
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={selectedItem.originalWidth - 20}
                            value={selectedItem.crop.left}
                            onChange={(e) => {
                              const newLeft = Number(e.target.value) || 0;
                              const curRight =
                                selectedItem.crop!.left + selectedItem.crop!.width;
                              updateManualCrop(
                                {
                                  ...selectedItem.crop!,
                                  left: newLeft,
                                  width: Math.max(20, curRight - newLeft),
                                },
                                true
                              );
                            }}
                            className="bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-sky-500"
                          />
                        </label>

                        <label className="flex flex-col gap-1">
                          <span className="text-[11px] text-zinc-400">
                            Right Removed (px)
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={selectedItem.originalWidth - 20}
                            value={rightTrimPx}
                            onChange={(e) => {
                              const trimR = Math.max(0, Number(e.target.value) || 0);
                              const newWidth = Math.max(
                                20,
                                selectedItem.originalWidth -
                                  selectedItem.crop!.left -
                                  trimR
                              );
                              updateManualCrop(
                                { ...selectedItem.crop!, width: newWidth },
                                true
                              );
                            }}
                            className="bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-sky-500"
                          />
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-zinc-800">
                        <button
                          onClick={copySelectedCropSize}
                          className="py-1.5 px-2 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
                          title="Copy crop box & size (also available in Slide Composer)"
                        >
                          <Copy className="w-3.5 h-3.5 text-sky-400" />
                          Copy Size
                        </button>
                        <button
                          onClick={pasteCropToSelected}
                          disabled={!copiedCrop}
                          className="py-1.5 px-2 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-zinc-800 text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <ClipboardPaste className="w-3.5 h-3.5 text-emerald-400" />
                          Paste Crop
                        </button>
                      </div>
                      {copiedCrop && items.length > 1 && (
                        <button
                          onClick={pasteCropToAll}
                          className="w-full py-1.5 px-2 rounded-lg text-xs bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-medium cursor-pointer"
                        >
                          Apply Copied Crop to All ({items.length})
                        </button>
                      )}
                      <p className="text-[11px] text-zinc-500 hidden xl:block">
                        Tip: Drag the blue handles directly on the Crop Overlay preview.
                      </p>
                    </div>
                  )}

                  {/* Export Settings */}
                  <div className="bg-[#12141a] border border-zinc-800/90 rounded-2xl p-3 flex flex-col gap-2">
                    <h3 className="text-sm font-semibold text-white">
                      Export Format
                    </h3>

                    <div className="grid grid-cols-3 gap-2">
                      {(["png", "jpeg", "webp"] as OutputFormat[]).map((fmt) => (
                        <button
                          key={fmt}
                          onClick={() => {
                            setFormat(fmt);
                            handleReprocessAll(fmt, quality);
                          }}
                          className={`py-1.5 rounded-lg text-xs font-medium uppercase border transition cursor-pointer ${
                            format === fmt
                              ? "border-sky-500 bg-sky-500/15 text-sky-300"
                              : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>

                    {format !== "png" && (
                      <div className="flex flex-col gap-1">
                        <div className="flex justify-between text-xs text-zinc-400">
                          <span>Quality</span>
                          <span className="text-zinc-200">{quality}%</span>
                        </div>
                        <input
                          type="range"
                          min={50}
                          max={100}
                          value={quality}
                          onChange={(e) => setQuality(Number(e.target.value))}
                          onMouseUp={() => handleReprocessAll(format, quality)}
                          onTouchEnd={() => handleReprocessAll(format, quality)}
                          className="accent-sky-500"
                        />
                      </div>
                    )}

                    <button
                      onClick={() => downloadSingle(selectedItem)}
                      disabled={
                        !selectedItem.processedUrl ||
                        selectedItem.status === "processing"
                      }
                      className="mt-0.5 w-full py-2 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition shadow-lg shadow-sky-500/20 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      Download Clean Photo
                      {selectedItem.sizeBytes
                        ? ` (${formatBytes(selectedItem.sizeBytes)})`
                        : ""}
                    </button>
                  </div>
                </div>
              </div>
            )
          )}
        </div>
      </main>

      {/* Fullscreen Preview Modal (Crop Section) */}
      {isFullscreen && selectedItem && (
        <div
          onClick={() => setIsFullscreen(false)}
          className="fixed inset-0 z-50 bg-black/95 backdrop-blur-sm flex flex-col p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center justify-between gap-4 pb-3 border-b border-zinc-800/80 shrink-0"
          >
            <div className="flex items-center gap-2">
              <button
                onClick={() => setViewTab("overlay")}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  viewTab === "overlay"
                    ? "bg-zinc-800 text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Original + Crop
              </button>
              <button
                onClick={() => setViewTab("result")}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  viewTab === "result"
                    ? "bg-zinc-800 text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Clean Output
              </button>
              <span className="text-xs text-zinc-400 ml-2">
                {selectedItem.file.name} ({selectedItem.outputWidth}×
                {selectedItem.outputHeight})
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => downloadSingle(selectedItem)}
                disabled={!selectedItem.processedUrl}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-zinc-950 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
              <button
                onClick={() => setIsFullscreen(false)}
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
            {items.length > 1 && (
              <button
                onClick={() => {
                  const idx = items.findIndex((i) => i.id === selectedItem.id);
                  const prevIdx = (idx - 1 + items.length) % items.length;
                  setSelectedId(items[prevIdx].id);
                }}
                className="absolute left-2 p-3 rounded-full bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 text-white cursor-pointer z-10"
                title="Previous (←)"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            {viewTab === "result" && selectedItem.processedUrl ? (
              <img
                src={selectedItem.processedUrl}
                alt="Fullscreen clean output"
                className="max-h-full max-w-full object-contain rounded-lg shadow-2xl"
              />
            ) : (
              <div className="relative inline-block max-h-[calc(100vh-7rem)]">
                <img
                  src={selectedItem.originalUrl}
                  alt="Fullscreen original"
                  className="max-h-[calc(100vh-7rem)] w-auto block rounded-lg shadow-2xl"
                />
                {cropPct && (
                  <div
                    className="absolute border-2 border-sky-400 pointer-events-none"
                    style={{
                      left: `${cropPct.left}%`,
                      top: `${cropPct.top}%`,
                      width: `${cropPct.width}%`,
                      height: `${cropPct.height}%`,
                    }}
                  />
                )}
              </div>
            )}

            {items.length > 1 && (
              <button
                onClick={() => {
                  const idx = items.findIndex((i) => i.id === selectedItem.id);
                  const nextIdx = (idx + 1) % items.length;
                  setSelectedId(items[nextIdx].id);
                }}
                className="absolute right-2 p-3 rounded-full bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 text-white cursor-pointer z-10"
                title="Next (→)"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
      <PresetsModal
        open={presetsOpen}
        onClose={() => setPresetsOpen(false)}
        getCropConfig={() => ({
          mode: selectedItem?.mode ?? defaultMode,
          format,
          quality,
          copiedCrop,
          cropItems: items.map((it) => ({
            id: it.id,
            name: it.file.name,
            originalUrl: it.originalUrl,
            processedUrl: it.processedUrl,
            crop: it.crop,
            originalWidth: it.originalWidth,
            originalHeight: it.originalHeight,
            outputWidth: it.outputWidth,
            outputHeight: it.outputHeight,
            mode: it.mode,
          })),
        })}
        getComposerConfig={() =>
          composerRef.current?.exportPresetState() ?? null
        }
        getThumbnail={async () =>
          (await composerRef.current?.renderThumbnail()) ?? null
        }
        onLoadPreset={(preset: PresetRecord, options: PresetLoadOptions) => {
          if (preset.crop_config) {
            const nextFmt =
              preset.crop_config.format === "jpeg" ||
              preset.crop_config.format === "webp"
                ? preset.crop_config.format
                : "png";
            setFormat(nextFmt);
            if (preset.crop_config.quality) {
              setQuality(preset.crop_config.quality);
            }
            if (preset.crop_config.copiedCrop) {
              setCopiedCrop(preset.crop_config.copiedCrop);
            }
            if (
              options.loadImages &&
              preset.crop_config.cropItems &&
              preset.crop_config.cropItems.length > 0
            ) {
              const restoredItems: ProcessedItem[] =
                preset.crop_config.cropItems.map((ci) => ({
                  id: ci.id,
                  file: new File([], ci.name),
                  originalUrl: ci.originalUrl || ci.processedUrl || "",
                  processedUrl: ci.processedUrl,
                  crop: ci.crop,
                  originalWidth: ci.originalWidth,
                  originalHeight: ci.originalHeight,
                  outputWidth: ci.outputWidth,
                  outputHeight: ci.outputHeight,
                  confidence: "high",
                  mode: (ci.mode as CropMode) || "auto",
                  status: "done",
                }));
              setItems(restoredItems);
              setSelectedId(restoredItems[0]?.id ?? null);
            }
          }
          if (preset.composer_config) {
            composerRef.current?.applyPresetState(
              preset.composer_config,
              options
            );
            setAppTab("compose");
          }
        }}
      />
    </div>
  );
}
