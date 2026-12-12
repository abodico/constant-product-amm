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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_calculate_swap() {
        let result = calculate_swap(1000, 10000, 20000, 30).unwrap();

        assert_eq!(result.fee_amount, 3);
        assert_eq!(result.amount_out, 1813);
    }

    #[test]
    fn test_swap_without_fees() {
        let result = calculate_swap(1000, 10000, 20000, 0).unwrap();

        assert_eq!(result.fee_amount, 0);
        assert_eq!(result.amount_out, 1818);
    }

    #[test]
    fn test_swap_rounding() {
        let result = calculate_swap(500, 10000, 20000, 30).unwrap();

        assert_eq!(result.fee_amount, 2);
        assert_eq!(result.amount_out, 948);
    }

    #[test]
    fn test_swap_zero_input() {
        assert!(calculate_swap(0, 10000, 20000, 30).is_err());
    }

    #[test]
    fn test_swap_empty_reserves() {
        assert!(calculate_swap(1000, 0, 20000, 30).is_err());
        assert!(calculate_swap(1000, 10000, 0, 30).is_err());
    }

    #[test]
    fn test_swap_invalid_fee() {
        assert!(calculate_swap(1000, 10000, 20000, 10000).is_err());
        assert!(calculate_swap(1000, 10000, 20000, 10001).is_err());
    }

    #[test]
    fn test_swap_zero_effective_input() {
        assert!(calculate_swap(1, 10000, 20000, 30).is_err());
    }

    #[test]
    fn test_swap_zero_output() {
        assert!(calculate_swap(2, 10000, 100, 30).is_err());
    }

    #[test]
    fn test_swap_max_values() {
        let result = calculate_swap(u64::MAX, u64::MAX, u64::MAX, 0).unwrap();

        assert_eq!(result.fee_amount, 0);
        assert_eq!(result.amount_out, u64::MAX / 2);
    }
}
