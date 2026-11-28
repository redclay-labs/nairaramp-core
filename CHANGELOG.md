# Changelog

All notable changes to `@nairaramp/core` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.0] - 2026-11-28

### Added
- **Soroban SAC Read & Write Interop (`src/soroban.ts`, `src/ramp.ts`)**: Added `ramp.getAssetContractId`, `ramp.getSorobanBalance`, `ramp.transferSoroban` (prepare, sign, submit, and confirm SAC `transfer` via Soroban RPC), `resolveAssetContractId`, `formatStroops`, `parseStroops`, and `CreateRampOptions.sorobanRpcUrl`.
- **SEP-38 Discovery (`src/quotes.ts`, `src/ramp.ts`)**: Added `ramp.getQuoteInfo` (`/info`) and `ramp.getPrices` (`/prices`).
- **SEP-6 Transaction Lookup & History (`src/sep6.ts`, `src/ramp.ts`)**: Added `ramp.getSep6Transaction` and `ramp.getSep6Transactions`.
- **SEP-12 Customer Deletion (`src/kyc.ts`, `src/ramp.ts`)**: Added `ramp.deleteKyc`.
- **Watcher `AbortSignal` Support (`src/watcher.ts`)**: Added `WatchOptions.signal` for pre-aborted and mid-polling cancellation with listener cleanup.
- **Browser `Buffer`-Free Hash Memo Decoding (`src/ramp.ts`)**: Added `atob` + hex fallback for base64 hash memos in `completeWithdrawal`.
- **Automated Anchor Health-Check (`scripts/verify-anchors.mjs`, `.github/workflows/anchor-health.yml`)**: Weekly and on-demand verification of `stellar.toml`, advertised SEPs, and 90-day `verifiedAt` freshness.

## [0.3.0] - 2026-11-28

### Added
- **5-Minute Runnable Testnet Example (`examples/testnet-quickstart.mjs`, `examples/README.md`)**: End-to-end live Stellar Testnet script covering Friendbot funding, `SRT` trustline, SEP-10 auth, SEP-24 `/info`, SEP-38 indicative + firm quotes, and SEP-24 deposit + transaction history.
- **Expanded Live Testnet Integration Suite (`test/integration/`)**: Added live `testanchor.stellar.org` integration tests for SEP-12 (`putKyc` + `getKycStatus`), SEP-6 (`depositSep6`), SEP-38 firm quotes (`requestQuote` + `getQuote`), and SEP-24 (`getAnchorInfo` + `getTransactions`).
- **Property-Based & Fuzz Tests (`test/fuzz.test.ts`)**: Deterministic seeded fuzzing and regression fixtures for `AnchorEntrySchema`, JWT payload decoding, withdrawal memo/asset parsing, signer error wrapping, and cross-module error mapping.
- **Architecture Diagram & Known Limitations (`README.md`)**: Added ASCII architecture overview and honest documentation of current scope and anchor limitations.

### Fixed
- **SEP-12 `CustomerNotFoundError` Detection (`src/kyc.ts`)**: Fixed live `@stellar/typescript-wallet-sdk@6.0.0` `CustomerNotFoundError` classification (whose `.name` is `"Error"`) so missing customers map to `KYC_REQUIRED` instead of `ANCHOR_UNREACHABLE`.
- **`NairaRampError` Contract Enforcement (`src/signers/keypair.ts`, `src/ramp.ts`, `src/quotes.ts`, `src/sep6.ts`, `src/kyc.ts`)**: Wrapped `keypairSigner` secret/XDR parsing, `depositSep6`/`withdrawSep6` `signer.getPublicKey()`, and `completeWithdrawal` memo & signed XDR parsing so all public functions throw strictly `NairaRampError`; surfaced anchor `data.error` details in SEP-6 errors; standardized `isNairaRampError` across modules.
- **Documentation Accuracy (`README.md`, `docs/API.md`)**: Fixed `Signer.signTransaction` signature, 60-second SEP-10 JWT refresh window, complete `Ramp` interface listing, and removed stale `v0.1.0` / completed seed-issue references.

## [0.2.0] - 2026-11-16

### Added
- **SEP-12 KYC (`src/kyc.ts`)**: `ramp.getKycStatus(options?)` and `ramp.putKyc(options)` supporting SEP-9 text/binary fields, `add`/`update` routing, and `KYC_REQUIRED` mapping.
- **SEP-6 Non-Interactive Transfers (`src/sep6.ts`)**: `ramp.depositSep6(options)` and `ramp.withdrawSep6(options)` with asset/SEP-6 guards and KYC requirement mapping.
- **SEP-38 Firm Quotes (`src/quotes.ts`)**: `ramp.requestQuote(options)` and `ramp.getQuote(quoteId)` with `FirmQuote`, `RequestQuoteOptions`, and `QUOTE_EXPIRED` error mapping.
- **SEP-24 History & Metadata (`src/ramp.ts`)**: `ramp.getTransactions(options)` and `ramp.getAnchorInfo(options?)`.
- **Mainnet Anchor Registry**: Promoted live-verified Nigerian anchors `ngnc` (`NGNC`) and `cowrie` (`NGNT`) to `src/registry/anchors/`.
- **Contract & Config Extensions (`src/ramp.ts`)**: Exposed `ramp.anchor` metadata, `clientDomain` and `horizonUrl` options on `createRamp`, and `authInFlight` concurrency deduplication in `authenticate()`.
- **Watcher Jitter & Timing Options (`src/watcher.ts`)**: Bounded ±15% polling jitter and configurable `WatchOptions` (`initialDelayMs`, `maxDelayMs`, `jitterRatio`, `random`).
- **Tooling & CI**: Added `test:coverage` script, ignored `coverage/**` in ESLint, and added coverage + `npm pack --dry-run` verification to `.github/workflows/ci.yml`.

### Fixed
- **Withdrawal Asset Resolution (`src/ramp.ts`)**: `resolvePaymentAsset` now strictly validates asset strings and rejects ambiguous missing assets on multi-asset anchors with `NairaRampError("TRANSACTION_FAILED")`.

## [0.1.0] - 2026-11-08

### Added
- Core Ramp client (`createRamp`) integrating SEP-10 web authentication, SEP-24 hosted deposits, SEP-24 hosted withdrawals, and SEP-38 price quotes.
- Anchor Registry (`src/registry/`) with Zod schema validation (`AnchorEntrySchema`, `getAnchor`, `listAnchors`) and registered `sdf-testanchor`.
- Mainnet safety guard (`assertNetworkAllowed`) requiring explicit `allowMainnet: true` opt-in and enforcing a 90-day verification freshness check on anchors.
- Signer adapters:
  - In-memory secret key signer (`keypairSigner`).
  - Freighter browser extension adapter (`freighterSigner`).
  - Stellar Wallets Kit adapter (`walletsKitSigner`).
- Transaction watcher (`watchTransaction` and `ramp.watch`) with polling, exponential backoff, jitter, and terminal status callbacks.
- Complete withdrawal submission (`ramp.completeWithdrawal`) handling text, id, and base64 hash memos with Horizon fee stats fallback.
- Unified typed error hierarchy (`NairaRampError`, `isNairaRampError`) and standardized error codes (`NairaRampErrorCode`).
- Research report on Nigerian Stellar anchors (`docs/anchors-nigeria.md`) and draft definitions for mainnet anchors (`src/registry/drafts/`).
- Full TypeScript type definitions (`dist/index.d.ts`, `dist/index.d.cts`) and comprehensive API documentation (`docs/API.md`).

