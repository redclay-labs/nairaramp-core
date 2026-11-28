import {
  Address,
  Asset,
  Contract,
  Networks,
  StrKey,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { isNairaRampError, NairaRampError } from "./errors.js";
import type { AnchorEntry } from "./registry/schema.js";
import type { Signer } from "./signers/types.js";

export interface SorobanBalanceOptions {
  account?: string;
  sorobanRpcUrl?: string;
}

export interface SorobanBalanceResult {
  contractId: string;
  assetCode: string;
  account: string;
  balance: string;
  rawStroops: string;
}

export interface SorobanTransferOptions {
  assetCode: string;
  destination: string;
  amount: string;
  sorobanRpcUrl?: string;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

export interface SorobanTransferResult {
  hash: string;
  contractId: string;
  status: "SUCCESS";
}

export interface SorobanClientContext {
  anchor: AnchorEntry;
  network: "testnet" | "mainnet";
  defaultSorobanRpcUrl?: string;
}

const DEFAULT_SOROBAN_TESTNET_RPC = "https://soroban-testnet.stellar.org";
const DEFAULT_SOROBAN_MAINNET_RPC = "https://mainnet.sorobanrpc.com";

export function parseStroops(amount: string, decimals = 7): bigint {
  const trimmed = amount.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new NairaRampError(
      "TRANSACTION_FAILED",
      `Invalid positive decimal amount: '${amount}'`
    );
  }
  const [wholePart = "0", fracPart = ""] = trimmed.split(".");
  if (fracPart.length > decimals) {
    throw new NairaRampError(
      "TRANSACTION_FAILED",
      `Amount '${amount}' exceeds maximum ${decimals} decimal places`
    );
  }
  const paddedFrac = fracPart.padEnd(decimals, "0");
  const stroops = BigInt(`${wholePart}${paddedFrac}`);
  if (stroops <= 0n) {
    throw new NairaRampError(
      "TRANSACTION_FAILED",
      `Amount must be greater than zero: '${amount}'`
    );
  }
  return stroops;
}

export function formatStroops(rawStroops: bigint, decimals = 7): string {
  const negative = rawStroops < 0n;
  const abs = negative ? -rawStroops : rawStroops;
  const divisor = 10n ** BigInt(decimals);
  const whole = abs / divisor;
  const frac = abs % divisor;
  const fracStr = frac.toString().padStart(decimals, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${fracStr}`;
}

export function resolveAssetContractId(
  assetCode: string,
  anchor: AnchorEntry,
  network: "testnet" | "mainnet"
): string {
  const matched = anchor.assets.find((a) => a.code === assetCode);
  if (!matched) {
    throw new NairaRampError(
      "UNSUPPORTED_ASSET",
      `Asset ${assetCode} is not supported by anchor ${anchor.id}`
    );
  }

  const networkPassphrase =
    network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
  const stellarAsset = new Asset(matched.code, matched.issuer);
  return stellarAsset.contractId(networkPassphrase);
}

export async function fetchSorobanBalance(
  assetCode: string,
  account: string,
  options: SorobanBalanceOptions,
  ctx: SorobanClientContext
): Promise<SorobanBalanceResult> {
  const contractId = resolveAssetContractId(
    assetCode,
    ctx.anchor,
    ctx.network
  );

  const networkPassphrase =
    ctx.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
  const rpcUrl =
    options.sorobanRpcUrl ??
    ctx.defaultSorobanRpcUrl ??
    (ctx.network === "mainnet"
      ? DEFAULT_SOROBAN_MAINNET_RPC
      : DEFAULT_SOROBAN_TESTNET_RPC);

  try {
    const server = new rpc.Server(rpcUrl);
    const sourceAccount = await server.getAccount(account);
    const contract = new Contract(contractId);

    const tx = new TransactionBuilder(sourceAccount, {
      fee: "100",
      networkPassphrase,
    })
      .addOperation(contract.call("balance", new Address(account).toScVal()))
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
      const errorDetail =
        "error" in sim && typeof sim.error === "string"
          ? sim.error
          : "Soroban SAC balance simulation failed";
      throw new NairaRampError(
        "TRANSACTION_FAILED",
        `Soroban SAC balance query failed for ${assetCode} (${contractId}): ${errorDetail}`
      );
    }

    const decoded = scValToNative(sim.result.retval);
    const rawStroops =
      typeof decoded === "bigint" ? decoded : BigInt(String(decoded ?? "0"));

    return {
      contractId,
      assetCode,
      account,
      balance: formatStroops(rawStroops, 7),
      rawStroops: rawStroops.toString(),
    };
  } catch (err) {
    if (isNairaRampError(err)) {
      throw err;
    }
    throw new NairaRampError(
      "ANCHOR_UNREACHABLE",
      `Failed to query Soroban RPC (${rpcUrl}) for ${assetCode}: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err }
    );
  }
}

export async function transferSorobanAsset(
  options: SorobanTransferOptions,
  signer: Signer,
  ctx: SorobanClientContext
): Promise<SorobanTransferResult> {
  const contractId = resolveAssetContractId(
    options.assetCode,
    ctx.anchor,
    ctx.network
  );

  const destination = options.destination.trim();
  if (
    !StrKey.isValidEd25519PublicKey(destination) &&
    !StrKey.isValidContract(destination)
  ) {
    throw new NairaRampError(
      "TRANSACTION_FAILED",
      `Invalid Stellar destination address: '${options.destination}'`
    );
  }

  const rawStroops = parseStroops(options.amount, 7);

  let sourceAddress: string;
  try {
    sourceAddress = await signer.getPublicKey();
  } catch (err) {
    throw new NairaRampError(
      "SIGNER_REJECTED",
      "Signer failed to provide public key",
      { cause: err }
    );
  }

  const networkPassphrase =
    ctx.network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET;
  const rpcUrl =
    options.sorobanRpcUrl ??
    ctx.defaultSorobanRpcUrl ??
    (ctx.network === "mainnet"
      ? DEFAULT_SOROBAN_MAINNET_RPC
      : DEFAULT_SOROBAN_TESTNET_RPC);

  const pollIntervalMs = options.pollIntervalMs ?? 1500;
  const maxPollAttempts = options.maxPollAttempts ?? 20;

  let preparedXdr: string;
  const server = new rpc.Server(rpcUrl);
  try {
    const sourceAccount = await server.getAccount(sourceAddress);
    const contract = new Contract(contractId);
    const tx = new TransactionBuilder(sourceAccount, {
      fee: "100",
      networkPassphrase,
    })
      .addOperation(
        contract.call(
          "transfer",
          new Address(sourceAddress).toScVal(),
          new Address(destination).toScVal(),
          nativeToScVal(rawStroops, { type: "i128" })
        )
      )
      .setTimeout(180)
      .build();

    const prepared = await server.prepareTransaction(tx);
    preparedXdr = prepared.toXDR();
  } catch (err) {
    if (isNairaRampError(err)) throw err;
    throw new NairaRampError(
      "TRANSACTION_FAILED",
      `Failed to prepare Soroban SAC transfer for ${options.assetCode}: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err }
    );
  }

  let signedXdr: string;
  try {
    signedXdr = await signer.signTransaction(preparedXdr, networkPassphrase);
  } catch (err) {
    throw new NairaRampError(
      "SIGNER_REJECTED",
      "Signer rejected Soroban SAC transfer transaction",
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
      "Signer returned invalid signed Soroban transaction XDR",
      { cause: err }
    );
  }

  try {
    const sendRes = await server.sendTransaction(signedTx);
    if (sendRes.status === "ERROR" || sendRes.status === "TRY_AGAIN_LATER") {
      throw new NairaRampError(
        "TRANSACTION_FAILED",
        `Soroban RPC rejected transfer transaction (${sendRes.status})`
      );
    }

    const hash = sendRes.hash;
    for (let attempt = 0; attempt < maxPollAttempts; attempt++) {
      const txRes = await server.getTransaction(hash);
      if (txRes.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return { hash, contractId, status: "SUCCESS" };
      }
      if (txRes.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new NairaRampError(
          "TRANSACTION_FAILED",
          `Soroban transfer transaction ${hash} failed on ledger`
        );
      }
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }

    throw new NairaRampError(
      "TRANSACTION_FAILED",
      `Timed out waiting for Soroban transfer transaction ${hash}`
    );
  } catch (err) {
    if (isNairaRampError(err)) throw err;
    throw new NairaRampError(
      "ANCHOR_UNREACHABLE",
      `Failed to submit Soroban transfer to ${rpcUrl}: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err }
    );
  }
}
