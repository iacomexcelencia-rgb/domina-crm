'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle, KeyRound } from 'lucide-react';
import { BrandLockup, PartnershipStrip } from '@/components/brand/brand-lockup';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createClient } from '@/lib/supabase/client';

export default function ResetPasswordPage() {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (password.length < 6) {
      setError('A senha precisa ter pelo menos 6 caracteres');
      return;
    }

    if (password !== confirmation) {
      setError('As senhas não conferem');
      return;
    }

    setLoading(true);
    const supabase = createClient();
    const { error: updateError } = await supabase.auth.updateUser({ password });

    if (updateError) {
      setError(
        'Não foi possível atualizar a senha. Solicite um novo link de recuperação.'
      );
      setLoading(false);
      return;
    }

    setSuccess(true);
    setLoading(false);
  };

  if (success) {
    return (
      <div className="auth-shell flex min-h-screen items-center justify-center px-4 py-8">
        <Card className="auth-card border-border bg-card w-full max-w-md">
          <CardHeader className="items-center text-center">
            <BrandLockup compact className="mb-2" />
            <div className="bg-primary/10 mb-2 flex h-12 w-12 items-center justify-center rounded-xl">
              <CheckCircle className="text-primary h-6 w-6" />
            </div>
            <CardTitle className="text-foreground text-xl">
              Senha atualizada
            </CardTitle>
            <CardDescription className="text-muted-foreground">
              Sua nova senha já pode ser usada para acessar o DOMINA CRM.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/dashboard">
              <Button className="w-full">Acessar o DOMINA CRM</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="auth-shell flex min-h-screen items-center justify-center px-4 py-8">
      <Card className="auth-card border-border bg-card w-full max-w-md">
        <CardHeader className="items-center text-center">
          <BrandLockup compact className="mb-2" />
          <div className="bg-primary/10 mb-2 flex h-12 w-12 items-center justify-center rounded-xl">
            <KeyRound className="text-primary h-6 w-6" />
          </div>
          <CardTitle className="text-foreground text-xl">
            Crie uma nova senha
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Escolha uma senha com pelo menos 6 caracteres.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {error ? (
              <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                {error}
              </div>
            ) : null}
            <div className="flex flex-col gap-2">
              <Label htmlFor="password">Nova senha</Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                autoComplete="new-password"
                placeholder="Pelo menos 6 caracteres"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="confirmation">Confirmar nova senha</Label>
              <Input
                id="confirmation"
                type="password"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                required
                autoComplete="new-password"
                placeholder="Repita a nova senha"
              />
            </div>
            <Button type="submit" disabled={loading} className="mt-2 w-full">
              {loading ? 'Atualizando...' : 'Salvar nova senha'}
            </Button>
          </form>
          <Link
            href="/forgot-password"
            className="text-muted-foreground hover:text-foreground mt-6 block text-center text-sm"
          >
            Solicitar outro link
          </Link>
          <PartnershipStrip className="mt-6" />
        </CardContent>
      </Card>
    </div>
  );
}
