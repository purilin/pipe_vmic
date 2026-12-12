{
  description = "pipe-vmic — FishAudio Virtual Microphone in Rust (libpipewire-0.3 + React/Framer Motion Web UI + Codex-style TUI + WiVRn)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = { self, nixpkgs, flake-utils }:
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = import nixpkgs { inherit system; };
      in
      {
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
}
