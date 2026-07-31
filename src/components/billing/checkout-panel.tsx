"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { Check, CreditCard, Loader2, QrCode, ReceiptText } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type ProductCode = "essential" | "radar_100" | "radar_300" | "radar_1000";
type BillingType = "PIX" | "BOLETO" | "CREDIT_CARD";

const PRODUCTS: Array<{
  code: ProductCode;
  name: string;
  price: string;
  description: string;
}> = [
  {
    code: "essential",
    name: "DOMINA Essencial",
    price: "R$ 37,99/mês",
    description: "Até 3 usuários, Radar e DOMINA Mirror somente leitura.",
  },
  {
    code: "radar_100",
    name: "100 créditos Radar",
    price: "R$ 19,90",
    description: "Pacote válido por 12 meses após a confirmação.",
  },
  {
    code: "radar_300",
    name: "300 créditos Radar",
    price: "R$ 49,90",
    description: "Melhor opção para prospecção recorrente.",
  },
  {
    code: "radar_1000",
    name: "1.000 créditos Radar",
    price: "R$ 129,90",
    description: "Maior volume com menor custo por lead.",
  },
];

interface CheckoutResult {
  order?: {
    id: string;
    status: string;
    provider_invoice_url?: string | null;
  };
  pix?: {
    encodedImage?: string;
    payload?: string;
    expirationDate?: string;
  } | null;
  error?: string;
  message?: string;
}

export function CheckoutPanel() {
  const [product, setProduct] = useState<ProductCode>("essential");
  const [billingType, setBillingType] = useState<BillingType>("PIX");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<CheckoutResult | null>(null);
  const [customer, setCustomer] = useState({
    name: "",
    cpfCnpj: "",
    email: "",
    mobilePhone: "",
  });
  const [card, setCard] = useState({
    holderName: "",
    number: "",
    expiryMonth: "",
    expiryYear: "",
    ccv: "",
    postalCode: "",
    addressNumber: "",
  });

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("product");
    if (PRODUCTS.some((item) => item.code === requested)) {
      setProduct(requested as ProductCode);
    }
  }, []);

  async function submit() {
    if (!customer.name.trim() || !customer.cpfCnpj.trim()) {
      toast.error("Informe o nome e o CPF/CNPJ do pagador.");
      return;
    }
    setSubmitting(true);
    setResult(null);
    try {
      const idempotencyKey = crypto.randomUUID();
      const body: Record<string, unknown> = {
        product,
        billingType,
        customer,
        idempotencyKey,
      };
      if (billingType === "CREDIT_CARD") {
        body.creditCard = {
          holderName: card.holderName,
          number: card.number,
          expiryMonth: card.expiryMonth,
          expiryYear: card.expiryYear,
          ccv: card.ccv,
        };
        body.creditCardHolderInfo = {
          name: card.holderName || customer.name,
          email: customer.email,
          cpfCnpj: customer.cpfCnpj,
          postalCode: card.postalCode,
          addressNumber: card.addressNumber,
          mobilePhone: customer.mobilePhone,
        };
      }
      const response = await fetch("/api/billing/asaas/checkout", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": idempotencyKey,
        },
        body: JSON.stringify(body),
      });
      const payload = (await response.json()) as CheckoutResult;
      if (!response.ok) throw new Error(payload.message || payload.error);
      setResult(payload);
      toast.success("Cobrança criada com segurança.");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Não foi possível iniciar a cobrança.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Contratar ou adicionar créditos</CardTitle>
        <p className="text-sm text-muted-foreground">
          Escolha o produto e gere uma cobrança segura pelo Asaas.
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid gap-3 sm:grid-cols-2">
          {PRODUCTS.map((item) => (
            <button
              key={item.code}
              type="button"
              onClick={() => {
                setProduct(item.code);
                setResult(null);
              }}
              className={`rounded-xl border p-4 text-left transition-colors ${
                product === item.code
                  ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                  : "border-border hover:bg-muted/50"
              }`}
            >
              <span className="flex items-start justify-between gap-2">
                <strong>{item.name}</strong>
                {product === item.code ? (
                  <Check className="size-4 text-primary" />
                ) : null}
              </span>
              <span className="mt-1 block text-lg font-semibold">{item.price}</span>
              <span className="mt-1 block text-xs text-muted-foreground">
                {item.description}
              </span>
            </button>
          ))}
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <Field
            label="Nome ou razão social"
            value={customer.name}
            onChange={(name) => setCustomer({ ...customer, name })}
          />
          <Field
            label="CPF ou CNPJ"
            value={customer.cpfCnpj}
            onChange={(cpfCnpj) => setCustomer({ ...customer, cpfCnpj })}
          />
          <Field
            label="E-mail"
            type="email"
            value={customer.email}
            onChange={(email) => setCustomer({ ...customer, email })}
          />
          <Field
            label="Celular"
            value={customer.mobilePhone}
            onChange={(mobilePhone) => setCustomer({ ...customer, mobilePhone })}
          />
        </div>

        <div className="grid gap-2 sm:grid-cols-3">
          {(["PIX", "BOLETO", "CREDIT_CARD"] as const).map((method) => (
            <Button
              key={method}
              type="button"
              variant={billingType === method ? "default" : "outline"}
              onClick={() => setBillingType(method)}
            >
              {method === "PIX" ? <QrCode /> : method === "BOLETO" ? <ReceiptText /> : <CreditCard />}
              {method === "PIX" ? "Pix" : method === "BOLETO" ? "Boleto" : "Cartão"}
            </Button>
          ))}
        </div>

        {billingType === "CREDIT_CARD" ? (
          <div className="grid gap-3 rounded-xl border border-border p-4 md:grid-cols-2">
            <Field label="Nome no cartão" value={card.holderName} onChange={(holderName) => setCard({ ...card, holderName })} />
            <Field label="Número do cartão" value={card.number} onChange={(number) => setCard({ ...card, number })} />
            <Field label="Mês de validade" value={card.expiryMonth} onChange={(expiryMonth) => setCard({ ...card, expiryMonth })} />
            <Field label="Ano de validade" value={card.expiryYear} onChange={(expiryYear) => setCard({ ...card, expiryYear })} />
            <Field label="CVV" value={card.ccv} onChange={(ccv) => setCard({ ...card, ccv })} />
            <Field label="CEP" value={card.postalCode} onChange={(postalCode) => setCard({ ...card, postalCode })} />
            <Field label="Número do endereço" value={card.addressNumber} onChange={(addressNumber) => setCard({ ...card, addressNumber })} />
          </div>
        ) : null}

        <Button size="lg" disabled={submitting} onClick={() => void submit()}>
          {submitting ? <Loader2 className="animate-spin" /> : null}
          Gerar cobrança
        </Button>

        {result?.order ? (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
            <p className="font-medium">Cobrança criada</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Os créditos ou a assinatura serão liberados somente após a
              confirmação do Asaas.
            </p>
            {result.pix?.encodedImage ? (
              <Image
                src={`data:image/png;base64,${result.pix.encodedImage}`}
                alt="QR Code Pix"
                width={192}
                height={192}
                unoptimized
                className="mt-4 size-48 rounded-lg bg-white p-2"
              />
            ) : null}
            {result.pix?.payload ? (
              <Input className="mt-3" readOnly value={result.pix.payload} />
            ) : null}
            {result.order.provider_invoice_url ? (
              <Button
                className="mt-3"
                variant="outline"
                render={
                  <a
                    href={result.order.provider_invoice_url}
                    target="_blank"
                    rel="noreferrer"
                  />
                }
              >
                Abrir cobrança
              </Button>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
}) {
  const id = `checkout-${label.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
