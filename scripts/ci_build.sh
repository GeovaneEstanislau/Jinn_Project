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
make -C "$ROOT" app
make -C "$ROOT" disk
make -C "$ROOT" iso

test -s "$ROOT/jinn.iso"
test -s "$ROOT/disk.img"
printf 'Build complete: jinn.iso (%s bytes), disk.img (%s bytes)\n' \
    "$(stat -c '%s' "$ROOT/jinn.iso")" "$(stat -c '%s' "$ROOT/disk.img")"
