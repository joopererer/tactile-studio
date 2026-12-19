import { useEffect, useState } from 'react';

export type ResponsiveLayoutMode = 'desktop' | 'mobile' | 'landscape-compact';

export interface ResponsiveViewportInfo {
  width: number;
  height: number;
  clientHeight: number;
  visualHeight: number;
  visualOffsetTop: number;
  effectiveHeight: number;
  isCoarsePointer: boolean;
  mode: ResponsiveLayoutMode;
}

export function computeLayoutMode(
  width: number,
  height: number,
  _isCoarsePointer: boolean,
): ResponsiveLayoutMode {
  if (height < 540 && width >= 560) {
    return 'landscape-compact';
  }
  if (width >= 840) {
    // Tablets in wide landscape (>= 840px and >= 540px tall) use desktop-style
    // side drawer + hardware faceplate while keeping >= 44px touch targets.
    return 'desktop';
  }
  // Portrait phones & portrait tablets (< 840px) use Plan C bottom thumb dock
  return 'mobile';
}

function readViewportInfo(): ResponsiveViewportInfo {
  if (typeof window === 'undefined') {
    return {
      width: 1280,
      height: 800,
      clientHeight: 800,
      visualHeight: 800,
      visualOffsetTop: 0,
      effectiveHeight: 800,
      isCoarsePointer: false,
      mode: 'desktop',
    };
  }
  const width = window.innerWidth;
  const height = window.innerHeight;
  const clientHeight = document.documentElement.clientHeight || height;
  const vv = window.visualViewport;
  const visualHeight = vv ? Math.round(vv.height) : height;
  const visualOffsetTop = vv ? Math.round(vv.offsetTop) : 0;
  // Choose the smallest reliable visible viewport height so Android browser
  // address bar + bottom toolbar never clip primary dock controls.
  const effectiveHeight = Math.max(
    320,
    Math.min(height, visualHeight || height),
  );
  const isCoarsePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;
  return {
    width,
    height,
    clientHeight,
    visualHeight,
    visualOffsetTop,
    effectiveHeight,
    isCoarsePointer,
    mode: computeLayoutMode(width, effectiveHeight, isCoarsePointer),
  };
}

export function useResponsiveLayout(): ResponsiveViewportInfo {
  const [info, setInfo] = useState<ResponsiveViewportInfo>(readViewportInfo);

  useEffect(() => {
    const update = () => {
      setInfo(readViewportInfo());
    };
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: coarse)')
        : null;
    mq?.addEventListener('change', update);

    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      mq?.removeEventListener('change', update);
    };
  }, []);

  return info;
}
