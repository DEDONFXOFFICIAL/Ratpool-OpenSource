use anchor_lang::prelude::*;
// Native integration and replay. No new entrypoint or authority in v1.
#[cfg(any(test, feature = "competitive-preview"))]
pub mod competition;
#[cfg(test)]
mod competition_tests;
use ephemeral_rollups_sdk::{
    anchor::{commit, delegate, ephemeral},
    cpi::DelegateConfig,
    ephem::MagicIntentBundleBuilder,
};

declare_id!("HgtZ49XKrTPRXPoYEbT7RNUSJ7JuuiddTUUD9XPSgG6W");

const MATCH_SEED: &[u8] = b"ratpool-combat-v1";
const MIN_SEATS: usize = 2;
const MAX_SEATS: usize = 40;
const MAX_SEAT_BATCH: usize = 16;
const MAX_FUTURE_MS: i64 = 2_000;
// Milli-HP keeps the fractional damage used by ArenaScene deterministic.
const MAX_HP: u32 = 100_000;
const MAX_DIRECT_DAMAGE: u32 = 130_000;
const MAX_GAS_DAMAGE: u32 = 25_000;
const RESPAWN_MS: i64 = 2_200;
const EARLY_RESPAWN_MS: i64 = 250;
const SPAWN_PROTECT_MS: i64 = 1_600;

#[ephemeral]
#[program]
pub mod ratpool_combat {
    use super::*;

    pub fn initialize_match(ctx: Context<InitializeMatch>, escrow_match: Pubkey) -> Result<()> {
        require_keys_neq!(escrow_match, Pubkey::default(), CombatError::InvalidRoster);
        let combat = &mut ctx.accounts.combat;
        combat.escrow_match = escrow_match;
        combat.authority = ctx.accounts.authority.key();
        Ok(())
    }

    pub fn register_seats(ctx: Context<ManageMatch>, seats: Vec<SeatRegistration>) -> Result<()> {
        ctx.accounts.combat.register(&seats)
    }

    pub fn seal_roster(ctx: Context<ManageMatch>) -> Result<()> {
        ctx.accounts.combat.seal()
    }

    pub fn delegate_match(
        ctx: Context<DelegateMatch>,
        escrow_match: Pubkey,
        validator: Pubkey,
    ) -> Result<()> {
        let authority = ctx.accounts.authority.key();
        // Check the stored authority and roster before the CPI changes the owner.
        {
            let data = ctx.accounts.combat.try_borrow_data()?;
            let combat = MatchHealth::try_deserialize(&mut data.as_ref())?;
            require_keys_eq!(combat.authority, authority);
            require_keys_eq!(combat.escrow_match, escrow_match);
            require!(combat.sealed && !combat.ended, CombatError::MatchInactive);
        }
        ctx.accounts.delegate_combat(
            &ctx.accounts.authority,
            &[MATCH_SEED, authority.as_ref(), escrow_match.as_ref()],
            DelegateConfig {
                validator: Some(validator),
                ..Default::default()
            },
        )?;
        Ok(())
    }

    pub fn start_round(ctx: Context<ManageMatch>, start_ms: i64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp.saturating_mul(1_000);
        require!(
            start_ms > 0 && start_ms <= now.saturating_add(MAX_FUTURE_MS),
            CombatError::InvalidTimestamp
        );
        ctx.accounts.combat.start(start_ms)
    }

    pub fn apply_event(
        ctx: Context<ManageMatch>,
        sequence: u64,
        occurred_at_ms: i64,
        event: HealthEvent,
    ) -> Result<()> {
        let latest_ms = Clock::get()?
            .unix_timestamp
            .saturating_mul(1_000)
            .saturating_add(MAX_FUTURE_MS);
        ctx.accounts
            .combat
            .apply(sequence, occurred_at_ms, latest_ms, event)
    }

    pub fn finish_and_commit(ctx: Context<CommitMatch>) -> Result<()> {
        let combat = &mut ctx.accounts.combat;
        require!(combat.started && !combat.ended, CombatError::MatchInactive);
        combat.ended = true;
        // Persist the ended bit before the commit CPI snapshots the account.
        combat.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(
            ctx.accounts.authority.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[combat.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(escrow_match: Pubkey)]
pub struct InitializeMatch<'info> {
    #[account(mut)]
    authority: Signer<'info>,
    #[account(
        init, payer = authority, space = 8 + MatchHealth::INIT_SPACE,
        seeds = [MATCH_SEED, authority.key().as_ref(), escrow_match.as_ref()], bump
    )]
    combat: Account<'info, MatchHealth>,
    system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ManageMatch<'info> {
    authority: Signer<'info>,
    #[account(
        mut, has_one = authority,
        seeds = [MATCH_SEED, authority.key().as_ref(), combat.escrow_match.as_ref()], bump
    )]
    combat: Account<'info, MatchHealth>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(escrow_match: Pubkey)]
pub struct DelegateMatch<'info> {
    #[account(mut)]
    authority: Signer<'info>,
    /// CHECK: The PDA, owner and serialized MatchHealth are checked before delegation.
    #[account(
        mut, del, owner = crate::ID,
        seeds = [MATCH_SEED, authority.key().as_ref(), escrow_match.as_ref()], bump
    )]
    combat: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct CommitMatch<'info> {
    #[account(mut)]
    authority: Signer<'info>,
    #[account(
        mut, has_one = authority,
        seeds = [MATCH_SEED, authority.key().as_ref(), combat.escrow_match.as_ref()], bump
    )]
    combat: Account<'info, MatchHealth>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct SeatRegistration {
    pub slot: u8,
    pub wallet: Pubkey,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub enum HealthEvent {
    Damage {
        attacker: u8,
        victim: u8,
        life: u32,
        amount: u32,
        gas: bool,
    },
    Heal {
        slot: u8,
        life: u32,
    },
    Respawn {
        slot: u8,
        life: u32,
    },
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct SeatHealth {
    pub slot: u8,
    pub wallet: Pubkey,
    pub life: u32,
    pub hp: u32,
    pub deaths: u32,
    pub respawn_at_ms: i64,
    pub protected_until_ms: i64,
}

#[account]
#[derive(InitSpace)]
pub struct MatchHealth {
    pub escrow_match: Pubkey,
    pub authority: Pubkey,
    pub sealed: bool,
    pub started: bool,
    pub ended: bool,
    pub last_sequence: u64,
    pub last_event_at_ms: i64,
    #[max_len(40)]
    pub seats: Vec<SeatHealth>,
}

impl MatchHealth {
    fn register(&mut self, seats: &[SeatRegistration]) -> Result<()> {
        require!(!self.sealed && !self.ended, CombatError::MatchInactive);
        require!(
            !seats.is_empty()
                && seats.len() <= MAX_SEAT_BATCH
                && self.seats.len() + seats.len() <= MAX_SEATS,
            CombatError::InvalidRoster
        );
        for (index, next) in seats.iter().enumerate() {
            require!(
                usize::from(next.slot) < MAX_SEATS
                    && next.wallet != Pubkey::default()
                    && !self
                        .seats
                        .iter()
                        .any(|s| s.slot == next.slot || s.wallet == next.wallet)
                    && !seats[..index]
                        .iter()
                        .any(|s| s.slot == next.slot || s.wallet == next.wallet),
                CombatError::InvalidRoster
            );
        }
        self.seats.extend(seats.iter().map(|s| SeatHealth {
            slot: s.slot,
            wallet: s.wallet,
            life: 0,
            hp: MAX_HP,
            deaths: 0,
            respawn_at_ms: 0,
            protected_until_ms: 0,
        }));
        Ok(())
    }

    fn seal(&mut self) -> Result<()> {
        require!(!self.sealed && !self.ended, CombatError::MatchInactive);
        require!(self.seats.len() >= MIN_SEATS, CombatError::InvalidRoster);
        self.sealed = true;
        Ok(())
    }

    fn start(&mut self, at: i64) -> Result<()> {
        require!(
            self.sealed && !self.started && !self.ended,
            CombatError::MatchInactive
        );
        self.started = true;
        self.last_event_at_ms = at;
        for seat in &mut self.seats {
            seat.protected_until_ms = at.saturating_add(SPAWN_PROTECT_MS);
        }
        Ok(())
    }

    fn seat_index(&self, slot: u8) -> Result<usize> {
        self.seats
            .iter()
            .position(|s| s.slot == slot)
            .ok_or_else(|| error!(CombatError::UnknownSeat))
    }

    fn apply(&mut self, sequence: u64, at: i64, latest_ms: i64, event: HealthEvent) -> Result<()> {
        require!(
            self.sealed && self.started && !self.ended,
            CombatError::MatchInactive
        );
        require!(
            self.last_sequence.checked_add(1) == Some(sequence),
            CombatError::InvalidSequence
        );
        require!(
            at >= self.last_event_at_ms && at <= latest_ms,
            CombatError::InvalidTimestamp
        );
        match event {
            HealthEvent::Damage {
                attacker,
                victim,
                life,
                amount,
                gas,
            } => {
                let limit = if gas {
                    MAX_GAS_DAMAGE
                } else {
                    MAX_DIRECT_DAMAGE
                };
                require!(amount > 0 && amount <= limit, CombatError::InvalidDamage);
                let attacker_idx = self.seat_index(attacker)?;
                let victim_idx = self.seat_index(victim)?;
                require!(self.seats[attacker_idx].hp > 0, CombatError::PlayerDead);
                let target = &mut self.seats[victim_idx];
                require!(target.life == life, CombatError::StaleLife);
                require!(target.hp > 0, CombatError::PlayerDead);
                require!(at >= target.protected_until_ms, CombatError::SpawnProtected);
                let remaining = target.hp.saturating_sub(amount);
                if remaining == 0 {
                    target.deaths = target
                        .deaths
                        .checked_add(1)
                        .ok_or(CombatError::CounterOverflow)?;
                    target.respawn_at_ms = at.saturating_add(RESPAWN_MS);
                }
                target.hp = remaining;
            }
            HealthEvent::Heal { slot, life } => {
                let index = self.seat_index(slot)?;
                let target = &mut self.seats[index];
                require!(target.life == life, CombatError::StaleLife);
                require!(target.hp > 0, CombatError::PlayerDead);
                target.hp = MAX_HP;
            }
            HealthEvent::Respawn { slot, life } => {
                let index = self.seat_index(slot)?;
                let target = &mut self.seats[index];
                require!(target.life == life, CombatError::StaleLife);
                require!(
                    target.hp == 0 && at >= target.respawn_at_ms.saturating_sub(EARLY_RESPAWN_MS),
                    CombatError::TooSoon
                );
                target.life = target
                    .life
                    .checked_add(1)
                    .ok_or(CombatError::CounterOverflow)?;
                target.hp = MAX_HP;
                target.respawn_at_ms = 0;
                target.protected_until_ms = at.saturating_add(SPAWN_PROTECT_MS);
            }
        }
        self.last_event_at_ms = at;
        self.last_sequence = sequence;
        Ok(())
    }
}

#[error_code]
pub enum CombatError {
    #[msg("The paid roster must contain 2 to 40 unique seats and wallets.")]
    InvalidRoster,
    #[msg("The match is not accepting this instruction.")]
    MatchInactive,
    #[msg("The event must be the next event for this match.")]
    InvalidSequence,
    #[msg("The event timestamp is outside the accepted order or future limit.")]
    InvalidTimestamp,
    #[msg("The seat is not registered.")]
    UnknownSeat,
    #[msg("The amount is outside the accepted damage bounds.")]
    InvalidDamage,
    #[msg("This event belongs to an earlier life.")]
    StaleLife,
    #[msg("The player is dead.")]
    PlayerDead,
    #[msg("The player is protected after respawning.")]
    SpawnProtected,
    #[msg("The player is not ready to respawn.")]
    TooSoon,
    #[msg("The counter cannot be incremented.")]
    CounterOverflow,
}

#[cfg(test)]
mod replay;

#[cfg(test)]
mod tests {
    use super::*;

    fn empty() -> MatchHealth {
        MatchHealth {
            escrow_match: Pubkey::new_unique(),
            authority: Pubkey::new_unique(),
            sealed: false,
            started: false,
            ended: false,
            last_sequence: 0,
            last_event_at_ms: 0,
            seats: Vec::new(),
        }
    }

    pub(super) fn roster_with(count: u8) -> MatchHealth {
        let mut game = empty();
        let roster: Vec<_> = (0..count)
            .map(|slot| SeatRegistration {
                slot,
                wallet: Pubkey::new_unique(),
            })
            .collect();
        for batch in roster.chunks(MAX_SEAT_BATCH) {
            game.register(batch).unwrap();
        }
        game
    }

    fn seated() -> MatchHealth {
        let mut game = roster_with(2);
        game.seal().unwrap();
        game.start(-1_000).unwrap();
        game
    }

    #[test]
    fn roster_limits_match_the_dynamic_pools() {
        for count in 0..=40 {
            let mut game = roster_with(count);
            assert_eq!(game.seal().is_ok(), count >= 2);
            if count >= 2 {
                assert!(game.apply(1, 1_000, 2_000, hit(1_000, 0)).is_err());
                game.start(100).unwrap();
                assert!(game.start(100).is_err());
                assert!(game.apply(1, 1_699, 2_000, hit(1_000, 0)).is_err());
                game.apply(1, 1_700, 2_000, hit(1_000, 0)).unwrap();
                assert_eq!(game.seats[0].hp, MAX_HP - 1_000);
                assert_eq!(game.seats.len(), usize::from(count));
            }
        }
        let mut full = roster_with(40);
        assert!(full
            .register(&[SeatRegistration {
                slot: 40,
                wallet: Pubkey::new_unique(),
            }])
            .is_err());
        assert_eq!(full.seats.len(), 40);
    }

    fn hit(amount: u32, life: u32) -> HealthEvent {
        HealthEvent::Damage {
            attacker: 1,
            victim: 0,
            life,
            amount,
            gas: false,
        }
    }

    #[test]
    fn roster_batches_reject_duplicate_wallets_without_partial_registration() {
        let mut game = empty();
        let wallet = Pubkey::new_unique();
        assert!(game
            .register(&[
                SeatRegistration { slot: 2, wallet },
                SeatRegistration { slot: 4, wallet }
            ])
            .is_err());
        assert!(game.seats.is_empty());
        assert!(game.seal().is_err());
        assert!(seated()
            .register(&[SeatRegistration { slot: 30, wallet }])
            .is_err());
    }

    #[test]
    fn damage_and_heal_reject_replays_and_invalid_amounts() {
        let mut game = seated();
        assert!(game.apply(2, 1_000, 2_000, hit(8_750, 0)).is_err());
        game.apply(1, 1_000, 2_000, hit(8_750, 0)).unwrap();
        assert_eq!(game.seats[0].hp, 91_250);
        assert!(game.apply(1, 1_000, 2_000, hit(8_750, 0)).is_err());
        assert!(game.apply(2, 999, 2_000, hit(8_750, 0)).is_err());
        assert!(game.apply(2, 3_000, 2_000, hit(8_750, 0)).is_err());
        assert!(game
            .apply(
                2,
                1_100,
                2_000,
                HealthEvent::Damage {
                    attacker: 1,
                    victim: 0,
                    life: 0,
                    amount: MAX_GAS_DAMAGE + 1,
                    gas: true,
                }
            )
            .is_err());
        game.apply(2, 1_100, 2_000, HealthEvent::Heal { slot: 0, life: 0 })
            .unwrap();
        assert_eq!(game.seats[0].hp, MAX_HP);
    }

    #[test]
    fn a_death_is_recorded_once_and_the_new_life_is_protected() {
        let mut game = seated();
        game.apply(1, 1_000, 10_000, hit(MAX_HP, 0)).unwrap();
        assert_eq!(game.seats[0].deaths, 1);
        assert!(game.apply(2, 1_100, 10_000, hit(1, 0)).is_err());
        assert!(game
            .apply(2, 1_200, 10_000, HealthEvent::Heal { slot: 0, life: 0 })
            .is_err());
        let respawn = HealthEvent::Respawn { slot: 0, life: 0 };
        assert!(game.apply(2, 2_949, 10_000, respawn).is_err());
        game.apply(2, 2_950, 10_000, respawn).unwrap();
        assert!(game.apply(3, 4_549, 10_000, hit(1, 1)).is_err());
        assert!(game.apply(3, 4_550, 10_000, hit(1, 0)).is_err());
        game.apply(3, 4_550, 10_000, hit(1, 1)).unwrap();
        assert_eq!(game.seats[0].hp, MAX_HP - 1);
        assert_eq!(game.seats[0].deaths, 1);
        game.ended = true;
        assert!(game.apply(4, 4_801, 10_000, hit(1, 1)).is_err());
    }
}
