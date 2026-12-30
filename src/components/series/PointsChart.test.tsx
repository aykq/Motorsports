import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { PointsChart, spreadLabels } from "./PointsChart";
import messages from "../../../messages/en.json";

afterEach(cleanup);

const rounds = [1, 2, 3].map((round) => ({ round, name: `Race ${round}` }));
const lines = Array.from({ length: 10 }, (_, i) => ({
  id: `d${i}`, code: `D${i}`, name: `Driver ${i}`, color: "#000", teamIndex: 0, points: [10 - i, 20 - i, 30 - i],
}));

it("starts with the top five, reads out any round and stops at eight drivers", () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PointsChart rounds={rounds} lines={lines} />
    </NextIntlClientProvider>
  );
  const plot = screen.getByRole("slider");
  expect(plot.getAttribute("aria-valuetext")).toContain("Driver 4 26");
  expect(plot.getAttribute("aria-valuetext")).not.toContain("Driver 5");
  fireEvent.keyDown(plot, { key: "ArrowLeft" });
  expect(plot.getAttribute("aria-valuetext")).toContain("Driver 0 20");

  const pick = (n: number) => screen.getByLabelText(`Driver ${n}`) as HTMLButtonElement;
  [5, 6, 7].forEach((n) => fireEvent.click(pick(n)));
  expect(plot.getAttribute("aria-valuetext")).toContain("Driver 7 13");
  expect(pick(8).disabled).toBe(true);
  fireEvent.click(pick(0));
  expect(pick(8).disabled).toBe(false);
});

it("keeps close end labels apart and inside the plot", () => {
  const ys = spreadLabels([100, 101, 102, 239, 240], 240, 13);
  const sorted = [...ys].sort((a, b) => a - b);
  sorted.slice(1).forEach((v, i) => expect(v - sorted[i]).toBeGreaterThanOrEqual(13));
  expect(Math.max(...ys)).toBeLessThanOrEqual(240);
});

it("draws a team's best placed driver solid and the teammate dashed", () => {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PointsChart rounds={rounds} lines={[lines[0], { ...lines[1], teamIndex: 1 }]} />
    </NextIntlClientProvider>
  );
  const dashes = [...container.querySelectorAll("li line")].map((el) => el.getAttribute("stroke-dasharray"));
  expect(dashes).toEqual([null, "5 4"]);
});

it("puts the picked round's points on the left axis", () => {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PointsChart rounds={rounds} lines={[lines[0], { ...lines[1], points: [null, null, 5] }]} />
    </NextIntlClientProvider>
  );
  const readings = () => [...container.querySelectorAll("[data-reading]")].map((el) => el.textContent);
  expect(readings()).toEqual([]);
  fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowLeft" });
  expect(readings()).toEqual(["20"]);
});
