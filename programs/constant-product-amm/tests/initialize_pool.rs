use litesvm::LiteSVM;
use solana_keypair::Keypair;
use solana_signer::Signer;

use anchor_lang::{
    prelude::{borsh::de, Pubkey},
    Key,
};
use constant_product_amm::ID;

use constant_product_amm::constants::*;
use solana_message::Message;
use solana_program_pack::Pack;
use solana_system_interface::instruction::create_account;
use solana_transaction::Transaction;

use spl_token_interface::{instruction::initialize_mint2, state::Mint, ID as TOKEN_PROGRAM_ID};

struct PoolPdas {
    pool: Pubkey,
    pool_authority: Pubkey,
    vault_a: Pubkey,
    vault_b: Pubkey,
    lp_mint: Pubkey,
}

fn setup() -> (LiteSVM, Keypair) {
    let mut svm = LiteSVM::new();

    let creator = Keypair::new();

    svm.airdrop(&creator.pubkey(), 10_000_000_000).unwrap();

    svm.add_program(
        ID,
        include_bytes!("../../../target/deploy/constant_product_amm.so"),
    )
    .unwrap();

    (svm, creator)
}

fn create_mint(svm: &mut LiteSVM, payer: &Keypair, decimals: u8) -> Pubkey {
    let mint = Keypair::new();

    let rent = svm.minimum_balance_for_rent_exemption(Mint::LEN);

    let create_ix = create_account(
        &payer.pubkey(),
        &mint.pubkey(),
        rent,
        Mint::LEN as u64,
        &TOKEN_PROGRAM_ID,
    );

    let initialize_ix = initialize_mint2(
        &TOKEN_PROGRAM_ID,
        &mint.pubkey(),
        &payer.pubkey(),
        None,
        decimals,
    )
    .unwrap();

    let message = Message::new(&[create_ix, initialize_ix], Some(&payer.pubkey()));

    let transaction = Transaction::new(&[payer, &mint], message, svm.latest_blockhash());

    svm.send_transaction(transaction).unwrap();

    mint.pubkey()
}

fn create_token_pair(svm: &mut LiteSVM, payer: &Keypair) -> (Pubkey, Pubkey) {
    let mint_1 = create_mint(svm, payer, 6);
    let mint_2 = create_mint(svm, payer, 9);

    if mint_1 < mint_2 {
        (mint_1, mint_2)
    } else {
        (mint_2, mint_1)
    }
}

fn derive_pool_pdas(mint_a: &Pubkey, mint_b: &Pubkey) -> PoolPdas {
    let (pool, _) =
        Pubkey::find_program_address(&[POOL_SEED, mint_a.as_ref(), mint_b.as_ref()], &ID);

    let (pool_authority, _) = Pubkey::find_program_address(&[AUTHORITY_SEED, pool.as_ref()], &ID);

    let (vault_a, _) =
        Pubkey::find_program_address(&[VAULT_SEED, pool.as_ref(), mint_a.as_ref()], &ID);

    let (vault_b, _) =
        Pubkey::find_program_address(&[VAULT_SEED, pool.as_ref(), mint_b.as_ref()], &ID);

    let (lp_mint, _) = Pubkey::find_program_address(&[LP_MINT_SEED, pool.as_ref()], &ID);

    PoolPdas {
        pool,
        pool_authority,
        vault_a,
        vault_b,
        lp_mint,
    }
}

#[test]
fn test_setup() {
    let (svm, creator) = setup();

    let balance = svm.get_balance(&creator.pubkey()).unwrap();

    assert_eq!(balance, 10_000_000_000);

    let program = svm.get_account(&ID).unwrap();

    assert!(program.executable);
}

#[test]
fn test_create_mint() {
    let (mut svm, creator) = setup();

    let mint_address = create_mint(&mut svm, &creator, 6);

    let mint_account = svm.get_account(&mint_address).unwrap();

    assert_eq!(mint_account.owner, TOKEN_PROGRAM_ID);

    let mint = Mint::unpack(&mint_account.data).unwrap();

    assert_eq!(mint.decimals, 6);
    assert_eq!(mint.supply, 0);
    assert!(mint.is_initialized);

    assert_eq!(mint.mint_authority, Some(creator.pubkey()).into());

    assert!(mint.freeze_authority.is_none());
}

#[test]
fn test_create_token_pair() {
    let (mut svm, creator) = setup();

    let (mint_a, mint_b) = create_token_pair(&mut svm, &creator);

    assert_ne!(mint_a, mint_b);
    assert!(mint_a < mint_b);
}

#[test]
fn test_derive_pool_pdas() {
    let (mut svm, creator) = setup();

    let (mint_a, mint_b) = create_token_pair(&mut svm, &creator);

    let pdas = derive_pool_pdas(&mint_a, &mint_b);

    assert_ne!(pdas.vault_a, pdas.vault_b);

    let same_pdas = derive_pool_pdas(&mint_a, &mint_b);

    assert_eq!(pdas.pool, same_pdas.pool);
    assert_eq!(pdas.pool_authority, same_pdas.pool_authority);
    assert_eq!(pdas.vault_a, same_pdas.vault_a);
    assert_eq!(pdas.vault_b, same_pdas.vault_b);
    assert_eq!(pdas.lp_mint, same_pdas.lp_mint);

    assert!(svm.get_account(&pdas.pool).is_none());
}
