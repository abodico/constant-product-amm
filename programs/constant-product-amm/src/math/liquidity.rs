use anchor_lang::prelude::*;

use super::utils::integer_sqrt;
use crate::error::AmmError;

pub struct LiquidityAmounts {
    pub amount_a: u64,
    pub amount_b: u64,
    pub lp_amount: u64,
}

pub struct WithdrawalAmounts {
    pub amount_a: u64,
    pub amount_b: u64,
}

pub fn calculate_initial_liquidity(amount_a: u64, amount_b: u64) -> Result<u64> {
    require!(amount_a > 0 && amount_b > 0, AmmError::InvalidAmount);

    let product = (amount_a as u128)
        .checked_mul(amount_b as u128)
        .ok_or(AmmError::MathOverflow)?;

    let lp_amount = integer_sqrt(product);

    u64::try_from(lp_amount).map_err(|_| error!(AmmError::MathOverflow))
}

pub fn calculate_subsequent_liquidity(
    amount_a_max: u64,
    amount_b_max: u64,
    reserve_a: u64,
    reserve_b: u64,
    lp_supply: u64,
) -> Result<LiquidityAmounts> {
    require!(
        amount_a_max > 0 && amount_b_max > 0,
        AmmError::InvalidAmount
    );

    require!(
        reserve_a > 0 && reserve_b > 0 && lp_supply > 0,
        AmmError::InvalidPoolState
    );

    let lp_from_a = (amount_a_max as u128)
        .checked_mul(lp_supply as u128)
        .ok_or(AmmError::MathOverflow)?
        / reserve_a as u128;

    let lp_from_b = (amount_b_max as u128)
        .checked_mul(lp_supply as u128)
        .ok_or(AmmError::MathOverflow)?
        / reserve_b as u128;

    let lp_amount = lp_from_a.min(lp_from_b);

    require!(lp_amount > 0, AmmError::InsufficientLiquidityMinted);

    let lp_amount = u64::try_from(lp_amount).map_err(|_| error!(AmmError::MathOverflow))?;

    let amount_a = (lp_amount as u128)
        .checked_mul(reserve_a as u128)
        .ok_or(AmmError::MathOverflow)?
        .div_ceil(lp_supply as u128);

    let amount_b = (lp_amount as u128)
        .checked_mul(reserve_b as u128)
        .ok_or(AmmError::MathOverflow)?
        .div_ceil(lp_supply as u128);

    Ok(LiquidityAmounts {
        amount_a: u64::try_from(amount_a).map_err(|_| error!(AmmError::MathOverflow))?,

        amount_b: u64::try_from(amount_b).map_err(|_| error!(AmmError::MathOverflow))?,

        lp_amount,
    })
}

pub fn calculate_remove_liquidity(
    lp_amount: u64,
    reserve_a: u64,
    reserve_b: u64,
    lp_supply: u64,
) -> Result<WithdrawalAmounts> {
    require!(lp_amount > 0, AmmError::InvalidAmount);

    require!(
        reserve_a > 0 && reserve_b > 0 && lp_supply > 0,
        AmmError::InvalidPoolState
    );

    require!(lp_amount <= lp_supply, AmmError::InvalidAmount);

    let amount_a = (lp_amount as u128)
        .checked_mul(reserve_a as u128)
        .ok_or(AmmError::MathOverflow)?
        / lp_supply as u128;

    let amount_b = (lp_amount as u128)
        .checked_mul(reserve_b as u128)
        .ok_or(AmmError::MathOverflow)?
        / lp_supply as u128;

    require!(amount_a > 0 && amount_b > 0, AmmError::InvalidAmount);

    Ok(WithdrawalAmounts {
        amount_a: u64::try_from(amount_a).map_err(|_| error!(AmmError::MathOverflow))?,

        amount_b: u64::try_from(amount_b).map_err(|_| error!(AmmError::MathOverflow))?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_initial_liquidity() {
        assert_eq!(calculate_initial_liquidity(100, 400).unwrap(), 200);
    }

    #[test]
    fn test_initial_liquidity_rounding() {
        assert_eq!(calculate_initial_liquidity(10, 20).unwrap(), 14);
    }

    #[test]
    fn test_initial_liquidity_zero_amount() {
        assert!(calculate_initial_liquidity(0, 100).is_err());
        assert!(calculate_initial_liquidity(100, 0).is_err());
        assert!(calculate_initial_liquidity(0, 0).is_err());
    }

    #[test]
    fn test_initial_liquidity_max_amounts() {
        assert_eq!(
            calculate_initial_liquidity(u64::MAX, u64::MAX).unwrap(),
            u64::MAX
        );
    }
}

#[test]
fn test_subsequent_liquidity_balanced() {
    let result = calculate_subsequent_liquidity(10, 2000, 100, 20000, 1000).unwrap();

    assert_eq!(result.amount_a, 10);
    assert_eq!(result.amount_b, 2000);
    assert_eq!(result.lp_amount, 100);
}

#[test]
fn test_subsequent_liquidity_unbalanced() {
    let result = calculate_subsequent_liquidity(10, 3000, 100, 20000, 1000).unwrap();

    assert_eq!(result.amount_a, 10);
    assert_eq!(result.amount_b, 2000);
    assert_eq!(result.lp_amount, 100);
}

#[test]
fn test_subsequent_liquidity_rounding() {
    let result = calculate_subsequent_liquidity(4, 10, 10, 20, 3).unwrap();

    assert_eq!(result.amount_a, 4);
    assert_eq!(result.amount_b, 7);
    assert_eq!(result.lp_amount, 1);
}

#[test]
fn test_subsequent_liquidity_invalid_pool() {
    assert!(calculate_subsequent_liquidity(10, 20, 0, 100, 1000).is_err());
}

#[test]
fn test_subsequent_liquidity_insufficient() {
    assert!(calculate_subsequent_liquidity(1, 1, 1000, 1000, 10).is_err());
}

#[test]
fn test_subsequent_liquidity_zero_amount() {
    assert!(calculate_subsequent_liquidity(0, 100, 1000, 1000, 1000).is_err());

    assert!(calculate_subsequent_liquidity(100, 0, 1000, 1000, 1000).is_err());
}

#[test]
fn test_subsequent_liquidity_max_amounts() {
    let result =
        calculate_subsequent_liquidity(u64::MAX, u64::MAX, u64::MAX, u64::MAX, u64::MAX).unwrap();

    assert_eq!(result.amount_a, u64::MAX);
    assert_eq!(result.amount_b, u64::MAX);
    assert_eq!(result.lp_amount, u64::MAX);
}

#[test]
fn test_subsequent_liquidity_overflow() {
    assert!(calculate_subsequent_liquidity(u64::MAX, u64::MAX, 1, 1, u64::MAX,).is_err());
}

#[test]
fn test_remove_liquidity() {
    let result = calculate_remove_liquidity(200, 1000, 4000, 2000).unwrap();

    assert_eq!(result.amount_a, 100);
    assert_eq!(result.amount_b, 400);
}

#[test]
fn test_remove_liquidity_full() {
    let result = calculate_remove_liquidity(2000, 1000, 4000, 2000).unwrap();

    assert_eq!(result.amount_a, 1000);
    assert_eq!(result.amount_b, 4000);
}

#[test]
fn test_remove_liquidity_rounding() {
    let result = calculate_remove_liquidity(1, 10, 20, 3).unwrap();

    assert_eq!(result.amount_a, 3);
    assert_eq!(result.amount_b, 6);
}

#[test]
fn test_remove_liquidity_zero_amount() {
    assert!(calculate_remove_liquidity(0, 1000, 4000, 2000).is_err());
}

#[test]
fn test_remove_liquidity_invalid_pool() {
    assert!(calculate_remove_liquidity(100, 0, 4000, 2000).is_err());
    assert!(calculate_remove_liquidity(100, 1000, 0, 2000).is_err());
    assert!(calculate_remove_liquidity(100, 1000, 4000, 0).is_err());
}

#[test]
fn test_remove_liquidity_exceeds_supply() {
    assert!(calculate_remove_liquidity(2001, 1000, 4000, 2000).is_err());
}

#[test]
fn test_remove_liquidity_zero_output() {
    assert!(calculate_remove_liquidity(1, 10, 1000, 100).is_err());
}

#[test]
fn test_remove_liquidity_max_amounts() {
    let result = calculate_remove_liquidity(u64::MAX, u64::MAX, u64::MAX, u64::MAX).unwrap();

    assert_eq!(result.amount_a, u64::MAX);
    assert_eq!(result.amount_b, u64::MAX);
}
