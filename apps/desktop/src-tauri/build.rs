fn main() {
    for name in ["API_URL", "DIRECTORY_URL", "API_HOST_SUFFIXES"] {
        println!("cargo:rerun-if-env-changed=IGNIS_CLIENT_{name}");
    }
    // The app's own commands are denied unless a capability lists them (capabilities/main.json).
    let manifest = tauri_build::AppManifest::new().commands(&[
        "sign_in",
        "sign_out",
        "start_session",
        "stop_session",
        "get_status",
        "send_feedback",
        "get_words",
        "get_reports",
        "get_report",
        "get_digest",
        "get_next_meeting",
        "start_practice",
        "set_say_asked_words",
        "request_sign_in_link",
        "get_me",
        "update_me",
        "get_shared_transcript_consent",
        "show_cards",
        "set_screen_sharing",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("the Tauri build step failed");
}
