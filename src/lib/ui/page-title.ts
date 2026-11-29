const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Painel',
  '/inbox': 'Conversas',
  '/lead-intake': 'Novos leads',
  '/notifications': 'Notificações',
  '/contacts': 'Contatos',
  '/agenda': 'Agenda',
  '/radar': 'Radar',
  '/pipelines': 'Funis',
  '/broadcasts': 'Campanhas',
  '/automations': 'Automações',
  '/flows': 'Fluxos',
  '/agents': 'Agentes IA',
  '/settings': 'Configurações',
  '/billing': 'Assinatura',
  '/commercial': 'Catálogo e propostas',
  '/admin': 'Admin global',
  '/checkout': 'Checkout',
};
export function getPageTitle(pathname: string) {
  return (
    PAGE_TITLES[pathname] ??
    Object.entries(PAGE_TITLES).find(([path]) =>
      pathname.startsWith(`${path}/`)
    )?.[1] ??
    'Painel'
  );
}
