//! Deterministic competitive rules for a sealed, contiguous roster.
//! The caller must authenticate and order inputs, validate the roster against
//! escrow and supply elapsed milliseconds from the pinned match clock.
//! This crate has no signer, I/O, token or database access.
use borsh::{BorshDeserialize, BorshSerialize};
pub const MAX_PLAYERS: usize = 40;
pub const MAX_PRIZES: usize = 7;
const ZONE_POINTS: u32 = 5;
const REPEAT_MS: u32 = 8_000;
const STREAK_MS: u32 = 4_000;
const POSITION_TTL_MS: u32 = 1_500;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RuleError {
    Roster,
    Tier,
    UnknownSeat,
    Clock,
    Closed,
    Early,
    StaleTick,
    Life,
    Zone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Terms {
    count: u8,
    entry_units: u64,
    tier: u8,
    duration_ms: u32,
    shares: &'static [u8],
}
impl Terms {
    /// Entry is in smallest units for a six-decimal test mint.
    pub fn new(count: u8, entry_units: u64) -> Result<Self, RuleError> {
        let shares: &'static [u8] = match count {
            2..=3 => &[90],
            4..=6 => &[52, 38],
            7..=9 => &[40, 28, 22],
            10..=13 => &[32, 24, 19, 15],
            14..=18 => &[27, 21, 17, 14, 11],
            19..=24 => &[23, 19, 16, 13, 11, 8],
            25..=40 => &[20, 18, 16, 12, 10, 8, 6],
            _ => return Err(RuleError::Roster),
        };
        let tier = match entry_units {
            1_000_000 => 1,
            10_000_000 => 2,
            20_000_000 => 3,
            50_000_000 => 4,
            _ => return Err(RuleError::Tier),
        };
        let minutes = match count {
            2..=3 => 3,
            4..=6 => 4,
            7..=9 => 5,
            10..=14 => 6,
            15..=19 => 7,
            20..=24 => 8,
            _ => 10,
        };
        Ok(Self {
            count,
            entry_units,
            tier,
            duration_ms: minutes * 60_000,
            shares,
        })
    }

    pub fn duration_ms(&self) -> u32 {
        self.duration_ms
    }
    pub fn shares(&self) -> &[u8] {
        self.shares
    }
    pub fn skulls(&self, rank: u8) -> u16 {
        if rank == 0 || rank > self.count {
            return 0;
        }
        let base: u16 = if rank as usize <= self.shares.len() {
            [100, 90, 80, 60, 50, 40, 30][rank as usize - 1] * self.tier as u16
        } else {
            10
        };
        base * u16::from((self.count - 1).min(24)) / 24
    }

    // Validated terms bound the pot to 2 billion units and total weight to 90.
    pub fn prizes(&self) -> Prizes {
        let pot = self.entry_units * u64::from(self.count);
        let fee = pot * 1000 / 10000;
        let net = pot - fee;
        let mut amounts = [0; MAX_PRIZES];
        amounts[0] = net;
        for (i, &share) in self.shares.iter().enumerate().skip(1) {
            amounts[i] = net * u64::from(share) / 90;
            amounts[0] -= amounts[i];
        }
        Prizes { pot, fee, amounts }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Prizes {
    pub pot: u64,
    pub fee: u64,
    pub amounts: [u64; MAX_PRIZES],
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    RefundAll,
    Ranked {
        order: Vec<u8>,
        skulls_by_rank: Vec<u16>,
        prizes: Prizes,
    },
}

// Store only the two independent inputs. Recompute pinned shares and clock
// when restoring a checkpoint rather than trusting a serialized price table.
impl BorshSerialize for Terms {
    fn serialize<W: borsh::io::Write>(&self, w: &mut W) -> borsh::io::Result<()> {
        (self.count, self.entry_units).serialize(w)
    }
}
impl BorshDeserialize for Terms {
    fn deserialize_reader<R: borsh::io::Read>(r: &mut R) -> borsh::io::Result<Self> {
        let (n, entry) = <(u8, u64)>::deserialize_reader(r)?;
        Self::new(n, entry).map_err(|_| borsh::io::ErrorKind::InvalidData.into())
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, BorshSerialize, BorshDeserialize)]
pub struct Standing {
    pub score: u32,
    pub kills: u32,
    pub deaths: u32,
    pub dead: bool,
    pub streak: u32,
    pub expires: Option<u32>,
    pub first_kill: Option<u32>,
    pub first_death: Option<u32>,
    pub first_point: Option<u32>,
}

#[derive(Debug, Clone, Copy, BorshSerialize, BorshDeserialize)]
pub struct Position {
    pub at: u32,
    pub x: i32,
    pub y: i32,
}
#[derive(Debug, Clone, Copy, BorshSerialize, BorshDeserialize)]
pub struct Zone {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}
impl Zone {
    fn contains(self, p: Position) -> bool {
        p.x.abs_diff(self.x).saturating_mul(2) < self.width
            && p.y.abs_diff(self.y).saturating_mul(2) < self.height
    }
}

#[derive(Clone, BorshSerialize, BorshDeserialize)]
pub struct Round {
    terms: Terms,
    standings: Vec<Standing>,
    // Only pairs still inside the repeat window matter. A victim must
    // respawn and leave protection before another elimination can count.
    previous: Vec<(u8, u8, u32)>,
    positions: Vec<Option<Position>>,
    connected: Vec<bool>,
    death_order: u32,
    last_ms: u32,
    last_tick: u32,
    closed: bool,
}
impl Round {
    pub fn new(terms: Terms) -> Self {
        let n = terms.count as usize;
        Self {
            terms,
            standings: vec![Standing::default(); n],
            previous: Vec::new(),
            positions: vec![None; n],
            connected: vec![true; n],
            death_order: 0,
            last_ms: 0,
            last_tick: 0,
            closed: false,
        }
    }
    pub fn standings(&self) -> &[Standing] {
        &self.standings
    }
    fn check(&self, ms: u32) -> Result<(), RuleError> {
        if self.closed {
            return Err(RuleError::Closed);
        }
        if ms < self.last_ms || ms >= self.terms.duration_ms {
            return Err(RuleError::Clock);
        }
        Ok(())
    }
    fn index(&self, slot: u8) -> Result<usize, RuleError> {
        if slot >= self.terms.count {
            return Err(RuleError::UnknownSeat);
        }
        Ok(slot as usize)
    }
    /// Called only on a confirmed transition from alive to dead.
    pub fn eliminated(&mut self, ms: u32, attacker: u8, victim: u8) -> Result<bool, RuleError> {
        self.check(ms)?;
        let a = self.index(attacker)?;
        let v = self.index(victim)?;
        if self.standings[a].dead || self.standings[v].dead {
            return Err(RuleError::Life);
        }
        self.last_ms = ms;
        self.death_order += 1;
        let target = &mut self.standings[v];
        target.dead = true;
        target.deaths += 1;
        target.first_death.get_or_insert(self.death_order);
        target.streak = 0;
        target.expires = None;
        self.positions[v] = None;
        if a == v {
            return Ok(false);
        }
        self.previous.retain(|&(_, _, at)| ms - at < REPEAT_MS);
        let previous = self
            .previous
            .iter_mut()
            .find(|p| p.0 == attacker && p.1 == victim);
        let blocked = previous.is_some();
        if let Some(p) = previous {
            p.2 = ms;
        } else {
            self.previous.push((attacker, victim, ms));
        }
        if blocked {
            return Ok(false);
        }
        let player = &mut self.standings[a];
        player.kills += 1;
        player.first_kill.get_or_insert(self.death_order);
        player.first_point.get_or_insert(ms);
        player.streak = if player.expires.is_some_and(|until| ms < until) {
            player.streak + 1
        } else {
            1
        };
        player.expires = Some(ms + STREAK_MS);
        player.score += 10 + (player.streak - 1).min(4);
        Ok(true)
    }
    /// Called after the health program has accepted the revival.
    pub fn revived(&mut self, ms: u32, slot: u8) -> Result<(), RuleError> {
        self.check(ms)?;
        let i = self.index(slot)?;
        if !self.standings[i].dead {
            return Err(RuleError::Life);
        }
        self.last_ms = ms;
        self.standings[i].dead = false;
        self.positions[i] = None;
        Ok(())
    }
    pub fn connection(&mut self, ms: u32, slot: u8, online: bool) -> Result<(), RuleError> {
        self.check(ms)?;
        let i = self.index(slot)?;
        self.last_ms = ms;
        if !online || !self.connected[i] {
            self.positions[i] = None;
        }
        self.connected[i] = online;
        Ok(())
    }
    pub fn position(&mut self, slot: u8, sample: Position) -> Result<(), RuleError> {
        self.check(sample.at)?;
        let i = self.index(slot)?;
        if !self.connected[i] || self.standings[i].dead {
            return Err(RuleError::Life);
        }
        self.last_ms = sample.at;
        self.positions[i] = Some(sample);
        Ok(())
    }
    /// One tick per elapsed second. Do not backfill missed ticks.
    /// The integration must resolve the active zone from the pinned map.
    pub fn zone_tick(&mut self, ms: u32, zone: Zone) -> Result<(), RuleError> {
        self.check(ms)?;
        if ms / 1000 <= self.last_tick {
            return Err(RuleError::StaleTick);
        }
        if zone.width == 0 || zone.height == 0 {
            return Err(RuleError::Zone);
        }
        self.last_tick = ms / 1000;
        self.last_ms = ms;
        for (i, player) in self.standings.iter_mut().enumerate() {
            if player.dead || !self.connected[i] {
                continue;
            }
            if let Some(p) = self.positions[i] {
                if ms - p.at <= POSITION_TTL_MS && zone.contains(p) {
                    player.score += ZONE_POINTS;
                    player.first_point.get_or_insert(ms);
                }
            }
        }
        Ok(())
    }
    pub fn order(&self) -> Vec<u8> {
        use core::cmp::Reverse;
        let mut slots: Vec<_> = (0..self.terms.count).collect();
        slots.sort_unstable_by_key(|&slot| {
            let s = &self.standings[slot as usize];
            (
                Reverse(s.score),
                Reverse(s.kills),
                s.first_kill.unwrap_or(u32::MAX),
                Reverse(s.first_death.unwrap_or(u32::MAX)),
                s.first_point.unwrap_or(u32::MAX),
                slot,
            )
        });
        slots
    }
    pub fn finish(&mut self, ms: u32) -> Result<Outcome, RuleError> {
        if self.closed {
            return Err(RuleError::Closed);
        }
        if ms < self.terms.duration_ms {
            return Err(RuleError::Early);
        }
        self.closed = true;
        if self.standings.iter().all(|p| p.score == 0 && p.kills == 0) {
            return Ok(Outcome::RefundAll);
        }
        Ok(Outcome::Ranked {
            order: self.order(),
            prizes: self.terms.prizes(),
            skulls_by_rank: (1..=self.terms.count)
                .map(|r| self.terms.skulls(r))
                .collect(),
        })
    }
}
#[cfg(test)]
mod tests;
