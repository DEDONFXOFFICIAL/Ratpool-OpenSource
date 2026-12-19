//! Isolated M3 contests. Neither synthetic nor v7 comparison results can authorize payments.
mod collection;
use anchor_lang::prelude::*;
use collection::*;
use ephemeral_rollups_sdk::ephem::FoldableIntentBuilder;
mod sewer;
#[cfg(test)]
mod tests;
use ephemeral_rollups_sdk::{
    anchor::{commit, delegate, ephemeral},
    cpi::DelegateConfig,
    ephem::MagicIntentBundleBuilder,
};
use ratpool_combat::{
    competition::{Competition, Event, Fact, Identity, VERSION},
    HealthEvent,
};
use ratpool_rules::{Outcome, Terms};

declare_id!("8SbhbCEviiR2BSTVP8fPKxLmtb93gVKapTRYPWTR2zqB");
const SEED: &[u8] = b"ratpool-blitz-contest-v1";
const OPEN: u8 = 0;
const SEALED: u8 = 1;
const RUNNING: u8 = 2;
const RANKED: u8 = 3;
const REFUND: u8 = 4;
const ABORTED: u8 = 5;
const BATCH: usize = 20;
const COMPACT_RECEIPT: u16 = 2;

// A full position sample plus one zone tick fits in a single transaction.
// Keep unrelated input batches at their tested limit. The engine still
// validates each slot, life, position, timestamp and tick individually.
fn valid_batch(count: u8, inputs: &[Input]) -> bool {
    if inputs.is_empty() {
        return false;
    }
    if inputs.len() <= BATCH {
        return true;
    }
    let Some((tick, positions)) = inputs.split_last() else {
        return false;
    };
    if positions.len() > usize::from(count)
        || !matches!(tick.action, Action::Tick | Action::Rotate { .. })
    {
        return false;
    }
    let mut seen = 0u64;
    for input in positions {
        let Action::Position { slot, .. } = input.action else {
            return false;
        };
        if slot >= count || slot >= 40 || seen & (1u64 << slot) != 0 {
            return false;
        }
        seen |= 1u64 << slot;
    }
    true
}

fn now() -> Result<i64> {
    Clock::get()?
        .unix_timestamp
        .checked_mul(1000)
        .ok_or_else(|| error!(Fault::Time))
}

#[ephemeral]
#[program]
pub mod ratpool_contest {
    use super::*;

    pub fn bind_collection(
        ctx: Context<BindCollection>,
        id: u64,
        collected_at: i64,
        validator: Pubkey,
        initial: u8,
    ) -> Result<()> {
        let _ = (id, collected_at); // checked by the account constraints
        Collection::bind(ctx.accounts, validator, initial, now()?)
    }

    pub fn delegate_collection(ctx: Context<DelegateCollection>, collected_at: i64) -> Result<()> {
        let a = ctx.accounts;
        let source = a.source.key();
        let validator = {
            let mut data = a.collection.try_borrow_mut_data()?;
            let mut c = Collection::try_deserialize(&mut data.as_ref())?;
            c.authorize(a.delivery.key())?;
            require!(
                !c.delegated
                    && c.game.phase == SEALED
                    && c.source == source
                    && c.collected_at == collected_at,
                Fault::Phase
            );
            require!(
                now()? < collection::latest_start(c.refund_after, c.game.count, c.game.entry)?,
                Fault::Time
            );
            c.delegated = true;
            c.try_serialize(&mut &mut data[..])?;
            c.game.validator
        };
        a.delegate_collection(
            &a.delivery,
            &[COLLECTION, source.as_ref(), &collected_at.to_le_bytes()],
            DelegateConfig {
                validator: Some(validator),
                ..Default::default()
            },
        )?;
        Ok(())
    }

    pub fn begin_collection(ctx: Context<PlayCollection>) -> Result<()> {
        let c = &mut ctx.accounts.collection;
        c.authorize(ctx.accounts.delivery.key())?;
        let key = c.key();
        c.begin(key, now()?)
    }

    pub fn record_collection(
        ctx: Context<PlayCollection>,
        first: u64,
        inputs: Vec<Input>,
    ) -> Result<()> {
        let c = &mut ctx.accounts.collection;
        let key = c.key();
        c.authorize(ctx.accounts.delivery.key())?;
        c.game.record(key, first, inputs, now()?)
    }

    pub fn finish_collection(ctx: Context<ReturnCollection>, last: u64) -> Result<()> {
        let a = ctx.accounts;
        let c = &mut a.collection;
        let key = c.key();
        c.authorize(a.delivery.key())?;
        let t = now()?;
        require!(t / 1000 < c.refund_after, Fault::Time);
        c.game.finish(key, last, t)?;
        return_collection(a)
    }

    pub fn abort_collection(ctx: Context<ReturnCollection>) -> Result<()> {
        let a = ctx.accounts;
        let c = &mut a.collection;
        c.authorize(a.delivery.key())?;
        require!(matches!(c.game.phase, SEALED | RUNNING), Fault::Phase);
        c.game.phase = ABORTED;
        return_collection(a)
    }

    pub fn create(
        ctx: Context<Create>,
        nonce: Pubkey,
        count: u8,
        entry: u64,
        validator: Pubkey,
    ) -> Result<()> {
        require!(
            nonce != Pubkey::default() && validator != Pubkey::default(),
            Fault::Config
        );
        Terms::new(count, entry).map_err(|_| error!(Fault::Config))?;
        let c = &mut ctx.accounts.contest;
        c.authority = ctx.accounts.authority.key();
        c.nonce = nonce;
        c.validator = validator;
        c.count = count;
        c.entry = entry;
        c.version = VERSION;
        Ok(())
    }

    pub fn register(ctx: Context<Manage>, seats: Vec<Pubkey>) -> Result<()> {
        let c = &mut ctx.accounts.contest;
        require!(
            c.phase == OPEN
                && !seats.is_empty()
                && seats.len() <= 16
                && c.roster.len() + seats.len() <= c.count as usize,
            Fault::Roster
        );
        for seat in seats {
            require!(
                seat != Pubkey::default() && !c.roster.contains(&seat),
                Fault::Roster
            );
            c.roster.push(seat);
        }
        if c.roster.len() == c.count as usize {
            c.phase = SEALED;
        }
        Ok(())
    }

    pub fn delegate_contest(ctx: Context<DelegateContest>, nonce: Pubkey) -> Result<()> {
        let authority = ctx.accounts.authority.key();
        let validator = {
            let data = ctx.accounts.contest.try_borrow_data()?;
            let c = Contest::try_deserialize(&mut data.as_ref())?;
            require!(
                c.phase == SEALED && c.authority == authority && c.nonce == nonce,
                Fault::Phase
            );
            c.validator
        };
        ctx.accounts.delegate_contest(
            &ctx.accounts.authority,
            &[SEED, authority.as_ref(), nonce.as_ref()],
            DelegateConfig {
                validator: Some(validator),
                ..Default::default()
            },
        )?;
        Ok(())
    }

    pub fn begin(ctx: Context<Manage>) -> Result<()> {
        let key = ctx.accounts.contest.key();
        ctx.accounts.contest.begin(key, now()?)
    }

    // Isolated trials on the same map used by pool rooms. No payment authority.
    pub fn begin_sewer(ctx: Context<Manage>, initial: u8) -> Result<()> {
        let key = ctx.accounts.contest.key();
        ctx.accounts.contest.start_map(key, now()?, Some(initial))
    }

    pub fn record(ctx: Context<Manage>, first: u64, inputs: Vec<Input>) -> Result<()> {
        let key = ctx.accounts.contest.key();
        ctx.accounts.contest.record(key, first, inputs, now()?)
    }

    pub fn finish(ctx: Context<ReturnContest>, last: u64) -> Result<()> {
        let key = ctx.accounts.contest.key();
        ctx.accounts.contest.finish(key, last, now()?)?;
        return_to_base(ctx.accounts)
    }

    // Explicit recovery for an interrupted synthetic test. Never a draw.
    pub fn abort(ctx: Context<ReturnContest>) -> Result<()> {
        let c = &mut ctx.accounts.contest;
        require!(c.phase == SEALED || c.phase == RUNNING, Fault::Phase);
        c.phase = ABORTED;

        return_to_base(ctx.accounts)
    }
}

fn return_collection(a: &mut ReturnCollection) -> Result<()> {
    a.collection.game.pack_receipt()?;
    // Anchor rewrites the live prefix only. Do not commit an old, variable-
    // length checkpoint in the padding after the compact final record.
    a.collection
        .to_account_info()
        .try_borrow_mut_data()?
        .fill(0);
    a.collection.exit(&crate::ID)?;
    MagicIntentBundleBuilder::new(
        a.delivery.to_account_info(),
        a.magic_context.to_account_info(),
        a.magic_program.to_account_info(),
    )
    .commit_and_undelegate(&[a.collection.to_account_info()])
    .build_and_invoke()?;
    Ok(())
}

fn return_to_base(a: &mut ReturnContest) -> Result<()> {
    a.contest.pack_receipt()?;
    // Anchor rewrites the live prefix only. Do not commit an old, variable-
    // length checkpoint in the padding after the compact final record.
    a.contest.to_account_info().try_borrow_mut_data()?.fill(0);
    a.contest.exit(&crate::ID)?;
    MagicIntentBundleBuilder::new(
        a.authority.to_account_info(),
        a.magic_context.to_account_info(),
        a.magic_program.to_account_info(),
    )
    .commit_and_undelegate(&[a.contest.to_account_info()])
    .build_and_invoke()?;
    Ok(())
}

#[derive(Accounts)]
#[instruction(nonce: Pubkey, count: u8)]
pub struct Create<'info> {
    #[account(mut)]
    authority: Signer<'info>,
    #[account(init, payer=authority, space=Contest::space(count), seeds=[SEED,authority.key().as_ref(),nonce.as_ref()], bump)]
    contest: Account<'info, Contest>,
    system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct Manage<'info> {
    authority: Signer<'info>,
    #[account(mut,has_one=authority,seeds=[SEED,authority.key().as_ref(),contest.nonce.as_ref()],bump)]
    contest: Account<'info, Contest>,
}
#[delegate]
#[derive(Accounts)]
#[instruction(nonce: Pubkey)]
pub struct DelegateContest<'info> {
    #[account(mut)]
    authority: Signer<'info>,
    /// CHECK: PDA, owner, signer, nonce, phase and discriminator checked before delegation.
    #[account(mut,del,owner=crate::ID,seeds=[SEED,authority.key().as_ref(),nonce.as_ref()],bump)]
    contest: UncheckedAccount<'info>,
}
#[commit]
#[derive(Accounts)]
pub struct ReturnContest<'info> {
    #[account(mut)]
    authority: Signer<'info>,
    #[account(mut,has_one=authority,seeds=[SEED,authority.key().as_ref(),contest.nonce.as_ref()],bump)]
    contest: Account<'info, Contest>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct Input {
    pub ms: u32,
    pub action: Action,
}
#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub enum Action {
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
    Connection {
        slot: u8,
        online: bool,
    },
    Position {
        slot: u8,
        life: u32,
        x: i32,
        y: i32,
    },
    Tick,
    Rotate {
        next: u8,
    },
}

#[account]
#[derive(Default)]
pub struct Contest {
    pub authority: Pubkey,
    pub nonce: Pubkey,
    pub validator: Pubkey,
    pub version: u16,
    pub count: u8,
    pub phase: u8,
    pub entry: u64,
    pub start_ms: i64,
    pub deadline_ms: i64,
    pub sequence: u64,
    pub roster: Vec<Pubkey>,
    pub scores: Vec<u32>,
    pub health: Vec<u32>,
    pub order: Vec<u8>,
    pub skulls: Vec<u16>,
    pub proposals: [u64; 7],
    pub fee: u64,
    pub snapshot: Vec<u8>,
}

impl Contest {
    // Includes discriminator, identity, fixed map, vectors, health, repeat pairs,
    // standings and final results. At most 8,384 bytes for 40 synthetic seats.
    fn space(count: u8) -> usize {
        1024 + 184 * usize::from(count.min(40))
    }
    fn identity(&self, key: Pubkey) -> Identity {
        Identity {
            authority: self.authority,
            match_key: key,
            context: self.nonce.to_bytes(),
            version: self.version,
        }
    }
    fn save(&mut self, game: &Competition) -> Result<()> {
        self.sequence = game.sequence();
        self.scores.clear();
        self.scores.extend(game.standings().iter().map(|s| s.score));
        self.health.clear();
        self.health.extend(game.health().seats.iter().map(|s| s.hp));
        self.snapshot.clear();
        game.serialize(&mut self.snapshot)?;
        Ok(())
    }
    fn begin(&mut self, key: Pubkey, t: i64) -> Result<()> {
        self.start_map(key, t, None)
    }
    fn start_map(&mut self, key: Pubkey, t: i64, sewer_zone: Option<u8>) -> Result<()> {
        require!(
            self.phase == SEALED && self.roster.len() == self.count as usize,
            Fault::Phase
        );
        let game = match sewer_zone {
            Some(active) => Competition::with_zones(
                self.identity(key),
                &self.roster,
                self.entry,
                t,
                sewer::zones(),
                active,
            ),
            None => Competition::synthetic(self.identity(key), &self.roster, self.entry, t),
        }
        .map_err(|_| error!(Fault::Config))?;
        self.start_ms = t;
        self.deadline_ms = game.deadline();
        self.phase = RUNNING;
        self.save(&game)
    }
    fn load(&self) -> Result<Competition> {
        require!(
            self.phase == RUNNING && self.version == VERSION,
            Fault::Phase
        );
        let game = Competition::try_from_slice(&self.snapshot)?;
        require!(
            game.sequence() == self.sequence && game.deadline() == self.deadline_ms,
            Fault::Sequence
        );
        Ok(game)
    }
    fn record(&mut self, key: Pubkey, first: u64, inputs: Vec<Input>, observed: i64) -> Result<()> {
        require!(
            valid_batch(self.count, &inputs) && self.sequence.checked_add(1) == Some(first),
            Fault::Sequence
        );
        let mut game = self.load()?;
        for (i, input) in inputs.into_iter().enumerate() {
            let fact = match input.action {
                Action::Damage {
                    attacker,
                    victim,
                    life,
                    amount,
                    gas,
                } => Fact::Health(HealthEvent::Damage {
                    attacker,
                    victim,
                    life,
                    amount,
                    gas,
                }),
                Action::Heal { slot, life } => Fact::Health(HealthEvent::Heal { slot, life }),
                Action::Respawn { slot, life } => Fact::Health(HealthEvent::Respawn { slot, life }),
                Action::Position { slot, life, x, y } => Fact::Position { slot, life, x, y },
                Action::Connection { slot, online } => Fact::Connection { slot, online },
                Action::Tick => {
                    let (current, due) = game.zone();
                    Fact::Tick {
                        rotate_to: (game.zone_count() == 2 && input.ms >= due).then(|| 1 - current),
                    }
                }
                Action::Rotate { next } => {
                    require!(game.zone_count() > 2, Fault::Event);
                    Fact::Tick {
                        rotate_to: Some(next),
                    }
                }
            };
            let event = Event {
                id: self.identity(key),
                sequence: first.checked_add(i as u64).ok_or(Fault::Sequence)?,
                at_ms: self
                    .start_ms
                    .checked_add(input.ms.into())
                    .ok_or(Fault::Time)?,
                fact,
            };
            game.accept(event, observed)
                .map_err(|_| error!(Fault::Event))?;
        }
        self.save(&game)
    }
    fn finish(&mut self, key: Pubkey, last: u64, observed: i64) -> Result<()> {
        let mut game = self.load()?;
        let outcome = game
            .finish(self.identity(key), last, observed)
            .map_err(|_| error!(Fault::Incomplete))?;
        match outcome {
            Outcome::RefundAll => self.phase = REFUND,
            Outcome::Ranked {
                order,
                skulls_by_rank,
                prizes,
            } => {
                self.order = order;
                self.skulls = skulls_by_rank;
                self.proposals = prizes.amounts;
                self.fee = prizes.fee;
                self.phase = RANKED;
            }
        }
        self.snapshot.clear();
        Ok(())
    }

    // Keep the sealed roster byte-identical on both chains. The commit uses
    // a diff against the base account. Store the changing stats in one run
    // of nonzero bytes instead of hundreds of small patches in zero padding.
    fn pack_receipt(&mut self) -> Result<()> {
        require!(
            matches!(self.phase, RANKED | REFUND | ABORTED) && self.version == VERSION,
            Fault::Phase
        );
        require!(self.roster.len() == usize::from(self.count), Fault::Roster);
        self.snapshot.clear();
        if self.count <= 2 {
            return Ok(());
        }
        self.version = COMPACT_RECEIPT;
        if self.phase != ABORTED {
            require!(
                self.scores.len() == self.roster.len() && self.health.len() == self.roster.len(),
                Fault::Roster
            );
            for value in self
                .scores
                .iter()
                .chain(&self.health)
                .copied()
                .chain(self.skulls.iter().copied().map(u32::from))
            {
                pack_number(value, &mut self.snapshot);
            }
        }
        self.scores.clear();
        self.health.clear();
        self.skulls.clear();
        Ok(())
    }
}

// Little-endian base 127. Bytes 1..127 terminate and 128..254 continue.
fn pack_number(mut n: u32, out: &mut Vec<u8>) {
    while n >= 127 {
        out.push(128 + (n % 127) as u8);
        n /= 127;
    }
    out.push(1 + n as u8);
}

#[error_code]
pub enum Fault {
    #[msg("Invalid synthetic fixture or tier.")]
    Config,
    #[msg("Invalid roster.")]
    Roster,
    #[msg("Invalid contest phase.")]
    Phase,
    #[msg("Batch size or sequence rejected.")]
    Sequence,
    #[msg("Invalid clock.")]
    Time,
    #[msg("Invalid match event.")]
    Event,
    #[msg("Clock, final sequence or ticks incomplete.")]
    Incomplete,
    #[msg("Escrow vault does not match the collection.")]
    Vault,
}
