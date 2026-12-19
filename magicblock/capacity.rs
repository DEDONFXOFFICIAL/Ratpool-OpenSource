//! Local compiled-program capacity check. Run using scripts/test-contest-capacity.sh.
//! Local fixtures only. No remote endpoints or real balances.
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
const RECORD_COLLECTION: [u8; 8] = [135, 171, 37, 16, 147, 185, 54, 10];
const RECORD: [u8; 8] = [222, 57, 201, 216, 199, 90, 247, 136];

struct Round {
    svm: LiteSVM,
    signer: Keypair,
    program: Pubkey,
    account: Pubkey,
    seq: u64,
    peak: u64,
    // A simulated rollup view for the collection account only.
    bound: bool,
}
impl Round {
    fn send(&mut self, data: Vec<u8>, init: bool) -> Result<u64, String> {
        let owner = self.signer.pubkey();
        let mut accounts = vec![
            AccountMeta::new(owner, true),
            AccountMeta::new(self.account, false),
        ];
        if self.bound {
            accounts.push(AccountMeta::new_readonly(
                "Magic11111111111111111111111111111111111111"
                    .parse()
                    .unwrap(),
                false,
            ));
        }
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
            bound: false,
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
        let mut buf = if self.bound {
            RECORD_COLLECTION
        } else {
            RECORD
        }
        .to_vec();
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
    replay(&mut Round::create(2, true));
}
fn replay(room: &mut Round) {
    let trace = std::fs::read_to_string(std::env::var("RATPOOL_ROOM_TRACE").unwrap()).unwrap();
    let mut clock = room.svm.get_sysvar::<Clock>();
    let start = clock.unix_timestamp;
    let mut ticks = 0;
    for line in trace.lines() {
        let mut fields = line.split_whitespace();
        let second: i64 = fields.next().unwrap().parse().unwrap();
        assert_eq!(second, ticks + 1);
        clock.unix_timestamp = start + second;
        room.svm.set_sysvar(&clock);
        let hex = fields.next().unwrap();
        let mut bytes: Vec<u8> = (0..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
            .collect();
        assert_eq!(bytes[..8], RECORD);
        if room.bound {
            bytes[..8].copy_from_slice(&RECORD_COLLECTION);
        }
        let cu = room.send(bytes, false).unwrap();
        room.peak = room.peak.max(cu);
        let expected: Vec<u32> = fields.map(|s| s.parse().unwrap()).collect();
        if expected.is_empty() {
            continue;
        }
        let data = room.svm.get_account(&room.account).unwrap().data;
        let scores =
            (if room.bound { 126 } else { 8 }) + 32 * 3 + 2 + 1 + 1 + 8 * 4 + 4 + 32 * 2 + 4;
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
        load(&mut Round::create(n, sewer), n, seconds, sewer);
    }
}
fn load(room: &mut Round, n: u8, seconds: u32, sewer: bool) {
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
    let offset = (if room.bound { 126 } else { 8 }) + 32 * 3 + 2 + 1 + 1 + 8 * 4;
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

// Use the escrow crate's actual serializers and the SPL Token account layout.
// The source, config and vault are read-only synthetic accounts in LiteSVM.
#[test]
fn bind_collected_roster() {
    use anchor_lang::AccountSerialize;
    use ratpool_escrow::{constants::*, state::*};
    use solana_account::Account;
    let mut svm = LiteSVM::new();
    let engine = "8SbhbCEviiR2BSTVP8fPKxLmtb93gVKapTRYPWTR2zqB"
        .parse::<Pubkey>()
        .unwrap();
    svm.add_program(
        engine,
        &std::fs::read(std::env::var("RATPOOL_CONTEST_SO").unwrap()).unwrap(),
    )
    .unwrap();
    let delegation = "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        .parse::<Pubkey>()
        .unwrap();
    let program = std::env::var_os("RATPOOL_DELEGATION_SO");
    if let Some(path) = &program {
        svm.add_program(delegation, &std::fs::read(path).unwrap())
            .unwrap();
    }
    let authority = Keypair::new();
    let delivery = Keypair::new();
    let validator = Pubkey::new_unique();
    let mint = Pubkey::new_unique();
    let fee_wallet = Pubkey::new_unique();
    for signer in [&delivery, &authority] {
        svm.airdrop(&signer.pubkey(), 1_000_000_000).unwrap();
    }
    let mut clock = svm.get_sysvar::<Clock>();
    let at = 1_800_000_000i64;
    clock.unix_timestamp = at;
    svm.set_sysvar(&clock);
    let escrow = ratpool_escrow::ID;
    let pda = |seeds: &[&[u8]]| Pubkey::find_program_address(seeds, &escrow);
    let (config, bump) = pda(&[CONFIG_SEED]);
    let mut data = vec![];
    Config {
        winner_count: 7,
        winner_weights: default_payout_weights(),
        authority: authority.pubkey(),
        pending_authority: None,
        admission: Pubkey::new_unique(),
        fee_wallet,
        mint,
        fee_bps: 1000,
        min_players: 2,
        refund_delay: 1800,
        bump,
    }
    .try_serialize(&mut data)
    .unwrap();
    let account = |data: Vec<u8>, owner| Account {
        lamports: 100_000_000,
        data,
        owner,
        executable: false,
        rent_epoch: 0,
    };
    svm.set_account(config, account(data, escrow)).unwrap();
    for (i, case) in [
        "wrong owner",
        "unsealed",
        "stale instance",
        "expired",
        "short window",
        "duplicate wallet",
        "duplicate destination",
        "partial",
        "wrong mint",
        "short vault",
        "wrong validator",
        "wrong map",
        "wrong weights",
        "wrong authority",
        "wrong version",
        "wrong pool",
        "frozen",
        "two",
        "forty",
    ]
    .into_iter()
    .enumerate()
    {
        let id = i as u64 + 10;
        let n = if case == "forty" { 40 } else { 2 };
        let (source, bump) = pda(&[MATCH_SEED, &id.to_le_bytes()]);
        let vault = pda(&[VAULT_SEED, source.as_ref()]).0;
        let collection = Pubkey::find_program_address(
            &[b"ratpool-collection-v1", source.as_ref(), &at.to_le_bytes()],
            &engine,
        )
        .0;
        let mut players: Vec<_> = (0..n)
            .map(|_| Player {
                key: Pubkey::new_unique(),
                token_account: Pubkey::new_unique(),
                status: PlayerStatus::Collected,
            })
            .collect();
        if case == "duplicate wallet" {
            players[1].key = players[0].key;
        }
        if case == "duplicate destination" {
            players[1].token_account = players[0].token_account;
        }
        if case == "partial" {
            players[1].status = PlayerStatus::Joined;
        }
        let roster: Vec<_> = players.iter().map(|p| p.key).collect();
        players.insert(
            1,
            Player {
                key: Pubkey::new_unique(),
                token_account: Pubkey::new_unique(),
                status: PlayerStatus::Dropped,
            },
        );
        let weights = pool_bracket(n).unwrap();
        let mut winner_weights = [0; 12];
        winner_weights[..weights.len()].copy_from_slice(weights);
        if case == "wrong weights" {
            winner_weights[0] += 1;
        }
        let pool = n as u64 * 1_000_000;
        let m = Match {
            economy_version: if case == "wrong version" { 6 } else { 7 },
            winner_count: weights.len() as u8,
            winner_weights,
            id,
            entry: 1_000_000,
            fee_bps: 1000,
            fee_wallet,
            min_players: 2,
            refund_delay: 1800,
            refund_after: at
                + match case {
                    "expired" => 0,
                    "short window" => 185,
                    _ => 1800,
                },
            state: if case == "unsealed" {
                MatchState::Open
            } else {
                MatchState::Collected
            },
            collected_at: if case == "stale instance" { at - 1 } else { at },
            pool: if case == "wrong pool" { pool - 1 } else { pool },
            bump,
            players,
        };
        let mut data = vec![];
        m.try_serialize(&mut data).unwrap();
        svm.set_account(
            source,
            account(
                data,
                if case == "wrong owner" {
                    engine
                } else {
                    escrow
                },
            ),
        )
        .unwrap();
        let mut tokens = vec![0; 165];
        tokens[0..32].copy_from_slice(if case == "wrong mint" {
            fee_wallet.as_ref()
        } else {
            mint.as_ref()
        });
        tokens[32..64].copy_from_slice(source.as_ref());
        tokens[64..72].copy_from_slice(
            &(if case == "short vault" {
                pool - 1
            } else {
                pool
            })
            .to_le_bytes(),
        );
        tokens[108] = if case == "frozen" { 2 } else { 1 };
        svm.set_account(vault, account(tokens, anchor_spl::token::ID))
            .unwrap();
        let before = [source, vault].map(|k| svm.get_account(&k).unwrap().data);
        let mut data = vec![229, 86, 62, 60, 210, 136, 103, 143];
        data.extend(id.to_le_bytes());
        data.extend(at.to_le_bytes());
        data.extend(if case == "wrong validator" {
            [0; 32]
        } else {
            validator.to_bytes()
        });
        data.push(if case == "wrong map" { 17 } else { 16 });
        let impostor = Keypair::new();
        let admin = if case == "wrong authority" {
            &impostor
        } else {
            &authority
        };
        let ix = Instruction {
            program_id: engine,
            accounts: vec![
                AccountMeta::new_readonly(admin.pubkey(), true),
                AccountMeta::new(delivery.pubkey(), true),
                AccountMeta::new_readonly(config, false),
                AccountMeta::new_readonly(source, false),
                AccountMeta::new_readonly(vault, false),
                AccountMeta::new(collection, false),
                AccountMeta::new_readonly(system_program::ID, false),
            ],
            data,
        };
        let tx = |svm: &LiteSVM| {
            VersionedTransaction::try_new(
                VersionedMessage::Legacy(Message::new_with_blockhash(
                    std::slice::from_ref(&ix),
                    Some(&delivery.pubkey()),
                    &svm.latest_blockhash(),
                )),
                &[&delivery, admin],
            )
            .unwrap()
        };
        let result = svm.send_transaction(tx(&svm));
        if matches!(case, "two" | "forty") {
            let cost = result.unwrap().compute_units_consumed;
            let acc = svm.get_account(&collection).unwrap();
            assert_eq!(acc.owner, engine);
            let d = acc.data;
            assert_eq!(&d[..8], &[48, 160, 232, 205, 191, 207, 26, 141]);
            assert_eq!(&d[8..12], &[1, 0, 1, 0]);
            assert_eq!(&d[12..44], source.as_ref());
            assert_eq!(&d[52..84], mint.as_ref());
            assert_eq!(&d[124..126], &[16, 0]);
            let game = &d[126..];
            assert_eq!(&game[..32], delivery.pubkey().as_ref());
            assert_ne!(&game[32..64], &[0; 32]);
            assert_eq!(&game[64..96], validator.as_ref());
            assert_eq!(&game[98..100], &[n as u8, 1]);
            for (slot, wallet) in roster.iter().enumerate() {
                assert_eq!(&game[136 + 32 * slot..168 + 32 * slot], wallet.as_ref());
            }
            svm.expire_blockhash();
            assert!(svm.send_transaction(tx(&svm)).is_err(), "repeat bind");
            println!(
                "Bound {n} collected seats in escrow order: {cost} CU, {} bytes",
                d.len()
            );
            if program.is_some() {
                let meta = |prefix: &[u8], owner: &Pubkey| {
                    AccountMeta::new(
                        Pubkey::find_program_address(&[prefix, collection.as_ref()], owner).0,
                        false,
                    )
                };
                let mut bytes = vec![250, 201, 122, 23, 167, 155, 51, 116];
                bytes.extend(at.to_le_bytes());
                let delegate = |svm: &mut LiteSVM, payer: &Keypair| {
                    let ix = Instruction {
                        program_id: engine,
                        accounts: vec![
                            AccountMeta::new(payer.pubkey(), true),
                            AccountMeta::new_readonly(source, false),
                            meta(b"buffer", &engine),
                            meta(b"delegation", &delegation),
                            meta(b"delegation-metadata", &delegation),
                            AccountMeta::new(collection, false),
                            AccountMeta::new_readonly(engine, false),
                            AccountMeta::new_readonly(delegation, false),
                            AccountMeta::new_readonly(system_program::ID, false),
                        ],
                        data: bytes.clone(),
                    };
                    svm.send_transaction(
                        VersionedTransaction::try_new(
                            VersionedMessage::Legacy(Message::new_with_blockhash(
                                &[ix],
                                Some(&payer.pubkey()),
                                &svm.latest_blockhash(),
                            )),
                            &[payer],
                        )
                        .unwrap(),
                    )
                };
                assert!(
                    delegate(&mut svm, &authority).is_err(),
                    "wrong delivery signer"
                );
                assert_eq!(svm.get_account(&collection).unwrap().data, d);
                let cost = delegate(&mut svm, &delivery)
                    .unwrap()
                    .compute_units_consumed;
                let delegated = svm.get_account(&collection).unwrap();
                assert_eq!(delegated.owner, delegation);
                let mut expected = d;
                expected[125] = 1;
                assert_eq!(delegated.data, expected);
                let record = svm
                    .get_account(&meta(b"delegation", &delegation).pubkey)
                    .unwrap();
                assert_eq!(record.owner, delegation);
                assert_eq!(&record.data[8..40], validator.as_ref());
                svm.expire_blockhash();
                assert!(
                    delegate(&mut svm, &delivery).is_err(),
                    "duplicate delegation"
                );
                println!("Delegated {n} seats via MagicBlock CPI: {cost} CU");

                // Simulate the ER view in an independent VM. The executable
                // placeholder for the Magic program is only checked for its
                // address. Never invoke it or claim a commit on this VM.
                let mut er = LiteSVM::new();
                let bin = std::fs::read(std::env::var("RATPOOL_CONTEST_SO").unwrap()).unwrap();
                er.add_program(engine, &bin).unwrap();
                er.add_program(
                    "Magic11111111111111111111111111111111111111"
                        .parse::<Pubkey>()
                        .unwrap(),
                    &bin,
                )
                .unwrap();
                er.set_account(collection, account(expected.clone(), engine))
                    .unwrap();
                er.airdrop(&delivery.pubkey(), 1_000_000_000).unwrap();
                let mut room = Round {
                    svm: er,
                    signer: delivery.insecure_clone(),
                    program: engine,
                    account: collection,
                    seq: 0,
                    peak: 0,
                    bound: true,
                };
                let mut time = clock.clone();
                time.unix_timestamp += 4;
                room.svm.set_sysvar(&time);
                let begin = vec![120, 243, 182, 106, 36, 83, 18, 182];
                assert!(room
                    .send(begin.clone(), false)
                    .unwrap_err()
                    .contains("Invalid clock"));
                time.unix_timestamp += 1;
                room.svm.set_sysvar(&time);
                room.svm.expire_blockhash();
                let cost = room.send(begin.clone(), false).unwrap();
                let active = room.svm.get_account(&collection).unwrap().data;
                assert_eq!(active[126 + 99], 2);
                room.svm.expire_blockhash();
                assert!(room.send(begin, false).is_err(), "restart clock");
                if let Ok(dir) = std::env::var("RATPOOL_COLLECTION_FIXTURES") {
                    let folder = std::path::Path::new(&dir).join(n.to_string());
                    std::fs::create_dir(&folder).unwrap();
                    for (name, bytes) in [
                        ("id", id.to_le_bytes().to_vec()),
                        ("config", svm.get_account(&config).unwrap().data),
                        ("match", before[0].clone()),
                        ("vault", before[1].clone()),
                        ("delegated", expected),
                        ("record", record.data),
                        ("active", active),
                    ] {
                        std::fs::write(folder.join(name), bytes).unwrap();
                    }
                }
                println!("Started {n} seats on simulated ER: {cost} CU");
                if n == 2 {
                    replay(&mut room);
                } else {
                    load(&mut room, 40, 600, true);
                }
            }
        } else {
            assert!(result.is_err(), "accepted {case}");
            assert!(
                svm.get_account(&collection).is_none(),
                "partial bind {case}"
            );
        }
        assert_eq!(
            before,
            [source, vault].map(|k| svm.get_account(&k).unwrap().data)
        );
    }
}
