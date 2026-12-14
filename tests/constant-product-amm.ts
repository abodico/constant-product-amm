import * as anchor from "@anchor-lang/core"
import { AnchorError, Program } from "@anchor-lang/core"
import { expect } from "chai"

import { ConstantProductAmm } from "../target/types/constant_product_amm"
import {
    createMint,
    createAccount,
    getMint,
    getAccount,
    TOKEN_PROGRAM_ID,
    transfer,
    getOrCreateAssociatedTokenAccount,
    mintTo,
} from "@solana/spl-token"
import {
    PublicKey,
    SystemProgram,
    SendTransactionError,
    Keypair,
} from "@solana/web3.js"

const POOL_SEED = Buffer.from("pool")
const AUTHORITY_SEED = Buffer.from("authority")
const VAULT_SEED = Buffer.from("vault")
const LP_MINT_SEED = Buffer.from("lp-mint")

describe("Constant Product AMM", () => {
    const provider = anchor.AnchorProvider.env()

    anchor.setProvider(provider)

    const program = anchor.workspace
        .ConstantProductAmm as Program<ConstantProductAmm>

    const creator = provider.wallet.publicKey

    const payer = (provider.wallet as anchor.Wallet).payer
    const connection = provider.connection

    async function createTestMint(decimals: number) {
        return await createMint(connection, payer, creator, null, decimals)
    }

    async function createTokenPair() {
        const mint1 = await createTestMint(6)
        const mint2 = await createTestMint(9)

        if (Buffer.compare(mint1.toBuffer(), mint2.toBuffer()) < 0) {
            return {
                mintA: mint1,
                mintB: mint2,
            }
        }

        return {
            mintA: mint2,
            mintB: mint1,
        }
    }

    function derivePoolPdas(mintA: PublicKey, mintB: PublicKey) {
        const [pool, poolBump] = PublicKey.findProgramAddressSync(
            [POOL_SEED, mintA.toBuffer(), mintB.toBuffer()],
            program.programId,
        )

        const [poolAuthority, authorityBump] = PublicKey.findProgramAddressSync(
            [AUTHORITY_SEED, pool.toBuffer()],
            program.programId,
        )

        const [vaultA] = PublicKey.findProgramAddressSync(
            [VAULT_SEED, pool.toBuffer(), mintA.toBuffer()],
            program.programId,
        )

        const [vaultB] = PublicKey.findProgramAddressSync(
            [VAULT_SEED, pool.toBuffer(), mintB.toBuffer()],
            program.programId,
        )

        const [lpMint] = PublicKey.findProgramAddressSync(
            [LP_MINT_SEED, pool.toBuffer()],
            program.programId,
        )

        return {
            pool,
            poolBump,
            poolAuthority,
            authorityBump,
            vaultA,
            vaultB,
            lpMint,
        }
    }

    async function createFundedTokenAccount(mint: PublicKey, amount: bigint) {
        const tokenAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            mint,
            creator,
        )

        await mintTo(
            connection,
            payer,
            mint,
            tokenAccount.address,
            payer,
            amount,
        )

        return tokenAccount.address
    }

    async function initializeTestPool() {
        const { mintA, mintB } = await createTokenPair()
        const pdas = derivePoolPdas(mintA, mintB)

        await program.methods
            .initializePool()
            .accountsStrict({
                creator,
                mintA,
                mintB,
                pool: pdas.pool,
                poolAuthority: pdas.poolAuthority,
                vaultA: pdas.vaultA,
                vaultB: pdas.vaultB,
                lpMint: pdas.lpMint,
                systemProgram: SystemProgram.programId,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        return {
            mintA,
            mintB,
            ...pdas,
        }
    }

    it("should initialize the test environment", async () => {
        const balance = await provider.connection.getBalance(creator)

        expect(balance).to.be.greaterThan(0)

        const programAccount = await provider.connection.getAccountInfo(
            program.programId,
        )

        expect(programAccount).to.not.be.null
        expect(programAccount?.executable).to.equal(true)
    })

    it("should create a valid test mint", async () => {
        const mintAddress = await createTestMint(6) // returns the mint's public key

        const mint = await getMint(connection, mintAddress)

        const account = await connection.getAccountInfo(mintAddress)

        expect(account?.owner.equals(TOKEN_PROGRAM_ID)).to.be.true

        expect(mint.decimals).to.equal(6)
        expect(mint.supply).to.equal(0n)
        expect(mint.isInitialized).to.be.true
        expect(mint.mintAuthority?.equals(creator)).to.be.true
        expect(mint.freezeAuthority).to.be.null
    })

    it("should create a canonically ordered token pair", async () => {
        const { mintA, mintB } = await createTokenPair()

        expect(mintA.equals(mintB)).to.be.false

        expect(Buffer.compare(mintA.toBuffer(), mintB.toBuffer())).to.equal(-1)
    })

    it("should derive deterministic pool PDAs", async () => {
        const { mintA, mintB } = await createTokenPair()

        const pdas = derivePoolPdas(mintA, mintB)

        const samePdas = derivePoolPdas(mintA, mintB)

        expect(pdas.vaultA.equals(pdas.vaultB)).to.be.false

        expect(pdas.pool.equals(samePdas.pool)).to.be.true

        expect(pdas.poolAuthority.equals(samePdas.poolAuthority)).to.be.true

        expect(pdas.vaultA.equals(samePdas.vaultA)).to.be.true

        expect(pdas.vaultB.equals(samePdas.vaultB)).to.be.true

        expect(pdas.lpMint.equals(samePdas.lpMint)).to.be.true

        const poolAccount = await connection.getAccountInfo(pdas.pool)

        expect(poolAccount).to.be.null
    })

    it("should initialize a new pool", async () => {
        const { mintA, mintB } = await createTokenPair()

        const pdas = derivePoolPdas(mintA, mintB)

        const signature = await program.methods
            .initializePool()
            .accountsStrict({
                creator,
                mintA,
                mintB,
                pool: pdas.pool,
                poolAuthority: pdas.poolAuthority,
                lpMint: pdas.lpMint,
                vaultA: pdas.vaultA,
                vaultB: pdas.vaultB,
                systemProgram: SystemProgram.programId,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        const vaultA = await getAccount(connection, pdas.vaultA)

        const vaultB = await getAccount(connection, pdas.vaultB)

        const poolAccount = await connection.getAccountInfo(pdas.pool)

        expect(signature).to.be.a("string")
        expect(poolAccount).to.not.be.null
        expect(poolAccount?.owner.equals(program.programId)).to.be.true

        const poolState = await program.account.pool.fetch(pdas.pool)

        expect(poolState.mintA.equals(mintA)).to.be.true
        expect(poolState.mintB.equals(mintB)).to.be.true

        expect(poolState.vaultA.equals(pdas.vaultA)).to.be.true
        expect(poolState.vaultB.equals(pdas.vaultB)).to.be.true

        expect(poolState.lpMint.equals(pdas.lpMint)).to.be.true

        expect(poolState.feeBps).to.equal(30)

        expect(poolState.bump).to.equal(pdas.poolBump)

        expect(poolState.authorityBump).to.equal(pdas.authorityBump)

        expect(vaultA.mint.equals(mintA)).to.be.true

        expect(vaultA.owner.equals(pdas.poolAuthority)).to.be.true

        expect(vaultA.amount).to.equal(0n)

        expect(vaultA.isInitialized).to.be.true

        expect(vaultA.isFrozen).to.be.false

        expect(vaultB.mint.equals(mintB)).to.be.true

        expect(vaultB.owner.equals(pdas.poolAuthority)).to.be.true

        expect(vaultB.amount).to.equal(0n)

        expect(vaultB.isInitialized).to.be.true

        expect(vaultB.isFrozen).to.be.false

        const lpMint = await getMint(connection, pdas.lpMint)

        expect(lpMint.decimals).to.equal(9)

        expect(lpMint.supply).to.equal(0n)

        expect(lpMint.mintAuthority?.equals(pdas.poolAuthority)).to.be.true

        expect(lpMint.freezeAuthority).to.be.null

        expect(lpMint.isInitialized).to.be.true
    })

    it("should reject identical token mints", async () => {
        // Arrange
        const mint = await createTestMint(6)

        const pdas = derivePoolPdas(mint, mint)
        expect(pdas.vaultA.equals(pdas.vaultB)).to.be.true

        let failed = false

        // Act
        try {
            await program.methods
                .initializePool()
                .accountsStrict({
                    creator,
                    mintA: mint,
                    mintB: mint,
                    lpMint: pdas.lpMint,
                    pool: pdas.pool,
                    poolAuthority: pdas.poolAuthority,
                    vaultA: pdas.vaultA,
                    vaultB: pdas.vaultB,
                    systemProgram: SystemProgram.programId,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()
        } catch (error: unknown) {
            failed = true

            if (error instanceof AnchorError) {
                expect(error.error.errorCode.code).to.equal("IdenticalMints")
            } else if (error instanceof SendTransactionError) {
                const logs = error.logs ?? (await error.getLogs(connection))

                expect(logs).to.include(
                    `Program ${SystemProgram.programId.toBase58()} failed: invalid instruction data`,
                )
            } else {
                throw error
            }
        }

        // Assert
        expect(failed).to.equal(true)
        const poolAccount = await connection.getAccountInfo(pdas.pool)

        const accounts = await connection.getMultipleAccountsInfo([
            pdas.pool,
            pdas.vaultA,
            pdas.vaultB,
            pdas.lpMint,
        ])

        for (const account of accounts) {
            expect(account).to.be.null
        }
    })

    it("should reject invalid mint ordering", async () => {
        const { mintA, mintB } = await createTokenPair()

        const pdas = derivePoolPdas(mintB, mintA)

        let failed = false
        try {
            await program.methods
                .initializePool()
                .accountsStrict({
                    creator,
                    lpMint: pdas.lpMint,
                    mintA: mintB,
                    mintB: mintA,
                    pool: pdas.pool,
                    poolAuthority: pdas.poolAuthority,
                    systemProgram: SystemProgram.programId,
                    tokenProgram: TOKEN_PROGRAM_ID,
                    vaultA: pdas.vaultA,
                    vaultB: pdas.vaultB,
                })
                .rpc()
        } catch (error: unknown) {
            failed = true

            if (error instanceof AnchorError) {
                expect(error.error.errorCode.code).to.equal("InvalidMintOrder")
            } else {
                throw error
            }
        }

        expect(failed).to.be.true

        const accounts = await connection.getMultipleAccountsInfo([
            pdas.pool,
            pdas.vaultA,
            pdas.vaultB,
            pdas.lpMint,
        ])

        for (const account of accounts) {
            expect(account).to.be.null
        }
    })

    it("should reject duplicate pool initialization", async () => {
        const { mintA, mintB } = await createTokenPair()

        const pdas = derivePoolPdas(mintA, mintB)

        const accounts = {
            creator,
            mintA,
            mintB,
            pool: pdas.pool,
            poolAuthority: pdas.poolAuthority,
            vaultA: pdas.vaultA,
            vaultB: pdas.vaultB,
            lpMint: pdas.lpMint,
            systemProgram: SystemProgram.programId,
            tokenProgram: TOKEN_PROGRAM_ID,
        }

        await program.methods.initializePool().accountsStrict(accounts).rpc()

        const poolBefore = await program.account.pool.fetch(pdas.pool)

        let failed = false

        try {
            await program.methods
                .initializePool()
                .accountsStrict(accounts)
                .rpc()
        } catch (error: unknown) {
            if (error instanceof SendTransactionError) {
                const logs = error.logs ?? (await error.getLogs(connection))

                expect(logs).to.include(
                    `Program ${SystemProgram.programId.toBase58()} failed: invalid instruction data`,
                )

                failed = true
            } else {
                throw error
            }
        }

        expect(failed).to.be.true

        const poolAfter = await program.account.pool.fetch(pdas.pool)

        expect(poolAfter).to.deep.equal(poolBefore)
    })

    it("should reject invalid vault PDA", async () => {
        // Arrange
        const { mintA, mintB } = await createTokenPair()

        const pdas = derivePoolPdas(mintA, mintB)

        const invalidVaultA = Keypair.generate().publicKey

        expect(invalidVaultA.equals(pdas.vaultA)).to.be.false

        let failed = false

        // Act
        try {
            await program.methods
                .initializePool()
                .accountsStrict({
                    creator,
                    mintA,
                    mintB,
                    pool: pdas.pool,
                    poolAuthority: pdas.poolAuthority,
                    vaultA: invalidVaultA,
                    vaultB: pdas.vaultB,
                    lpMint: pdas.lpMint,
                    systemProgram: SystemProgram.programId,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()
        } catch (error: unknown) {
            if (error instanceof AnchorError) {
                expect(error.error.errorCode.code).to.equal("ConstraintSeeds")

                expect(error.error.origin).to.equal("vault_a")

                failed = true
            } else {
                throw error
            }
        }

        // Assert
        expect(failed).to.be.true

        const accounts = await connection.getMultipleAccountsInfo([
            pdas.pool,
            pdas.vaultA,
            pdas.vaultB,
            pdas.lpMint,
            invalidVaultA,
        ])

        for (const account of accounts) {
            expect(account).to.be.null
        }
    })

    it("should add initial liquidity", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 2000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(100),
                new anchor.BN(400),
                new anchor.BN(200),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(100n)
        expect(vaultB.amount).to.equal(400n)

        expect(tokenA.amount).to.equal(900n)
        expect(tokenB.amount).to.equal(1600n)

        expect(lpAccount.amount).to.equal(200n)
        expect(lpMint.supply).to.equal(200n)
    })

    it("should add subsequent liquidity", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)
        const userTokenB = await createFundedTokenAccount(pool.mintB, 2000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        const accounts = {
            user: creator,
            pool: pool.pool,
            poolAuthority: pool.poolAuthority,
            mintA: pool.mintA,
            mintB: pool.mintB,
            vaultA: pool.vaultA,
            vaultB: pool.vaultB,
            lpMint: pool.lpMint,
            userTokenA,
            userTokenB,
            userLpAccount: userLpAccount.address,
            tokenProgram: TOKEN_PROGRAM_ID,
        }

        expect((await getAccount(connection, pool.vaultA)).amount).to.equal(0n)

        expect((await getAccount(connection, pool.vaultB)).amount).to.equal(0n)

        // Initial liquidity
        await program.methods
            .addLiquidity(
                new anchor.BN(100),
                new anchor.BN(400),
                new anchor.BN(200),
            )
            .accountsStrict(accounts)
            .rpc()

        expect((await getAccount(connection, pool.vaultA)).amount).to.equal(
            100n,
        )

        expect((await getAccount(connection, pool.vaultB)).amount).to.equal(
            400n,
        )

        expect((await getMint(connection, pool.lpMint)).supply).to.equal(200n)

        // Subsequent liquidity
        try {
            await program.methods
                .addLiquidity(
                    new anchor.BN(50),
                    new anchor.BN(300),
                    new anchor.BN(100),
                )
                .accountsStrict(accounts)
                .rpc()
        } catch (error) {
            if (error instanceof AnchorError) {
                console.log(error.logs.join("\n"))
            }

            throw error
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        // Pool reserves
        expect(vaultA.amount).to.equal(150n)
        expect(vaultB.amount).to.equal(600n)

        // User balances
        expect(tokenA.amount).to.equal(850n)
        expect(tokenB.amount).to.equal(1400n)

        // LP balance and supply
        expect(lpAccount.amount).to.equal(300n)
        expect(lpMint.supply).to.equal(300n)

        expect(vaultB.amount).to.equal(vaultA.amount * 4n)
    })

    it("should reject liquidity below minimum LP amount", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 2000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        try {
            await program.methods
                .addLiquidity(
                    new anchor.BN(100),
                    new anchor.BN(400),
                    new anchor.BN(201),
                )
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: pool.vaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    userLpAccount: userLpAccount.address,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected SlippageExceeded")
        } catch (error) {
            expect(error).to.be.instanceOf(AnchorError)

            expect((error as AnchorError).error.errorCode.code).to.equal(
                "SlippageExceeded",
            )
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(0n)
        expect(vaultB.amount).to.equal(0n)

        expect(tokenA.amount).to.equal(1000n)
        expect(tokenB.amount).to.equal(2000n)

        expect(lpAccount.amount).to.equal(0n)
        expect(lpMint.supply).to.equal(0n)
    })

    it("should reject liquidity with zero amount", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 2000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        const accounts = {
            user: creator,
            pool: pool.pool,
            poolAuthority: pool.poolAuthority,
            mintA: pool.mintA,
            mintB: pool.mintB,
            vaultA: pool.vaultA,
            vaultB: pool.vaultB,
            lpMint: pool.lpMint,
            userTokenA,
            userTokenB,
            userLpAccount: userLpAccount.address,
            tokenProgram: TOKEN_PROGRAM_ID,
        }

        const cases = [
            [0, 400],
            [100, 0],
            [0, 0],
        ]

        for (const [amountA, amountB] of cases) {
            try {
                await program.methods
                    .addLiquidity(
                        new anchor.BN(amountA),
                        new anchor.BN(amountB),
                        new anchor.BN(0),
                    )
                    .accountsStrict(accounts)
                    .rpc()

                expect.fail("Expected InvalidAmount")
            } catch (error) {
                expect(error).to.be.instanceOf(AnchorError)

                expect((error as AnchorError).error.errorCode.code).to.equal(
                    "InvalidAmount",
                )
            }
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(0n)
        expect(vaultB.amount).to.equal(0n)

        expect(tokenA.amount).to.equal(1000n)
        expect(tokenB.amount).to.equal(2000n)

        expect(lpAccount.amount).to.equal(0n)
        expect(lpMint.supply).to.equal(0n)
    })

    it("should reject liquidity with insufficient funds", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 200n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        try {
            await program.methods
                .addLiquidity(
                    new anchor.BN(100),
                    new anchor.BN(400),
                    new anchor.BN(200),
                )
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: pool.vaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    userLpAccount: userLpAccount.address,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected insufficient funds")
        } catch (error) {
            expect(error).to.be.instanceOf(SendTransactionError)

            const logs = await (error as SendTransactionError).getLogs(
                connection,
            )

            expect(logs).to.include("Program log: Error: insufficient funds")
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(0n)
        expect(vaultB.amount).to.equal(0n)

        expect(tokenA.amount).to.equal(1000n)
        expect(tokenB.amount).to.equal(200n)

        expect(lpAccount.amount).to.equal(0n)
        expect(lpMint.supply).to.equal(0n)
    })

    it("should reject an invalid vault account", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 2000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        const fakeVaultA = await createAccount(
            connection,
            payer,
            pool.mintA,
            pool.poolAuthority,
            Keypair.generate(),
        )

        expect(fakeVaultA.equals(pool.vaultA)).to.be.false

        try {
            await program.methods
                .addLiquidity(
                    new anchor.BN(100),
                    new anchor.BN(400),
                    new anchor.BN(200),
                )
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: fakeVaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    userLpAccount: userLpAccount.address,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected ConstraintSeeds")
        } catch (error) {
            expect(error).to.be.instanceOf(AnchorError)

            expect((error as AnchorError).error.errorCode.code).to.equal(
                "ConstraintSeeds",
            )

            expect((error as AnchorError).error.origin).to.equal("vault_a")
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)
        const fakeVault = await getAccount(connection, fakeVaultA)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(0n)
        expect(vaultB.amount).to.equal(0n)
        expect(fakeVault.amount).to.equal(0n)

        expect(tokenA.amount).to.equal(1000n)
        expect(tokenB.amount).to.equal(2000n)

        expect(lpAccount.amount).to.equal(0n)
        expect(lpMint.supply).to.equal(0n)
    })

    it("should reject an unauthorized LP token account", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 2000n)

        const bob = Keypair.generate()

        const bobLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            bob.publicKey,
        )

        expect(bobLpAccount.owner.equals(bob.publicKey)).to.be.true

        try {
            await program.methods
                .addLiquidity(
                    new anchor.BN(100),
                    new anchor.BN(400),
                    new anchor.BN(200),
                )
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: pool.vaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    userLpAccount: bobLpAccount.address,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected ConstraintTokenOwner")
        } catch (error) {
            expect(error).to.be.instanceOf(AnchorError)

            expect((error as AnchorError).error.errorCode.code).to.equal(
                "ConstraintTokenOwner",
            )

            expect((error as AnchorError).error.origin).to.equal(
                "user_lp_account",
            )
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const bobLp = await getAccount(connection, bobLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(0n)
        expect(vaultB.amount).to.equal(0n)

        expect(tokenA.amount).to.equal(1000n)
        expect(tokenB.amount).to.equal(2000n)

        expect(bobLp.amount).to.equal(0n)
        expect(lpMint.supply).to.equal(0n)
    })

    it("should remove partial liquidity", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 2000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(100),
                new anchor.BN(400),
                new anchor.BN(200),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        await program.methods
            .removeLiquidity(
                new anchor.BN(50),
                new anchor.BN(25),
                new anchor.BN(100),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(75n)
        expect(vaultB.amount).to.equal(300n)

        expect(tokenA.amount).to.equal(925n)
        expect(tokenB.amount).to.equal(1700n)

        expect(lpAccount.amount).to.equal(150n)
        expect(lpMint.supply).to.equal(150n)

        expect(vaultB.amount).to.equal(vaultA.amount * 4n)
    })

    it("should remove full liquidity", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 2000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(100),
                new anchor.BN(400),
                new anchor.BN(200),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        await program.methods
            .removeLiquidity(
                new anchor.BN(200),
                new anchor.BN(100),
                new anchor.BN(400),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(0n)
        expect(vaultB.amount).to.equal(0n)

        expect(tokenA.amount).to.equal(1000n)
        expect(tokenB.amount).to.equal(2000n)

        expect(lpAccount.amount).to.equal(0n)
        expect(lpMint.supply).to.equal(0n)
    })

    it("should reject withdrawal below minimum amounts", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 2000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(100),
                new anchor.BN(400),
                new anchor.BN(200),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        try {
            await program.methods
                .removeLiquidity(
                    new anchor.BN(50),
                    new anchor.BN(26),
                    new anchor.BN(100),
                )
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: pool.vaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    userLpAccount: userLpAccount.address,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected SlippageExceeded")
        } catch (error) {
            expect(error).to.be.instanceOf(AnchorError)

            expect((error as AnchorError).error.errorCode.code).to.equal(
                "SlippageExceeded",
            )
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(100n)
        expect(vaultB.amount).to.equal(400n)

        expect(tokenA.amount).to.equal(900n)
        expect(tokenB.amount).to.equal(1600n)

        expect(lpAccount.amount).to.equal(200n)
        expect(lpMint.supply).to.equal(200n)
    })

    it("should reject withdrawal with insufficient LP balance", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 2000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(100),
                new anchor.BN(400),
                new anchor.BN(200),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        const bob = Keypair.generate()

        const bobLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            bob.publicKey,
        )

        await transfer(
            connection,
            payer,
            userLpAccount.address,
            bobLpAccount.address,
            payer,
            150n,
        )

        try {
            await program.methods
                .removeLiquidity(
                    new anchor.BN(100),
                    new anchor.BN(0),
                    new anchor.BN(0),
                )
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: pool.vaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    userLpAccount: userLpAccount.address,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected insufficient funds")
        } catch (error) {
            expect(error).to.be.instanceOf(SendTransactionError)

            const logs = await (error as SendTransactionError).getLogs(
                connection,
            )

            expect(logs).to.include("Program log: Error: insufficient funds")
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const bobLp = await getAccount(connection, bobLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(100n)
        expect(vaultB.amount).to.equal(400n)

        expect(tokenA.amount).to.equal(900n)
        expect(tokenB.amount).to.equal(1600n)

        expect(lpAccount.amount).to.equal(50n)
        expect(bobLp.amount).to.equal(150n)

        expect(lpMint.supply).to.equal(200n)

        expect(vaultB.amount).to.equal(vaultA.amount * 4n)
    })

    it("should reject invalid withdrawal amounts", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 2000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(100),
                new anchor.BN(400),
                new anchor.BN(200),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        for (const amount of [0, 201]) {
            try {
                await program.methods
                    .removeLiquidity(
                        new anchor.BN(amount),
                        new anchor.BN(0),
                        new anchor.BN(0),
                    )
                    .accountsStrict({
                        user: creator,
                        pool: pool.pool,
                        poolAuthority: pool.poolAuthority,
                        mintA: pool.mintA,
                        mintB: pool.mintB,
                        vaultA: pool.vaultA,
                        vaultB: pool.vaultB,
                        lpMint: pool.lpMint,
                        userTokenA,
                        userTokenB,
                        userLpAccount: userLpAccount.address,
                        tokenProgram: TOKEN_PROGRAM_ID,
                    })
                    .rpc()

                expect.fail("Expected InvalidAmount")
            } catch (error) {
                expect(error).to.be.instanceOf(AnchorError)

                expect((error as AnchorError).error.errorCode.code).to.equal(
                    "InvalidAmount",
                )
            }
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(100n)
        expect(vaultB.amount).to.equal(400n)

        expect(tokenA.amount).to.equal(900n)
        expect(tokenB.amount).to.equal(1600n)

        expect(lpAccount.amount).to.equal(200n)
        expect(lpMint.supply).to.equal(200n)
    })

    it("should reject withdrawal using another user's LP account", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 1000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 2000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(100),
                new anchor.BN(400),
                new anchor.BN(200),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        const bob = Keypair.generate()

        const bobLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            bob.publicKey,
        )

        await transfer(
            connection,
            payer,
            userLpAccount.address,
            bobLpAccount.address,
            payer,
            150n,
        )

        try {
            await program.methods
                .removeLiquidity(
                    new anchor.BN(100),
                    new anchor.BN(0),
                    new anchor.BN(0),
                )
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: pool.vaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    userLpAccount: bobLpAccount.address,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected ConstraintTokenOwner")
        } catch (error) {
            expect(error).to.be.instanceOf(AnchorError)

            const anchorError = error as AnchorError

            expect(anchorError.error.errorCode.code).to.equal(
                "ConstraintTokenOwner",
            )

            expect(anchorError.error.origin).to.equal("user_lp_account")
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const bobLp = await getAccount(connection, bobLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(100n)
        expect(vaultB.amount).to.equal(400n)

        expect(tokenA.amount).to.equal(900n)
        expect(tokenB.amount).to.equal(1600n)

        expect(lpAccount.amount).to.equal(50n)
        expect(bobLp.amount).to.equal(150n)

        expect(lpMint.supply).to.equal(200n)

        expect(vaultB.amount).to.equal(vaultA.amount * 4n)
    })

    it("should swap token A for token B", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 20000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 30000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(10000),
                new anchor.BN(20000),
                new anchor.BN(14142),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        await program.methods
            .swap(new anchor.BN(1000), new anchor.BN(1813), true)
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(11000n)
        expect(vaultB.amount).to.equal(18187n)

        expect(tokenA.amount).to.equal(9000n)
        expect(tokenB.amount).to.equal(11813n)

        expect(lpAccount.amount).to.equal(14142n)
        expect(lpMint.supply).to.equal(14142n)

        const kBefore = 10000n * 20000n
        const kAfter = vaultA.amount * vaultB.amount

        expect(kAfter >= kBefore).to.equal(true)
    })

    it("should swap token B for token A", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 20000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 30000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(10000),
                new anchor.BN(20000),
                new anchor.BN(14142),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        await program.methods
            .swap(new anchor.BN(1000), new anchor.BN(474), false)
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(9526n)
        expect(vaultB.amount).to.equal(21000n)

        expect(tokenA.amount).to.equal(10474n)
        expect(tokenB.amount).to.equal(9000n)

        expect(lpAccount.amount).to.equal(14142n)
        expect(lpMint.supply).to.equal(14142n)

        const kBefore = 10000n * 20000n
        const kAfter = vaultA.amount * vaultB.amount

        expect(kAfter >= kBefore).to.equal(true)
    })

    it("should reject swap with insufficient input balance", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 20000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 30000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(10000),
                new anchor.BN(20000),
                new anchor.BN(14142),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        try {
            await program.methods
                .swap(new anchor.BN(1000), new anchor.BN(1814), true)
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: pool.vaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected SlippageExceeded")
        } catch (error) {
            expect(error).to.be.instanceOf(AnchorError)

            expect((error as AnchorError).error.errorCode.code).to.equal(
                "SlippageExceeded",
            )
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(10000n)
        expect(vaultB.amount).to.equal(20000n)

        expect(tokenA.amount).to.equal(10000n)
        expect(tokenB.amount).to.equal(10000n)

        expect(lpAccount.amount).to.equal(14142n)
        expect(lpMint.supply).to.equal(14142n)

        expect(vaultA.amount * vaultB.amount).to.equal(200000000n)
    })

    it("should reject swap below minimum output amount", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 20000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 30000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(10000),
                new anchor.BN(20000),
                new anchor.BN(14142),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        try {
            await program.methods
                .swap(new anchor.BN(1000), new anchor.BN(1814), true)
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: pool.vaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected SlippageExceeded")
        } catch (error) {
            expect(error).to.be.instanceOf(AnchorError)

            expect((error as AnchorError).error.errorCode.code).to.equal(
                "SlippageExceeded",
            )
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(10000n)
        expect(vaultB.amount).to.equal(20000n)

        expect(tokenA.amount).to.equal(10000n)
        expect(tokenB.amount).to.equal(10000n)

        expect(lpAccount.amount).to.equal(14142n)
        expect(lpMint.supply).to.equal(14142n)

        expect(vaultA.amount * vaultB.amount).to.equal(200000000n)
    })

    it("should reject swap with zero input amount", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 20000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 30000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(10000),
                new anchor.BN(20000),
                new anchor.BN(14142),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        try {
            await program.methods
                .swap(new anchor.BN(0), new anchor.BN(0), true)
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: pool.vaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected InvalidAmount")
        } catch (error) {
            expect(error).to.be.instanceOf(AnchorError)

            expect((error as AnchorError).error.errorCode.code).to.equal(
                "InvalidAmount",
            )
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(10000n)
        expect(vaultB.amount).to.equal(20000n)

        expect(tokenA.amount).to.equal(10000n)
        expect(tokenB.amount).to.equal(10000n)

        expect(lpAccount.amount).to.equal(14142n)
        expect(lpMint.supply).to.equal(14142n)

        expect(vaultA.amount * vaultB.amount).to.equal(200000000n)
    })

    it("should reject swap on an empty pool", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 20000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 30000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        try {
            await program.methods
                .swap(new anchor.BN(1000), new anchor.BN(0), true)
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: pool.vaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected InvalidPoolState")
        } catch (error) {
            expect(error).to.be.instanceOf(AnchorError)

            expect((error as AnchorError).error.errorCode.code).to.equal(
                "InvalidPoolState",
            )
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(0n)
        expect(vaultB.amount).to.equal(0n)

        expect(tokenA.amount).to.equal(20000n)
        expect(tokenB.amount).to.equal(30000n)

        expect(lpAccount.amount).to.equal(0n)
        expect(lpMint.supply).to.equal(0n)
    })

    it("should reject swap with an invalid vault account", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 20000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 30000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(10000),
                new anchor.BN(20000),
                new anchor.BN(14142),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        const fakeVaultA = await createAccount(
            connection,
            payer,
            pool.mintA,
            pool.poolAuthority,
            Keypair.generate(),
        )

        try {
            await program.methods
                .swap(new anchor.BN(1000), new anchor.BN(0), true)
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: fakeVaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected ConstraintSeeds")
        } catch (error) {
            expect(error).to.be.instanceOf(AnchorError)

            const anchorError = error as AnchorError

            expect(anchorError.error.errorCode.code).to.equal("ConstraintSeeds")

            expect(anchorError.error.origin).to.equal("vault_a")
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        const fakeVault = await getAccount(connection, fakeVaultA)

        expect(fakeVault.amount).to.equal(0n)

        expect(vaultA.amount).to.equal(10000n)
        expect(vaultB.amount).to.equal(20000n)

        expect(tokenA.amount).to.equal(10000n)
        expect(tokenB.amount).to.equal(10000n)

        expect(lpAccount.amount).to.equal(14142n)
        expect(lpMint.supply).to.equal(14142n)

        expect(vaultA.amount * vaultB.amount).to.equal(200000000n)
    })

    it("should reject swap using another user's token account", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 20000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 30000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await program.methods
            .addLiquidity(
                new anchor.BN(10000),
                new anchor.BN(20000),
                new anchor.BN(14142),
            )
            .accountsStrict({
                user: creator,
                pool: pool.pool,
                poolAuthority: pool.poolAuthority,
                mintA: pool.mintA,
                mintB: pool.mintB,
                vaultA: pool.vaultA,
                vaultB: pool.vaultB,
                lpMint: pool.lpMint,
                userTokenA,
                userTokenB,
                userLpAccount: userLpAccount.address,
                tokenProgram: TOKEN_PROGRAM_ID,
            })
            .rpc()

        const bob = Keypair.generate()

        const bobTokenA = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.mintA,
            bob.publicKey,
        )

        await mintTo(
            connection,
            payer,
            pool.mintA,
            bobTokenA.address,
            payer,
            5000n,
        )

        try {
            await program.methods
                .swap(new anchor.BN(1000), new anchor.BN(0), true)
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: pool.vaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA: bobTokenA.address,
                    userTokenB,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected ConstraintTokenOwner")
        } catch (error) {
            expect(error).to.be.instanceOf(AnchorError)

            const anchorError = error as AnchorError

            expect(anchorError.error.errorCode.code).to.equal(
                "ConstraintTokenOwner",
            )

            expect(anchorError.error.origin).to.equal("user_token_a")
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(10000n)
        expect(vaultB.amount).to.equal(20000n)

        expect(tokenA.amount).to.equal(10000n)
        expect(tokenB.amount).to.equal(10000n)

        expect(lpAccount.amount).to.equal(14142n)
        expect(lpMint.supply).to.equal(14142n)

        expect(vaultA.amount * vaultB.amount).to.equal(200000000n)

        const bobAccount = await getAccount(connection, bobTokenA.address)

        expect(bobAccount.amount).to.equal(5000n)
    })

    it("should reject swap on a funded pool with zero LP supply", async () => {
        const pool = await initializeTestPool()

        const userTokenA = await createFundedTokenAccount(pool.mintA, 20000n)

        const userTokenB = await createFundedTokenAccount(pool.mintB, 30000n)

        const userLpAccount = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            pool.lpMint,
            creator,
        )

        await transfer(
            connection,
            payer,
            userTokenA,
            pool.vaultA,
            payer,
            10000n,
        )

        await transfer(
            connection,
            payer,
            userTokenB,
            pool.vaultB,
            payer,
            20000n,
        )

        try {
            await program.methods
                .swap(new anchor.BN(1000), new anchor.BN(0), true)
                .accountsStrict({
                    user: creator,
                    pool: pool.pool,
                    poolAuthority: pool.poolAuthority,
                    mintA: pool.mintA,
                    mintB: pool.mintB,
                    vaultA: pool.vaultA,
                    vaultB: pool.vaultB,
                    lpMint: pool.lpMint,
                    userTokenA,
                    userTokenB,
                    tokenProgram: TOKEN_PROGRAM_ID,
                })
                .rpc()

            expect.fail("Expected InvalidPoolState")
        } catch (error) {
            expect(error).to.be.instanceOf(AnchorError)

            expect((error as AnchorError).error.errorCode.code).to.equal(
                "InvalidPoolState",
            )
        }

        const vaultA = await getAccount(connection, pool.vaultA)
        const vaultB = await getAccount(connection, pool.vaultB)

        const tokenA = await getAccount(connection, userTokenA)
        const tokenB = await getAccount(connection, userTokenB)

        const lpAccount = await getAccount(connection, userLpAccount.address)

        const lpMint = await getMint(connection, pool.lpMint)

        expect(vaultA.amount).to.equal(10000n)
        expect(vaultB.amount).to.equal(20000n)

        expect(tokenA.amount).to.equal(10000n)
        expect(tokenB.amount).to.equal(10000n)

        expect(lpAccount.amount).to.equal(0n)
        expect(lpMint.supply).to.equal(0n)
    })
})
