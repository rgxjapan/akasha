// Vendored copy of unrar_sys 0.5.8 with one change: the upstream build script inspects the HOST
// platform (cfg!(windows)), so cross-compiling for Windows from macOS / Linux skipped the
// Windows-only source file and linked the wrong system libraries. This version looks at the
// TARGET instead; everything else is unchanged.
fn main() {
    let target = |key: &str| std::env::var(key).unwrap_or_default();
    let target_windows = target("CARGO_CFG_TARGET_OS") == "windows";
    let target_gnu = target("CARGO_CFG_TARGET_ENV") == "gnu";
    // Cargo does not always surface crt-static through CARGO_CFG_TARGET_FEATURE for windows-gnu,
    // so also look at the rustflags that will be used for the target.
    let crt_static = target("CARGO_CFG_TARGET_FEATURE").split(',').any(|f| f == "crt-static")
        || target("CARGO_ENCODED_RUSTFLAGS").contains("+crt-static");

    if target_windows {
        println!("cargo:rustc-link-lib=powrprof");
        println!("cargo:rustc-link-lib=shell32");
        if target_gnu {
            // With a static MinGW runtime (crt-static) the Rust standard library already links
            // winpthreads statically; pulling in the DLL import library as well would define
            // every pthread symbol twice. (libstdc++ is linked from src/lib.rs.)
            if !crt_static {
                println!("cargo:rustc-link-lib=pthread");
            }
        }
    } else {
        println!("cargo:rustc-link-lib=pthread");
    }
    let files: Vec<String> = [
        "strlist",
        "strfn",
        "pathfn",
        "smallfn",
        "global",
        "file",
        "filefn",
        "filcreat",
        "archive",
        "arcread",
        "unicode",
        "system",
        "isnt",
        "crypt",
        "crc",
        "rawread",
        "encname",
        "match",
        "timefn",
        "rdwrfn",
        "consio",
        "options",
        "errhnd",
        "rarvm",
        "secpassword",
        "rijndael",
        "getbits",
        "sha1",
        "sha256",
        "blake2s",
        "hash",
        "extinfo",
        "extract",
        "volume",
        "list",
        "find",
        "unpack",
        "headers",
        "threadpool",
        "rs16",
        "cmddata",
        "ui",
        "filestr",
        "scantree",
        "dll",
        "qopen",
    ]
    .iter()
    .filter(|&&s| s != "isnt" || target_windows)
    .map(|&s| format!("vendor/unrar/{s}.cpp"))
    .collect();
    cc::Build::new()
        .cpp(true) // Switch to C++ library compilation.
        .opt_level(2)
        .std("c++14")
        // by default cc crate tries to link against dynamic stdlib, which causes problems on windows-gnu target
        .cpp_link_stdlib(None)
        .warnings(false)
        .extra_warnings(false)
        .flag_if_supported("-stdlib=libc++")
        .flag_if_supported("-fPIC")
        .flag_if_supported("-Wno-switch")
        .flag_if_supported("-Wno-parentheses")
        .flag_if_supported("-Wno-macro-redefined")
        .flag_if_supported("-Wno-dangling-else")
        .flag_if_supported("-Wno-logical-op-parentheses")
        .flag_if_supported("-Wno-unused-parameter")
        .flag_if_supported("-Wno-unused-variable")
        .flag_if_supported("-Wno-unused-function")
        .flag_if_supported("-Wno-missing-braces")
        .flag_if_supported("-Wno-unknown-pragmas")
        .flag_if_supported("-Wno-deprecated-declarations")
        .define("_FILE_OFFSET_BITS", Some("64"))
        .define("_LARGEFILE_SOURCE", None)
        .define("RAR_SMP", None)
        .define("RARDLL", None)
        .files(&files)
        .compile("libunrar.a");
}
