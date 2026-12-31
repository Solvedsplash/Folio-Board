import type { EditorType } from "@/types/database";

function slugifyFigmaName(name: string): string {
  return (
    name
      .trim()
      .replace(/[^a-zA-Z0-9\s-]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 80) || "Untitled"
  );
}

/**
 * Maps editor type to the official Figma URL path segment.
 * - design -> /design/
 * - figjam -> /board/
 * - slides -> /slides/
 * - unknown -> /file/ (legacy redirect still resolves to correct editor)
 */
export function getFigmaFilePathSegment(editorType: EditorType = "design"): string {
  switch (editorType) {
    case "design":
      return "design";
    case "figjam":
      return "board";
    case "slides":
      return "slides";
    default:
      return "file";
  }
}

export function buildFigmaWebUrl(
  fileKey: string,
  name: string,
  editorType: EditorType = "design"
): string {
  const safeKey = encodeURIComponent(fileKey.trim());
  const slug = encodeURIComponent(slugifyFigmaName(name));
  const segment = getFigmaFilePathSegment(editorType);
  return `https://www.figma.com/${segment}/${safeKey}/${slug}`;
}

/**
 * Builds the `figma://` desktop app deep link.
 * Note: browsers cannot reliably detect whether Figma desktop is installed,
 * so the UI must always keep a "Continue in browser" option visible.
 */
export function buildFigmaDesktopUrl(
  fileKey: string,
  name: string,
  editorType: EditorType = "design"
): string {
  const safeKey = encodeURIComponent(fileKey.trim());
  const slug = encodeURIComponent(slugifyFigmaName(name));
  const segment = getFigmaFilePathSegment(editorType);
  return `figma://${segment}/${safeKey}/${slug}`;
}

/**
 * Best-effort Figma team URL.
 * Verified: Figma has no REST API endpoint listing a user's teams, so admins
 * supply the numeric team ID from `https://www.figma.com/files/team/<TEAM_ID>/...`.
 */
export function buildFigmaTeamUrl(teamId: string): string {
  return `https://www.figma.com/files/team/${encodeURIComponent(teamId.trim())}`;
}

/**
 * Extracts a numeric Figma team ID from either a raw ID or a pasted Figma team URL.
 */
export function extractTeamId(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{4,30}$/.test(trimmed)) return trimmed;

  try {
    const url = new URL(trimmed);
    const match = url.pathname.match(/\/team\/(\d{4,30})/);
    if (match?.[1]) return match[1];
  } catch {
    // Not a full URL; check loose pattern
    const loose = trimmed.match(/team\/(\d{4,30})/);
    if (loose?.[1]) return loose[1];
  }
  return null;
}

/**
 * Extracts a friendly fallback label from a pasted Figma team URL slug.
 */
function extractTeamSlugLabel(input: string, teamId: string): string {
  try {
    const url = new URL(input.trim());
    const match = url.pathname.match(/\/team\/\d{4,30}\/([^/]+)/);
    if (match?.[1]) {
      const decoded = decodeURIComponent(match[1])
        .replace(/[-_]+/g, " ")
        .trim();
      if (decoded.length > 0) return decoded.slice(0, 120);
    }
  } catch {
    // ignore non-URL entries
  }
  return `Team ${teamId}`;
}

export interface ParsedBulkTeamEntry {
  teamId: string;
  source: string;
  suggestedLabel: string;
}

export interface BulkTeamParseResult {
  valid: ParsedBulkTeamEntry[];
  invalid: string[];
  duplicatesRemoved: number;
}

/**
 * Parses bulk-pasted team URLs or numeric team IDs (newline, comma, or space separated).
 * Deduplicates by numeric team ID and flags malformed entries clearly.
 */
export function parseBulkTeamEntries(raw: string): BulkTeamParseResult {
  const tokens = raw
    .split(/[\r\n,;]+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const seen = new Set<string>();
  const valid: ParsedBulkTeamEntry[] = [];
  const invalid: string[] = [];
  let duplicatesRemoved = 0;

  for (const token of tokens) {
    // Also allow multiple whitespace-separated items on one line
    const parts = token.split(/\s+/).filter(Boolean);
    for (const part of parts) {
      const teamId = extractTeamId(part);
      if (!teamId) {
        invalid.push(part);
        continue;
      }
      if (seen.has(teamId)) {
        duplicatesRemoved += 1;
        continue;
      }
      seen.add(teamId);
      valid.push({
        teamId,
        source: part,
        suggestedLabel: extractTeamSlugLabel(part, teamId),
      });
    }
  }

  return { valid, invalid, duplicatesRemoved };
}

/**
 * Only allows http/https URLs for external rendering to prevent javascript:/data: injection.
 */
export function isSafeImageUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
