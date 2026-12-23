"use client";

import React, { useEffect, useRef, useState } from "react";

interface TaglineRevealProps {
  text: string;
}

export function TaglineReveal({ text }: TaglineRevealProps) {
  const containerRef = useRef<HTMLElement | null>(null);
  const words = text.split(" ");
  const [activeCount, setActiveCount] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (mq.matches) {
      setReducedMotion(true);
      setActiveCount(words.length);
      return;
    }

    let rafId = 0;
    const updateProgress = () => {
      rafId = 0;
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const viewportH = window.innerHeight || 800;

      // Trigger band: starts activating when top hits 78% of viewport, completes at 28%
      const startLine = viewportH * 0.78;
      const endLine = viewportH * 0.28;
      const rawProgress = (startLine - rect.top) / Math.max(1, startLine - endLine);
      const clamped = Math.max(0, Math.min(1, rawProgress));
      const count = Math.round(clamped * words.length);
      setActiveCount((prev) => (count > prev ? count : count));
    };

    const onScrollOrResize = () => {
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(updateProgress);
      }
    };

    updateProgress();
    window.addEventListener("scroll", onScrollOrResize, { passive: true });
    window.addEventListener("resize", onScrollOrResize, { passive: true });

    return () => {
      window.removeEventListener("scroll", onScrollOrResize);
      window.removeEventListener("resize", onScrollOrResize);
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [words.length]);

  return (
    <section
      ref={containerRef}
      aria-label="Core execution principle"
      className="py-20 md:py-24 px-4 bg-[#000000]"
    >
      <div className="mx-auto max-w-5xl">
        <p className="heading-2 max-w-[680px]">
          {words.map((word, idx) => {
            const isActivated = reducedMotion || idx < activeCount;
            return (
              <span
                key={`${word}-${idx}`}
                className={`inline-block mr-3 transition-opacity duration-500 ease-vernier ${
                  isActivated ? "text-white opacity-100" : "text-white opacity-30"
                }`}
              >
                {word}
              </span>
            );
          })}
        </p>
      </div>
    </section>
  );
}
