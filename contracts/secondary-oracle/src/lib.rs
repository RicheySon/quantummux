#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Env, Symbol,
};

const INSTANCE_LIFETIME_THRESHOLD: u32 = 17_280;
const INSTANCE_BUMP_AMOUNT: u32 = 518_400;
const PERSISTENT_LIFETIME_THRESHOLD: u32 = 17_280;
const PERSISTENT_BUMP_AMOUNT: u32 = 518_400;
const MAX_DECIMALS: u32 = 18;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum SecondaryOracleError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidPrice = 3,
    InvalidDecimals = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    Decimals,
    Price(Symbol),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceUpdated {
    #[topic]
    pub symbol: Symbol,
    pub price: i128,
    pub timestamp: u64,
}

#[contract]
pub struct SecondaryOracle;

impl SecondaryOracle {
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
impl SecondaryOracle {
    /// SEP-40 compatible secondary oracle feed (synced with external FX rates for dual-oracle validation).
    pub fn init(env: Env, admin: Address, decimals: u32) -> Result<(), SecondaryOracleError> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(SecondaryOracleError::AlreadyInitialized);
        }
        if decimals > MAX_DECIMALS {
            return Err(SecondaryOracleError::InvalidDecimals);
        }
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Decimals, &decimals);
        Self::bump_instance(&env);
        Ok(())
    }

    pub fn set_price(
        env: Env,
        symbol: Symbol,
        price: i128,
        timestamp: u64,
    ) -> Result<(), SecondaryOracleError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(SecondaryOracleError::NotInitialized)?;
        admin.require_auth();
        if price <= 0 {
            return Err(SecondaryOracleError::InvalidPrice);
        }
        let ts = if timestamp == 0 {
            env.ledger().timestamp()
        } else {
            timestamp
        };
        let key = DataKey::Price(symbol.clone());
        env.storage()
            .persistent()
            .set(&key, &PriceData { price, timestamp: ts });
        Self::bump_persistent(&env, &key);
        Self::bump_instance(&env);

        PriceUpdated {
            symbol,
            price,
            timestamp: ts,
        }
        .publish(&env);
        Ok(())
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::Decimals).unwrap_or(14)
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Other(sym) => env.storage().persistent().get(&DataKey::Price(sym)),
            Asset::Stellar(_) => None,
        }
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        symbol_short,
        testutils::{Address as _, Ledger},
    };

    #[test]
    fn test_init_reinit_and_price_validation() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_564_500);

        let admin = Address::generate(&env);
        let attacker = Address::generate(&env);
        let id = env.register(SecondaryOracle, ());
        let client = SecondaryOracleClient::new(&env, &id);

        // Calling set_price before init fails cleanly.
        assert_eq!(
            client.try_set_price(&symbol_short!("USDC"), &100, &0),
            Err(Ok(SecondaryOracleError::NotInitialized))
        );

        // Invalid decimals rejected.
        assert_eq!(
            client.try_init(&admin, &19),
            Err(Ok(SecondaryOracleError::InvalidDecimals))
        );

        client.init(&admin, &14);

        // Re-initialization hijack attempt must be rejected.
        assert_eq!(
            client.try_init(&attacker, &14),
            Err(Ok(SecondaryOracleError::AlreadyInitialized))
        );

        // Zero and negative prices rejected.
        assert_eq!(
            client.try_set_price(&symbol_short!("USDC"), &0, &0),
            Err(Ok(SecondaryOracleError::InvalidPrice))
        );
        assert_eq!(
            client.try_set_price(&symbol_short!("USDC"), &-500, &0),
            Err(Ok(SecondaryOracleError::InvalidPrice))
        );

        // Valid price update succeeds and defaults timestamp to ledger time when 0.
        client.set_price(&symbol_short!("USDC"), &100_000_000_000_000, &0);
        let pd = client
            .lastprice(&Asset::Other(symbol_short!("USDC")))
            .unwrap();
        assert_eq!(pd.price, 100_000_000_000_000);
        assert_eq!(pd.timestamp, 1_797_564_500);
    }

    #[test]
    #[should_panic]
    fn test_unauthorized_set_price_panics() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let id = env.register(SecondaryOracle, ());
        let client = SecondaryOracleClient::new(&env, &id);

        env.mock_all_auths();
        client.init(&admin, &14);

        env.mock_auths(&[]);
        client.set_price(&symbol_short!("USDC"), &100_000_000_000_000, &0);
    }
}
