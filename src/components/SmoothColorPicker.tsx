"use client";

import React, { useRef, useState } from "react";

interface SmoothColorPickerProps {
  value: string;
  onChange: (color: string) => void;
  className?: string;
  title?: string;
}

export default function SmoothColorPicker({
  value,
  onChange,
  className = "w-6 h-6 bg-transparent border-0 cursor-pointer",
  title,
}: SmoothColorPickerProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestRef = useRef(value);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value;
    latestRef.current = next;
    setDraft(next);
    if (!timerRef.current) {
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        onChange(latestRef.current);
      }, 65);
    }
  };

  const handleBlur = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
      onChange(latestRef.current);
    }
    setDraft(null);
  };

  return (
    <input
      type="color"
      value={draft ?? value}
      onChange={handleChange}
      onBlur={handleBlur}
      className={className}
      title={title}
    />
  );
}
