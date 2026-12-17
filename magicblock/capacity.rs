//! Local compiled-program capacity check. Run using scripts/test-contest-capacity.sh.
//! This only exercises the contest's input loop. No remote endpoints or token accounts.
use anchor_lang::{
    prelude::Pubkey,
    solana_program::{
        clock::Clock,
        instruction::{AccountMeta, Instruction},
        system_program,
    },
};
use litesvm::LiteSVM;
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

const CREATE: [u8; 8] = [24, 30, 200, 40, 5, 28, 7, 119];
const REGISTER: [u8; 8] = [211, 124, 67, 15, 211, 194, 178, 240];
const BEGIN: [u8; 8] = [35, 150, 31, 42, 98, 141, 116, 108];
const BEGIN_SEWER: [u8; 8] = [168, 158, 248, 143, 35, 39, 254, 225];
const RECORD: [u8; 8] = [222, 57, 201, 216, 199, 90, 247, 136];

struct Round {
    svm: LiteSVM,
    signer: Keypair,
    program: Pubkey,
    account: Pubkey,
    seq: u64,
    peak: u64,
}
impl Round {
    fn send(&mut self, data: Vec<u8>, init: bool) -> Result<u64, String> {
        let owner = self.signer.pubkey();
        let mut accounts = vec![
            AccountMeta::new(owner, true),
            AccountMeta::new(self.account, false),
        ];
        if init {
            accounts.push(AccountMeta::new_readonly(system_program::ID, false));
        }
        let ix = Instruction {
            program_id: self.program,
            accounts,
            data,
        };
        let msg = Message::new_with_blockhash(&[ix], Some(&owner), &self.svm.latest_blockhash());
        let tx =
            VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &[&self.signer]).unwrap();
        self.svm
            .send_transaction(tx)
            .map(|meta| meta.compute_units_consumed)
            .map_err(|err| format!("{:?} {}", err.err, err.meta.logs.join(" ")))
    }

    fn create(n: u8, sewer: bool) -> Self {
        let mut svm = LiteSVM::new();
        let program = "8SbhbCEviiR2BSTVP8fPKxLmtb93gVKapTRYPWTR2zqB"
            .parse::<Pubkey>()
            .unwrap();
        let bin = std::fs::read(std::env::var("RATPOOL_CONTEST_SO").unwrap()).unwrap();
        svm.add_program(program, &bin).unwrap();
        let signer = Keypair::new();
        svm.airdrop(&signer.pubkey(), 1_000_000_000).unwrap();
        let nonce = Pubkey::new_unique();
        let account = Pubkey::find_program_address(
            &[
                b"ratpool-blitz-contest-v1",
                signer.pubkey().as_ref(),
                nonce.as_ref(),
            ],
            &program,
        )
        .0;
        let mut clock = svm.get_sysvar::<Clock>();
        clock.unix_timestamp = 1_800_000_000;
        svm.set_sysvar(&clock);
        let mut s = Self {
            svm,
            signer,
            program,
            account,
            seq: 0,
            peak: 0,
        };
        let mut init = CREATE.to_vec();
        init.extend(nonce.to_bytes());
        init.push(n);
        init.extend(1_000_000u64.to_le_bytes());
        init.extend(Pubkey::new_unique().to_bytes());
        s.send(init, true).unwrap();
        for group in (0..n).collect::<Vec<_>>().chunks(16) {
            let mut buf = REGISTER.to_vec();
            buf.extend((group.len() as u32).to_le_bytes());
            for _ in group {
                buf.extend(Pubkey::new_unique().to_bytes());
            }
            s.send(buf, false).unwrap();
        }
        let mut begin = if sewer { BEGIN_SEWER } else { BEGIN }.to_vec();
        if sewer {
            begin.push(16);
        }
        let cu = s.send(begin, false).unwrap();
        println!(
            "{} seats, begin {} CU, account {} bytes",
            n,
            cu,
            s.svm.get_account(&account).unwrap().data.len()
        );
        s
    }
    fn record(&mut self, inputs: &[Vec<u8>]) -> Result<(), String> {
        let mut buf = RECORD.to_vec();
        buf.extend((self.seq + 1).to_le_bytes());
        buf.extend((inputs.len() as u32).to_le_bytes());
        for input in inputs {
            buf.extend(input);
        }
        let cu = self.send(buf, false)?;
        self.seq += inputs.len() as u64;
        self.peak = self.peak.max(cu);
        Ok(())
    }
}

#[test]
fn replay_room() {
    let trace = std::fs::read_to_string(std::env::var("RATPOOL_ROOM_TRACE").unwrap()).unwrap();
    let mut room = Round::create(2, true);
    let mut clock = room.svm.get_sysvar::<Clock>();
    let mut ticks = 0;
    for line in trace.lines() {
        let mut fields = line.split_whitespace();
        let second: i64 = fields.next().unwrap().parse().unwrap();
        assert_eq!(second, ticks + 1);
        clock.unix_timestamp = 1_800_000_000 + second;
        room.svm.set_sysvar(&clock);
        let hex = fields.next().unwrap();
        let bytes: Vec<u8> = (0..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
            .collect();
        assert_eq!(bytes[..8], RECORD);
        let cu = room.send(bytes, false).unwrap();
        room.peak = room.peak.max(cu);
        let expected: Vec<u32> = fields.map(|s| s.parse().unwrap()).collect();
        if expected.is_empty() {
            continue;
        }
        let data = room.svm.get_account(&room.account).unwrap().data;
        let scores = 8 + 32 * 3 + 2 + 1 + 1 + 8 * 4 + 4 + 32 * 2 + 4;
        let values: Vec<_> = [0, 4, 12, 16]
            .iter()
            .map(|offset| {
                let start = scores + offset;
                u32::from_le_bytes(data[start..start + 4].try_into().unwrap())
            })
            .collect();
        assert_eq!(
            values, expected,
            "score or health divergence at second {second}"
        );
        ticks += 1;
    }
    assert_eq!(ticks, 179);
    println!("Room replay matched {ticks} ticks, peak {} CU", room.peak);
}

#[test]
fn contest_load() {
    for (n, seconds, sewer) in [
        (2u8, 180u32, false),
        (40, 600, false),
        (2, 180, true),
        (40, 600, true),
    ] {
        println!("Sewer map: {sewer}");
        let mut room = Round::create(n, sewer);
        let mut clock = room.svm.get_sysvar::<Clock>();
        let mut batches = 0;
        for second in 1..seconds {
            clock.unix_timestamp += 1;
            room.svm.set_sysvar(&clock);
            let ms = (second * 1000).to_le_bytes();
            let mut events = vec![];
            for slot in 0..n {
                let mut row = ms.to_vec();
                row.extend([4, slot]);
                row.extend(0u32.to_le_bytes());
                let (x, y): (i32, i32) = match (sewer, slot) {
                    (true, 0) => (5200, 1420),
                    (true, _) => (5360, 1420), // exact boundary, outside
                    (false, 0) => (100, 100),
                    (false, _) => (500, 100),
                };
                row.extend(x.to_le_bytes());
                row.extend(y.to_le_bytes());
                events.push(row);
            }
            let mut tick = ms.to_vec();
            if sewer && second % 42 == 0 {
                tick.extend([6, if second % 84 == 0 { 16 } else { 0 }]);
            } else {
                tick.push(5);
            }
            events.push(tick);
            room.record(&events).unwrap();
            batches += 1;
        }
        assert_eq!(room.seq, (seconds - 1) as u64 * u64::from(n + 1));
        let data = room.svm.get_account(&room.account).unwrap().data;
        let offset = 8 + 32 * 3 + 2 + 1 + 1 + 8 * 4;
        assert_eq!(
            u64::from_le_bytes(data[offset - 8..offset].try_into().unwrap()),
            room.seq
        );
        let scores = offset + 4 + 32 * n as usize + 4;
        let points = u32::from_le_bytes(data[scores..scores + 4].try_into().unwrap());
        let expected = (1..seconds).filter(|s| (s / 42) % 2 == 0).count() as u32 * 5;
        assert_eq!(points, expected);
        assert!(data[scores + 4..scores + 4 * n as usize]
            .iter()
            .all(|&b| b == 0));
        println!(
            "{n} seats, {} events, {batches} batches, peak {} CU, {points} points",
            room.seq, room.peak
        );
        // A same-time burst exercises the health transitions in one write.
        let mut burst = vec![];
        for victim in 1..n.min(21) {
            let mut row = ((seconds - 1) * 1000).to_le_bytes().to_vec();
            row.extend([0, 0, victim]);
            row.extend(0u32.to_le_bytes());
            row.extend(5000u32.to_le_bytes());
            row.push(0);
            burst.push(row);
        }
        room.record(&burst).unwrap();
        println!("{} health changes, peak {} CU", burst.len(), room.peak);
    }
}
