use crate::errors::EmuBoxError;
use crate::models::{LaunchGameRequest, LaunchResult, ProcessStatus, RunningGameInfo};
use crate::services::ProcessService;

#[tauri::command]
pub async fn launch_game(request: LaunchGameRequest) -> Result<LaunchResult, EmuBoxError> {
    super::blocking(move || {
        crate::services::infrastructure::telemetry::operation("game.launch", "launch", || {
            ProcessService::launch_game(request)
        })
    })
    .await
}

#[tauri::command]
pub async fn stop_game() -> Result<(), EmuBoxError> {
    super::blocking(ProcessService::stop_game).await
}

#[tauri::command]
pub async fn is_game_running() -> Result<bool, EmuBoxError> {
    super::blocking(ProcessService::is_game_running).await
}

#[tauri::command]
pub async fn get_running_game() -> Result<Option<RunningGameInfo>, EmuBoxError> {
    super::blocking(ProcessService::get_running_game).await
}

#[tauri::command]
pub async fn get_process_status() -> Result<ProcessStatus, EmuBoxError> {
    super::blocking(ProcessService::get_process_status).await
}

#[tauri::command]
pub async fn kill_process(pid: u32) -> Result<bool, EmuBoxError> {
    super::blocking(move || ProcessService::kill_process(pid)).await
}
