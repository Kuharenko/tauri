// Не відкривати консольне вікно у Windows-релізі (на macOS не впливає)
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    med_archive_lib::run()
}
