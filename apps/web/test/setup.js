import '@testing-library/jest-dom';
import { configure } from '@testing-library/react';

// Only how long to wait at most, for busy computers.
configure({ asyncUtilTimeout: 5_000 });

// What browsers have and jsdom does not. The menus and dialogs need them.
if (typeof window !== 'undefined') {
  window.matchMedia ??= (media) => ({
    media,
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.scrollIntoView ??= () => {};
  globalThis.crypto.randomUUID ??= () => String(Math.random());
}
