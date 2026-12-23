use crate::errors::EmuBoxError;
use crate::models::GameEmulatorAssociation;
use crate::services::CompatibilityService;

#[tauri::command]
pub async fn get_game_associations(
    game_id: String,
) -> Result<Vec<GameEmulatorAssociation>, EmuBoxError> {
    super::blocking(move || CompatibilityService::get_game_associations(game_id)).await
}

#[tauri::command]
pub async fn set_game_association(association: GameEmulatorAssociation) -> Result<(), EmuBoxError> {
    super::blocking(move || CompatibilityService::set_game_association(association)).await
}

#[tauri::command]
pub async fn remove_game_association(
    game_id: String,
    emulator_id: String,
) -> Result<(), EmuBoxError> {
    super::blocking(move || CompatibilityService::remove_game_association(game_id, emulator_id))
        .await
}
