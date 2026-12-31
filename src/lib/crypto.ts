import "server-only";
import crypto from "node:crypto";

const ENVELOPE_VERSION = "v1";
const IV_LENGTH_BYTES = 12; // Recommended length for AES-256-GCM
const KEY_LENGTH_BYTES = 32;

function parseEncryptionKey(raw: string | undefined): Buffer {
  if (!raw || !raw.trim()) {
    throw new Error(
      "TOKEN_ENCRYPTION_KEY is missing. Provide a 32-byte base64 or 64-character hex secret."
    );
  }
  const trimmed = raw.trim();

  // Support 64-char hex or base64-encoded 32-byte key
  let buf: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    buf = Buffer.from(trimmed, "hex");
  } else {
    buf = Buffer.from(trimmed, "base64");
  }

  if (buf.length !== KEY_LENGTH_BYTES) {
    throw new Error(
      `TOKEN_ENCRYPTION_KEY must decode to exactly ${KEY_LENGTH_BYTES} bytes (got ${buf.length}).`
    );
  }
  return buf;
}

export function encryptToken(
  plaintext: string,
  keyOverride?: string
): string {
  const key = parseEncryptionKey(keyOverride ?? process.env.TOKEN_ENCRYPTION_KEY);
  const iv = crypto.randomBytes(IV_LENGTH_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    ENVELOPE_VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

export function decryptToken(
  envelope: string,
  keyOverride?: string
): string {
  const key = parseEncryptionKey(keyOverride ?? process.env.TOKEN_ENCRYPTION_KEY);
  const parts = envelope.split(":");
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new Error("Invalid encrypted token envelope format.");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error("Malformed encrypted token envelope components.");
  }

  const iv = Buffer.from(ivB64, "base64url");
  const authTag = Buffer.from(tagB64, "base64url");
  const ciphertext = Buffer.from(dataB64, "base64url");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString("utf8");
}

/** Safe display fingerprint — exposes only the last 4 characters. */
export function makeTokenFingerprint(token: string): string {
  const clean = token.trim();
  if (clean.length <= 4) return "••••";
  return `••••${clean.slice(-4)}`;
}

/** Constant-time string comparison for secrets such as CRON_SECRET. */
export function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Compare against itself to keep timing characteristics consistent
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}
