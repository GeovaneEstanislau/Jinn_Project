#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

checkout_pinned() {
    local url="$1"
    local destination="$2"
    local revision="$3"
    if [[ -e "$destination" ]]; then
        printf 'Refusing to overwrite existing dependency path: %s\n' "$destination" >&2
        exit 1
    fi
    git init "$destination"
    git -C "$destination" remote add origin "$url"
    git -C "$destination" fetch --depth 1 origin "$revision"
    git -C "$destination" checkout --detach FETCH_HEAD
    test "$(git -C "$destination" rev-parse HEAD)" = "$revision"
}

checkout_pinned \
    "https://github.com/GeovaneEstanislau/Aladdin.git" \
    "$ROOT/../Aladdin" \
    "c758decc99a25daa0ed888c41fbecb9ed7ad0f5a"
checkout_pinned \
    "https://github.com/GeovaneEstanislau/jhcs-rs.git" \
    "$ROOT/../jhcs-rs" \
    "1f02000b6cd9b0a7817e0f3f8cc6ec860fe6a7b2"
checkout_pinned \
    "https://github.com/limine-bootloader/limine.git" \
    "$ROOT/limine" \
    "aad3edd370955449717a334f0289dee10e2c5f01"

make -C "$ROOT/limine"
make -C "$ROOT" kernel

export RUSTFLAGS="-C link-arg=-no-pie -C link-arg=-Ttext=0x400000"

build_app() {
    local app="$1"
    local output_name="$2"
    local module_name="$3"
    (cd "$ROOT/apps/$app" &&
        cargo +nightly build --release --target x86_64-unknown-none)
    local output="$ROOT/apps/$app/target/x86_64-unknown-none/release/$output_name"
    if [[ ! -s "$output" ]]; then
        output="$ROOT/apps/$app/target/x86_64-jinn-user/release/$output_name"
    fi
    test -s "$output"
    cp "$output" "$ROOT/iso_root/apps/$module_name"
}

mkdir -p "$ROOT/iso_root/apps"
build_app ola-mundo ola-mundo ola-mundo.elf
cp "$ROOT/iso_root/apps/ola-mundo.elf" "$ROOT/iso_root/apps/browser.elf"
build_app ola-grafico ola-grafico ola-grafico.elf
build_app contador contador contador.elf
build_app aladdin-server aladdin-server aladdin-server.elf
cp "$ROOT/iso_root/apps/aladdin-server.elf" "$ROOT/iso_root/apps/aladdin.elf"
build_app jhcs-daemon jhcs-daemon jhcs-daemon.elf
cp "$ROOT/iso_root/apps/jhcs-daemon.elf" "$ROOT/iso_root/apps/jhcs.elf"
build_app jhcs-test jhcs-test jhcs-test.elf

unset RUSTFLAGS
make -C "$ROOT" disk
make -C "$ROOT" iso

test -s "$ROOT/jinn.iso"
test -s "$ROOT/disk.img"
printf 'Build complete: jinn.iso (%s bytes), disk.img (%s bytes)\n' \
    "$(stat -c '%s' "$ROOT/jinn.iso")" "$(stat -c '%s' "$ROOT/disk.img")"
