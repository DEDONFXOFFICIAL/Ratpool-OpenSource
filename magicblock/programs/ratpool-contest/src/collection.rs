//! Isolated v7 comparison. Read escrow accounts without any transfer authority.
//! The PDA and discriminator cannot be initialized by the synthetic create path.
use super::*;
use anchor_spl::token::TokenAccount;
use ephemeral_rollups_sdk::anchor::MagicProgram;
use ratpool_escrow::{
    Config, Match, MatchState, PlayerStatus, CONFIG_SEED, MATCH_SEED, VAULT_SEED,
};
use solana_sha256_hasher::hashv;

pub const COLLECTION: &[u8] = b"ratpool-collection-v1";
const FORMAT: u16 = 1;
const COUNTDOWN: i64 = 5_000;

#[account]
pub struct Collection {
    pub format: u16,
    pub engine: u16,
    pub source: Pubkey,
    pub collected_at: i64,
    pub mint: Pubkey,
    pub refund_after: i64,
    pub map_hash: [u8; 32],
    pub initial_zone: u8,
    pub delegated: bool,
    pub game: Contest,
}

#[derive(Accounts)]
#[instruction(id: u64, collected_at: i64)]
pub struct BindCollection<'info> {
    // Only the actual escrow operator can approve a comparison. The separate
    // delivery signer pays rent and cannot choose its own roster or terms.
    pub authority: Signer<'info>,
    #[account(mut, constraint = delivery.key() != authority.key() @ Fault::Config)]
    pub delivery: Signer<'info>,
    #[account(seeds=[CONFIG_SEED], bump, seeds::program=ratpool_escrow::ID, has_one=authority)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds=[MATCH_SEED, &id.to_le_bytes()], bump, seeds::program=ratpool_escrow::ID,
        constraint = source.id == id && source.collected_at == collected_at @ Fault::Config)]
    pub source: Box<Account<'info, Match>>,
    #[account(seeds=[VAULT_SEED,source.key().as_ref()], bump, seeds::program=ratpool_escrow::ID,
        constraint = vault.owner == source.key() && vault.mint == config.mint @ Fault::Vault)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(init, payer=delivery, space=192+Contest::space(source.collected_count() as u8),
        seeds=[COLLECTION, source.key().as_ref(), &collected_at.to_le_bytes()], bump)]
    pub collection: Box<Account<'info, Collection>>,
    pub system_program: Program<'info, System>,
}

fn map_hash() -> [u8; 32] {
    let mut bytes = Vec::with_capacity(17 * 16);
    for z in sewer::zones() {
        bytes.extend(z.x.to_le_bytes());
        bytes.extend(z.y.to_le_bytes());
        bytes.extend(z.width.to_le_bytes());
        bytes.extend(z.height.to_le_bytes());
    }
    hashv(&[b"ratpool-sewer-v1", &bytes]).to_bytes()
}

fn seats(m: &Match) -> Result<Vec<Pubkey>> {
    require!(
        m.economy_version == 7
            && m.state == MatchState::Collected
            && m.fee_bps == 1000
            && m.min_players == 2
            && m.fee_wallet != Pubkey::default()
            && m.players.len() <= 50,
        Fault::Config
    );
    let mut roster = Vec::with_capacity(40);
    let mut destinations = Vec::with_capacity(40);
    for p in &m.players {
        if p.status == PlayerStatus::Dropped {
            continue;
        }
        require!(
            p.status == PlayerStatus::Collected
                && p.key != Pubkey::default()
                && p.token_account != Pubkey::default()
                && !roster.contains(&p.key)
                && !destinations.contains(&p.token_account),
            Fault::Roster
        );
        roster.push(p.key);
        destinations.push(p.token_account);
    }
    let count = roster.len() as u8;
    let terms = Terms::new(count, m.entry).map_err(|_| error!(Fault::Config))?;
    let shares = terms.shares();
    require!(
        m.winner_count as usize == shares.len()
            && m.winner_weights
                .iter()
                .enumerate()
                .all(|(i, &v)| v == u16::from(*shares.get(i).unwrap_or(&0)))
            && m.entry.checked_mul(u64::from(count)) == Some(m.pool),
        Fault::Config
    );
    Ok(roster)
}

pub(super) fn latest_start(refund: i64, count: u8, entry: u64) -> Result<i64> {
    let terms = Terms::new(count, entry).map_err(|_| error!(Fault::Config))?;
    refund
        .checked_mul(1000)
        .and_then(|n| n.checked_sub(i64::from(terms.duration_ms())))
        .ok_or_else(|| error!(Fault::Time))
}

impl Collection {
    pub fn bind(a: &mut BindCollection, validator: Pubkey, initial: u8, now_ms: i64) -> Result<()> {
        let m = &a.source;
        let v = &a.vault;
        let signer = a.delivery.key();
        require!(
            validator != Pubkey::default()
                && validator != signer
                && validator != a.authority.key()
                && a.config.mint != Pubkey::default()
                && usize::from(initial) < sewer::zones().len(),
            Fault::Config
        );
        require!(
            !v.is_frozen()
                && v.delegate.is_none()
                && v.close_authority.is_none()
                && v.is_native.is_none()
                && v.amount >= m.pool,
            Fault::Vault
        );
        let roster = seats(m)?;
        let count = roster.len() as u8;
        require!(
            m.collected_at > 0
                && m.collected_at <= now_ms / 1000
                && now_ms.checked_add(COUNTDOWN).ok_or(Fault::Time)?
                    < latest_start(m.refund_after, count, m.entry)?,
            Fault::Time
        );
        let map = map_hash();
        // Commit the exact account (including ordered payout destinations),
        // deployment, engine, map and signer into the game identity.
        let context = hashv(&[
            COLLECTION,
            crate::ID.as_ref(),
            &VERSION.to_le_bytes(),
            ratpool_escrow::ID.as_ref(),
            m.key().as_ref(),
            &m.to_account_info().try_borrow_data()?,
            a.config.mint.as_ref(),
            v.key().as_ref(),
            signer.as_ref(),
            validator.as_ref(),
            &map,
            &[initial],
        ])
        .to_bytes();
        a.collection.set_inner(Self {
            format: FORMAT,
            engine: VERSION,
            source: m.key(),
            collected_at: m.collected_at,
            mint: a.config.mint,
            refund_after: m.refund_after,
            map_hash: map,
            initial_zone: initial,
            delegated: false,
            game: Contest {
                authority: signer,
                nonce: Pubkey::new_from_array(context),
                validator,
                version: VERSION,
                count,
                entry: m.entry,
                phase: SEALED,
                roster,
                ..Contest::default()
            },
        });
        Ok(())
    }

    pub fn authorize(&self, signer: Pubkey) -> Result<()> {
        require!(
            self.format == FORMAT
                && self.engine == VERSION
                && self.map_hash == map_hash()
                && self.game.authority == signer,
            Fault::Config
        );
        Ok(())
    }

    pub fn begin(&mut self, key: Pubkey, t: i64) -> Result<()> {
        let first = self
            .collected_at
            .checked_mul(1000)
            .and_then(|x| x.checked_add(COUNTDOWN))
            .ok_or(Fault::Time)?;
        require!(
            self.delegated
                && t >= first
                && t < latest_start(self.refund_after, self.game.count, self.game.entry)?,
            Fault::Time
        );
        self.game.start_map(key, t, Some(self.initial_zone))
    }
}

#[delegate]
#[derive(Accounts)]
#[instruction(collected_at: i64)]
pub struct DelegateCollection<'info> {
    #[account(mut)]
    pub delivery: Signer<'info>,
    #[account(constraint = source.collected_at == collected_at && source.state == MatchState::Collected @ Fault::Config)]
    pub source: Box<Account<'info, Match>>,
    /// CHECK: canonical address, owner, data, authority and state verified before CPI.
    #[account(mut,del,owner=crate::ID,seeds=[COLLECTION,source.key().as_ref(),&collected_at.to_le_bytes()],bump)]
    pub collection: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct PlayCollection<'info> {
    pub delivery: Signer<'info>,
    #[account(mut,seeds=[COLLECTION,collection.source.as_ref(),&collection.collected_at.to_le_bytes()],bump,
        constraint = collection.delegated && collection.game.authority == delivery.key() @ Fault::Phase)]
    pub collection: Box<Account<'info, Collection>>,
    pub magic_program: Program<'info, MagicProgram>,
}

#[commit]
#[derive(Accounts)]
pub struct ReturnCollection<'info> {
    #[account(mut)]
    pub delivery: Signer<'info>,
    #[account(mut,seeds=[COLLECTION,collection.source.as_ref(),&collection.collected_at.to_le_bytes()],bump,
        constraint = collection.delegated && collection.game.authority == delivery.key() @ Fault::Phase)]
    pub collection: Box<Account<'info, Collection>>,
}

#[cfg(test)]
#[test]
fn sealed_collection_clock_and_receipts() {
    let collected_at = 1_800_000_000;
    let start = collected_at * 1000 + COUNTDOWN;
    for count in 2u8..=40 {
        for entry in [1, 10, 20, 50].map(|v| v * 1_000_000) {
            let signer = Pubkey::new_unique();
            let key = Pubkey::new_unique();
            let mut c = Collection {
                format: FORMAT,
                engine: VERSION,
                source: Pubkey::new_unique(),
                collected_at,
                mint: Pubkey::new_unique(),
                refund_after: collected_at + 1800,
                map_hash: map_hash(),
                initial_zone: 16,
                delegated: false,
                game: Contest {
                    authority: signer,
                    validator: Pubkey::new_unique(),
                    nonce: Pubkey::new_unique(),
                    version: VERSION,
                    count,
                    entry,
                    phase: SEALED,
                    roster: (0..count).map(|_| Pubkey::new_unique()).collect(),
                    ..Contest::default()
                },
            };
            assert!(c.authorize(Pubkey::new_unique()).is_err());
            c.authorize(signer).unwrap();
            assert!(c.begin(key, start).is_err());
            c.delegated = true;
            assert!(c.begin(key, start - 1).is_err());
            assert!(c
                .begin(key, latest_start(c.refund_after, count, entry).unwrap())
                .is_err());
            c.begin(key, start).unwrap();
            assert!(c.begin(key, start + 1000).is_err());
            let seconds = ((c.game.deadline_ms - start) / 1000) as u32;
            let mut events = Vec::new();
            if entry > 1_000_000 {
                events.push(Input {
                    ms: 900,
                    action: Action::Position {
                        slot: count - 1,
                        life: 0,
                        x: 5200,
                        y: 1420,
                    },
                });
            }
            events.extend((1..seconds).map(|s| Input {
                ms: s * 1000,
                action: if s % 42 == 0 {
                    Action::Rotate {
                        next: if s % 84 == 0 { 16 } else { 0 },
                    }
                } else {
                    Action::Tick
                },
            }));
            for batch in events.chunks(BATCH) {
                let now = start + i64::from(batch.last().unwrap().ms);
                c.game
                    .record(key, c.game.sequence + 1, batch.to_vec(), now)
                    .unwrap();
                let mut bytes = vec![];
                c.try_serialize(&mut bytes).unwrap();
                assert!(bytes.len() <= 192 + Contest::space(count));
                c = Collection::try_deserialize(&mut bytes.as_slice()).unwrap();
            }
            let last = events.len() as u64;
            assert!(c.game.finish(key, last - 1, c.game.deadline_ms).is_err());
            c.game.finish(key, last, c.game.deadline_ms).unwrap();
            if entry == 1_000_000 {
                assert_eq!(c.game.phase, REFUND);
                assert_eq!(c.game.proposals, [0; 7]);
                assert_eq!(c.game.fee, 0);
            } else {
                assert_eq!(c.game.phase, RANKED);
                assert_eq!(c.game.order[0], count - 1);
                assert_eq!(
                    c.game.proposals.iter().sum::<u64>() + c.game.fee,
                    entry * u64::from(count)
                );
            }
            c.game.pack_receipt().unwrap();
            assert!(c.begin(key, start).is_err());
        }
    }
}
