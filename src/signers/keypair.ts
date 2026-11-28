import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { isNairaRampError, NairaRampError } from "../errors.js";
import type { Signer } from "./types.js";

export function keypairSigner(secretKey: string): Signer {
  let kp: Keypair;
  try {
    kp = Keypair.fromSecret(secretKey);
  } catch (err) {
    throw new NairaRampError(
      "SIGNER_REJECTED",
      "Invalid Stellar secret key provided to keypairSigner",
      { cause: err }
    );
  }

  return {
    async getPublicKey(): Promise<string> {
      return kp.publicKey();
    },
    async signTransaction(xdr: string, networkPassphrase: string): Promise<string> {
      try {
        const tx = TransactionBuilder.fromXDR(xdr, networkPassphrase);
        tx.sign(kp);
        return tx.toXDR();
      } catch (err) {
        if (isNairaRampError(err)) throw err;
        throw new NairaRampError(
          "SIGNER_REJECTED",
          "Failed to sign transaction XDR with keypairSigner",
          { cause: err }
        );
      }
    },
  };
}
