# DOMINA CRM PWA, Mobile e Compartilhamento - Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tornar `https://dominacrm.vercel.app` instalável como PWA online no celular e no computador, publicar a miniatura institucional A e validar as rotas principais em mobile.

**Architecture:** O Next.js App Router fornecerá manifest, metadados e imagens estáticas versionadas. Um componente cliente isolado capturará o prompt nativo de instalação e oferecerá instruções específicas no iOS; nenhuma resposta autenticada será armazenada offline. Os ativos serão derivados da logomarca oficial e a publicação reutilizará o projeto Vercel existente.

**Tech Stack:** Next.js 16.2.6 App Router, React 19, TypeScript 6, Tailwind CSS 4, Vitest 4, Vercel.

## Global Constraints

- A origem oficial é exatamente `https://dominacrm.vercel.app`.
- A imagem Open Graph deve reproduzir a opção A - Institucional clara em 1200 x 630 pixels.
- Ícones e miniatura devem usar a logomarca oficial em `public/brand/domina-crm.png`.
- A PWA deve usar `display: standalone` e iniciar em `/dashboard`.
- Não armazenar offline autenticação, contatos, conversas, respostas de API ou dados comerciais.
- Não adicionar notificações push, sincronização em segundo plano ou empacotamento para lojas.
- Preservar o projeto e o domínio já existentes na Vercel.

---

## File Structure

- `src/app/manifest.ts`: contrato Web App Manifest da aplicação.
- `src/app/layout.tsx`: metadados canônicos, Open Graph, Twitter, ícones e URL de produção.
- `src/app/icon.tsx`: favicon oficial do DOMINA em vez da letra desenhada.
- `src/app/opengraph-image.png`: miniatura A estática, 1200 x 630.
- `src/app/twitter-image.png`: cópia compatível da miniatura A.
- `src/app/apple-icon.png`: ícone oficial para iOS.
- `public/pwa/icon-192.png`: ícone padrão de instalação.
- `public/pwa/icon-512.png`: ícone de alta resolução.
- `public/pwa/icon-maskable-512.png`: ícone com área segura para Android.
- `src/lib/pwa/install.ts`: detecção pura de iOS, standalone e disponibilidade de instalação.
- `src/lib/pwa/install.test.ts`: testes unitários da detecção.
- `src/components/pwa/install-domina-menu-item.tsx`: captura do prompt e interface de instalação.
- `src/components/layout/header.tsx`: inclusão do comando no menu do usuário.

---

### Task 1: Ativos oficiais para compartilhamento e instalação

**Files:**
- Create: `src/app/opengraph-image.png`
- Create: `src/app/twitter-image.png`
- Create: `src/app/apple-icon.png`
- Create: `public/pwa/icon-192.png`
- Create: `public/pwa/icon-512.png`
- Create: `public/pwa/icon-maskable-512.png`
- Source: `public/brand/domina-crm.png`

**Interfaces:**
- Consumes: logomarca oficial transparente `public/brand/domina-crm.png`.
- Produces: arquivos PNG estáticos nos tamanhos declarados pelo manifest e pelos metadados.

- [ ] **Step 1: Medir a área útil da logomarca oficial**

Use Pillow somente como ferramenta local de geração e confira o `getbbox()` do canal alfa. Registre no terminal as dimensões da imagem, o retângulo visível e não altere o arquivo-fonte.

- [ ] **Step 2: Gerar os ícones oficiais**

Crie canvases RGB/RGBA de 192 x 192 e 512 x 512 com fundo `#071126`. Recorte apenas o símbolo oficial no topo da logomarca e centralize-o com margem segura de 20% no ícone maskable e 12% nos ícones padrão. Gere `apple-icon.png` com 180 x 180 pixels.

- [ ] **Step 3: Gerar a miniatura A**

Crie `src/app/opengraph-image.png` com 1200 x 630 pixels, fundo `#F6F8FC`, logomarca oficial à esquerda e o conteúdo abaixo à direita:

```text
GESTÃO COMERCIAL INTELIGENTE
Organize, acompanhe e domine suas vendas.
Conversas, contatos, funis e oportunidades em uma única plataforma.
```

Use azul-marinho `#071126`, azul elétrico `#2F6BFF` e dourado `#C9A44A`. Copie o mesmo bitmap para `src/app/twitter-image.png`.

- [ ] **Step 4: Verificar dimensões e transparência**

Execute uma leitura dos seis arquivos com Pillow e confirme:

```text
opengraph-image.png 1200x630 RGB/RGBA
twitter-image.png 1200x630 RGB/RGBA
apple-icon.png 180x180 RGB/RGBA
icon-192.png 192x192 RGB/RGBA
icon-512.png 512x512 RGB/RGBA
icon-maskable-512.png 512x512 RGB/RGBA
```

- [ ] **Step 5: Commit**

```bash
git add src/app/opengraph-image.png src/app/twitter-image.png src/app/apple-icon.png public/pwa
git commit -m "feat: add official DOMINA PWA assets"
```

---

### Task 2: Manifest, metadados e favicon

**Files:**
- Create: `src/app/manifest.ts`
- Create: `src/app/manifest.test.ts`
- Modify: `src/app/layout.tsx`
- Modify: `src/app/icon.tsx`

**Interfaces:**
- Consumes: ativos da Task 1 e `NEXT_PUBLIC_SITE_URL`.
- Produces: `manifest(): MetadataRoute.Manifest`, metadados Open Graph/Twitter e favicon oficial.

- [ ] **Step 1: Escrever o teste do manifest**

```ts
import { describe, expect, it } from "vitest";
import manifest from "./manifest";

describe("DOMINA manifest", () => {
  it("declares an installable standalone app with official icons", () => {
    expect(manifest()).toMatchObject({
      name: "DOMINA CRM",
      short_name: "DOMINA",
      start_url: "/dashboard",
      scope: "/",
      display: "standalone",
      background_color: "#F6F8FC",
      theme_color: "#071126",
    });
    expect(manifest().icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ src: "/pwa/icon-192.png", sizes: "192x192" }),
        expect.objectContaining({ src: "/pwa/icon-512.png", sizes: "512x512" }),
        expect.objectContaining({ purpose: "maskable" }),
      ]),
    );
  });
});
```

- [ ] **Step 2: Rodar o teste e confirmar falha**

Run: `npm test -- --run src/app/manifest.test.ts`

Expected: FAIL porque `src/app/manifest.ts` ainda não existe.

- [ ] **Step 3: Implementar o manifest**

```ts
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "DOMINA CRM",
    short_name: "DOMINA",
    description: "Gestão comercial, relacionamento e WhatsApp em uma única plataforma.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#F6F8FC",
    theme_color: "#071126",
    orientation: "any",
    lang: "pt-BR",
    categories: ["business", "productivity"],
    icons: [
      { src: "/pwa/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/pwa/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/pwa/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
```

- [ ] **Step 4: Atualizar os metadados do layout**

Defina `metadataBase` com:

```ts
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://dominacrm.vercel.app";
```

Adicione `applicationName`, `alternates.canonical`, `manifest`, `openGraph` e `twitter`. Mantenha `robots.index = false` para o CRM autenticado, sem remover Open Graph.

- [ ] **Step 5: Substituir a letra D pelo símbolo oficial no favicon**

Leia `public/brand/domina-crm.png` em build time, use a região do símbolo oficial como imagem interna e mantenha o canvas de 32 x 32 com fundo azul-marinho. Não desenhe letras ou símbolos substitutos.

- [ ] **Step 6: Rodar validações focadas**

Run: `npm test -- --run src/app/manifest.test.ts && npm run typecheck`

Expected: teste PASS e TypeScript sem erros.

- [ ] **Step 7: Commit**

```bash
git add src/app/manifest.ts src/app/manifest.test.ts src/app/layout.tsx src/app/icon.tsx
git commit -m "feat: configure DOMINA install metadata"
```

---

### Task 3: Comando de instalação no menu do usuário

**Files:**
- Create: `src/lib/pwa/install.ts`
- Create: `src/lib/pwa/install.test.ts`
- Create: `src/components/pwa/install-domina-menu-item.tsx`
- Modify: `src/components/layout/header.tsx`

**Interfaces:**
- Produces: `isIosDevice(userAgent: string): boolean`, `isStandaloneDisplay(displayMode: boolean, iosStandalone: boolean): boolean` e `InstallDominaMenuItem`.
- Consumes: evento do navegador `beforeinstallprompt` e componentes existentes de dropdown/dialog.

- [ ] **Step 1: Escrever testes da detecção**

```ts
import { describe, expect, it } from "vitest";
import { isIosDevice, isStandaloneDisplay } from "./install";

describe("PWA install detection", () => {
  it("detects iPhone and iPad user agents", () => {
    expect(isIosDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe(true);
    expect(isIosDevice("Mozilla/5.0 (Linux; Android 15)")).toBe(false);
  });

  it("recognizes browser and iOS standalone modes", () => {
    expect(isStandaloneDisplay(true, false)).toBe(true);
    expect(isStandaloneDisplay(false, true)).toBe(true);
    expect(isStandaloneDisplay(false, false)).toBe(false);
  });
});
```

- [ ] **Step 2: Rodar os testes e confirmar falha**

Run: `npm test -- --run src/lib/pwa/install.test.ts`

Expected: FAIL porque o módulo ainda não existe.

- [ ] **Step 3: Implementar as funções puras**

```ts
export function isIosDevice(userAgent: string): boolean {
  return /iPad|iPhone|iPod/.test(userAgent);
}

export function isStandaloneDisplay(
  displayModeStandalone: boolean,
  iosStandalone: boolean,
): boolean {
  return displayModeStandalone || iosStandalone;
}
```

- [ ] **Step 4: Implementar o item de instalação**

O componente deve:

- capturar `beforeinstallprompt`, chamar `preventDefault()` e guardar o evento;
- ocultar-se quando `display-mode: standalone` ou `navigator.standalone` estiver ativo;
- exibir `Instalar DOMINA` com ícone `Download` quando houver prompt;
- no clique, chamar `prompt()` uma vez, aguardar `userChoice` e limpar o evento;
- no iOS sem prompt, exibir `Adicionar à tela inicial` e abrir um diálogo curto com `Compartilhar > Adicionar à Tela de Início`;
- permanecer oculto em navegadores sem prompt e que não sejam iOS.

Declare localmente a interface mínima do evento:

```ts
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}
```

- [ ] **Step 5: Integrar no menu do cabeçalho**

Renderize `InstallDominaMenuItem` depois de `Configurações` e antes do separador de `Sair`. O cabeçalho está presente no desktop e no mobile, então não duplique listeners no menu da barra lateral.

- [ ] **Step 6: Rodar validações focadas**

Run: `npm test -- --run src/lib/pwa/install.test.ts && npm run typecheck && npm run lint`

Expected: testes PASS, TypeScript e ESLint sem erros.

- [ ] **Step 7: Commit**

```bash
git add src/lib/pwa src/components/pwa src/components/layout/header.tsx
git commit -m "feat: add DOMINA install experience"
```

---

### Task 4: Validação responsiva, build e publicação na Vercel

**Files:**
- Modify only if a verified issue exists: route-specific responsive files under `src/app/(auth)` and `src/app/(dashboard)`.
- Update: `docs/superpowers/specs/2026-07-17-pwa-mobile-share-design.md` only if implementation diverges from the approved specification.

**Interfaces:**
- Consumes: PWA completa das Tasks 1-3.
- Produces: build validado e deployment production no projeto Vercel já vinculado.

- [ ] **Step 1: Executar a suíte final local**

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

Expected: todos os comandos terminam com código 0.

- [ ] **Step 2: Iniciar produção local para inspeção**

Run: `npm run start -- -p 3002`

Valide por HTTP:

```text
GET /manifest.webmanifest -> 200
GET /opengraph-image.png -> 200 image/png
GET /pwa/icon-192.png -> 200 image/png
GET /pwa/icon-512.png -> 200 image/png
```

- [ ] **Step 3: Conferir metadados renderizados**

Em `/login`, confirme `og:title`, `og:description`, `og:image`, `twitter:card`, `link[rel=manifest]`, `apple-touch-icon` e URL absoluta baseada em `https://dominacrm.vercel.app`.

- [ ] **Step 4: Fazer inspeção visual desktop e mobile**

Use viewport 1440 x 900 e 390 x 844 nas rotas:

```text
/login
/dashboard
/inbox
/contacts
/radar
/pipelines
/settings
```

Confirme ausência de sobreposição, corte de texto, rolagem horizontal da página e alvos menores que 40 px. Corrija somente problemas reproduzidos.

- [ ] **Step 5: Verificar instalação**

No Chrome/Edge desktop, confirme que o manifest torna o site instalável, que `Instalar DOMINA` abre o prompt e que o aplicativo inicia em `/dashboard` em janela standalone. Em emulação iOS, confirme a instrução manual.

- [ ] **Step 6: Confirmar ausência de cache autenticado**

Verifique que não existe service worker controlando a página e que Cache Storage não contém respostas de `/api`, Supabase, contatos ou conversas.

- [ ] **Step 7: Commit de ajustes responsivos, se houver**

```bash
git add src
git commit -m "fix: polish DOMINA mobile installation"
```

Ignore este commit quando nenhuma alteração responsiva tiver sido necessária.

- [ ] **Step 8: Publicar no projeto Vercel existente**

Run: `npx vercel@latest deploy --prod --yes`

Não crie outro projeto. Confirme que o alias final é exatamente `https://dominacrm.vercel.app`.

- [ ] **Step 9: Validar produção**

Execute verificações HTTP em `https://dominacrm.vercel.app/login`, `/manifest.webmanifest`, `/opengraph-image.png` e nos três ícones. Inspecione o deployment com Vercel CLI e confirme estado `READY`.

- [ ] **Step 10: Push final**

```bash
git push origin main
```

Expected: branch `main` local e remota apontam para o mesmo commit e a Vercel continua servindo `dominacrm.vercel.app`.
