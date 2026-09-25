'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertCircle, CheckCircle } from 'lucide-react';
import { BrandLockup, PartnershipStrip } from '@/components/brand/brand-lockup';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

export default function EmailConfirmedPage() {
  return (
    <Suspense fallback={null}>
      <EmailConfirmedPageContent />
    </Suspense>
  );
}

function EmailConfirmedPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const invalid = searchParams.get('status') === 'invalid';
  const [seconds, setSeconds] = useState(3);

  useEffect(() => {
    if (invalid) return;

    const countdown = window.setInterval(() => {
      setSeconds((current) => Math.max(0, current - 1));
    }, 1000);
    const redirectTimer = window.setTimeout(() => {
      router.replace('/dashboard');
    }, 3000);

    return () => {
      window.clearInterval(countdown);
      window.clearTimeout(redirectTimer);
    };
  }, [invalid, router]);

  return (
    <div className="auth-shell flex min-h-screen items-center justify-center px-4 py-8">
      <Card className="auth-card border-border bg-card w-full max-w-md">
        <CardHeader className="items-center text-center">
          <BrandLockup compact className="mb-2" />
          <div
            className={`mb-2 flex h-12 w-12 items-center justify-center rounded-xl ${
              invalid ? 'bg-amber-500/10' : 'bg-primary/10'
            }`}
          >
            {invalid ? (
              <AlertCircle className="h-6 w-6 text-amber-400" />
            ) : (
              <CheckCircle className="text-primary h-6 w-6" />
            )}
          </div>
          <CardTitle className="text-foreground text-xl">
            {invalid
              ? 'Este link já foi usado ou expirou'
              : 'E-mail confirmado com sucesso!'}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {invalid
              ? 'Se você já confirmou seu e-mail, pode entrar normalmente. Caso contrário, solicite um novo link.'
              : `Sua conta está pronta. Você será direcionado ao DOMINA CRM em ${seconds} segundos.`}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Link href={invalid ? '/login' : '/dashboard'}>
            <Button className="w-full">
              {invalid ? 'Entrar no DOMINA CRM' : 'Acessar o DOMINA CRM'}
            </Button>
          </Link>
          {invalid ? (
            <Link href="/signup">
              <Button
                variant="outline"
                className="border-border text-muted-foreground hover:bg-muted hover:text-foreground w-full"
              >
                Solicitar novo link
              </Button>
            </Link>
          ) : null}
          <PartnershipStrip className="pt-3" />
        </CardContent>
      </Card>
    </div>
  );
}
