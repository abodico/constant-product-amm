use anchor_lang::prelude::*;

use anchor_spl::token::{self, Burn, Mint, Token, TokenAccount, TransferChecked};

use crate::constants::*;
use crate::error::AmmError;
use crate::math::liquidity::calculate_remove_liquidity;
use crate::state::Pool;

#[derive(Accounts)]
pub struct RemoveLiquidity<'info> {
    pub user: Signer<'info>,

    #[account(
        seeds=[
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
        bump=pool.authority_bump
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
        token::mint = pool.mint_a,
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
        token::mint = pool.mint_b,
        token::authority = pool_authority
    )]
    pub vault_b: Box<Account<'info, TokenAccount>>,

    #[account(
        mut,
        seeds = [
            LP_MINT_SEED,
            pool.key().as_ref()
        ],
        bump,
        address = pool.lp_mint,
        mint::authority = pool_authority
    )]
    pub lp_mint: Box<Account<'info, Mint>>,

    #[account(
        mut,
        token::mint = lp_mint,
        token::authority = user
    )]
    pub user_lp_account: Box<Account<'info, TokenAccount>>,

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

    pub token_program: Program<'info, Token>,

    #[account(address = pool.mint_a)]
    pub mint_a: Box<Account<'info, Mint>>,

    #[account(address = pool.mint_b)]
    pub mint_b: Box<Account<'info, Mint>>,
}

pub fn handler(
    ctx: Context<RemoveLiquidity>,
    lp_amount: u64,
    min_amount_a: u64,
    min_amount_b: u64,
) -> Result<()> {
    let reserve_a = ctx.accounts.vault_a.amount;
    let reserve_b = ctx.accounts.vault_b.amount;
    let lp_supply = ctx.accounts.lp_mint.supply;

    let withdrawal = calculate_remove_liquidity(lp_amount, reserve_a, reserve_b, lp_supply)?;

    require!(
        withdrawal.amount_a >= min_amount_a && withdrawal.amount_b >= min_amount_b,
        AmmError::SlippageExceeded
    );

    let burn_accounts = Burn {
        mint: ctx.accounts.lp_mint.to_account_info(),
        from: ctx.accounts.user_lp_account.to_account_info(),
        authority: ctx.accounts.user.to_account_info(),
    };

    let burn_context = CpiContext::new(ctx.accounts.token_program.key(), burn_accounts);

    token::burn(burn_context, lp_amount)?;

    let pool_key = ctx.accounts.pool.key();

    let authority_bump = [ctx.accounts.pool.authority_bump];

    let signer_seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, pool_key.as_ref(), &authority_bump]];

    let transfer_a_accounts = TransferChecked {
        from: ctx.accounts.vault_a.to_account_info(),
        mint: ctx.accounts.mint_a.to_account_info(),
        to: ctx.accounts.user_token_a.to_account_info(),
        authority: ctx.accounts.pool_authority.to_account_info(),
    };

    let transfer_a_context = CpiContext::new_with_signer(
        ctx.accounts.token_program.key(),
        transfer_a_accounts,
        signer_seeds,
    );

    token::transfer_checked(
        transfer_a_context,
        withdrawal.amount_a,
        ctx.accounts.mint_a.decimals,
    )?;

    let transfer_b_accounts = TransferChecked {
        from: ctx.accounts.vault_b.to_account_info(),
        mint: ctx.accounts.mint_b.to_account_info(),
        to: ctx.accounts.user_token_b.to_account_info(),
        authority: ctx.accounts.pool_authority.to_account_info(),
    };

    let transfer_b_context = CpiContext::new_with_signer(
        ctx.accounts.token_program.key(),
        transfer_b_accounts,
        signer_seeds,
    );

    token::transfer_checked(
        transfer_b_context,
        withdrawal.amount_b,
        ctx.accounts.mint_b.decimals,
    )?;

    Ok(())
}
