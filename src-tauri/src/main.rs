#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if gamer_switcher_lib::try_handle_cli_args() {
        return;
    }
    gamer_switcher_lib::run()
}
