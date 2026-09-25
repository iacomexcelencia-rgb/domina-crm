import type { Metadata } from 'next';

import { LegalPage } from '@/components/legal/legal-page';

export const metadata: Metadata = {
  title: 'Exclusão de Dados',
  description:
    'Como desconectar integrações e solicitar a exclusão de dados no DOMINA CRM.',
  alternates: { canonical: '/exclusao-de-dados' },
  robots: { index: true, follow: true },
};

export default function DataDeletionPage() {
  return (
    <LegalPage
      eyebrow="Controle do usuário"
      title="Exclusão de dados"
      description="Você controla as conexões externas e pode solicitar a exclusão dos dados associados à sua empresa."
      updatedAt="25 de setembro de 2026"
    >
      <section>
        <h2>Desconectar Google ou Microsoft</h2>
        <p>
          Um administrador pode acessar a área de Integrações do DOMINA e usar a
          opção “Desconectar”. O DOMINA deixa de sincronizar imediatamente e
          apaga os tokens armazenados. A autorização também pode ser revogada
          diretamente nas configurações de segurança da Conta do Google ou da
          Microsoft.
        </p>
      </section>
      <section>
        <h2>Solicitar exclusão</h2>
        <p>
          Envie um e-mail para{' '}
          <a href="mailto:iacomexcelencia@gmail.com?subject=Solicitação%20de%20exclusão%20de%20dados%20DOMINA">
            iacomexcelencia@gmail.com
          </a>{' '}
          com o assunto “Solicitação de exclusão de dados DOMINA”. Use o e-mail
          associado à conta e informe a empresa afetada. Poderemos solicitar uma
          confirmação adicional para proteger a conta contra pedidos indevidos.
        </p>
      </section>
      <section>
        <h2>O que será removido</h2>
        <p>
          Após a validação, removeremos os dados solicitados que não precisem
          ser preservados por obrigação legal, prevenção de fraude, segurança ou
          defesa de direitos. Quando a solicitação abranger dados sincronizados
          do Google ou da Microsoft, eles serão excluídos dos registros ativos e
          das filas do DOMINA conforme o escopo confirmado.
        </p>
      </section>
      <section>
        <h2>Prazo e retorno</h2>
        <p>
          A solicitação será registrada e respondida pelo canal de contato. O
          prazo pode variar conforme a abrangência e as obrigações aplicáveis, e
          o usuário será informado quando a exclusão for concluída ou quando
          algum dado precisar ser mantido.
        </p>
      </section>
    </LegalPage>
  );
}
