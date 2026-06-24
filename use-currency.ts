// hooks/use-currency.ts
//
// Kullanım:
//
//   // Basit: sabit baz para birimi
//   const { rates, convert, isLoading } = useCurrency("USD");
//   const tryValue = convert(19.99, "USD"); // → 649.67
//
//   // Çoklu: birden fazla kaynak para birimi
//   const { convert } = useMultiCurrency(["USD", "EUR", "GBP"]);
//   const tryValue = convert(32, "EUR"); // → 1126.40
//
//   // Anlık çevirici (input ile birlikte)
//   const { tryAmount, formatted, setAmount, setCurrency } = useLiveCurrencyInput();

"use client";

import useSWR from "swr";
import { useState, useCallback, useMemo } from "react";
import type { SupportedCurrency } from "@/app/api/exchange-rates/route";

// ─── Tipler ───────────────────────────────────────────────────────────────────

export interface ExchangeRateResponse {
  base: string;
  rates: Record<string, number>;
  source: "memory-cache" | "db-cache" | "live-api";
  fetchedAt: string;
}

export interface UseCurrencyReturn {
  rates: Record<string, number> | undefined;
  isLoading: boolean;
  isError: boolean;
  source: string | undefined;
  /** amount (kaynak para biriminde) → TRY karşılığı */
  convert: (amount: number, from?: string) => number;
  /** convert() + Türkçe para birimi formatı */
  convertFormatted: (amount: number, from?: string) => string;
}

// ─── Sabitler ─────────────────────────────────────────────────────────────────

const DEFAULT_TARGETS: SupportedCurrency[] = ["TRY", "EUR", "GBP", "CHF", "JPY", "CAD"];

// ─── Yardımcı fetcher (SWR için) ─────────────────────────────────────────────

async function fetcher(url: string): Promise<ExchangeRateResponse> {
  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return res.json();
}

function buildUrl(base: string, targets: string[]): string {
  const t = targets.filter((c) => c !== base).join(",");
  return `/api/exchange-rates?base=${base}&targets=${t}`;
}

// ─── TRY formatlayıcı ─────────────────────────────────────────────────────────

const tryFormatter = new Intl.NumberFormat("tr-TR", {
  style: "currency",
  currency: "TRY",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatTRY(amount: number): string {
  return tryFormatter.format(amount);
}

// ─── useCurrency ──────────────────────────────────────────────────────────────
// Tek bir baz para birimi için kurları çeker.
// Örn: useCurrency("USD") → USD bazlı tüm kurları getirir.

export function useCurrency(
  base: SupportedCurrency = "USD",
  targets: SupportedCurrency[] = DEFAULT_TARGETS
): UseCurrencyReturn {
  const url = buildUrl(base, targets);

  const { data, error, isLoading } = useSWR<ExchangeRateResponse>(url, fetcher, {
    refreshInterval: 30 * 60 * 1000, // 30 dk'da bir yenile
    revalidateOnFocus: false,         // sekme odaklanınca tekrar çekme
    dedupingInterval: 5 * 60 * 1000, // 5 dk içinde aynı isteği tekrarlama
    keepPreviousData: true,           // yeni veri gelene kadar eskiyi göster
    onErrorRetry: (err, _key, _cfg, retry, { retryCount }) => {
      if (retryCount >= 3) return;
      setTimeout(() => retry(retryCount), 5000 * (retryCount + 1));
    },
  });

  // Çevirme fonksiyonu: amount (base cinsinden) → TRY
  const convert = useCallback(
    (amount: number, from?: string): number => {
      const sourceCurrency = from ?? base;

      // Kaynak zaten TRY ise çevirme gerekmiyor
      if (sourceCurrency === "TRY") return amount;

      if (!data?.rates) return 0;

      // Kaynak baz para birimi ise doğrudan TRY kurunu kullan
      if (sourceCurrency === base) {
        const rate = data.rates["TRY"] ?? 1;
        return amount * rate;
      }

      // Çapraz kur: from → base → TRY
      // Önce from'u base'e çevir (rates[from] = 1 base cinsinden from)
      // Sonra base → TRY
      const fromRate = data.rates[sourceCurrency]; // 1 base = ? from
      const toTRY    = data.rates["TRY"] ?? 1;     // 1 base = ? TRY

      if (!fromRate) return 0;

      // amount (from) ÷ fromRate → base; × toTRY → TRY
      return (amount / fromRate) * toTRY;
    },
    [data, base]
  );

  const convertFormatted = useCallback(
    (amount: number, from?: string): string => formatTRY(convert(amount, from)),
    [convert]
  );

  return {
    rates: data?.rates,
    isLoading,
    isError: !!error,
    source: data?.source,
    convert,
    convertFormatted,
  };
}

// ─── useMultiCurrency ─────────────────────────────────────────────────────────
// Birden fazla kaynak para birimi destekler.
// Her baz için ayrı SWR key oluşturur; istemci bunu tek bir convert() ile kullanır.

export function useMultiCurrency(
  bases: SupportedCurrency[] = ["USD", "EUR", "GBP"]
): {
  isLoading: boolean;
  isError: boolean;
  convert: (amount: number, from: SupportedCurrency) => number;
  convertFormatted: (amount: number, from: SupportedCurrency) => string;
} {
  // Her baz için ayrı SWR hook çağrısı (hook kuralına uygun: sabit sayıda çağrı)
  const usd = useCurrency("USD", DEFAULT_TARGETS);
  const eur = useCurrency("EUR", DEFAULT_TARGETS);
  const gbp = useCurrency("GBP", DEFAULT_TARGETS);
  const chf = useCurrency("CHF", DEFAULT_TARGETS);

  const hookMap: Record<string, UseCurrencyReturn> = useMemo(
    () => ({ USD: usd, EUR: eur, GBP: gbp, CHF: chf }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [usd.rates, eur.rates, gbp.rates, chf.rates]
  );

  const isLoading = bases.some((b) => hookMap[b]?.isLoading ?? false);
  const isError   = bases.some((b) => hookMap[b]?.isError ?? false);

  const convert = useCallback(
    (amount: number, from: SupportedCurrency): number => {
      if (from === "TRY") return amount;
      return hookMap[from]?.convert(amount) ?? 0;
    },
    [hookMap]
  );

  const convertFormatted = useCallback(
    (amount: number, from: SupportedCurrency): string =>
      formatTRY(convert(amount, from)),
    [convert]
  );

  return { isLoading, isError, convert, convertFormatted };
}

// ─── useLiveCurrencyInput ─────────────────────────────────────────────────────
// Form input'uyla birlikte kullanım için anlık çevirici.
// Kullanıcı rakam ve para birimi değiştirdikçe TRY karşılığını hesaplar.
//
// Kullanım:
//   const { tryAmount, formatted, setAmount, setCurrency, currency, rate } =
//     useLiveCurrencyInput({ defaultCurrency: "USD", defaultAmount: "" });

interface UseLiveCurrencyInputOptions {
  defaultCurrency?: SupportedCurrency;
  defaultAmount?: string;
  targetCurrency?: "TRY"; // şimdilik sabit, genişletilebilir
}

interface UseLiveCurrencyInputReturn {
  amount: string;
  currency: SupportedCurrency;
  tryAmount: number;          // hesaplanmış TRY değeri
  formatted: string;          // "₺1.234,56" formatı
  rate: number | undefined;   // 1 currency = ? TRY
  isLoading: boolean;
  isError: boolean;
  setAmount: (v: string) => void;
  setCurrency: (v: SupportedCurrency) => void;
  /** Input'u temizler */
  reset: () => void;
}

export function useLiveCurrencyInput(
  options: UseLiveCurrencyInputOptions = {}
): UseLiveCurrencyInputReturn {
  const {
    defaultCurrency = "USD",
    defaultAmount = "",
  } = options;

  const [amount, setAmountRaw]   = useState<string>(defaultAmount);
  const [currency, setCurrencyRaw] = useState<SupportedCurrency>(defaultCurrency);

  const { rates, isLoading, isError, convert } = useCurrency(currency, ["TRY"]);

  // Sadece sayısal girişe izin ver (virgül veya nokta ondalık ayracı olabilir)
  const setAmount = useCallback((value: string) => {
    const cleaned = value.replace(/[^\d.,]/g, "").replace(",", ".");
    setAmountRaw(cleaned);
  }, []);

  const setCurrency = useCallback((value: SupportedCurrency) => {
    setCurrencyRaw(value);
  }, []);

  const reset = useCallback(() => {
    setAmountRaw("");
  }, []);

  const numericAmount = parseFloat(amount) || 0;
  const tryAmount     = currency === "TRY" ? numericAmount : convert(numericAmount);
  const formatted     = formatTRY(tryAmount);
  const rate          = currency === "TRY" ? 1 : rates?.["TRY"];

  return {
    amount,
    currency,
    tryAmount,
    formatted,
    rate,
    isLoading,
    isError,
    setAmount,
    setCurrency,
    reset,
  };
}
