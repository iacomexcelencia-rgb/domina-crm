# DOMINA CRM PWA, Mobile e Compartilhamento

## Objetivo

Transformar `https://dominacrm.vercel.app` em uma experiência instalável no celular e no computador, mantendo o CRM online e seguro, e apresentar uma miniatura profissional quando o endereço for compartilhado no WhatsApp, LinkedIn e outras redes.

## Decisões Aprovadas

- Usar a composição visual **A - Institucional clara** na imagem Open Graph.
- Usar exclusivamente a logomarca oficial do DOMINA CRM.
- Entregar uma **PWA completa**, com `display: standalone`, nome `DOMINA CRM` e origem oficial `https://dominacrm.vercel.app`.
- Manter o aplicativo dependente de conexão. Não armazenar offline respostas de API, autenticação, contatos, conversas ou dados comerciais.
- Exibir instalação nativa no Android e em navegadores desktop compatíveis.
- No iPhone/iPad, orientar o usuário a usar `Compartilhar > Adicionar à Tela de Início`.
- Preservar o deploy e o projeto já existentes na Vercel.

## Arquitetura

### Metadados e compartilhamento

O layout raiz definirá `metadataBase` com `NEXT_PUBLIC_SITE_URL`, usando `https://dominacrm.vercel.app` como fallback de produção. Os metadados Open Graph e Twitter terão título, descrição, URL canônica e uma imagem estática de 1200 x 630 pixels baseada na opção A.

A imagem de compartilhamento será um arquivo versionado e determinístico. Ela terá fundo branco-gelo, logomarca oficial à esquerda, mensagem comercial à direita e detalhes em azul elétrico e dourado. Nenhuma marca parceira será incluída nessa miniatura, para preservar legibilidade em tamanhos pequenos.

### Manifest e ícones

`src/app/manifest.ts` fornecerá o Web App Manifest com:

- `name`: `DOMINA CRM`
- `short_name`: `DOMINA`
- `start_url`: `/dashboard`
- `scope`: `/`
- `display`: `standalone`
- `background_color`: `#F6F8FC`
- `theme_color`: `#071126`
- ícones PNG de 192 x 192 e 512 x 512 pixels
- ícone `maskable` de 512 x 512 pixels com área segura

Os ícones serão derivados da marca oficial e terão fundo azul-marinho institucional. O favicon dinâmico atual com a letra `D` será substituído por um ícone oficial compatível com navegador e instalação. Um `apple-touch-icon` será incluído para iOS.

### Instalação

Um componente cliente isolado controlará o evento `beforeinstallprompt` quando o navegador o oferecer. O comando `Instalar DOMINA` ficará no menu do usuário ou na área de configurações, sem ocupar permanentemente a navegação principal.

Estados previstos:

- navegador compatível e app não instalado: mostrar comando de instalação;
- app já instalado ou execução standalone: ocultar o comando;
- iOS sem prompt nativo: abrir instrução curta para adicionar à tela inicial;
- navegador sem suporte: ocultar o comando e manter uso normal pelo site.

Não será criado cache offline de páginas autenticadas. Um service worker mínimo será usado somente quando necessário para instalação e atualização do shell público, sem interceptar `/api`, Supabase, conversas ou recursos autenticados.

### Responsividade

A implementação manterá os padrões responsivos existentes e fará uma verificação dirigida nas rotas principais:

- `/login`
- `/dashboard`
- `/conversations`
- `/contacts`
- `/radar`
- `/pipelines`
- `/settings`

Os ajustes serão limitados a problemas comprovados de largura, sobreposição, rolagem ou alvos de toque. Não haverá redesenho geral dos módulos nesta entrega.

## Segurança e Atualização

- Nenhum dado do CRM será disponibilizado offline.
- O service worker não armazenará respostas autenticadas.
- Novas versões deverão substituir o shell estático sem exigir limpeza manual do usuário.
- A instalação continuará usando a autenticação Supabase existente.
- Links de convite e rotas protegidas continuarão funcionando no modo standalone.

## Validação

- Validar manifest, ícones e metadados no build de produção.
- Conferir a imagem Open Graph por URL pública e pelos metadados renderizados.
- Instalar no Chrome/Edge desktop e confirmar abertura standalone em `/dashboard`.
- Instalar no Android e confirmar ícone, nome e abertura standalone.
- Conferir a instrução de instalação em iPhone/iPad.
- Verificar as sete rotas principais em larguras de 390 px e 1440 px.
- Confirmar que nenhuma requisição autenticada aparece no cache do navegador.
- Executar `npm run typecheck`, `npm run lint`, `npm test` e `npm run build`.
- Publicar no projeto Vercel existente e validar `https://dominacrm.vercel.app` após o deploy.

## Fora de Escopo

- Funcionamento offline do CRM.
- Notificações push.
- Sincronização em segundo plano.
- Publicação nas lojas App Store ou Google Play.
- Redesenho completo das telas mobile.
