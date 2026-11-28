/**
 * 5-Minute End-to-End Stellar Testnet Quickstart for @nairaramp/core
 *
 * Run with:
 *   pnpm build && node examples/testnet-quickstart.mjs
 *
 * What this script proves against live Stellar Testnet (testanchor.stellar.org):
 *   1. Generates an ephemeral testnet keypair and funds it via Friendbot
 *   2. Submits a Horizon changeTrust transaction for SRT
 *   3. Authenticates with SEP-10 (challenge signing + JWT caching)
 *   4. Queries SEP-24 /info and SEP-38 indicative + firm quotes
 *   5. Initiates a SEP-24 hosted deposit, reads transaction status, and lists history
 */

import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import {
  createRamp,
  getAnchor,
  isNairaRampError,
  keypairSigner,
  VERSION,
} from "../dist/index.js";

const HORIZON_TESTNET = "https://horizon-testnet.stellar.org";

async function fundViaFriendbot(publicKey) {
  const res = await fetch(
    `https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`
  );
  if (!res.ok) {
    throw new Error(`Friendbot funding failed with HTTP ${res.status}`);
  }
}

async function addTrustline(keypair, assetCode, issuer) {
  const server = new Horizon.Server(HORIZON_TESTNET);
  const account = await server.loadAccount(keypair.publicKey());
  const baseFee = await server.fetchBaseFee();

  const tx = new TransactionBuilder(account, {
    fee: String(baseFee),
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.changeTrust({
        asset: new Asset(assetCode, issuer),
      })
    )
    .setTimeout(30)
    .build();

  tx.sign(keypair);
  const result = await server.submitTransaction(tx);
  return result.hash;
}

async function main() {
  console.log(`=== @nairaramp/core v${VERSION} — Stellar Testnet Quickstart ===\n`);

  // 1. Create and fund an ephemeral testnet account
  const kp = Keypair.random();
  console.log(`[1/6] Ephemeral testnet account: ${kp.publicKey()}`);
  await fundViaFriendbot(kp.publicKey());
  console.log("      Funded via Friendbot.");

  // 2. Look up anchor metadata and establish SRT trustline
  const anchor = getAnchor("sdf-testanchor");
  const srt = anchor.assets.find((a) => a.code === "SRT");
  if (!srt) {
    throw new Error("SRT asset not found in sdf-testanchor registry entry");
  }
  const trustHash = await addTrustline(kp, srt.code, srt.issuer);
  console.log(`[2/6] Added SRT trustline (Horizon tx: ${trustHash})`);

  // 3. Create Ramp client and run SEP-10 authentication
  const ramp = createRamp({
    network: "testnet",
    anchorId: "sdf-testanchor",
    signer: keypairSigner(kp.secret()),
  });

  const jwt = await ramp.authenticate();
  console.log(
    `[3/6] SEP-10 authenticated with ${ramp.anchor.homeDomain} (JWT segments: ${jwt.split(".").length})`
  );

  // 4. Inspect SEP-24 /info
  const info = await ramp.getAnchorInfo();
  const depositAssets = Object.keys(info.deposit ?? {});
  console.log(
    `[4/6] SEP-24 /info deposit assets: ${depositAssets.join(", ")}`
  );

  // 5. Fetch SEP-38 indicative price and binding firm quote
  const sellAsset = `stellar:${srt.code}:${srt.issuer}`;
  const buyAsset = "iso4217:USD";
  const indicative = await ramp.getPrice({
    sellAsset,
    buyAsset,
    sellAmount: "10",
  });
  console.log(
    `[5/6] SEP-38 indicative price: 10 SRT -> ${indicative.buyAmount} USD (rate: ${indicative.price}, fee: ${indicative.totalFee})`
  );

  const firm = await ramp.requestQuote({
    sellAsset,
    buyAsset,
    sellAmount: "10",
    context: "sep6",
  });
  console.log(
    `      SEP-38 firm quote ID: ${firm.id} (expires: ${firm.expiresAt})`
  );

  // 6. Start a SEP-24 deposit, inspect status, and query history
  const deposit = await ramp.deposit({ assetCode: "SRT", amount: "10" });
  const tx = await ramp.getTransaction(deposit.id);
  const history = await ramp.getTransactions({
    assetCode: "SRT",
    kind: "deposit",
    limit: 5,
  });

  console.log(`[6/6] SEP-24 deposit initiated:`);
  console.log(`      Transaction ID : ${deposit.id}`);
  console.log(`      Status         : ${tx.status}`);
  console.log(`      History count  : ${history.length}`);
  console.log(`      Interactive URL: ${deposit.url}\n`);
  console.log("Done! Open the Interactive URL above in a browser to complete the testnet deposit.");
}

main().catch((err) => {
  if (isNairaRampError(err)) {
    console.error(`NairaRampError [${err.code}]: ${err.message}`);
  } else {
    console.error("Unexpected error:", err);
  }
  process.exitCode = 1;
});
