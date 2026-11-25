// No console window beside the panel in Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    ignis_desktop::run();
}
