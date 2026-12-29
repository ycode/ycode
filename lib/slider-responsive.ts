/**
 * Slider setting helpers that don't need Swiper. Kept apart from slider-utils
 * so the page renderer doesn't add Swiper to pages without a slider.
 */

import type { Breakpoint, ResponsiveNumber, SliderSettings, SwiperAnimationEffect } from '@/types';

/** Desktop-first fallback chain: a breakpoint inherits from larger ones when unset */
const BREAKPOINT_FALLBACKS: Record<Breakpoint, Breakpoint[]> = {
  desktop: ['desktop'],
  tablet: ['tablet', 'desktop'],
  mobile: ['mobile', 'tablet', 'desktop'],
};

/**
 * Resolve a responsive value for a breakpoint, following the desktop-first
 * fallback chain. Plain numbers apply to every breakpoint.
 */
export function resolveResponsiveNumber(
  value: ResponsiveNumber | undefined,
  breakpoint: Breakpoint,
  fallback: number,
): number {
  if (value == null) return fallback;
  if (typeof value === 'number') return value;
  for (const bp of BREAKPOINT_FALLBACKS[breakpoint]) {
    const resolved = value[bp];
    if (typeof resolved === 'number') return resolved;
  }
  return fallback;
}

/**
 * Write a per-breakpoint value into a responsive value, collapsing to a plain
 * number when only the desktop base is set (keeps stored settings clean).
 */
export function writeResponsiveNumber(
  current: ResponsiveNumber | undefined,
  breakpoint: Breakpoint,
  next: number,
): ResponsiveNumber {
  const obj: Partial<Record<Breakpoint, number>> =
    typeof current === 'object' && current !== null ? { ...current } : {};
  if (typeof current === 'number') obj.desktop = current;
  obj[breakpoint] = next;

  const keys = Object.keys(obj) as Breakpoint[];
  if (keys.length === 1 && typeof obj.desktop === 'number') return obj.desktop;
  return obj;
}

/** Highest value a responsive number takes across all breakpoints */
export function maxResponsiveNumber(value: ResponsiveNumber | undefined, fallback: number): number {
  if (value == null) return fallback;
  if (typeof value === 'number') return value;
  const values = Object.values(value).filter((v): v is number => typeof v === 'number');
  return values.length ? Math.max(...values) : fallback;
}

/**
 * Per-breakpoint per-view CSS vars used to pre-size slides before Swiper inits
 * (prevents a 1-slide flash), or null when not needed. Only numeric multi-view
 * sliders (per-view > 1 on some breakpoint) are pre-sized; per-view 1 sliders
 * keep their own slide widths (e.g. custom-width peek carousels using 'auto').
 * The presence of this object also gates the `data-slider-presize` marker.
 */
export function getSliderPresizeVars(settings: SliderSettings): Record<string, number> | null {
  const spv = settings.groupSlide;
  if (maxResponsiveNumber(spv, 1) <= 1) return null;
  return {
    '--ycode-spv-mobile': resolveResponsiveNumber(spv, 'mobile', 1),
    '--ycode-spv-tablet': resolveResponsiveNumber(spv, 'tablet', 1),
    '--ycode-spv-desktop': resolveResponsiveNumber(spv, 'desktop', 1),
  };
}

/** Effects that support slidesPerView > 1 */
export const EFFECTS_WITH_PER_VIEW = new Set<SwiperAnimationEffect>(['slide', 'coverflow']);
