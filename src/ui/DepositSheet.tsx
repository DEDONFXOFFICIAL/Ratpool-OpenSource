import { useState } from "react";
import { CLUSTER } from "@/chain/config";
import { shortKey } from "@/wallet/WalletAdapter";
import { Sheet } from "./Sheet";
import { WalletTransferMethods, type WalletTransferMethod } from "./WalletTransferMethods";
import { StoneButton } from "./widgets";

export function DepositSheet({ address, copied, copyFailed, onCopy, onClose }: {
  address: string;
  copied: boolean;
  copyFailed: boolean;
  onCopy: () => void;
  onClose: () => void;
}) {
  const [method, setMethod] = useState<WalletTransferMethod>("bank");

  return (
    <Sheet title="Deposit" width={580} onClose={onClose}>
      <WalletTransferMethods direction="deposit" method={method} onChange={setMethod} />

      {method === "bank" ? (
        <section className="wallet-transfer-details" aria-label="Bank deposit preview">
          <h3 className="font-display">Bank transfer with PAJ</h3>
          <p>Add USDC from your local bank.</p>
          <div className="deposit-destination">
            <span>Receiving wallet</span>
            <strong>{shortKey(address)}</strong>
          </div>
          <ol className="wallet-transfer-steps">
            <li>Verify with PAJ</li>
            <li>Get bank details</li>
            <li>Receive USDC</li>
          </ol>
          <p className="wallet-transfer-status">Preview only. Bank setup and transfers are unavailable.</p>
        </section>
      ) : (
        <section className="wallet-transfer-details" aria-label="Crypto deposit">
          <h3 className="font-display">Your Solana address</h3>
          <p>{CLUSTER === "mainnet-beta" ? "Send USDC on Solana to this address." : `Send RatPool test USDC on ${CLUSTER} to this address.`}</p>
          <div className="deposit-address" tabIndex={0}>{address}</div>
          <StoneButton type="button" variant="gold" onClick={onCopy}>Copy address</StoneButton>
          {(copied || copyFailed) && (
            <p role="status">{copied ? "Address copied." : "Couldn’t copy. Select the address to copy it."}</p>
          )}
        </section>
      )}
    </Sheet>
  );
}
