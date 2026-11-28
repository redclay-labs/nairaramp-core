import { describe, it, expect } from "vitest";
import { StrKey } from "@stellar/stellar-sdk";
import { createRamp, getAnchor, keypairSigner } from "../../src/index.js";
import { addTrustline, createFundedTestAccount } from "./helpers.js";

describe.skipIf(process.env.RUN_INTEGRATION !== "1")(
  "Soroban SAC live testnet integration",
  () => {
    it(
      "computes SRT Stellar Asset Contract ID and queries live Soroban RPC balance",
      async () => {
        const secret = await createFundedTestAccount();
        const anchor = getAnchor("sdf-testanchor");
        const srt = anchor.assets.find((a) => a.code === "SRT");
        if (!srt) {
          throw new Error("SRT asset not found in sdf-testanchor");
        }

        await addTrustline(secret, srt.code, srt.issuer);

        const ramp = createRamp({
          network: "testnet",
          anchorId: "sdf-testanchor",
          signer: keypairSigner(secret),
        });

        const contractId = ramp.getAssetContractId("SRT");
        expect(StrKey.isValidContract(contractId)).toBe(true);

        const balanceRes = await ramp.getSorobanBalance("SRT");
        expect(balanceRes.contractId).toBe(contractId);
        expect(balanceRes.assetCode).toBe("SRT");
        expect(balanceRes.balance).toBe("0.0000000");
        expect(balanceRes.rawStroops).toBe("0");
      },
      60000
    );
  }
);
