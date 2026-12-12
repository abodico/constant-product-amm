use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, TransferChecked};

use crate::constants::*;
use crate::error::AmmError;
use crate::math::swap::calculate_swap;
use crate::state::Pool;

#[derive(Accounts)]
pub struct Swap<'info> {
    pub user: Signer<'info>,

    #[account(
        seeds = [
            POOL_SEED,
            pool.mint_a.as_ref(),
            pool.mint_b.as_ref()
        ],
        bump = pool.bump
    )]
    pub pool: Box<Account<'info, Pool>>,

    /// CHECK: PDA validated by seeds and bump.
    #[account(
        seeds = [
            AUTHORITY_SEED,
            pool.key().as_ref()
        ],
        bump = pool.authority_bump
    )]
    pub pool_authority: UncheckedAccount<'info>,

    #[account(
    mut,
    seeds = [
        VAULT_SEED,
        pool.key().as_ref(),
        pool.mint_a.as_ref()
    ],
    bump,
    address = pool.vault_a,
    token::mint = mint_a,
    token::authority = pool_authority
)]
    pub vault_a: Box<Account<'info, TokenAccount>>,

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
    pub vault_b: Box<Account<'info, TokenAccount>>,

    #[account(
    mut,
    token::mint = mint_a,
    token::authority = user
)]
    pub user_token_a: Box<Account<'info, TokenAccount>>,

    #[account(
    mut,
    token::mint = mint_b,
    token::authority = user
)]
    pub user_token_b: Box<Account<'info, TokenAccount>>,

    #[account(address = pool.mint_a)]
    pub mint_a: Box<Account<'info, Mint>>,

    #[account(address = pool.mint_b)]
    pub mint_b: Box<Account<'info, Mint>>,

    pub token_program: Program<'info, Token>,

    #[account(
    seeds = [
        LP_MINT_SEED,
        pool.key().as_ref()
    ],
    bump,
    address = pool.lp_mint,
    mint::authority = pool_authority
)]
    pub lp_mint: Box<Account<'info, Mint>>,
}

pub fn handler(
    ctx: Context<Swap>,
    amount_in: u64,
    min_amount_out: u64,
    a_to_b: bool,
) -> Result<()> {
    require!(ctx.accounts.lp_mint.supply > 0, AmmError::InvalidPoolState);

    let (reserve_in, reserve_out) = if a_to_b {
        (ctx.accounts.vault_a.amount, ctx.accounts.vault_b.amount)
    } else {
        (ctx.accounts.vault_b.amount, ctx.accounts.vault_a.amount)
    };

    let swap_amounts = calculate_swap(
        amount_in,
        reserve_in,
        reserve_out,
        ctx.accounts.pool.fee_bps,
    )?;

    require!(
        swap_amounts.amount_out >= min_amount_out,
        AmmError::SlippageExceeded
    );

    let (user_input, vault_input, mint_input) = if a_to_b {
        (
            &ctx.accounts.user_token_a,
            &ctx.accounts.vault_a,
            &ctx.accounts.mint_a,
        )
    } else {
        (
            &ctx.accounts.user_token_b,
            &ctx.accounts.vault_b,
            &ctx.accounts.mint_b,
        )
    };

    let transfer_input_accounts = TransferChecked {
        from: user_input.to_account_info(),
        mint: mint_input.to_account_info(),
        to: vault_input.to_account_info(),
        authority: ctx.accounts.user.to_account_info(),
    };

    let transfer_input_context =
        CpiContext::new(ctx.accounts.token_program.key(), transfer_input_accounts);

    token::transfer_checked(transfer_input_context, amount_in, mint_input.decimals)?;

    let (vault_output, user_output, mint_output) = if a_to_b {
        (
            &ctx.accounts.vault_b,
            &ctx.accounts.user_token_b,
            &ctx.accounts.mint_b,
        )
    } else {
        (
            &ctx.accounts.vault_a,
            &ctx.accounts.user_token_a,
            &ctx.accounts.mint_a,
        )
    };

    let pool_key = ctx.accounts.pool.key();

    let authority_bump = [ctx.accounts.pool.authority_bump];

    let signer_seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, pool_key.as_ref(), &authority_bump]];

    let transfer_output_accounts = TransferChecked {
        from: vault_output.to_account_info(),
        mint: mint_output.to_account_info(),
        to: user_output.to_account_info(),
        authority: ctx.accounts.pool_authority.to_account_info(),
    };

    let transfer_output_context = CpiContext::new_with_signer(
        ctx.accounts.token_program.key(),
        transfer_output_accounts,
        signer_seeds,
    );

    token::transfer_checked(
        transfer_output_context,
        swap_amounts.amount_out,
        mint_output.decimals,
    )?;

    ctx.accounts.vault_a.reload()?;
    ctx.accounts.vault_b.reload()?;

    let new_reserve_a = ctx.accounts.vault_a.amount;
    let new_reserve_b = ctx.accounts.vault_b.amount;

    let k_before = (reserve_in as u128)
        .checked_mul(reserve_out as u128)
        .ok_or(AmmError::MathOverflow)?;

    let k_after = (new_reserve_a as u128)
        .checked_mul(new_reserve_b as u128)
        .ok_or(AmmError::MathOverflow)?;

    require!(k_after >= k_before, AmmError::InvariantViolation);

    Ok(())
}
