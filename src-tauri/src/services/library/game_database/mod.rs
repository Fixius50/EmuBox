mod dat;
mod repository;
mod sync;

#[cfg(test)]
mod tests;

#[cfg(test)]
pub(crate) fn test_index_lock() -> std::sync::MutexGuard<'static, ()> {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    LOCK.lock().unwrap_or_else(|error| error.into_inner())
}

pub use dat::{canonical_title, normalize_title};
pub use repository::{ensure_local_index, options};
pub use sync::sync_all;

const AUTHORITY: &str = "libretro";
const LICENSE: &str = "CC-BY-SA-4.0";

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}
