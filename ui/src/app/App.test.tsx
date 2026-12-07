import { render, screen } from "@testing-library/react";
import { it, expect } from "vitest";
import { App } from "./App";

it("shows the program name", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "Tidings" })).toBeInTheDocument();
});
