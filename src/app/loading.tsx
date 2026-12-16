/* eslint-disable @next/next/no-img-element */
import { Loader2 } from "lucide-react";

export default function Loading() {
  return (
    <div className="min-h-screen bg-[#0c0d10] text-zinc-100 flex flex-col items-center justify-center gap-4">
      <img
        src="/logo.png"
        alt="Photo Editing Vibes"
        className="w-16 h-16 rounded-full object-cover ring-2 ring-amber-400/50 shadow-xl"
      />
      <div className="flex items-center gap-2 text-sm text-zinc-300">
        <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
        <span>Loading Photo Editing Vibes...</span>
      </div>
    </div>
  );
}
