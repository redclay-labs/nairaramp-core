import {
  Address,
  Asset,
  Contract,
  Networks,
  TransactionBuilder,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { isNairaRampError, NairaRampError } from "./errors.js";
import type { AnchorEntry } from "./registry/schema.js";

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

export interface SorobanClientContext {
  anchor: AnchorEntry;
  network: "testnet" | "mainnet";
  defaultSorobanRpcUrl?: string;
}

const DEFAULT_SOROBAN_TESTNET_RPC = "https://soroban-testnet.stellar.org";
const DEFAULT_SOROBAN_MAINNET_RPC = "https://mainnet.sorobanrpc.com";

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
