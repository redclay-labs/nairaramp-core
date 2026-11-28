import { describe, it, expect } from "vitest";
import {
  createRamp,
  getAnchor,
  isNairaRampError,
  keypairSigner,
} from "../../src/index.js";
import { addTrustline, createFundedTestAccount } from "./helpers.js";

describe.skipIf(process.env.RUN_INTEGRATION !== "1")(
  "SEP-6 live integration",
  () => {
    it(
      "executes SEP-6 deposit against sdf-testanchor after SEP-12 KYC",
      async () => {
        const secret = await createFundedTestAccount();
        const anchor = getAnchor("sdf-testanchor");
        const srtAsset = anchor.assets.find((a) => a.code === "SRT");
        if (!srtAsset) {
          throw new Error("SRT asset not found in sdf-testanchor");
        }

        await addTrustline(secret, srtAsset.code, srtAsset.issuer);

        const ramp = createRamp({
          network: "testnet",
          anchorId: "sdf-testanchor",
          signer: keypairSigner(secret),
        });

        // Register basic SEP-12 customer first
        const kyc = await ramp.putKyc({
          fields: {
            first_name: "Ada",
            last_name: "Lovelace",
            email_address: `nairaramp-sep6-${Date.now()}@example.com`,
          },
        });

        try {
          const depositRes = await ramp.depositSep6({
            assetCode: "SRT",
            type: "bank_account",
            amount: "10",
            customerId: kyc.id,
          });

          // Anchor returns either deposit instructions/id or a pending status
          expect(
            Boolean(depositRes.id || depositRes.how || depositRes.status)
          ).toBe(true);

          if (depositRes.id) {
            const tx = await ramp.getSep6Transaction(depositRes.id);
            expect(tx.id).toBe(depositRes.id);

            const history = await ramp.getSep6Transactions({
              assetCode: "SRT",
              limit: 5,
            });
            expect(Array.isArray(history)).toBe(true);
            expect(history.some((item) => item.id === depositRes.id)).toBe(true);
          }
        } catch (err) {
          // If testanchor requires additional SEP-12 fields, it must map cleanly to KYC_REQUIRED
          expect(isNairaRampError(err)).toBe(true);
          if (isNairaRampError(err)) {
            expect(err.code).toBe("KYC_REQUIRED");
          }
        }
      },
      60000
    );
  }
);
