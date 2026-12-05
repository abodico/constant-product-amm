use anchor_lang::prelude::*;

#[constant]
// PDA Seeds
pub const POOL_SEED: &[u8] = b"pool";

pub const AUTHORITY_SEED: &[u8] = b"authority";

pub const VAULT_SEED: &[u8] = b"vault";

pub const LP_MINT_SEED: &[u8] = b"lp-mint";
// Swap Fee
pub const BPS_DENOMINATOR: u128 = 10_000;

pub const SWAP_FEE_BPS: u16 = 30;
// LP Token Configuration
pub const LP_MINT_DECIMALS: u8 = 9;
