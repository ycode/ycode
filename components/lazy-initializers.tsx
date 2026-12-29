'use client';

import dynamic from 'next/dynamic';

/**
 * Page initializers in their own bundles, so GSAP and Swiper are only
 * downloaded by pages that render them. This has to be a client component:
 * importing them from a server component adds them to every page's bundle,
 * rendered or not, even through `next/dynamic`.
 */
export const AnimationInitializer = dynamic(() => import('@/components/AnimationInitializer'));
export const LightboxInitializer = dynamic(() => import('@/components/LightboxInitializer'));
export const SliderInitializer = dynamic(() => import('@/components/SliderInitializer'));
