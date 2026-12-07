import * as anchor from "@anchor-lang/core"
import { AnchorError, Program } from "@anchor-lang/core"
import { expect } from "chai"

import { ConstantProductAmm } from "../target/types/constant_product_amm"
import {
    createMint,
    getMint,
    getAccount,
    TOKEN_PROGRAM_ID,
} from "@solana/spl-token"
import {
    PublicKey,
    SystemProgram,
    SendTransactionError,
    Keypair,
} from "@solana/web3.js"
import { connect } from "http2"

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
})
