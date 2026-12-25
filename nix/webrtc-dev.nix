# Fork spike (PATCHES.md, "Fast test builds"): `quark-webrtc` for testing changes,
# built in layers so that a change rebuilds only its own layer:
#
#   deps      every crate in Cargo.lock      rebuilt when Cargo.toml/Cargo.lock change
#   bin       Quark's own crate              rebuilt when src-tauri/ changes
#   frontend  `pnpm build`                   rebuilt when src/ changes
#   wrapper   GStreamer paths, environment   rebuilt when nix/ changes
#
# It gives up what makes `quark-webrtc` slow to build and only matters in a
# release: no LTO, and Quark's own crate is not optimised (its dependencies are).
# The frontend is read from disk (src-tauri/src/disk_assets.rs), because Tauri
# would otherwise compile it into `bin`.
#
# No .desktop file or icons: run it with `nix run`.
{
  lib,
  stdenv,
  rustPlatform,
  cargo,
  rustc,
  cargo-tauri,
  makeWrapper,
  mold,
  nodejs_22,
  pkg-config,
  pnpm_10,
  pnpm_10_latest ? pnpm_10,
  pnpmConfigHook,
  wrapGAppsHook3,
  zstd,
  quark-webrtc,
}:

let
  target = stdenv.hostPlatform.rust.rustcTarget;

  # Both Rust layers have to agree on all of this, or cargo rebuilds the
  # dependencies in `bin`.
  rustLayer = {
    inherit (quark-webrtc) version cargoDeps buildInputs;
    cargoRoot = "src-tauri";
    nativeBuildInputs = [
      rustPlatform.cargoSetupHook
      cargo
      rustc
      mold
      pkg-config
      zstd
    ];
    # Keeps them off Servitor, which is several times slower.
    requiredSystemFeatures = [ "big-parallel" ];
    env = {
      OPENSSL_NO_VENDOR = 1;
      LIBSQLITE3_SYS_USE_PKG_CONFIG = 1;
      CARGO_PROFILE_RELEASE_LTO = "off";
      RUSTFLAGS = "-C link-arg=-fuse-ld=mold";
    };
    # The cdylib and staticlib are for Android and iOS.
    postPatch = ''
      substituteInPlace src-tauri/Cargo.toml --replace-fail \
        'crate-type = ["lib", "cdylib", "staticlib"]' 'crate-type = ["lib"]'
    '';
    # generate_context!() needs a frontend to embed. This one is never shown.
    buildPhase = ''
      runHook preBuild
      mkdir -p dist
      echo "QUARK_DIST_DIR is not set" > dist/index.html
      export CARGO_TARGET_DIR="$NIX_BUILD_TOP/target"
      (
        cd src-tauri
        cargo build --release --bins --offline -j "$NIX_BUILD_CORES" \
          --target ${target} --features webrtc-spike \
          --config profile.release.package.quark.opt-level=0
      )
      runHook postBuild
    '';
    dontStrip = true;
  };

  deps = stdenv.mkDerivation (
    rustLayer
    // {
      pname = "quark-webrtc-dev-deps";
      src = lib.fileset.toSource {
        root = ../.;
        fileset = lib.fileset.unions [
          ../src-tauri/Cargo.toml
          ../src-tauri/Cargo.lock
          ../src-tauri/vendor
        ];
      };
      preBuild = ''
        mkdir -p src-tauri/src
        touch src-tauri/src/lib.rs
        echo 'fn main() {}' | tee src-tauri/src/main.rs > src-tauri/build.rs
      '';
      # One compressed file: cheaper to copy between machines than the tree.
      installPhase = ''
        runHook preInstall
        find "$CARGO_TARGET_DIR" -depth -name '*quark*' -exec rm -r {} +
        mkdir -p $out
        tar -C "$NIX_BUILD_TOP" -c target | zstd -T0 -3 -o $out/target.tar.zst
        runHook postInstall
      '';
    }
  );

  bin = stdenv.mkDerivation (
    rustLayer
    // {
      pname = "quark-webrtc-dev-bin";
      src = lib.fileset.toSource {
        root = ../.;
        fileset = ../src-tauri;
      };
      # One timestamp for everything: cargo rebuilds a crate that is older than
      # one of its dependencies, or than the vendored sources unpacked just now.
      preBuild = ''
        tar -C "$NIX_BUILD_TOP" --zstd -xf ${deps}/target.tar.zst
        touch "$NIX_BUILD_TOP/stamp"
        find "$NIX_BUILD_TOP/target" -exec touch -h -r "$NIX_BUILD_TOP/stamp" {} +
      '';
      installPhase = ''
        runHook preInstall
        install -Dm755 "$CARGO_TARGET_DIR/${target}/release/quark" $out/bin/quark
        runHook postInstall
      '';
    }
  );

  frontend = stdenv.mkDerivation {
    pname = "quark-webrtc-dev-frontend";
    inherit (quark-webrtc) version pnpmDeps;
    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [
        ../index.html
        ../package.json
        ../pnpm-lock.yaml
        ../pnpm-workspace.yaml
        ../tsconfig.json
        ../vite.config.ts
        ../src
      ];
    };
    nativeBuildInputs = [
      nodejs_22
      pnpm_10_latest
      pnpmConfigHook
    ];
    env.QUARK_WEBRTC_SPIKE = 1;
    buildPhase = ''
      runHook preBuild
      pnpm build
      runHook postBuild
    '';
    installPhase = ''
      runHook preInstall
      cp -r dist $out
      runHook postInstall
    '';
    dontFixup = true;
  };
in
stdenv.mkDerivation {
  pname = "quark-webrtc-dev";
  inherit (quark-webrtc) version buildInputs postFixup;
  dontUnpack = true;
  nativeBuildInputs = [
    cargo-tauri.hook # only for the wrapper arguments it adds
    makeWrapper
    wrapGAppsHook3
  ];
  dontTauriBuild = true;
  dontTauriInstall = true;
  dontWrapGApps = true;
  installPhase = ''
    runHook preInstall
    mkdir -p $out/bin
    ln -s ${bin}/bin/quark $out/bin/quark
    runHook postInstall
  '';
  # Defaults, so a run can point QUARK_DIST_DIR at a `pnpm build` of its own.
  preFixup = quark-webrtc.preFixup + ''
    gappsWrapperArgs+=(
      --set-default QUARK_DIST_DIR "${frontend}"
      --set-default QUARK_WEBRTC_SPIKE 1
    )
  '';
  passthru = { inherit deps bin frontend; };
  meta = quark-webrtc.meta // {
    description = "Quark with the WebRTC spike, built fast for testing";
  };
}
