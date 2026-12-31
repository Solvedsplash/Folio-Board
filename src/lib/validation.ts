import { z } from "zod";
import { extractTeamId } from "@/lib/figma-urls";

export const uuidSchema = z.string().uuid();

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("Enter a valid email address.")
  .max(254);

export const teamIdInputSchema = z
  .string()
  .trim()
  .min(1, "Enter a Figma team ID or team URL.")
  .transform((val, ctx) => {
    const extracted = extractTeamId(val);
    if (!extracted) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Could not find a numeric Figma team ID. Paste the ID or URL like https://www.figma.com/files/team/123456789/...",
      });
      return z.NEVER;
    }
    return extracted;
  });

export const createConnectionSchema = z.object({
  label: z.string().trim().min(1, "Give this connection a short label.").max(120),
  teamId: teamIdInputSchema,
  token: z
    .string()
    .trim()
    .min(10, "Paste a valid Figma personal access token.")
    .max(500),
  expiresAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format for the token expiry date."),
});

export const bulkConnectSchema = z.object({
  token: z
    .string()
    .trim()
    .min(10, "Paste a valid Figma personal access token.")
    .max(500),
  expiresAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format for the token expiry date."),
  teamsInput: z
    .string()
    .trim()
    .min(1, "Paste at least one Figma team URL or numeric team ID.")
    .max(20000, "Too many entries in one batch."),
  autoSelectAllFolders: z.boolean().optional().default(false),
});

export const rotateTokenSchema = z.object({
  token: z
    .string()
    .trim()
    .min(10, "Paste a valid Figma personal access token.")
    .max(500),
  expiresAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format for the token expiry date."),
});

export const folderSelectionSchema = z.object({
  selectedFolderIds: z.array(uuidSchema).max(500),
});

export const inviteUserSchema = z.object({
  email: emailSchema,
  displayName: z.string().trim().max(80).optional().or(z.literal("")),
  role: z.enum(["admin", "viewer"]),
});

export const updateUserRoleSchema = z.object({
  role: z.enum(["admin", "viewer"]),
});

export const linkPreferenceSchema = z.object({
  linkPreference: z.enum(["ask", "desktop", "browser"]),
});

export const createNoteSchema = z.object({
  targetType: z.enum(["folder", "file"]),
  targetFigmaId: z.string().trim().min(1).max(200),
  body: z
    .string()
    .trim()
    .min(1, "Note cannot be empty.")
    .max(10000, "Note must be 10,000 characters or fewer."),
});

export const updateNoteSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, "Note cannot be empty.")
    .max(10000, "Note must be 10,000 characters or fewer."),
  version: z.number().int().min(1),
});

export const reorderColumnsSchema = z.object({
  folderIds: z.array(uuidSchema).min(1).max(500),
});

export const reorderCardsSchema = z.object({
  folderId: uuidSchema,
  fileIds: z.array(uuidSchema).max(2000),
});
