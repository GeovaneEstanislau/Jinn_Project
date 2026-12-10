# Distribution Responsible — Jinn OS Alpha

<meta name="evidence" content=".github/workflows/release.yml,.github/workflows/boot-qemu.yml,scripts/ci_build.sh,docs/devlog/2026-12-02.md,docs/devlog/2026-12-03.md">

> [!IMPORTANT]
> Jinn OS is alpha software and is not validated on real hardware. Distribution is limited to isolated virtual machines until maintainers approve hardware evidence. The FAT32 example disk contains no user data.

## Channel status

The table records links and verifiable submission facts available in this repository. “Not verified” means that no account, policy acceptance, signing identity, or published listing was confirmed for the project.

| Channel | Audience / purpose | Accepted format | Verified requirements | AI policy / moderation | Signing or provenance | Status |
|---|---|---|---|---|---|---|
| [GitHub Releases](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository) | Open-source developers and CI users | GitHub release, ISO, raw disk, checksums | Maintainer account and repository permissions | GitHub platform terms; project-specific policy not verified | Repository commit/tag and SHA-256 file | Implemented as draft/pre-release |
| [FossHub](https://www.fosshub.com/) | Open-source desktop/server users | Publisher-specific packages/artifacts; exact Jinn ISO acceptance not verified | Publisher/account application and channel submission rules | Channel policy not verified from a signed Jinn account | Signing requirements not verified | Not submitted; not verified |
| [SourceForge](https://sourceforge.net/create/) | Open-source catalog users | Project files and release metadata; exact Jinn package acceptance not verified | Project creation/maintainer identity and hosting rules | AI submission/moderation policy not verified | Signing requirements not verified | Not submitted; not verified |
| [Softonic](https://authors.softonic.com/) | General software directory users | Publisher submission portal; exact Jinn ISO/package acceptance not verified | Publisher account and software submission requirements | AI policy and malware-review process not verified | Signing requirements not verified | Not submitted; not verified |
| [Reddit OSDev](https://www.reddit.com/r/osdev/) | Operating-system developers | Text/post or link to reproducible evidence | Subreddit rules and community moderation | AI-assisted disclosure and local posting rules must be checked | No package signing implied | Not submitted; not verified |
| [Rust Community](https://www.rust-lang.org/community) | Rust developers | Forum/community post with source links | Community-specific rules | AI-assisted disclosure where required; not verified | No package signing implied | Not submitted; not verified |

## First release controls

1. Release workflow triggers only for `v*` tags or manual dispatch.
2. `jinn.iso`, `disk.img`, and `SHA256SUMS` are built from `scripts/ci_build.sh`.
3. The GitHub release is always created with `--draft --prerelease`.
4. Publishing or changing it to a public release requires explicit maintainer approval.
5. No secret or broadcast setting is read or modified by this workflow.

## Disk safety

`disk.img` is generated as an example FAT32/virtual disk and must not contain real user files. Jinn OS runs disk write autotests; never attach a disk or physical ATA device containing data that may need to remain intact.

## Responsible publication

Do not claim a listing, audience, signing status, AI-policy compliance, or malware review until it is confirmed from the destination's official account or published policy.
