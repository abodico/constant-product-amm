use crate::constants::*;
use crate::state::Pool;
use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

#[derive(Accounts)]
pub struct AddLiquidity<'info> {
    #[account(mut)]
    pub user: Signer<'info>,

    #[account(
        seeds=[
            POOL_SEED,
            pool.mint_a.as_ref(),
            pool.mint_b.as_ref()
        ],
        bump
    )]
    pub pool: Account<'info, Pool>,

    /// CHECK: PDA validated by seeds and bump.
    #[account(
        seeds = [
            AUTHORITY_SEED,
            pool.key().as_ref()
        ]
        bump = pool.authority_bump
    )]
    pub pool_authority: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds=[
            VAULT_SEED,
            pool.key().as_ref(),
            pool.mint_a.as_ref()
        ],
        bump,
        address = pool.vault_a,
        token::mint = mint_a,
        token::authority = pool_authority
    )]
    pub vault_a: Account<'info, TokenAccount>,

    #[account(
        mut,
        seeds = [
            VAULT_SEED,
            pool.key().as_ref(),
            pool.mint_b.as_ref()
        ],
        bump,
        address = pool.vault_b,
        token::mint = mint_b,
        token::authority = pool_authority
    )]
    pub vault_b: Account<'info, TokenAccount>,

    #[account(
        mut,
        seeds = [
            LP_MINT_SEED,
            pool.key().as_ref()
        ],
        bump,
        address = pool.lp_mint,
        token::authority = pool_authority
    )]
    pub lp_mint: Account<'info, Mint>,

    // we didn't use `seeds` constraint because we don't impose to use a token account with a specific address,
    //  but any token account that has: 1. the right kind of token, 2. and the user is the account's authority
    #[account(
        mut,
        token::mint = mint_a,
        token::authority = user
    )]
    pub user_token_a: Account<'info, TokenAccount>,

    #[account(
        mut,
        token::mint = mint_b,
        token::authority = user
    )]
    pub user_token_b: Account<'info, TokenAccount>,

    // we suppose that the user has already created the 3 token accounts so that we used `mut` constraint
    #[account(
        mut,
        token::mint = lp_mint,
        token::authority = user,
    )]
    pub user_lp_Account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,

    #[account(address = pool.mint_a)]
    pub mint_a: Account<'info, Mint>,

    #[account(address = pool.mint_b)]
    pub mint_b: Account<'info, Mint>,
}

pub fn handler(
    ctx: Context<AddLiquidity>,
    amount_a_max: u64,
    amount_b_max: u64,
    min_lp_amount: u64,
) -> Result<()> {
    Ok(())
}
