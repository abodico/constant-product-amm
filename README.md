# Constant Product AMM

An educational decentralized Automated Market Maker (AMM) built on Solana using Rust, Anchor, and the SPL Token Program.

The protocol implements the constant product pricing model (`x * y = k`), allowing users to provide liquidity, withdraw liquidity, and swap tokens without a centralized intermediary.

## Features

- Permissionless pool creation.
- Deterministic pool and vault addresses using PDAs.
- Initial and proportional liquidity provision.
- LP token minting and burning.
- Bidirectional token swaps.
- Fixed 0.3% swap fee retained within the pool.
- Slippage protection.
- Account ownership and authority validation.
- Checked arithmetic and conservative rounding.

## Tech Stack

- Rust
- Solana
- Anchor Framework
- SPL Token Program
- TypeScript
- Mocha & Chai

## Protocol Architecture

Each pool contains:

| Account        | Purpose                                         |
| -------------- | ----------------------------------------------- |
| Pool           | Stores pool configuration and account addresses |
| Pool Authority | PDA controlling vaults and LP mint              |
| Vault A        | Holds Token A reserves                          |
| Vault B        | Holds Token B reserves                          |
| LP Mint        | Represents liquidity provider ownership         |

Token reserves and LP supply are read directly from SPL Token accounts rather than duplicated in program state.

## Instructions

### initialize_pool

Creates a pool for a canonically ordered token pair, including its vaults, authority PDA, and LP mint.

### add_liquidity

Deposits tokens into the pool and issues LP tokens.

Initial liquidity is calculated using the integer square root of the deposited token amounts' product. Subsequent deposits are proportional to existing reserves.

### remove_liquidity

Burns LP tokens and returns a proportional share of both token reserves.

### swap

Exchanges tokens using the constant product pricing model.

The swap fee remains in the pool, benefiting liquidity providers. Minimum output validation protects users against unacceptable execution prices.

## Security Measures

- Canonical token pair ordering.
- PDA seed and bump validation.
- Token mint and authority constraints.
- Explicit account address validation.
- Signed CPIs for vault withdrawals and LP minting.
- Checked arithmetic using u128 intermediates.
- Safe integer conversions.
- Slippage validation.
- Post-swap constant product invariant verification.
- Rejection of swaps when LP supply is zero.

## Testing

The test suite covers:

- Pool initialization and account validation.
- Initial and subsequent liquidity provision.
- Partial and complete liquidity withdrawals.
- Bidirectional swaps.
- Fee calculations and rounding behavior.
- Insufficient token balances.
- Invalid amounts and pool states.
- Slippage protection.
- Invalid vault addresses.
- Unauthorized token accounts.
- Balance preservation after rejected operations.
- 30 passing Rust unit tests.
- 31 passing integration tests.
- 61 passing tests in total.

## Running Locally

Build the program:

```bash
anchor build
```

Run Rust unit tests:

```bash
cargo test -p constant-product-amm
```

Start a local validator:

```bash
solana-test-validator
```

Deploy the program and run integration tests:

```bash
anchor test --skip-local-validator
```

Run integration tests against an already deployed, up-to-date program:

```bash
anchor test --skip-local-validator --skip-build --skip-deploy
```

## Known Limitations

- Direct token donations before initial liquidity provision can permanently block pool initialization of liquidity.
- Direct burning of all outstanding LP tokens can leave reserves permanently locked.
- Minimum locked liquidity is not implemented.
- External token mint authorities can inflate token supply and negatively affect liquidity providers.
- External freeze authorities can freeze vault accounts and prevent protocol operations.
- Pool spot prices are susceptible to manipulation and should not be used as trusted price oracles.
- Slippage protection does not eliminate MEV or sandwich attack risks.
- Only the legacy SPL Token Program is supported.
- No external oracle integration or dynamic fee mechanism.

## Disclaimer

This project is intended for educational and portfolio purposes.

The protocol has not undergone a professional security audit and is not suitable for production deployment or handling real funds.