use anchor_lang::prelude::*;

#[error_code]
pub enum AmmError {
    #[msg("Token mints must be different")]
    IdenticalMints,

    #[msg("Token mints must be in canonical order")]
    InvalidMintOrder,
}
