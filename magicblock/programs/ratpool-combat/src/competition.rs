//! Shared engine for native replay and the isolated contest adapter.
//! Only program-owned checkpoints may be restored. Never accept state from clients.
use super::{HealthEvent, MatchHealth, Pubkey};
use borsh::{BorshDeserialize, BorshSerialize};
use ratpool_rules::{Outcome, Position, Round, Standing, Terms, Zone};
const ROTATION: u32 = 42_000;
pub const VERSION: u16 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct Identity {
    pub match_key: Pubkey,
    pub authority: Pubkey,
    // Commitment to the collection instance, roster, map and economic terms.
    pub context: [u8; 32],
    pub version: u16,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Rejection {
    Identity,
    InvalidConfig,
    Sequence,
    Clock,
    Health,
    Rules,
    Zone,
    Closed,
    Incomplete,
}

#[derive(Clone, Copy)]
pub enum Fact {
    Health(HealthEvent),
    Connection { slot: u8, online: bool },
    Position { slot: u8, life: u32, x: i32, y: i32 },
    Tick { rotate_to: Option<u8> },
}
#[derive(Clone, Copy)]
pub struct Event {
    pub id: Identity,
    pub sequence: u64,
    pub at_ms: i64,
    pub fact: Fact,
}

#[derive(Clone, BorshSerialize, BorshDeserialize)]
pub struct Competition {
    id: Identity,
    health: MatchHealth,
    round: Round,
    start: i64,
    end: i64,
    last: i64,
    sequence: u64,
    zones: Vec<Zone>,
    active: u8,
    rotate_at: u32,
    ticks: u32,
}

impl Competition {
    pub fn synthetic(
        id: Identity,
        wallets: &[Pubkey],
        entry: u64,
        start: i64,
    ) -> Result<Self, Rejection> {
        let zones = [100, 1000]
            .into_iter()
            .map(|x| Zone {
                x,
                y: 100,
                width: 100,
                height: 100,
            })
            .collect();
        Self::with_zones(id, wallets, entry, start, zones, 0)
    }

    pub fn with_zones(
        id: Identity,
        wallets: &[Pubkey],
        entry: u64,
        start: i64,
        zones: Vec<Zone>,
        active: u8,
    ) -> Result<Self, Rejection> {
        if !(2..=40).contains(&wallets.len()) {
            return Err(Rejection::InvalidConfig);
        }
        let mut health = MatchHealth {
            authority: id.authority,
            escrow_match: id.match_key,
            seats: vec![],
            started: false,
            ended: false,
            sealed: true,
            last_sequence: 0,
            last_event_at_ms: 0,
        };
        for (slot, &wallet) in wallets.iter().enumerate() {
            health.seats.push(super::SeatHealth {
                slot: slot as u8,
                wallet,
                hp: super::MAX_HP,
                deaths: 0,
                life: 0,
                protected_until_ms: 0,
                respawn_at_ms: 0,
            });
        }
        Self::start(id, health, entry, zones, active, start, start)
    }

    pub fn start(
        id: Identity,
        mut health: MatchHealth,
        entry: u64,
        zones: Vec<Zone>,
        active: u8,
        start: i64,
        observed: i64,
    ) -> Result<Self, Rejection> {
        if id.authority != health.authority
            || id.match_key != health.escrow_match
            || id.version != VERSION
            || id.context == [0; 32]
            || id.match_key == Pubkey::default()
            || id.authority == Pubkey::default()
        {
            return Err(Rejection::Identity);
        }
        if !health.sealed
            || health.started
            || health.ended
            || health.last_sequence != 0
            || !(2..=40).contains(&health.seats.len())
            || health.seats.iter().enumerate().any(|(i, s)| {
                s.slot as usize != i
                    || s.hp != super::MAX_HP
                    || s.deaths != 0
                    || s.life != 0
                    || s.wallet == Pubkey::default()
                    || health.seats[..i].iter().any(|t| t.wallet == s.wallet)
            })
            || zones.len() > 256
            || active as usize >= zones.len()
            || zones.iter().any(|z| z.width == 0 || z.height == 0)
        {
            return Err(Rejection::InvalidConfig);
        }
        if start <= 0 || start > observed {
            return Err(Rejection::Clock);
        }
        let terms =
            Terms::new(health.seats.len() as u8, entry).map_err(|_| Rejection::InvalidConfig)?;
        let end = start
            .checked_add(i64::from(terms.duration_ms()))
            .ok_or(Rejection::Clock)?;
        health.start(start).map_err(|_| Rejection::Health)?;
        Ok(Self {
            id,
            health,
            round: Round::new(terms),
            start,
            end,
            last: start,
            sequence: 0,
            zones,
            active,
            rotate_at: ROTATION,
            ticks: 0,
        })
    }
    pub fn standings(&self) -> &[Standing] {
        self.round.standings()
    }
    pub fn health(&self) -> &MatchHealth {
        &self.health
    }
    pub fn sequence(&self) -> u64 {
        self.sequence
    }
    pub fn deadline(&self) -> i64 {
        self.end
    }
    pub fn zone(&self) -> (u8, u32) {
        (self.active, self.rotate_at)
    }

    pub fn zone_count(&self) -> usize {
        self.zones.len()
    }

    pub fn accept(&mut self, event: Event, observed: i64) -> Result<(), Rejection> {
        if self.health.ended {
            return Err(Rejection::Closed);
        }
        if event.id != self.id {
            return Err(Rejection::Identity);
        }
        if self.sequence.checked_add(1) != Some(event.sequence) {
            return Err(Rejection::Sequence);
        }
        let at = event.at_ms;
        if at < self.last || at > observed || at >= self.end {
            return Err(Rejection::Clock);
        }
        let ms = (at - self.start) as u32;
        match event.fact {
            Fact::Health(action) => {
                // Health touches one seat. Cloning the entire roster per action
                // exhausts the SVM heap during a full-room burst.
                let slot = match action {
                    HealthEvent::Damage { victim, .. } => victim,
                    HealthEvent::Respawn { slot, .. } | HealthEvent::Heal { slot, .. } => slot,
                } as usize;
                let prior = self
                    .health
                    .seats
                    .get(slot)
                    .ok_or(Rejection::Health)?
                    .clone();
                let seq = self.health.last_sequence;
                let previous_at = self.health.last_event_at_ms;
                self.health
                    .apply(
                        seq.checked_add(1).ok_or(Rejection::Sequence)?,
                        at,
                        observed,
                        action,
                    )
                    .map_err(|_| Rejection::Health)?;
                let transition = match action {
                    HealthEvent::Damage {
                        attacker, victim, ..
                    } if self.health.seats[slot].hp == 0 => {
                        self.round.eliminated(ms, attacker, victim).map(|_| ())
                    }
                    HealthEvent::Respawn { slot, .. } => self.round.revived(ms, slot),
                    _ => Ok(()),
                };
                if transition.is_err() {
                    self.health.seats[slot] = prior;
                    self.health.last_sequence = seq;
                    self.health.last_event_at_ms = previous_at;
                    return Err(Rejection::Rules);
                }
            }
            Fact::Connection { slot, online } => self
                .round
                .connection(ms, slot, online)
                .map_err(|_| Rejection::Rules)?,
            Fact::Position { slot, life, x, y } => {
                if self.health.seats.get(slot as usize).map(|s| s.life) != Some(life) {
                    return Err(Rejection::Health);
                }
                self.round
                    .position(slot, Position { at: ms, x, y })
                    .map_err(|_| Rejection::Rules)?;
            }
            Fact::Tick { rotate_to } => {
                let due = ms >= self.rotate_at;
                let next = match (due, rotate_to) {
                    (false, None) => self.active,
                    (true, None) if self.zones.len() == 1 => self.active,
                    (true, Some(z)) if z != self.active && (z as usize) < self.zones.len() => z,
                    _ => return Err(Rejection::Zone),
                };
                self.round
                    .zone_tick(ms, self.zones[next as usize])
                    .map_err(|_| Rejection::Rules)?;
                self.active = next;
                if due {
                    self.rotate_at = ms + ROTATION;
                }
                self.ticks += 1;
            }
        }
        self.last = at;
        self.sequence = event.sequence;
        Ok(())
    }

    /// The adapter must also reconcile the final sequence against its input log.
    /// Never treat a missing tail or a stopped clock as a scoreless match.
    pub fn finish(
        &mut self,
        id: Identity,
        last_sequence: u64,
        observed: i64,
    ) -> Result<Outcome, Rejection> {
        if self.health.ended {
            return Err(Rejection::Closed);
        }
        if id != self.id {
            return Err(Rejection::Identity);
        }
        if observed < self.end {
            return Err(Rejection::Clock);
        }
        let duration = (self.end - self.start) as u32;
        // Round accepts at most one tick in each whole second after zero.
        // Missing even one interval requires recovery before classification.
        if last_sequence != self.sequence || self.ticks != duration / 1000 - 1 {
            return Err(Rejection::Incomplete);
        }
        let result = self.round.finish(duration).map_err(|_| Rejection::Rules)?;
        self.health.ended = true;
        Ok(result)
    }
}
