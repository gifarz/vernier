"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Crosshair, X } from "@phosphor-icons/react";

export interface TourStep {
  id: string;
  target: string; // matches data-tour="..."
  tag: string;
  title: string;
  description: string;
  tip: string;
}

interface VernierTourProps {
  steps: TourStep[];
  isOpen: boolean;
  onClose: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function VernierTour({ steps, isOpen, onClose }: VernierTourProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<SpotlightRect | null>(null);

  const currentStep = steps[stepIdx];

  const measureTarget = useCallback(() => {
    if (!isOpen || !currentStep) return;
    const el = document.querySelector(`[data-tour="${currentStep.target}"]`) as HTMLElement | null;
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const pad = 8;
    setRect({
      top: Math.max(8, r.top - pad),
      left: Math.max(8, r.left - pad),
      width: Math.min(window.innerWidth - 16, r.width + pad * 2),
      height: Math.min(window.innerHeight - 16, r.height + pad * 2)
    });
  }, [isOpen, currentStep]);

  useEffect(() => {
    if (!isOpen) {
      setStepIdx(0);
      setRect(null);
      return;
    }
    const el = currentStep
      ? (document.querySelector(`[data-tour="${currentStep.target}"]`) as HTMLElement | null)
      : null;

    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }

    const t1 = setTimeout(measureTarget, 120);
    const t2 = setTimeout(measureTarget, 420);

    const onChange = () => measureTarget();
    window.addEventListener("resize", onChange, { passive: true });
    window.addEventListener("scroll", onChange, { passive: true });

    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener("resize", onChange);
      window.removeEventListener("scroll", onChange);
    };
  }, [isOpen, stepIdx, currentStep, measureTarget]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setStepIdx((i) => Math.min(steps.length - 1, i + 1));
      if (e.key === "ArrowLeft") setStepIdx((i) => Math.max(0, i - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, steps.length, onClose]);

  if (!isOpen || !currentStep) return null;

  const isFirst = stepIdx === 0;
  const isLast = stepIdx === steps.length - 1;
  const progressPct = ((stepIdx + 1) / steps.length) * 100;

  // Smart placement: keep guide card opposite the highlighted element so it never covers charts or ticker metadata
  const placeCardTop = rect !== null && rect.top > window.innerHeight * 0.45;
  const placeCardLeft =
    currentStep.target === "live-charts" || currentStep.target === "execution-controls" || currentStep.target === "stress-lab";

  return (
    <div
      className="fixed inset-0 z-50 pointer-events-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Guided tour step ${stepIdx + 1} of ${steps.length}: ${currentStep.title}`}
    >
      {/* Dimmed backdrop allowing spotlighted area to pop */}
      <div
        onClick={onClose}
        className="absolute inset-0 bg-[#020305]/65 transition-opacity duration-300 ease-vernier"
      />

      {/* Aperture-style 4-corner electric-blue viewfinder targeting reticle */}
      {rect && (
        <div
          style={{
            transform: `translate(${rect.left}px, ${rect.top}px)`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
            boxShadow: "0 0 0 9999px rgba(2, 3, 5, 0.52), 0 0 40px -6px rgba(37, 99, 235, 0.45)"
          }}
          className="fixed top-0 left-0 rounded-2xl pointer-events-none transition-all duration-500 ease-vernier border border-[#3b82f6]/40"
        >
          <span className="reticle-corner -top-1 -left-1 border-t-2 border-l-2 !border-[#60a5fa]" />
          <span className="reticle-corner -top-1 -right-1 border-t-2 border-r-2 !border-[#60a5fa]" />
          <span className="reticle-corner -bottom-1 -left-1 border-b-2 border-l-2 !border-[#60a5fa]" />
          <span className="reticle-corner -bottom-1 -right-1 border-b-2 border-r-2 !border-[#60a5fa]" />
          <div className="absolute -top-3.5 left-4 inline-flex items-center gap-1 py-0.5 px-2.5 rounded-full bg-[#2563eb] text-white caption-5 font-mono uppercase tracking-wider shadow-lg">
            <Crosshair size={11} weight="bold" aria-hidden="true" />
            <span>{currentStep.tag}</span>
          </div>
        </div>
      )}

      {/* Floating Tour Control Card (smartly positioned opposite target to avoid overlap) */}
      <div
        className={`fixed ${placeCardTop ? "top-20" : "bottom-5"} ${
          placeCardLeft ? "left-5 sm:right-auto" : "right-5 sm:left-auto"
        } left-5 right-5 sm:w-[390px] z-10 p-5 rounded-2xl bg-[#0c1017]/95 backdrop-blur-xl border border-[#2b364d] shadow-2xl flex flex-col gap-4 transition-all duration-500 ease-vernier`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span className="caption-4 font-mono text-[#60a5fa] tracking-wider uppercase">
              Guide {String(stepIdx + 1).padStart(2, "0")} — {String(steps.length).padStart(2, "0")}
            </span>
            <h3 className="title-2 text-white">{currentStep.title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guided tour"
            className="h-8 w-8 rounded-full bg-[#111722] border border-[#243047] flex items-center justify-center text-[#8e96a4] hover:text-white transition-colors duration-300 ease-vernier"
          >
            <X size={15} weight="bold" aria-hidden="true" />
          </button>
        </div>

        {/* Thin cobalt progress bar */}
        <div className="h-1 w-full rounded-full bg-[#1e2636] overflow-hidden">
          <div
            style={{ transform: `scaleX(${progressPct / 100})` }}
            className="h-full w-full origin-left bg-[#3b82f6] transition-transform duration-500 ease-vernier"
          />
        </div>

        <p className="body-6 text-[#cbd5e1]">{currentStep.description}</p>

        <div className="p-2.5 rounded-xl bg-[#111722] border border-[#1e2636] caption-4 text-[#93c5fd]">
          Tip: {currentStep.tip}
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5" role="tablist" aria-label="Tour progress">
            {steps.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={idx === stepIdx}
                aria-label={`Jump to step ${idx + 1}: ${s.title}`}
                onClick={() => setStepIdx(idx)}
                className={`h-1.5 rounded-full transition-all duration-300 ease-vernier ${
                  idx === stepIdx ? "w-5 bg-[#3b82f6]" : "w-1.5 bg-[#2b364d] hover:bg-[#60a5fa]"
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isFirst}
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              className="btn-secondary !py-1.5 !px-3"
            >
              <ArrowLeft size={14} weight="bold" aria-hidden="true" />
              <span>Back</span>
            </button>
            {isLast ? (
              <button type="button" onClick={onClose} className="btn-primary !py-1.5 !px-3.5">
                <span>Start trading</span>
                <ArrowRight size={14} weight="bold" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.min(steps.length - 1, i + 1))}
                className="btn-primary !py-1.5 !px-3.5"
              >
                <span>Next</span>
                <ArrowRight size={14} weight="bold" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
