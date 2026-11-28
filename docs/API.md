# @nairaramp/core API Reference

This document describes the public API contract exported by `@nairaramp/core` (`src/index.ts`). Sibling packages such as `nairaramp-react` and `nairaramp-demo` build against these exact exports and signatures.

---

## Exports used by nairaramp-react

The following symbols exported by `@nairaramp/core` are consumed by `nairaramp-react`:
- `createRamp`
- `Ramp`
- `Signer`
- `TransactionStatus`
- `TERMINAL_STATUSES`
- `AnchorTransaction`
- `NairaRampError`
- `isNairaRampError`
- `NairaRampErrorCode`

---

## 1. Package Metadata

### `VERSION`
```typescript
const VERSION: string;
```
Current semver version string of the `@nairaramp/core` package.

```typescript
import { VERSION } from "@nairaramp/core";
console.log("NairaRamp SDK Version:", VERSION);
```

---

## 2. Core Ramp Client & Operations

### `createRamp(options: CreateRampOptions): Ramp`
Initializes a new `Ramp` instance configured for a specific anchor and network, using the supplied `Signer`. Calls `assertNetworkAllowed` immediately upon instantiation.

**Parameters:**
- `options.network`: `"testnet" | "mainnet"` - Stellar network target.
- `options.anchorId`: `string` - Registered anchor identifier (e.g., `"sdf-testanchor"`).
- `options.signer`: `Signer` - Signer instance implementing `getPublicKey` and `signTransaction`.
- `options.clientDomain?`: `string` - Optional client domain for SEP-10 authentication.
- `options.horizonUrl?`: `string` - Optional custom Horizon RPC URL (defaults to public Horizon for the selected network).
- `options.sorobanRpcUrl?`: `string` - Optional custom Soroban RPC URL (defaults to public Soroban RPC for the selected network).
- `options.allowMainnet?`: `boolean` - Required `true` when `network === "mainnet"`.
- `options.now?`: `() => Date` - Optional clock override for verifying anchor freshness (defaults to system clock).

**Throws:**
- `ANCHOR_NOT_FOUND` - If `anchorId` is not registered in the registry or if anchor network does not match requested network.
- `MAINNET_NOT_ALLOWED` - If `network === "mainnet"` and `allowMainnet !== true`.
- `ANCHOR_NOT_VERIFIED` - If `network === "mainnet"` and anchor `verifiedAt` is older than 90 days.

**Example:**
```typescript
import { createRamp, keypairSigner } from "@nairaramp/core";

const ramp = createRamp({
  network: "testnet",
  anchorId: "sdf-testanchor",
  signer: keypairSigner("SD4WZX23G7Y7N5F2B5Q23J3S7A66GJJ244M37DGBM5X57Q4X5H62K22L"),
});
```

---

### `Ramp` (interface)
The primary client interface returned by `createRamp`.

```typescript
interface Ramp {
  readonly anchor: AnchorEntry;
  authenticate(): Promise<string>;
  deposit(options: DepositOptions): Promise<{ id: string; url: string }>;
  withdraw(options: WithdrawOptions): Promise<{ id: string; url: string }>;
  getTransaction(id: string): Promise<AnchorTransaction>;
  getTransactions(options: GetTransactionsOptions): Promise<AnchorTransaction[]>;
  getAnchorInfo(options?: { shouldRefresh?: boolean; lang?: string }): Promise<AnchorInfo>;
  completeWithdrawal(id: string): Promise<{ hash: string }>;
  watch(id: string, handlers: WatchHandlers, options?: WatchOptions): WatchSubscription;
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
  getSep6Transaction(idOrOptions: string | GetSep6TransactionOptions): Promise<Sep6Transaction>;
  getSep6Transactions(options: GetSep6TransactionsOptions): Promise<Sep6Transaction[]>;
  getAssetContractId(assetCode: string): string;
  getSorobanBalance(assetCode: string, options?: SorobanBalanceOptions): Promise<SorobanBalanceResult>;
  transferSoroban(options: SorobanTransferOptions): Promise<SorobanTransferResult>;
}
```

#### `ramp.authenticate(): Promise<string>`
Executes SEP-10 authentication against the anchor's web auth server using the configured signer and returns a valid JWT string. Cached in memory until near expiration (60-second safety buffer) with concurrent call deduplication.

**Throws:**
- `SIGNER_REJECTED` - If user or signer denies challenge signing.
- `AUTH_FAILED` - If challenge verification or token issuance fails.
- `ANCHOR_UNREACHABLE` - If anchor web auth server cannot be contacted.

```typescript
const jwt = await ramp.authenticate();
console.log("SEP-10 JWT:", jwt);
```

#### `ramp.deposit(options: DepositOptions): Promise<{ id: string; url: string }>`
Initiates a SEP-24 hosted deposit flow. Validates asset code against registered anchor assets upfront before invoking network endpoints.

**Parameters:**
- `options.assetCode`: `string` - Asset code (e.g., `"SRT"`, `"NGNC"`).
- `options.amount?`: `string` - Optional initial deposit amount.

**Throws:**
- `UNSUPPORTED_ASSET` - If `assetCode` is not supported by the anchor.
- `AUTH_FAILED` - If authentication fails.
- `ANCHOR_UNREACHABLE` - If anchor SEP-24 server is unreachable.

```typescript
const { id, url } = await ramp.deposit({ assetCode: "SRT", amount: "100" });
console.log("Hosted deposit flow URL:", url);
```

#### `ramp.withdraw(options: WithdrawOptions): Promise<{ id: string; url: string }>`
Initiates a SEP-24 hosted withdrawal flow.

**Parameters:**
- `options.assetCode`: `string` - Asset code (e.g., `"SRT"`, `"NGNC"`).
- `options.amount?`: `string` - Optional withdrawal amount.

**Throws:**
- `UNSUPPORTED_ASSET` - If `assetCode` is not supported by the anchor.
- `AUTH_FAILED` - If authentication fails.
- `ANCHOR_UNREACHABLE` - If anchor SEP-24 server is unreachable.

```typescript
const { id, url } = await ramp.withdraw({ assetCode: "SRT", amount: "50" });
console.log("Hosted withdrawal flow URL:", url);
```

#### `ramp.getTransaction(id: string): Promise<AnchorTransaction>`
Fetches current status and metadata of a SEP-24 transaction by its unique identifier.

**Throws:**
- `AUTH_FAILED` - If authentication fails.
- `ANCHOR_UNREACHABLE` - If anchor endpoint cannot be reached.

```typescript
const tx = await ramp.getTransaction("sep24-transaction-id");
console.log("Transaction status:", tx.status);
```

#### `ramp.getTransactions(options: GetTransactionsOptions): Promise<AnchorTransaction[]>`
Queries SEP-24 transaction history for a supported asset via `sep24.getTransactionsForAsset`. Supports `noOlderThan`, `limit`, `kind` (`"deposit" | "withdrawal"`), `pagingId`, and `lang`.

**Throws:**
- `UNSUPPORTED_ASSET` - If `options.assetCode` is not in the anchor's asset list.
- `AUTH_FAILED` - If authentication fails.
- `ANCHOR_UNREACHABLE` - If anchor is unreachable.

#### `ramp.getAnchorInfo(options?: { shouldRefresh?: boolean; lang?: string }): Promise<AnchorInfo>`
Fetches SEP-24 `/info` metadata (deposit/withdraw asset limits, fees, and feature flags) via `sep24.info`.

**Throws:**
- `ANCHOR_UNREACHABLE` - If anchor `/info` fails.

#### `ramp.completeWithdrawal(id: string): Promise<{ hash: string }>`
Completes a pending withdrawal once status reaches `"pending_user_transfer_start"`. Fetches transaction details, builds and signs Stellar payment to `withdraw_anchor_account` with the required memo, submits to Horizon, and returns transaction hash.

**Throws:**
- `TRANSACTION_FAILED` - If transaction status is not `"pending_user_transfer_start"`, if payment fields are missing, or if Horizon submission fails.
- `SIGNER_REJECTED` - If signer denies signing the payment transaction.
- `ANCHOR_UNREACHABLE` - If Horizon or anchor is unreachable.

```typescript
const { hash } = await ramp.completeWithdrawal("sep24-transaction-id");
console.log("Payment transaction hash:", hash);
```

#### `ramp.watch(id: string, handlers: WatchHandlers): WatchSubscription`
Subscribes to transaction status changes with polling, exponential backoff, jitter, and automatic terminal status completion.

```typescript
const sub = ramp.watch("sep24-transaction-id", {
  onStatus: (status, tx) => console.log("Status:", status, tx.id),
  onComplete: (tx) => console.log("Completed:", tx.stellar_transaction_id),
  onError: (err) => console.error("Watcher error:", err.message),
});

// To cancel:
sub.stop();
```

#### `ramp.getPrice(options: GetPriceOptions): Promise<Quote>`
Fetches indicative pricing via SEP-38. Exactly one of `sellAmount` or `buyAmount` must be provided. Checks that anchor advertises `sep38` before making any network or auth call.

**Parameters:**
- `options.sellAsset`: `string` - SEP-38 formatted asset string (`"stellar:CODE:ISSUER"` or `"iso4217:NGN"`).
- `options.buyAsset`: `string` - SEP-38 formatted asset string.
- `options.sellAmount?`: `string` - Amount to sell.
- `options.buyAmount?`: `string` - Amount to buy.
- `options.context?`: `"sep6" | "sep24" | "sep31"` - Context (defaults to `"sep6"`).

**Throws:**
- `QUOTE_UNAVAILABLE` - If amount options are invalid, anchor lacks `sep38`, or anchor cannot provide a price.
- `AUTH_FAILED` - If authentication fails.
- `ANCHOR_UNREACHABLE` - If anchor endpoint is unreachable.

```typescript
const quote = await ramp.getPrice({
  sellAsset: "stellar:SRT:GCDNJUBQSX7AJWLJACMJ7I4BC3Z47BQUTMHEICZLE6MU4KQBRYG5JY6B",
  buyAsset: "iso4217:USD",
  sellAmount: "10",
});
console.log("Rate:", quote.price, "Buy amount:", quote.buyAmount);
```

#### `ramp.requestQuote(options: RequestQuoteOptions): Promise<FirmQuote>`
Requests a binding SEP-38 firm quote (`POST /quote`) with an `id` and `expiresAt` timestamp.

**Throws:**
- `QUOTE_UNAVAILABLE` - If amount options are invalid or anchor lacks `sep38`.
- `QUOTE_EXPIRED` - If the returned quote is already expired.
- `AUTH_FAILED` - If authentication fails.
- `ANCHOR_UNREACHABLE` - If anchor endpoint is unreachable.

#### `ramp.getQuote(quoteId: string): Promise<FirmQuote>`
Fetches an existing SEP-38 firm quote (`GET /quote/:id`).

**Throws:**
- `QUOTE_UNAVAILABLE` - If `quoteId` is empty, quote is not found, or anchor lacks `sep38`.
- `QUOTE_EXPIRED` - If the quote has expired.
- `AUTH_FAILED` - If authentication fails.
- `ANCHOR_UNREACHABLE` - If anchor endpoint is unreachable.

#### `ramp.getKycStatus(options?: KycStatusOptions): Promise<KycStatusResult>`
Queries SEP-12 customer KYC status and any required or provided fields. Checks that the anchor advertises `sep12` before authenticating.

**Parameters:**
- `options?.id`: `string` - Anchor customer ID.
- `options?.type`: `string` - Customer type (e.g. `"sep6-deposit"`).
- `options?.memo`: `string` - Optional customer memo.
- `options?.lang`: `string` - Preferred language code.
- `options?.transactionId`: `string` - Associated transaction ID.

**Throws:**
- `KYC_REQUIRED` - If no customer record exists (404 / `CustomerNotFoundError`).
- `AUTH_FAILED` - If authentication fails or anchor returns 401/403.
- `ANCHOR_UNREACHABLE` - If anchor does not advertise `sep12` or endpoint fails.

#### `ramp.putKyc(options: PutKycOptions): Promise<PutKycResult>`
Submits or updates SEP-12 customer KYC fields (`sep9Info` and optional binary documents `sep9BinaryInfo`). Calls `sep12.update` when `options.id` is provided, or `sep12.add` otherwise.

**Parameters:**
- `options.id?`: `string` - Existing customer ID (triggers update instead of add).
- `options.type?`: `string` - Customer type.
- `options.memo?`: `string` - Optional memo.
- `options.transactionId?`: `string` - Associated transaction ID.
- `options.fields?`: `Record<string, string>` - SEP-9 text fields.
- `options.binaryFields?`: `Record<string, Uint8Array>` - SEP-9 binary fields (e.g., ID photos).

**Throws:**
- `KYC_REQUIRED` - If no fields are supplied or anchor rejects with HTTP 400.
- `AUTH_FAILED` - If authentication fails or anchor returns 401/403.
- `ANCHOR_UNREACHABLE` - If anchor does not advertise `sep12` or endpoint fails.

#### `ramp.depositSep6(options: Sep6DepositOptions): Promise<Sep6DepositResult>`
Initiates a programmatic (non-interactive) SEP-6 deposit. Validates that the anchor advertises `sep6` and supports `options.assetCode`.

**Parameters:**
- `options.assetCode`: `string` - Asset code to deposit (e.g. `"NGNT"`).
- `options.account?`: `string` - Destination Stellar account (defaults to `signer.publicKey()`).
- `options.amount?`: `string` - Optional deposit amount.
- `options.type?`: `string` - Deposit method type supported by the anchor.
- `options.customerId?`: `string` - Optional SEP-12 customer ID.

**Throws:**
- `UNSUPPORTED_ASSET` - If `assetCode` is not in the anchor's asset list.
- `KYC_REQUIRED` - If the anchor returns `customer_info_needed` / missing KYC fields.
- `AUTH_FAILED` - If authentication fails or anchor returns 401/403.
- `ANCHOR_UNREACHABLE` - If anchor does not advertise `sep6` or endpoint fails.

#### `ramp.withdrawSep6(options: Sep6WithdrawOptions): Promise<Sep6WithdrawResult>`
Initiates a programmatic (non-interactive) SEP-6 withdrawal. Validates that the anchor advertises `sep6` and supports `options.assetCode`.

**Parameters:**
- `options.assetCode`: `string` - Asset code to withdraw (e.g. `"NGNT"`).
- `options.type`: `string` - Withdrawal method type (e.g. `"bank_account"`).
- `options.dest?`: `string` - Destination off-chain account identifier.
- `options.destExtra?`: `string` - Extra destination routing metadata (e.g. bank code).
- `options.amount?`: `string` - Optional withdrawal amount.
- `options.customerId?`: `string` - Optional SEP-12 customer ID.

**Throws:**
- `UNSUPPORTED_ASSET` - If `assetCode` is not in the anchor's asset list.
- `KYC_REQUIRED` - If the anchor returns `customer_info_needed` / missing KYC fields.
- `AUTH_FAILED` - If authentication fails or anchor returns 401/403.
- `ANCHOR_UNREACHABLE` - If anchor does not advertise `sep6` or endpoint fails.

---

## 3. Types for Core Ramp

### `CreateRampOptions`
```typescript
interface CreateRampOptions {
  network: "testnet" | "mainnet";
  anchorId: string;
  signer: Signer;
  clientDomain?: string;
  horizonUrl?: string;
  allowMainnet?: boolean;
  now?: () => Date;
}
```

### `DepositOptions`
```typescript
interface DepositOptions {
  assetCode: string;
  amount?: string;
}
```

### `WithdrawOptions`
```typescript
interface WithdrawOptions {
  assetCode: string;
  amount?: string;
}
```

### `AnchorTransaction`
```typescript
interface AnchorTransaction {
  id: string;
  status: TransactionStatus;
  amount_in?: string;
  amount_out?: string;
  withdraw_anchor_account?: string;
  withdraw_memo?: string;
  withdraw_memo_type?: string;
  stellar_transaction_id?: string;
  message?: string;
}
```

### `GetPriceOptions`
```typescript
interface GetPriceOptions {
  sellAsset: string;
  buyAsset: string;
  sellAmount?: string;
  buyAmount?: string;
  context?: "sep6" | "sep24" | "sep31";
}
```

### `Quote`
```typescript
interface Quote {
  sellAsset: string;
  buyAsset: string;
  sellAmount: string;
  buyAmount: string;
  price: string;
  totalFee: string;
  feeAsset: string;
}
```

---

## 4. Signers

All signers implement the common `Signer` interface:
```typescript
interface Signer {
  getPublicKey(): Promise<string>;
  signTransaction(xdr: string, networkPassphrase: string): Promise<string>;
}
```

### `keypairSigner(secretKey: string): Signer`
Creates an in-memory signer using a Stellar secret seed key (`S...`).

**Throws:**
- `NairaRampError("SIGNER_REJECTED")` - If secret key is invalid.

```typescript
import { keypairSigner } from "@nairaramp/core";
const signer = keypairSigner("SD4WZX23G7Y7N5F2B5Q23J3S7A66GJJ244M37DGBM5X57Q4X5H62K22L");
```

### `freighterSigner(): Signer`
Creates a signer backed by the Freighter browser extension API via `@stellar/freighter-api`.

**Throws:**
- `NairaRampError("SIGNER_REJECTED")` - If Freighter is not installed, user denies permission, or signature fails.

```typescript
import { freighterSigner } from "@nairaramp/core";
const signer = freighterSigner();
```

### `walletsKitSigner(kit: WalletsKitLike): Signer`
Wraps an initialized instance of `@creit.tech/stellar-wallets-kit`.

```typescript
import { walletsKitSigner } from "@nairaramp/core";
import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit";

const kit = new StellarWalletsKit({ ... });
const signer = walletsKitSigner(kit);
```

---

## 5. Transaction Watcher

### `TERMINAL_STATUSES`
```typescript
const TERMINAL_STATUSES: readonly [
  "completed",
  "refunded",
  "expired",
  "no_market",
  "too_small",
  "too_large",
  "error"
];
```

### `TransactionStatus`
```typescript
type TransactionStatus =
  | "incomplete"
  | "pending_user_transfer_start"
  | "pending_user_transfer_complete"
  | "pending_external"
  | "pending_anchor"
  | "pending_stellar"
  | "pending_trust"
  | "pending_user"
  | "completed"
  | "refunded"
  | "expired"
  | "no_market"
  | "too_small"
  | "too_large"
  | "error";
```

### `TerminalStatus`
```typescript
type TerminalStatus = (typeof TERMINAL_STATUSES)[number];
```

### `WatchHandlers`
```typescript
interface WatchHandlers {
  onStatus?: (status: TransactionStatus | string, transaction: AnchorTransaction) => void;
  onComplete?: (transaction: AnchorTransaction) => void;
  onError?: (error: NairaRampError) => void;
}
```

### `WatchSubscription`
```typescript
interface WatchSubscription {
  stop: () => void;
}
```

### `WatchableRamp`
```typescript
interface WatchableRamp {
  getTransaction(id: string): Promise<AnchorTransaction>;
}
```

### `WatchOptions`
```typescript
interface WatchOptions {
  initialDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  random?: () => number;
  signal?: AbortSignal;
}
```

### `watchTransaction(ramp: WatchableRamp, id: string, handlers: WatchHandlers, options?: WatchOptions): WatchSubscription`
Standalone polling watcher function with exponential backoff and bounded ±15% jitter by default.

---

## 6. Mainnet Safety Guard

### `assertNetworkAllowed(options: AssertNetworkAllowedOptions): void`
Verifies that the requested network and anchor meet safety requirements before any network activity occurs.

```typescript
function assertNetworkAllowed(options: {
  network: "testnet" | "mainnet";
  anchor: AnchorEntry;
  allowMainnet?: boolean;
  now?: () => Date;
}): void;
```

**Throws:**
- `MAINNET_NOT_ALLOWED` - When `network === "mainnet"` and `allowMainnet !== true`.
- `ANCHOR_NOT_FOUND` - When `anchor.network !== network`.
- `ANCHOR_NOT_VERIFIED` - When `network === "mainnet"` and `anchor.verifiedAt` is older than 90 days.

---

## 7. Anchor Registry

### `getAnchor(id: string): AnchorEntry`
Finds an anchor entry by its unique lowercase kebab-case id.

**Throws:**
- `ANCHOR_NOT_FOUND` - When anchor id is not registered.

```typescript
import { getAnchor } from "@nairaramp/core";
const anchor = getAnchor("sdf-testanchor");
console.log(anchor.name, anchor.homeDomain);
```

### `listAnchors(filter?: ListAnchorsFilter): AnchorEntry[]`
Returns list of registered anchors, optionally filtered by network (`"testnet"` or `"mainnet"`) or country code (ISO 3166-1 alpha-2).

```typescript
import { listAnchors } from "@nairaramp/core";
const testnetAnchors = listAnchors({ network: "testnet" });
```

### `AnchorEntrySchema` & `AnchorEntry`
Zod schema and inferred TypeScript type for anchor definitions.

```typescript
interface AnchorEntry {
  id: string;
  name: string;
  homeDomain: string;
  network: "testnet" | "mainnet";
  assets: Array<{ code: string; issuer: string }>;
  seps: Array<"sep6" | "sep10" | "sep12" | "sep24" | "sep38">;
  countries: string[];
  verifiedAt: string;
}
```

---

## 8. Errors

### `NairaRampError`
Base exception thrown by all public API functions in `@nairaramp/core`.

```typescript
class NairaRampError extends Error {
  readonly code: NairaRampErrorCode;
  readonly cause?: unknown;
  constructor(code: NairaRampErrorCode, message: string, options?: { cause?: unknown } | unknown);
}
```

### `isNairaRampError(e: unknown): e is NairaRampError`
Type-guard helper to detect `NairaRampError` instances safely across bundle boundaries.

```typescript
import { isNairaRampError } from "@nairaramp/core";

try {
  await ramp.deposit({ assetCode: "XYZ" });
} catch (err) {
  if (isNairaRampError(err)) {
    console.error("SDK Error Code:", err.code);
  }
}
```

### `NairaRampErrorCode`
Union type of all recognized error codes:
```typescript
type NairaRampErrorCode =
  | "AUTH_FAILED"
  | "ANCHOR_UNREACHABLE"
  | "ANCHOR_NOT_FOUND"
  | "KYC_REQUIRED"
  | "QUOTE_EXPIRED"
  | "QUOTE_UNAVAILABLE"
  | "UNSUPPORTED_ASSET"
  | "SIGNER_REJECTED"
  | "TRANSACTION_FAILED"
  | "MAINNET_NOT_ALLOWED"
  | "ANCHOR_NOT_VERIFIED";
```
