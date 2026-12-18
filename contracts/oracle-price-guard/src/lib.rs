#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, Address,
    Env, Symbol,
};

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

#[contractclient(name = "Sep40OracleClient")]
pub trait Sep40Oracle {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum OracleError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    CircuitBreakerPaused = 3,
    MissingPrimaryPrice = 4,
    MissingSecondaryPrice = 5,
    InvalidPrice = 6,
    StalePrimaryPrice = 7,
    StaleSecondaryPrice = 8,
    SpreadExceeded = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardConfig {
    pub admin: Address,
    pub primary_oracle: Address,
    pub secondary_oracle: Address,
    pub max_staleness_secs: u64,
    pub max_spread_bps: u32,
    pub paused: bool,
}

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

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceGuardChecked {
    #[topic]
    pub asset: Symbol,
    pub median_price: i128,
    pub spread_bps: u32,
    pub checked_at: u64,
}

#[contract]
pub struct OraclePriceGuard;

#[contractimpl]
impl OraclePriceGuard {
    pub fn init(
        env: Env,
        admin: Address,
        primary_oracle: Address,
        secondary_oracle: Address,
        max_staleness_secs: u64,
        max_spread_bps: u32,
    ) -> Result<GuardConfig, OracleError> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(OracleError::AlreadyInitialized);
        }
        admin.require_auth();
        let cfg = GuardConfig {
            admin,
            primary_oracle,
            secondary_oracle,
            max_staleness_secs,
            max_spread_bps,
            paused: false,
        };
        env.storage().instance().set(&DataKey::Config, &cfg);
        Ok(cfg)
    }

    /// Queries both SEP-40 oracles (e.g. Reflector + Pyth/secondary feed), enforces freshness and
    /// maximum bps deviation, and returns the conservative median price.
    pub fn check_price(env: Env, asset_symbol: Symbol) -> Result<GuardedPrice, OracleError> {
        let cfg: GuardConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(OracleError::NotInitialized)?;

        if cfg.paused {
            return Err(OracleError::CircuitBreakerPaused);
        }

        let now = env.ledger().timestamp();
        let primary_client = Sep40OracleClient::new(&env, &cfg.primary_oracle);
        let secondary_client = Sep40OracleClient::new(&env, &cfg.secondary_oracle);

        let p1 = primary_client
            .lastprice(&Asset::Other(asset_symbol.clone()))
            .ok_or(OracleError::MissingPrimaryPrice)?;
        let p2 = secondary_client
            .lastprice(&Asset::Other(asset_symbol.clone()))
            .ok_or(OracleError::MissingSecondaryPrice)?;

        if p1.price <= 0 || p2.price <= 0 {
            return Err(OracleError::InvalidPrice);
        }
        if now.saturating_sub(p1.timestamp) > cfg.max_staleness_secs {
            return Err(OracleError::StalePrimaryPrice);
        }
        if now.saturating_sub(p2.timestamp) > cfg.max_staleness_secs {
            return Err(OracleError::StaleSecondaryPrice);
        }

        let (min_p, max_p) = if p1.price <= p2.price {
            (p1.price, p2.price)
        } else {
            (p2.price, p1.price)
        };
        let diff = max_p - min_p;
        let spread_bps = ((diff * 10_000) / min_p) as u32;
        if spread_bps > cfg.max_spread_bps {
            return Err(OracleError::SpreadExceeded);
        }

        let median_price = (p1.price + p2.price) / 2;

        PriceGuardChecked {
            asset: asset_symbol.clone(),
            median_price,
            spread_bps,
            checked_at: now,
        }
        .publish(&env);

        Ok(GuardedPrice {
            asset: asset_symbol,
            median_price,
            primary_price: p1.price,
            secondary_price: p2.price,
            spread_bps,
            primary_timestamp: p1.timestamp,
            secondary_timestamp: p2.timestamp,
            checked_at: now,
        })
    }

    pub fn set_circuit_breaker(env: Env, paused: bool) -> Result<GuardConfig, OracleError> {
        let mut cfg: GuardConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(OracleError::NotInitialized)?;
        cfg.admin.require_auth();
        cfg.paused = paused;
        env.storage().instance().set(&DataKey::Config, &cfg);
        Ok(cfg)
    }

    pub fn update_config(
        env: Env,
        max_staleness_secs: u64,
        max_spread_bps: u32,
    ) -> Result<GuardConfig, OracleError> {
        let mut cfg: GuardConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(OracleError::NotInitialized)?;
        cfg.admin.require_auth();
        cfg.max_staleness_secs = max_staleness_secs;
        cfg.max_spread_bps = max_spread_bps;
        env.storage().instance().set(&DataKey::Config, &cfg);
        Ok(cfg)
    }

    pub fn get_config(env: Env) -> Result<GuardConfig, OracleError> {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(OracleError::NotInitialized)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use secondary_oracle::{SecondaryOracle, SecondaryOracleClient};
    use soroban_sdk::{
        symbol_short,
        testutils::{Address as _, Ledger},
    };

    #[test]
    fn test_dual_oracle_pass_and_breakers() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_564_500);

        let admin = Address::generate(&env);
        let o1_id = env.register(SecondaryOracle, ());
        let o2_id = env.register(SecondaryOracle, ());
        let o1 = SecondaryOracleClient::new(&env, &o1_id);
        let o2 = SecondaryOracleClient::new(&env, &o2_id);
        o1.init(&admin, &14);
        o2.init(&admin, &14);

        let usdc = symbol_short!("USDC");
        // 0.9998 vs 1.0002 -> 4 bps spread (under 150 bps limit)
        o1.set_price(&usdc, &99_980_000_000_000, &1_797_564_400);
        o2.set_price(&usdc, &100_020_000_000_000, &1_797_564_450);

        let guard_id = env.register(OraclePriceGuard, ());
        let guard = OraclePriceGuardClient::new(&env, &guard_id);
        guard.init(&admin, &o1_id, &o2_id, &600, &150);

        let res = guard.check_price(&usdc);
        assert_eq!(res.median_price, 100_000_000_000_000);
        assert_eq!(res.spread_bps, 4);

        // Deviated secondary feed -> 500 bps > 150 bps -> SpreadExceeded
        o2.set_price(&usdc, &105_000_000_000_000, &1_797_564_450);
        let err = guard.try_check_price(&usdc);
        assert_eq!(err, Err(Ok(OracleError::SpreadExceeded)));

        // Stale primary feed -> StalePrimaryPrice
        o2.set_price(&usdc, &100_000_000_000_000, &1_797_564_450);
        o1.set_price(&usdc, &100_000_000_000_000, &1_797_560_000);
        let err_stale = guard.try_check_price(&usdc);
        assert_eq!(err_stale, Err(Ok(OracleError::StalePrimaryPrice)));

        // Circuit breaker paused -> CircuitBreakerPaused
        guard.set_circuit_breaker(&true);
        let err_paused = guard.try_check_price(&usdc);
        assert_eq!(err_paused, Err(Ok(OracleError::CircuitBreakerPaused)));
    }
}
