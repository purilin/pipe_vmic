{
  description = "pipe-vmic — FishAudio Virtual Microphone in Rust (libpipewire-0.3 + React/Framer Motion Web UI + Wayland Overlay + Codex-style TUI + WiVRn)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = { self, nixpkgs, flake-utils }:
    let
      mkPackage = pkgs:
        pkgs.rustPlatform.buildRustPackage {
          pname = "pipe-vmic";
          version = "1.0.0";
          src = ./.;
          cargoLock.lockFile = ./Cargo.lock;

          nativeBuildInputs = [
            pkgs.pkg-config
            pkgs.makeWrapper
          ];

          buildInputs = [
            pkgs.pipewire
            pkgs.pipewire.dev
          ];

          postInstall = ''
            wrapProgram $out/bin/pipe-vmic \
              --prefix PATH : ${pkgs.lib.makeBinPath [
                pkgs.pipewire
                pkgs.wireplumber
                pkgs.ffmpeg-headless
                pkgs.xdg-utils
              ]}
          '';

          meta = with pkgs.lib; {
            description = "Native PipeWire virtual microphone with Fish Audio TTS/ASR, animated Web UI, Codex-style TUI, and WiVRn routing";
            homepage = "https://github.com/purilin/pipe_vmic";
            mainProgram = "pipe-vmic";
            platforms = platforms.linux;
          };
        };

      mkOverlayPackage = pkgs:
        pkgs.stdenv.mkDerivation {
          pname = "pipe-vmic-overlay";
          version = "1.0.0";
          src = ./native;

          nativeBuildInputs = [
            pkgs.pkg-config
            pkgs.makeWrapper
          ];

          buildInputs = [
            pkgs.gtk4
            pkgs.gtk4-layer-shell
            pkgs.webkitgtk_6_0
            pkgs.glib-networking
          ];

          buildPhase = ''
            $CC -O2 -Wall -Wextra \
              $(pkg-config --cflags gtk4 gtk4-layer-shell-0 webkitgtk-6.0) \
              pw_overlay.c \
              $(pkg-config --libs gtk4 gtk4-layer-shell-0 webkitgtk-6.0) \
              -o pipe-vmic-overlay
          '';

          installPhase = ''
            mkdir -p $out/bin
            install -m 755 pipe-vmic-overlay $out/bin/pipe-vmic-overlay
            wrapProgram $out/bin/pipe-vmic-overlay \
              --prefix LD_PRELOAD : "${pkgs.gtk4-layer-shell}/lib/libgtk4-layer-shell.so" \
              --set-default WEBKIT_DISABLE_DMABUF_RENDERER 1 \
              --set-default WEBKIT_DISABLE_COMPOSITING_MODE 1 \
              --set-default GSK_RENDERER cairo \
              --prefix GIO_EXTRA_MODULES : "${pkgs.glib-networking}/lib/gio/modules"
          '';

          meta = with pkgs.lib; {
            description = "Native Wayland wlr-layer-shell Spotlight overlay for pipe-vmic";
            homepage = "https://github.com/purilin/pipe_vmic";
            mainProgram = "pipe-vmic-overlay";
            platforms = platforms.linux;
          };
        };

      mkModuleOptions = { lib, pkgs }: {
        enable = lib.mkEnableOption "pipe-vmic persistent PipeWire virtual microphone & CLI";

        package = lib.mkOption {
          type = lib.types.package;
          default = self.packages.${pkgs.stdenv.hostPlatform.system}.pipe-vmic;
          defaultText = lib.literalExpression "inputs.pipe-vmic.packages.\${pkgs.system}.pipe-vmic";
          description = "The core pipe-vmic package (CLI + PipeWire virtual mic daemon).";
        };

        webUi = {
          enable = lib.mkOption {
            type = lib.types.bool;
            default = false;
            description = "Whether to enable the local Web UI HTTP server (http://127.0.0.1:<port>). When false, pipe-vmic runs as a lightweight headless PipeWire virtual microphone daemon (unless overlay.enable is true).";
          };

          port = lib.mkOption {
            type = lib.types.port;
            default = 17420;
            description = "Local TCP port for the pipe-vmic Web UI / local API (binds to 127.0.0.1).";
          };

          openBrowser = lib.mkOption {
            type = lib.types.bool;
            default = false;
            description = "Whether to automatically open the Web UI in the default browser when the service starts.";
          };
        };

        overlay = {
          enable = lib.mkOption {
            type = lib.types.bool;
            default = false;
            description = "Whether to install pipe-vmic-overlay and run a pre-warmed Wayland wlr-layer-shell overlay daemon (0ms toggle via `pipe-vmic overlay` or `pipe-vmic-overlay`).";
          };

          package = lib.mkOption {
            type = lib.types.package;
            default = self.packages.${pkgs.stdenv.hostPlatform.system}.pipe-vmic-overlay;
            defaultText = lib.literalExpression "inputs.pipe-vmic.packages.\${pkgs.system}.pipe-vmic-overlay";
            description = "The native Wayland overlay package (GTK4 + gtk4-layer-shell + WebKitGTK 6.0).";
          };
        };

        # Legacy top-level options kept for backwards compatibility
        port = lib.mkOption {
          type = lib.types.nullOr lib.types.port;
          default = null;
          description = "Legacy alias for webUi.port (if set, overrides webUi.port).";
        };

        openBrowser = lib.mkOption {
          type = lib.types.nullOr lib.types.bool;
          default = null;
          description = "Legacy alias for webUi.openBrowser (if set, overrides webUi.openBrowser).";
        };

        wivrn = lib.mkOption {
          type = lib.types.bool;
          default = false;
          description = "Whether to automatically enable WiVRn / VRChat audio routing mode on startup.";
        };

        environmentFile = lib.mkOption {
          type = lib.types.nullOr lib.types.path;
          default = null;
          example = "/run/secrets/fish-audio.env";
          description = "Optional systemd EnvironmentFile path (e.g. from sops-nix or agenix) containing FISH_API_KEY=...";
        };

        extraArgs = lib.mkOption {
          type = lib.types.listOf lib.types.str;
          default = [ ];
          description = "Additional CLI arguments appended to the pipe-vmic service command.";
        };
      };

      resolvePort = cfg: if cfg.port != null then cfg.port else cfg.webUi.port;
      resolveOpenBrowser = cfg: if cfg.openBrowser != null then cfg.openBrowser else cfg.webUi.openBrowser;

      mkExecStart = { lib, cfg }:
        let
          needsHttp = cfg.webUi.enable || cfg.overlay.enable;
          port = resolvePort cfg;
          openBrowser = resolveOpenBrowser cfg;
          args =
            if needsHttp then
              [
                (lib.getExe cfg.package)
                "web"
                "--port"
                (toString port)
              ]
              ++ lib.optionals (!cfg.webUi.enable && cfg.overlay.enable) [ "--overlay-only" ]
              ++ lib.optionals (!(cfg.webUi.enable && openBrowser)) [ "--no-open" ]
              ++ lib.optionals cfg.wivrn [ "--wivrn" ]
              ++ cfg.extraArgs
            else
              [
                (lib.getExe cfg.package)
                "daemon"
              ]
              ++ lib.optionals cfg.wivrn [ "--wivrn" ]
              ++ cfg.extraArgs;
        in
        lib.escapeShellArgs args;

      mkOverlayExecStart = { lib, cfg }:
        lib.escapeShellArgs [
          (lib.getExe cfg.overlay.package)
          "--daemon"
          "--port"
          (toString (resolvePort cfg))
        ];

      perSystem = flake-utils.lib.eachDefaultSystem (system:
        let
          pkgs = import nixpkgs { inherit system; };
          pkg = mkPackage pkgs;
          overlayPkg = mkOverlayPackage pkgs;
        in
        {
          packages = {
            pipe-vmic = pkg;
            pipe-vmic-overlay = overlayPkg;
            default = pkg;
          };

          apps = {
            default = {
              type = "app";
              program = "${pkg}/bin/pipe-vmic";
            };
            overlay = {
              type = "app";
              program = "${overlayPkg}/bin/pipe-vmic-overlay";
            };
          };

          devShells.default = pkgs.mkShell {
            name = "pipe-vmic-dev";

            nativeBuildInputs = [
              pkgs.rustc
              pkgs.cargo
              pkgs.gcc
              pkgs.pkg-config
              pkgs.nodejs
            ];

            buildInputs = [
              pkgs.pipewire
              pkgs.pipewire.dev
              pkgs.wireplumber
              pkgs.ffmpeg-headless
              pkgs.xdg-utils
              pkgs.gtk4
              pkgs.gtk4-layer-shell
              pkgs.webkitgtk_6_0
              pkgs.glib-networking
            ];

            shellHook = ''
              export PATH="$PWD/bin:$PWD/target/release:$PWD/target/debug:$PATH"
              echo ""
              echo "pipe-vmic v1.0.0 (Rust + React/Framer Motion Web UI + Wayland Overlay + Codex TUI)"
              echo "  纯虚拟麦后台:     pipe-vmic daemon"
              echo "  启动 Web UI:      pipe-vmic web        (默认 http://127.0.0.1:17420)"
              echo "  Wayland Overlay:  pipe-vmic overlay"
              echo "  Codex 风格 TUI:   pipe-vmic tui"
              echo "  免费测试虚拟麦:   pipe-vmic test-mic"
              echo "  前端热更新开发:   cd web && npm install && npm run dev"
              echo "  前端重新打包:     cd web && npm run build"
              echo ""
            '';
          };
        }
      );
    in
    perSystem // {
      overlays.default = final: _prev: {
        pipe-vmic = mkPackage final;
        pipe-vmic-overlay = mkOverlayPackage final;
      };

      homeManagerModules.default = { config, lib, pkgs, ... }:
        let
          cfg = config.services.pipe-vmic;
        in
        {
          options.services.pipe-vmic = mkModuleOptions { inherit lib pkgs; };

          config = lib.mkIf cfg.enable {
            home.packages =
              [ cfg.package ]
              ++ lib.optionals cfg.overlay.enable [ cfg.overlay.package ];

            systemd.user.services = {
              pipe-vmic = {
                Unit = {
                  Description = "pipe-vmic — FishAudio PipeWire Virtual Microphone Daemon";
                  After = [ "pipewire.service" "wireplumber.service" ];
                  Wants = [ "pipewire.service" "wireplumber.service" ];
                };

                Service = {
                  ExecStart = mkExecStart { inherit lib cfg; };
                  Restart = "on-failure";
                  RestartSec = 2;
                } // lib.optionalAttrs (cfg.environmentFile != null) {
                  EnvironmentFile = cfg.environmentFile;
                };

                Install = {
                  WantedBy = [ "default.target" ];
                };
              };
            } // lib.optionalAttrs cfg.overlay.enable {
              pipe-vmic-overlay = {
                Unit = {
                  Description = "pipe-vmic-overlay — Pre-warmed Wayland Spotlight Overlay";
                  After = [ "pipe-vmic.service" "graphical-session.target" ];
                  Wants = [ "pipe-vmic.service" ];
                  PartOf = [ "graphical-session.target" ];
                };

                Service = {
                  ExecStart = mkOverlayExecStart { inherit lib cfg; };
                  Restart = "on-failure";
                  RestartSec = 2;
                };

                Install = {
                  WantedBy = [ "graphical-session.target" ];
                };
              };
            };
          };
        };

      nixosModules.default = { config, lib, pkgs, ... }:
        let
          cfg = config.services.pipe-vmic;
        in
        {
          options.services.pipe-vmic = mkModuleOptions { inherit lib pkgs; };

          config = lib.mkIf cfg.enable {
            environment.systemPackages =
              [ cfg.package ]
              ++ lib.optionals cfg.overlay.enable [ cfg.overlay.package ];

            systemd.user.services = {
              pipe-vmic = {
                description = "pipe-vmic — FishAudio PipeWire Virtual Microphone Daemon";
                after = [ "pipewire.service" "wireplumber.service" ];
                wants = [ "pipewire.service" "wireplumber.service" ];
                wantedBy = [ "default.target" ];

                serviceConfig = {
                  ExecStart = mkExecStart { inherit lib cfg; };
                  Restart = "on-failure";
                  RestartSec = 2;
                } // lib.optionalAttrs (cfg.environmentFile != null) {
                  EnvironmentFile = cfg.environmentFile;
                };
              };
            } // lib.optionalAttrs cfg.overlay.enable {
              pipe-vmic-overlay = {
                description = "pipe-vmic-overlay — Pre-warmed Wayland Spotlight Overlay";
                after = [ "pipe-vmic.service" "graphical-session.target" ];
                wants = [ "pipe-vmic.service" ];
                partOf = [ "graphical-session.target" ];
                wantedBy = [ "graphical-session.target" ];

                serviceConfig = {
                  ExecStart = mkOverlayExecStart { inherit lib cfg; };
                  Restart = "on-failure";
                  RestartSec = 2;
                };
              };
            };
          };
        };
    };
}
