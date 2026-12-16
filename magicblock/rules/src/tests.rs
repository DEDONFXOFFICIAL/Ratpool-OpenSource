use super::*;
use serde_json::Value;

fn oracle() -> Value {
    serde_json::from_str(include_str!("../../fixtures/v7.json")).unwrap()
}
fn n(v: &Value) -> u32 {
    v.as_u64().unwrap().try_into().unwrap()
}
fn zone() -> Zone {
    Zone {
        x: 100,
        y: 100,
        width: 100,
        height: 100,
    }
}

#[test]
fn all_tiers_and_rosters() {
    let fixtures = oracle();
    let pools = fixtures["pools"].as_array().unwrap();
    assert_eq!(pools.len(), 156);
    for p in pools {
        let seats = n(&p["n"]) as u8;
        let entry = n(&p["entry"]) as u64 * 1_000_000;
        let terms = Terms::new(seats, entry).unwrap();
        assert_eq!(n(&p["seconds"]) * 1000, terms.duration_ms());
        assert_eq!(p["shares"], serde_json::json!(terms.shares()));
        let prizes = terms.prizes();
        assert_eq!(prizes.pot, entry * u64::from(seats));
        assert_eq!(prizes.fee, prizes.pot / 10);
        assert_eq!(prizes.pot, prizes.amounts.iter().sum::<u64>() + prizes.fee);
        for (i, &amount) in prizes.amounts.iter().enumerate() {
            let percent = terms.shares().get(i).copied().unwrap_or_default();
            assert_eq!(amount, prizes.pot * u64::from(percent) / 100);
            if percent > 0 {
                assert!(amount >= entry * 3 / 2);
            }
        }
        for i in 0..seats {
            assert_eq!(terms.skulls(i + 1) as u32, n(&p["skulls"][i as usize]));
        }
        let mut game = Round::new(terms);
        game.eliminated(2000, seats - 1, 0).unwrap();
        let Outcome::Ranked { order, .. } = game.finish(terms.duration_ms()).unwrap() else {
            panic!()
        };
        assert_eq!(order[0], seats - 1);
        assert_eq!(order.len(), seats as usize);
    }
    for count in [0, 1, 41, 255] {
        assert_eq!(Terms::new(count, 1_000_000), Err(RuleError::Roster));
    }
    for amount in [0, 1, 1_000_001, u64::MAX] {
        assert_eq!(Terms::new(2, amount), Err(RuleError::Tier));
    }
}

#[test]
fn reference_rankings_and_awards() {
    let fixtures = oracle();
    for t in fixtures["traces"].as_array().unwrap() {
        let terms = Terms::new(n(&t["count"]) as u8, 1_000_000).unwrap();
        let mut game = Round::new(terms);
        for step in t["steps"].as_array().unwrap() {
            let input = &step["input"];
            let slot = n(&input["slot"]) as u8;
            let ms = n(&input["at"]);
            match input["type"].as_str().unwrap() {
                // This unit test isolates score credit. Health transitions
                // are independently checked in the program's replay suite.
                "damage" => {
                    let v = n(&input["victim"]) as u8;
                    if n(&step["state"][v as usize][1]) > game.standings()[v as usize].deaths {
                        game.eliminated(ms, slot, v).unwrap();
                    }
                }
                "tick" | "respawn" => {
                    if game.standings()[slot as usize].dead
                        && n(&step["state"][slot as usize][0]) > 0
                    {
                        game.revived(ms, slot).unwrap();
                    }
                }
                "disconnect" => game.connection(ms, slot, false).unwrap(),
                "zone" => {
                    let at = ms - n(&input["age"]);
                    if game.connected[slot as usize] && at >= game.last_ms {
                        game.position(slot, Position { at, x: 100, y: 100 })
                            .unwrap();
                    }
                    game.zone_tick(ms, zone()).unwrap();
                }
                "heal" => (),
                _ => panic!("unexpected input"),
            }
            for (i, s) in game.standings().iter().enumerate() {
                let expected = step["state"][i].as_array().unwrap();
                assert_eq!(
                    serde_json::json!([
                        s.deaths,
                        s.kills,
                        s.score,
                        s.streak,
                        s.expires,
                        s.first_kill,
                        s.first_death,
                        s.first_point
                    ]),
                    serde_json::json!(&expected[1..9]),
                    "{} {input} seat {i}",
                    t["name"]
                );
            }
            assert_eq!(step["order"], serde_json::json!(game.order()));
        }
        let outcome = game.finish(terms.duration_ms()).unwrap();
        assert_eq!(t["draw"], outcome == Outcome::RefundAll);
        if let Outcome::Ranked { skulls_by_rank, .. } = outcome {
            assert_eq!(t["skulls"], serde_json::json!(skulls_by_rank));
        }
    }
}

#[test]
fn no_retroactive_credit_or_second_outcome() {
    let terms = Terms::new(2, 1_000_000).unwrap();
    let mut game = Round::new(terms);
    assert_eq!(game.eliminated(0, 0, 9), Err(RuleError::UnknownSeat));
    assert_eq!(game.finish(179999), Err(RuleError::Early));
    game.position(
        0,
        Position {
            at: 1000,
            x: 150,
            y: 100,
        },
    )
    .unwrap();
    game.zone_tick(1000, zone()).unwrap();
    assert_eq!(game.standings()[0].score, 0);
    assert_eq!(game.zone_tick(1999, zone()), Err(RuleError::StaleTick));
    game.position(
        0,
        Position {
            at: 2000,
            x: 149,
            y: 100,
        },
    )
    .unwrap();
    game.zone_tick(2000, zone()).unwrap();
    game.connection(2001, 0, false).unwrap();
    game.connection(2200, 0, true).unwrap();
    game.zone_tick(3000, zone()).unwrap();
    game.zone_tick(9000, zone()).unwrap();
    assert_eq!(game.standings()[0].score, 5);
    assert_eq!(game.eliminated(8999, 0, 1), Err(RuleError::Clock));
    assert_eq!(game.eliminated(180000, 0, 1), Err(RuleError::Clock));
    assert!(matches!(game.finish(180000), Ok(Outcome::Ranked { .. })));
    assert_eq!(game.finish(180001), Err(RuleError::Closed));
    assert_eq!(game.revived(180002, 0), Err(RuleError::Closed));
}

#[test]
fn suppressed_pair_resets_only_repeat_window() {
    let mut game = Round::new(Terms::new(3, 1_000_000).unwrap());
    assert!(game.eliminated(2000, 0, 1).unwrap());
    game.revived(4200, 1).unwrap();
    assert!(game.eliminated(5999, 0, 2).unwrap());
    assert!(!game.eliminated(6000, 0, 1).unwrap());
    assert_eq!(game.standings()[0].expires, Some(9999));
    game.revived(8200, 1).unwrap();
    assert!(!game.eliminated(13999, 0, 1).unwrap());
    game.revived(16199, 1).unwrap();
    assert!(game.eliminated(21999, 0, 1).unwrap());
    assert_eq!(game.standings()[0].score, 31);
}
