use anchor_lang::prelude::*;

use crate::constants::BPS_DENOMINATOR;
use crate::error::AmmError;

pub struct SwapAmounts {
    pub amount_out: u64,
    pub fee_amount: u64,
}

pub fn calculate_swap(
    amount_in: u64,
    reserve_in: u64,
    reserve_out: u64,
    fee_bps: u16,
) -> Result<SwapAmounts> {
    require!(amount_in > 0, AmmError::InvalidAmount);

    require!(
        reserve_in > 0 && reserve_out > 0,
        AmmError::InvalidPoolState
    );

    require!((fee_bps as u128) < BPS_DENOMINATOR, AmmError::InvalidFee);

    let fee_amount = (amount_in as u128)
        .checked_mul(fee_bps as u128)
        .ok_or(AmmError::MathOverflow)?
        .div_ceil(BPS_DENOMINATOR);

    let effective_input = (amount_in as u128)
        .checked_sub(fee_amount)
        .ok_or(AmmError::MathOverflow)?;

    require!(effective_input > 0, AmmError::InvalidAmount);

    let numerator = (reserve_out as u128)
        .checked_mul(effective_input)
        .ok_or(AmmError::MathOverflow)?;

    let denominator = (reserve_in as u128)
        .checked_add(effective_input)
        .ok_or(AmmError::MathOverflow)?;

    let amount_out = numerator / denominator;

    require!(amount_out > 0, AmmError::InvalidAmount);

    Ok(SwapAmounts {
        amount_out: u64::try_from(amount_out).map_err(|_| error!(AmmError::MathOverflow))?,

        fee_amount: u64::try_from(fee_amount).map_err(|_| error!(AmmError::MathOverflow))?,
    })
}
