import { describe, it, expect } from "vitest";
import {
  createRamp,
  isNairaRampError,
  keypairSigner,
} from "../../src/index.js";
import { createFundedTestAccount } from "./helpers.js";

const VALID_KYC_STATUSES = new Set([
  "ACCEPTED",
  "PROCESSING",
  "NEEDS_INFO",
  "REJECTED",
  "VERIFICATION_REQUIRED",
]);

describe.skipIf(process.env.RUN_INTEGRATION !== "1")(
  "SEP-12 live integration",
  () => {
    it(
      "submits SEP-9 customer fields via putKyc and queries status via getKycStatus",
      async () => {
        const secret = await createFundedTestAccount();
        const ramp = createRamp({
          network: "testnet",
          anchorId: "sdf-testanchor",
          signer: keypairSigner(secret),
        });

        // Initial lookup for a brand-new account returns NEEDS_INFO or KYC_REQUIRED
        try {
          const initial = await ramp.getKycStatus();
          expect(VALID_KYC_STATUSES.has(initial.status)).toBe(true);
        } catch (err) {
          expect(isNairaRampError(err)).toBe(true);
          if (isNairaRampError(err)) {
            expect(err.code).toBe("KYC_REQUIRED");
          }
        }

        // Submit basic SEP-9 fields
        const uniqueEmail = `nairaramp-${Date.now()}@example.com`;
        const putRes = await ramp.putKyc({
          fields: {
            first_name: "Ada",
            last_name: "Lovelace",
            email_address: uniqueEmail,
          },
        });

        expect(typeof putRes.id).toBe("string");
        expect(putRes.id.length).toBeGreaterThan(0);

        // Fetch customer status by returned customer id
        const statusRes = await ramp.getKycStatus({ id: putRes.id });
        expect(statusRes.id).toBe(putRes.id);
        expect(VALID_KYC_STATUSES.has(statusRes.status)).toBe(true);

        // Delete customer via SEP-12 DELETE
        await ramp.deleteKyc();
      },
      60000
    );
  }
);
