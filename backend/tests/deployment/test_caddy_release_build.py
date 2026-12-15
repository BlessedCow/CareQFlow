from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def test_caddy_release_uses_locked_inputs_without_advisory_exception():
    workflow = (ROOT / ".github/workflows/release-build.yml").read_text(
        encoding="utf-8"
    )
    assert 'go-version: "1.27.5"' in workflow
    assert "build-verified.ps1" in workflow
    assert "GO-2026-5932" not in workflow
    assert "xcaddy build" not in workflow
    assert "-CaddyExecutablePath $env:CADDY_EXECUTABLE" in workflow
    assert "-CaddyExecutableSha256 $env:CADDY_SHA256" in workflow
    assert "$payloadHash -ne $env:CADDY_SHA256" in workflow


def test_caddy_build_locks_verified_dependency_versions():
    directory = ROOT / "deployment/caddy"
    manifest = (directory / "go.mod").read_text(encoding="utf-8")
    for dependency in (
        "go 1.27.5",
        "github.com/caddyserver/caddy/v2 v2.11.9",
        "golang.org/x/net v0.64.0",
        "golang.org/x/crypto v0.60.0",
        "github.com/go-jose/go-jose/v4 v4.1.9",
        "github.com/go-chi/chi/v5 v5.5.0",
        "github.com/klauspost/compress v1.20.2",
        "go.opentelemetry.io/otel v1.47.0",
        "github.com/smallstep/certificates v0.30.3-0.20261105213751-6d5a251fbe01",
    ):
        assert dependency in manifest
    assert "github.com/go-jose/go-jose/v3" not in manifest
    assert (directory / "go.sum").stat().st_size > 0
    assert '"github.com/caddyserver/caddy/v2/modules/standard"' in (
        directory / "main.go"
    ).read_text(encoding="utf-8")


def test_caddy_build_checks_scan_and_prevents_manifest_mutation():
    script = (ROOT / "deployment/caddy/build-verified.ps1").read_text(encoding="utf-8")
    assert "go mod verify" in script
    assert "go build -mod=readonly" in script
    assert "Locked build input changed" in script
    assert "-mode=binary $binary" in script
    assert 'Assert-NativeSuccess $LASTEXITCODE "Binary vulnerability scan"' in script
    assert script.index(
        'Assert-NativeSuccess $LASTEXITCODE "Binary vulnerability scan"'
    ) < script.index(
        '[System.IO.File]::WriteAllText((Join-Path $OutputDirectory "sha256.txt")'
    )


def test_windows_payload_does_not_fall_back_to_old_caddy_archive():
    script = (ROOT / "deployment/windows/installer/build-payload.ps1").read_text(
        encoding="utf-8"
    )
    assert "if (-not $CaddyExecutablePath -or -not $CaddyExecutableSha256)" in script
    assert script.index("A scanned Caddy candidate") < script.index(
        "& $vendorAssetBuilder"
    )
