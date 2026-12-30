import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ children, ...rest }: React.ComponentProps<"a">) => <a {...rest}>{children}</a> }));

import { setNavigationTarget } from "@/lib/navigation-target";
import { SeasonPicker } from "./SeasonPicker";

afterEach(() => {
  act(() => setNavigationTarget(null));
  cleanup();
});

it("highlights the pressed season before its page arrives", () => {
  render(<SeasonPicker basePath="/f1/schedule" seasons={[2026, 2025, 2024]} active={2026} color="#f00" />);
  const chosen = () => document.querySelector("[data-glide-pill]")?.parentElement?.textContent;

  expect(chosen()).toBe("2026");
  act(() => setNavigationTarget("/f1/schedule?year=2024"));
  expect(chosen()).toBe("2024");
  act(() => setNavigationTarget("/f1/standings?year=2025"));
  expect(chosen()).toBe("2026");
});
