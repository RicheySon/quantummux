#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol};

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

#[contract]
pub struct SecondaryOracle;

#[contractimpl]
impl SecondaryOracle {
    /// SEP-40 compatible secondary oracle feed (synced with Pyth/external FX rates for dual-oracle validation).
    pub fn init(env: Env, admin: Address, decimals: u32) {
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Decimals, &decimals);
    }

    pub fn set_price(env: Env, symbol: Symbol, price: i128, timestamp: u64) {
        let admin: Address = env.storage().instance().get(&DataKey::Admin).unwrap();
        admin.require_auth();
        let ts = if timestamp == 0 {
            env.ledger().timestamp()
        } else {
            timestamp
        };
        env.storage()
            .persistent()
            .set(&DataKey::Price(symbol), &PriceData { price, timestamp: ts });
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
