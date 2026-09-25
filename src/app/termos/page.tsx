import type { Metadata } from 'next';

import { LegalPage } from '@/components/legal/legal-page';

export const metadata: Metadata = {
  title: 'Termos de Uso',
  description: 'Termos de uso do DOMINA CRM e de suas integrações externas.',
  alternates: { canonical: '/termos' },
  robots: { index: true, follow: true },
};

export default function TermsPage() {
  return (
    <LegalPage
      eyebrow="Condições do serviço"
      title="Termos de Uso"
      description="Estas condições regulam o acesso ao DOMINA CRM e o uso dos seus recursos comerciais e integrações."
      updatedAt="25 de setembro de 2026"
    >
      <section>
        <h2>1. Aceitação</h2>
        <p>
          Ao criar uma conta ou utilizar o DOMINA CRM, o usuário declara ter
          autoridade para representar sua empresa e concorda com estes Termos e
          com a Política de Privacidade.
        </p>
      </section>
      <section>
        <h2>2. Uso permitido</h2>
        <p>
          O DOMINA deve ser usado para atividades legítimas de gestão comercial,
          relacionamento e atendimento. É proibido usar o serviço para fraude,
          spam, violação de direitos, acesso não autorizado ou descumprimento
          das regras de provedores conectados.
        </p>
      </section>
      <section>
        <h2>3. Responsabilidade pela conta</h2>
        <p>
          A empresa é responsável por seus usuários, credenciais, dados
          inseridos, permissões concedidas e comunicações enviadas. O
          administrador deve remover acessos que não sejam mais necessários e
          manter os dados de cadastro atualizados.
        </p>
      </section>
      <section>
        <h2>4. Integrações externas</h2>
        <p>
          Google, Microsoft, Meta, WhatsApp e outros provedores possuem termos,
          limites e políticas próprios. O DOMINA somente acessa os recursos
          autorizados e pode suspender uma integração quando a conexão expirar,
          for revogada ou representar risco à segurança.
        </p>
      </section>
      <section>
        <h2>5. Disponibilidade e alterações</h2>
        <p>
          Podemos realizar manutenção, corrigir falhas e evoluir
          funcionalidades. Recursos experimentais ou em homologação podem mudar
          antes da liberação comercial. Alterações relevantes nestes Termos
          serão publicadas nesta página.
        </p>
      </section>
      <section>
        <h2>6. Cancelamento e dados</h2>
        <p>
          O usuário pode desconectar integrações a qualquer momento.
          Solicitações de encerramento e exclusão serão verificadas para impedir
          remoções indevidas e poderão preservar registros exigidos por lei ou
          necessários à defesa de direitos.
        </p>
      </section>
      <section>
        <h2>7. Contato</h2>
        <p>
          Questões sobre estes Termos podem ser encaminhadas para{' '}
          <a href="mailto:iacomexcelencia@gmail.com">
            iacomexcelencia@gmail.com
          </a>
          .
        </p>
      </section>
    </LegalPage>
  );
}
