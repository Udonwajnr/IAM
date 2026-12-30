'use client';

import { Pause, Play } from 'lucide-react';
import { createContext, use, useEffect, useState, useSyncExternalStore } from 'react';

const MotionContext = createContext({ isMoving: false, toggle() {} });
export const useMotion = () => use(MotionContext);

const QUERY = '(prefers-reduced-motion: reduce)';
function subscribe(listener) {
  const media = window.matchMedia(QUERY);
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

/** What moves by itself follows the system, until the person decides otherwise. */
export function MotionProvider({ className, children }) {
  const isReduced = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => true,
  );
  const [isPaused, setIsPaused] = useState(false);
  const isMoving = !isReduced && !isPaused;
  return (
    <MotionContext value={{ isMoving, isReduced, toggle: () => setIsPaused(!isPaused) }}>
      <div data-theme="uv" data-motion={isMoving ? 'on' : 'off'} className={className}>
        {children}
      </div>
    </MotionContext>
  );
}

export function MotionButton() {
  const { isMoving, isReduced, toggle } = useMotion();
  if (isReduced) return null;
  const Icon = isMoving ? Pause : Play;
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={isMoving ? 'Pause the animations' : 'Play the animations'}
      className="text-ink-soft hover:text-ink inline-flex size-11 items-center justify-center rounded-full"
    >
      <Icon aria-hidden="true" className="size-4" />
    </button>
  );
}

/** Whether `ref` is on the screen. */
export function useIsVisible(ref, threshold = 0.35) {
  const [isVisible, setIsVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setIsVisible(entry.isIntersecting), {
      threshold,
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, threshold]);
  return isVisible;
}
