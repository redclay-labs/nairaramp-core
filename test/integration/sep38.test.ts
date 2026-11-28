import { describe, it, expect } from "vitest";
import { createRamp, getAnchor, keypairSigner } from "../../src/index.js";
import { createFundedTestAccount } from "./helpers.js";

const shouldRun = process.env.RUN_INTEGRATION === "1";

describe.skipIf(!shouldRun)("SEP-38 integration test", () => {
  it("reads SEP-38 info first, queries /prices, and requests indicative + firm quotes", async () => {
    const anchorEntry = getAnchor("sdf-testanchor");
    expect(anchorEntry.seps).toContain("sep38");

    // 1. Fund test account for keypair signer
    const secret = await createFundedTestAccount();
    const ramp = createRamp({
      network: "testnet",
      anchorId: "sdf-testanchor",
      signer: keypairSigner(secret),
    });

    // 2. Read SEP-38 /info via ramp.getQuoteInfo()
    const sep38Info = await ramp.getQuoteInfo();

    expect(sep38Info).toBeDefined();
    expect(Array.isArray(sep38Info.assets)).toBe(true);
    expect(sep38Info.assets.length).toBeGreaterThan(0);

    // 3. Select a pair listed in /info (e.g. stellar:SRT:... and iso4217:USD)
    const stellarAsset = sep38Info.assets.find((a) =>
      a.asset.startsWith("stellar:SRT:")
    );
    const fiatAsset = sep38Info.assets.find((a) =>
      a.asset.startsWith("iso4217:USD")
    );

    expect(stellarAsset).toBeDefined();
    expect(fiatAsset).toBeDefined();

    const sellAsset = stellarAsset!.asset;
    const buyAsset = fiatAsset!.asset;

    // 4. Query SEP-38 /prices via ramp.getPrices()
    const prices = await ramp.getPrices({
      sellAsset,
      sellAmount: "5",
    });
    expect(Array.isArray(prices)).toBe(true);
    expect(prices.length).toBeGreaterThan(0);
    expect(typeof prices[0]?.price).toBe("string");

    // 5. Request price quote for the listed pair
    const quote = await ramp.getPrice({
      sellAsset,
      buyAsset,
      sellAmount: "5",
    });

    expect(quote).toBeDefined();
    expect(quote.sellAsset).toBe(sellAsset);
    expect(quote.buyAsset).toBe(buyAsset);
    expect(typeof quote.price).toBe("string");
    expect(typeof quote.sellAmount).toBe("string");
    expect(typeof quote.buyAmount).toBe("string");
    expect(typeof quote.totalFee).toBe("string");
    expect(typeof quote.feeAsset).toBe("string");

    expect(Number(quote.price)).toBeGreaterThan(0);
    expect(Number(quote.buyAmount)).toBeGreaterThan(0);

    // 5. Request a binding firm quote and fetch it back by ID
    const firmQuote = await ramp.requestQuote({
      sellAsset,
      buyAsset,
      sellAmount: "5",
      context: "sep6",
    });

    expect(typeof firmQuote.id).toBe("string");
    expect(firmQuote.id.length).toBeGreaterThan(0);
    expect(Date.parse(firmQuote.expiresAt)).toBeGreaterThan(Date.now());
    expect(Number(firmQuote.price)).toBeGreaterThan(0);
    expect(Number(firmQuote.totalPrice)).toBeGreaterThan(0);

    const fetched = await ramp.getQuote(firmQuote.id);
    expect(fetched.id).toBe(firmQuote.id);
    expect(fetched.sellAsset).toBe(firmQuote.sellAsset);
    expect(fetched.buyAsset).toBe(firmQuote.buyAsset);
  });
});

