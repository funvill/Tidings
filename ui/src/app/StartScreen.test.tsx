import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { seriousFindings } from "../test/axe";
import { StartScreen } from "./StartScreen";

async function expectNoSeriousAxeFindings(container: HTMLElement) {
  expect(await seriousFindings(container)).toEqual([]);
}

it("is an empty state with a heading and no accessibility failures", async () => {
  const { container } = render(<StartScreen />);
  expect(screen.getByRole("heading", { name: "Make a photo book" })).toBeInTheDocument();
  await expectNoSeriousAxeFindings(container);
});

it("offers the theme as a choice of Same as Windows, Dark and Light", () => {
  render(<StartScreen />);
  const group = screen.getByRole("radiogroup", { name: "Theme" });
  expect(group).toBeInTheDocument();
  for (const name of ["Same as Windows", "Dark", "Light"]) {
    expect(screen.getByRole("radio", { name })).toBeInTheDocument();
  }
});

it("opens the Blurb test book dialog from its button", async () => {
  render(<StartScreen />);
  await userEvent.click(screen.getByRole("button", { name: "Write the Blurb test book…" }));
  expect(screen.getByRole("dialog", { name: "Write the Blurb test book" })).toBeInTheDocument();
});
