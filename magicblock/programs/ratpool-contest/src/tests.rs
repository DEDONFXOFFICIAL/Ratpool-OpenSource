use super::*;

const START: i64 = 1_800_000_000_000;
fn new(n: u8, entry: u64) -> (Pubkey, Contest) {
    let key = Pubkey::new_unique();
    let mut c = Contest {
        authority: Pubkey::new_unique(),
        nonce: Pubkey::new_unique(),
        validator: Pubkey::new_unique(),
        count: n,
        entry,
        phase: SEALED,
        version: VERSION,
        roster: (0..n).map(|_| Pubkey::new_unique()).collect(),
        ..Contest::default()
    };
    c.begin(key, START).unwrap();
    (key, c)
}
fn reload(c: &Contest) -> Contest {
    let mut bytes = vec![];
    c.try_serialize(&mut bytes).unwrap();
    assert!(bytes.len() <= Contest::space(c.count));
    Contest::try_deserialize(&mut bytes.as_slice()).unwrap()
}
fn event(ms: u32, action: Action) -> Input {
    Input { ms, action }
}
fn hit(ms: u32, a: u8, v: u8) -> Input {
    event(
        ms,
        Action::Damage {
            attacker: a,
            victim: v,
            life: 0,
            amount: 100_000,
            gas: false,
        },
    )
}
fn play(key: Pubkey, c: &mut Contest, mut actions: Vec<Input>) {
    let seconds = (c.deadline_ms - START) as u32 / 1000;
    actions.extend((1..seconds).map(|s| event(s * 1000, Action::Tick)));
    actions.sort_by_key(|i| i.ms);
    for batch in actions.chunks(BATCH) {
        c.record(
            key,
            c.sequence + 1,
            batch.to_vec(),
            START + i64::from(batch.last().unwrap().ms),
        )
        .unwrap();
        *c = reload(c);
    }
    assert!(c.finish(key, c.sequence, c.deadline_ms - 1).is_err());
    assert!(c.finish(key, c.sequence + 1, c.deadline_ms).is_err());
    c.finish(key, c.sequence, c.deadline_ms).unwrap();
    *c = reload(c);
    assert!(c.finish(key, c.sequence, c.deadline_ms).is_err());
    assert!(c
        .record(
            key,
            c.sequence + 1,
            vec![event(180000, Action::Tick)],
            c.deadline_ms
        )
        .is_err());
}

#[test]
fn survives_restart_and_tie_goes_to_first_kill() {
    let (key, mut c) = new(2, 1_000_000);
    play(
        key,
        &mut c,
        vec![
            hit(2100, 1, 0),
            event(4400, Action::Respawn { slot: 0, life: 0 }),
            hit(7000, 0, 1),
        ],
    );
    assert_eq!(c.scores, [10, 10]);
    assert_eq!(c.order, [1, 0]);
    assert_eq!(c.skulls, [4, 0]);
    assert_eq!(c.proposals[0], 1_800_000);
    assert_eq!(c.fee, 200_000);
    assert_eq!(c.phase, RANKED);
}
#[test]
fn no_points_refunds_without_awards() {
    let (key, mut c) = new(2, 1_000_000);
    play(key, &mut c, vec![hit(2100, 0, 0)]);
    assert_eq!(c.phase, REFUND);
    assert!(c.order.is_empty() && c.skulls.is_empty());
    assert_eq!(c.proposals, [0; 7]);
    assert_eq!(c.fee, 0);
}
#[test]
fn atomic_recovery_and_gaps() {
    let (key, mut c) = new(2, 1_000_000);
    let batch = vec![event(1000, Action::Tick), hit(1200, 0, 1)];
    let original = c.snapshot.clone();
    assert!(c.record(key, 1, batch, START + 2000).is_err());
    assert_eq!(c.snapshot, original);
    let tick = vec![event(1000, Action::Tick)];
    assert!(c
        .record(Pubkey::new_unique(), 1, tick.clone(), START + 1000)
        .is_err());
    assert!(c.record(key, 1, tick.clone(), START + 999).is_err());
    assert!(c.record(key, 2, tick.clone(), START + 1000).is_err());
    c.record(key, 1, tick.clone(), START + 1000).unwrap();
    let mut restored = reload(&c);
    assert!(restored.record(key, 1, tick, START + 1000).is_err());
    assert!(restored.finish(key, 1, c.deadline_ms).is_err());
    assert_eq!(restored.phase, RUNNING);
}

#[test]
fn full_zone_sample_is_atomic_and_bounded() {
    let (key, mut c) = new(40, 1_000_000);
    let mut frame: Vec<_> = (0..40)
        .map(|slot| {
            event(
                2000,
                Action::Position {
                    slot,
                    life: 0,
                    x: 100,
                    y: 100,
                },
            )
        })
        .collect();
    assert!(!valid_batch(40, &frame));
    frame.push(event(2000, Action::Tick));
    assert!(!valid_batch(39, &frame));
    for wrong in [frame[2].clone(), hit(2000, 1, 2), event(2000, Action::Tick)] {
        let mut bad = frame.clone();
        bad[0] = wrong;
        assert!(!valid_batch(40, &bad));
    }
    let mut stale = frame.clone();
    stale[39] = event(
        2000,
        Action::Position {
            slot: 39,
            life: 1,
            x: 100,
            y: 100,
        },
    );
    assert!(c.record(key, 1, stale, START + 2000).is_err());
    assert_eq!(c.sequence, 0);
    c.record(key, 1, frame, START + 2000).unwrap();
    assert_eq!(c.sequence, 41);
    assert_eq!(reload(&c).scores, vec![5; 40]);
}

#[test]
fn sewer_clock_checks_rotations_and_scores_all_seventeen_zones() {
    for n in [2, 40] {
        let key = Pubkey::new_unique();
        let mut c = Contest {
            authority: Pubkey::new_unique(),
            nonce: Pubkey::new_unique(),
            validator: Pubkey::new_unique(),
            count: n,
            entry: 1_000_000,
            phase: SEALED,
            version: VERSION,
            roster: (0..n).map(|_| Pubkey::new_unique()).collect(),
            ..Contest::default()
        };
        assert!(c.start_map(key, START, Some(17)).is_err());
        let mut active = if n == 2 { 14 } else { 16 };
        c.start_map(key, START, Some(active)).unwrap();
        assert!(c.start_map(key, START, Some(0)).is_err());
        let zones = sewer::zones();
        for s in 1..((c.deadline_ms - START) / 1000) as u32 {
            let ms = s * 1000;
            let observed = START + i64::from(ms);
            let next = (active + 1) % 17;
            if s == 1 {
                assert!(c
                    .record(key, 1, vec![event(ms, Action::Rotate { next })], observed)
                    .is_err());
            }
            let tick = if s % 42 == 0 {
                for invalid in [
                    Action::Tick,
                    Action::Rotate { next: active },
                    Action::Rotate { next: 17 },
                ] {
                    assert!(c
                        .record(key, c.sequence + 1, vec![event(ms, invalid)], observed)
                        .is_err());
                }
                active = next;
                Action::Rotate { next }
            } else {
                Action::Tick
            };
            let z = zones[active as usize];
            let mut rows: Vec<_> = (0..n)
                .map(|slot| {
                    event(
                        ms,
                        Action::Position {
                            slot,
                            life: 0,
                            y: z.y,
                            x: if slot == 0 {
                                z.x
                            } else {
                                z.x + (z.width / 2) as i32
                            },
                        },
                    )
                })
                .collect();
            rows.push(event(ms, tick));
            c.record(key, c.sequence + 1, rows, observed).unwrap();
            c = reload(&c);
            assert_eq!(c.scores[0], s * 5);
            assert!(c.scores[1..].iter().all(|score| *score == 0));
        }
        c.finish(key, c.sequence, c.deadline_ms).unwrap();
        assert_eq!(reload(&c).order[0], 0);
    }
}

#[test]
fn terminal_receipt_preserves_wallets_and_packs_stats_losslessly() {
    let (key, mut c) = new(40, 1_000_000);
    assert!(c.pack_receipt().is_err());
    let wallets = c.roster.clone();
    play(key, &mut c, vec![hit(2300, 0, 39)]);
    c.scores[..5].copy_from_slice(&[0, 126, 127, 16129, u32::MAX]);
    let expected: Vec<u32> = c
        .scores
        .iter()
        .chain(&c.health)
        .copied()
        .chain(c.skulls.iter().copied().map(u32::from))
        .collect();
    let order = c.order.clone();
    c.pack_receipt().unwrap();
    let mut c = reload(&c);
    assert_eq!(c.roster, wallets);
    assert_eq!(c.order, order);
    assert_eq!(c.version, COMPACT_RECEIPT);
    assert!(c.scores.is_empty() && c.health.is_empty() && c.skulls.is_empty());
    let mut bytes = c.snapshot.iter().copied();
    for value in expected {
        let (mut got, mut scale) = (0u64, 1u64);
        loop {
            let byte = bytes.next().unwrap();
            assert!((1..=254).contains(&byte));
            got += u64::from((byte - 1) % 127) * scale;
            if byte <= 127 {
                break;
            }
            scale *= 127;
        }
        assert_eq!(got, u64::from(value));
    }
    assert_eq!(bytes.next(), None);
    assert!(c.pack_receipt().is_err());
    let (key, mut refunded) = new(3, 1_000_000);
    play(key, &mut refunded, vec![]);
    refunded.pack_receipt().unwrap();
    assert_eq!(refunded.phase, REFUND);
    assert_eq!(refunded.snapshot.len(), 12);
    let (key, mut duel) = new(2, 1_000_000);
    play(key, &mut duel, vec![]);
    duel.pack_receipt().unwrap();
    assert_eq!(duel.roster.len(), 2);
    assert!(duel.snapshot.is_empty());
    let (_, mut aborted) = new(40, 1_000_000);
    aborted.phase = ABORTED;
    aborted.pack_receipt().unwrap();
    assert!(aborted.snapshot.is_empty() && aborted.order.is_empty());
}

#[test]
fn every_roster_and_tier_survives_storage() {
    for n in 2..=40 {
        for entry in [1, 10, 20, 50].map(|x| x * 1_000_000) {
            let (key, mut c) = new(n, entry);
            let mut actions: Vec<_> = (0..n)
                .map(|slot| {
                    event(
                        2000,
                        Action::Position {
                            slot,
                            life: 0,
                            x: 100,
                            y: 100,
                        },
                    )
                })
                .collect();
            actions.extend((1..n).map(|v| hit(2300, 0, v)));
            play(key, &mut c, actions);
            assert_eq!(c.order[0], 0);
            assert_eq!(c.order.len(), n as usize);
            assert_eq!(
                c.proposals.iter().sum::<u64>() + c.fee,
                u64::from(n) * entry
            );
            assert_eq!(c.fee, u64::from(n) * entry / 10);
            // At 2s and 3s the position is still within the 1500ms TTL.
            assert_eq!(
                c.scores[0],
                10 + (0..u32::from(n - 1)).map(|i| 10 + i.min(4)).sum::<u32>()
            );
        }
    }
}
