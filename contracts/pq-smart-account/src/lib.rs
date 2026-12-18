#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::Hash,
    token, Address, Bytes, BytesN, Env, Vec,
};

const CTX_AUTH: &[u8] = b"QUANTUMMUX_AUTH_V1";
const CTX_TREASURY: &[u8] = b"QUANTUMMUX_V1";
const INSTANCE_LIFETIME_THRESHOLD: u32 = 17_280;
const INSTANCE_BUMP_AMOUNT: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PqError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidAmount = 3,
    DeadlineExpired = 4,
    InvalidNonce = 5,
    InvalidKeyRotation = 6,
    InsufficientBalance = 7,
    ArithmeticOverflow = 8,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    State,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TreasuryState {
    pub admin: Address,
    pub pq_public_key: BytesN<1952>,
    pub pq_key_hash: BytesN<32>,
    pub token: Address,
    pub high_value_threshold: i128,
    pub nonce: u64,
    pub total_released: i128,
    pub verification_count: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PqAuthPayload {
    pub signature: BytesN<3309>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PqVerified {
    #[topic]
    pub key_hash: BytesN<32>,
    pub msg_hash: BytesN<32>,
    pub verification_count: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TreasuryReleased {
    #[topic]
    pub invoice_id: u64,
    #[topic]
    pub recipient: Address,
    pub amount: i128,
    pub nonce: u64,
    pub timestamp: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PqKeyRotated {
    #[topic]
    pub old_key_hash: BytesN<32>,
    #[topic]
    pub new_key_hash: BytesN<32>,
    pub nonce: u64,
}

#[contract]
pub struct PqSmartAccount;

fn append_address_bytes(env: &Env, msg: &mut Bytes, addr: &Address) {
    let s = addr.to_string();
    // Stellar strkeys are 56 bytes (G/C) or 69 bytes (M/W); 128-byte buffer prevents overflow panics.
    let mut buf = [0u8; 128];
    let len = (s.len() as usize).min(buf.len());
    let slice = &mut buf[..len];
    s.copy_into_slice(slice);
    msg.append(&Bytes::from_slice(env, &(len as u16).to_be_bytes()));
    msg.append(&Bytes::from_slice(env, slice));
}

fn build_release_message(
    env: &Env,
    recipient: &Address,
    amount: i128,
    invoice_id: u64,
    deadline_ts: u64,
    nonce: u64,
) -> Bytes {
    // Domain-separate by network ID and contract address to prevent cross-contract / cross-network replay.
    let mut msg = Bytes::from_slice(env, b"QMUX_RELEASE_V2:");
    msg.append(&Bytes::from_slice(env, &env.ledger().network_id().to_array()));
    append_address_bytes(env, &mut msg, &env.current_contract_address());
    msg.append(&Bytes::from_slice(env, &invoice_id.to_be_bytes()));
    msg.append(&Bytes::from_slice(env, &amount.to_be_bytes()));
    msg.append(&Bytes::from_slice(env, &deadline_ts.to_be_bytes()));
    msg.append(&Bytes::from_slice(env, &nonce.to_be_bytes()));
    append_address_bytes(env, &mut msg, recipient);
    msg
}

fn build_rotate_message(env: &Env, new_key_hash: &BytesN<32>, nonce: u64) -> Bytes {
    let mut msg = Bytes::from_slice(env, b"QMUX_ROTATE_V2:");
    msg.append(&Bytes::from_slice(env, &env.ledger().network_id().to_array()));
    append_address_bytes(env, &mut msg, &env.current_contract_address());
    msg.append(&Bytes::from_slice(env, &nonce.to_be_bytes()));
    msg.append(&Bytes::from_slice(env, &new_key_hash.to_array()));
    msg
}

impl PqSmartAccount {
    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
    }
}

#[contractimpl]
impl PqSmartAccount {
    /// Initialize the QuantumMux Post-Quantum Smart Treasury with an ML-DSA-65 (FIPS 204 Level 3) verifying key.
    pub fn init(
        env: Env,
        admin: Address,
        pq_public_key: BytesN<1952>,
        high_value_threshold: i128,
        token: Address,
    ) -> Result<TreasuryState, PqError> {
        if env.storage().instance().has(&DataKey::State) {
            return Err(PqError::AlreadyInitialized);
        }
        if high_value_threshold < 0 {
            return Err(PqError::InvalidAmount);
        }
        admin.require_auth();

        let pk_bytes = Bytes::from_slice(&env, &pq_public_key.to_array());
        let pq_key_hash: BytesN<32> = env.crypto().sha256(&pk_bytes).into();

        let state = TreasuryState {
            admin,
            pq_public_key,
            pq_key_hash,
            token,
            high_value_threshold,
            nonce: 0,
            total_released: 0,
            verification_count: 0,
        };
        env.storage().instance().set(&DataKey::State, &state);
        Self::bump_instance(&env);
        Ok(state)
    }

    /// Publicly verify a NIST FIPS 204 ML-DSA-65 signature on-chain using Protocol 30 CAP-87 host crypto.
    /// Panics via host function if the signature is invalid or tampered.
    pub fn verify_pq_proof(
        env: Env,
        message: Bytes,
        signature: BytesN<3309>,
        context: Bytes,
    ) -> Result<u64, PqError> {
        let mut state: TreasuryState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(PqError::NotInitialized)?;

        env.crypto()
            .ml_dsa_65_verify(&state.pq_public_key, &message, &signature, &context);

        state.verification_count = state.verification_count.saturating_add(1);
        env.storage().instance().set(&DataKey::State, &state);
        Self::bump_instance(&env);

        let msg_hash: BytesN<32> = env.crypto().sha256(&message).into();
        PqVerified {
            key_hash: state.pq_key_hash,
            msg_hash,
            verification_count: state.verification_count,
        }
        .publish(&env);

        Ok(state.verification_count)
    }

    /// Execute a post-quantum-authorized B2B treasury disbursement verified natively with CAP-87 ML-DSA-65.
    pub fn release_treasury(
        env: Env,
        recipient: Address,
        amount: i128,
        invoice_id: u64,
        deadline_ts: u64,
        nonce: u64,
        signature: BytesN<3309>,
    ) -> Result<i128, PqError> {
        let mut state: TreasuryState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(PqError::NotInitialized)?;

        if amount <= 0 {
            return Err(PqError::InvalidAmount);
        }
        let contract_addr = env.current_contract_address();
        if recipient == contract_addr {
            return Err(PqError::InvalidAmount);
        }
        let now = env.ledger().timestamp();
        if now > deadline_ts {
            return Err(PqError::DeadlineExpired);
        }
        if nonce != state.nonce {
            return Err(PqError::InvalidNonce);
        }

        let token_client = token::Client::new(&env, &state.token);
        if token_client.balance(&contract_addr) < amount {
            return Err(PqError::InsufficientBalance);
        }

        let msg = build_release_message(&env, &recipient, amount, invoice_id, deadline_ts, nonce);
        let ctx = Bytes::from_slice(&env, CTX_TREASURY);
        env.crypto()
            .ml_dsa_65_verify(&state.pq_public_key, &msg, &signature, &ctx);

        // Checks-Effects-Interactions: commit state updates before external token transfer.
        state.nonce = state
            .nonce
            .checked_add(1)
            .ok_or(PqError::ArithmeticOverflow)?;
        state.total_released = state
            .total_released
            .checked_add(amount)
            .ok_or(PqError::ArithmeticOverflow)?;
        state.verification_count = state.verification_count.saturating_add(1);
        env.storage().instance().set(&DataKey::State, &state);
        Self::bump_instance(&env);

        token_client.transfer(&contract_addr, &recipient, &amount);

        TreasuryReleased {
            invoice_id,
            recipient,
            amount,
            nonce,
            timestamp: now,
        }
        .publish(&env);

        Ok(token_client.balance(&contract_addr))
    }

    /// Rotate the corporate ML-DSA-65 verifying key, authorized by a valid ML-DSA-65 signature from the current key.
    pub fn rotate_pq_key(
        env: Env,
        new_public_key: BytesN<1952>,
        nonce: u64,
        signature: BytesN<3309>,
    ) -> Result<BytesN<32>, PqError> {
        let mut state: TreasuryState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(PqError::NotInitialized)?;

        if nonce != state.nonce {
            return Err(PqError::InvalidNonce);
        }

        let new_pk_bytes = Bytes::from_slice(&env, &new_public_key.to_array());
        let new_key_hash: BytesN<32> = env.crypto().sha256(&new_pk_bytes).into();
        if new_key_hash == state.pq_key_hash {
            return Err(PqError::InvalidKeyRotation);
        }

        let msg = build_rotate_message(&env, &new_key_hash, nonce);
        let ctx = Bytes::from_slice(&env, CTX_TREASURY);
        env.crypto()
            .ml_dsa_65_verify(&state.pq_public_key, &msg, &signature, &ctx);

        let old_key_hash = state.pq_key_hash.clone();
        state.pq_public_key = new_public_key;
        state.pq_key_hash = new_key_hash.clone();
        state.nonce = state
            .nonce
            .checked_add(1)
            .ok_or(PqError::ArithmeticOverflow)?;
        state.verification_count = state.verification_count.saturating_add(1);
        env.storage().instance().set(&DataKey::State, &state);
        Self::bump_instance(&env);

        PqKeyRotated {
            old_key_hash,
            new_key_hash: new_key_hash.clone(),
            nonce,
        }
        .publish(&env);

        Ok(new_key_hash)
    }

    pub fn get_state(env: Env) -> Result<TreasuryState, PqError> {
        env.storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(PqError::NotInitialized)
    }

    pub fn get_release_payload(
        env: Env,
        recipient: Address,
        amount: i128,
        invoice_id: u64,
        deadline_ts: u64,
        nonce: u64,
    ) -> Bytes {
        build_release_message(&env, &recipient, amount, invoice_id, deadline_ts, nonce)
    }

    pub fn get_rotate_payload(env: Env, new_key_hash: BytesN<32>, nonce: u64) -> Bytes {
        build_rotate_message(&env, &new_key_hash, nonce)
    }
}

#[contractimpl]
impl CustomAccountInterface for PqSmartAccount {
    type Error = PqError;
    type Signature = PqAuthPayload;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: Self::Signature,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), Self::Error> {
        let state: TreasuryState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(PqError::NotInitialized)?;

        let msg = Bytes::from_slice(&env, &signature_payload.to_array());
        let ctx = Bytes::from_slice(&env, CTX_AUTH);
        env.crypto()
            .ml_dsa_65_verify(&state.pq_public_key, &msg, &signature.signature, &ctx);
        Ok(())
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use ml_dsa::{Keypair, MlDsa65, SigningKey};
    use soroban_sdk::{
        testutils::{Address as _, Ledger},
        token::{StellarAssetClient, TokenClient},
    };

    fn make_keypair(seed_byte: u8) -> (SigningKey<MlDsa65>, [u8; 1952]) {
        let seed = [seed_byte; 32].into();
        let sk = SigningKey::<MlDsa65>::from_seed(&seed);
        let pk_arr: [u8; 1952] = sk.verifying_key().encode().as_slice().try_into().unwrap();
        (sk, pk_arr)
    }

    fn sign_mldsa65(sk: &SigningKey<MlDsa65>, msg: &[u8], ctx: &[u8]) -> [u8; 3309] {
        let sig = sk.expanded_key().sign_deterministic(msg, ctx).unwrap();
        sig.encode().as_slice().try_into().unwrap()
    }

    fn sign_bytes(sk: &SigningKey<MlDsa65>, payload: &Bytes, ctx: &[u8]) -> [u8; 3309] {
        let mut buf = [0u8; 512];
        let len = payload.len() as usize;
        payload.copy_into_slice(&mut buf[..len]);
        sign_mldsa65(sk, &buf[..len], ctx)
    }

    #[test]
    fn test_ml_dsa_65_verify_and_treasury_release() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_564_000);

        let admin = Address::generate(&env);
        let vendor = Address::generate(&env);
        let token_admin = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(token_admin);
        let token_id = sac.address();
        let sac_client = StellarAssetClient::new(&env, &token_id);
        let tok_client = TokenClient::new(&env, &token_id);

        let (sk, pk_arr) = make_keypair(42);
        let contract_id = env.register(PqSmartAccount, ());
        let client = PqSmartAccountClient::new(&env, &contract_id);

        let state = client.init(&admin, &BytesN::from_array(&env, &pk_arr), &10_000_000, &token_id);
        assert_eq!(state.nonce, 0);

        // Re-init rejected
        assert_eq!(
            client.try_init(&admin, &BytesN::from_array(&env, &pk_arr), &10_000_000, &token_id),
            Err(Ok(PqError::AlreadyInitialized))
        );

        // Fund PQ treasury
        sac_client.mint(&contract_id, &500_000_000);
        assert_eq!(tok_client.balance(&contract_id), 500_000_000);

        // 1. Direct ML-DSA-65 proof verification
        let proof_msg = b"QuantumMux Protocol 30 CAP-87 Proof";
        let proof_sig = sign_mldsa65(&sk, proof_msg, CTX_TREASURY);
        let count = client.verify_pq_proof(
            &Bytes::from_slice(&env, proof_msg),
            &BytesN::from_array(&env, &proof_sig),
            &Bytes::from_slice(&env, CTX_TREASURY),
        );
        assert_eq!(count, 1);

        // 2. PQ-signed treasury disbursement
        let amount: i128 = 125_000_000;
        let invoice_id: u64 = 20260001;
        let deadline: u64 = 1_797_568_000;
        let payload = client.get_release_payload(&vendor, &amount, &invoice_id, &deadline, &0);
        let rel_sig = sign_bytes(&sk, &payload, CTX_TREASURY);

        let rem = client.release_treasury(
            &vendor,
            &amount,
            &invoice_id,
            &deadline,
            &0,
            &BytesN::from_array(&env, &rel_sig),
        );
        assert_eq!(rem, 375_000_000);
        assert_eq!(tok_client.balance(&vendor), 125_000_000);

        // Replay of the exact same release signature with nonce 0 must fail
        assert_eq!(
            client.try_release_treasury(
                &vendor,
                &amount,
                &invoice_id,
                &deadline,
                &0,
                &BytesN::from_array(&env, &rel_sig),
            ),
            Err(Ok(PqError::InvalidNonce))
        );

        let st2 = client.get_state();
        assert_eq!(st2.nonce, 1);
        assert_eq!(st2.total_released, 125_000_000);
        assert_eq!(st2.verification_count, 2);
    }

    #[test]
    #[should_panic]
    fn test_tampered_ml_dsa_65_signature_rejected() {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let token_admin = Address::generate(&env);
        let token_id = env.register_stellar_asset_contract_v2(token_admin).address();

        let (sk, pk_arr) = make_keypair(7);
        let contract_id = env.register(PqSmartAccount, ());
        let client = PqSmartAccountClient::new(&env, &contract_id);
        client.init(&admin, &BytesN::from_array(&env, &pk_arr), &10_000_000, &token_id);

        let msg = b"Tamper test message";
        let mut sig = sign_mldsa65(&sk, msg, CTX_TREASURY);
        sig[100] ^= 0xFF;

        client.verify_pq_proof(
            &Bytes::from_slice(&env, msg),
            &BytesN::from_array(&env, &sig),
            &Bytes::from_slice(&env, CTX_TREASURY),
        );
    }

    #[test]
    fn test_pq_key_rotation() {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let token_id = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();

        let (sk1, pk1) = make_keypair(11);
        let (sk2, pk2) = make_keypair(22);

        let contract_id = env.register(PqSmartAccount, ());
        let client = PqSmartAccountClient::new(&env, &contract_id);
        client.init(&admin, &BytesN::from_array(&env, &pk1), &10_000_000, &token_id);

        // Rotating to the same key must fail
        let same_hash: BytesN<32> = env.crypto().sha256(&Bytes::from_slice(&env, &pk1)).into();
        let same_payload = client.get_rotate_payload(&same_hash, &0);
        let same_sig = sign_bytes(&sk1, &same_payload, CTX_TREASURY);
        assert_eq!(
            client.try_rotate_pq_key(
                &BytesN::from_array(&env, &pk1),
                &0,
                &BytesN::from_array(&env, &same_sig),
            ),
            Err(Ok(PqError::InvalidKeyRotation))
        );

        let new_hash: BytesN<32> = env.crypto().sha256(&Bytes::from_slice(&env, &pk2)).into();
        let rot_payload = client.get_rotate_payload(&new_hash, &0);
        let rot_sig = sign_bytes(&sk1, &rot_payload, CTX_TREASURY);
        let returned_hash = client.rotate_pq_key(
            &BytesN::from_array(&env, &pk2),
            &0,
            &BytesN::from_array(&env, &rot_sig),
        );
        assert_eq!(returned_hash, new_hash);

        // New key now verifies proofs
        let msg = b"Post-rotation proof";
        let sig2 = sign_mldsa65(&sk2, msg, CTX_TREASURY);
        let cnt = client.verify_pq_proof(
            &Bytes::from_slice(&env, msg),
            &BytesN::from_array(&env, &sig2),
            &Bytes::from_slice(&env, CTX_TREASURY),
        );
        assert_eq!(cnt, 2);
    }

    #[test]
    fn test_release_validation_edge_cases() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_564_000);

        let admin = Address::generate(&env);
        let vendor = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let token_id = sac.address();
        let sac_client = StellarAssetClient::new(&env, &token_id);

        let (sk, pk_arr) = make_keypair(55);
        let contract_id = env.register(PqSmartAccount, ());
        let client = PqSmartAccountClient::new(&env, &contract_id);

        // Negative threshold rejected
        assert_eq!(
            client.try_init(&admin, &BytesN::from_array(&env, &pk_arr), &-1, &token_id),
            Err(Ok(PqError::InvalidAmount))
        );

        client.init(&admin, &BytesN::from_array(&env, &pk_arr), &10_000_000, &token_id);
        sac_client.mint(&contract_id, &100_000_000);

        let dummy_sig = BytesN::from_array(&env, &[0u8; 3309]);

        // Zero and negative amount rejected
        assert_eq!(
            client.try_release_treasury(&vendor, &0, &1, &1_797_568_000, &0, &dummy_sig),
            Err(Ok(PqError::InvalidAmount))
        );
        assert_eq!(
            client.try_release_treasury(&vendor, &-50, &1, &1_797_568_000, &0, &dummy_sig),
            Err(Ok(PqError::InvalidAmount))
        );
        // Self-transfer rejected
        assert_eq!(
            client.try_release_treasury(&contract_id, &10, &1, &1_797_568_000, &0, &dummy_sig),
            Err(Ok(PqError::InvalidAmount))
        );
        // Expired deadline rejected
        assert_eq!(
            client.try_release_treasury(&vendor, &10, &1, &1_797_563_999, &0, &dummy_sig),
            Err(Ok(PqError::DeadlineExpired))
        );
        // Insufficient balance rejected cleanly
        assert_eq!(
            client.try_release_treasury(&vendor, &200_000_000, &1, &1_797_568_000, &0, &dummy_sig),
            Err(Ok(PqError::InsufficientBalance))
        );

        // Verify valid payload signs cleanly with real key
        let payload = client.get_release_payload(&vendor, &50_000_000, &1, &1_797_568_000, &0);
        let sig = sign_bytes(&sk, &payload, CTX_TREASURY);
        let rem = client.release_treasury(
            &vendor,
            &50_000_000,
            &1,
            &1_797_568_000,
            &0,
            &BytesN::from_array(&env, &sig),
        );
        assert_eq!(rem, 50_000_000);
    }

    #[test]
    #[should_panic]
    fn test_cross_contract_signature_replay_rejected() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_564_000);

        let admin = Address::generate(&env);
        let vendor = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let token_id = sac.address();
        let sac_client = StellarAssetClient::new(&env, &token_id);

        // Two distinct treasury contracts sharing the same corporate ML-DSA-65 public key.
        let (sk, pk_arr) = make_keypair(77);
        let c1_id = env.register(PqSmartAccount, ());
        let c2_id = env.register(PqSmartAccount, ());
        let c1 = PqSmartAccountClient::new(&env, &c1_id);
        let c2 = PqSmartAccountClient::new(&env, &c2_id);

        c1.init(&admin, &BytesN::from_array(&env, &pk_arr), &10_000_000, &token_id);
        c2.init(&admin, &BytesN::from_array(&env, &pk_arr), &10_000_000, &token_id);
        sac_client.mint(&c1_id, &100_000_000);
        sac_client.mint(&c2_id, &100_000_000);

        // Sign payload bound to Contract 1, then attempt to replay it on Contract 2 -> must panic in ml_dsa_65_verify!
        let payload_c1 = c1.get_release_payload(&vendor, &50_000_000, &1, &1_797_568_000, &0);
        let sig_c1 = sign_bytes(&sk, &payload_c1, CTX_TREASURY);

        c2.release_treasury(
            &vendor,
            &50_000_000,
            &1,
            &1_797_568_000,
            &0,
            &BytesN::from_array(&env, &sig_c1),
        );
    }
}
