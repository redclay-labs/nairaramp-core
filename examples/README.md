# Runnable Examples

## 5-Minute Stellar Testnet Quickstart

[testnet-quickstart.mjs](testnet-quickstart.mjs) runs a real end-to-end flow against Stellar Testnet (`horizon-testnet.stellar.org` and `testanchor.stellar.org`) with zero configuration or pre-funded keys.

### Prerequisites

- Node.js 20+
- pnpm 9+
- Internet access (for Friendbot, Horizon Testnet, and `testanchor.stellar.org`)

### Run

```bash
pnpm install
pnpm build
node examples/testnet-quickstart.mjs
```

### What It Does

1. Generates a fresh ephemeral testnet keypair (secret key is never printed) and funds it via Friendbot.
2. Submits a `changeTrust` transaction on Stellar Testnet for `SRT`.
3. Authenticates via **SEP-10** (`ramp.authenticate()`).
4. Fetches **SEP-24** `/info` (`ramp.getAnchorInfo()`).
5. Queries a **SEP-38** indicative price (`ramp.getPrice()`) and requests a binding firm quote (`ramp.requestQuote()`).
6. Starts a **SEP-24** hosted deposit (`ramp.deposit()`), fetches transaction status (`ramp.getTransaction()`), and queries history (`ramp.getTransactions()`).

### Expected Output

```text
=== @nairaramp/core v0.3.0 — Stellar Testnet Quickstart ===

[1/6] Ephemeral testnet account: G...
      Funded via Friendbot.
[2/6] Added SRT trustline (Horizon tx: <64-char-hex-hash>)
[3/6] SEP-10 authenticated with testanchor.stellar.org (JWT segments: 3)
[4/6] SEP-24 /info deposit assets: SRT, USDC, native
[5/6] SEP-38 indicative price: 10 SRT -> <amount> USD (rate: <rate>, fee: <fee>)
      SEP-38 firm quote ID: <uuid> (expires: <iso-timestamp>)
[6/6] SEP-24 deposit initiated:
      Transaction ID : <uuid>
      Status         : incomplete
      History count  : 1
      Interactive URL: https://testanchor.stellar.org/sep24/transactions/deposit/webapp?...

Done! Open the Interactive URL above in a browser to complete the testnet deposit.
```
