{
  description = "pipe-vmic — FishAudio Virtual Microphone in Rust (libpipewire-0.3 + React/Framer Motion Web UI + Codex-style TUI + WiVRn)";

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

      mkModuleOptions = { lib, pkgs }: {
        enable = lib.mkEnableOption "pipe-vmic persistent PipeWire virtual microphone & Web UI user service";

        package = lib.mkOption {
          type = lib.types.package;
          default = self.packages.${pkgs.stdenv.hostPlatform.system}.pipe-vmic;
          defaultText = lib.literalExpression "inputs.pipe-vmic.packages.\${pkgs.system}.pipe-vmic";
          description = "The pipe-vmic package to install and run.";
        };

        port = lib.mkOption {
          type = lib.types.port;
          default = 17420;
          description = "Local TCP port for the pipe-vmic Web UI (binds to 127.0.0.1).";
        };

        openBrowser = lib.mkOption {
          type = lib.types.bool;
          default = false;
          description = "Whether to automatically open the Web UI in the default browser when the service starts.";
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
          description = "Additional CLI arguments appended to `pipe-vmic web`.";
        };
      };

      mkExecStart = { lib, cfg }:
        let
          args =
            [
              (lib.getExe cfg.package)
              "web"
              "--port"
              (toString cfg.port)
            ]
            ++ lib.optionals (!cfg.openBrowser) [ "--no-open" ]
            ++ lib.optionals cfg.wivrn [ "--wivrn" ]
            ++ cfg.extraArgs;
        in
        lib.escapeShellArgs args;

      perSystem = flake-utils.lib.eachDefaultSystem (system:
        let
          pkgs = import nixpkgs { inherit system; };
          pkg = mkPackage pkgs;
        in
        {
          packages = {
            pipe-vmic = pkg;
            default = pkg;
          };

          apps.default = {
            type = "app";
            program = "${pkg}/bin/pipe-vmic";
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
            ];

            shellHook = ''
              export PATH="$PWD/bin:$PWD/target/release:$PWD/target/debug:$PATH"
              echo ""
              echo "pipe-vmic v1.0.0 (Rust + React/Framer Motion Web UI + Codex TUI)"
              echo "  启动 Web UI:      pipe-vmic web        (默认 http://127.0.0.1:17420)"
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
      };

      homeManagerModules.default = { config, lib, pkgs, ... }:
        let
          cfg = config.services.pipe-vmic;
        in
        {
          options.services.pipe-vmic = mkModuleOptions { inherit lib pkgs; };

          config = lib.mkIf cfg.enable {
            home.packages = [ cfg.package ];

            systemd.user.services.pipe-vmic = {
              Unit = {
                Description = "pipe-vmic — FishAudio PipeWire Virtual Microphone & Web UI";
                After = [ "pipewire.service" "wireplumber.service" "graphical-session.target" ];
                PartOf = [ "graphical-session.target" ];
              };

              Service = {
                ExecStart = mkExecStart { inherit lib cfg; };
                Restart = "on-failure";
                RestartSec = 2;
              } // lib.optionalAttrs (cfg.environmentFile != null) {
                EnvironmentFile = cfg.environmentFile;
              };

              Install = {
                WantedBy = [ "graphical-session.target" ];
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
            environment.systemPackages = [ cfg.package ];

            systemd.user.services.pipe-vmic = {
              description = "pipe-vmic — FishAudio PipeWire Virtual Microphone & Web UI";
              after = [ "pipewire.service" "wireplumber.service" "graphical-session.target" ];
              partOf = [ "graphical-session.target" ];
              wantedBy = [ "graphical-session.target" ];

              serviceConfig = {
                ExecStart = mkExecStart { inherit lib cfg; };
                Restart = "on-failure";
                RestartSec = 2;
              } // lib.optionalAttrs (cfg.environmentFile != null) {
                EnvironmentFile = cfg.environmentFile;
              };
            };
          };
        };
    };
}
