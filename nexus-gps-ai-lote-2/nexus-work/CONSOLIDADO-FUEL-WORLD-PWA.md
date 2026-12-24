# Nexus GPS AI — Pacote Consolidado (Fuel AI + world.ts + Android/PWA)

Este pacote aplica de forma unificada as correções sobre a base `nexus-gps-ai-fuel-ai-phase1.zip`.

## 1. Fuel AI (Backend e Schema)

- `src/lib/schemas.ts`: adicionados `vehiclePatchSchema` e `refuelingPatchSchema` sem `.default()` (compatível com Zod 4 em `PATCH` parcial) e rejeitando payload vazio.
- `src/lib/server/fuel.ts`: ordenação determinística (`refueledAt`, depois `odometerKm`), cálculo de custo por intervalo (`cost`) e campos `latestKmPerLiter` e `averageCostPerKm`; validações com `Number.isFinite` e `Math.max(0, ...)` em `predictFuel`.
- `src/app/api/vehicles/[id]/route.ts`: `PATCH` passa a usar `vehiclePatchSchema`.
- `src/app/api/fuel/refuelings/route.ts`: validação de `vehicleId` com `uuidSchema` no `GET`, ordenação por `refueledAt DESC, odometerKm DESC`, validação de odômetro contra registro anterior e posterior (suporta inserções retroativas) e preenchimento automático entre `pricePerLiter` e `totalPrice` quando apenas um é informado.
- `src/app/api/fuel/refuelings/[id]/route.ts` (novo): `GET`, `PATCH` e `DELETE` com validação de UUID, CSRF (`x-nexus-app: 1`), propriedade do usuário, limite plausível do tanque e consistência de odômetro.
- `src/app/api/fuel/prediction/route.ts`: inclui `tankCapacity`, `latestKmPerLiter`, `averageCostPerKm`, `totalDistanceKm`, `totalLiters` e aviso caso `estimatedFuelLiters` exceda a capacidade do tanque.

## 2. `src/lib/client/world.ts`

- Correção crítica em `drop()`: `THREE.InstancedMesh` é tratado antes de `THREE.Mesh`, evitando descartar as geometrias compartilhadas `LAMP_POLE`, `LAMP_HEAD`, `TREE_TRUNK` e `TREE_CROWN`.
- Correção de vazamentos WebGL em `dispose()`: descarta geometrias, materiais e texturas únicos de `surface`, `underground`, `dynamic`, `car.group`, `sky`, `mats`, `routeTexture`, `wall.map` e `wall.emissiveMap` (sem descartar geometrias compartilhadas de `InstancedMesh`), além de limpar filas e caches em memória.
- `shadowMap.enabled = false` (nenhuma malha usa `castShadow`/`receiveShadow`), reduzindo custo de GPU no Android.
- Eventos `pointercancel`, `webglcontextlost` e `webglcontextrestored` registrados e removidos corretamente no `dispose()`.
- Limite `safeDt = Math.min(0.1, Math.max(0, dt))` em `render()`.
- Deduplicação da requisição de `TILEJSON`, descarte de blocos vazios (`404`/`204`) antes da fila, limitação do índice `y` em `[0, n - 1]`, proteção de `cos(lat0)`, `len < 1e-3` em `buildRoads()` e `pts.length < 2` em `buildArrow()` e `carAt()`.
- Anisotropia adaptada à capacidade real da GPU (`renderer.capabilities.getMaxAnisotropy()`).
- Céu (`buildSky(isNight)`) e névoa sincronizados com o período noturno.

## 3. Android / PWA

- Ícones PNG reais gerados com a geometria exata de `src/app/icon.svg`:
  - `public/icon-192.png` (192x192, `any`)
  - `public/icon-512.png` (512x512, `any`)
  - `public/icon-maskable-512.png` (512x512, `maskable`, símbolo na área segura de 72%)
  - `public/apple-touch-icon.png` (180x180)
- `scripts/generate-pwa-icons.py`: script reproduzível (requer `pillow`).
- `src/app/manifest.ts`: adiciona `scope: "/"` e aponta `purpose: "maskable"` para `/icon-maskable-512.png`.
- `src/app/layout.tsx`: declara `icons` (`icon.svg`, PNGs 192/512 e `apple-touch-icon.png`).
- `public/sw.js`: atualizado para `nexus-v2`, mantém a política de não cachear rotas, trânsito, API ou dados pessoais, pré-cacheia `/offline` e os 3 ícones PNG existentes (evita falha 404 de instalação que ocorria com `/icon-192.png` ausente) e ignora `/api/`.
- `next.config.ts`: adiciona cabeçalhos globais `X-Content-Type-Options: nosniff` e `Referrer-Policy: strict-origin-when-cross-origin` (sem `X-Frame-Options: DENY` para preservar compatibilidade com iframe) e cabeçalhos recomendados para `/sw.js`.
- `src/components/Navigator.tsx`: helper `acquireWakeLock` com listener de evento `"release"` e reativação via `visibilitychange` no Android Chrome, além de liberação no unmount.
- `src/components/DriverView.tsx`: fundo atualizado de `bg-[#59568c]` para `bg-night` (`#1b2145`), mantendo `touch-none` no `<canvas>`.

## Validação local recomendada

Este ambiente não possui `node`/`npm` nem `package-lock.json` no pacote recebido; o build TypeScript/Next.js ainda não foi executado aqui. Após extrair o `.zip`:

```bash
psql "$DATABASE_URL" -f drizzle/0001_nexus_fuel_ai.sql
npm install
npm run typecheck
npm run lint
npm run build
```

(Para regenerar ícones no futuro: `python3 scripts/generate-pwa-icons.py`.)
