export type BuiltinFontKey =
  | "display"
  | "anton"
  | "bebas"
  | "oswald"
  | "syne"
  | "unbounded"
  | "montserrat"
  | "poppins"
  | "space-grotesk"
  | "script"
  | "pacifico"
  | "great-vibes"
  | "dancing-script"
  | "caveat"
  | "sacramento"
  | "serif"
  | "playfair"
  | "cinzel"
  | "cormorant"
  | "dm-serif"
  | "mono"
  | "jetbrains";

export type FontStyleKey = BuiltinFontKey | (string & {});

export interface CustomFontRecord {
  key: string;
  label: string;
  familyName: string;
  dataUrl: string;
}

export interface FontOption {
  key: FontStyleKey;
  label: string;
  category: "Display" | "Script" | "Serif" | "Sans & Mono";
  cssFamily: string;
  weight: string;
  googleSpec?: string;
}

export const FREE_FONT_LIBRARY: FontOption[] = [
  // Display / Bold Poster
  {
    key: "display",
    label: "System Bold",
    category: "Display",
    cssFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
    weight: "800",
  },
  {
    key: "anton",
    label: "Anton (Poster)",
    category: "Display",
    cssFamily: "'Anton', sans-serif",
    weight: "400",
    googleSpec: "Anton",
  },
  {
    key: "bebas",
    label: "Bebas Neue",
    category: "Display",
    cssFamily: "'Bebas Neue', sans-serif",
    weight: "400",
    googleSpec: "Bebas+Neue",
  },
  {
    key: "oswald",
    label: "Oswald Bold",
    category: "Display",
    cssFamily: "'Oswald', sans-serif",
    weight: "700",
    googleSpec: "Oswald:wght@700",
  },
  {
    key: "syne",
    label: "Syne (Artistic)",
    category: "Display",
    cssFamily: "'Syne', sans-serif",
    weight: "800",
    googleSpec: "Syne:wght@800",
  },
  {
    key: "unbounded",
    label: "Unbounded (Wide)",
    category: "Display",
    cssFamily: "'Unbounded', sans-serif",
    weight: "700",
    googleSpec: "Unbounded:wght@700",
  },
  {
    key: "montserrat",
    label: "Montserrat ExtraBold",
    category: "Display",
    cssFamily: "'Montserrat', sans-serif",
    weight: "800",
    googleSpec: "Montserrat:wght@800",
  },

  // Creative Script / Signature
  {
    key: "script",
    label: "Classic Script",
    category: "Script",
    cssFamily: "'Brush Script MT', 'Segoe Script', cursive",
    weight: "400",
  },
  {
    key: "great-vibes",
    label: "Great Vibes (Signature)",
    category: "Script",
    cssFamily: "'Great Vibes', cursive",
    weight: "400",
    googleSpec: "Great+Vibes",
  },
  {
    key: "pacifico",
    label: "Pacifico (Brush)",
    category: "Script",
    cssFamily: "'Pacifico', cursive",
    weight: "400",
    googleSpec: "Pacifico",
  },
  {
    key: "dancing-script",
    label: "Dancing Script",
    category: "Script",
    cssFamily: "'Dancing Script', cursive",
    weight: "700",
    googleSpec: "Dancing+Script:wght@700",
  },
  {
    key: "caveat",
    label: "Caveat (Handwritten)",
    category: "Script",
    cssFamily: "'Caveat', cursive",
    weight: "700",
    googleSpec: "Caveat:wght@700",
  },
  {
    key: "sacramento",
    label: "Sacramento (Thin Script)",
    category: "Script",
    cssFamily: "'Sacramento', cursive",
    weight: "400",
    googleSpec: "Sacramento",
  },

  // Editorial Serif
  {
    key: "playfair",
    label: "Playfair Display",
    category: "Serif",
    cssFamily: "'Playfair Display', serif",
    weight: "700",
    googleSpec: "Playfair+Display:wght@700",
  },
  {
    key: "cinzel",
    label: "Cinzel (Cinematic)",
    category: "Serif",
    cssFamily: "'Cinzel', serif",
    weight: "700",
    googleSpec: "Cinzel:wght@700",
  },
  {
    key: "cormorant",
    label: "Cormorant Garamond",
    category: "Serif",
    cssFamily: "'Cormorant Garamond', serif",
    weight: "700",
    googleSpec: "Cormorant+Garamond:wght@700",
  },
  {
    key: "dm-serif",
    label: "DM Serif Display",
    category: "Serif",
    cssFamily: "'DM Serif Display', serif",
    weight: "400",
    googleSpec: "DM+Serif+Display",
  },
  {
    key: "serif",
    label: "Georgia Serif",
    category: "Serif",
    cssFamily: "Georgia, 'Times New Roman', serif",
    weight: "600",
  },

  // Modern Sans & Mono
  {
    key: "poppins",
    label: "Poppins Bold",
    category: "Sans & Mono",
    cssFamily: "'Poppins', sans-serif",
    weight: "700",
    googleSpec: "Poppins:wght@700",
  },
  {
    key: "space-grotesk",
    label: "Space Grotesk",
    category: "Sans & Mono",
    cssFamily: "'Space Grotesk', sans-serif",
    weight: "700",
    googleSpec: "Space+Grotesk:wght@700",
  },
  {
    key: "jetbrains",
    label: "JetBrains Mono",
    category: "Sans & Mono",
    cssFamily: "'JetBrains Mono', monospace",
    weight: "700",
    googleSpec: "JetBrains+Mono:wght@700",
  },
  {
    key: "mono",
    label: "System Mono",
    category: "Sans & Mono",
    cssFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    weight: "600",
  },
];

export const GOOGLE_FONTS_URL =
  "https://fonts.googleapis.com/css2?" +
  FREE_FONT_LIBRARY.filter((f) => f.googleSpec)
    .map((f) => `family=${f.googleSpec}`)
    .join("&") +
  "&display=swap";

export function getFontOption(
  key: FontStyleKey,
  customFonts: CustomFontRecord[] = []
): FontOption {
  const custom = customFonts.find((c) => c.key === key);
  if (custom) {
    return {
      key: custom.key,
      label: custom.label,
      category: "Display",
      cssFamily: `'${custom.familyName}', sans-serif`,
      weight: "400",
    };
  }
  return (
    FREE_FONT_LIBRARY.find((f) => f.key === key) ?? FREE_FONT_LIBRARY[0]
  );
}

const CUSTOM_FONTS_STORAGE_KEY = "lightroom_custom_fonts_v1";

export function loadSavedCustomFonts(): CustomFontRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_FONTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function persistCustomFonts(fonts: CustomFontRecord[]): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(CUSTOM_FONTS_STORAGE_KEY, JSON.stringify(fonts));
}

export async function registerCustomFontFace(
  font: CustomFontRecord
): Promise<void> {
  if (typeof document === "undefined" || typeof FontFace === "undefined") return;
  const face = new FontFace(font.familyName, `url(${font.dataUrl})`);
  await face.load();
  document.fonts.add(face);
}
