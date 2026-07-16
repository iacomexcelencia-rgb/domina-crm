"use client";

import Image from "next/image";
import { cn } from "@/lib/utils";

interface BrandLockupProps {
  compact?: boolean;
  className?: string;
}

export function BrandLockup({ compact = false, className }: BrandLockupProps) {
  return (
    <div className={cn("flex flex-col items-center text-center", className)}>
      <Image
        src="/brand/domina-crm.png"
        alt="DOMINA CRM"
        width={500}
        height={500}
        priority
        className={cn("h-auto object-contain", compact ? "w-32" : "w-52")}
      />
      {!compact ? (
        <p className="-mt-10 max-w-[22rem] text-sm leading-5 text-muted-foreground">
          Gestão comercial, relacionamento e WhatsApp em uma plataforma criada
          para quem vende em alto nível.
        </p>
      ) : null}
    </div>
  );
}

export function PartnershipStrip({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex items-center justify-center gap-3 rounded-md bg-[#101a39] px-3 py-2.5",
        className,
      )}
    >
      <span className="text-[9px] font-semibold uppercase tracking-[0.16em] text-white/65">
        Uma parceria
      </span>
      <Image
        src="/brand/fabrica-de-mentores.webp"
        alt="Fabrica de Mentores"
        width={232}
        height={112}
        className="h-8 w-auto object-contain"
      />
      <span className="h-6 w-px bg-white/20" />
      <span className="flex h-8 w-24 items-center overflow-hidden">
        <Image
          src="/brand/excelencia.png"
          alt="Excelencia"
          width={1562}
          height={1562}
          className="h-auto w-24 shrink-0 object-contain"
        />
      </span>
    </div>
  );
}
