import { defineConfig, devices } from "@playwright/test";

// Testa a interface contra a imitação do núcleo (bridge.ts), num servidor próprio na 1430
// para não brigar com um `tauri dev` aberto na 1420. O núcleo real tem os testes em Rust.
// `?cpu` evita o defeito de GPU com traços finos visto em navegadores embutidos.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:1430",
    locale: "pt-BR", // os testes leem os textos em português
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, locale: "pt-BR" } }],
  webServer: {
    command: "npx vite --port 1430 --strictPort --bypass-lock",
    url: "http://localhost:1430",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
