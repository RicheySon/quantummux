#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::Hash,
    token, Address, Bytes, BytesN, Env, Vec,
};

const CTX_AUTH: &[u8] = b"QUANTUMMUX_AUTH_V1";
const CTX_TREASURY: &[u8] = b"QUANTUMMUX_V1";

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

fn build_release_message(
    env: &Env,
    recipient: &Address,
    amount: i128,
    invoice_id: u64,
    deadline_ts: u64,
    nonce: u64,
) -> Bytes {
    let mut msg = Bytes::from_slice(env, b"QMUX_RELEASE_V1:");
    msg.append(&Bytes::from_slice(env, &invoice_id.to_be_bytes()));
    msg.append(&Bytes::from_slice(env, &amount.to_be_bytes()));
    msg.append(&Bytes::from_slice(env, &deadline_ts.to_be_bytes()));
    msg.append(&Bytes::from_slice(env, &nonce.to_be_bytes()));
    let recip_str = recipient.to_string();
    let mut buf = [0u8; 64];
    let len = recip_str.len() as usize;
    let slice = &mut buf[..len];
    recip_str.copy_into_slice(slice);
    msg.append(&Bytes::from_slice(env, slice));
    msg
}

fn build_rotate_message(env: &Env, new_key_hash: &BytesN<32>, nonce: u64) -> Bytes {
    let mut msg = Bytes::from_slice(env, b"QMUX_ROTATE_V1:");
    msg.append(&Bytes::from_slice(env, &nonce.to_be_bytes()));
    msg.append(&Bytes::from_slice(env, &new_key_hash.to_array()));
    msg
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

        state.verification_count += 1;
        env.storage().instance().set(&DataKey::State, &state);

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
        let now = env.ledger().timestamp();
        if now > deadline_ts {
            return Err(PqError::DeadlineExpired);
        }
        if nonce != state.nonce {
            return Err(PqError::InvalidNonce);
        }

        let msg = build_release_message(&env, &recipient, amount, invoice_id, deadline_ts, nonce);
        let ctx = Bytes::from_slice(&env, CTX_TREASURY);
        env.crypto()
            .ml_dsa_65_verify(&state.pq_public_key, &msg, &signature, &ctx);

        state.nonce += 1;
        state.total_released += amount;
        state.verification_count += 1;
        env.storage().instance().set(&DataKey::State, &state);

        let token_client = token::Client::new(&env, &state.token);
        token_client.transfer(&env.current_contract_address(), &recipient, &amount);

        TreasuryReleased {
            invoice_id,
            recipient,
            amount,
            nonce,
            timestamp: now,
        }
        .publish(&env);

        Ok(token_client.balance(&env.current_contract_address()))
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
        state.nonce += 1;
        state.verification_count += 1;
        env.storage().instance().set(&DataKey::State, &state);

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
        let mut payload_vec = [0u8; 256];
        let plen = payload.len() as usize;
        payload.copy_into_slice(&mut payload_vec[..plen]);

        let rel_sig = sign_mldsa65(&sk, &payload_vec[..plen], CTX_TREASURY);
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
        sig[100] ^= 0xFF; // Flip bits in ML-DSA-65 signature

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

        let new_hash: BytesN<32> = env.crypto().sha256(&Bytes::from_slice(&env, &pk2)).into();
        let mut rot_msg = [0u8; 15 + 8 + 32];
        rot_msg[..15].copy_from_slice(b"QMUX_ROTATE_V1:");
        rot_msg[15..23].copy_from_slice(&0u64.to_be_bytes());
        rot_msg[23..55].copy_from_slice(&new_hash.to_array());

        let rot_sig = sign_mldsa65(&sk1, &rot_msg, CTX_TREASURY);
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
}
