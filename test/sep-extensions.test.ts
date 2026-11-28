import { describe, it, expect, vi, beforeEach } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  createRamp,
  isNairaRampError,
  keypairSigner,
  type Signer,
} from "../src/index.js";
import { fetchQuoteInfo, fetchPrices } from "../src/quotes.js";
import { fetchSep6Transaction, fetchSep6Transactions } from "../src/sep6.js";
import { deleteKycCustomer } from "../src/kyc.js";

const mockAuthenticate = vi.fn();
const mockSep10 = vi.fn();
const mockGetTransactionBy = vi.fn();
const mockSep24 = vi.fn(() => ({
  getTransactionBy: mockGetTransactionBy,
}));
const mockSep6GetTx = vi.fn();
const mockSep6GetTxs = vi.fn();
const mockSep6 = vi.fn(() => ({
  getTransactionBy: mockSep6GetTx,
  getTransactionsForAsset: mockSep6GetTxs,
}));
const mockSep12Delete = vi.fn();
const mockSep12 = vi.fn();
const mockSep38Info = vi.fn();
const mockSep38Prices = vi.fn();
const mockSep38 = vi.fn(() => ({
  info: mockSep38Info,
  prices: mockSep38Prices,
}));

const mockAnchor = vi.fn(() => ({
  sep10: mockSep10,
  sep24: mockSep24,
  sep6: mockSep6,
  sep12: mockSep12,
  sep38: mockSep38,
}));

vi.mock("@stellar/typescript-wallet-sdk", () => ({
  Wallet: {
    TestNet: vi.fn(() => ({ anchor: mockAnchor })),
    MainNet: vi.fn(() => ({ anchor: mockAnchor })),
  },
  PublicKeypair: {
    fromPublicKey: vi.fn((pk: string) => ({ publicKey: pk })),
  },
  Types: {
    AuthToken: {
      from: vi.fn((t: string) => ({ token: t })),
    },
  },
}));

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

const sep24OnlyAnchor = {
  ...testAnchor,
  id: "ngnc",
  seps: ["sep10", "sep24"] as Array<"sep10" | "sep24">,
};

describe("SEP-38 /info & /prices, SEP-6 history, SEP-12 delete, and Buffer-free memos", () => {
  const validJwt = `hdr.${Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url")}.sig`;

  beforeEach(() => {
    vi.clearAllMocks();
    mockSep10.mockResolvedValue({ authenticate: mockAuthenticate });
    mockAuthenticate.mockResolvedValue({ token: validJwt });
    mockSep12.mockResolvedValue({ delete: mockSep12Delete });
  });

  describe("SEP-38 fetchQuoteInfo & fetchPrices", () => {
    it("returns SEP-38 /info assets and delivery methods", async () => {
      const mockInfo = {
        assets: [
          { asset: "stellar:SRT:G..." },
          { asset: "iso4217:USD", country_codes: ["USA"] },
        ],
      };
      const res = await fetchQuoteInfo(
        { shouldRefresh: true },
        {
          anchor: testAnchor,
          anchorClient: {
            sep38: () => ({
              info: vi.fn().mockResolvedValue(mockInfo),
              price: vi.fn(),
            }),
          },
          authenticate: async () => ({ token: validJwt }) as never,
        }
      );
      expect(res).toEqual(mockInfo);
    });

    it("rejects fetchQuoteInfo when anchor does not advertise sep38", async () => {
      await expect(
        fetchQuoteInfo(
          {},
          {
            anchor: sep24OnlyAnchor,
            anchorClient: { sep38: () => ({ price: vi.fn() }) },
            authenticate: async () => ({ token: validJwt }) as never,
          }
        )
      ).rejects.toSatisfy(
        (e: unknown) => isNairaRampError(e) && e.code === "QUOTE_UNAVAILABLE"
      );
    });

    it("normalizes SEP-38 /prices buy_assets with string prices", async () => {
      const res = await fetchPrices(
        { sellAsset: " stellar:SRT:G... ", sellAmount: " 10 " },
        {
          anchor: testAnchor,
          anchorClient: {
            sep38: () => ({
              prices: vi.fn().mockResolvedValue({
                buy_assets: [{ asset: "iso4217:USD", price: "0.145", decimals: 2 }],
              }),
              price: vi.fn(),
            }),
          },
          authenticate: async () => ({ token: validJwt }) as never,
        }
      );
      expect(res).toEqual([
        { asset: "iso4217:USD", price: "0.145", decimals: 2 },
      ]);
    });

    it("rejects fetchPrices when sellAsset or sellAmount is empty", async () => {
      await expect(
        fetchPrices(
          { sellAsset: "  ", sellAmount: "10" },
          {
            anchor: testAnchor,
            anchorClient: { sep38: () => ({ price: vi.fn() }) },
            authenticate: async () => ({ token: validJwt }) as never,
          }
        )
      ).rejects.toSatisfy(
        (e: unknown) => isNairaRampError(e) && e.code === "QUOTE_UNAVAILABLE"
      );
    });

    it("delegates ramp.getQuoteInfo() and ramp.getPrices()", async () => {
      mockSep38Info.mockResolvedValue({ assets: [{ asset: "iso4217:USD" }] });
      mockSep38Prices.mockResolvedValue({
        buy_assets: [{ asset: "iso4217:USD", price: "1.2", decimals: 2 }],
      });

      const ramp = createRamp({
        network: "testnet",
        anchorId: "sdf-testanchor",
        signer: keypairSigner(Keypair.random().secret()),
      });

      const info = await ramp.getQuoteInfo();
      expect(info.assets).toHaveLength(1);

      const prices = await ramp.getPrices({
        sellAsset: "stellar:SRT:G...",
        sellAmount: "5",
      });
      expect(prices).toEqual([
        { asset: "iso4217:USD", price: "1.2", decimals: 2 },
      ]);
    });
  });

  describe("SEP-6 getSep6Transaction & getSep6Transactions", () => {
    it("fetches single SEP-6 transaction and transaction history via Ramp", async () => {
      mockSep6GetTx.mockResolvedValue({ id: "sep6-tx-1", status: "completed" });
      mockSep6GetTxs.mockResolvedValue([
        { id: "sep6-tx-1", status: "completed" },
      ]);

      const ramp = createRamp({
        network: "testnet",
        anchorId: "sdf-testanchor",
        signer: keypairSigner(Keypair.random().secret()),
      });

      const tx = await ramp.getSep6Transaction("sep6-tx-1");
      expect(tx.id).toBe("sep6-tx-1");

      const list = await ramp.getSep6Transactions({
        assetCode: "SRT",
        limit: 5,
      });
      expect(list).toHaveLength(1);
    });

    it("throws TRANSACTION_FAILED when no transaction identifier is provided", async () => {
      await expect(
        fetchSep6Transaction(
          {},
          {
            anchor: testAnchor,
            anchorClient: { sep6: () => ({}) } as never,
            authenticate: async () => ({ token: validJwt }) as never,
          }
        )
      ).rejects.toSatisfy(
        (e: unknown) => isNairaRampError(e) && e.code === "TRANSACTION_FAILED"
      );
    });

    it("throws UNSUPPORTED_ASSET for unknown asset in fetchSep6Transactions", async () => {
      await expect(
        fetchSep6Transactions(
          { assetCode: "UNKNOWN" },
          {
            anchor: testAnchor,
            anchorClient: { sep6: () => ({}) } as never,
            authenticate: async () => ({ token: validJwt }) as never,
          }
        )
      ).rejects.toSatisfy(
        (e: unknown) => isNairaRampError(e) && e.code === "UNSUPPORTED_ASSET"
      );
    });
  });

  describe("SEP-12 deleteKyc", () => {
    it("deletes customer via ramp.deleteKyc() using signer public key by default", async () => {
      mockSep12Delete.mockResolvedValue(undefined);
      const kp = Keypair.random();
      const ramp = createRamp({
        network: "testnet",
        anchorId: "sdf-testanchor",
        signer: keypairSigner(kp.secret()),
      });

      await ramp.deleteKyc();
      expect(mockSep12Delete).toHaveBeenCalledWith(kp.publicKey(), undefined);
    });

    it("rejects deleteKycCustomer when anchor does not advertise sep12", async () => {
      await expect(
        deleteKycCustomer(
          {},
          {
            anchor: sep24OnlyAnchor,
            anchorClient: {} as never,
            authenticate: async () => ({ token: validJwt }) as never,
          }
        )
      ).rejects.toSatisfy(
        (e: unknown) => isNairaRampError(e) && e.code === "ANCHOR_UNREACHABLE"
      );
    });

    it("maps signer.getPublicKey failure in ramp.deleteKyc() to SIGNER_REJECTED", async () => {
      const failingSigner: Signer = {
        getPublicKey: vi.fn().mockRejectedValue(new Error("User denied")),
        signTransaction: vi.fn(),
      };
      const ramp = createRamp({
        network: "testnet",
        anchorId: "sdf-testanchor",
        signer: failingSigner,
      });

      await expect(ramp.deleteKyc()).rejects.toSatisfy(
        (e: unknown) => isNairaRampError(e) && e.code === "SIGNER_REJECTED"
      );
    });
  });

  describe("Browser Buffer-free base64 hash memo decoding", () => {
    it("decodes base64 hash memo via atob when globalThis.Buffer is undefined", async () => {
      const kp = Keypair.random();
      const dest = Keypair.random().publicKey();
      const ramp = createRamp({
        network: "testnet",
        anchorId: "sdf-testanchor",
        signer: keypairSigner(kp.secret()),
      });

      const invalidHashBase64 = Buffer.alloc(16, 0xaa).toString("base64");
      mockGetTransactionBy.mockResolvedValueOnce({
        id: "tx-browser-memo",
        status: "pending_user_transfer_start",
        amount_in: "10",
        amount_in_asset:
          "stellar:SRT:GCDNJUBQSX7AJWLJACMJ7I4BC3Z47BQUTMHEICZLE6MU4KQBRYG5JY6B",
        withdraw_anchor_account: dest,
        withdraw_memo_type: "hash",
        withdraw_memo: invalidHashBase64,
      });

      const originalBuffer = globalThis.Buffer;
      try {
        (globalThis as unknown as { Buffer?: typeof Buffer }).Buffer = undefined;
        let caught: unknown;
        try {
          await ramp.completeWithdrawal("tx-browser-memo");
        } catch (err) {
          caught = err;
        }
        expect(isNairaRampError(caught)).toBe(true);
        if (isNairaRampError(caught)) {
          expect(caught.code).toBe("TRANSACTION_FAILED");
          expect(caught.message).toContain("got 16");
        }
      } finally {
        globalThis.Buffer = originalBuffer;
      }
    });
  });
});
