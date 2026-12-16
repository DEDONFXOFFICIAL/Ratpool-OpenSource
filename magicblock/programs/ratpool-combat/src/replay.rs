//! Replay the frozen v7 Room output. Never calculate the expected transitions
//! with the program being tested.
use super::*;
use ratpool_rules::{Outcome, Position, Round, Terms, Zone};
use serde_json::Value;

fn fixture() -> Value {
    serde_json::from_str(include_str!("../../../fixtures/v7.json")).unwrap()
}

#[test]
fn replay_room_health() {
    let fixtures = fixture();
    let mut checked = 0;
    for trace in fixtures["traces"].as_array().unwrap() {
        let mut game = super::tests::roster_with(trace["count"].as_u64().unwrap() as u8);
        game.seal().unwrap();
        let epoch = 1_800_000_000_000;
        game.start(epoch).unwrap();
        let terms = Terms::new(game.seats.len() as u8, 1_000_000).unwrap();
        let mut round = Round::new(terms);
        let mut connected = vec![true; game.seats.len()];
        let mut previous_time = 0;
        for step in trace["steps"].as_array().unwrap() {
            let input = &step["input"];
            let now = epoch + input["at"].as_i64().unwrap();
            let slot = input["slot"].as_u64().unwrap() as u8;
            let seat = &game.seats[slot as usize];
            let life = seat.life;
            let ms = (now - epoch) as u32;
            match input["type"].as_str().unwrap() {
                "disconnect" => {
                    connected[slot as usize] = false;
                    round.connection(ms, slot, false).unwrap();
                }
                "zone" => {
                    let at = ms - input["age"].as_u64().unwrap() as u32;
                    if connected[slot as usize] && at >= previous_time {
                        round
                            .position(slot, Position { at, x: 100, y: 100 })
                            .unwrap();
                    }
                    round
                        .zone_tick(
                            ms,
                            Zone {
                                x: 100,
                                y: 100,
                                width: 100,
                                height: 100,
                            },
                        )
                        .unwrap();
                }
                _ => (),
            }
            previous_time = ms;
            let (event, expected_acceptance) = match input["type"].as_str().unwrap() {
                "damage" => {
                    let victim = input["victim"].as_u64().unwrap() as u8;
                    let target = &game.seats[victim as usize];
                    let changed = step["state"][victim as usize][0] != target.hp;
                    (
                        Some(HealthEvent::Damage {
                            attacker: slot,
                            victim,
                            life: target.life,
                            amount: input["milli"].as_u64().unwrap() as u32,
                            gas: false,
                        }),
                        changed,
                    )
                }
                "heal" => (Some(HealthEvent::Heal { slot, life }), true),
                "respawn" => (
                    Some(HealthEvent::Respawn { slot, life }),
                    step["state"][slot as usize][0] != seat.hp,
                ),
                // The room emits the forced revival at its normal deadline.
                "tick" if seat.hp == 0 && now >= seat.respawn_at_ms => {
                    (Some(HealthEvent::Respawn { slot, life }), true)
                }
                "zone" | "disconnect" | "tick" => (None, false),
                _ => panic!("unknown event {input}"),
            };
            if let Some(event) = event {
                let previous = game.last_sequence;
                let applied = game.apply(previous + 1, now, now + 1, event);
                assert_eq!(
                    applied.is_ok(),
                    expected_acceptance,
                    "{} {input}",
                    trace["name"]
                );
                assert_eq!(
                    game.last_sequence,
                    previous + u64::from(expected_acceptance)
                );
            }
            for (i, actual) in game.seats.iter().enumerate() {
                // Score from the program's health transitions only. Neither
                // the client nor the fixture can supply a kill or a ranking.
                if actual.deaths > round.standings()[i].deaths {
                    round.eliminated(ms, slot, i as u8).unwrap();
                } else if actual.hp > 0 && round.standings()[i].dead {
                    round.revived(ms, i as u8).unwrap();
                }
                let expected = &step["state"][i];
                assert_eq!(expected[0], actual.hp, "{} {input} seat {i}", trace["name"]);
                assert_eq!(expected[1], actual.deaths);
                assert_eq!(expected[9], actual.protected_until_ms - epoch);
                assert_eq!(actual.life, actual.deaths - u32::from(actual.hp == 0));
            }
            for (i, s) in round.standings().iter().enumerate() {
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
                    trace["name"]
                );
            }
            assert_eq!(step["order"], serde_json::json!(round.order()));
            checked += 1;
        }
        let outcome = round.finish(terms.duration_ms()).unwrap();
        assert_eq!(trace["draw"], outcome == Outcome::RefundAll);
        if let Outcome::Ranked { skulls_by_rank, .. } = outcome {
            assert_eq!(trace["skulls"], serde_json::json!(skulls_by_rank));
        }
    }
    assert_eq!(checked, 33);
}
