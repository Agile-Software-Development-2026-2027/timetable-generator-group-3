import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { apiRequest } from "../../../lib/api.js";
import DataLoaderPage from "../page.jsx";

vi.mock("../../../lib/api.js", () => ({
  apiRequest: vi.fn(),
}));

vi.mock("../../components/app-shell.jsx", () => ({
  AppNav: () => <nav aria-label="Application navigation" />,
}));

vi.mock("../components/SeedImporter", () => ({
  default: () => <button type="button">Import JSON</button>,
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("DataLoaderPage", () => {
  it("automatically syncs sample programmes and then refreshes records", async () => {
    apiRequest.mockImplementation(async (path, options) => {
      if (path === "/seed/sync-sample-degrees") {
        expect(options).toEqual({ method: "POST" });
        return {
          synced: 2,
          message: "Added 2 existing sample degree programme(s) to your catalogue.",
        };
      }
      if (path === "/seed/records") {
        return { degrees: [], courses: [], teachers: [], rooms: [], years: [] };
      }
      throw new Error(`Unexpected API request: ${path}`);
    });

    render(<DataLoaderPage />);

    expect(await screen.findByText(
      "Added 2 existing sample degree programme(s) to your catalogue.",
    )).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sync sample programmes/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /refresh/i })).not.toBeInTheDocument();

    await waitFor(() => {
      expect(apiRequest.mock.calls.map(([path]) => path)).toEqual([
        "/seed/sync-sample-degrees",
        "/seed/records",
      ]);
    });

    fireEvent(document, new window.Event("visibilitychange"));
    await waitFor(() => {
      expect(apiRequest.mock.calls.filter(([path]) => path === "/seed/records")).toHaveLength(2);
    });
  });
});
