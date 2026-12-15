"use client";
/* eslint-disable @next/next/no-img-element */

import React, { useCallback, useEffect, useState } from "react";
import {
  Bookmark,
  Cloud,
  Loader2,
  Save,
  Trash2,
  X,
} from "lucide-react";
import {
  deletePresetFromCloud,
  isSupabaseConfigured,
  listPresetsFromCloud,
  PresetRecord,
  SavedComposerConfig,
  SavedCropConfig,
  savePresetToCloud,
} from "@/lib/supabasePresets";

interface PresetsModalProps {
  open: boolean;
  onClose: () => void;
  getCropConfig: () => SavedCropConfig;
  getComposerConfig: () => SavedComposerConfig | null;
  getThumbnail: () => Promise<string | null>;
  onLoadPreset: (preset: PresetRecord) => void;
}

export default function PresetsModal({
  open,
  onClose,
  getCropConfig,
  getComposerConfig,
  getThumbnail,
  onLoadPreset,
}: PresetsModalProps) {
  const [presets, setPresets] = useState<PresetRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [includePhotos, setIncludePhotos] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const configured = isSupabaseConfigured();

  const refreshPresets = useCallback(async () => {
    if (!configured) return;
    setLoading(true);
    setError(null);
    try {
      const list = await listPresetsFromCloud();
      setPresets(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load presets");
    } finally {
      setLoading(false);
    }
  }, [configured]);

  useEffect(() => {
    if (!open || !configured) return;
    let active = true;
    listPresetsFromCloud()
      .then((list) => {
        if (active) {
          setPresets(list);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load presets"
          );
        }
      });
    return () => {
      active = false;
    };
  }, [configured, open]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const composerCfg = getComposerConfig();
    if (!composerCfg) return;

    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const thumb = includePhotos ? await getThumbnail() : null;
      const saved = await savePresetToCloud({
        name: presetName || `Preset ${presets.length + 1}`,
        includePhotos,
        cropConfig: getCropConfig(),
        composerConfig: composerCfg,
        thumbnailDataUrl: thumb,
      });
      setPresets((prev) => [saved, ...prev]);
      setPresetName("");
      setSuccessMsg(
        includePhotos
          ? "Saved full project + photos to Supabase!"
          : "Saved reusable template preset to Supabase!"
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save preset");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deletePresetFromCloud(id);
      setPresets((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-[#12141a] border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between bg-[#151821]">
          <div className="flex items-center gap-2.5">
            <Cloud className="w-5 h-5 text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Cloud Presets (Supabase)
              </h2>
              <p className="text-[11px] text-zinc-400">
                Save your Crop + Grid + Slide Composer workflow &amp; photos
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex flex-col gap-5">
          {!configured ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200 flex flex-col gap-2">
              <p className="font-semibold text-amber-300">
                Supabase Setup Required (Free Tier)
              </p>
              <ol className="list-decimal list-inside space-y-1 text-zinc-300">
                <li>
                  Create a free project at{" "}
                  <span className="text-sky-400">supabase.com</span>.
                </li>
                <li>
                  Open <strong>SQL Editor</strong> and run{" "}
                  <code className="px-1.5 py-0.5 rounded bg-zinc-900 text-amber-300">
                    supabase/schema.sql
                  </code>{" "}
                  from your repo.
                </li>
                <li>
                  Add{" "}
                  <code className="px-1 py-0.5 rounded bg-zinc-900">
                    NEXT_PUBLIC_SUPABASE_URL
                  </code>{" "}
                  and{" "}
                  <code className="px-1 py-0.5 rounded bg-zinc-900">
                    NEXT_PUBLIC_SUPABASE_ANON_KEY
                  </code>{" "}
                  to <code className="px-1 py-0.5 rounded bg-zinc-900">.env.local</code>{" "}
                  (and Vercel Environment Variables).
                </li>
              </ol>
            </div>
          ) : (
            <>
              {/* Save Form */}
              <form
                onSubmit={handleSave}
                className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-4 flex flex-col gap-3"
              >
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    placeholder="Preset name (e.g. Moody Emerald Carousel)"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-zinc-950 cursor-pointer shrink-0"
                  >
                    {saving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    {saving ? "Saving..." : "Save Preset"}
                  </button>
                </div>

                <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includePhotos}
                    onChange={(e) => setIncludePhotos(e.target.checked)}
                    className="accent-sky-500"
                  />
                  <span>
                    Save with all photos &amp; cutouts (Full Project).{" "}
                    <span className="text-zinc-500">
                      Uncheck to save reusable Template only.
                    </span>
                  </span>
                </label>
              </form>

              {error && (
                <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
                  {error}
                </div>
              )}
              {successMsg && (
                <div className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2">
                  {successMsg}
                </div>
              )}

              {/* Saved Presets List */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs text-zinc-400">
                  <span className="font-medium">Saved Presets ({presets.length})</span>
                  <button
                    onClick={() => void refreshPresets()}
                    className="text-sky-400 hover:text-sky-300 cursor-pointer"
                  >
                    Refresh
                  </button>
                </div>

                {loading ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
                    <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                    Loading presets...
                  </div>
                ) : presets.length === 0 ? (
                  <div className="py-8 text-center text-xs text-zinc-500 border border-dashed border-zinc-800 rounded-xl">
                    No cloud presets saved yet.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {presets.map((p) => (
                      <div
                        key={p.id}
                        className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 flex items-center gap-3"
                      >
                        <div className="w-12 h-14 rounded-lg bg-zinc-950 border border-zinc-800 overflow-hidden shrink-0 flex items-center justify-center">
                          {p.thumbnail_url ? (
                            <img
                              src={p.thumbnail_url}
                              alt={p.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Bookmark className="w-4 h-4 text-zinc-600" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {p.name}
                          </div>
                          <div className="text-[10px] text-zinc-400 mt-0.5 flex items-center gap-1.5">
                            <span
                              className={`px-1.5 py-0.5 rounded ${
                                p.include_photos
                                  ? "bg-sky-500/15 text-sky-300"
                                  : "bg-amber-400/15 text-amber-300"
                              }`}
                            >
                              {p.include_photos ? "Full Project" : "Template"}
                            </span>
                            <span>
                              {p.composer_config?.slides?.length ?? 1} slide(s)
                            </span>
                          </div>
                          <div className="flex items-center gap-2 mt-2">
                            <button
                              onClick={() => {
                                onLoadPreset(p);
                                onClose();
                              }}
                              className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-sky-500 hover:bg-sky-400 text-zinc-950 cursor-pointer"
                            >
                              Load
                            </button>
                            <button
                              onClick={() => void handleDelete(p.id)}
                              className="p-1 rounded-md text-zinc-400 hover:text-red-400 cursor-pointer"
                              title="Delete preset"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
