"use client";

// components/transactions/transaction-form.tsx
//
// Yeni gelir/gider formu.
// Kullanıcı tutarı ve para birimini seçer; anlık TRY karşılığı gösterilir.
// Server Action ile Supabase'e kaydedilir.

import { useCallback } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Loader2, RefreshCw, TrendingDown, TrendingUp } from "lucide-react";

import { Button }   from "@/components/ui/button";
import { Input }    from "@/components/ui/input";
import { Label }    from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn }         from "@/lib/utils";
import { formatTRY, useLiveCurrencyInput } from "@/hooks/use-currency";
import type { SupportedCurrency } from "@/app/api/exchange-rates/route";

// ─── Zod şeması ───────────────────────────────────────────────────────────────

const transactionSchema = z.object({
  description: z.string().min(2, "En az 2 karakter giriniz.").max(120),
  amount:      z.string().regex(/^\d+([.,]\d{1,2})?$/, "Geçerli bir tutar giriniz."),
  currency:    z.enum(["TRY", "USD", "EUR", "GBP", "CHF", "JPY", "CAD"]),
  type:        z.enum(["expense", "income"]),
  category:    z.string().min(1, "Kategori seçiniz."),
  date:        z.string().min(1, "Tarih seçiniz."),
});

type TransactionFormValues = z.infer<typeof transactionSchema>;

// ─── Seçenekler ───────────────────────────────────────────────────────────────

const CURRENCIES: { value: SupportedCurrency; label: string; flag: string }[] = [
  { value: "TRY", label: "TRY – Türk lirası",    flag: "🇹🇷" },
  { value: "USD", label: "USD – Amerikan doları", flag: "🇺🇸" },
  { value: "EUR", label: "EUR – Euro",            flag: "🇪🇺" },
  { value: "GBP", label: "GBP – İngiliz sterlini",flag: "🇬🇧" },
  { value: "CHF", label: "CHF – İsviçre frangı", flag: "🇨🇭" },
  { value: "JPY", label: "JPY – Japon yeni",     flag: "🇯🇵" },
  { value: "CAD", label: "CAD – Kanada doları",  flag: "🇨🇦" },
];

const CATEGORIES = [
  "Market", "Kira", "Ulaşım", "Faturalar", "Eğlence",
  "Sağlık", "Eğitim", "Giyim", "Restoran", "Diğer",
];

// ─── Props ────────────────────────────────────────────────────────────────────

interface TransactionFormProps {
  budgetId: string;
  onSuccess?: () => void;
  onCancel?: () => void;
}

// ─── Bileşen ──────────────────────────────────────────────────────────────────

export function TransactionForm({
  budgetId,
  onSuccess,
  onCancel,
}: TransactionFormProps) {
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
    reset: resetForm,
  } = useForm<TransactionFormValues>({
    resolver: zodResolver(transactionSchema),
    defaultValues: {
      type:     "expense",
      currency: "TRY",
      date:     new Date().toISOString().split("T")[0],
    },
  });

  const watchedCurrency = watch("currency") as SupportedCurrency;
  const watchedAmount   = watch("amount") ?? "";
  const watchedType     = watch("type");

  // Anlık döviz çevirici
  const {
    tryAmount,
    formatted: tryFormatted,
    rate,
    isLoading: rateLoading,
    isError:   rateError,
    setAmount: syncAmount,
    setCurrency: syncCurrency,
  } = useLiveCurrencyInput({
    defaultCurrency: "TRY",
    defaultAmount:   "",
  });

  // Form amount/currency değişince hook'u senkronize et
  const handleAmountChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setValue("amount", e.target.value);
      syncAmount(e.target.value);
    },
    [setValue, syncAmount]
  );

  const handleCurrencyChange = useCallback(
    (value: string) => {
      setValue("currency", value as SupportedCurrency);
      syncCurrency(value as SupportedCurrency);
    },
    [setValue, syncCurrency]
  );

  // Form gönderimi (Server Action bağlantı noktası)
  const onSubmit = async (values: TransactionFormValues) => {
    const numericAmount = parseFloat(values.amount.replace(",", "."));

    const payload = {
      budget_id:        budgetId,
      description:      values.description,
      amount:           numericAmount,
      currency:         values.currency,
      amount_base:      values.currency === "TRY" ? numericAmount : tryAmount,
      exchange_rate:    rate ?? 1,
      type:             values.type,
      category:         values.category,
      transaction_date: values.date,
      status:           "completed",
    };

    // TODO: buraya Server Action veya supabase insert bağla
    // Örnek:
    //   const result = await createTransactionAction(payload);
    //   if (result.error) { toast.error(result.error); return; }
    //   toast.success("İşlem kaydedildi.");
    console.log("Payload:", payload);

    resetForm();
    onSuccess?.();
  };

  const isForeign = watchedCurrency !== "TRY";

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className="space-y-5"
      noValidate
    >
      {/* Gelir / Gider seçimi */}
      <div className="flex gap-2">
        {(["expense", "income"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setValue("type", t)}
            className={cn(
              "flex flex-1 items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-medium transition",
              watchedType === t
                ? t === "expense"
                  ? "border-red-200 bg-red-50 text-red-700"
                  : "border-green-200 bg-green-50 text-green-700"
                : "border-stone-200 bg-white text-stone-500 hover:bg-stone-50"
            )}
          >
            {t === "expense"
              ? <TrendingDown size={14} />
              : <TrendingUp size={14} />}
            {t === "expense" ? "Gider" : "Gelir"}
          </button>
        ))}
      </div>

      {/* Açıklama */}
      <div className="space-y-1.5">
        <Label htmlFor="description">Açıklama</Label>
        <Input
          id="description"
          placeholder="Ör: Migros alışverişi"
          {...register("description")}
          className={cn(errors.description && "border-red-400")}
        />
        {errors.description && (
          <p className="text-xs text-red-600">{errors.description.message}</p>
        )}
      </div>

      {/* Tutar + Para birimi */}
      <div className="space-y-1.5">
        <Label>Tutar</Label>
        <div className="flex gap-2">
          <div className="flex-1">
            <Input
              id="amount"
              type="text"
              inputMode="decimal"
              placeholder="0,00"
              value={watchedAmount}
              onChange={handleAmountChange}
              className={cn(
                "text-right text-base font-medium",
                errors.amount && "border-red-400"
              )}
            />
          </div>
          <Select
            value={watchedCurrency}
            onValueChange={handleCurrencyChange}
          >
            <SelectTrigger className="w-[110px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CURRENCIES.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  <span className="flex items-center gap-2">
                    <span>{c.flag}</span>
                    <span>{c.value}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {errors.amount && (
          <p className="text-xs text-red-600">{errors.amount.message}</p>
        )}
      </div>

      {/* Anlık TRY karşılığı (yabancı para biriminde) */}
      {isForeign && (
        <div
          className={cn(
            "flex items-center justify-between rounded-xl border px-4 py-3 text-sm transition",
            rateError
              ? "border-red-200 bg-red-50"
              : "border-stone-200 bg-stone-50"
          )}
        >
          <div className="flex items-center gap-2 text-stone-500">
            {rateLoading ? (
              <Loader2 size={13} className="animate-spin" />
            ) : rateError ? (
              <RefreshCw size={13} className="text-red-500" />
            ) : (
              <span className="text-xs">
                1 {watchedCurrency} ={" "}
                <span className="font-medium text-stone-700">
                  {formatTRY(rate ?? 0)}
                </span>
              </span>
            )}
          </div>

          <div className="text-right">
            {rateError ? (
              <span className="text-xs text-red-600">Kur alınamadı</span>
            ) : (
              <>
                <p className="text-[11px] text-stone-400">TRY karşılığı</p>
                <p className="text-base font-bold text-stone-800">
                  {rateLoading ? "—" : tryFormatted}
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {/* Kategori */}
      <div className="space-y-1.5">
        <Label>Kategori</Label>
        <Select onValueChange={(v) => setValue("category", v)}>
          <SelectTrigger className={cn(errors.category && "border-red-400")}>
            <SelectValue placeholder="Kategori seçin" />
          </SelectTrigger>
          <SelectContent>
            {CATEGORIES.map((cat) => (
              <SelectItem key={cat} value={cat}>
                {cat}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {errors.category && (
          <p className="text-xs text-red-600">{errors.category.message}</p>
        )}
      </div>

      {/* Tarih */}
      <div className="space-y-1.5">
        <Label htmlFor="date">Tarih</Label>
        <Input
          id="date"
          type="date"
          {...register("date")}
          className={cn(errors.date && "border-red-400")}
        />
        {errors.date && (
          <p className="text-xs text-red-600">{errors.date.message}</p>
        )}
      </div>

      {/* Kayıt özeti (yabancı para birimi ise) */}
      {isForeign && tryAmount > 0 && !rateError && (
        <div className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-widest text-stone-400">
            Kaydedilecek değer
          </p>
          <div className="flex justify-between">
            <span className="text-stone-600">Orijinal</span>
            <span className="font-medium">
              {parseFloat(watchedAmount || "0").toFixed(2)} {watchedCurrency}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-stone-600">Kur</span>
            <span className="font-medium">× {rate?.toFixed(4)}</span>
          </div>
          <div className="mt-1 flex justify-between border-t border-stone-100 pt-1">
            <span className="font-semibold text-stone-800">Toplam (TRY)</span>
            <span className="font-bold text-stone-900">{tryFormatted}</span>
          </div>
        </div>
      )}

      {/* Butonlar */}
      <div className="flex gap-2 pt-1">
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            onClick={onCancel}
          >
            İptal
          </Button>
        )}
        <Button
          type="submit"
          className="flex-1"
          disabled={isSubmitting || rateLoading}
        >
          {isSubmitting && <Loader2 size={14} className="mr-2 animate-spin" />}
          Kaydet
        </Button>
      </div>
    </form>
  );
}
