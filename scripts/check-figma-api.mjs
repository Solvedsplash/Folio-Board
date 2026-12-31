#!/usr/bin/env node
/**
 * Gate script: verifies Figma REST API v2 folders access before relying on the app.
 *
 * Usage (Windows PowerShell):
 *   $env:FIGMA_TEST_TOKEN="figd_..."
 *   $env:FIGMA_TEST_TEAM_ID="1234567890"
 *   node scripts/check-figma-api.mjs
 *
 * Usage (macOS / Linux):
 *   FIGMA_TEST_TOKEN="figd_..." FIGMA_TEST_TEAM_ID="1234567890" node scripts/check-figma-api.mjs
 *
 * Security: Never logs or prints the token. Reads strictly from environment variables.
 */

const FIGMA_API_BASE = "https://api.figma.com";

const token = process.env.FIGMA_TEST_TOKEN?.trim();
const teamId = process.env.FIGMA_TEST_TEAM_ID?.trim();

function fail(message, exitCode = 1) {
  console.error(`\n[GATE FAILED] ${message}\n`);
  process.exit(exitCode);
}

function redactHeaders(headers) {
  const interesting = [
    "retry-after",
    "x-figma-plan-tier",
    "x-figma-rate-limit-type",
    "x-figma-upgrade-link",
  ];
  const out = {};
  for (const key of interesting) {
    const val = headers.get(key);
    if (val) out[key] = val;
  }
  return out;
}

async function figmaGet(path) {
  const res = await fetch(`${FIGMA_API_BASE}${path}`, {
    method: "GET",
    headers: {
      "X-Figma-Token": token,
      Accept: "application/json",
    },
  });

  const rateHeaders = redactHeaders(res.headers);
  let bodyText = "";
  let json = null;

  try {
    bodyText = await res.text();
    json = bodyText ? JSON.parse(bodyText) : null;
  } catch {
    // Keep non-JSON text safe and truncated
  }

  return {
    ok: res.ok,
    status: res.status,
    statusText: res.statusText,
    rateHeaders,
    json,
    bodyPreview: bodyText.slice(0, 400),
  };
}

async function main() {
  if (!token || !teamId) {
    console.log("Figma API Gate Check");
    console.log("--------------------");
    console.log(`FIGMA_TEST_TOKEN:   ${token ? "SET (redacted)" : "UNSET"}`);
    console.log(`FIGMA_TEST_TEAM_ID: ${teamId ? "SET" : "UNSET"}`);
    console.log(
      "\nTo run this live gate check, set both environment variables in your shell and re-run:\n" +
        '  $env:FIGMA_TEST_TOKEN="your_pat_with_folders_read"\n' +
        '  $env:FIGMA_TEST_TEAM_ID="your_numeric_team_id"\n' +
        "  node scripts/check-figma-api.mjs\n" +
        "\nFind your team ID in the Figma URL: https://www.figma.com/files/team/<TEAM_ID>/..."
    );
    process.exit(2);
  }

  if (!/^\d+$/.test(teamId)) {
    fail(
      `FIGMA_TEST_TEAM_ID ("${teamId}") does not look like a numeric Figma team ID. ` +
        "Copy the digits after /files/team/ in your Figma URL."
    );
  }

  console.log(`1) Calling GET /v2/teams/${teamId}/folders ...`);
  const foldersRes = await figmaGet(`/v2/teams/${teamId}/folders`);
  console.log(`   Status: ${foldersRes.status} ${foldersRes.statusText}`);
  if (Object.keys(foldersRes.rateHeaders).length > 0) {
    console.log("   Headers:", JSON.stringify(foldersRes.rateHeaders, null, 2));
  }

  if (foldersRes.status === 403 || foldersRes.status === 404) {
    console.log("\nWhy this likely happened:");
    if (foldersRes.status === 403) {
      console.log(
        "- The token may be missing the `folders:read` scope (public OAuth apps cannot use it; use a Personal Access Token).\n" +
          "- The token owner may not have access to this team, or the token may be expired (PATs last max 90 days).\n" +
          "- On some plans, nested folders / v2 folder endpoints may not be enabled."
      );
    } else {
      console.log(
        "- The team ID may be incorrect, or your Figma plan may not have nested folders enabled (v2 folders endpoints).\n" +
          "- Confirm the numeric team ID from https://www.figma.com/files/team/<TEAM_ID>/..."
      );
    }
    console.log("\nOptions:");
    console.log(
      "1. Re-create a Personal Access Token in Figma Settings > Security with `folders:read` enabled.\n" +
        "2. Confirm you are copying the team ID from a team you can open in Figma.\n" +
        "3. Check whether your plan has nested folders enabled (v2 endpoints require it)."
    );
    fail(`Figma API returned ${foldersRes.status}: ${foldersRes.bodyPreview}`);
  }

  if (foldersRes.status === 429) {
    fail(
      `Rate limited (429). Retry-After: ${foldersRes.rateHeaders["retry-after"] ?? "not provided"}. ` +
        "Folder endpoints can be as low as 5 requests/minute on View/Collab seats."
    );
  }

  if (!foldersRes.ok) {
    fail(`Unexpected HTTP ${foldersRes.status}: ${foldersRes.bodyPreview}`);
  }

  const folders = Array.isArray(foldersRes.json?.folders) ? foldersRes.json.folders : [];
  console.log(`\n   Success! Found ${folders.length} top-level folder(s):`);
  for (const folder of folders.slice(0, 20)) {
    console.log(
      `   - [${folder.id}] ${folder.name} (sharing: ${folder.sharing_audience_control ?? "unknown"})`
    );
  }
  if (folders.length > 20) {
    console.log(`   ... and ${folders.length - 20} more.`);
  }

  if (folders.length === 0) {
    console.log("\nNo top-level folders returned. Gate passed for team endpoint; no folder files to inspect.");
    return;
  }

  const firstFolder = folders[0];
  console.log(`\n2) Calling GET /v2/folders/${firstFolder.id}/files (folder: "${firstFolder.name}") ...`);
  const filesRes = await figmaGet(`/v2/folders/${firstFolder.id}/files`);
  console.log(`   Status: ${filesRes.status} ${filesRes.statusText}`);
  if (Object.keys(filesRes.rateHeaders).length > 0) {
    console.log("   Headers:", JSON.stringify(filesRes.rateHeaders, null, 2));
  }

  if (!filesRes.ok) {
    fail(`Files endpoint returned HTTP ${filesRes.status}: ${filesRes.bodyPreview}`);
  }

  const files = Array.isArray(filesRes.json?.files) ? filesRes.json.files : [];
  console.log(`\n   Success! Folder "${filesRes.json?.name ?? firstFolder.name}" contains ${files.length} direct file(s):`);
  for (const file of files.slice(0, 20)) {
    console.log(
      `   - [${file.key}] ${file.name} (last_modified: ${file.last_modified ?? "unknown"}, thumbnail: ${file.thumbnail_url ? "yes" : "no"})`
    );
  }
  if (files.length > 20) {
    console.log(`   ... and ${files.length - 20} more.`);
  }

  console.log("\n[GATE PASSED] Both v2 folders and v2 folder files endpoints responded cleanly.");
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : "Unknown network error");
});
