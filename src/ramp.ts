import {
  Asset,
  Horizon,
  Memo,
  type MemoType,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import {
  PublicKeypair,
  Types,
  Wallet,
  type WalletSigner,
} from "@stellar/typescript-wallet-sdk";
import { getAnchor, type AnchorEntry } from "./registry/index.js";
import { isNairaRampError, NairaRampError } from "./errors.js";
import type { Signer } from "./signers/types.js";
import {
  watchTransaction,
  type WatchHandlers,
  type WatchOptions,
  type WatchSubscription,
} from "./watcher.js";
import {
  fetchPrice,
  fetchPrices,
  fetchQuoteInfo,
  requestFirmQuote,
  fetchQuoteById,
  type FirmQuote,
  type GetPriceOptions,
  type GetPricesOptions,
  type IndicativePrice,
  type Quote,
  type QuoteInfo,
  type RequestQuoteOptions,
} from "./quotes.js";
import {
  deleteKycCustomer,
  fetchKycStatus,
  submitKyc,
  type DeleteKycOptions,
  type KycStatusOptions,
  type KycStatusResult,
  type PutKycOptions,
  type PutKycResult,
} from "./kyc.js";
import {
  fetchSep6Transaction,
  fetchSep6Transactions,
  performSep6Deposit,
  performSep6Withdraw,
  type GetSep6TransactionOptions,
  type GetSep6TransactionsOptions,
  type Sep6DepositOptions,
  type Sep6DepositResult,
  type Sep6Transaction,
  type Sep6WithdrawOptions,
  type Sep6WithdrawResult,
} from "./sep6.js";
import { assertNetworkAllowed } from "./guard.js";
import {
  fetchSorobanBalance,
  resolveAssetContractId,
  transferSorobanAsset,
  type SorobanBalanceOptions,
  type SorobanBalanceResult,
  type SorobanTransferOptions,
  type SorobanTransferResult,
} from "./soroban.js";

type SdkAnchorTx = Types.DepositTransaction & Types.WithdrawTransaction;

export type AnchorTransaction = Pick<
  SdkAnchorTx,
  | "id"
  | "status"
  | "amount_in"
  | "amount_out"
  | "withdraw_anchor_account"
  | "withdraw_memo"
  | "withdraw_memo_type"
  | "stellar_transaction_id"
  | "message"
>;

export interface DepositOptions {
  assetCode: string;
  amount?: string;
}

export interface WithdrawOptions {
  assetCode: string;
  amount?: string;
}

export interface GetTransactionsOptions {
  assetCode: string;
  noOlderThan?: string;
  limit?: number;
  kind?: "deposit" | "withdrawal";
  pagingId?: string;
  lang?: string;
}

export type AnchorInfo = Types.Sep24Info;

export interface CreateRampOptions {
  network: "testnet" | "mainnet";
  anchorId: string;
  signer: Signer;
  clientDomain?: string;
  horizonUrl?: string;
  sorobanRpcUrl?: string;
  allowMainnet?: boolean;
  now?: () => Date;
}

export interface Ramp {
  readonly anchor: AnchorEntry;
  authenticate(): Promise<string>;
  deposit(options: DepositOptions): Promise<{ id: string; url: string }>;
  withdraw(options: WithdrawOptions): Promise<{ id: string; url: string }>;
  getTransaction(id: string): Promise<AnchorTransaction>;
  getTransactions(options: GetTransactionsOptions): Promise<AnchorTransaction[]>;
  getAnchorInfo(options?: {
    shouldRefresh?: boolean;
    lang?: string;
  }): Promise<AnchorInfo>;
  completeWithdrawal(id: string): Promise<{ hash: string }>;
  watch(
    id: string,
    handlers: WatchHandlers,
    options?: WatchOptions
  ): WatchSubscription;
  getPrice(options: GetPriceOptions): Promise<Quote>;
  getPrices(options: GetPricesOptions): Promise<IndicativePrice[]>;
  getQuoteInfo(options?: { shouldRefresh?: boolean }): Promise<QuoteInfo>;
  requestQuote(options: RequestQuoteOptions): Promise<FirmQuote>;
  getQuote(quoteId: string): Promise<FirmQuote>;
  getKycStatus(options?: KycStatusOptions): Promise<KycStatusResult>;
  putKyc(options: PutKycOptions): Promise<PutKycResult>;
  deleteKyc(options?: DeleteKycOptions): Promise<void>;
  depositSep6(options: Sep6DepositOptions): Promise<Sep6DepositResult>;
  withdrawSep6(options: Sep6WithdrawOptions): Promise<Sep6WithdrawResult>;
  getSep6Transaction(
    idOrOptions: string | GetSep6TransactionOptions
  ): Promise<Sep6Transaction>;
  getSep6Transactions(
    options: GetSep6TransactionsOptions
  ): Promise<Sep6Transaction[]>;
  getAssetContractId(assetCode: string): string;
  getSorobanBalance(
    assetCode: string,
    options?: SorobanBalanceOptions
  ): Promise<SorobanBalanceResult>;
  transferSoroban(
    options: SorobanTransferOptions
  ): Promise<SorobanTransferResult>;
}

export type {
  FirmQuote,
  GetPriceOptions,
  GetPricesOptions,
  IndicativePrice,
  Quote,
  QuoteInfo,
  RequestQuoteOptions,
};
export type {
  DeleteKycOptions,
  KycStatus,
  KycField,
  KycProvidedField,
  KycStatusOptions,
  KycStatusResult,
  PutKycOptions,
  PutKycResult,
} from "./kyc.js";
export type {
  GetSep6TransactionOptions,
  GetSep6TransactionsOptions,
  Sep6DepositOptions,
  Sep6DepositResult,
  Sep6Transaction,
  Sep6WithdrawOptions,
  Sep6WithdrawResult,
} from "./sep6.js";
export type {
  SorobanBalanceOptions,
  SorobanBalanceResult,
  SorobanTransferOptions,
  SorobanTransferResult,
} from "./soroban.js";

function resolvePaymentAsset(
  tx: AnchorTransaction,
  anchorEntryAssets: Array<{ code: string; issuer: string }>
): Asset {
  const rawAsset = tx as unknown as {
    amount_in_asset?: string;
    asset_code?: string;
    withdraw_asset?: string;
  };
  const assetStr = (
    rawAsset.amount_in_asset ||
    rawAsset.asset_code ||
    rawAsset.withdraw_asset ||
    ""
  ).trim();

  if (assetStr === "native") {
    return Asset.native();
  }

  if (assetStr.startsWith("stellar:")) {
    const parts = assetStr.split(":");
    if (parts.length === 2 && parts[1] === "native") {
      return Asset.native();
    }
    if (parts.length === 3 && parts[1] && parts[2]) {
      return new Asset(parts[1], parts[2]);
    }
    throw new NairaRampError(
      "TRANSACTION_FAILED",
      `Invalid Stellar asset identifier on withdrawal transaction: '${assetStr}'`
    );
  }

  if (assetStr !== "") {
    const matched = anchorEntryAssets.find((a) => a.code === assetStr);
    if (matched) {
      return new Asset(matched.code, matched.issuer);
    }
    throw new NairaRampError(
      "TRANSACTION_FAILED",
      `Withdrawal transaction asset '${assetStr}' is not supported by anchor`
    );
  }

  if (anchorEntryAssets.length === 1) {
    const only = anchorEntryAssets[0]!;
    return new Asset(only.code, only.issuer);
  }

  throw new NairaRampError(
    "TRANSACTION_FAILED",
    "Withdrawal transaction is missing asset identifier and anchor has multiple assets"
  );
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return Uint8Array.from(Buffer.from(base64, "base64"));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, "0");
  }
  return hex;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length < 2 || !parts[1]) {
      return null;
    }
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
    const padLength = (4 - (base64.length % 4)) % 4;
    const padded = base64.padEnd(base64.length + padLength, "=");
    const jsonStr =
      typeof Buffer !== "undefined"
        ? Buffer.from(padded, "base64").toString("utf8")
        : atob(padded);
    return JSON.parse(jsonStr) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function mapAnchorError(
  err: unknown,
  homeDomain: string,
  signerError?: unknown
): never {
  if (isNairaRampError(err)) {
    throw err;
  }
  if (signerError) {
    throw new NairaRampError(
      "SIGNER_REJECTED",
      "Signer rejected or failed during transaction signing",
      { cause: signerError }
    );
  }

  const errName =
    err && typeof err === "object" && "name" in err
      ? String((err as { name: unknown }).name)
      : "";
  const errMsg = err instanceof Error ? err.message : String(err);

  if (
    errName.includes("Signer") ||
    errMsg.toLowerCase().includes("user denied") ||
    errMsg.toLowerCase().includes("signer rejected")
  ) {
    throw new NairaRampError(
      "SIGNER_REJECTED",
      "Signer rejected transaction",
      { cause: err }
    );
  }

  if (
    errName.includes("Challenge") ||
    errName.includes("Passphrase") ||
    errName.includes("DomainSigning") ||
    errMsg.includes("challenge") ||
    errMsg.includes("Challenge") ||
    errMsg.includes("passphrase") ||
    errMsg.includes("Passphrase") ||
    errMsg.includes("400") ||
    errMsg.includes("401") ||
    errMsg.includes("403") ||
    errMsg.toLowerCase().includes("unauthorized") ||
    errMsg.toLowerCase().includes("authentication")
  ) {
    throw new NairaRampError(
      "AUTH_FAILED",
      `Authentication failed: ${errMsg}`,
      { cause: err }
    );
  }

  throw new NairaRampError(
    "ANCHOR_UNREACHABLE",
    `Failed to communicate with anchor at ${homeDomain}: ${errMsg}`,
    { cause: err }
  );
}

export function createRamp({
  network,
  anchorId,
  signer,
  clientDomain,
  horizonUrl,
  sorobanRpcUrl,
  allowMainnet,
  now,
}: CreateRampOptions): Ramp {
  const anchorEntry = getAnchor(anchorId);

  assertNetworkAllowed({
    network,
    anchor: anchorEntry,
    allowMainnet,
    now,
  });

  const wallet = network === "mainnet" ? Wallet.MainNet() : Wallet.TestNet();
  const anchorClient = wallet.anchor({ homeDomain: anchorEntry.homeDomain });
  const networkPassphrase =
    network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;

  let cachedToken: string | null = null;
  let cachedTokenExpSec: number | null = null;
  let authInFlight: Promise<string> | null = null;

  async function runAuthenticate(): Promise<string> {
    let publicKey: string;
    try {
      publicKey = await signer.getPublicKey();
    } catch (err) {
      throw new NairaRampError(
        "SIGNER_REJECTED",
        "Signer failed to provide public key",
        { cause: err }
      );
    }

    const accountKp = PublicKeypair.fromPublicKey(publicKey);

    let signerError: unknown = null;
    let pendingSign: Promise<Transaction> | null = null;

    const walletSigner: WalletSigner = {
      signWithClientAccount: ({ transaction }) => {
        pendingSign = (async () => {
          try {
            const existingCount = transaction.signatures.length;
            const xdr = transaction.toXDR();
            const signedXdr = await signer.signTransaction(
              xdr,
              networkPassphrase
            );
            const signedTx = TransactionBuilder.fromXDR(
              signedXdr,
              networkPassphrase
            ) as Transaction;
            const newSigs = signedTx.signatures.slice(existingCount);
            transaction.signatures.push(...newSigs);
            return transaction;
          } catch (err) {
            signerError = err;
            throw err;
          }
        })();
        return pendingSign as unknown as Transaction;
      },
      signWithDomainAccount: async ({ transactionXDR }) => {
        try {
          const signedXdr = await signer.signTransaction(
            transactionXDR,
            networkPassphrase
          );
          return TransactionBuilder.fromXDR(
            signedXdr,
            networkPassphrase
          ) as Transaction;
        } catch (err) {
          signerError = err;
          throw err;
        }
      },
    };

    try {
      const sep10 = await anchorClient.sep10();
      const sep10Internal = sep10 as unknown as {
        sign?: (params: unknown) => Promise<Transaction>;
      };
      const origSign = sep10Internal.sign;
      if (typeof origSign === "function") {
        sep10Internal.sign = async function (params: unknown) {
          const tx = await origSign.call(this, params);
          if (pendingSign) {
            await pendingSign;
          }
          return tx;
        };
      }

      const result = await sep10.authenticate({
        accountKp,
        walletSigner,
        ...(clientDomain ? { clientDomain } : {}),
      });

      const token = typeof result === "string" ? result : result.token;
      if (!token || typeof token !== "string") {
        throw new NairaRampError(
          "AUTH_FAILED",
          "Authentication returned invalid token"
        );
      }

      const payload = decodeJwtPayload(token);
      const exp = typeof payload?.exp === "number" ? payload.exp : null;

      cachedToken = token;
      cachedTokenExpSec = exp;

      return token;
    } catch (err) {
      mapAnchorError(err, anchorEntry.homeDomain, signerError);
    }
  }

  const ramp: Ramp = {
    anchor: anchorEntry,

    async authenticate(): Promise<string> {
      const nowSec = Math.floor(Date.now() / 1000);
      if (
        cachedToken &&
        cachedTokenExpSec !== null &&
        nowSec < cachedTokenExpSec - 60
      ) {
        return cachedToken;
      }

      if (authInFlight) {
        return authInFlight;
      }

      authInFlight = runAuthenticate().finally(() => {
        authInFlight = null;
      });
      return authInFlight;
    },

    async deposit(options: DepositOptions): Promise<{ id: string; url: string }> {
      const { assetCode, amount } = options;

      const isSupported = anchorEntry.assets.some((a) => a.code === assetCode);
      if (!isSupported) {
        throw new NairaRampError(
          "UNSUPPORTED_ASSET",
          `Asset ${assetCode} is not supported by anchor ${anchorEntry.id}`
        );
      }

      const token = await ramp.authenticate();

      let destinationAccount: string;
      try {
        destinationAccount = await signer.getPublicKey();
      } catch (err) {
        throw new NairaRampError(
          "SIGNER_REJECTED",
          "Signer failed to provide public key",
          { cause: err }
        );
      }

      try {
        const authToken = Types.AuthToken.from(token);
        const sep24 = anchorClient.sep24();

        const depositParams: {
          assetCode: string;
          authToken: Types.AuthToken;
          destinationAccount: string;
          extraFields?: { [key: string]: string };
        } = {
          assetCode,
          authToken,
          destinationAccount,
        };
        if (amount !== undefined) {
          depositParams.extraFields = { amount };
        }

        const resp = await sep24.deposit(depositParams);

        if (!resp || !resp.id || !resp.url) {
          const detail = resp?.error ? `: ${resp.error}` : "";
          throw new NairaRampError(
            "ANCHOR_UNREACHABLE",
            `Anchor at ${anchorEntry.homeDomain} returned invalid SEP-24 deposit response${detail}`
          );
        }

        return { id: resp.id, url: resp.url };
      } catch (err) {
        mapAnchorError(err, anchorEntry.homeDomain);
      }
    },

    async withdraw(
      options: WithdrawOptions
    ): Promise<{ id: string; url: string }> {
      const { assetCode, amount } = options;

      const isSupported = anchorEntry.assets.some((a) => a.code === assetCode);
      if (!isSupported) {
        throw new NairaRampError(
          "UNSUPPORTED_ASSET",
          `Asset ${assetCode} is not supported by anchor ${anchorEntry.id}`
        );
      }

      const token = await ramp.authenticate();

      let withdrawalAccount: string;
      try {
        withdrawalAccount = await signer.getPublicKey();
      } catch (err) {
        throw new NairaRampError(
          "SIGNER_REJECTED",
          "Signer failed to provide public key",
          { cause: err }
        );
      }

      try {
        const authToken = Types.AuthToken.from(token);
        const sep24 = anchorClient.sep24();

        const withdrawParams: {
          assetCode: string;
          authToken: Types.AuthToken;
          withdrawalAccount: string;
          extraFields?: { [key: string]: string };
        } = {
          assetCode,
          authToken,
          withdrawalAccount,
        };
        if (amount !== undefined) {
          withdrawParams.extraFields = { amount };
        }

        const resp = await sep24.withdraw(withdrawParams);

        if (!resp || !resp.id || !resp.url) {
          const detail = resp?.error ? `: ${resp.error}` : "";
          throw new NairaRampError(
            "ANCHOR_UNREACHABLE",
            `Anchor at ${anchorEntry.homeDomain} returned invalid SEP-24 withdraw response${detail}`
          );
        }

        return { id: resp.id, url: resp.url };
      } catch (err) {
        mapAnchorError(err, anchorEntry.homeDomain);
      }
    },

    async getTransaction(id: string): Promise<AnchorTransaction> {
      const token = await ramp.authenticate();

      try {
        const authToken = Types.AuthToken.from(token);
        const sep24 = anchorClient.sep24();
        const tx = await sep24.getTransactionBy({ authToken, id });

        return tx as unknown as AnchorTransaction;
      } catch (err) {
        mapAnchorError(err, anchorEntry.homeDomain);
      }
    },

    async getTransactions(
      options: GetTransactionsOptions
    ): Promise<AnchorTransaction[]> {
      const isSupported = anchorEntry.assets.some(
        (a) => a.code === options.assetCode
      );
      if (!isSupported) {
        throw new NairaRampError(
          "UNSUPPORTED_ASSET",
          `Asset ${options.assetCode} is not supported by anchor ${anchorEntry.id}`
        );
      }

      const token = await ramp.authenticate();

      try {
        const authToken = Types.AuthToken.from(token);
        const sep24 = anchorClient.sep24();
        const txs = await sep24.getTransactionsForAsset({
          authToken,
          assetCode: options.assetCode,
          noOlderThan: options.noOlderThan,
          limit: options.limit,
          kind: options.kind,
          pagingId: options.pagingId,
          lang: options.lang,
        });

        return txs as unknown as AnchorTransaction[];
      } catch (err) {
        mapAnchorError(err, anchorEntry.homeDomain);
      }
    },

    async getAnchorInfo(options?: {
      shouldRefresh?: boolean;
      lang?: string;
    }): Promise<AnchorInfo> {
      try {
        const sep24 = anchorClient.sep24();
        return await sep24.info(options?.shouldRefresh, options?.lang);
      } catch (err) {
        mapAnchorError(err, anchorEntry.homeDomain);
      }
    },

    async completeWithdrawal(id: string): Promise<{ hash: string }> {
      const tx = await ramp.getTransaction(id);

      if (tx.status !== "pending_user_transfer_start") {
        throw new NairaRampError(
          "TRANSACTION_FAILED",
          `Transaction ${id} is in status '${tx.status}', expected 'pending_user_transfer_start'`
        );
      }

      if (!tx.withdraw_anchor_account) {
        throw new NairaRampError(
          "TRANSACTION_FAILED",
          `Transaction ${id} is missing withdraw_anchor_account`
        );
      }

      if (!tx.amount_in) {
        throw new NairaRampError(
          "TRANSACTION_FAILED",
          `Transaction ${id} is missing amount_in`
        );
      }

      let memo: Memo = Memo.none();
      if (tx.withdraw_memo && tx.withdraw_memo_type) {
        const memoType = String(tx.withdraw_memo_type).toLowerCase();
        try {
          if (memoType === "text") {
            memo = Memo.text(tx.withdraw_memo);
          } else if (memoType === "id") {
            memo = Memo.id(tx.withdraw_memo);
          } else if (memoType === "hash") {
            const bytes = decodeBase64ToBytes(tx.withdraw_memo);
            if (bytes.length !== 32) {
              throw new NairaRampError(
                "TRANSACTION_FAILED",
                `Invalid hash memo length: expected 32 bytes, got ${bytes.length}`
              );
            }
            memo = Memo.hash(bytesToHex(bytes));
          } else {
            memo = new Memo(tx.withdraw_memo_type as MemoType, tx.withdraw_memo);
          }
        } catch (err) {
          if (isNairaRampError(err)) {
            throw err;
          }
          throw new NairaRampError(
            "TRANSACTION_FAILED",
            `Invalid withdrawal memo (${tx.withdraw_memo_type}): ${err instanceof Error ? err.message : String(err)}`,
            { cause: err }
          );
        }
      }

      const asset = resolvePaymentAsset(tx, anchorEntry.assets);

      let publicKey: string;
      try {
        publicKey = await signer.getPublicKey();
      } catch (err) {
        throw new NairaRampError(
          "SIGNER_REJECTED",
          "Signer failed to provide public key",
          { cause: err }
        );
      }

      const resolvedHorizonUrl =
        horizonUrl ??
        (network === "mainnet"
          ? "https://horizon.stellar.org"
          : "https://horizon-testnet.stellar.org");
      const server = new Horizon.Server(resolvedHorizonUrl);

      let baseFee = "1000";
      try {
        const feeStats = await server.feeStats();
        if (feeStats?.max_fee?.mode) {
          baseFee = String(feeStats.max_fee.mode);
        }
      } catch {
        baseFee = "1000";
      }

      let sourceAccount: Horizon.AccountResponse;
      try {
        sourceAccount = await server.loadAccount(publicKey);
      } catch (err) {
        throw new NairaRampError(
          "TRANSACTION_FAILED",
          `Failed to load account from Horizon: ${err instanceof Error ? err.message : String(err)}`,
          { cause: err }
        );
      }

      const builder = new TransactionBuilder(sourceAccount, {
        fee: baseFee,
        networkPassphrase,
      })
        .addOperation(
          Operation.payment({
            destination: tx.withdraw_anchor_account,
            asset,
            amount: tx.amount_in,
          })
        )
        .setTimeout(180);

      if (memo && memo.type !== "none") {
        builder.addMemo(memo);
      }

      const transaction = builder.build();

      let signedXdr: string;
      try {
        const xdr = transaction.toXDR();
        signedXdr = await signer.signTransaction(xdr, networkPassphrase);
      } catch (err) {
        throw new NairaRampError(
          "SIGNER_REJECTED",
          "Signer rejected withdrawal payment transaction",
          { cause: err }
        );
      }

      let signedTx: Transaction;
      try {
        signedTx = TransactionBuilder.fromXDR(
          signedXdr,
          networkPassphrase
        ) as Transaction;
      } catch (err) {
        throw new NairaRampError(
          "SIGNER_REJECTED",
          "Signer returned invalid signed transaction XDR",
          { cause: err }
        );
      }

      try {
        const res = await server.submitTransaction(signedTx);
        return { hash: res.hash };
      } catch (err) {
        const horizonErr = err as {
          response?: {
            data?: {
              extras?: {
                result_codes?: {
                  transaction?: string;
                  operations?: string[];
                };
              };
              detail?: string;
              title?: string;
            };
          };
          message?: string;
        };
        const responseData = horizonErr?.response?.data;
        const resultCodes = responseData?.extras?.result_codes;
        let detail = responseData?.detail || horizonErr?.message || String(err);
        if (resultCodes) {
          const txCode = resultCodes.transaction || "";
          const opCodes = Array.isArray(resultCodes.operations)
            ? resultCodes.operations.join(", ")
            : "";
          detail += ` (result_codes: transaction=${txCode}, operations=${opCodes})`;
        }
        throw new NairaRampError(
          "TRANSACTION_FAILED",
          `Horizon transaction submission failed: ${detail}`,
          { cause: err }
        );
      }
    },

    watch(
      id: string,
      handlers: WatchHandlers,
      options?: WatchOptions
    ): WatchSubscription {
      return watchTransaction(ramp, id, handlers, options);
    },

    async getPrice(options: GetPriceOptions): Promise<Quote> {
      return fetchPrice(options, {
        anchor: anchorEntry,
        anchorClient,
        authenticate: async () => {
          const rawToken = await ramp.authenticate();
          return { token: rawToken } as Types.AuthToken;
        },
      });
    },

    async getPrices(options: GetPricesOptions): Promise<IndicativePrice[]> {
      return fetchPrices(options, {
        anchor: anchorEntry,
        anchorClient,
        authenticate: async () => {
          const rawToken = await ramp.authenticate();
          return { token: rawToken } as Types.AuthToken;
        },
      });
    },

    async getQuoteInfo(options?: {
      shouldRefresh?: boolean;
    }): Promise<QuoteInfo> {
      return fetchQuoteInfo(options ?? {}, {
        anchor: anchorEntry,
        anchorClient,
        authenticate: async () => {
          const rawToken = await ramp.authenticate();
          return { token: rawToken } as Types.AuthToken;
        },
      });
    },

    async requestQuote(options: RequestQuoteOptions): Promise<FirmQuote> {
      return requestFirmQuote(options, {
        anchor: anchorEntry,
        anchorClient,
        authenticate: async () => {
          const rawToken = await ramp.authenticate();
          return { token: rawToken } as Types.AuthToken;
        },
      });
    },

    async getQuote(quoteId: string): Promise<FirmQuote> {
      return fetchQuoteById(quoteId, {
        anchor: anchorEntry,
        anchorClient,
        authenticate: async () => {
          const rawToken = await ramp.authenticate();
          return { token: rawToken } as Types.AuthToken;
        },
      });
    },

    async getKycStatus(
      options: KycStatusOptions = {}
    ): Promise<KycStatusResult> {
      return fetchKycStatus(options, {
        anchor: anchorEntry,
        anchorClient,
        authenticate: async () => {
          const rawToken = await ramp.authenticate();
          return { token: rawToken } as Types.AuthToken;
        },
      });
    },

    async putKyc(options: PutKycOptions): Promise<PutKycResult> {
      return submitKyc(options, {
        anchor: anchorEntry,
        anchorClient,
        authenticate: async () => {
          const rawToken = await ramp.authenticate();
          return { token: rawToken } as Types.AuthToken;
        },
      });
    },

    async deleteKyc(options: DeleteKycOptions = {}): Promise<void> {
      let accountAddress = options.accountAddress;
      if (accountAddress === undefined) {
        try {
          accountAddress = await signer.getPublicKey();
        } catch (err) {
          throw new NairaRampError(
            "SIGNER_REJECTED",
            "Signer failed to provide public key",
            { cause: err }
          );
        }
      }
      return deleteKycCustomer(
        { accountAddress, memo: options.memo },
        {
          anchor: anchorEntry,
          anchorClient,
          authenticate: async () => {
            const rawToken = await ramp.authenticate();
            return { token: rawToken } as Types.AuthToken;
          },
        }
      );
    },

    async depositSep6(options: Sep6DepositOptions): Promise<Sep6DepositResult> {
      let account: string;
      if (options.account !== undefined) {
        account = options.account;
      } else {
        try {
          account = await signer.getPublicKey();
        } catch (err) {
          throw new NairaRampError(
            "SIGNER_REJECTED",
            "Signer failed to provide public key",
            { cause: err }
          );
        }
      }
      return performSep6Deposit(options, {
        anchor: anchorEntry,
        anchorClient,
        account,
        authenticate: async () => {
          const rawToken = await ramp.authenticate();
          return { token: rawToken } as Types.AuthToken;
        },
      });
    },

    async withdrawSep6(
      options: Sep6WithdrawOptions
    ): Promise<Sep6WithdrawResult> {
      let account: string;
      if (options.account !== undefined) {
        account = options.account;
      } else {
        try {
          account = await signer.getPublicKey();
        } catch (err) {
          throw new NairaRampError(
            "SIGNER_REJECTED",
            "Signer failed to provide public key",
            { cause: err }
          );
        }
      }
      return performSep6Withdraw(options, {
        anchor: anchorEntry,
        anchorClient,
        account,
        authenticate: async () => {
          const rawToken = await ramp.authenticate();
          return { token: rawToken } as Types.AuthToken;
        },
      });
    },

    async getSep6Transaction(
      idOrOptions: string | GetSep6TransactionOptions
    ): Promise<Sep6Transaction> {
      const options: GetSep6TransactionOptions =
        typeof idOrOptions === "string" ? { id: idOrOptions } : idOrOptions;
      return fetchSep6Transaction(options, {
        anchor: anchorEntry,
        anchorClient,
        authenticate: async () => {
          const rawToken = await ramp.authenticate();
          return Types.AuthToken.from(rawToken);
        },
      });
    },

    async getSep6Transactions(
      options: GetSep6TransactionsOptions
    ): Promise<Sep6Transaction[]> {
      return fetchSep6Transactions(options, {
        anchor: anchorEntry,
        anchorClient,
        authenticate: async () => {
          const rawToken = await ramp.authenticate();
          return Types.AuthToken.from(rawToken);
        },
      });
    },

    getAssetContractId(assetCode: string): string {
      return resolveAssetContractId(assetCode, anchorEntry, network);
    },

    async getSorobanBalance(
      assetCode: string,
      options: SorobanBalanceOptions = {}
    ): Promise<SorobanBalanceResult> {
      let account = options.account;
      if (account === undefined) {
        try {
          account = await signer.getPublicKey();
        } catch (err) {
          throw new NairaRampError(
            "SIGNER_REJECTED",
            "Signer failed to provide public key",
            { cause: err }
          );
        }
      }
      return fetchSorobanBalance(assetCode, account, options, {
        anchor: anchorEntry,
        network,
        defaultSorobanRpcUrl: sorobanRpcUrl,
      });
    },

    async transferSoroban(
      options: SorobanTransferOptions
    ): Promise<SorobanTransferResult> {
      return transferSorobanAsset(options, signer, {
        anchor: anchorEntry,
        network,
        defaultSorobanRpcUrl: sorobanRpcUrl,
      });
    },
  };

  return ramp;
}
