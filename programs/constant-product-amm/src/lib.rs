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
}
