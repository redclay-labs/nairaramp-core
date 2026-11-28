/**
 * Automated Anchor Registry Health & Freshness Verifier
 *
 * Reads every JSON entry in src/registry/anchors/, fetches
 * https://<homeDomain>/.well-known/stellar.toml, checks advertised SEP
 * endpoints + HTTP reachability, and verifies the 90-day verifiedAt window
 * for mainnet anchors.
 *
 * Usage:
 *   node scripts/verify-anchors.mjs
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ANCHORS_DIR = path.resolve(__dirname, "../src/registry/anchors");
const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

const SEP_TOML_KEYS = {
  sep6: "TRANSFER_SERVER",
  sep10: "WEB_AUTH_ENDPOINT",
  sep12: "KYC_SERVER",
  sep24: "TRANSFER_SERVER_SEP0024",
  sep38: "ANCHOR_QUOTE_SERVER",
};

function parseTomlKey(toml, key) {
  const regex = new RegExp(`^\\s*${key}\\s*=\\s*["']([^"']+)["']`, "m");
  const match = toml.match(regex);
  return match ? match[1].trim() : null;
}

async function fetchWithTimeout(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function checkAnchor(anchor) {
  const errors = [];
  const warnings = [];

  // 1. Freshness check (mainnet 90-day guard)
  const verifiedMs = Date.parse(anchor.verifiedAt);
  const ageMs = Date.now() - verifiedMs;
  const daysRemaining = Math.floor((NINETY_DAYS_MS - ageMs) / (24 * 60 * 60 * 1000));
  if (anchor.network === "mainnet") {
    if (Number.isNaN(verifiedMs) || ageMs > NINETY_DAYS_MS) {
      errors.push(`verifiedAt (${anchor.verifiedAt}) is older than 90 days`);
    } else if (daysRemaining <= 14) {
      warnings.push(`verifiedAt expires in ${daysRemaining} days`);
    }
  }

  // 2. Fetch /.well-known/stellar.toml
  const tomlUrl = `https://${anchor.homeDomain}/.well-known/stellar.toml`;
  let tomlText = "";
  try {
    const res = await fetchWithTimeout(tomlUrl);
    if (!res.ok) {
      errors.push(`stellar.toml returned HTTP ${res.status}`);
      return { anchor, daysRemaining, errors, warnings };
    }
    tomlText = await res.text();
  } catch (err) {
    errors.push(`Failed to fetch stellar.toml: ${err instanceof Error ? err.message : String(err)}`);
    return { anchor, daysRemaining, errors, warnings };
  }

  // 3. Check each advertised SEP endpoint
  for (const sep of anchor.seps) {
    const tomlKey = SEP_TOML_KEYS[sep];
    if (!tomlKey) continue;

    const endpoint = parseTomlKey(tomlText, tomlKey);
    if (!endpoint) {
      errors.push(`TOML missing ${tomlKey} for declared ${sep}`);
      continue;
    }

    // Probe /info for SEP-6, SEP-24, SEP-38; probe base URL for SEP-10 / SEP-12
    const probeUrl =
      sep === "sep6" || sep === "sep24" || sep === "sep38"
        ? `${endpoint.replace(/\/+$/, "")}/info`
        : endpoint;

    try {
      const res = await fetchWithTimeout(probeUrl);
      // Auth-gated endpoints (e.g. SEP-10 without ?account, SEP-12 without JWT) commonly return 400/401/403
      const okStatuses =
        sep === "sep10" || sep === "sep12"
          ? [200, 400, 401, 403, 404]
          : [200];
      if (!okStatuses.includes(res.status)) {
        errors.push(`${sep} (${probeUrl}) returned unexpected HTTP ${res.status}`);
      }
    } catch (err) {
      errors.push(`${sep} (${probeUrl}) unreachable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { anchor, daysRemaining, errors, warnings };
}

async function main() {
  const files = (await readdir(ANCHORS_DIR)).filter((f) => f.endsWith(".json")).sort();
  if (files.length === 0) {
    console.error("No anchor JSON files found in", ANCHORS_DIR);
    process.exitCode = 1;
    return;
  }

  console.log(`Verifying ${files.length} registered anchor(s)...\n`);
  let failed = 0;

  for (const file of files) {
    const raw = await readFile(path.join(ANCHORS_DIR, file), "utf8");
    const anchor = JSON.parse(raw);
    const result = await checkAnchor(anchor);

    const status = result.errors.length === 0 ? "PASS" : "FAIL";
    const expiryInfo =
      anchor.network === "mainnet"
        ? `${result.daysRemaining}d left in 90d window`
        : "testnet (no expiry)";

    console.log(
      `[${status}] ${anchor.id} (${anchor.homeDomain}, ${anchor.network}) — ${expiryInfo}`
    );
    for (const w of result.warnings) {
      console.log(`       WARN : ${w}`);
    }
    for (const e of result.errors) {
      console.log(`       ERROR: ${e}`);
    }

    if (result.errors.length > 0) {
      failed++;
    }
  }

  console.log("");
  if (failed > 0) {
    console.error(`${failed} anchor(s) failed verification.`);
    process.exitCode = 1;
  } else {
    console.log("All registered anchors passed verification.");
  }
}

main().catch((err) => {
  console.error("Anchor verification crashed:", err);
  process.exitCode = 1;
});
