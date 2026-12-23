use crate::errors::EmuBoxError;
use crate::models::BiosStatus;
use crate::services::BiosService;

#[tauri::command]
pub async fn get_bios_requirements() -> Result<BiosStatus, EmuBoxError> {
    super::blocking(BiosService::get_bios_requirements).await
}

#[tauri::command]
pub async fn scan_bios() -> Result<BiosStatus, EmuBoxError> {
    super::blocking(BiosService::scan_bios).await
}
