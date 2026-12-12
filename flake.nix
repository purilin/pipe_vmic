{
  description = "pipe_vmic — FishAudio Virtual Microphone in Rust (libpipewire-0.3 + React/Framer Motion Web UI + Codex-style TUI + WiVRn)";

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
            export PATH="$PWD/target/release:$PWD/target/debug:$PWD/bin:$PATH"
            echo ""
            echo "pipe_vmic v1.0.0 (Rust + React/Framer Motion Web UI + Codex TUI)"
            echo "  启动 Web UI:      fish-vmic web        (默认 http://127.0.0.1:17420)"
            echo "  Codex 风格 TUI:   fish-vmic tui"
            echo "  免费测试虚拟麦:   fish-vmic test-mic"
            echo "  前端热更新开发:   cd web && npm install && npm run dev"
            echo "  前端重新打包:     cd web && npm run build"
            echo ""
          '';
        };
      }
    );
}
