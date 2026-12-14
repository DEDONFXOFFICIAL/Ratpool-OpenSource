import { Icon } from "./icons";
import { Coin, StoneButton } from "./widgets";

export type WalletTransferMethod = "bank" | "crypto";

export function WalletTransferMethods({ direction, method, onChange, disabled }: {
  direction: "deposit" | "withdraw";
  method: WalletTransferMethod;
  onChange: (method: WalletTransferMethod) => void;
  disabled?: boolean;
}) {
  const prefix = direction === "deposit" ? "From" : "To";
  return (
    <div className="wallet-transfer-methods" role="group" aria-label={direction === "deposit" ? "Deposit method" : "Withdrawal method"}>
      <StoneButton type="button" disabled={disabled} variant={method === "bank" ? "gold" : undefined} aria-pressed={method === "bank"} onClick={() => onChange("bank")}>
        <Icon name="bank" size={22} /> {prefix} Bank
      </StoneButton>
      <StoneButton type="button" disabled={disabled} variant={method === "crypto" ? "gold" : undefined} aria-pressed={method === "crypto"} onClick={() => onChange("crypto")}>
        <Coin size={22} /> {prefix} Crypto
      </StoneButton>
    </div>
  );
}
