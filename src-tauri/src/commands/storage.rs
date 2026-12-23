use crate::errors::EmuBoxError;
use crate::models::{StorageInfo, StorageLocation};
use crate::services::StorageService;
use std::collections::HashMap;

#[tauri::command]
pub async fn get_storage_info() -> Result<StorageInfo, EmuBoxError> {
    super::blocking(StorageService::get_storage_info).await
}

#[tauri::command]
pub async fn get_storage_locations() -> Result<HashMap<String, StorageLocation>, EmuBoxError> {
    super::blocking(StorageService::get_storage_locations).await
}
