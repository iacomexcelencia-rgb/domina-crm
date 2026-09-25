import type { Metadata } from 'next';

import { LegalPage } from '@/components/legal/legal-page';

export const metadata: Metadata = {
  title: 'Política de Privacidade',
  description:
    'Como o DOMINA CRM coleta, utiliza, protege e exclui dados pessoais e dados obtidos pelas APIs do Google e da Microsoft.',
  alternates: { canonical: '/privacidade' },
  robots: { index: true, follow: true },
};

export default function PrivacyPage() {
  return (
    <LegalPage
      eyebrow="Transparência e proteção de dados"
      title="Política de Privacidade"
      description="Esta política explica como o DOMINA CRM trata dados pessoais, dados comerciais e informações autorizadas por integrações externas."
      updatedAt="25 de setembro de 2026"
    >
      <section>
        <h2>1. Quem somos</h2>
        <p>
          O DOMINA CRM é uma solução da ExcelêncIA para gestão comercial,
          relacionamento com clientes, agenda e canais de atendimento. Dúvidas
          sobre privacidade podem ser enviadas para{' '}
          <a href="mailto:iacomexcelencia@gmail.com">
            iacomexcelencia@gmail.com
          </a>
          .
        </p>
      </section>

      <section>
        <h2>2. Dados tratados</h2>
        <p>Conforme os recursos usados pela empresa, podemos tratar:</p>
        <ul>
          <li>dados de cadastro, autenticação, empresa e membros da equipe;</li>
          <li>
            contatos, negócios, tarefas, conversas e agendamentos inseridos no
            CRM;
          </li>
          <li>
            registros técnicos de segurança, auditoria, falhas e uso do serviço;
          </li>
          <li>
            dados de provedores conectados, somente após autorização explícita
            do usuário, como e-mails, calendários e informações básicas do
            perfil.
          </li>
        </ul>
      </section>

      <section>
        <h2>3. Uso de dados do Google</h2>
        <p>
          Quando o usuário conecta uma Conta do Google, o DOMINA pode acessar o
          perfil básico, listar calendários, consultar conflitos de horário,
          sincronizar eventos, ler mensagens do Gmail para exibir o histórico
          comercial e enviar e-mails iniciados pelo próprio usuário no CRM.
        </p>
        <p>
          Os dados do Google são usados exclusivamente para fornecer essas
          funcionalidades visíveis no DOMINA. Não vendemos dados do Google, não
          os usamos para publicidade e não os utilizamos para treinar modelos
          gerais de inteligência artificial. O uso de informações recebidas das
          APIs do Google seguirá a{' '}
          <a href="https://developers.google.com/terms/api-services-user-data-policy">
            Política de Dados do Usuário dos Serviços de API do Google
          </a>
          , inclusive os requisitos de Uso Limitado.
        </p>
      </section>

      <section>
        <h2>4. Uso de dados da Microsoft</h2>
        <p>
          Quando disponível e autorizado, a integração Microsoft pode acessar o
          perfil básico, mensagens e calendários por meio do Microsoft Graph
          para oferecer envio, histórico, detecção de conflitos e sincronização
          de compromissos. O DOMINA solicita apenas as permissões necessárias
          para essas funções e permite revogar a conexão.
        </p>
      </section>

      <section>
        <h2>5. Finalidades e bases de tratamento</h2>
        <p>
          Tratamos dados para executar o serviço contratado, cumprir
          solicitações do usuário, proteger contas, prevenir abuso, manter
          auditoria e atender obrigações legais. Integrações externas dependem
          de autorização e podem ser desconectadas pelo administrador da
          empresa.
        </p>
      </section>

      <section>
        <h2>6. Armazenamento e segurança</h2>
        <p>
          Tokens de acesso e atualização são criptografados e usados somente no
          servidor. Aplicamos isolamento por empresa, controle de acesso,
          registros de auditoria, limitação de requisições e processamento em
          filas separadas do serviço de WhatsApp. Nenhuma senha do Google ou da
          Microsoft é recebida pelo DOMINA.
        </p>
      </section>

      <section>
        <h2>7. Compartilhamento</h2>
        <p>
          Dados podem ser processados por fornecedores de infraestrutura
          estritamente necessários à operação, sob controles de segurança e
          confidencialidade. Não compartilhamos dados de integrações para
          publicidade, venda de listas, enriquecimento de terceiros ou
          finalidades incompatíveis com o produto.
        </p>
      </section>

      <section>
        <h2>8. Retenção, revogação e exclusão</h2>
        <p>
          Ao desconectar uma integração, os tokens são revogados ou apagados e
          deixam de ser usados. Dados previamente sincronizados podem permanecer
          no CRM para preservar o histórico comercial da empresa até que o
          administrador solicite sua exclusão. O procedimento está descrito na{' '}
          <a href="/exclusao-de-dados">página de exclusão de dados</a>.
        </p>
      </section>

      <section>
        <h2>9. Direitos e contato</h2>
        <p>
          O titular pode solicitar confirmação, acesso, correção, portabilidade,
          oposição ou exclusão, observadas as obrigações legais aplicáveis.
          Envie a solicitação para{' '}
          <a href="mailto:iacomexcelencia@gmail.com">
            iacomexcelencia@gmail.com
          </a>{' '}
          usando o e-mail associado à conta para permitir a verificação segura.
        </p>
      </section>
    </LegalPage>
  );
}
