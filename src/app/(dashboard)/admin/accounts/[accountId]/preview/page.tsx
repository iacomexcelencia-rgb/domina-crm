import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import {
  ArrowLeft,
  Cake,
  Eye,
  GitBranch,
  MessageSquareText,
  Search,
  ShieldCheck,
  Users,
} from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ForbiddenError, UnauthorizedError } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { formatBirthday, getUpcomingBirthdays } from '@/lib/contacts/birthday';
import {
  parseSupportPreviewPage,
  parseSupportPreviewSection,
  sanitizeSupportPreviewSearch,
  type SupportPreviewSection,
} from '@/lib/platform/account-preview';

const PAGE_SIZE = 25;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface PreviewPageProps {
  params: Promise<{ accountId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

interface PreviewContact {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  company: string | null;
  city: string | null;
  state_code: string | null;
  birthday_day: number | null;
  birthday_month: number | null;
  birthday_year: number | null;
  created_at: string;
}

interface PreviewStage {
  id: string;
  pipeline_id: string;
  name: string;
  position: number;
  color: string;
}

interface PreviewDeal {
  id: string;
  title: string;
  stage_id: string;
  status: string | null;
  created_at: string;
  contact: { name: string | null; phone: string } | null;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(value));
}

function previewHref(
  accountId: string,
  section: SupportPreviewSection,
  extras: Record<string, string | number | undefined> = {}
): string {
  const params = new URLSearchParams({ section });
  Object.entries(extras).forEach(([key, value]) => {
    if (value !== undefined && value !== '') params.set(key, String(value));
  });
  return `/admin/accounts/${accountId}/preview?${params.toString()}`;
}

function StatCard({
  icon: Icon,
  label,
  value,
  detail,
}: {
  icon: typeof Users;
  label: string;
  value: number;
  detail: string;
}) {
  return (
    <Card className="nova:border-border/70 nova:bg-card/78 nova:shadow-[var(--nova-shadow-sm)]">
      <CardContent className="flex items-center gap-4">
        <span className="bg-primary/10 text-primary flex size-11 shrink-0 items-center justify-center rounded-xl">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <div>
          <p className="text-muted-foreground text-xs font-medium tracking-[0.12em] uppercase">
            {label}
          </p>
          <p className="text-foreground mt-1 text-2xl font-bold">{value}</p>
          <p className="text-muted-foreground mt-0.5 text-xs">{detail}</p>
        </div>
      </CardContent>
    </Card>
  );
}

export default async function PlatformAccountPreviewPage({
  params,
  searchParams,
}: PreviewPageProps) {
  const [{ accountId }, rawSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);
  if (!UUID_PATTERN.test(accountId)) notFound();

  let platformContext: Awaited<ReturnType<typeof requirePlatformAdmin>>;
  try {
    platformContext = await requirePlatformAdmin();
  } catch (error) {
    if (error instanceof UnauthorizedError) redirect('/login');
    if (error instanceof ForbiddenError) redirect('/dashboard');
    throw error;
  }

  const { user, admin } = platformContext;
  const section = parseSupportPreviewSection(rawSearchParams.section);
  const requestedPage = parseSupportPreviewPage(rawSearchParams.page);
  const search = sanitizeSupportPreviewSearch(rawSearchParams.q);

  const { data: account, error: accountError } = await admin
    .from('accounts')
    .select('id, name, created_at, billing_status')
    .eq('id', accountId)
    .maybeSingle();

  if (accountError) throw new Error('Could not load support preview account');
  if (!account) notFound();

  const { error: auditError } = await admin
    .from('platform_support_access_logs')
    .insert({
      platform_admin_user_id: user.id,
      account_id: accountId,
      section,
      page_number: requestedPage,
      has_search: search.length > 0,
    });

  if (auditError) {
    console.error('[support preview] audit log failed:', auditError);
    throw new Error('Could not record support preview access');
  }

  const [
    contactsCountResult,
    conversationsCountResult,
    dealsCountResult,
    pipelinesResult,
    birthdayContactsResult,
    recentContactsResult,
  ] = await Promise.all([
    admin
      .from('contacts')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId),
    admin
      .from('conversations')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('status', 'open'),
    admin
      .from('deals')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId),
    admin
      .from('pipelines')
      .select('id, name, created_at')
      .eq('account_id', accountId)
      .order('created_at'),
    admin
      .from('contacts')
      .select('id, name, phone, birthday_day, birthday_month, birthday_year')
      .eq('account_id', accountId)
      .not('birthday_day', 'is', null)
      .not('birthday_month', 'is', null)
      .limit(5000),
    admin
      .from('contacts')
      .select(
        'id, name, phone, email, company, city, state_code, birthday_day, birthday_month, birthday_year, created_at'
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(6),
  ]);

  const baseErrors = [
    contactsCountResult.error,
    conversationsCountResult.error,
    dealsCountResult.error,
    pipelinesResult.error,
    birthdayContactsResult.error,
    recentContactsResult.error,
  ].filter(Boolean);
  if (baseErrors.length > 0) {
    console.error('[support preview] base query failed:', baseErrors);
    throw new Error('Could not load support preview data');
  }

  const contactsCount = contactsCountResult.count ?? 0;
  const openConversationsCount = conversationsCountResult.count ?? 0;
  const dealsCount = dealsCountResult.count ?? 0;
  const pipelines = pipelinesResult.data ?? [];
  const upcomingBirthdays = getUpcomingBirthdays(
    (birthdayContactsResult.data ?? []).map((contact) => ({
      id: contact.id,
      name: contact.name,
      phone: contact.phone,
      day: contact.birthday_day!,
      month: contact.birthday_month!,
      year: contact.birthday_year,
    })),
    new Date(),
    30
  );

  let contactRows: PreviewContact[] = [];
  let filteredContactsCount = contactsCount;
  let page = requestedPage;

  if (section === 'contacts') {
    let countQuery = admin
      .from('contacts')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId);
    if (search) {
      const term = `%${search}%`;
      countQuery = countQuery.or(
        `name.ilike.${term},phone.ilike.${term},email.ilike.${term},company.ilike.${term}`
      );
    }
    const countResult = await countQuery;
    if (countResult.error) throw new Error('Could not count preview contacts');
    filteredContactsCount = countResult.count ?? 0;
    const totalPages = Math.max(
      1,
      Math.ceil(filteredContactsCount / PAGE_SIZE)
    );
    page = Math.min(requestedPage, totalPages);

    let contactsQuery = admin
      .from('contacts')
      .select(
        'id, name, phone, email, company, city, state_code, birthday_day, birthday_month, birthday_year, created_at'
      )
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
    if (search) {
      const term = `%${search}%`;
      contactsQuery = contactsQuery.or(
        `name.ilike.${term},phone.ilike.${term},email.ilike.${term},company.ilike.${term}`
      );
    }
    const contactsResult = await contactsQuery;
    if (contactsResult.error)
      throw new Error('Could not load preview contacts');
    contactRows = (contactsResult.data ?? []) as PreviewContact[];
  }

  let stages: PreviewStage[] = [];
  let deals: PreviewDeal[] = [];
  let selectedPipelineId = '';
  let pipelineDealCount = 0;

  if (section === 'pipeline' && pipelines.length > 0) {
    const requestedPipeline = Array.isArray(rawSearchParams.pipeline)
      ? rawSearchParams.pipeline[0]
      : rawSearchParams.pipeline;
    selectedPipelineId = pipelines.some(
      (pipeline) => pipeline.id === requestedPipeline
    )
      ? requestedPipeline!
      : pipelines[0].id;

    const [stagesResult, dealsResult] = await Promise.all([
      admin
        .from('pipeline_stages')
        .select('id, pipeline_id, name, position, color')
        .eq('pipeline_id', selectedPipelineId)
        .order('position'),
      admin
        .from('deals')
        .select(
          'id, title, stage_id, status, created_at, contact:contacts(name, phone)',
          { count: 'exact' }
        )
        .eq('account_id', accountId)
        .eq('pipeline_id', selectedPipelineId)
        .order('created_at', { ascending: false })
        .limit(500),
    ]);
    if (stagesResult.error || dealsResult.error) {
      console.error('[support preview] pipeline query failed:', {
        stages: stagesResult.error,
        deals: dealsResult.error,
      });
      throw new Error('Could not load preview pipeline');
    }
    stages = (stagesResult.data ?? []) as PreviewStage[];
    deals = (dealsResult.data ?? []) as unknown as PreviewDeal[];
    pipelineDealCount = dealsResult.count ?? deals.length;
  }

  const navItems: Array<{
    section: SupportPreviewSection;
    label: string;
    icon: typeof Users;
  }> = [
    { section: 'overview', label: 'Visão geral', icon: Eye },
    { section: 'contacts', label: 'Contatos', icon: Users },
    { section: 'pipeline', label: 'Funil', icon: GitBranch },
  ];

  return (
    <div className="space-y-5 pb-10">
      <div className="sticky top-0 z-30 -mx-4 border-b border-amber-300/50 bg-amber-50/95 px-4 py-3 shadow-sm backdrop-blur sm:-mx-6 sm:px-6 dark:border-amber-500/25 dark:bg-amber-950/90">
        <div className="mx-auto flex max-w-[1600px] flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-amber-400/20 text-amber-700 dark:text-amber-300">
              <ShieldCheck className="size-5" aria-hidden="true" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-amber-950 dark:text-amber-50">
                  Visualização administrativa: {account.name}
                </p>
                <Badge className="border-amber-500/40 bg-amber-400/15 text-amber-800 dark:text-amber-200">
                  Somente leitura
                </Badge>
              </div>
              <p className="mt-0.5 text-xs text-amber-800/80 dark:text-amber-200/75">
                Você continua autenticado como administrador. Nenhuma ação do
                cliente está disponível e este acesso foi registrado.
              </p>
            </div>
          </div>
          <Button variant="outline" render={<Link href="/admin" />}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            Sair da visualização
          </Button>
        </div>
      </div>

      <header className="nova:rounded-2xl nova:border nova:border-border/70 nova:bg-[linear-gradient(120deg,var(--card),color-mix(in_oklch,var(--primary)_5%,var(--card)))] nova:p-5 nova:shadow-[var(--nova-shadow-sm)] space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-primary text-xs font-semibold tracking-[0.15em] uppercase">
              Central de suporte
            </p>
            <h1 className="text-foreground mt-1 text-2xl font-bold">
              {account.name}
            </h1>
            <p className="text-muted-foreground mt-1 text-sm">
              Conta criada em {formatDate(account.created_at)} · status{' '}
              {account.billing_status}
            </p>
          </div>
          <p className="text-muted-foreground max-w-md text-xs sm:text-right">
            Esta é uma representação segura dos dados da empresa. Controles de
            edição, envio e exclusão foram removidos de propósito.
          </p>
        </div>

        <nav aria-label="Áreas da conta" className="flex gap-2 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = item.section === section;
            return (
              <Link
                key={item.section}
                href={previewHref(accountId, item.section)}
                prefetch={false}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <Icon className="size-4" aria-hidden="true" />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </header>

      {section === 'overview' ? (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              icon={Users}
              label="Contatos"
              value={contactsCount}
              detail="cadastros na conta"
            />
            <StatCard
              icon={GitBranch}
              label="Negócios"
              value={dealsCount}
              detail={`${pipelines.length} funil${pipelines.length === 1 ? '' : 'is'}`}
            />
            <StatCard
              icon={MessageSquareText}
              label="Conversas abertas"
              value={openConversationsCount}
              detail="aguardando atendimento"
            />
            <StatCard
              icon={Cake}
              label="Aniversários"
              value={upcomingBirthdays.length}
              detail="nos próximos 30 dias"
            />
          </div>

          <div className="grid gap-5 xl:grid-cols-[1.35fr_0.65fr]">
            <Card>
              <CardHeader>
                <CardTitle>Contatos recentes</CardTitle>
                <CardDescription>
                  Os últimos cadastros vistos pelo cliente.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Nome</TableHead>
                      <TableHead>WhatsApp</TableHead>
                      <TableHead>Aniversário</TableHead>
                      <TableHead>Cadastro</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(recentContactsResult.data ?? []).map((contact) => (
                      <TableRow key={contact.id}>
                        <TableCell className="font-medium">
                          {contact.name || 'Sem nome'}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {contact.phone || 'Não informado'}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {formatBirthday(contact) || '-'}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {formatDate(contact.created_at)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Próximos aniversários</CardTitle>
                <CardDescription>Janela dos próximos 30 dias.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {upcomingBirthdays.slice(0, 8).map((birthday) => (
                  <div
                    key={birthday.id}
                    className="border-border flex items-center justify-between gap-3 rounded-xl border p-3"
                  >
                    <div className="min-w-0">
                      <p className="text-foreground truncate font-medium">
                        {birthday.name || 'Sem nome'}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {formatBirthday({
                          birthday_day: birthday.day,
                          birthday_month: birthday.month,
                          birthday_year: birthday.year,
                        })}
                      </p>
                    </div>
                    <Badge variant="outline">
                      {birthday.daysUntil === 0
                        ? 'Hoje'
                        : `${birthday.daysUntil} dia${birthday.daysUntil === 1 ? '' : 's'}`}
                    </Badge>
                  </div>
                ))}
                {upcomingBirthdays.length === 0 ? (
                  <p className="text-muted-foreground py-8 text-center text-sm">
                    Nenhum aniversário nos próximos 30 dias.
                  </p>
                ) : null}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}

      {section === 'contacts' ? (
        <Card className="overflow-visible">
          <CardHeader>
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <CardTitle>Contatos</CardTitle>
                <CardDescription className="mt-1">
                  {filteredContactsCount} contato
                  {filteredContactsCount === 1 ? '' : 's'} encontrado
                  {filteredContactsCount === 1 ? '' : 's'}.
                </CardDescription>
              </div>
              <form
                action={`/admin/accounts/${accountId}/preview`}
                className="flex w-full max-w-lg gap-2"
              >
                <input type="hidden" name="section" value="contacts" />
                <label className="relative flex-1">
                  <span className="sr-only">Buscar contatos</span>
                  <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                  <input
                    name="q"
                    defaultValue={search}
                    maxLength={80}
                    placeholder="Buscar por nome, WhatsApp, email ou empresa"
                    className="border-input bg-background focus-visible:border-ring focus-visible:ring-ring/50 h-9 w-full rounded-lg border py-2 pr-3 pl-9 text-sm outline-none focus-visible:ring-3"
                  />
                </label>
                <Button type="submit">Buscar</Button>
              </form>
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nome</TableHead>
                  <TableHead>WhatsApp</TableHead>
                  <TableHead className="hidden md:table-cell">Email</TableHead>
                  <TableHead className="hidden lg:table-cell">
                    Empresa
                  </TableHead>
                  <TableHead className="hidden xl:table-cell">
                    Localização
                  </TableHead>
                  <TableHead>Aniversário</TableHead>
                  <TableHead className="hidden lg:table-cell">
                    Cadastro
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {contactRows.map((contact) => (
                  <TableRow key={contact.id}>
                    <TableCell className="font-medium">
                      {contact.name || 'Sem nome'}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {contact.phone || 'Não informado'}
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden md:table-cell">
                      {contact.email || '-'}
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden lg:table-cell">
                      {contact.company || '-'}
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden xl:table-cell">
                      {[contact.city, contact.state_code]
                        .filter(Boolean)
                        .join(' / ') || '-'}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatBirthday(contact) || '-'}
                    </TableCell>
                    <TableCell className="text-muted-foreground hidden lg:table-cell">
                      {formatDate(contact.created_at)}
                    </TableCell>
                  </TableRow>
                ))}
                {contactRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="py-14 text-center">
                      <Users className="text-muted-foreground mx-auto size-8" />
                      <p className="text-muted-foreground mt-2 text-sm">
                        Nenhum contato corresponde à busca.
                      </p>
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>

            {filteredContactsCount > PAGE_SIZE ? (
              <div className="border-border mt-4 flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-muted-foreground text-xs">
                  Mostrando {(page - 1) * PAGE_SIZE + 1}–
                  {Math.min(page * PAGE_SIZE, filteredContactsCount)} de{' '}
                  {filteredContactsCount}
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    disabled={page <= 1}
                    render={
                      page > 1 ? (
                        <Link
                          href={previewHref(accountId, 'contacts', {
                            q: search,
                            page: page - 1,
                          })}
                          prefetch={false}
                        />
                      ) : undefined
                    }
                  >
                    Anterior
                  </Button>
                  <span className="text-muted-foreground px-2 text-xs">
                    Página {page} de{' '}
                    {Math.ceil(filteredContactsCount / PAGE_SIZE)}
                  </span>
                  <Button
                    variant="outline"
                    disabled={
                      page >= Math.ceil(filteredContactsCount / PAGE_SIZE)
                    }
                    render={
                      page < Math.ceil(filteredContactsCount / PAGE_SIZE) ? (
                        <Link
                          href={previewHref(accountId, 'contacts', {
                            q: search,
                            page: page + 1,
                          })}
                          prefetch={false}
                        />
                      ) : undefined
                    }
                  >
                    Próxima
                  </Button>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {section === 'pipeline' ? (
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <CardTitle>Funil de vendas</CardTitle>
                  <CardDescription className="mt-1">
                    {pipelineDealCount} negócio
                    {pipelineDealCount === 1 ? '' : 's'} no funil selecionado. A
                    prévia exibe no máximo 500 cartões.
                  </CardDescription>
                </div>
                {pipelines.length > 1 ? (
                  <div className="flex flex-wrap gap-2">
                    {pipelines.map((pipeline) => (
                      <Link
                        key={pipeline.id}
                        href={previewHref(accountId, 'pipeline', {
                          pipeline: pipeline.id,
                        })}
                        prefetch={false}
                        className={`inline-flex min-h-9 items-center rounded-lg border px-3 text-sm font-medium ${
                          pipeline.id === selectedPipelineId
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border text-muted-foreground hover:bg-muted'
                        }`}
                      >
                        {pipeline.name}
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            </CardHeader>
          </Card>

          {pipelines.length === 0 ? (
            <Card>
              <CardContent className="py-14 text-center">
                <GitBranch className="text-muted-foreground mx-auto size-9" />
                <p className="text-muted-foreground mt-3 text-sm">
                  Esta conta ainda não possui um funil.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="flex gap-4 overflow-x-auto pb-4">
              {stages.map((stage) => {
                const stageDeals = deals.filter(
                  (deal) => deal.stage_id === stage.id
                );
                return (
                  <section
                    key={stage.id}
                    className="border-border bg-muted/25 w-[310px] shrink-0 rounded-2xl border p-3"
                    aria-labelledby={`stage-${stage.id}`}
                  >
                    <div className="mb-3 flex items-center justify-between gap-2 px-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: stage.color }}
                        />
                        <h2
                          id={`stage-${stage.id}`}
                          className="text-foreground truncate text-sm font-semibold"
                        >
                          {stage.name}
                        </h2>
                      </div>
                      <Badge variant="secondary">{stageDeals.length}</Badge>
                    </div>
                    <div className="space-y-2">
                      {stageDeals.map((deal) => (
                        <article
                          key={deal.id}
                          className="border-border bg-card rounded-xl border p-3 shadow-sm"
                        >
                          <p className="text-foreground font-medium">
                            {deal.contact?.name || deal.title}
                          </p>
                          <p className="text-muted-foreground mt-1 text-xs">
                            {deal.contact?.phone || 'WhatsApp não informado'}
                          </p>
                          <div className="mt-3 flex items-center justify-between gap-2">
                            <Badge variant="outline">
                              {deal.status || 'open'}
                            </Badge>
                            <span className="text-muted-foreground text-[11px]">
                              {formatDate(deal.created_at)}
                            </span>
                          </div>
                        </article>
                      ))}
                      {stageDeals.length === 0 ? (
                        <p className="text-muted-foreground py-8 text-center text-xs">
                          Nenhum negócio nesta etapa.
                        </p>
                      ) : null}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
