import "@testing-library/jest-dom/vitest";
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { api } from "../api";
import type { FakeApi } from "../api/fake";

// Testing Library waits with setTimeout and advances fake timers only when
// it sees Jest's; hand it Vitest's, so tests can use vi.useFakeTimers().
(globalThis as unknown as { jest: unknown }).jest = {
  advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms),
};

afterEach(() => {
  cleanup();
  // The shared fake shell starts every test empty.
  (api as FakeApi).control.reset();
});
