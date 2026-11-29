'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';
import { documentCompany, MAIN_OWNER_ID, readCompanyHint } from '@/lib/auth/company-context';
import { navigateToCompany } from '@/lib/auth/company-navigation';
import { OPERATION_360_PATH } from '@/lib/platform/operation-360';
import { Button } from '@/components/ui/button';

type Company = { id: string; name: string; active: boolean; home: boolean };

export function CompanySelector() {
  const { user } = useAuth();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [switching, setSwitching] = useState(false);
  useEffect(() => {
    if (user?.id !== MAIN_OWNER_ID && documentCompany === 'home') return;
    let mounted = true;
    fetch('/api/account/companies', { cache: 'no-store' }).then(async res => {
      if (!res.ok || !mounted) return;
      const data = await res.json();
      if (!mounted) return;
      if (documentCompany !== readCompanyHint()) location.replace('/dashboard');
      else setCompanies(data.companies);
    }).catch(() => { if (mounted) toast.error('Não foi possível carregar as empresas.'); });
    return () => { mounted = false; };
  }, [user?.id]);

  const active = companies.find(company => company.active);
  if (user?.id !== MAIN_OWNER_ID || !active || companies.length < 2) return null;
  const home = companies.find(company => company.home);

  async function switchCompany(target: string, path = '/dashboard') {
    if (!active || switching) return;
    setSwitching(true);
    try {
      await navigateToCompany(active.id, target, path, true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível trocar de empresa.');
      setSwitching(false);
    }
  }

  return (
    <div className="flex items-center gap-1.5">
      {home && !active.home && (
        <Button size="sm" variant="ghost" disabled={switching}
          aria-label="Voltar à Central da Operação 360"
          onClick={() => void switchCompany(home.id, OPERATION_360_PATH)}>
          <span className="sm:hidden">360</span>
          <span className="hidden sm:inline">Operação 360</span>
        </Button>
      )}
      <select aria-label="Empresa ativa" value={active.id} disabled={switching}
        className="border-border bg-background h-9 max-w-32 rounded-md border px-2 text-sm sm:max-w-52"
        onChange={event => void switchCompany(event.target.value)}>
        {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
      </select>
    </div>
  );
}
