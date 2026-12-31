import "server-only";
import { sanitizeErrorMessage } from "@/lib/utils";
import type { EditorType } from "@/types/database";

const FIGMA_API_BASE = "https://api.figma.com";
const DEFAULT_TIMEOUT_MS = 15_000;

export interface FigmaFolderDto {
  id: string;
  name: string;
  parent_folder_id: string | null;
  sharing_audience_control?: string | null;
  created_at?: string | null;
}

export interface FigmaFileDto {
  key: string;
  name: string;
  thumbnail_url?: string | null;
  last_modified?: string | null;
  editor_type?: string | null;
  branches?: Array<{
    key: string;
    name: string;
    thumbnail_url?: string | null;
    last_modified?: string | null;
  }>;
}

export interface FigmaRateLimitInfo {
  retryAfterSeconds: number;
  planTier?: string;
  rateLimitType?: string;
  upgradeLink?: string;
}

export type FigmaApiResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      kind:
        | "unauthorized"
        | "forbidden"
        | "not_found"
        | "rate_limited"
        | "network_error"
        | "http_error";
      status?: number;
      message: string;
      rateLimit?: FigmaRateLimitInfo;
    };

/** Parses Retry-After header (supports integer seconds or HTTP date). */
export function parseRetryAfterSeconds(headerValue: string | null): number {
  if (!headerValue) return 60;
  const trimmed = headerValue.trim();
  const asNumber = Number(trimmed);
  if (Number.isFinite(asNumber) && asNumber > 0) {
    return Math.min(Math.ceil(asNumber), 3600);
  }
  const asDate = Date.parse(trimmed);
  if (!Number.isNaN(asDate)) {
    const diffSec = Math.ceil((asDate - Date.now()) / 1000);
    return Math.max(5, Math.min(diffSec, 3600));
  }
  return 60;
}

export function normalizeEditorType(raw?: string | null): EditorType {
  switch (raw?.toLowerCase()) {
    case "figma":
    case "design":
      return "design";
    case "figjam":
    case "board":
      return "figjam";
    case "slides":
    case "deck":
      return "slides";
    default:
      return "design";
  }
}

async function figmaFetch<T>(
  path: string,
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<FigmaApiResult<T>> {
  let response: Response;
  try {
    response = await fetchImpl(`${FIGMA_API_BASE}${path}`, {
      method: "GET",
      headers: {
        "X-Figma-Token": token,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
  } catch (err) {
    return {
      ok: false,
      kind: "network_error",
      message: sanitizeErrorMessage(err) || "Network error contacting Figma API.",
    };
  }

  if (response.ok) {
    try {
      const json = (await response.json()) as T;
      return { ok: true, data: json };
    } catch {
      return {
        ok: false,
        kind: "http_error",
        status: response.status,
        message: "Figma API returned invalid JSON.",
      };
    }
  }

  const status = response.status;
  if (status === 401) {
    return {
      ok: false,
      kind: "unauthorized",
      status,
      message: "Figma rejected this token (401). It may be invalid, revoked, or expired.",
    };
  }
  if (status === 403) {
    return {
      ok: false,
      kind: "forbidden",
      status,
      message:
        "Access denied (403). Confirm the token has the `folders:read` scope and can view this team or folder.",
    };
  }
  if (status === 404) {
    return {
      ok: false,
      kind: "not_found",
      status,
      message:
        "Not found (404). Verify the team/folder ID and that nested folders (v2 API) are enabled on your Figma plan.",
    };
  }
  if (status === 429) {
    const retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("retry-after"));
    return {
      ok: false,
      kind: "rate_limited",
      status,
      message: `Figma rate limit hit (429). Retry after ${retryAfterSeconds}s.`,
      rateLimit: {
        retryAfterSeconds,
        planTier: response.headers.get("x-figma-plan-tier") ?? undefined,
        rateLimitType: response.headers.get("x-figma-rate-limit-type") ?? undefined,
        upgradeLink: response.headers.get("x-figma-upgrade-link") ?? undefined,
      },
    };
  }

  let bodyHint = "";
  try {
    const txt = await response.text();
    bodyHint = txt.slice(0, 200);
  } catch {
    // ignore
  }

  return {
    ok: false,
    kind: "http_error",
    status,
    message: sanitizeErrorMessage(`Figma API error (${status})${bodyHint ? `: ${bodyHint}` : ""}`),
  };
}

/** GET /v1/teams/:team_id (best-effort metadata lookup to auto-fill team name) */
export async function getTeamMetadata(
  teamId: string,
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<FigmaApiResult<{ id?: string; name?: string }>> {
  if (!/^\d+$/.test(teamId)) {
    return {
      ok: false,
      kind: "http_error",
      status: 400,
      message: "Invalid Figma team ID format.",
    };
  }
  return figmaFetch<{ id?: string; name?: string }>(
    `/v1/teams/${encodeURIComponent(teamId)}`,
    token,
    fetchImpl
  );
}

/** GET /v2/teams/:team_id/folders (replaces deprecated /v1 projects endpoint) */
export async function listTeamFolders(
  teamId: string,
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<FigmaApiResult<{ folders: FigmaFolderDto[] }>> {
  if (!/^\d+$/.test(teamId)) {
    return {
      ok: false,
      kind: "http_error",
      status: 400,
      message: "Invalid Figma team ID format.",
    };
  }
  return figmaFetch<{ folders: FigmaFolderDto[] }>(
    `/v2/teams/${encodeURIComponent(teamId)}/folders`,
    token,
    fetchImpl
  );
}

/** GET /v2/folders/:folder_id/folders */
export async function listSubfolders(
  folderId: string,
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<FigmaApiResult<{ folders: FigmaFolderDto[] }>> {
  return figmaFetch<{ folders: FigmaFolderDto[] }>(
    `/v2/folders/${encodeURIComponent(folderId)}/folders`,
    token,
    fetchImpl
  );
}

/** GET /v2/folders/:folder_id/files */
export async function listFolderFiles(
  folderId: string,
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<FigmaApiResult<{ name?: string; files: FigmaFileDto[] }>> {
  return figmaFetch<{ name?: string; files: FigmaFileDto[] }>(
    `/v2/folders/${encodeURIComponent(folderId)}/files`,
    token,
    fetchImpl
  );
}
