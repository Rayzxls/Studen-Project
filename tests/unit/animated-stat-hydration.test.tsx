import { act } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { AnimatedStat } from "@/components/dashboard/animated-stat";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mountStat(reduced: boolean) {
  const host = document.createElement("div");
  const stat = (value: number) => <AnimatedStat value={value} duration={160} />;
  // SSR cannot see the browser's motion preference.
  vi.stubGlobal("window", undefined);
  try {
    host.innerHTML = renderToString(stat(2));
  } finally {
    vi.unstubAllGlobals();
  }
  expect(host.textContent).toBe("2");
  const original = host.firstChild;
  const preference = Object.assign(new EventTarget(), { matches: reduced });
  vi.stubGlobal("matchMedia", () => preference);
  vi.useFakeTimers({
    toFake: ["performance", "requestAnimationFrame", "cancelAnimationFrame"],
  });
  const onRecoverableError = vi.fn();
  const root = await act(async () =>
    hydrateRoot(host, stat(2), { onRecoverableError })
  );
  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(host.firstChild).toBe(original);
  expect(host.textContent).toBe("2");
  expect(vi.getTimerCount()).toBe(0);
  return {
    host,
    preference,
    update: (value: number) => act(() => root.render(stat(value))),
    unmount: () => act(() => root.unmount()),
  };
}

it("hydrates the real KPI with reduced motion and applies changes immediately", async () => {
  const { host, update, unmount } = await mountStat(true);
  update(1234);
  expect(host.textContent).toBe("1,234");
  update(0);
  expect(host.textContent).toBe("0");
  expect(vi.getTimerCount()).toBe(0);
  unmount();
  expect(host.childNodes).toHaveLength(0);
});

it("animates only subsequent changes and cancels a pending frame on unmount", async () => {
  const { host, update, unmount } = await mountStat(false);
  update(102);
  act(() => {
    vi.advanceTimersByTime(32);
  });
  expect(Number(host.textContent)).toBeGreaterThan(2);
  expect(Number(host.textContent)).toBeLessThan(102);
  act(() => {
    vi.advanceTimersByTime(160);
  });
  expect(host.textContent).toBe("102");
  update(12);
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("finishes an in-flight change when the user enables reduced motion", async () => {
  const { host, preference, update, unmount } = await mountStat(false);
  update(99);
  preference.matches = true;
  act(() => {
    preference.dispatchEvent(new Event("change"));
  });
  expect(host.textContent).toBe("99");
  expect(vi.getTimerCount()).toBe(0);
  unmount();
});
