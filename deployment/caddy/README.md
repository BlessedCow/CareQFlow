# Locked Caddy build

The Go module and checksum files pin the dependency graph for CareQFlow's custom Caddy 2.11.9 build. The build uses Go 1.27.5 and the `nobadger,nomysql,nopgx` tags. The Smallstep certificates pseudo-version is deliberately pinned; do not replace it with an unreviewed version.

Run `build-verified.ps1` with a new output directory and `-Target windows` or `-Target linux` (amd64). The script builds from copies of the checked-in manifests, rejects changes to them, verifies module checksums, rejects obsolete go-jose v3 and OpenPGP packages, and fails on nonzero binary scanner exit status. No vulnerability exceptions are configured. Preserve the output directory, including the build metadata, package inventory, scan report and checksum. Re-run the scanner before release with an up-to-date vulnerability database.

Windows release CI uses this build and checks the staged binary hash. Linux packaging uses the same locked build for linux/amd64, verifies its staged hash, and installs the bundled executable. Installed-service compatibility and the actual installed hash must still be checked on the target distribution.

The module manifests describe dependencies, not complete third-party license notices. Review the licenses and redistribution requirements of the actual packaged components before distribution.
