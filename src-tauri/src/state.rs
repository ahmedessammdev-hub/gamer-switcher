//! In-memory cache state eliminating repeated disk reads, decryption, Registry scans, and process snapshots.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, RwLock};
use std::time::{Duration, Instant};

use crate::launchers::process::snapshot_running_processes;
use crate::storage::{load_store, save_store};
use crate::types::{AccountsStore, GameInfo, LauncherId, SteamGameDetails};

const PROCESS_TTL: Duration = Duration::from_secs(2);
const GAMES_TTL: Duration = Duration::from_secs(60);

pub struct AppCacheState {
    store: RwLock<Option<AccountsStore>>,
    games_cache: RwLock<HashMap<LauncherId, (Instant, Vec<GameInfo>)>>,
    game_details_cache: RwLock<HashMap<String, SteamGameDetails>>,
    process_cache: Mutex<Option<(Instant, HashSet<String>)>>,
}

impl Default for AppCacheState {
    fn default() -> Self {
        Self::new()
    }
}

impl AppCacheState {
    pub fn new() -> Self {
        Self {
            store: RwLock::new(None),
            games_cache: RwLock::new(HashMap::new()),
            game_details_cache: RwLock::new(HashMap::new()),
            process_cache: Mutex::new(None),
        }
    }

    /// Return cached `AccountsStore` from RAM or load from disk once on cache miss.
    pub fn get_store(&self) -> Result<AccountsStore, String> {
        if let Ok(guard) = self.store.read() {
            if let Some(ref cached) = *guard {
                return Ok(cached.clone());
            }
        }
        let loaded = load_store().map_err(|e| e.to_string())?;
        if let Ok(mut guard) = self.store.write() {
            *guard = Some(loaded.clone());
        }
        Ok(loaded)
    }

    /// Persist `AccountsStore` to disk and refresh RAM cache atomically.
    pub fn save_store(&self, next: &AccountsStore) -> Result<(), String> {
        save_store(next).map_err(|e| e.to_string())?;
        if let Ok(mut guard) = self.store.write() {
            *guard = Some(next.clone());
        }
        Ok(())
    }

    pub fn invalidate_store(&self) {
        if let Ok(mut guard) = self.store.write() {
            *guard = None;
        }
    }

    /// Return a running-processes snapshot cached for 2s so checking all 6 launchers does 1 Win32 call.
    pub fn get_running_processes(&self) -> HashSet<String> {
        if let Ok(mut guard) = self.process_cache.lock() {
            if let Some((ts, ref set)) = *guard {
                if ts.elapsed() < PROCESS_TTL {
                    return set.clone();
                }
            }
            let fresh = snapshot_running_processes();
            *guard = Some((Instant::now(), fresh.clone()));
            return fresh;
        }
        snapshot_running_processes()
    }

    pub fn invalidate_processes(&self) {
        if let Ok(mut guard) = self.process_cache.lock() {
            *guard = None;
        }
    }

    /// Return cached installed games for `launcher` (60s TTL) or compute once via `loader`.
    pub fn get_games_cached<F>(&self, launcher: LauncherId, loader: F) -> Vec<GameInfo>
    where
        F: FnOnce() -> Vec<GameInfo>,
    {
        if let Ok(guard) = self.games_cache.read() {
            if let Some((ts, ref list)) = guard.get(&launcher) {
                if ts.elapsed() < GAMES_TTL {
                    return list.clone();
                }
            }
        }
        let fresh = loader();
        if let Ok(mut guard) = self.games_cache.write() {
            guard.insert(launcher, (Instant::now(), fresh.clone()));
        }
        fresh
    }

    pub fn invalidate_games(&self, launcher: Option<LauncherId>) {
        if let Ok(mut guard) = self.games_cache.write() {
            match launcher {
                Some(l) => {
                    guard.remove(&l);
                }
                None => {
                    guard.clear();
                }
            }
        }
    }

    pub fn get_game_details(&self, app_id: &str) -> Option<SteamGameDetails> {
        self.game_details_cache
            .read()
            .ok()
            .and_then(|g| g.get(app_id).cloned())
    }

    pub fn put_game_details(&self, app_id: String, details: SteamGameDetails) {
        if let Ok(mut guard) = self.game_details_cache.write() {
            guard.insert(app_id, details);
        }
    }
}
