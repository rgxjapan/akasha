#!/usr/bin/env bash
# Cross-builds the Windows x64 app and its NSIS installer from macOS / Linux.
#
# One-time setup:
#   macOS:  brew install mingw-w64 makensis
#   Linux:  apt install mingw-w64 nsis
#   rustup target add x86_64-pc-windows-gnu
#   npm install
#
# On Windows itself none of this is needed: just run `npm run tauri:build`.
#
# The build needs roughly 2.5 GB. To keep it off the system disk, point Cargo elsewhere:
#   CARGO_TARGET_DIR=/Volumes/SomeDisk/akasha-target ./scripts/build-windows.sh
set -euo pipefail
cd "$(dirname "$0")/.."

TARGET=x86_64-pc-windows-gnu
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-gcc
export CC_x86_64_pc_windows_gnu=x86_64-w64-mingw32-gcc
export CXX_x86_64_pc_windows_gnu=x86_64-w64-mingw32-g++
export AR_x86_64_pc_windows_gnu=x86_64-w64-mingw32-ar
# Link the MinGW runtime (libgcc, libstdc++, winpthread) statically so the app ships as a
# single exe plus WebView2Loader.dll, with no MinGW DLLs to redistribute.
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS="-C target-feature=+crt-static ${EXTRA_RUSTFLAGS:-}"
export CXXSTDLIB_x86_64_pc_windows_gnu="static=stdc++"

npx tauri build --target "$TARGET" "$@"

echo
echo "Installer:"
ls -lh "${CARGO_TARGET_DIR:-src-tauri/target}/$TARGET/release/bundle/nsis/"*.exe
