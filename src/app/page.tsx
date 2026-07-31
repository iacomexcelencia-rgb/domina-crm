import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import {
  ArrowRight,
  Building2,
  Check,
  ChevronRight,
  Columns3,
  LogIn,
  MapPin,
  MessageCircleMore,
  Phone,
  Radar,
  Search,
  Target,
  UsersRound,
  Zap,
} from 'lucide-react';
import styles from './landing.module.css';

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ?? 'https://dominacrm.vercel.app';

export const metadata: Metadata = {
  title: 'DOMINA CRM | Prospecção contínua, WhatsApp e funil de vendas',
  description:
    'Encontre novos clientes com o DOMINA Radar, organize os leads no funil e acompanhe as conversas pelo WhatsApp. Teste grátis com 100 leads válidos.',
  alternates: {
    canonical: '/',
  },
  openGraph: {
    type: 'website',
    locale: 'pt_BR',
    url: SITE_URL,
    siteName: 'DOMINA CRM',
    title: 'DOMINA CRM | Novos leads todos os dias',
    description:
      'Prospecção contínua, contatos, WhatsApp e funis em uma única operação comercial. Comece com 100 leads válidos.',
    images: [
      {
        url: '/opengraph-image.png',
        width: 1200,
        height: 630,
        alt: 'DOMINA CRM',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'DOMINA CRM | Novos leads todos os dias',
    description:
      'Prospecção contínua, contatos, WhatsApp e funis em uma única operação comercial.',
    images: ['/twitter-image.png'],
  },
  robots: {
    index: true,
    follow: true,
  },
};

const capabilities = [
  {
    icon: Radar,
    eyebrow: 'DOMINA Radar',
    title: 'Uma fonte contínua de novos clientes',
    description:
      'Busque empresas por segmento e região, valide telefone e leve os melhores prospectos para o CRM. Você só usa crédito quando recebe um lead novo e válido.',
  },
  {
    icon: MessageCircleMore,
    eyebrow: 'Conversas',
    title: 'WhatsApp com contexto comercial',
    description:
      'Acompanhe o histórico das conversas, atribua responsáveis e transforme um contato em oportunidade sem perder o fio da negociação.',
  },
  {
    icon: Columns3,
    eyebrow: 'Funis',
    title: 'Cada negócio na etapa certa',
    description:
      'Visualize o processo de vendas, mova oportunidades e acompanhe responsáveis, valores, localização e critérios de qualificação.',
  },
  {
    icon: UsersRound,
    eyebrow: 'Base comercial',
    title: 'Contatos organizados de verdade',
    description:
      'Centralize telefone, e-mail, empresa, cidade, UF e etiquetas. Importe bases e filtre rapidamente quem merece a próxima ação.',
  },
];

const steps = [
  {
    number: '01',
    title: 'Estruture sua operação',
    description:
      'Crie a empresa, convide a equipe e ajuste o funil ao processo comercial que vocês já utilizam.',
  },
  {
    number: '02',
    title: 'Centralize os leads',
    description:
      'Importe sua base, conecte o WhatsApp adequado à operação e encontre novos prospectos pelo Radar.',
  },
  {
    number: '03',
    title: 'Conduza cada oportunidade',
    description:
      'Distribua responsáveis, mova negócios pelo funil e acompanhe o que está avançando ou precisa de atenção.',
  },
];

const faq = [
  {
    question: 'O que significa “leads infinitos para prospectar”?',
    answer:
      'Significa que o Radar permite buscar novos mercados, nichos e regiões continuamente, sem depender de uma lista fechada. O volume entregue é controlado por créditos: o teste inclui 100, assinantes ativos recebem 20 por ciclo e podem adicionar pacotes.',
  },
  {
    question: 'Preciso cadastrar cartão para testar?',
    answer:
      'Não. O teste dura 14 dias, pode ser iniciado sem cartão e inclui 100 leads válidos no DOMINA Radar.',
  },
  {
    question: 'Quantas pessoas podem usar a mesma empresa?',
    answer:
      'O DOMINA Essencial inclui até 3 usuários na mesma conta empresarial, com acesso compartilhado à operação comercial.',
  },
  {
    question: 'O Radar está incluído no teste?',
    answer:
      'Sim. Cada empresa recebe 100 leads válidos durante o teste. Depois, assinantes ativos recebem 20 leads por ciclo mensal e podem adquirir pacotes adicionais.',
  },
  {
    question: 'Como o WhatsApp pode ser conectado?',
    answer:
      'No Essencial, o DOMINA Mirror acompanha as conversas em modo somente leitura. O envio pelo CRM fará parte do DOMINA Completo, inicialmente disponível em beta controlado.',
  },
  {
    question: 'Consigo trazer uma base que já existe?',
    answer:
      'Sim. Você pode importar contatos e organizar a base com etiquetas, cidade, UF e outros dados comerciais antes de criar as oportunidades.',
  },
];

function DominaLogo({
  className,
  priority = false,
}: {
  className?: string;
  priority?: boolean;
}) {
  return (
    <Image
      src="/brand/domina-crm.png"
      alt="DOMINA CRM"
      width={512}
      height={512}
      priority={priority}
      className={className}
    />
  );
}

function ProductScene() {
  return (
    <div
      className={styles.productScene}
      aria-label="Prospecção de novos clientes no DOMINA Radar"
    >
      <div className={styles.productWindow}>
        <div className={styles.productRail}>
          <div className={styles.productMark}>D</div>
          <span />
          <span />
          <span />
          <span />
          <span />
        </div>

        <div className={styles.productMain}>
          <div className={styles.productTopbar}>
            <div>
              <strong>DOMINA Radar</strong>
              <small>Prospecção ativa para sua empresa</small>
            </div>
            <div className={styles.heroCreditBadge}>
              <Zap aria-hidden="true" />
              <span>
                <strong>100 créditos</strong>
                <small>grátis no cadastro</small>
              </span>
            </div>
          </div>

          <div className={styles.heroRadarSearch}>
            <span>
              <Search aria-hidden="true" />
              Clínicas de estética
            </span>
            <span>
              <MapPin aria-hidden="true" />
              Aracaju, SE
            </span>
            <b>Buscar leads</b>
          </div>

          <div className={styles.heroRadarSummary}>
            <div>
              <span>Empresas encontradas</span>
              <strong>46</strong>
            </div>
            <div>
              <span>Com telefone válido</span>
              <strong>31</strong>
            </div>
            <div>
              <span>Novas no seu CRM</span>
              <strong>28</strong>
            </div>
          </div>

          <div className={styles.heroLeadList}>
            <div>
              <span className={styles.resultIcon}>CH</span>
              <p>
                <strong>Clínica Harmonia</strong>
                <small>
                  <Phone aria-hidden="true" />
                  Telefone validado
                </small>
              </p>
              <b>Enviar ao funil</b>
            </div>
            <div>
              <span className={styles.resultIcon}>ES</span>
              <p>
                <strong>Espaço Singular</strong>
                <small>
                  <Phone aria-hidden="true" />
                  Telefone validado
                </small>
              </p>
              <b>Enviar ao funil</b>
            </div>
            <div>
              <span className={styles.resultIcon}>VB</span>
              <p>
                <strong>Vitta Beleza</strong>
                <small>
                  <Phone aria-hidden="true" />
                  Telefone validado
                </small>
              </p>
              <b>Enviar ao funil</b>
            </div>
          </div>

          <div className={styles.heroDeliveryNote}>
            <Target aria-hidden="true" />
            <div>
              <strong>28 novos leads prontos para trabalhar</strong>
              <small>Duplicados e empresas sem telefone não consomem crédito</small>
            </div>
          </div>
        </div>
      </div>

      <div className={styles.sceneNote}>
        <span className={styles.liveDot} />
        <div>
          <strong>Prospecção contínua</strong>
          <small>Novas buscas sempre que precisar</small>
        </div>
      </div>
    </div>
  );
}

function ValueFlow() {
  return (
    <div className={styles.valueFlow} aria-label="Do Radar até a venda">
      <div>
        <Radar aria-hidden="true" />
        <span>
          <small>01</small>
          <strong>Encontre</strong>
          <em>Radar por nicho e região</em>
        </span>
      </div>
      <ChevronRight aria-hidden="true" />
      <div>
        <UsersRound aria-hidden="true" />
        <span>
          <small>02</small>
          <strong>Organize</strong>
          <em>Contato novo no CRM</em>
        </span>
      </div>
      <ChevronRight aria-hidden="true" />
      <div>
        <MessageCircleMore aria-hidden="true" />
        <span>
          <small>03</small>
          <strong>Converse</strong>
          <em>Contexto do WhatsApp</em>
        </span>
      </div>
      <ChevronRight aria-hidden="true" />
      <div>
        <Columns3 aria-hidden="true" />
        <span>
          <small>04</small>
          <strong>Venda</strong>
          <em>Acompanhe pelo funil</em>
        </span>
      </div>
    </div>
  );
}

export default function HomePage() {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link href="/" className={styles.logoLink} aria-label="DOMINA CRM">
            <DominaLogo className={styles.headerLogo} priority />
          </Link>

          <nav className={styles.desktopNav} aria-label="Navegação principal">
            <a href="#produto">Produto</a>
            <a href="#como-funciona">Como funciona</a>
            <a href="#radar">Radar</a>
            <a href="#planos">Planos</a>
          </nav>

          <div className={styles.headerActions}>
            <Link href="/login" className={styles.loginLink}>
              <LogIn aria-hidden="true" />
              Entrar
            </Link>
            <Link href="/signup" className={styles.primaryButton}>
              Começar agora
              <ArrowRight aria-hidden="true" />
            </Link>
          </div>

          <details className={styles.mobileMenu}>
            <summary aria-label="Abrir menu">
              <span />
              <span />
              <span />
            </summary>
            <div>
              <a href="#produto">Produto</a>
              <a href="#como-funciona">Como funciona</a>
              <a href="#radar">Radar</a>
              <a href="#planos">Planos</a>
              <Link href="/login">Entrar</Link>
              <Link href="/signup" className={styles.mobileCta}>
                Começar agora
              </Link>
            </div>
          </details>
        </div>
      </header>

      <section className={styles.hero}>
        <div className={styles.heroGrid}>
          <div className={styles.heroCopy}>
            <p className={styles.eyebrow}>
              <span />
              100 leads válidos grátis · 14 dias sem cartão
            </p>
            <p className={styles.heroBrand}>DOMINA CRM</p>
            <h1>
              Leads infinitos para prospectar.{' '}
              <span>Controle total para vender.</span>
            </h1>
            <p className={styles.heroDescription}>
              Encontre novas empresas por segmento e cidade com o DOMINA Radar,
              transforme resultados válidos em contatos e conduza cada
              oportunidade pelo WhatsApp e pelo funil.
            </p>

            <div className={styles.heroActions}>
              <Link href="/signup" className={styles.heroPrimary}>
                Criar conta e liberar 100 leads
                <ArrowRight aria-hidden="true" />
              </Link>
              <a href="#radar" className={styles.heroSecondary}>
                Ver como o Radar funciona
                <ChevronRight aria-hidden="true" />
              </a>
            </div>

            <div className={styles.heroTrust}>
              <span>
                <Check aria-hidden="true" />
                14 dias grátis
              </span>
              <span>
                <Check aria-hidden="true" />
                Sem cartão
              </span>
              <span>
                <Check aria-hidden="true" />
                Só lead válido consome crédito
              </span>
            </div>
          </div>

          <ProductScene />
        </div>
      </section>

      <section className={styles.valueFlowSection}>
        <ValueFlow />
      </section>

      <section className={styles.partnership}>
        <div className={styles.partnershipInner}>
          <div className={styles.partnerStatement}>
            <span>Construído em operação real</span>
            <strong>
              Tecnologia e experiência comercial trabalhando juntas.
            </strong>
          </div>

          <div className={styles.partnerLogos}>
            <div>
              <Image
                src="/brand/fabrica-de-mentores.webp"
                alt="Fábrica de Mentores"
                width={232}
                height={112}
              />
            </div>
            <span />
            <div>
              <Image
                src="/brand/excelencia.png"
                alt="ExcelêncIA"
                width={1562}
                height={1562}
              />
            </div>
          </div>

          <p>
            Uma parceria criada entre produto, tecnologia e 16 anos de
            experiência em eventos e negócios.
          </p>
        </div>
      </section>

      <section className={styles.problemBand}>
        <div className={styles.sectionInner}>
          <div className={styles.sectionIntro}>
            <p className={styles.sectionEyebrow}>Venda começa com oportunidade</p>
            <h2>
              Pare de esperar indicação. Crie seu próprio fluxo de novos
              clientes.
            </h2>
          </div>

          <div className={styles.problemGrid}>
            <div>
              <strong>Prospecção sem lista fechada</strong>
              <p>
                Pesquise novos segmentos e cidades sempre que precisar alimentar
                o comercial.
              </p>
            </div>
            <div>
              <strong>Lead pronto para trabalhar</strong>
              <p>
                O Radar prioriza empresas com telefone e não cobra por duplicado
                ou resultado inválido.
              </p>
            </div>
            <div>
              <strong>Da busca ao fechamento</strong>
              <p>
                Organize contatos, conversas e oportunidades sem voltar para a
                planilha.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.capabilities} id="produto">
        <div className={styles.sectionInner}>
          <div className={styles.sectionIntro}>
            <p className={styles.sectionEyebrow}>Um motor comercial completo</p>
            <h2>Encontre, organize, converse e venda no mesmo lugar.</h2>
            <p>
              O DOMINA conecta os pontos que normalmente ficam espalhados entre
              celular, planilha e memória da equipe.
            </p>
          </div>

          <div className={styles.capabilityList}>
            {capabilities.map((capability) => {
              const Icon = capability.icon;
              return (
                <article key={capability.title} className={styles.capability}>
                  <div className={styles.capabilityIcon}>
                    <Icon aria-hidden="true" />
                  </div>
                  <div>
                    <span>{capability.eyebrow}</span>
                    <h3>{capability.title}</h3>
                    <p>{capability.description}</p>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className={styles.radarSection} id="radar">
        <div className={styles.sectionInner}>
          <div className={styles.radarLayout}>
            <div className={styles.radarCopy}>
              <p className={styles.sectionEyebrow}>DOMINA Radar</p>
              <h2>Prospecção contínua para nunca faltar quem abordar.</h2>
              <p>
                Escolha um nicho e uma região. O Radar encontra empresas,
                identifica as que têm telefone e entrega novos contatos para sua
                equipe trabalhar — sem cobrar por duplicados ou resultados
                inválidos.
              </p>
              <p className={styles.radarAllowance}>
                Comece com 100 leads válidos grátis. Depois, o plano ativo inclui
                20 leads por ciclo mensal e você adiciona créditos somente
                quando quiser acelerar.
              </p>
              <ul>
                <li>
                  <Check aria-hidden="true" />
                  Busca por nicho e localização
                </li>
                <li>
                  <Check aria-hidden="true" />
                  Revisão antes de transformar em contato
                </li>
                <li>
                  <Check aria-hidden="true" />
                  Entrada direta no funil escolhido
                </li>
              </ul>
              <Link href="/signup" className={styles.textLink}>
                Fazer a primeira pesquisa
                <ArrowRight aria-hidden="true" />
              </Link>
            </div>

            <div className={styles.radarTool}>
              <div className={styles.radarToolbar}>
                <div>
                  <Radar aria-hidden="true" />
                  <span>
                    <strong>Radar de prospecção</strong>
                    <small>Empresas em Aracaju, SE</small>
                  </span>
                </div>
                <b>20 resultados</b>
              </div>
              <div className={styles.searchFields}>
                <span>
                  <Search aria-hidden="true" />
                  Clínicas de estética
                </span>
                <span>
                  <Building2 aria-hidden="true" />
                  Aracaju, SE
                </span>
              </div>
              <div className={styles.radarResults}>
                <div>
                  <span className={styles.resultIcon}>CH</span>
                  <p>
                    <strong>Clínica Harmonia</strong>
                    <small>Estética e bem-estar</small>
                  </p>
                  <b>Adicionar</b>
                </div>
                <div>
                  <span className={styles.resultIcon}>ES</span>
                  <p>
                    <strong>Espaço Singular</strong>
                    <small>Saúde e estética</small>
                  </p>
                  <b>Adicionar</b>
                </div>
                <div>
                  <span className={styles.resultIcon}>VB</span>
                  <p>
                    <strong>Vitta Beleza</strong>
                    <small>Clínica especializada</small>
                  </p>
                  <b>Adicionar</b>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.stepsSection} id="como-funciona">
        <div className={styles.sectionInner}>
          <div className={styles.sectionIntro}>
            <p className={styles.sectionEyebrow}>
              Comece sem reinventar sua venda
            </p>
            <h2>
              O processo da sua empresa entra. A desorganização fica de fora.
            </h2>
          </div>

          <div className={styles.stepsGrid}>
            {steps.map((step) => (
              <article key={step.number}>
                <span>{step.number}</span>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className={styles.pricingSection} id="planos">
        <div className={styles.sectionInner}>
          <div className={styles.pricingHeader}>
            <p className={styles.sectionEyebrow}>Planos DOMINA</p>
            <h2>Comece com 100 leads. Continue por R$ 37,99 por mês.</h2>
            <p>
              Sem cartão no teste. Até 3 usuários, CRM, Radar, funis e
              acompanhamento do WhatsApp em uma assinatura simples.
            </p>
          </div>

          <div className={styles.pricingPlans}>
            <div
              className={`${styles.pricingCard} ${styles.pricingCardFeatured}`}
            >
              <div className={styles.pricingCardTop}>
                <span>Disponível agora</span>
                <b>14 dias grátis</b>
              </div>
              <h3>DOMINA Essencial</h3>
              <div className={styles.planPrice}>
                <strong>R$ 37,99</strong>
                <span>/mês</span>
              </div>
              <p>Para organizar contatos, prospecção, WhatsApp e vendas.</p>
              <ul>
                <li>
                  <Check aria-hidden="true" />
                  Até 3 usuários
                </li>
                <li>
                  <Check aria-hidden="true" />
                  Contatos, etiquetas e importação de bases
                </li>
                <li>
                  <Check aria-hidden="true" />
                  Funis e oportunidades personalizáveis
                </li>
                <li>
                  <Check aria-hidden="true" />
                  DOMINA Mirror em modo somente leitura
                </li>
                <li>
                  <Check aria-hidden="true" />
                  100 leads válidos no Radar durante o teste
                </li>
                <li>
                  <Check aria-hidden="true" />
                  20 leads no Radar por ciclo mensal ativo
                </li>
                <li>
                  <Check aria-hidden="true" />
                  Painel de gestão e acompanhamento
                </li>
              </ul>
              <Link href="/signup" className={styles.pricingCta}>
                Começar meu teste
                <ArrowRight aria-hidden="true" />
              </Link>
              <small>
                Sem cartão no teste. Cobrança mensal após a contratação.
              </small>
            </div>

            <div className={`${styles.pricingCard} ${styles.pricingCardBeta}`}>
              <div className={styles.pricingCardTop}>
                <span>DOMINA Completo</span>
                <b>Beta controlado</b>
              </div>
              <h3>DOMINA Completo</h3>
              <div className={styles.planPrice}>
                <strong>R$ 47,99</strong>
                <span>/mês</span>
              </div>
              <p>
                A experiência Essencial com envio e recebimento de mensagens
                pelo DOMINA Mirror.
              </p>
              <ul>
                <li>
                  <Check aria-hidden="true" />
                  Todos os recursos do Essencial
                </li>
                <li>
                  <Check aria-hidden="true" />
                  Envio de mensagens pelo CRM
                </li>
                <li>
                  <Check aria-hidden="true" />
                  Recebimento e histórico centralizados
                </li>
                <li>
                  <Check aria-hidden="true" />
                  Liberação gradual para empresas homologadas
                </li>
              </ul>
              <div className={styles.betaNotice}>
                Acesso por convite. O checkout público será liberado após a
                conclusão do beta.
              </div>
            </div>
          </div>

          <div className={styles.radarPackages}>
            <div className={styles.radarPackagesIntro}>
              <span>Créditos extras do Radar</span>
              <strong>Prospecte no seu ritmo.</strong>
              <p>
                Os pacotes são adicionados dentro do DOMINA e ficam disponíveis
                por até 12 meses.
              </p>
            </div>
            <div className={styles.radarPackage}>
              <span>100 leads</span>
              <strong>R$ 19,90</strong>
              <small>R$ 0,20 por lead válido</small>
            </div>
            <div
              className={`${styles.radarPackage} ${styles.radarPackagePopular}`}
            >
              <b>Mais escolhido</b>
              <span>300 leads</span>
              <strong>R$ 49,90</strong>
              <small>R$ 0,17 por lead válido</small>
            </div>
            <div className={styles.radarPackage}>
              <span>1.000 leads</span>
              <strong>R$ 129,90</strong>
              <small>R$ 0,13 por lead válido</small>
            </div>
          </div>
        </div>
      </section>

      <section className={styles.faqSection}>
        <div className={styles.sectionInner}>
          <div className={styles.faqLayout}>
            <div className={styles.faqIntro}>
              <p className={styles.sectionEyebrow}>Perguntas frequentes</p>
              <h2>Antes de começar, vale saber.</h2>
              <p>
                Transparência na entrada, na operação e no que cada modalidade
                do produto entrega.
              </p>
            </div>

            <div className={styles.faqList}>
              {faq.map((item) => (
                <details key={item.question}>
                  <summary>
                    {item.question}
                    <span>+</span>
                  </summary>
                  <p>{item.answer}</p>
                </details>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className={styles.finalCta}>
        <div className={styles.finalCtaInner}>
          <div>
            <p>100 leads válidos grátis para começar</p>
            <h2>Seu próximo cliente pode estar a uma busca de distância.</h2>
          </div>
          <Link href="/signup">
            Liberar meus 100 leads
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      </section>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerBrand}>
            <DominaLogo className={styles.footerLogo} />
            <p>
              Gestão comercial, relacionamento e WhatsApp para equipes que
              vendem com método.
            </p>
          </div>

          <div className={styles.footerLinks}>
            <div>
              <strong>Produto</strong>
              <a href="#produto">Recursos</a>
              <a href="#radar">Radar</a>
              <a href="#planos">Planos</a>
            </div>
            <div>
              <strong>Acesso</strong>
              <Link href="/login">Entrar</Link>
              <Link href="/signup">Criar conta</Link>
            </div>
          </div>

          <div className={styles.footerPartners}>
            <span>Uma parceria</span>
            <div>
              <Image
                src="/brand/fabrica-de-mentores.webp"
                alt="Fábrica de Mentores"
                width={232}
                height={112}
              />
              <Image
                src="/brand/excelencia.png"
                alt="ExcelêncIA"
                width={1562}
                height={1562}
              />
            </div>
          </div>
        </div>

        <div className={styles.footerBottom}>
          <span>© 2026 DOMINA CRM</span>
          <span>Feito no Brasil para quem vende.</span>
        </div>
      </footer>
    </main>
  );
}
