import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

// jsdom does not implement the native modal API. Focus behavior mirrors showModal.
if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
    this.querySelector<HTMLInputElement>('input, button, select, textarea')?.focus();
  };
}

afterEach(() => {
  cleanup();
  if (typeof window !== 'undefined') {
    sessionStorage.clear();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
  }
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
