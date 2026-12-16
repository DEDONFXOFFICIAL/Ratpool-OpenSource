use super::*;
use crate::competition::{Competition, Event, Fact, Identity, Rejection, VERSION};
use ratpool_rules::{Outcome, Zone};

const BASE: i64 = 1_800_000_000_000;
fn session(count: u8) -> (Identity, Competition) {
    let mut roster = super::tests::roster_with(count);
    roster.seal().unwrap();
    let id = Identity {
        context: [1; 32],
        version: VERSION,
        match_key: roster.escrow_match,
        authority: roster.authority,
    };
    let zones = [100, 1000]
        .into_iter()
        .map(|x| Zone {
            x,
            y: 100,
            width: 100,
            height: 100,
        })
        .collect();
    (
        id,
        Competition::start(id, roster, 50_000_000, zones, 0, BASE, BASE).unwrap(),
    )
}

fn send(
    game: &mut Competition,
    id: Identity,
    ms: i64,
    fact: Fact,
) -> std::result::Result<(), Rejection> {
    let at_ms = BASE + ms;
    game.accept(
        Event {
            id,
            sequence: game.sequence() + 1,
            at_ms,
            fact,
        },
        at_ms,
    )
}
fn tick(g: &mut Competition, id: Identity, ms: i64) {
    let (i, expires) = g.zone();
    send(
        g,
        id,
        ms,
        Fact::Tick {
            rotate_to: (ms >= expires as i64).then_some(1 - i),
        },
    )
    .unwrap();
}
fn hit(a: u8, v: u8, life: u32) -> Fact {
    Fact::Health(HealthEvent::Damage {
        attacker: a,
        victim: v,
        life,
        amount: 100_000,
        gas: false,
    })
}

#[test]
fn clock_identity_order_and_life_fail_closed() {
    let (id, mut game) = session(2);
    let mut bad = id;
    bad.context = [2; 32];
    assert_eq!(
        send(&mut game, bad, 1000, hit(0, 1, 0)),
        Err(Rejection::Identity)
    );
    let event = Event {
        id,
        sequence: 1,
        at_ms: BASE + 1000,
        fact: Fact::Tick { rotate_to: None },
    };
    assert_eq!(game.accept(event, BASE + 999), Err(Rejection::Clock));
    assert_eq!(
        game.accept(
            Event {
                sequence: 2,
                ..event
            },
            BASE + 1000
        ),
        Err(Rejection::Sequence)
    );
    game.accept(event, BASE + 1000).unwrap();
    assert_eq!(game.accept(event, BASE + 1000), Err(Rejection::Sequence));
    assert_eq!(
        send(&mut game, id, 1599, hit(0, 1, 0)),
        Err(Rejection::Health)
    );
    assert_eq!(game.sequence(), 1);
    send(&mut game, id, 1600, hit(0, 1, 0)).unwrap();
    assert_eq!(game.standings()[0].score, 10);
    assert_eq!(game.health().seats[1].deaths, 1);
    assert_eq!(
        send(&mut game, id, 1700, hit(0, 1, 0)),
        Err(Rejection::Health)
    );
    assert_eq!(
        send(
            &mut game,
            id,
            3549,
            Fact::Health(HealthEvent::Respawn { slot: 1, life: 0 })
        ),
        Err(Rejection::Health)
    );
    send(
        &mut game,
        id,
        3550,
        Fact::Health(HealthEvent::Respawn { slot: 1, life: 0 }),
    )
    .unwrap();
    assert_eq!(
        send(
            &mut game,
            id,
            3551,
            Fact::Position {
                slot: 1,
                life: 0,
                x: 100,
                y: 100
            }
        ),
        Err(Rejection::Health)
    );
    assert_eq!(game.sequence(), 3);
    assert_eq!(
        game.finish(id, 3, game.deadline() - 1),
        Err(Rejection::Clock)
    );
    assert_eq!(
        game.finish(id, 3, game.deadline()),
        Err(Rejection::Incomplete)
    );
    assert_eq!(
        send(&mut game, id, 180000, hit(1, 0, 0)),
        Err(Rejection::Clock)
    );
}

#[test]
fn scoreless_disconnect_vs_missing_clock() {
    let (id, mut game) = session(2);
    send(
        &mut game,
        id,
        300,
        Fact::Connection {
            slot: 0,
            online: false,
        },
    )
    .unwrap();
    assert_eq!(
        send(
            &mut game,
            id,
            500,
            Fact::Position {
                slot: 0,
                life: 0,
                x: 100,
                y: 100
            }
        ),
        Err(Rejection::Rules)
    );
    let mut broken = game.clone();
    tick(&mut broken, id, 179000);
    assert_eq!(
        broken.finish(id, broken.sequence(), broken.deadline()),
        Err(Rejection::Incomplete)
    );
    for i in 1..180 {
        if i == 42 {
            assert_eq!(
                send(&mut game, id, 42000, Fact::Tick { rotate_to: Some(0) }),
                Err(Rejection::Zone)
            );
        }
        tick(&mut game, id, i * 1000);
    }
    assert_eq!(
        game.finish(id, 1, game.deadline()),
        Err(Rejection::Incomplete)
    );
    assert_eq!(
        game.finish(id, game.sequence(), game.deadline()),
        Ok(Outcome::RefundAll)
    );
    assert_eq!(
        game.finish(id, game.sequence(), game.deadline()),
        Err(Rejection::Closed)
    );
}

#[test]
fn two_forty_seat_streams_with_midpoint_restart() {
    let (a, mut left) = session(40);
    let (b, mut right) = session(40);
    let mut recovered = None;
    for second in 1..600 {
        let ms = second * 1000;
        let burst = |g: &mut Competition, id: Identity| {
            if second % 10 == 2 {
                for i in 0..20 {
                    send(g, id, ms, hit(i, i + 20, (second / 10) as u32)).unwrap();
                }
            }
            if second % 10 == 5 {
                for slot in 20..40 {
                    send(
                        g,
                        id,
                        ms,
                        Fact::Health(HealthEvent::Respawn {
                            slot,
                            life: (second / 10) as u32,
                        }),
                    )
                    .unwrap();
                }
            }
            for slot in 0..40 {
                let seat = &g.health().seats[slot as usize];
                if seat.hp == 0 {
                    continue;
                }
                let life = seat.life;
                let x = if id == a && slot == 0 { 100 } else { 500 };
                send(
                    g,
                    id,
                    ms,
                    Fact::Position {
                        slot,
                        life,
                        x,
                        y: 100,
                    },
                )
                .unwrap();
            }
            tick(g, id, ms);
        };
        burst(&mut left, a);
        burst(&mut right, b);
        if let Some(g) = &mut recovered {
            burst(g, a);
        }
        if second == 300 {
            recovered = Some(left.clone());
        }
    }
    let mut resumed = recovered.unwrap();
    assert_eq!(left.sequence(), resumed.sequence());
    assert_eq!(left.standings(), resumed.standings());
    assert_eq!(left.health().seats[39].deaths, 60);
    assert_eq!(right.standings()[0].score, 600);
    assert!(left.standings()[0].score > right.standings()[0].score);
    let result = left.finish(a, left.sequence(), left.deadline()).unwrap();
    assert_eq!(
        resumed
            .finish(a, resumed.sequence(), resumed.deadline())
            .unwrap(),
        result
    );
    let Outcome::Ranked { order, prizes, .. } = result else {
        panic!()
    };
    assert_eq!(prizes.fee, 200_000_000);
    assert_eq!(order[0], 0);
    assert_eq!(order.len(), 40);
    assert_eq!(
        prizes.amounts,
        [400, 360, 320, 240, 200, 160, 120].map(|n| n * 1_000_000)
    );
    assert!(right.finish(b, right.sequence(), right.deadline()).is_ok());
    println!("{} events per room", left.sequence());
}
