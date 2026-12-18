#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token,
    Address, BytesN, Env, MuxedAddress, String, Symbol, Vec,
};

const INSTANCE_LIFETIME_THRESHOLD: u32 = 17_280;
const INSTANCE_BUMP_AMOUNT: u32 = 518_400;
const PERSISTENT_LIFETIME_THRESHOLD: u32 = 17_280;
const PERSISTENT_BUMP_AMOUNT: u32 = 518_400;
const MAX_TRACKED_INVOICE_IDS: u32 = 200;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardedPrice {
    pub asset: Symbol,
    pub median_price: i128,
    pub primary_price: i128,
    pub secondary_price: i128,
    pub spread_bps: u32,
    pub primary_timestamp: u64,
    pub secondary_timestamp: u64,
    pub checked_at: u64,
}

#[contractclient(name = "OracleGuardClient")]
pub trait OracleGuardInterface {
    fn check_price(env: Env, asset_symbol: Symbol) -> GuardedPrice;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum RouterError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvoiceAlreadyExists = 3,
    InvoiceNotFound = 4,
    InvoiceAlreadyPaid = 5,
    InvalidAmount = 6,
    InvoiceExpired = 7,
    WrongDestinationContract = 8,
    MissingMuxedId = 9,
    Underpayment = 10,
    UnauthorizedRelayer = 11,
    DuplicateCctpNonce = 12,
    InvalidSourceDomain = 13,
    ArithmeticOverflow = 14,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum InvoiceStatus {
    Pending = 0,
    Paid = 1,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Invoice {
    pub invoice_id: u64,
    pub merchant: Address,
    pub client_ref: String,
    pub asset_symbol: Symbol,
    pub amount_expected: i128,
    pub amount_paid: i128,
    pub due_timestamp: u64,
    pub created_at: u64,
    pub settled_at: u64,
    pub settled_ledger: u32,
    pub status: InvoiceStatus,
    pub cctp_source_domain: u32,
    pub cctp_nonce: u64,
    pub muxed_strkey: String,
    pub oracle_median_price: i128,
    pub oracle_spread_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SettlementReceipt {
    pub invoice_id: u64,
    pub payer: Address,
    pub amount_paid: i128,
    pub muxed_strkey: String,
    pub treasury_account: Address,
    pub settled_at: u64,
    pub settled_ledger: u32,
    pub oracle_median_price: i128,
    pub oracle_spread_bps: u32,
    pub via_cctp: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouterConfig {
    pub admin: Address,
    pub treasury_account: Address,
    pub oracle_guard: Address,
    pub token: Address,
    pub cctp_forwarder: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouterStats {
    pub total_invoices: u32,
    pub settled_invoices: u32,
    pub total_volume: i128,
    pub cctp_settled_count: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
    Stats,
    Invoice(u64),
    InvoiceIds,
    CctpUsed(u32, u64),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceCreated {
    #[topic]
    pub invoice_id: u64,
    #[topic]
    pub merchant: Address,
    pub asset_symbol: Symbol,
    pub amount_expected: i128,
    pub due_timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceSettled {
    #[topic]
    pub invoice_id: u64,
    #[topic]
    pub payer: Address,
    pub amount: i128,
    pub muxed_strkey: String,
    pub oracle_median_price: i128,
    pub settled_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CctpInvoiceSettled {
    #[topic]
    pub invoice_id: u64,
    #[topic]
    pub source_domain: u32,
    pub cctp_nonce: u64,
    pub amount: i128,
    pub muxed_strkey: String,
    pub attestation_hash: BytesN<32>,
}

#[contract]
pub struct MuxedInvoiceRouter;

impl MuxedInvoiceRouter {
    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
    }

    fn bump_persistent(env: &Env, key: &DataKey) {
        env.storage().persistent().extend_ttl(
            key,
            PERSISTENT_LIFETIME_THRESHOLD,
            PERSISTENT_BUMP_AMOUNT,
        );
    }
}

#[contractimpl]
impl MuxedInvoiceRouter {
    /// Initialize the single-contract CAP-84 W... B2B Invoice Router.
    pub fn init(
        env: Env,
        admin: Address,
        treasury_account: Address,
        oracle_guard: Address,
        token: Address,
        cctp_forwarder: Address,
    ) -> Result<RouterConfig, RouterError> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(RouterError::AlreadyInitialized);
        }
        admin.require_auth();

        let cfg = RouterConfig {
            admin,
            treasury_account,
            oracle_guard,
            token,
            cctp_forwarder,
        };
        let stats = RouterStats {
            total_invoices: 0,
            settled_invoices: 0,
            total_volume: 0,
            cctp_settled_count: 0,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        env.storage().instance().set(&DataKey::Stats, &stats);
        env.storage()
            .persistent()
            .set(&DataKey::InvoiceIds, &Vec::<u64>::new(&env));
        Self::bump_persistent(&env, &DataKey::InvoiceIds);
        Self::bump_instance(&env);
        Ok(cfg)
    }

    /// Admin-only update of the authorized Circle CCTP forwarder/relayer address.
    pub fn set_cctp_forwarder(
        env: Env,
        new_forwarder: Address,
    ) -> Result<RouterConfig, RouterError> {
        let mut cfg: RouterConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(RouterError::NotInitialized)?;
        cfg.admin.require_auth();
        cfg.cctp_forwarder = new_forwarder;
        env.storage().instance().set(&DataKey::Config, &cfg);
        Self::bump_instance(&env);
        Ok(cfg)
    }

    /// Register a B2B client/merchant invoice mapped to deterministic 64-bit mux sub-ID (W... address).
    /// Zero per-invoice contract deployment rent.
    pub fn create_invoice(
        env: Env,
        merchant: Address,
        invoice_id: u64,
        client_ref: String,
        asset_symbol: Symbol,
        amount_expected: i128,
        due_timestamp: u64,
        cctp_source_domain: u32,
    ) -> Result<Invoice, RouterError> {
        if !env.storage().instance().has(&DataKey::Config) {
            return Err(RouterError::NotInitialized);
        }
        merchant.require_auth();
        if amount_expected <= 0 {
            return Err(RouterError::InvalidAmount);
        }
        let now = env.ledger().timestamp();
        if due_timestamp > 0 && due_timestamp <= now {
            return Err(RouterError::InvoiceExpired);
        }
        let inv_key = DataKey::Invoice(invoice_id);
        if env.storage().persistent().has(&inv_key) {
            return Err(RouterError::InvoiceAlreadyExists);
        }

        let invoice = Invoice {
            invoice_id,
            merchant: merchant.clone(),
            client_ref,
            asset_symbol: asset_symbol.clone(),
            amount_expected,
            amount_paid: 0,
            due_timestamp,
            created_at: now,
            settled_at: 0,
            settled_ledger: 0,
            status: InvoiceStatus::Pending,
            cctp_source_domain,
            cctp_nonce: 0,
            muxed_strkey: String::from_str(&env, ""),
            oracle_median_price: 0,
            oracle_spread_bps: 0,
        };

        env.storage().persistent().set(&inv_key, &invoice);
        Self::bump_persistent(&env, &inv_key);

        // Bound the on-chain index list so persistent storage can never hit Soroban's entry-size limit.
        let mut ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::InvoiceIds)
            .unwrap_or_else(|| Vec::new(&env));
        if ids.len() >= MAX_TRACKED_INVOICE_IDS {
            ids.pop_front();
        }
        ids.push_back(invoice_id);
        env.storage().persistent().set(&DataKey::InvoiceIds, &ids);
        Self::bump_persistent(&env, &DataKey::InvoiceIds);

        let mut stats: RouterStats = env
            .storage()
            .instance()
            .get(&DataKey::Stats)
            .ok_or(RouterError::NotInitialized)?;
        stats.total_invoices = stats.total_invoices.saturating_add(1);
        env.storage().instance().set(&DataKey::Stats, &stats);
        Self::bump_instance(&env);

        InvoiceCreated {
            invoice_id,
            merchant,
            asset_symbol,
            amount_expected,
            due_timestamp,
        }
        .publish(&env);

        Ok(invoice)
    }

    /// Settle an invoice by passing its CAP-84 W... muxed address as a call argument.
    /// Reads the 64-bit invoice ID from the MuxedAddress, optionally runs the two-feed
    /// price freshness and spread check (when verify_oracle is true), and transfers the
    /// payer's tokens to the configured treasury_account.
    pub fn settle_muxed_invoice(
        env: Env,
        payer: Address,
        destination: MuxedAddress,
        amount: i128,
        verify_oracle: bool,
    ) -> Result<SettlementReceipt, RouterError> {
        let cfg: RouterConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(RouterError::NotInitialized)?;

        if destination.address() != env.current_contract_address() {
            return Err(RouterError::WrongDestinationContract);
        }
        let invoice_id = destination.id().ok_or(RouterError::MissingMuxedId)?;

        let inv_key = DataKey::Invoice(invoice_id);
        let mut invoice: Invoice = env
            .storage()
            .persistent()
            .get(&inv_key)
            .ok_or(RouterError::InvoiceNotFound)?;

        if invoice.status == InvoiceStatus::Paid {
            return Err(RouterError::InvoiceAlreadyPaid);
        }
        if amount <= 0 {
            return Err(RouterError::InvalidAmount);
        }
        if amount < invoice.amount_expected {
            return Err(RouterError::Underpayment);
        }

        let now = env.ledger().timestamp();
        if invoice.due_timestamp > 0 && now > invoice.due_timestamp {
            return Err(RouterError::InvoiceExpired);
        }

        payer.require_auth();

        let (oracle_median_price, oracle_spread_bps) = if verify_oracle {
            let guard = OracleGuardClient::new(&env, &cfg.oracle_guard);
            let gp = guard.check_price(&invoice.asset_symbol);
            (gp.median_price, gp.spread_bps)
        } else {
            (0, 0)
        };

        let muxed_strkey = destination.to_strkey();
        let ledger_seq = env.ledger().sequence();

        // Checks-Effects-Interactions: persist Paid status & stats before external token transfer.
        invoice.status = InvoiceStatus::Paid;
        invoice.amount_paid = amount;
        invoice.settled_at = now;
        invoice.settled_ledger = ledger_seq;
        invoice.muxed_strkey = muxed_strkey.clone();
        invoice.oracle_median_price = oracle_median_price;
        invoice.oracle_spread_bps = oracle_spread_bps;

        env.storage().persistent().set(&inv_key, &invoice);
        Self::bump_persistent(&env, &inv_key);

        let mut stats: RouterStats = env
            .storage()
            .instance()
            .get(&DataKey::Stats)
            .ok_or(RouterError::NotInitialized)?;
        stats.settled_invoices = stats.settled_invoices.saturating_add(1);
        stats.total_volume = stats
            .total_volume
            .checked_add(amount)
            .ok_or(RouterError::ArithmeticOverflow)?;
        env.storage().instance().set(&DataKey::Stats, &stats);
        Self::bump_instance(&env);

        let tok = token::Client::new(&env, &cfg.token);
        tok.transfer(&payer, &cfg.treasury_account, &amount);

        InvoiceSettled {
            invoice_id,
            payer: payer.clone(),
            amount,
            muxed_strkey: muxed_strkey.clone(),
            oracle_median_price,
            settled_at: now,
        }
        .publish(&env);

        Ok(SettlementReceipt {
            invoice_id,
            payer,
            amount_paid: amount,
            muxed_strkey,
            treasury_account: cfg.treasury_account,
            settled_at: now,
            settled_ledger: ledger_seq,
            oracle_median_price,
            oracle_spread_bps,
            via_cctp: false,
        })
    }

    /// CCTP-style inflow hook: lets the configured cctp_forwarder mark a W... invoice paid and
    /// move its own tokens to the treasury. Restricted to cfg.cctp_forwarder, with
    /// (source_domain, cctp_nonce) replay protection. Does not verify Circle Iris attestations;
    /// attestation_hash is only written to an event. No Circle CCTP contract is called.
    pub fn record_cctp_inflow(
        env: Env,
        relayer: Address,
        destination: MuxedAddress,
        amount: i128,
        source_domain: u32,
        cctp_nonce: u64,
        attestation_hash: BytesN<32>,
    ) -> Result<SettlementReceipt, RouterError> {
        let cfg: RouterConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(RouterError::NotInitialized)?;

        if relayer != cfg.cctp_forwarder {
            return Err(RouterError::UnauthorizedRelayer);
        }
        relayer.require_auth();

        if destination.address() != env.current_contract_address() {
            return Err(RouterError::WrongDestinationContract);
        }
        let invoice_id = destination.id().ok_or(RouterError::MissingMuxedId)?;

        let cctp_key = DataKey::CctpUsed(source_domain, cctp_nonce);
        if env.storage().persistent().has(&cctp_key) {
            return Err(RouterError::DuplicateCctpNonce);
        }

        let inv_key = DataKey::Invoice(invoice_id);
        let mut invoice: Invoice = env
            .storage()
            .persistent()
            .get(&inv_key)
            .ok_or(RouterError::InvoiceNotFound)?;

        if invoice.status == InvoiceStatus::Paid {
            return Err(RouterError::InvoiceAlreadyPaid);
        }
        if invoice.cctp_source_domain != 0 && source_domain != invoice.cctp_source_domain {
            return Err(RouterError::InvalidSourceDomain);
        }
        if amount <= 0 {
            return Err(RouterError::InvalidAmount);
        }
        if amount < invoice.amount_expected {
            return Err(RouterError::Underpayment);
        }

        let now = env.ledger().timestamp();
        if invoice.due_timestamp > 0 && now > invoice.due_timestamp {
            return Err(RouterError::InvoiceExpired);
        }

        let ledger_seq = env.ledger().sequence();
        let muxed_strkey = destination.to_strkey();

        // Checks-Effects-Interactions: persist Paid status, CCTP nonce, and stats before token transfer.
        invoice.status = InvoiceStatus::Paid;
        invoice.amount_paid = amount;
        invoice.settled_at = now;
        invoice.settled_ledger = ledger_seq;
        invoice.cctp_source_domain = source_domain;
        invoice.cctp_nonce = cctp_nonce;
        invoice.muxed_strkey = muxed_strkey.clone();

        env.storage().persistent().set(&inv_key, &invoice);
        Self::bump_persistent(&env, &inv_key);

        env.storage().persistent().set(&cctp_key, &true);
        Self::bump_persistent(&env, &cctp_key);

        let mut stats: RouterStats = env
            .storage()
            .instance()
            .get(&DataKey::Stats)
            .ok_or(RouterError::NotInitialized)?;
        stats.settled_invoices = stats.settled_invoices.saturating_add(1);
        stats.total_volume = stats
            .total_volume
            .checked_add(amount)
            .ok_or(RouterError::ArithmeticOverflow)?;
        stats.cctp_settled_count = stats.cctp_settled_count.saturating_add(1);
        env.storage().instance().set(&DataKey::Stats, &stats);
        Self::bump_instance(&env);

        let tok = token::Client::new(&env, &cfg.token);
        tok.transfer(&relayer, &cfg.treasury_account, &amount);

        CctpInvoiceSettled {
            invoice_id,
            source_domain,
            cctp_nonce,
            amount,
            muxed_strkey: muxed_strkey.clone(),
            attestation_hash,
        }
        .publish(&env);

        Ok(SettlementReceipt {
            invoice_id,
            payer: relayer,
            amount_paid: amount,
            muxed_strkey,
            treasury_account: cfg.treasury_account,
            settled_at: now,
            settled_ledger: ledger_seq,
            oracle_median_price: 0,
            oracle_spread_bps: 0,
            via_cctp: true,
        })
    }

    pub fn get_invoice(env: Env, invoice_id: u64) -> Result<Invoice, RouterError> {
        env.storage()
            .persistent()
            .get(&DataKey::Invoice(invoice_id))
            .ok_or(RouterError::InvoiceNotFound)
    }

    pub fn list_invoice_ids(env: Env) -> Vec<u64> {
        env.storage()
            .persistent()
            .get(&DataKey::InvoiceIds)
            .unwrap_or_else(|| Vec::new(&env))
    }

    pub fn get_config(env: Env) -> Result<RouterConfig, RouterError> {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(RouterError::NotInitialized)
    }

    pub fn get_stats(env: Env) -> Result<RouterStats, RouterError> {
        env.storage()
            .instance()
            .get(&DataKey::Stats)
            .ok_or(RouterError::NotInitialized)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use ml_dsa::{Keypair, MlDsa65, SigningKey};
    use oracle_price_guard::{OraclePriceGuard, OraclePriceGuardClient};
    use pq_smart_account::{PqSmartAccount, PqSmartAccountClient};
    use secondary_oracle::{SecondaryOracle, SecondaryOracleClient};
    use soroban_sdk::{
        symbol_short,
        testutils::{Address as _, Ledger},
        token::{StellarAssetClient, TokenClient},
        xdr::{ContractId, Hash, MuxedContract, ScAddress, ScVal},
        TryFromVal, TryIntoVal,
    };

    fn make_muxed_contract(env: &Env, contract_addr: &Address, invoice_id: u64) -> MuxedAddress {
        let sc = ScVal::try_from_val(env, &contract_addr.to_val()).unwrap();
        let contract_bytes = match sc {
            ScVal::Address(ScAddress::Contract(ContractId(Hash(b)))) => b,
            _ => panic!("expected contract address"),
        };
        let mux_sc = ScVal::Address(ScAddress::MuxedContract(MuxedContract {
            contract_id: ContractId(Hash(contract_bytes)),
            id: invoice_id,
        }));
        mux_sc.try_into_val(env).unwrap()
    }

    #[test]
    fn test_end_to_end_muxed_invoice_oracle_and_pq_release() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_564_500);

        let admin = Address::generate(&env);
        let merchant = Address::generate(&env);
        let client_payer = Address::generate(&env);
        let vendor_dest = Address::generate(&env);
        let cctp_fwd = Address::generate(&env);

        let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let token_id = sac.address();
        let sac_client = StellarAssetClient::new(&env, &token_id);
        let tok_client = TokenClient::new(&env, &token_id);
        sac_client.mint(&client_payer, &1_000_000_000);

        let seed = [99u8; 32].into();
        let sk = SigningKey::<MlDsa65>::from_seed(&seed);
        let pk_arr: [u8; 1952] = sk.verifying_key().encode().as_slice().try_into().unwrap();
        let pq_id = env.register(PqSmartAccount, ());
        let pq_client = PqSmartAccountClient::new(&env, &pq_id);
        pq_client.init(&admin, &BytesN::from_array(&env, &pk_arr), &50_000_000, &token_id);

        let o1_id = env.register(SecondaryOracle, ());
        let o2_id = env.register(SecondaryOracle, ());
        let o1 = SecondaryOracleClient::new(&env, &o1_id);
        let o2 = SecondaryOracleClient::new(&env, &o2_id);
        o1.init(&admin, &14);
        o2.init(&admin, &14);
        let usdc = symbol_short!("USDC");
        o1.set_price(&usdc, &99_976_526_529_715, &1_797_564_400);
        o2.set_price(&usdc, &100_010_000_000_000, &1_797_564_450);

        let guard_id = env.register(OraclePriceGuard, ());
        let guard = OraclePriceGuardClient::new(&env, &guard_id);
        guard.init(&admin, &o1_id, &o2_id, &600, &100);

        let router_id = env.register(MuxedInvoiceRouter, ());
        let router = MuxedInvoiceRouterClient::new(&env, &router_id);
        router.init(&admin, &pq_id, &guard_id, &token_id, &cctp_fwd);

        let inv_id: u64 = 20260042;
        router.create_invoice(
            &merchant,
            &inv_id,
            &String::from_str(&env, "PO-2026-ACME-EU"),
            &usdc,
            &250_000_000,
            &1_797_650_000,
            &6,
        );

        let muxed_dest = make_muxed_contract(&env, &router_id, inv_id);
        let receipt = router.settle_muxed_invoice(&client_payer, &muxed_dest, &250_000_000, &true);

        assert_eq!(receipt.invoice_id, inv_id);
        assert_eq!(receipt.amount_paid, 250_000_000);
        assert!(receipt.oracle_median_price > 99_000_000_000_000);
        assert!(receipt.oracle_spread_bps <= 10);
        assert_eq!(tok_client.balance(&pq_id), 250_000_000);

        let mut sk_buf = [0u8; 96];
        let sk_len = receipt.muxed_strkey.len() as usize;
        receipt.muxed_strkey.copy_into_slice(&mut sk_buf[..sk_len]);
        assert_eq!(sk_buf[0], b'W');

        let deadline = 1_797_570_000u64;
        let payload = pq_client.get_release_payload(&vendor_dest, &200_000_000, &inv_id, &deadline, &0);
        let mut pbuf = [0u8; 512];
        let plen = payload.len() as usize;
        payload.copy_into_slice(&mut pbuf[..plen]);
        let sig = sk.expanded_key().sign_deterministic(&pbuf[..plen], b"QUANTUMMUX_V1").unwrap();
        let sig_arr: [u8; 3309] = sig.encode().as_slice().try_into().unwrap();

        let rem = pq_client.release_treasury(
            &vendor_dest,
            &200_000_000,
            &inv_id,
            &deadline,
            &0,
            &BytesN::from_array(&env, &sig_arr),
        );
        assert_eq!(rem, 50_000_000);
        assert_eq!(tok_client.balance(&vendor_dest), 200_000_000);
    }

    #[test]
    fn test_cctp_domain_27_inflow_and_duplicate_rejection() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_564_500);

        let admin = Address::generate(&env);
        let merchant = Address::generate(&env);
        let rogue_relayer = Address::generate(&env);
        let treasury = Address::generate(&env);
        let guard_id = Address::generate(&env);
        let cctp_fwd = Address::generate(&env);

        let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let token_id = sac.address();
        StellarAssetClient::new(&env, &token_id).mint(&cctp_fwd, &500_000_000);
        StellarAssetClient::new(&env, &token_id).mint(&rogue_relayer, &500_000_000);

        let router_id = env.register(MuxedInvoiceRouter, ());
        let router = MuxedInvoiceRouterClient::new(&env, &router_id);
        router.init(&admin, &treasury, &guard_id, &token_id, &cctp_fwd);

        let inv_id: u64 = 20260099;
        let inv_id_2: u64 = 20260100;
        router.create_invoice(
            &merchant,
            &inv_id,
            &String::from_str(&env, "PO-CCTP-BASE-099"),
            &symbol_short!("USDC"),
            &100_000_000,
            &1_797_650_000,
            &6,
        );
        router.create_invoice(
            &merchant,
            &inv_id_2,
            &String::from_str(&env, "PO-CCTP-BASE-100"),
            &symbol_short!("USDC"),
            &100_000_000,
            &1_797_650_000,
            &6,
        );

        let muxed_dest = make_muxed_contract(&env, &router_id, inv_id);
        let muxed_dest_2 = make_muxed_contract(&env, &router_id, inv_id_2);
        let att_hash = BytesN::from_array(&env, &[0xAB; 32]);

        // Unauthorized relayer must be rejected.
        assert_eq!(
            router.try_record_cctp_inflow(&rogue_relayer, &muxed_dest, &100_000_000, &6, &7712, &att_hash),
            Err(Ok(RouterError::UnauthorizedRelayer))
        );

        // Wrong source domain must be rejected.
        assert_eq!(
            router.try_record_cctp_inflow(&cctp_fwd, &muxed_dest, &100_000_000, &99, &7712, &att_hash),
            Err(Ok(RouterError::InvalidSourceDomain))
        );

        // Authorized CCTP forwarder succeeds.
        let receipt = router.record_cctp_inflow(&cctp_fwd, &muxed_dest, &100_000_000, &6, &7712, &att_hash);
        assert!(receipt.via_cctp);
        assert_eq!(receipt.invoice_id, inv_id);

        // Duplicate settlement of the same invoice must fail.
        assert_eq!(
            router.try_record_cctp_inflow(&cctp_fwd, &muxed_dest, &100_000_000, &6, &7713, &att_hash),
            Err(Ok(RouterError::InvoiceAlreadyPaid))
        );

        // Replaying the same (source_domain, cctp_nonce) on a DIFFERENT invoice must fail.
        assert_eq!(
            router.try_record_cctp_inflow(&cctp_fwd, &muxed_dest_2, &100_000_000, &6, &7712, &att_hash),
            Err(Ok(RouterError::DuplicateCctpNonce))
        );
    }

    #[test]
    fn test_router_validation_and_adversarial_edge_cases() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_564_500);

        let admin = Address::generate(&env);
        let merchant = Address::generate(&env);
        let payer = Address::generate(&env);
        let treasury = Address::generate(&env);
        let guard_id = Address::generate(&env);
        let cctp_fwd = Address::generate(&env);

        let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let token_id = sac.address();
        StellarAssetClient::new(&env, &token_id).mint(&payer, &500_000_000);
        StellarAssetClient::new(&env, &token_id).mint(&cctp_fwd, &500_000_000);

        let router_id = env.register(MuxedInvoiceRouter, ());
        let other_contract = env.register(MuxedInvoiceRouter, ());
        let router = MuxedInvoiceRouterClient::new(&env, &router_id);
        router.init(&admin, &treasury, &guard_id, &token_id, &cctp_fwd);

        // Re-init rejected.
        assert_eq!(
            router.try_init(&admin, &treasury, &guard_id, &token_id, &cctp_fwd),
            Err(Ok(RouterError::AlreadyInitialized))
        );

        // Zero / negative expected amount rejected.
        assert_eq!(
            router.try_create_invoice(&merchant, &1, &String::from_str(&env, "A"), &symbol_short!("USDC"), &0, &1_797_650_000, &6),
            Err(Ok(RouterError::InvalidAmount))
        );
        assert_eq!(
            router.try_create_invoice(&merchant, &1, &String::from_str(&env, "A"), &symbol_short!("USDC"), &-10, &1_797_650_000, &6),
            Err(Ok(RouterError::InvalidAmount))
        );

        // Past due_timestamp rejected on creation.
        assert_eq!(
            router.try_create_invoice(&merchant, &1, &String::from_str(&env, "A"), &symbol_short!("USDC"), &100, &1_797_564_000, &6),
            Err(Ok(RouterError::InvoiceExpired))
        );

        router.create_invoice(&merchant, &10, &String::from_str(&env, "PO-10"), &symbol_short!("USDC"), &100_000_000, &1_797_565_000, &6);

        // Duplicate invoice_id rejected.
        assert_eq!(
            router.try_create_invoice(&merchant, &10, &String::from_str(&env, "PO-10B"), &symbol_short!("USDC"), &100_000_000, &1_797_565_000, &6),
            Err(Ok(RouterError::InvoiceAlreadyExists))
        );

        // Wrong destination contract rejected.
        let wrong_mux = make_muxed_contract(&env, &other_contract, 10);
        assert_eq!(
            router.try_settle_muxed_invoice(&payer, &wrong_mux, &100_000_000, &false),
            Err(Ok(RouterError::WrongDestinationContract))
        );

        // Underpayment rejected.
        let right_mux = make_muxed_contract(&env, &router_id, 10);
        assert_eq!(
            router.try_settle_muxed_invoice(&payer, &right_mux, &99_999_999, &false),
            Err(Ok(RouterError::Underpayment))
        );

        // Expired invoice rejected on both settle_muxed_invoice and record_cctp_inflow.
        env.ledger().set_timestamp(1_797_565_001);
        assert_eq!(
            router.try_settle_muxed_invoice(&payer, &right_mux, &100_000_000, &false),
            Err(Ok(RouterError::InvoiceExpired))
        );
        assert_eq!(
            router.try_record_cctp_inflow(&cctp_fwd, &right_mux, &100_000_000, &6, &1, &BytesN::from_array(&env, &[1u8; 32])),
            Err(Ok(RouterError::InvoiceExpired))
        );
    }
}
