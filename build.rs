fn main() {
    println!("cargo:rerun-if-changed=native/pw_vmic.c");
    println!("cargo:rerun-if-changed=native/pw_vmic.h");
    println!("cargo:rerun-if-changed=native/pw_vmic_mock.c");
    println!("cargo:rerun-if-env-changed=FISH_VMIC_MOCK_BUILD");

    let mut build = cc::Build::new();
    build.include("native").flag_if_supported("-std=c11").warnings(true);

    if std::env::var("FISH_VMIC_MOCK_BUILD").as_deref() == Ok("1") {
        println!("cargo:warning=Building with mock PipeWire C stub (FISH_VMIC_MOCK_BUILD=1)");
        build.file("native/pw_vmic_mock.c");
        build.compile("pw_vmic");
        return;
    }

    let pw = pkg_config::Config::new()
        .probe("libpipewire-0.3")
        .expect("Failed to find libpipewire-0.3 via pkg-config. Enter `nix develop` on NixOS or install pipewire-dev.");

    for inc in &pw.include_paths {
        build.include(inc);
    }

    build.file("native/pw_vmic.c");
    build.compile("pw_vmic");

    println!("cargo:rustc-link-lib=m");
    println!("cargo:rustc-link-lib=pthread");
}
