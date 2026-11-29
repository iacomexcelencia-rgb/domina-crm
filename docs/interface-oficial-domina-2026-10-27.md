# Interface oficial do DOMINA — 27/10/2026

## Mudança

A interface redesenhada passou a ser a única experiência do CRM em todas as contas, inclusive Kleisso. O atributo `data-ui` nasce como `nova` no HTML e é fixado novamente pelo script de inicialização antes da hidratação. Preferências antigas no navegador e valores `ui_experience` do perfil não são mais consultados. Os controles de troca entre Clássica/Nova e o selo Beta foram retirados; claro e escuro permanecem.

As regras visuais e responsivas antes restritas ao piloto agora se aplicam a todos. Conversas, Funil, ficha do negócio e Contatos usam o novo arranjo em todas as contas. Capacidades, permissões, dados, conexões e filas não foram alterados.

## Verificação e publicação

- `npm run build`: passou.
- Vitest direcionado para tema, acesso a recursos e funil: 14 testes passaram.
- ESLint direcionado aos arquivos de tema, aparência, cabeçalho, navegação móvel, Contatos e métricas do funil: passou. O lint mais amplo ainda encontra regras anteriores em efeitos do Inbox e da barra lateral.
- Implantação Vercel `dpl_38fPDEntXEpg8UYDvPgYxnDGyFzs`: `READY`; `dominacrm.vercel.app` apontado para essa versão.
- Chrome autenticado do Samuel: Conversas carregou, o menu Aparência exibiu apenas Claro/Escuro e o console não registrou erro na navegação verificada.

## Limite

Não havia sessão autenticada do Kleisso disponível para conferir cliques nessa conta. A aplicação da interface a ele foi verificada no código: o caminho de apresentação não tem condição por conta nem preferência antiga. A validação visual em aparelho móvel real segue pendente conforme o estudo de design.
