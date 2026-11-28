import { describe, it, expect, vi, beforeEach } from "vitest";
import { Asset, Keypair, Networks, StrKey } from "@stellar/stellar-sdk";
import {
  createRamp,
  formatStroops,
  isNairaRampError,
  keypairSigner,
  resolveAssetContractId,
  type Signer,
} from "../src/index.js";
import { fetchSorobanBalance } from "../src/soroban.js";

const mockGetAccount = vi.fn();
const mockSimulateTransaction = vi.fn();

vi.mock("@stellar/stellar-sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@stellar/stellar-sdk")>();
  return {
    ...actual,
    rpc: {
      ...actual.rpc,
      Server: vi.fn().mockImplementation(function () {
        return {
          getAccount: mockGetAccount,
          simulateTransaction: mockSimulateTransaction,
        };
      }),
      Api: {
        ...actual.rpc.Api,
        isSimulationSuccess: vi.fn((sim: { result?: unknown }) =>
          Boolean(sim && "result" in sim && sim.result)
        ),
      },
    },
  };
});

const testAnchor = {
  id: "sdf-testanchor",
  name: "SDF Test Anchor",
  homeDomain: "testanchor.stellar.org",
  network: "testnet" as const,
  assets: [
    {
      code: "SRT",
      issuer: "GCDNJUBQSX7AJWLJACMJ7I4BC3Z47BQUTMHEICZLE6MU4KQBRYG5JY6B",
    },
  ],
  seps: ["sep6", "sep10", "sep12", "sep24", "sep38"] as Array<
    "sep6" | "sep10" | "sep12" | "sep24" | "sep38"
  >,
  countries: [],
  verifiedAt: "2026-11-16",
};

describe("Soroban SAC interop (src/soroban.ts)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("formatStroops", () => {
    it("formats stroops into string-safe 7-decimal amounts without float rounding", () => {
      expect(formatStroops(0n)).toBe("0.0000000");
      expect(formatStroops(1n)).toBe("0.0000001");
      expect(formatStroops(10_000_000n)).toBe("1.0000000");
      expect(formatStroops(123_456_789_012_345n)).toBe("12345678.9012345");
      expect(formatStroops(-50_000_000n)).toBe("-5.0000000");
    });
  });

  describe("resolveAssetContractId & ramp.getAssetContractId", () => {
    it("deterministically computes the Stellar Asset Contract C... ID", () => {
      const expected = new Asset(
        "SRT",
        "GCDNJUBQSX7AJWLJACMJ7I4BC3Z47BQUTMHEICZLE6MU4KQBRYG5JY6B"
      ).contractId(Networks.TESTNET);

      const resolved = resolveAssetContractId("SRT", testAnchor, "testnet");
      expect(resolved).toBe(expected);
      expect(StrKey.isValidContract(resolved)).toBe(true);

      const ramp = createRamp({
        network: "testnet",
        anchorId: "sdf-testanchor",
        signer: keypairSigner(Keypair.random().secret()),
      });
      expect(ramp.getAssetContractId("SRT")).toBe(expected);
    });

    it("throws UNSUPPORTED_ASSET for unknown asset codes", () => {
      expect(() =>
        resolveAssetContractId("UNKNOWN", testAnchor, "testnet")
      ).toThrow();
      try {
        resolveAssetContractId("UNKNOWN", testAnchor, "testnet");
      } catch (err) {
        expect(isNairaRampError(err)).toBe(true);
        if (isNairaRampError(err)) {
          expect(err.code).toBe("UNSUPPORTED_ASSET");
        }
      }
    });
  });

  describe("fetchSorobanBalance & ramp.getSorobanBalance", () => {
    it("simulates SAC balance(Address) and decodes i128 stroops", async () => {
      const { Account, nativeToScVal } = await import("@stellar/stellar-sdk");
      const kp = Keypair.random();
      mockGetAccount.mockResolvedValueOnce(new Account(kp.publicKey(), "100"));
      mockSimulateTransaction.mockResolvedValueOnce({
        result: {
          retval: nativeToScVal(250_000_000n, { type: "i128" }),
        },
      });

      const res = await fetchSorobanBalance(
        "SRT",
        kp.publicKey(),
        {},
        { anchor: testAnchor, network: "testnet" }
      );

      expect(StrKey.isValidContract(res.contractId)).toBe(true);
      expect(res.assetCode).toBe("SRT");
      expect(res.account).toBe(kp.publicKey());
      expect(res.balance).toBe("25.0000000");
      expect(res.rawStroops).toBe("250000000");
    });

    it("maps Soroban simulation failure to NairaRampError(TRANSACTION_FAILED)", async () => {
      const { Account } = await import("@stellar/stellar-sdk");
      const kp = Keypair.random();
      mockGetAccount.mockResolvedValueOnce(new Account(kp.publicKey(), "100"));
      mockSimulateTransaction.mockResolvedValueOnce({
        error: "HostError: Error(Storage, MissingValue)",
      });

      await expect(
        fetchSorobanBalance(
          "SRT",
          kp.publicKey(),
          {},
          { anchor: testAnchor, network: "testnet" }
        )
      ).rejects.toSatisfy(
        (e: unknown) => isNairaRampError(e) && e.code === "TRANSACTION_FAILED"
      );
    });

    it("maps RPC network error to NairaRampError(ANCHOR_UNREACHABLE)", async () => {
      mockGetAccount.mockRejectedValueOnce(new Error("ECONNREFUSED"));

      await expect(
        fetchSorobanBalance(
          "SRT",
          Keypair.random().publicKey(),
          {},
          { anchor: testAnchor, network: "testnet" }
        )
      ).rejects.toSatisfy(
        (e: unknown) => isNairaRampError(e) && e.code === "ANCHOR_UNREACHABLE"
      );
    });

    it("maps signer.getPublicKey() rejection in ramp.getSorobanBalance to SIGNER_REJECTED", async () => {
      const failingSigner: Signer = {
        getPublicKey: vi.fn().mockRejectedValue(new Error("Locked")),
        signTransaction: vi.fn(),
      };
      const ramp = createRamp({
        network: "testnet",
        anchorId: "sdf-testanchor",
        signer: failingSigner,
      });

      await expect(ramp.getSorobanBalance("SRT")).rejects.toSatisfy(
        (e: unknown) => isNairaRampError(e) && e.code === "SIGNER_REJECTED"
      );
    });
  });
});
