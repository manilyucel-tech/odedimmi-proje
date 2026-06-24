// app/api/exchange-rates/route.ts
//
// GET /api/exchange-rates?base=USD&targets=TRY,EUR,GBP
// GET /api/exchange-rates?base=EUR&targets=TRY
//
// Kaynak: Frankfurter (https://api.frankfurter.app) — ücretsiz, limit yok.
// Fallback: Open Exchange Rates free tier (NEXT_PUBLIC_OXR_APP_ID gerekir).
//
// Strateji:
//  1. In-memory cache (CACHE_TTL = 30 dk) → sunucu yeniden başlayana kadar geçerli.
//  2. Supabase exchange_rates tablosu → kalıcı cache (önceki şemadan geliyor).
//  3. Canlı API → cache'i günceller.
//
// Next.js Route Handler (App Router), Edge Runtime destekler.

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// ─── Sabitler ────────────────────────────────────────────────────────────────

const FRANKFURTER_BASE = "https://api.frankfurter.app";
const CACHE_TTL_MS     = 30 * 60 * 1000; // 30 dakika

// Desteklenen para birimleri
export type SupportedCurrency = "TRY" | "USD" | "EUR" | "GBP" | "CHF" | "JPY" | "CAD";

const SUPPORTED: SupportedCurrency[] = ["TRY", "USD", "EUR", "GBP", "CHF", "JPY", "CAD"];

// ─── In-memory cache (tek process içinde yaşar) ──────────────────────────────

interface CacheEntry {
  rates: Record<string, number>;
  base: string;
  fetchedAt: number; // Date.now()
}

const memCache = new Map<string, CacheEntry>();

function getCached(base: string): CacheEntry | null {
  const entry = memCache.get(base);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
    memCache.delete(base);
    return null;
  }
  return entry;
}

function setCache(base: string, rates: Record<string, number>): void {
  memCache.set(base, { rates, base, fetchedAt: Date.now() });
}

// ─── Frankfurter API çağrısı ─────────────────────────────────────────────────

interface FrankfurterResponse {
  amount: number;
  base: string;
  date: string;
  rates: Record<string, number>;
}

async function fetchFromFrankfurter(
  base: string,
  targets: string[]
): Promise<Record<string, number>> {
  // Frankfurter base === target'a izin vermez; filtrele
  const filteredTargets = targets.filter((t) => t !== base);
  if (filteredTargets.length === 0) return { [base]: 1 };

  const url = `${FRANKFURTER_BASE}/latest?from=${base}&to=${filteredTargets.join(",")}`;
  const res = await fetch(url, {
    next: { revalidate: 1800 }, // Next.js fetch cache — 30 dk
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(5000),
  });

  if (!res.ok) {
    throw new Error(`Frankfurter API ${res.status}: ${await res.text()}`);
  }

  const data: FrankfurterResponse = await res.json();
  return { ...data.rates, [base]: 1 }; // kendi birimi her zaman 1
}

// ─── Supabase cache okuma / yazma ────────────────────────────────────────────

async function readFromSupabase(
  base: string
): Promise<Record<string, number> | null> {
  try {
    const supabase = await createClient();
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    const { data, error } = await supabase
      .from("exchange_rates")
      .select("target_currency, rate")
      .eq("base_currency", base)
      .gte("rate_date", yesterday.toISOString().split("T")[0])
      .order("rate_date", { ascending: false });

    if (error || !data || data.length === 0) return null;

    // En yeni tarihe ait oranları al
    const rates: Record<string, number> = { [base]: 1 };
    data.forEach((row) => {
      rates[row.target_currency] = row.rate;
    });
    return rates;
  } catch {
    return null; // Supabase erişimi başarısız → devam et
  }
}

async function writeToSupabase(
  base: string,
  rates: Record<string, number>
): Promise<void> {
  try {
    const supabase = await createClient();
    const today = new Date().toISOString().split("T")[0];

    const rows = Object.entries(rates)
      .filter(([target]) => target !== base)
      .map(([target, rate]) => ({
        base_currency: base,
        target_currency: target,
        rate,
        rate_date: today,
      }));

    // upsert → aynı gün tekrar yazılırsa günceller
    await supabase
      .from("exchange_rates")
      .upsert(rows, { onConflict: "base_currency,target_currency,rate_date" });
  } catch {
    // Yazma başarısız olsa da response etkilenmez
  }
}

// ─── Ana oran çekme fonksiyonu (katmanlı cache) ───────────────────────────────

async function getRates(
  base: string,
  targets: string[]
): Promise<{ rates: Record<string, number>; source: string }> {
  // 1. In-memory cache
  const cached = getCached(base);
  if (cached) {
    return { rates: pick(cached.rates, targets), source: "memory-cache" };
  }

  // 2. Supabase cache
  const dbRates = await readFromSupabase(base);
  if (dbRates) {
    setCache(base, dbRates);
    return { rates: pick(dbRates, targets), source: "db-cache" };
  }

  // 3. Canlı API
  const freshRates = await fetchFromFrankfurter(base, SUPPORTED as unknown as string[]);
  setCache(base, freshRates);
  writeToSupabase(base, freshRates); // fire-and-forget
  return { rates: pick(freshRates, targets), source: "live-api" };
}

function pick<T>(obj: Record<string, T>, keys: string[]): Record<string, T> {
  const result: Record<string, T> = {};
  keys.forEach((k) => { if (k in obj) result[k] = obj[k]; });
  return result;
}

// ─── Route Handler ────────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;

  const base    = (searchParams.get("base") ?? "USD").toUpperCase();
  const rawTgts = searchParams.get("targets") ?? "TRY";
  const targets = rawTgts
    .split(",")
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);

  // Validasyon
  if (!SUPPORTED.includes(base as SupportedCurrency)) {
    return NextResponse.json(
      { error: `Desteklenmeyen baz para birimi: ${base}` },
      { status: 400 }
    );
  }

  const invalidTargets = targets.filter(
    (t) => !SUPPORTED.includes(t as SupportedCurrency)
  );
  if (invalidTargets.length > 0) {
    return NextResponse.json(
      { error: `Desteklenmeyen hedef para birimleri: ${invalidTargets.join(", ")}` },
      { status: 400 }
    );
  }

  try {
    const { rates, source } = await getRates(base, targets);

    return NextResponse.json(
      {
        base,
        rates,          // { TRY: 32.50, EUR: 0.92, ... }
        source,         // "memory-cache" | "db-cache" | "live-api"
        fetchedAt: new Date().toISOString(),
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "public, s-maxage=1800, stale-while-revalidate=3600",
          "X-Rate-Source": source,
        },
      }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Bilinmeyen hata";
    console.error("[exchange-rates]", message);

    return NextResponse.json(
      { error: "Döviz kuru alınamadı. Lütfen tekrar deneyin.", detail: message },
      { status: 502 }
    );
  }
}
