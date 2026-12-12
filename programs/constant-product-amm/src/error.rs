use anchor_lang::prelude::*;

#[error_code]
pub enum AmmError {
    #[msg("Token mints must be different")]
    IdenticalMints,

    #[msg("Token mints must be in canonical order")]
    InvalidMintOrder,

    #[msg("Amount must be greater than zero")]
    InvalidAmount,

    #[msg("Arithmetic overflow")]
    MathOverflow,

    #[msg("Invalid pool reserves or LP supply")]
    InvalidPoolState,

    #[msg("Insufficient liquidity minted")]
    InsufficientLiquidityMinted,

    #[msg("Slippage tolerance exceeded")]
    SlippageExceeded,

    #[msg("Invalid swap fee")]
    InvalidFee,

    #[msg("Constant product invariant violated")]
    InvariantViolation,
}
