import { createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { configPda, guardPda, PROGRAM_ID, type ConfigAccount, type EscrowProgram } from "../src/chain/escrow.js";
import { authority, mint, sponsor, ROOM_KEY, ROOM_CONFIGURED } from "./_lib.js";
import { DB_ENABLED } from "./_db.js";

const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const DATA = PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], LOADER)[0];
export const REVIEWED_V7 = process.env.REVIEWED_PROGRAM_SHA256 ?? "";
const SIZE = Number(process.env.REVIEWED_PROGRAM_BYTES);

export function matchesProgram(data: Buffer): boolean {
  if (!Number.isSafeInteger(SIZE) || SIZE <= 0 || !/^[0-9a-f]{64}$/.test(REVIEWED_V7)) return false;
  const end = 45 + SIZE;
  return data.length >= end && data.readUInt32LE(0) === 3 && data[12] === 1 &&
    data.subarray(end).every(byte => byte === 0) &&
    createHash("sha256").update(data.subarray(45, end)).digest("hex") === REVIEWED_V7;
}

export function matchesPolicy(c: ConfigAccount, room: PublicKey,
  keys: { mint: PublicKey; authority: PublicKey; admission: PublicKey; room: PublicKey }): boolean {
  return c.minPlayers === 2 && c.feeBps === 1000 && c.winnerCount === 7 &&
    c.winnerWeights.slice(0,7).join(",") === "10,9,8,6,5,4,3" && Number(c.refundDelay) === 1800 &&
    c.mint.equals(keys.mint) && c.authority.equals(keys.authority) &&
    c.admission.equals(keys.admission) && room.equals(keys.room);
}

// The deployment check and opening a new pool use the same finalized snapshot.
// No dependency here is required for closing or refunding an existing room.
export async function escrowReady(p: EscrowProgram): Promise<boolean> {
  if (!ROOM_CONFIGURED || !DB_ENABLED || Number(process.env.MATCH_SECONDS_OVERRIDE) > 0) return false;
  const [program, code, config, guard] = await p.provider.connection.getMultipleAccountsInfo(
    [PROGRAM_ID, DATA, configPda(), guardPda()], "finalized");
  if (!program?.executable || !program.owner.equals(LOADER) || program.data.length < 36 ||
      program.data.readUInt32LE(0) !== 2 || !program.data.subarray(4,36).equals(DATA.toBuffer()) ||
      !code?.owner.equals(LOADER) || !matchesProgram(code.data) ||
      !config?.owner.equals(PROGRAM_ID) || !guard?.owner.equals(PROGRAM_ID)) return false;
  const terms = p.coder.accounts.decode<ConfigAccount>("config", config.data);
  const signer = p.coder.accounts.decode<{roomKey: PublicKey}>("guard", guard.data);
  return matchesPolicy(terms, signer.roomKey, {
    mint: mint(), authority: authority().publicKey, admission: sponsor().publicKey, room: ROOM_KEY,
  });
}
