use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

use crate::constants::*;
use crate::error::AmmError;
use crate::state::Pool;

#[derive(Accounts)]
pub struct InitializePool<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    pub mint_a: Account<'info, Mint>,

    #[account(
        constraint = mint_a.key()!=mint_b.key()
        @ AmmError::IdenticalMints,

        constraint = mint_a.key()<mint_b.key()
        @ AmmError::InvalidMintOrder
    )]
    pub mint_b: Account<'info, Mint>,

    #[account(
        init,
        payer = creator,
        space = 8 + Pool::INIT_SPACE,
        seeds = [
            POOL_SEED,
            mint_a.key().as_ref(),
            mint_b.key().as_ref()
        ],
        bump
    )]
    pub pool: Account<'info, Pool>,

    /// CHECK: PDA validated by seeds and bump.
    /// Used only as the vault and LP mint authority.
    #[account(
        seeds = [
            AUTHORITY_SEED,
            pool.key().as_ref()
        ],
        bump
    )]
    pub pool_authority: UncheckedAccount<'info>,

    #[account(
        init,
        payer = creator,
        seeds = [
            VAULT_SEED,
            pool.key().as_ref(),
            mint_a.key().as_ref()
        ],
        bump,
        token::mint = mint_a,
        token::authority = pool_authority
    )]
    pub vault_a: Account<'info, TokenAccount>,

    #[account(
        init,
        payer = creator,
        seeds = [
            VAULT_SEED,
            pool.key().as_ref(),
            mint_a.key().as_ref(),
        ],
        bump,
        token::mint = mint_b,
        token::authority = pool_authority
    )]
    pub vault_b: Account<'info, TokenAccount>,

    #[account(
        init,
        payer = creator,
        seeds = [
            LP_MINT_SEED,
            pool.key().as_ref()
        ],
        bump,
        mint::decimals = LP_MINT_DECIMALS,
        mint::authority = pool_authority
    )]
    pub lp_mint: Account<'info, Mint>,

    pub token_program: Program<'info, Token>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<InitializePool>) -> Result<()> {
    let pool = &mut ctx.accounts.pool;

    pool.mint_a = ctx.accounts.mint_a.key();
    pool.mint_b = ctx.accounts.mint_b.key();

    pool.vault_a = ctx.accounts.vault_a.key();
    pool.vault_b = ctx.accounts.vault_b.key();

    pool.lp_mint = ctx.accounts.lp_mint.key();

    pool.fee_bps = SWAP_FEE_BPS;

    pool.bump = ctx.bumps.pool;
    pool.authority_bump = ctx.bumps.pool_authority;

    Ok(())
}
