'use client';

import { useEffect, useRef, useState } from 'react';
import { Guilloche } from '@/components/guilloche';
import { useIsVisible, useMotion } from './motion';
import { createSeal } from './seal-shader';

/** Slower than this for so many frames in a row, and the seal gets simpler, then still. */
const SLOW_MS = 45;
const SLOW_FRAMES = 12;

/** Beside the text on wide screens, below it on narrow ones. */
const placeOn = (width) =>
  width >= 1024
    ? { center: [0.5, -0.02], scale: 0.86 }
    : { center: [0.25, -0.62], scale: width < 640 ? 0.42 : 0.6 };

/** The moving seal behind the headline. The pointer is the lamp above it. */
export function Seal() {
  const canvasRef = useRef(null);
  // How far it is, so that pausing and scrolling away do not start it again.
  const clock = useRef({ time: 4, sinceStart: 0, slowFrames: 0, isLight: false, isStill: false });
  const [isUnsupported, setIsUnsupported] = useState(false);
  const { isMoving } = useMotion();
  const isVisible = useIsVisible(canvasRef, 0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !isVisible) return undefined;
    const seal = createSeal(canvas);
    let frame;
    let last;
    const pointer = { x: 0.42, y: 0.25 };
    const lamp = { ...pointer };

    function draw(now) {
      if (!seal) {
        setIsUnsupported(true);
        return;
      }
      const elapsed = last === undefined ? 0 : now - last;
      const passed = Math.min(elapsed / 1000, 0.05);
      last = now;
      const { current } = clock;
      current.slowFrames = elapsed > SLOW_MS ? current.slowFrames + 1 : 0;
      if (current.slowFrames === SLOW_FRAMES) {
        current.slowFrames = 0;
        current.isStill = current.isLight;
        current.isLight = true;
      }
      const isDrawn = isMoving && !current.isStill;
      if (isDrawn) {
        current.time += passed;
        current.sinceStart += passed;
        lamp.x += (pointer.x - lamp.x) * Math.min(passed * 5, 1);
        lamp.y += (pointer.y - lamp.y) * Math.min(passed * 5, 1);
      }
      seal.draw({
        ...placeOn(canvas.clientWidth),
        time: current.time,
        sinceStart: isDrawn ? current.sinceStart : Infinity,
        isLight: current.isLight,
        tilt: [-0.62 + lamp.y * 0.22, 0.3 + lamp.x * 0.28],
        lamp: [lamp.x, lamp.y],
      });
      if (isDrawn) frame = requestAnimationFrame(draw);
    }
    function follow({ clientX, clientY }) {
      const box = canvas.getBoundingClientRect();
      pointer.x = ((clientX - box.left) / box.width) * 2 - 1;
      pointer.y = 1 - ((clientY - box.top) / box.height) * 2;
    }
    const redraw = () => {
      if (!isMoving || clock.current.isStill) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    window.addEventListener('pointermove', follow, { passive: true });
    window.addEventListener('resize', redraw);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', follow);
      window.removeEventListener('resize', redraw);
      seal?.dispose();
    };
  }, [isMoving, isVisible]);

  if (isUnsupported) {
    return (
      <Guilloche className="absolute -right-40 -bottom-40 w-[34rem] max-w-none opacity-70 lg:top-1/2 lg:-right-24 lg:bottom-auto lg:w-[52rem] lg:-translate-y-1/2" />
    );
  }
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full [mask-image:linear-gradient(black_78%,transparent)]"
    />
  );
}
