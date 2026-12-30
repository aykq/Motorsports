import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { RaceRecapSection } from "./RaceRecapSection";
import messages from "../../../messages/tr.json";

afterEach(cleanup);

it("opens in the site language and switches to the other one", () => {
  render(
    <NextIntlClientProvider locale="tr" messages={messages}>
      <RaceRecapSection recap={{ tr: "Türkçe özet", en: "English recap" }} spoilerKey={null} />
    </NextIntlClientProvider>
  );
  expect(screen.queryByText("Türkçe özet")).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "EN" }));
  expect(screen.queryByText("English recap")).not.toBeNull();
  expect(screen.queryByText("Türkçe özet")).toBeNull();
});
