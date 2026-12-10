use crate::constants::*;
use crate::error::AmmError;
use crate::math::liquidity::{
    calculate_initial_liquidity, calculate_subsequent_liquidity, LiquidityAmounts,
};
use crate::state::Pool;
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount, TransferChecked};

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
        bump = pool.bump
    )]
    pub pool: Account<'info, Pool>,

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
        mint::authority = pool_authority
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
    pub user_lp_account: Account<'info, TokenAccount>,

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
    let reserve_a = ctx.accounts.vault_a.amount;
    let reserve_b = ctx.accounts.vault_b.amount;
    let lp_supply = ctx.accounts.lp_mint.supply;

    let liquidity = if lp_supply == 0 {
        require!(reserve_a == 0 && reserve_b == 0, AmmError::InvalidPoolState);

        let lp_amount = calculate_initial_liquidity(amount_a_max, amount_b_max)?;

        LiquidityAmounts {
            amount_a: amount_a_max,
            amount_b: amount_b_max,
            lp_amount,
        }
    } else {
        calculate_subsequent_liquidity(amount_a_max, amount_b_max, reserve_a, reserve_b, lp_supply)?
    };

    require!(
        liquidity.lp_amount >= min_lp_amount,
        AmmError::SlippageExceeded
    );

    lp_supply
        .checked_add(liquidity.lp_amount)
        .ok_or(AmmError::MathOverflow)?;

    reserve_a
        .checked_add(liquidity.amount_a)
        .ok_or(AmmError::MathOverflow)?;

    reserve_b
        .checked_add(liquidity.amount_b)
        .ok_or(AmmError::MathOverflow)?;

    let transfer_a_accounts = TransferChecked {
        from: ctx.accounts.user_token_a.to_account_info(),
        mint: ctx.accounts.mint_a.to_account_info(),
        to: ctx.accounts.vault_a.to_account_info(),
        authority: ctx.accounts.user.to_account_info(),
    };

    let transfer_a_context = CpiContext::new(ctx.accounts.token_program.key(), transfer_a_accounts);

    token::transfer_checked(
        transfer_a_context,
        liquidity.amount_a,
        ctx.accounts.mint_a.decimals,
    )?;

    let transfer_a_accounts = TransferChecked {
        from: ctx.accounts.user_token_a.to_account_info(),
        to: ctx.accounts.vault_a.to_account_info(),
        mint: ctx.accounts.mint_a.to_account_info(),
        authority: ctx.accounts.user.to_account_info(),
    };

    let transfer_a_context = CpiContext::new(ctx.accounts.token_program.key(), transfer_a_accounts);

    token::transfer_checked(
        transfer_a_context,
        liquidity.amount_a,
        ctx.accounts.mint_a.decimals,
    )?;

    let transfer_b_accounts = TransferChecked {
        from: ctx.accounts.user_token_b.to_account_info(),
        mint: ctx.accounts.mint_b.to_account_info(),
        to: ctx.accounts.vault_b.to_account_info(),
        authority: ctx.accounts.user.to_account_info(),
    };

    let transfer_b_context = CpiContext::new(ctx.accounts.token_program.key(), transfer_b_accounts);

    token::transfer_checked(
        transfer_b_context,
        liquidity.amount_b,
        ctx.accounts.mint_b.decimals,
    )?;

    let pool_key = ctx.accounts.pool.key();

    let authority_bump = [ctx.accounts.pool.authority_bump];

    let signer_seeds: &[&[&[u8]]] = &[&[AUTHORITY_SEED, pool_key.as_ref(), &authority_bump]];

    let mint_accounts = MintTo {
        mint: ctx.accounts.lp_mint.to_account_info(),
        to: ctx.accounts.user_lp_account.to_account_info(),
        authority: ctx.accounts.pool_authority.to_account_info(),
    };

    let mint_context = CpiContext::new_with_signer(
        ctx.accounts.token_program.key(),
        mint_accounts,
        signer_seeds,
    );

    token::mint_to(mint_context, liquidity.lp_amount);

    Ok(())
}
