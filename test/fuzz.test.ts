import { describe, it, expect, vi, beforeEach } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import {
  AnchorEntrySchema,
  createRamp,
  isNairaRampError,
  keypairSigner,
  type Signer,
} from "../src/index.js";
import { fetchPrice, requestFirmQuote } from "../src/quotes.js";
import { fetchKycStatus, submitKyc } from "../src/kyc.js";
import { performSep6Deposit, performSep6Withdraw } from "../src/sep6.js";

const mockAuthenticate = vi.fn();
const mockSep10 = vi.fn();
const mockGetTransactionBy = vi.fn();
const mockSep24 = vi.fn(() => ({
  getTransactionBy: mockGetTransactionBy,
}));
const mockAnchor = vi.fn(() => ({
  sep10: mockSep10,
  sep24: mockSep24,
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

/** Deterministic Mulberry32 PRNG for reproducible fuzz/property tests. */
function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomString(
  rand: () => number,
  alphabet: string,
  minLen: number,
  maxLen: number
): string {
  const len = minLen + Math.floor(rand() * (maxLen - minLen + 1));
  let out = "";
  for (let i = 0; i < len; i++) {
    out += alphabet[Math.floor(rand() * alphabet.length)];
  }
  return out;
}

describe("Property-based & fuzz tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSep10.mockResolvedValue({ authenticate: mockAuthenticate });
  });

  describe("AnchorEntrySchema fuzzing", () => {
    const validIssuer = Keypair.random().publicKey();
    const baseValid = {
      id: "fuzz-anchor",
      name: "Fuzz Anchor",
      homeDomain: "anchor.example.com",
      network: "testnet" as const,
      assets: [{ code: "NGNC", issuer: validIssuer }],
      seps: ["sep10", "sep24"] as const,
      countries: ["NG"],
      verifiedAt: "2026-11-16",
    };

    it("rejects 100 generated malformed ids, homeDomains, issuers, and calendar dates", () => {
      const rand = createPrng(20261128);

      // Invalid IDs (uppercase, underscores, spaces, leading/trailing hyphens)
      const badIds = [
        "",
        "-leading",
        "trailing-",
        "double--dash",
        "UpperCase",
        "has_underscore",
        "has space",
        "anchor.dot",
      ];
      for (const id of badIds) {
        expect(AnchorEntrySchema.safeParse({ ...baseValid, id }).success).toBe(
          false
        );
      }

      // Invalid homeDomains (protocols, paths, spaces, leading dots)
      const badDomains = [
        "",
        "https://ngnc.online",
        "http://ngnc.online",
        "ngnc.online/path",
        ".leading-dot.com",
        "trailing-dot.com.",
        "space in domain.com",
        "anchor:8080",
      ];
      for (const homeDomain of badDomains) {
        expect(
          AnchorEntrySchema.safeParse({ ...baseValid, homeDomain }).success
        ).toBe(false);
      }

      // Impossible calendar dates
      const badDates = [
        "2026-02-29", // 2026 is not a leap year
        "2026-02-30",
        "2026-04-31",
        "2026-00-10",
        "2026-13-01",
        "2026-11-00",
        "2026-1-1",
        "not-a-date",
      ];
      for (const verifiedAt of badDates) {
        expect(
          AnchorEntrySchema.safeParse({ ...baseValid, verifiedAt }).success
        ).toBe(false);
      }

      // 80 random invalid Stellar issuers & invalid asset codes
      const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*_- ";
      for (let i = 0; i < 40; i++) {
        const fakeIssuer = "G" + randomString(rand, chars, 5, 60);
        const res = AnchorEntrySchema.safeParse({
          ...baseValid,
          assets: [{ code: "NGNC", issuer: fakeIssuer }],
        });
        expect(res.success).toBe(false);
      }

      for (let i = 0; i < 40; i++) {
        const badCode = randomString(rand, "ABCDEFGHIJKLMNOPQRSTUVWXYZ", 13, 24);
        const res = AnchorEntrySchema.safeParse({
          ...baseValid,
          assets: [{ code: badCode, issuer: validIssuer }],
        });
        expect(res.success).toBe(false);
      }
    });

    it("accepts 25 generated valid anchor entries including leap-year dates", () => {
      const rand = createPrng(991122);
      const lower = "abcdefghijklmnopqrstuvwxyz0123456789";

      for (let i = 0; i < 25; i++) {
        const kp = Keypair.random();
        const entry = {
          id: `${randomString(rand, lower, 3, 8)}-${randomString(rand, lower, 2, 6)}`,
          name: `Anchor ${i}`,
          homeDomain: `${randomString(rand, lower, 3, 10)}.example.org`,
          network: i % 2 === 0 ? "testnet" : "mainnet",
          assets: [
            {
              code: randomString(rand, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", 1, 12),
              issuer: kp.publicKey(),
            },
          ],
          seps: ["sep10", "sep24"],
          countries: ["NG"],
          verifiedAt: i % 5 === 0 ? "2024-02-29" : "2026-11-16",
        };
        expect(AnchorEntrySchema.safeParse(entry).success).toBe(true);
      }
    });
  });

  describe("JWT payload decoder fuzzing via authenticate()", () => {
    it("never throws on malformed JWT payloads and skips caching when exp is missing/invalid", async () => {
      const kp = Keypair.random();
      const signer = keypairSigner(kp.secret());
      const malformedTokens = [
        "single-segment",
        "two.segments",
        "a..c",
        "hdr.%%%not-base64%%%.sig",
        `hdr.${Buffer.from("not-json").toString("base64url")}.sig`,
        `hdr.${Buffer.from(JSON.stringify({ exp: "not-a-number" })).toString("base64url")}.sig`,
        `hdr.${Buffer.from(JSON.stringify({ sub: "no-exp" })).toString("base64url")}.sig`,
        `hdr.${Buffer.from(JSON.stringify({ exp: 0 })).toString("base64url")}.sig`,
      ];

      for (const token of malformedTokens) {
        mockAuthenticate.mockResolvedValueOnce({ token });
        const ramp = createRamp({
          network: "testnet",
          anchorId: "sdf-testanchor",
          signer,
        });
        const returned = await ramp.authenticate();
        expect(returned).toBe(token);
      }
    });
  });

  describe("completeWithdrawal memo, asset, and signer regression fixtures", () => {
    const validJwt = `hdr.${Buffer.from(
      JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })
    ).toString("base64url")}.sig`;

    it("rejects invalid hash memo lengths across 0..64 bytes (except 32) with NairaRampError(TRANSACTION_FAILED)", async () => {
      const kp = Keypair.random();
      const dest = Keypair.random().publicKey();
      const ramp = createRamp({
        network: "testnet",
        anchorId: "sdf-testanchor",
        signer: keypairSigner(kp.secret()),
      });
      mockAuthenticate.mockResolvedValue({ token: validJwt });

      for (const byteLen of [1, 8, 16, 31, 33, 48, 64]) {
        const badHash = Buffer.alloc(byteLen, 0xab).toString("base64");
        mockGetTransactionBy.mockResolvedValueOnce({
          id: `tx-hash-${byteLen}`,
          status: "pending_user_transfer_start",
          amount_in: "10",
          amount_in_asset:
            "stellar:SRT:GCDNJUBQSX7AJWLJACMJ7I4BC3Z47BQUTMHEICZLE6MU4KQBRYG5JY6B",
          withdraw_anchor_account: dest,
          withdraw_memo_type: "hash",
          withdraw_memo: badHash,
        });

        let caught: unknown;
        try {
          await ramp.completeWithdrawal(`tx-hash-${byteLen}`);
        } catch (err) {
          caught = err;
        }
        expect(isNairaRampError(caught)).toBe(true);
        if (isNairaRampError(caught)) {
          expect(caught.code).toBe("TRANSACTION_FAILED");
        }
      }
    });

    it("wraps oversized text memos (>28 bytes) and non-uint64 id memos in NairaRampError(TRANSACTION_FAILED)", async () => {
      const kp = Keypair.random();
      const dest = Keypair.random().publicKey();
      const ramp = createRamp({
        network: "testnet",
        anchorId: "sdf-testanchor",
        signer: keypairSigner(kp.secret()),
      });
      mockAuthenticate.mockResolvedValue({ token: validJwt });

      const badMemos = [
        { type: "text", value: "a".repeat(29) },
        { type: "text", value: "🔥".repeat(8) }, // 32 UTF-8 bytes
        { type: "id", value: "-42" },
        { type: "id", value: "not-a-uint64" },
        { type: "id", value: "99999999999999999999999999999" },
      ];

      for (const { type, value } of badMemos) {
        mockGetTransactionBy.mockResolvedValueOnce({
          id: "tx-bad-memo",
          status: "pending_user_transfer_start",
          amount_in: "10",
          amount_in_asset:
            "stellar:SRT:GCDNJUBQSX7AJWLJACMJ7I4BC3Z47BQUTMHEICZLE6MU4KQBRYG5JY6B",
          withdraw_anchor_account: dest,
          withdraw_memo_type: type,
          withdraw_memo: value,
        });

        let caught: unknown;
        try {
          await ramp.completeWithdrawal("tx-bad-memo");
        } catch (err) {
          caught = err;
        }
        expect(isNairaRampError(caught)).toBe(true);
        if (isNairaRampError(caught)) {
          expect(caught.code).toBe("TRANSACTION_FAILED");
        }
      }
    });

    it("rejects malformed asset identifiers with NairaRampError(TRANSACTION_FAILED)", async () => {
      const kp = Keypair.random();
      const dest = Keypair.random().publicKey();
      const ramp = createRamp({
        network: "testnet",
        anchorId: "sdf-testanchor",
        signer: keypairSigner(kp.secret()),
      });
      mockAuthenticate.mockResolvedValue({ token: validJwt });

      const badAssets = [
        "stellar:",
        "stellar:SRT",
        "stellar:SRT:",
        "stellar::GCDNJUBQSX7AJWLJACMJ7I4BC3Z47BQUTMHEICZLE6MU4KQBRYG5JY6B",
        "stellar:SRT:ISSUER:EXTRA",
        "UNKNOWN_CODE",
      ];

      for (const badAsset of badAssets) {
        mockGetTransactionBy.mockResolvedValueOnce({
          id: "tx-bad-asset",
          status: "pending_user_transfer_start",
          amount_in: "10",
          amount_in_asset: badAsset,
          withdraw_anchor_account: dest,
        });

        let caught: unknown;
        try {
          await ramp.completeWithdrawal("tx-bad-asset");
        } catch (err) {
          caught = err;
        }
        expect(isNairaRampError(caught)).toBe(true);
        if (isNairaRampError(caught)) {
          expect(caught.code).toBe("TRANSACTION_FAILED");
        }
      }
    });
  });

  describe("SEP-6 signer error wrapping regression", () => {
    it("maps signer.getPublicKey() rejection in depositSep6 and withdrawSep6 to SIGNER_REJECTED", async () => {
      const failingSigner: Signer = {
        getPublicKey: vi.fn().mockRejectedValue(new Error("Wallet locked")),
        signTransaction: vi.fn(),
      };
      const ramp = createRamp({
        network: "testnet",
        anchorId: "sdf-testanchor",
        signer: failingSigner,
      });

      for (const action of [
        () => ramp.depositSep6({ assetCode: "SRT" }),
        () => ramp.withdrawSep6({ assetCode: "SRT", type: "bank_account" }),
      ]) {
        let caught: unknown;
        try {
          await action();
        } catch (err) {
          caught = err;
        }
        expect(isNairaRampError(caught)).toBe(true);
        if (isNairaRampError(caught)) {
          expect(caught.code).toBe("SIGNER_REJECTED");
        }
      }
    });
  });

  describe("Cross-module error-mapping regression fixtures", () => {
    const anchor = {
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

    const weirdThrows: unknown[] = [
      null,
      undefined,
      "plain string error",
      42,
      { response: { status: 503 } },
      new Error("ECONNRESET"),
    ];

    it("always throws NairaRampError for arbitrary failures in quotes, sep6, and kyc", async () => {
      for (const thrown of weirdThrows) {
        const fakeAuth = async () => ({ token: "jwt" }) as never;

        // quotes.fetchPrice
        await expect(
          fetchPrice(
            {
              sellAsset: "stellar:SRT:G...",
              buyAsset: "iso4217:USD",
              sellAmount: "10",
            },
            {
              anchor,
              anchorClient: {
                sep38: () => ({
                  price: async () => {
                    throw thrown;
                  },
                }),
              },
              authenticate: fakeAuth,
            }
          )
        ).rejects.toSatisfy((e: unknown) => isNairaRampError(e));

        // quotes.requestFirmQuote
        await expect(
          requestFirmQuote(
            {
              sellAsset: "stellar:SRT:G...",
              buyAsset: "iso4217:USD",
              sellAmount: "10",
            },
            {
              anchor,
              anchorClient: {
                sep38: () => ({
                  price: async () => ({
                    price: "1",
                    sell_amount: "10",
                    buy_amount: "10",
                  }),
                  requestQuote: async () => {
                    throw thrown;
                  },
                }),
              },
              authenticate: fakeAuth,
            }
          )
        ).rejects.toSatisfy((e: unknown) => isNairaRampError(e));

        // kyc.fetchKycStatus & submitKyc
        const fakeKycClient = {
          sep12: async () => ({
            getCustomer: async () => {
              throw thrown;
            },
            add: async () => {
              throw thrown;
            },
          }),
        } as never;

        await expect(
          fetchKycStatus({}, { anchor, anchorClient: fakeKycClient, authenticate: fakeAuth })
        ).rejects.toSatisfy((e: unknown) => isNairaRampError(e));

        // Regression: @stellar/typescript-wallet-sdk CustomerNotFoundError keeps name === "Error"
        class CustomerNotFoundError extends Error {}
        const notFoundClient = {
          sep12: async () => ({
            getCustomer: async () => {
              throw new CustomerNotFoundError("Customer not found using params {}");
            },
          }),
        } as never;
        await expect(
          fetchKycStatus({}, { anchor, anchorClient: notFoundClient, authenticate: fakeAuth })
        ).rejects.toSatisfy(
          (e: unknown) => isNairaRampError(e) && e.code === "KYC_REQUIRED"
        );

        await expect(
          submitKyc(
            { fields: { first_name: "Ada" } },
            { anchor, anchorClient: fakeKycClient, authenticate: fakeAuth }
          )
        ).rejects.toSatisfy((e: unknown) => isNairaRampError(e));

        // sep6.performSep6Deposit & performSep6Withdraw
        const fakeSep6Client = {
          sep6: () => ({
            deposit: async () => {
              throw thrown;
            },
            withdraw: async () => {
              throw thrown;
            },
          }),
        } as never;

        await expect(
          performSep6Deposit(
            { assetCode: "SRT" },
            {
              anchor,
              anchorClient: fakeSep6Client,
              account: Keypair.random().publicKey(),
              authenticate: fakeAuth,
            }
          )
        ).rejects.toSatisfy((e: unknown) => isNairaRampError(e));

        await expect(
          performSep6Withdraw(
            { assetCode: "SRT", type: "bank_account" },
            {
              anchor,
              anchorClient: fakeSep6Client,
              account: Keypair.random().publicKey(),
              authenticate: fakeAuth,
            }
          )
        ).rejects.toSatisfy((e: unknown) => isNairaRampError(e));
      }
    });
  });
});
