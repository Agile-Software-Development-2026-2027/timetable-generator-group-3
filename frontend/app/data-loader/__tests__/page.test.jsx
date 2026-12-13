import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
describe("DataLoaderPage degree filtering", () => {
  const degrees = [
    { id: 1, name: "Computer Science" },
    { id: 2, name: "Mathematics" },
  ];

  const courses = [
    {
      id: 101,
      name: "Machine Learning",
      degree_id: 1,
      degree: "Computer Science",
      year: 1,
      semester: 1,
      weekly_hours: 3,
      enrolled_students: 30,
      requires_lab: false,
      requires_computers: false,
      teachers: [],
    },
    {
      id: 102,
      name: "Linear Algebra",
      degree_id: 2,
      degree: "Mathematics",
      year: 1,
      semester: 1,
      weekly_hours: 3,
      enrolled_students: 25,
      requires_lab: false,
      requires_computers: false,
      teachers: [],
    },
  ];

  function catalogue(degreeId = null) {
    return {
      degrees,
      courses: degreeId === null
        ? courses
        : courses.filter((course) => course.degree_id === degreeId),
      teachers: [],
      rooms: [],
      years: [],
    };
  }

  it("shows synchronization errors without hiding existing records", async () => {
    apiRequest.mockImplementation(async (path) => {
      if (path === "/seed/sync-sample-degrees") {
        throw new Error("Sample synchronization failed.");
      }
      if (path === "/seed/records") return catalogue();
      throw new Error(`Unexpected API request: ${path}`);
    });

    render(<DataLoaderPage />);

    expect(await screen.findByText("Machine Learning")).toBeInTheDocument();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Sample synchronization failed.",
    );

    expect(screen.getByText("Linear Algebra")).toBeInTheDocument();
  });

  it("refreshes records immediately when the degree changes", async () => {
    apiRequest.mockImplementation(async (path) => {
      if (path === "/seed/sync-sample-degrees") {
        return { synced: 0 };
      }
      if (path === "/seed/records") return catalogue();
      if (path === "/seed/records?degree_id=1") return catalogue(1);
      if (path === "/seed/records?degree_id=2") return catalogue(2);
      throw new Error(`Unexpected API request: ${path}`);
    });

    render(<DataLoaderPage />);

    expect(await screen.findByText("Machine Learning")).toBeInTheDocument();
    expect(screen.getByText("Linear Algebra")).toBeInTheDocument();

    const select = screen.getByRole("combobox", {
      name: "Degree programme",
    });

    fireEvent.change(select, { target: { value: "1" } });

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalledWith(
        "/seed/records?degree_id=1",
        { cache: "no-store" },
      );
      expect(screen.getByText("Machine Learning")).toBeInTheDocument();
      expect(screen.queryByText("Linear Algebra")).not.toBeInTheDocument();
    });

    fireEvent.change(select, { target: { value: "2" } });

    await waitFor(() => {
      expect(screen.getByText("Linear Algebra")).toBeInTheDocument();
      expect(screen.queryByText("Machine Learning")).not.toBeInTheDocument();
    });

    fireEvent.change(select, { target: { value: "" } });

    await waitFor(() => {
      expect(screen.getByText("Machine Learning")).toBeInTheDocument();
      expect(screen.getByText("Linear Algebra")).toBeInTheDocument();
    });

    expect(apiRequest.mock.calls.filter(
      ([path]) => path === "/seed/sync-sample-degrees",
    )).toHaveLength(1);
  });

  it("ignores an outdated response after switching degrees", async () => {
    let resolveOldRequest;

    const oldRequest = new Promise((resolve) => {
      resolveOldRequest = resolve;
    });

    apiRequest.mockImplementation(async (path) => {
      if (path === "/seed/sync-sample-degrees") {
        return { synced: 0 };
      }
      if (path === "/seed/records") return catalogue();
      if (path === "/seed/records?degree_id=1") return oldRequest;
      if (path === "/seed/records?degree_id=2") return catalogue(2);
      throw new Error(`Unexpected API request: ${path}`);
    });

    render(<DataLoaderPage />);

    await screen.findByText("Machine Learning");

    const select = screen.getByRole("combobox", {
      name: "Degree programme",
    });

    fireEvent.change(select, { target: { value: "1" } });

    await waitFor(() => {
      expect(apiRequest).toHaveBeenCalledWith(
        "/seed/records?degree_id=1",
        { cache: "no-store" },
      );
    });

    fireEvent.change(select, { target: { value: "2" } });

    await screen.findByText("Linear Algebra");

    await act(async () => {
      resolveOldRequest(catalogue(1));
      await oldRequest;
    });

    expect(screen.getByText("Linear Algebra")).toBeInTheDocument();
    expect(screen.queryByText("Machine Learning")).not.toBeInTheDocument();
  });
});
