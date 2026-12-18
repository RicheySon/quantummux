#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, Address,
    Env, Symbol,
};

const INSTANCE_LIFETIME_THRESHOLD: u32 = 17_280;
const INSTANCE_BUMP_AMOUNT: u32 = 518_400;
const MAX_SPREAD_BPS_LIMIT: u32 = 10_000;
const MAX_DECIMALS: u32 = 18;
const MAX_FUTURE_DRIFT_SECS: u64 = 60;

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
    InvalidConfig = 10,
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

impl OraclePriceGuard {
    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_LIFETIME_THRESHOLD, INSTANCE_BUMP_AMOUNT);
    }

    fn normalize_prices(
        p1: i128,
        d1: u32,
        p2: i128,
        d2: u32,
    ) -> Result<(i128, i128), OracleError> {
        if d1 > MAX_DECIMALS || d2 > MAX_DECIMALS {
            return Err(OracleError::InvalidPrice);
        }
        if d1 == d2 {
            return Ok((p1, p2));
        }
        if d1 > d2 {
            let scale = 10i128
                .checked_pow(d1 - d2)
                .ok_or(OracleError::InvalidPrice)?;
            let p2_scaled = p2.checked_mul(scale).ok_or(OracleError::InvalidPrice)?;
            Ok((p1, p2_scaled))
        } else {
            let scale = 10i128
                .checked_pow(d2 - d1)
                .ok_or(OracleError::InvalidPrice)?;
            let p1_scaled = p1.checked_mul(scale).ok_or(OracleError::InvalidPrice)?;
            Ok((p1_scaled, p2))
        }
    }

    fn is_fresh(now: u64, ts: u64, max_staleness_secs: u64) -> bool {
        if ts > now.saturating_add(MAX_FUTURE_DRIFT_SECS) {
            return false;
        }
        if ts > now {
            return true;
        }
        now - ts <= max_staleness_secs
    }

    fn compute_spread_bps(min_p: i128, max_p: i128) -> Result<u32, OracleError> {
        let diff = max_p.checked_sub(min_p).ok_or(OracleError::InvalidPrice)?;
        if diff == 0 {
            return Ok(0);
        }
        let spread_u128 = match (diff as u128).checked_mul(10_000) {
            Some(num) => num / (min_p as u128),
            None => return Err(OracleError::SpreadExceeded),
        };
        u32::try_from(spread_u128).map_err(|_| OracleError::SpreadExceeded)
    }
}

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
        if primary_oracle == secondary_oracle
            || max_staleness_secs == 0
            || max_spread_bps > MAX_SPREAD_BPS_LIMIT
        {
            return Err(OracleError::InvalidConfig);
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
        Self::bump_instance(&env);
        Ok(cfg)
    }

    /// Queries both SEP-40 oracles (e.g. Reflector + secondary feed), normalizes decimals,
    /// enforces freshness and maximum bps deviation, and returns the conservative median price.
    pub fn check_price(env: Env, asset_symbol: Symbol) -> Result<GuardedPrice, OracleError> {
        let cfg: GuardConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(OracleError::NotInitialized)?;

        if cfg.paused {
            return Err(OracleError::CircuitBreakerPaused);
        }
        Self::bump_instance(&env);

        let now = env.ledger().timestamp();
        let primary_client = Sep40OracleClient::new(&env, &cfg.primary_oracle);
        let secondary_client = Sep40OracleClient::new(&env, &cfg.secondary_oracle);

        let d1 = primary_client.decimals();
        let d2 = secondary_client.decimals();

        let p1 = primary_client
            .lastprice(&Asset::Other(asset_symbol.clone()))
            .ok_or(OracleError::MissingPrimaryPrice)?;
        let p2 = secondary_client
            .lastprice(&Asset::Other(asset_symbol.clone()))
            .ok_or(OracleError::MissingSecondaryPrice)?;

        if p1.price <= 0 || p2.price <= 0 {
            return Err(OracleError::InvalidPrice);
        }
        if !Self::is_fresh(now, p1.timestamp, cfg.max_staleness_secs) {
            return Err(OracleError::StalePrimaryPrice);
        }
        if !Self::is_fresh(now, p2.timestamp, cfg.max_staleness_secs) {
            return Err(OracleError::StaleSecondaryPrice);
        }

        let (norm_p1, norm_p2) = Self::normalize_prices(p1.price, d1, p2.price, d2)?;

        let (min_p, max_p) = if norm_p1 <= norm_p2 {
            (norm_p1, norm_p2)
        } else {
            (norm_p2, norm_p1)
        };
        let spread_bps = Self::compute_spread_bps(min_p, max_p)?;
        if spread_bps > cfg.max_spread_bps {
            return Err(OracleError::SpreadExceeded);
        }

        // Overflow-free midpoint: min_p + (max_p - min_p) / 2
        let median_price = min_p + (max_p - min_p) / 2;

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
            primary_price: norm_p1,
            secondary_price: norm_p2,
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
        Self::bump_instance(&env);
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
        if max_staleness_secs == 0 || max_spread_bps > MAX_SPREAD_BPS_LIMIT {
            return Err(OracleError::InvalidConfig);
        }
        cfg.max_staleness_secs = max_staleness_secs;
        cfg.max_spread_bps = max_spread_bps;
        env.storage().instance().set(&DataKey::Config, &cfg);
        Self::bump_instance(&env);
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

    #[test]
    fn test_decimals_normalization_and_spread_truncation_attack() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_797_564_500);

        let admin = Address::generate(&env);
        let o1_id = env.register(SecondaryOracle, ());
        let o2_id = env.register(SecondaryOracle, ());
        let o1 = SecondaryOracleClient::new(&env, &o1_id);
        let o2 = SecondaryOracleClient::new(&env, &o2_id);

        // Primary has 14 decimals, Secondary has 8 decimals (e.g. Reflector vs Pyth).
        o1.init(&admin, &14);
        o2.init(&admin, &8);

        let xlm = symbol_short!("XLM");
        o1.set_price(&xlm, &10_000_000_000_000, &1_797_564_480); // 0.10 at 14 decimals
        o2.set_price(&xlm, &10_010_000, &1_797_564_490);         // 0.1001 at 8 decimals (10 bps)

        let guard_id = env.register(OraclePriceGuard, ());
        let guard = OraclePriceGuardClient::new(&env, &guard_id);

        // Same oracle for both primary & secondary must be rejected.
        assert_eq!(
            guard.try_init(&admin, &o1_id, &o1_id, &600, &150),
            Err(Ok(OracleError::InvalidConfig))
        );

        guard.init(&admin, &o1_id, &o2_id, &600, &150);

        // Re-init rejected.
        assert_eq!(
            guard.try_init(&admin, &o1_id, &o2_id, &600, &150),
            Err(Ok(OracleError::AlreadyInitialized))
        );

        let res = guard.check_price(&xlm);
        assert_eq!(res.spread_bps, 10);
        assert_eq!(res.median_price, 10_005_000_000_000);

        // Future timestamp beyond drift tolerance must be rejected.
        o1.set_price(&xlm, &10_000_000_000_000, &(1_797_564_500 + 3600));
        assert_eq!(
            guard.try_check_price(&xlm),
            Err(Ok(OracleError::StalePrimaryPrice))
        );

        // u32 truncation bypass attack: min_p = 1, max_p = 429_496_730 (would wrap u32::MAX if cast blindly).
        let o3_id = env.register(SecondaryOracle, ());
        let o4_id = env.register(SecondaryOracle, ());
        let o3 = SecondaryOracleClient::new(&env, &o3_id);
        let o4 = SecondaryOracleClient::new(&env, &o4_id);
        o3.init(&admin, &8);
        o4.init(&admin, &8);
        o3.set_price(&xlm, &1, &1_797_564_490);
        o4.set_price(&xlm, &429_496_730, &1_797_564_490);

        let g2_id = env.register(OraclePriceGuard, ());
        let g2 = OraclePriceGuardClient::new(&env, &g2_id);
        g2.init(&admin, &o3_id, &o4_id, &600, &150);
        assert_eq!(
            g2.try_check_price(&xlm),
            Err(Ok(OracleError::SpreadExceeded))
        );

        // Large values near i128::MAX / 2 must not overflow median_price.
        let huge = i128::MAX / 2 + 1000;
        o3.set_price(&xlm, &huge, &1_797_564_490);
        o4.set_price(&xlm, &(huge + 1000), &1_797_564_490);
        let res_huge = g2.check_price(&xlm);
        assert_eq!(res_huge.median_price, huge + 500);
        assert_eq!(res_huge.spread_bps, 0);
    }
}
