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
