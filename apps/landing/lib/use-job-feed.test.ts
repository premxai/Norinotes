import { beforeEach, expect, it, vi } from "vitest";
import { api } from "./api";
import { useJobFeed } from "./use-job-feed";

vi.mock("./api", () => ({ api: { jobs: vi.fn() } }));
vi.mock("./use-polling", () => ({
  usePolling: (key: string | null, fetcher: () => unknown) => {
    if (key) fetcher();
    return { data: null, loading: true };
  },
}));

beforeEach(() => vi.clearAllMocks());

it("requests only personalized jobs while Picks is loading, including filtered searches", () => {
  useJobFeed("best", 10);
  useJobFeed("discover", 180, { q: "Engineer", sort: "new" });
  expect(vi.mocked(api.jobs).mock.calls).toEqual([
    [{ view: "best", lanes: true, sort: "best", limit: 10 }],
    [{ view: "discover", lanes: false, sort: "new", limit: 180, q: "Engineer" }],
  ]);
});

it("fetches general listings only when explicitly browsing All Jobs", () => {
  useJobFeed(null, 180);
  useJobFeed("new", 180);
  expect(api.jobs).toHaveBeenCalledExactlyOnceWith({ view: "new", lanes: false, sort: "best", limit: 180 });
});
