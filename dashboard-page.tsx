"use client";

import { useMemo, useState } from "react";
import {
  TrendingUp,
  TrendingDown,
  Wallet,
  ChevronDown,
  ArrowUpRight,
  ArrowDownRight,
} from "lucide-react";
import { cn } from "@/lib/utils";

// ─── Tipler ────────────────────────────────────────────────────────────────────

type Currency = "TRY" | "USD" | "EUR" | "GBP";

interface ExchangeRate {
  currency: Currency;
  rate: number; // 1 birim = X TRY
  flag: string;
}

interface Transaction {
  id: string;
  name: string;
  subtitle: string;
  category: string;
  categoryColor: string;
  categoryBg: string;
  categoryText: string;
  date: string;
  amount: number;       // orijinal tutar (pozitif = gelir, negatif = gider)
  currency: Currency;
  avatarBg: string;
  avatarText: string;
}

interface CategoryLimit {
  label: string;
  spent: number;    // TRY
  limit: number;    // TRY
  color: string;
}

// ─── Mock veri ─────────────────────────────────────────────────────────────────

const EXCHANGE_RATES: ExchangeRate[] = [
  { currency: "TRY", rate: 1,     flag: "🇹🇷" },
  { currency: "USD", rate: 32.50, flag: "🇺🇸" },
  { currency: "EUR", rate: 35.20, flag: "🇪🇺" },
  { currency: "GBP", rate: 41.80, flag: "🇬🇧" },
];

const TRANSACTIONS: Transaction[] = [
  {
    id: "1",
    name: "Migros",
    subtitle: "Süpermarket",
    category: "Market",
    categoryColor: "#d85a30",
    categoryBg: "bg-orange-50",
    categoryText: "text-orange-800",
    date: "24 Haz",
    amount: -847.20,
    currency: "TRY",
    avatarBg: "bg-blue-50",
    avatarText: "text-blue-700",
  },
  {
    id: "2",
    name: "Maaş",
    subtitle: "Gelir",
    category: "Gelir",
    categoryColor: "#639922",
    categoryBg: "bg-green-50",
    categoryText: "text-green-800",
    date: "23 Haz",
    amount: 45000,
    currency: "TRY",
    avatarBg: "bg-green-50",
    avatarText: "text-green-700",
  },
  {
    id: "3",
    name: "Netflix",
    subtitle: "Abonelik",
    category: "Eğlence",
    categoryColor: "#d4537e",
    categoryBg: "bg-pink-50",
    categoryText: "text-pink-800",
    date: "22 Haz",
    amount: -19.98,
    currency: "USD",
    avatarBg: "bg-amber-50",
    avatarText: "text-amber-800",
  },
  {
    id: "4",
    name: "Amazon",
    subtitle: "Online alışveriş",
    category: "Market",
    categoryColor: "#d85a30",
    categoryBg: "bg-orange-50",
    categoryText: "text-orange-800",
    date: "21 Haz",
    amount: -32.00,
    currency: "EUR",
    avatarBg: "bg-purple-50",
    avatarText: "text-purple-700",
  },
  {
    id: "5",
    name: "Kira",
    subtitle: "Konut",
    category: "Konut",
    categoryColor: "#e24b4a",
    categoryBg: "bg-red-50",
    categoryText: "text-red-800",
    date: "20 Haz",
    amount: -18000,
    currency: "TRY",
    avatarBg: "bg-red-50",
    avatarText: "text-red-700",
  },
  {
    id: "6",
    name: "Serbest çalışma",
    subtitle: "Ek gelir",
    category: "Gelir",
    categoryColor: "#639922",
    categoryBg: "bg-green-50",
    categoryText: "text-green-800",
    date: "18 Haz",
    amount: 172.60,
    currency: "GBP",
    avatarBg: "bg-teal-50",
    avatarText: "text-teal-700",
  },
  {
    id: "7",
    name: "İstanbul Kart",
    subtitle: "Toplu taşıma",
    category: "Ulaşım",
    categoryColor: "#185fa5",
    categoryBg: "bg-blue-50",
    categoryText: "text-blue-800",
    date: "17 Haz",
    amount: -500,
    currency: "TRY",
    avatarBg: "bg-sky-50",
    avatarText: "text-sky-700",
  },
];

const CATEGORY_LIMITS: CategoryLimit[] = [
  { label: "Market",    spent: 6540,  limit: 8000,  color: "#d85a30" },
  { label: "Kira",      spent: 18000, limit: 18000, color: "#e24b4a" },
  { label: "Ulaşım",   spent: 2750,  limit: 5000,  color: "#ba7517" },
  { label: "Eğlence",  spent: 1020,  limit: 3000,  color: "#639922" },
  { label: "Faturalar", spent: 3400,  limit: 5000,  color: "#185fa5" },
];

// ─── Yardımcılar ────────────────────────────────────────────────────────────────

function toTRY(amount: number, currency: Currency, rates: ExchangeRate[]): number {
  const r = rates.find((x) => x.currency === currency);
  return Math.abs(amount) * (r?.rate ?? 1);
}

function formatTRY(amount: number): string {
  return new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatOriginal(amount: number, currency: Currency): string {
  if (currency === "TRY") return "TRY";
  const symbols: Record<Currency, string> = { TRY: "₺", USD: "$", EUR: "€", GBP: "£" };
  const sym = symbols[currency];
  const rate = EXCHANGE_RATES.find((r) => r.currency === currency)?.rate ?? 1;
  return `${sym}${Math.abs(amount).toFixed(2)} × ${rate.toFixed(2)}`;
}

function getInitial(name: string): string {
  return name.charAt(0).toUpperCase();
}

// ─── Alt bileşenler ────────────────────────────────────────────────────────────

// Özet kartı
interface SummaryCardProps {
  label: string;
  amount: number;
  trend?: { value: number; positive: boolean };
  progress: number;        // 0-100
  accentColor: string;
  progressColor: string;
  icon: React.ReactNode;
  iconBg: string;
  note?: string;
}

function SummaryCard({
  label, amount, trend, progress, accentColor, progressColor, icon, iconBg, note,
}: SummaryCardProps) {
  return (
    <div className="relative overflow-hidden rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
      {/* Üst renk şeridi */}
      <div
        className="absolute inset-x-0 top-0 h-[3px] rounded-t-2xl"
        style={{ background: accentColor }}
      />

      <div className="mb-3 flex items-center gap-2">
        <span
          className="flex h-[22px] w-[22px] items-center justify-center rounded-md text-[11px]"
          style={{ background: iconBg }}
        >
          {icon}
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-widest text-stone-400">
          {label}
        </span>
      </div>

      <p className="text-3xl font-bold tracking-tight text-stone-900">
        {formatTRY(amount)}
      </p>

      <div className="mt-2 flex items-center gap-2">
        {trend ? (
          <>
            <span
              className={cn(
                "inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                trend.positive
                  ? "bg-green-50 text-green-800"
                  : "bg-red-50 text-red-800"
              )}
            >
              {trend.positive ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
              %{trend.value.toFixed(1)}
            </span>
            <span className="text-[11px] text-stone-400">geçen aya göre</span>
          </>
        ) : note ? (
          <span className="inline-flex items-center gap-0.5 rounded-full bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
            {note}
          </span>
        ) : null}
      </div>

      {/* İlerleme çubuğu */}
      <div className="mt-3 h-[3px] overflow-hidden rounded-full bg-stone-100">
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{ width: `${Math.min(progress, 100)}%`, background: progressColor }}
        />
      </div>
    </div>
  );
}

// Kategori ilerleme satırı
function CategoryRow({ item }: { item: CategoryLimit }) {
  const pct = Math.min((item.spent / item.limit) * 100, 100);
  const isOver = pct >= 100;
  const isWarn = pct >= 80 && pct < 100;

  return (
    <div className="flex items-center gap-3">
      <span className="w-20 shrink-0 text-xs font-medium text-stone-700">
        {item.label}
      </span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-stone-100">
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{
            width: `${pct}%`,
            background: isOver ? "#e24b4a" : isWarn ? "#ba7517" : item.color,
          }}
        />
      </div>
      <span className="w-[130px] shrink-0 text-right text-[11px] text-stone-400">
        {formatTRY(item.spent)}{" "}
        <span className="text-stone-300">/</span>{" "}
        {formatTRY(item.limit)}
      </span>
    </div>
  );
}

// İşlem satırı
function TransactionRow({ tx }: { tx: Transaction }) {
  const isIncome = tx.amount > 0;
  const tryAmount = toTRY(tx.amount, tx.currency, EXCHANGE_RATES);
  const original = formatOriginal(tx.amount, tx.currency);

  return (
    <tr className="group">
      {/* İşlem */}
      <td className="px-4 py-3 transition-colors group-hover:bg-stone-50">
        <div className="flex items-center gap-3">
          <div
            className={cn(
              "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[13px] font-semibold",
              tx.avatarBg,
              tx.avatarText
            )}
          >
            {getInitial(tx.name)}
          </div>
          <div>
            <p className="text-[13px] font-medium text-stone-800">{tx.name}</p>
            <p className="text-[11px] text-stone-400">{tx.subtitle}</p>
          </div>
        </div>
      </td>

      {/* Kategori */}
      <td className="px-4 py-3 transition-colors group-hover:bg-stone-50">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-medium",
            tx.categoryBg,
            tx.categoryText
          )}
        >
          <span
            className="inline-block h-1.5 w-1.5 rounded-full"
            style={{ background: tx.categoryColor }}
          />
          {tx.category}
        </span>
      </td>

      {/* Tarih */}
      <td className="px-4 py-3 transition-colors group-hover:bg-stone-50">
        <span className="text-[11px] text-stone-400">{tx.date}</span>
      </td>

      {/* Tutar */}
      <td className="px-4 py-3 text-right transition-colors group-hover:bg-stone-50">
        <p
          className={cn(
            "text-[13px] font-semibold",
            isIncome ? "text-green-700" : "text-red-700"
          )}
        >
          {isIncome ? "+" : "−"}
          {formatTRY(tryAmount)}
        </p>
        {tx.currency !== "TRY" && (
          <p className="mt-0.5 text-[10px] text-stone-300">{original}</p>
        )}
      </td>
    </tr>
  );
}

// ─── Ana bileşen ───────────────────────────────────────────────────────────────

export default function DashboardPage() {
  const [activeBudget] = useState("Aile Bütçesi");

  // Gelir / gider hesabı (dövizler TRY'ye çevrilir)
  const { totalIncome, totalExpense } = useMemo(() => {
    let income = 0;
    let expense = 0;
    TRANSACTIONS.forEach((tx) => {
      const tryAmt = toTRY(tx.amount, tx.currency, EXCHANGE_RATES);
      if (tx.amount > 0) income += tryAmt;
      else expense += tryAmt;
    });
    return { totalIncome: income, totalExpense: expense };
  }, []);

  const remaining = totalIncome - totalExpense;
  const remainingPct = totalIncome > 0 ? (remaining / totalIncome) * 100 : 0;

  const currentMonth = new Intl.DateTimeFormat("tr-TR", {
    month: "long",
    year: "numeric",
  }).format(new Date());

  return (
    <div className="min-h-screen bg-stone-50">
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">

        {/* ── Başlık çubuğu ── */}
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[.1em] text-stone-400">
              {currentMonth}
            </p>
            <h1 className="text-2xl font-bold tracking-tight text-stone-900">
              Genel Bakış
            </h1>
          </div>

          <button className="flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 py-1.5 text-[12px] font-medium text-stone-600 shadow-sm transition hover:border-stone-300 hover:bg-stone-50">
            {activeBudget}
            <ChevronDown size={12} className="text-stone-400" />
          </button>
        </div>

        {/* ── Döviz kuru şeridi ── */}
        <div className="mb-6 flex flex-wrap gap-2">
          {EXCHANGE_RATES.map((r) => (
            <div
              key={r.currency}
              className="flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 py-1 text-[11px] font-medium text-stone-600 shadow-sm"
            >
              <span>{r.flag}</span>
              <span>
                1 {r.currency} = {r.rate.toFixed(2)} ₺
              </span>
            </div>
          ))}
        </div>

        {/* ── Özet kartları ── */}
        <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <SummaryCard
            label="Toplam Gelir"
            amount={totalIncome}
            trend={{ value: 12.4, positive: true }}
            progress={78}
            accentColor="#639922"
            progressColor="#639922"
            icon={<ArrowUpRight size={11} color="#3b6d11" />}
            iconBg="#eaf3de"
          />
          <SummaryCard
            label="Toplam Gider"
            amount={totalExpense}
            trend={{ value: 8.1, positive: false }}
            progress={47}
            accentColor="#d85a30"
            progressColor="#d85a30"
            icon={<ArrowDownRight size={11} color="#712b13" />}
            iconBg="#faece7"
          />
          <SummaryCard
            label="Kalan Bütçe"
            amount={remaining}
            note={`%${remainingPct.toFixed(1)} kaldı`}
            progress={remainingPct}
            accentColor="#378add"
            progressColor="#378add"
            icon={<Wallet size={11} color="#0c447c" />}
            iconBg="#e6f1fb"
          />
        </div>

        {/* ── Kategori limitleri ── */}
        <div className="mb-6">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-stone-800">
              Kategori harcamaları
            </h2>
            <button className="text-[12px] text-stone-400 underline underline-offset-2 hover:text-stone-600">
              Tümünü gör
            </button>
          </div>
          <div className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
            {CATEGORY_LIMITS.map((cat) => (
              <CategoryRow key={cat.label} item={cat} />
            ))}
          </div>
        </div>

        {/* ── Son işlemler tablosu ── */}
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-stone-800">
              Son işlemler
            </h2>
            <button className="text-[12px] text-stone-400 underline underline-offset-2 hover:text-stone-600">
              Tümünü gör
            </button>
          </div>

          <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
            {/* Mobil: kart görünümü */}
            <div className="divide-y divide-stone-100 sm:hidden">
              {TRANSACTIONS.map((tx) => {
                const isIncome = tx.amount > 0;
                const tryAmount = toTRY(tx.amount, tx.currency, EXCHANGE_RATES);
                return (
                  <div key={tx.id} className="flex items-center justify-between px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={cn(
                          "flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[13px] font-semibold",
                          tx.avatarBg,
                          tx.avatarText
                        )}
                      >
                        {getInitial(tx.name)}
                      </div>
                      <div>
                        <p className="text-[13px] font-medium text-stone-800">{tx.name}</p>
                        <p className="text-[11px] text-stone-400">
                          {tx.category} · {tx.date}
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p
                        className={cn(
                          "text-[13px] font-semibold",
                          isIncome ? "text-green-700" : "text-red-700"
                        )}
                      >
                        {isIncome ? "+" : "−"}
                        {formatTRY(tryAmount)}
                      </p>
                      {tx.currency !== "TRY" && (
                        <p className="text-[10px] text-stone-300">
                          {formatOriginal(tx.amount, tx.currency)}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Masaüstü: tablo görünümü */}
            <table className="hidden w-full border-collapse sm:table">
              <thead>
                <tr className="bg-stone-50">
                  <th className="border-b border-stone-100 px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-widest text-stone-400">
                    İşlem
                  </th>
                  <th className="border-b border-stone-100 px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-widest text-stone-400">
                    Kategori
                  </th>
                  <th className="border-b border-stone-100 px-4 py-2.5 text-left text-[10px] font-semibold uppercase tracking-widest text-stone-400">
                    Tarih
                  </th>
                  <th className="border-b border-stone-100 px-4 py-2.5 text-right text-[10px] font-semibold uppercase tracking-widest text-stone-400">
                    Tutar (₺)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {TRANSACTIONS.map((tx) => (
                  <TransactionRow key={tx.id} tx={tx} />
                ))}
              </tbody>
            </table>
          </div>
        </div>

      </div>
    </div>
  );
}
