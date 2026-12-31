import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import {
  decryptToken,
  encryptToken,
  makeTokenFingerprint,
  safeEqualStrings,
} from "@/lib/crypto";
import {
  buildFigmaDesktopUrl,
  buildFigmaWebUrl,
  extractTeamId,
  isSafeImageUrl,
  parseBulkTeamEntries,
} from "@/lib/figma-urls";
import { sanitizeErrorMessage } from "@/lib/utils";
import {
  createConnectionSchema,
  createNoteSchema,
  inviteUserSchema,
  updateNoteSchema,
} from "@/lib/validation";

describe("crypto & secret handling", () => {
  const base64Key = crypto.randomBytes(32).toString("base64");
  const hexKey = crypto.randomBytes(32).toString("hex");
  const sampleToken = "figd_superSecretTestToken1234567890";

  it("encrypts and decrypts cleanly with a 32-byte base64 key", () => {
    const encrypted = encryptToken(sampleToken, base64Key);
    expect(encrypted).toMatch(/^v1:/);
    expect(encrypted).not.toContain(sampleToken);
    expect(decryptToken(encrypted, base64Key)).toBe(sampleToken);
  });

  it("encrypts and decrypts cleanly with a 64-char hex key", () => {
    const encrypted = encryptToken(sampleToken, hexKey);
    expect(decryptToken(encrypted, hexKey)).toBe(sampleToken);
  });

  it("produces unique ciphertext on each encryption (random IV)", () => {
    const a = encryptToken(sampleToken, base64Key);
    const b = encryptToken(sampleToken, base64Key);
    expect(a).not.toBe(b);
  });

  it("rejects tampered ciphertext", () => {
    const encrypted = encryptToken(sampleToken, base64Key);
    const parts = encrypted.split(":");
    parts[3] = `${parts[3]}x`;
    expect(() => decryptToken(parts.join(":"), base64Key)).toThrow();
  });

  it("rejects wrong-length encryption keys", () => {
    expect(() => encryptToken(sampleToken, "too-short")).toThrow(/32 bytes/);
  });

  it("masks tokens to last 4 characters only", () => {
    expect(makeTokenFingerprint(sampleToken)).toBe("••••7890");
    expect(makeTokenFingerprint("ab")).toBe("••••");
  });

  it("compares secrets with safeEqualStrings", () => {
    expect(safeEqualStrings("Bearer secret123", "Bearer secret123")).toBe(true);
    expect(safeEqualStrings("Bearer secret123", "Bearer secret124")).toBe(false);
    expect(safeEqualStrings("short", "much-longer-secret")).toBe(false);
  });

  it("redacts sensitive token patterns in error messages", () => {
    const leaked =
      "Failed with figd_ABCDEFGH12345678 and Bearer tok_xyz and sb_secret_0987654321 and X-Figma-Token: abc";
    const safe = sanitizeErrorMessage(leaked);
    expect(safe).not.toContain("figd_ABCDEFGH12345678");
    expect(safe).not.toContain("tok_xyz");
    expect(safe).not.toContain("sb_secret_0987654321");
    expect(safe).toContain("[REDACTED_FIGMA_TOKEN]");
    expect(safe).toContain("[REDACTED_SUPABASE_KEY]");
  });
});

describe("Figma URL builders & safety", () => {
  it("builds web and desktop links for design, figjam, and slides", () => {
    expect(buildFigmaWebUrl("abc123", "Design System v2", "design")).toBe(
      "https://www.figma.com/design/abc123/Design-System-v2"
    );
    expect(buildFigmaWebUrl("xyz999", "Sprint Retro", "figjam")).toBe(
      "https://www.figma.com/board/xyz999/Sprint-Retro"
    );
    expect(buildFigmaDesktopUrl("abc123", "Design System v2", "design")).toBe(
      "figma://design/abc123/Design-System-v2"
    );
    expect(buildFigmaDesktopUrl("sl1", "Q4 Deck", "slides")).toBe(
      "figma://slides/sl1/Q4-Deck"
    );
  });

  it("extracts numeric team ID from raw IDs and full URLs", () => {
    expect(extractTeamId("1234567890123")).toBe("1234567890123");
    expect(
      extractTeamId("https://www.figma.com/files/team/9876543210/Product-Design")
    ).toBe("9876543210");
    expect(extractTeamId("not-a-team")).toBeNull();
  });

  it("blocks non-http(s) image URLs", () => {
    expect(isSafeImageUrl("https://s3-alpha.figma.com/thumb.png")).toBe(true);
    expect(isSafeImageUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeImageUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(isSafeImageUrl(null)).toBe(false);
  });

  it("parses, deduplicates, and flags invalid bulk team entries", () => {
    const res = parseBulkTeamEntries(
      [
        "https://www.figma.com/files/team/1111111111/Dialaxy-Website-V3.1",
        "https://www.figma.com/files/9999/team/2222222222/Ozone-Design-System",
        "1111111111", // duplicate
        "3333333333, not-a-team-link",
      ].join("\n")
    );
    expect(res.valid).toHaveLength(3);
    expect(res.valid.map((v) => v.teamId)).toEqual([
      "1111111111",
      "2222222222",
      "3333333333",
    ]);
    expect(res.valid[0]?.suggestedLabel).toBe("Dialaxy Website V3.1");
    expect(res.valid[1]?.suggestedLabel).toBe("Ozone Design System");
    expect(res.duplicatesRemoved).toBe(1);
    expect(res.invalid).toEqual(["not-a-team-link"]);
  });
});

describe("input validation", () => {
  it("parses valid connection input with URL team ID", () => {
    const res = createConnectionSchema.safeParse({
      label: "Main Team",
      teamId: "https://www.figma.com/files/team/1122334455/Core",
      token: "figd_1234567890abcdefghij",
      expiresAt: "2027-03-01",
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.teamId).toBe("1122334455");
    }
  });

  it("rejects empty or oversized notes and bad version numbers", () => {
    expect(
      createNoteSchema.safeParse({
        targetType: "file",
        targetFigmaId: "abc",
        body: "   ",
      }).success
    ).toBe(false);

    expect(
      updateNoteSchema.safeParse({
        body: "Updated note",
        version: 0,
      }).success
    ).toBe(false);
  });

  it("normalizes invited emails to lowercase", () => {
    const res = inviteUserSchema.safeParse({
      email: "  Designer@Company.COM ",
      role: "viewer",
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.email).toBe("designer@company.com");
    }
  });
});
