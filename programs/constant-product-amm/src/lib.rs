pub mod constants;
pub mod error;
pub mod instructions;
pub mod math;
pub mod state;
use anchor_lang::prelude::*;

pub use constants::*;
use instructions::*;
pub use state::*;

declare_id!("7RjPjV9tKk2xTkc97iz3JpiPHAmXue6dHVqitnxta5jE");

#[program]
pub mod constant_product_amm {
    use super::*;

    pub fn initialize_pool(ctx: Context<InitializePool>) -> Result<()> {
        instructions::initialize_pool::handler(ctx)
    }

    pub fn add_liquidity(
        ctx: Context<AddLiquidity>,
        amount_a_max: u64,
        amount_b_max: u64,
        min_lp_amount: u64,
    ) -> Result<()> {
        instructions::add_liquidity::handler(ctx, amount_a_max, amount_b_max, min_lp_amount)
    }

    pub fn remove_liquidity(
        ctx: Context<RemoveLiquidity>,
        lp_amount: u64,
        min_amount_a: u64,
        min_amount_b: u64,
    ) -> Result<()> {
        instructions::remove_liquidity::handler(ctx, lp_amount, min_amount_a, min_amount_b)
    }

    pub fn swap(
        ctx: Context<Swap>,
        amount_in: u64,
        min_amount_out: u64,
        a_to_b: bool,
    ) -> Result<()> {
        instructions::swap::handler(ctx, amount_in, min_amount_out, a_to_b)
    }
}
