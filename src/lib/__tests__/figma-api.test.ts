import { describe, expect, it, vi } from "vitest";
import {
  listFolderFiles,
  listSubfolders,
  listTeamFolders,
  parseRetryAfterSeconds,
} from "@/lib/figma-api";
import { shouldArchiveMissingItems } from "@/lib/sync-engine";

function mockJsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("Figma REST API v2 client", () => {
  const token = "figd_secret_token_never_leak";

  it("calls the v2 teams folders endpoint with X-Figma-Token", async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      mockJsonResponse(200, {
        folders: [
          {
            id: "1001",
            name: "Design System",
            parent_folder_id: null,
            sharing_audience_control: "plan_view",
          },
        ],
      })
    );

    const res = await listTeamFolders("99999", token, mockFetch);
    expect(res.ok).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(
      "https://api.figma.com/v2/teams/99999/folders",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ "X-Figma-Token": token }),
      })
    );
  });

  it("calls v2 subfolders and files endpoints", async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse(200, { folders: [{ id: "1002", name: "Mobile", parent_folder_id: "1001" }] })
      )
      .mockResolvedValueOnce(
        mockJsonResponse(200, {
          name: "Mobile",
          files: [{ key: "fk_1", name: "iOS Kit", last_modified: "2026-12-01T00:00:00Z" }],
        })
      );

    const subRes = await listSubfolders("1001", token, mockFetch);
    const fileRes = await listFolderFiles("1002", token, mockFetch);
    expect(subRes.ok).toBe(true);
    expect(fileRes.ok).toBe(true);
  });

  it("classifies 401, 403, and 404 without leaking token", async () => {
    const res401 = await listTeamFolders(
      "123",
      token,
      vi.fn<typeof fetch>().mockResolvedValue(mockJsonResponse(401, { err: "Invalid token" }))
    );
    expect(res401.ok).toBe(false);
    if (!res401.ok) {
      expect(res401.kind).toBe("unauthorized");
      expect(res401.message).not.toContain(token);
    }

    const res403 = await listFolderFiles(
      "456",
      token,
      vi.fn<typeof fetch>().mockResolvedValue(mockJsonResponse(403, { err: "Forbidden" }))
    );
    expect(res403.ok).toBe(false);
    if (!res403.ok) {
      expect(res403.kind).toBe("forbidden");
      expect(res403.message).toContain("folders:read");
    }

    const res404 = await listSubfolders(
      "789",
      token,
      vi.fn<typeof fetch>().mockResolvedValue(mockJsonResponse(404, { err: "Not found" }))
    );
    expect(res404.ok).toBe(false);
    if (!res404.ok) {
      expect(res404.kind).toBe("not_found");
    }
  });

  it("parses 429 Retry-After headers cleanly", async () => {
    const res429 = await listTeamFolders(
      "123",
      token,
      vi.fn<typeof fetch>().mockResolvedValue(
        mockJsonResponse(
          429,
          { err: "Rate limit exceeded" },
          {
            "retry-after": "42",
            "x-figma-plan-tier": "pro",
            "x-figma-rate-limit-type": "low",
          }
        )
      )
    );
    expect(res429.ok).toBe(false);
    if (!res429.ok) {
      expect(res429.kind).toBe("rate_limited");
      expect(res429.rateLimit?.retryAfterSeconds).toBe(42);
      expect(res429.rateLimit?.planTier).toBe("pro");
    }
  });

  it("handles network drops gracefully without throwing", async () => {
    const res = await listFolderFiles(
      "123",
      token,
      vi.fn<typeof fetch>().mockRejectedValue(new Error("ECONNRESET"))
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("network_error");
    }
  });

  it("parses numeric and fallback Retry-After values", () => {
    expect(parseRetryAfterSeconds("15")).toBe(15);
    expect(parseRetryAfterSeconds("99999")).toBe(3600);
    expect(parseRetryAfterSeconds(null)).toBe(60);
    expect(parseRetryAfterSeconds("garbage")).toBe(60);
  });
});

describe("safe archive gate", () => {
  it("allows archiving only after a complete, error-free sync of all teams", () => {
    expect(
      shouldArchiveMissingItems({
        allCoreTasksDone: true,
        failedTasksCount: 0,
        hasAccessDeniedOrPartialError: false,
        seenTeamsCount: 2,
        activeTeamsCount: 2,
      })
    ).toBe(true);
  });

  it("blocks archiving on partial sync, 403, failed task, or missing team", () => {
    expect(
      shouldArchiveMissingItems({
        allCoreTasksDone: false,
        failedTasksCount: 0,
        hasAccessDeniedOrPartialError: false,
        seenTeamsCount: 1,
        activeTeamsCount: 1,
      })
    ).toBe(false);

    expect(
      shouldArchiveMissingItems({
        allCoreTasksDone: true,
        failedTasksCount: 0,
        hasAccessDeniedOrPartialError: true,
        seenTeamsCount: 1,
        activeTeamsCount: 1,
      })
    ).toBe(false);

    expect(
      shouldArchiveMissingItems({
        allCoreTasksDone: true,
        failedTasksCount: 1,
        hasAccessDeniedOrPartialError: false,
        seenTeamsCount: 1,
        activeTeamsCount: 1,
      })
    ).toBe(false);

    expect(
      shouldArchiveMissingItems({
        allCoreTasksDone: true,
        failedTasksCount: 0,
        hasAccessDeniedOrPartialError: false,
        seenTeamsCount: 1,
        activeTeamsCount: 2,
      })
    ).toBe(false);
  });
});
