import { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient, isSupabaseConfigured } from "./supabaseClient";

export { isSupabaseConfigured };

export interface SavedCropItem {
  id: string;
  name: string;
  originalUrl: string;
  processedUrl: string | null;
  crop: {
    left: number;
    top: number;
    width: number;
    height: number;
  } | null;
  originalWidth: number;
  originalHeight: number;
  outputWidth: number;
  outputHeight: number;
  mode: string;
}

export interface SavedCropConfig {
  mode: string;
  format: string;
  quality: number;
  copiedCrop?: {
    left: number;
    top: number;
    width: number;
    height: number;
  } | null;
  cropItems?: SavedCropItem[];
}

export interface SavedComposerSlide {
  id: string;
  layers: Array<Record<string, unknown>>;
  bgColor: string;
  bgGradient?: string | null;
  bgImageSrc: string | null;
  bgBlur: number;
  bgDim: number;
}

export interface SavedComposerConfig {
  aspect: "4:5" | "1:1" | "9:16";
  gridMode: "smart" | 1 | 2 | 3;
  gridGap: number;
  gridTopOffset: number;
  globalBorderWidth: number;
  globalBorderColor: string;
  globalBorderRadius: number;
  slides: SavedComposerSlide[];
}

export interface PresetRecord {
  id: string;
  name: string;
  include_photos: boolean;
  crop_config: SavedCropConfig;
  composer_config: SavedComposerConfig;
  thumbnail_url: string | null;
  created_at: string;
}

const BUCKET_NAME = "pev-assets";

function getSupabase(): SupabaseClient {
  return getSupabaseClient();
}

async function uploadImageAsset(
  supabase: SupabaseClient,
  src: string,
  pathPrefix: string
): Promise<string> {
  if (src.startsWith("http://") || src.startsWith("https://")) {
    return src;
  }

  const res = await fetch(src);
  const blob = await res.blob();
  const ext = blob.type.includes("jpeg")
    ? "jpg"
    : blob.type.includes("webp")
      ? "webp"
      : "png";
  const filePath = `${pathPrefix}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;

  const { error } = await supabase.storage
    .from(BUCKET_NAME)
    .upload(filePath, blob, {
      contentType: blob.type || "image/png",
      upsert: false,
    });

  if (error) {
    throw new Error(`Storage upload failed: ${error.message}`);
  }

  const { data } = supabase.storage.from(BUCKET_NAME).getPublicUrl(filePath);
  return data.publicUrl;
}

export async function savePresetToCloud(params: {
  name: string;
  includePhotos: boolean;
  cropConfig: SavedCropConfig;
  composerConfig: SavedComposerConfig;
  thumbnailDataUrl?: string | null;
}): Promise<PresetRecord> {
  const supabase = getSupabase();
  const folder = `preset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  let thumbnailUrl: string | null = null;
  if (params.thumbnailDataUrl) {
    thumbnailUrl = await uploadImageAsset(
      supabase,
      params.thumbnailDataUrl,
      `${folder}/thumb`
    );
  }

  const processedSlides: SavedComposerSlide[] = await Promise.all(
    params.composerConfig.slides.map(async (slide, sIdx) => {
      if (!params.includePhotos) {
        // Template-only preset: keep text, icon, and layout/border/blur settings without photos
        const templateLayers = slide.layers.filter((l) => l.type !== "image");
        return {
          ...slide,
          bgImageSrc: null,
          layers: templateLayers,
        };
      }

      const bgImageSrc = slide.bgImageSrc
        ? await uploadImageAsset(supabase, slide.bgImageSrc, `${folder}/s${sIdx}`)
        : null;

      const layers = await Promise.all(
        slide.layers.map(async (layer) => {
          if (layer.type !== "image") return layer;
          const nextLayer = { ...layer };
          if (typeof nextLayer.src === "string") {
            nextLayer.src = await uploadImageAsset(
              supabase,
              nextLayer.src,
              `${folder}/s${sIdx}`
            );
          }
          if (typeof nextLayer.foregroundSrc === "string") {
            nextLayer.foregroundSrc = await uploadImageAsset(
              supabase,
              nextLayer.foregroundSrc,
              `${folder}/s${sIdx}`
            );
          }
          return nextLayer;
        })
      );

      return {
        ...slide,
        bgImageSrc,
        layers,
      };
    })
  );

  let uploadedCropItems: SavedCropItem[] | undefined = undefined;
  if (params.includePhotos && params.cropConfig.cropItems?.length) {
    uploadedCropItems = await Promise.all(
      params.cropConfig.cropItems.map(async (ci) => {
        const processedUrl = ci.processedUrl
          ? await uploadImageAsset(supabase, ci.processedUrl, `${folder}/crop`)
          : null;
        const originalUrl = ci.originalUrl
          ? await uploadImageAsset(supabase, ci.originalUrl, `${folder}/orig`)
          : processedUrl ?? "";
        return {
          ...ci,
          originalUrl,
          processedUrl,
        };
      })
    );
  }

  const finalCropConfig: SavedCropConfig = {
    ...params.cropConfig,
    cropItems: params.includePhotos ? uploadedCropItems : undefined,
  };

  const finalComposerConfig: SavedComposerConfig = {
    ...params.composerConfig,
    slides: processedSlides,
  };

  const { data, error } = await supabase
    .from("presets")
    .insert({
      name: params.name.trim() || "Untitled Preset",
      include_photos: params.includePhotos,
      crop_config: finalCropConfig,
      composer_config: finalComposerConfig,
      thumbnail_url: thumbnailUrl,
    })
    .select()
    .single();

  if (error) {
    throw new Error(`Database save failed: ${error.message}`);
  }

  return data as PresetRecord;
}

export async function listPresetsFromCloud(): Promise<PresetRecord[]> {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from("presets")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    throw new Error(`Failed to load presets: ${error.message}`);
  }

  return (data ?? []) as PresetRecord[];
}

export async function deletePresetFromCloud(id: string): Promise<void> {
  const supabase = getSupabase();
  const { error } = await supabase.from("presets").delete().eq("id", id);
  if (error) {
    throw new Error(`Failed to delete preset: ${error.message}`);
  }
}
