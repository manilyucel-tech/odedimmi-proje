-- ============================================================
-- Bütçe Takip Uygulaması — Supabase / PostgreSQL Şeması
-- Uyumluluk: PostgreSQL 15+, Supabase Auth (auth.users)
-- ============================================================

-- UUID uzantısını etkinleştir (Supabase'de zaten açık gelir)
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";


-- ============================================================
-- 1. PROFILES
-- auth.users tablosuyla 1-1 ilişki; kullanıcıya özgü meta veri.
-- ============================================================
CREATE TABLE public.profiles (
  id               UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name        TEXT,
  avatar_url       TEXT,
  -- Kullanıcının varsayılan para birimi tercihi (ISO 4217: TRY, USD, EUR…)
  currency_preference TEXT NOT NULL DEFAULT 'TRY',
  -- Yerel ayar (tarih/sayı formatı için): tr-TR, en-US…
  locale           TEXT NOT NULL DEFAULT 'tr-TR',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Supabase Auth trigger: yeni kullanıcı kayıtta otomatik profil oluştur
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, avatar_url)
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data ->> 'full_name',
    NEW.raw_user_meta_data ->> 'avatar_url'
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();


-- ============================================================
-- 2. BUDGETS
-- Kişisel veya ortak bütçe konteyneri.
-- ============================================================
CREATE TABLE public.budgets (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name        TEXT NOT NULL,
  description TEXT,
  -- Bütçenin baz para birimi (tüm toplamlar bu birime çevrilir)
  currency    TEXT NOT NULL DEFAULT 'TRY',
  is_shared   BOOLEAN NOT NULL DEFAULT FALSE,
  created_by  UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ============================================================
-- 3. BUDGET_MEMBERS
-- Ortak bütçede üyelik ve rol yönetimi.
-- ============================================================
CREATE TYPE public.budget_role AS ENUM ('owner', 'editor', 'viewer');

CREATE TABLE public.budget_members (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id  UUID NOT NULL REFERENCES public.budgets(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role       public.budget_role NOT NULL DEFAULT 'viewer',
  joined_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (budget_id, user_id)
);

-- Bütçe oluşturulunca sahibi otomatik 'owner' olarak ekle
CREATE OR REPLACE FUNCTION public.add_budget_owner()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO public.budget_members (budget_id, user_id, role)
  VALUES (NEW.id, NEW.created_by, 'owner');
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_budget_created
  AFTER INSERT ON public.budgets
  FOR EACH ROW EXECUTE FUNCTION public.add_budget_owner();


-- ============================================================
-- 4. CATEGORIES
-- Harcama/gelir kategorileri; alt kategori (parent_id) destekler.
-- ============================================================
CREATE TYPE public.category_type AS ENUM ('income', 'expense', 'transfer');

CREATE TABLE public.categories (
  id        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL REFERENCES public.budgets(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,
  icon      TEXT,           -- Ör: 'shopping-cart', 'home', 'car' (icon set adı)
  color     TEXT,           -- Hex renk kodu: '#FF5733'
  type      public.category_type NOT NULL DEFAULT 'expense',
  -- Alt kategori için öz-referans (NULL = üst kategori)
  parent_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_categories_budget ON public.categories(budget_id);
CREATE INDEX idx_categories_parent  ON public.categories(parent_id);


-- ============================================================
-- 5. EXCHANGE_RATES
-- Günlük döviz kurları; çoklu para birimi hesaplamaları için.
-- ============================================================
CREATE TABLE public.exchange_rates (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  base_currency   TEXT NOT NULL,   -- Ör: 'USD'
  target_currency TEXT NOT NULL,   -- Ör: 'TRY'
  rate            NUMERIC(18, 6) NOT NULL,
  rate_date       DATE NOT NULL DEFAULT CURRENT_DATE,
  UNIQUE (base_currency, target_currency, rate_date)
);

CREATE INDEX idx_exchange_rates_lookup
  ON public.exchange_rates(base_currency, target_currency, rate_date DESC);


-- ============================================================
-- 6. RECURRING_RULES
-- Tekrarlayan gelir/gider kuralları (abonelik, maaş vb.)
-- ============================================================
CREATE TYPE public.recurrence_frequency AS ENUM (
  'daily', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'
);

CREATE TABLE public.recurring_rules (
  id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id    UUID NOT NULL REFERENCES public.budgets(id) ON DELETE CASCADE,
  category_id  UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  created_by   UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  description  TEXT NOT NULL,
  amount       NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
  currency     TEXT NOT NULL DEFAULT 'TRY',
  type         public.category_type NOT NULL DEFAULT 'expense',
  frequency    public.recurrence_frequency NOT NULL,
  start_date   DATE NOT NULL,
  end_date     DATE,          -- NULL = süresiz
  next_due_date DATE NOT NULL,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_recurring_rules_budget      ON public.recurring_rules(budget_id);
CREATE INDEX idx_recurring_rules_next_due    ON public.recurring_rules(next_due_date) WHERE is_active;


-- ============================================================
-- 7. TRANSACTIONS
-- Gelir, gider ve transfer kayıtları.
-- ============================================================
CREATE TYPE public.transaction_type   AS ENUM ('income', 'expense', 'transfer');
CREATE TYPE public.transaction_status AS ENUM ('pending', 'completed', 'cancelled');

CREATE TABLE public.transactions (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id        UUID NOT NULL REFERENCES public.budgets(id) ON DELETE CASCADE,
  category_id      UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  created_by       UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  -- Bağlı tekrarlayan kural (varsa)
  recurring_rule_id UUID REFERENCES public.recurring_rules(id) ON DELETE SET NULL,
  amount           NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
  currency         TEXT NOT NULL DEFAULT 'TRY',
  -- Bütçe baz para birimine çevrilmiş tutar (raporlama için)
  amount_base      NUMERIC(18, 2),
  exchange_rate    NUMERIC(18, 6) DEFAULT 1,
  type             public.transaction_type NOT NULL,
  status           public.transaction_status NOT NULL DEFAULT 'completed',
  transaction_date DATE NOT NULL DEFAULT CURRENT_DATE,
  description      TEXT,
  notes            TEXT,
  -- Transfer için hedef bütçe (NULL = transfersiz işlem)
  transfer_to_budget_id UUID REFERENCES public.budgets(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_transactions_budget   ON public.transactions(budget_id);
CREATE INDEX idx_transactions_category ON public.transactions(category_id);
CREATE INDEX idx_transactions_date     ON public.transactions(transaction_date DESC);
CREATE INDEX idx_transactions_type     ON public.transactions(type);


-- ============================================================
-- 8. BILLS (Fatura Takibi)
-- Düzenli veya tek seferlik fatura/ödeme takibi.
-- ============================================================
CREATE TYPE public.bill_status AS ENUM ('upcoming', 'paid', 'overdue', 'cancelled');

CREATE TABLE public.bills (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id         UUID NOT NULL REFERENCES public.budgets(id) ON DELETE CASCADE,
  category_id       UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  created_by        UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  recurring_rule_id UUID REFERENCES public.recurring_rules(id) ON DELETE SET NULL,
  -- Ödemeyi gerçekleştiren işlem kaydı (ödendikten sonra dolar)
  paid_transaction_id UUID REFERENCES public.transactions(id) ON DELETE SET NULL,
  name              TEXT NOT NULL,
  amount            NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
  currency          TEXT NOT NULL DEFAULT 'TRY',
  due_date          DATE NOT NULL,
  paid_date         DATE,
  status            public.bill_status NOT NULL DEFAULT 'upcoming',
  is_recurring      BOOLEAN NOT NULL DEFAULT FALSE,
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_bills_budget    ON public.bills(budget_id);
CREATE INDEX idx_bills_due_date  ON public.bills(due_date);
CREATE INDEX idx_bills_status    ON public.bills(status);


-- ============================================================
-- 9. BUDGET_LIMITS
-- Kategori bazlı harcama limitleri (aylık/yıllık/özel dönem).
-- ============================================================
CREATE TYPE public.limit_period AS ENUM ('monthly', 'quarterly', 'yearly', 'custom');

CREATE TABLE public.budget_limits (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id   UUID NOT NULL REFERENCES public.budgets(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.categories(id) ON DELETE CASCADE,
  amount      NUMERIC(18, 2) NOT NULL CHECK (amount > 0),
  period      public.limit_period NOT NULL DEFAULT 'monthly',
  -- Aylık limitler için ay ve yıl (NULL = tüm dönemler için geçerli)
  month       SMALLINT CHECK (month BETWEEN 1 AND 12),
  year        SMALLINT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (budget_id, category_id, period, month, year)
);

CREATE INDEX idx_budget_limits_budget ON public.budget_limits(budget_id);


-- ============================================================
-- 10. ATTACHMENTS
-- İşlemlere eklenen fiş/fatura görselleri (Supabase Storage ile).
-- ============================================================
CREATE TABLE public.attachments (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  uploaded_by    UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  file_url       TEXT NOT NULL,    -- Supabase Storage public/signed URL
  storage_path   TEXT NOT NULL,    -- Storage bucket içindeki yol
  file_type      TEXT,             -- MIME type: 'image/jpeg', 'application/pdf'
  file_name      TEXT,
  file_size      BIGINT,           -- Bayt cinsinden
  uploaded_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_attachments_transaction ON public.attachments(transaction_id);


-- ============================================================
-- 11. NOTIFICATIONS
-- Limit aşımı, fatura hatırlatıcısı, davet vb. bildirimler.
-- ============================================================
CREATE TYPE public.notification_type AS ENUM (
  'budget_limit_warning',   -- Limite %80 yaklaşıldı
  'budget_limit_exceeded',  -- Limit aşıldı
  'bill_due_reminder',      -- Fatura vadesi yaklaşıyor
  'bill_overdue',           -- Fatura gecikti
  'budget_invite',          -- Ortak bütçeye davet
  'transaction_shared'      -- Ortak bütçede yeni işlem
);

CREATE TABLE public.notifications (
  id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id    UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  budget_id  UUID REFERENCES public.budgets(id) ON DELETE CASCADE,
  type       public.notification_type NOT NULL,
  title      TEXT NOT NULL,
  message    TEXT,
  -- İlgili kayda opsiyonel link (bill_id, transaction_id vb.)
  reference_id   UUID,
  reference_type TEXT,    -- 'bill', 'transaction', 'budget_limit'
  is_read    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notifications_user    ON public.notifications(user_id, is_read);
CREATE INDEX idx_notifications_budget  ON public.notifications(budget_id);


-- ============================================================
-- ORTAK YARDIMCI: updated_at otomatik güncelleme trigger'ı
-- ============================================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TRIGGER set_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER set_budgets_updated_at
  BEFORE UPDATE ON public.budgets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER set_transactions_updated_at
  BEFORE UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER set_bills_updated_at
  BEFORE UPDATE ON public.bills
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ============================================================
-- ROW LEVEL SECURITY (RLS) — Supabase için zorunlu
-- ============================================================

ALTER TABLE public.profiles        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.budgets         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.budget_members  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bills           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.budget_limits   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attachments     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exchange_rates  ENABLE ROW LEVEL SECURITY;

-- Yardımcı fonksiyon: kullanıcı bütçeye üye mi?
CREATE OR REPLACE FUNCTION public.is_budget_member(p_budget_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.budget_members
    WHERE budget_id = p_budget_id
      AND user_id   = auth.uid()
  );
$$;

-- Yardımcı fonksiyon: kullanıcı bütçede editor veya owner mı?
CREATE OR REPLACE FUNCTION public.can_edit_budget(p_budget_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.budget_members
    WHERE budget_id = p_budget_id
      AND user_id   = auth.uid()
      AND role IN ('owner', 'editor')
  );
$$;

-- ── profiles ──
CREATE POLICY "Kullanici kendi profilini okuyabilir"
  ON public.profiles FOR SELECT
  USING (id = auth.uid());

CREATE POLICY "Kullanici kendi profilini guncelleyebilir"
  ON public.profiles FOR UPDATE
  USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- ── budgets ──
CREATE POLICY "Uye oldugu butceleri gorebilir"
  ON public.budgets FOR SELECT
  USING (public.is_budget_member(id));

CREATE POLICY "Kimlik dogrulananlar butce olusturabilir"
  ON public.budgets FOR INSERT
  WITH CHECK (auth.uid() = created_by);

CREATE POLICY "Owner veya editor butceyi guncelleyebilir"
  ON public.budgets FOR UPDATE
  USING (public.can_edit_budget(id));

CREATE POLICY "Sadece owner butceyi silebilir"
  ON public.budgets FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.budget_members
      WHERE budget_id = id AND user_id = auth.uid() AND role = 'owner'
    )
  );

-- ── budget_members ──
CREATE POLICY "Uye listesini uyeler gorebilir"
  ON public.budget_members FOR SELECT
  USING (public.is_budget_member(budget_id));

CREATE POLICY "Owner uye ekleyebilir"
  ON public.budget_members FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.budget_members
      WHERE budget_id = budget_members.budget_id
        AND user_id = auth.uid() AND role = 'owner'
    )
  );

CREATE POLICY "Owner uye rolunu guncelleyebilir"
  ON public.budget_members FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.budget_members bm
      WHERE bm.budget_id = budget_members.budget_id
        AND bm.user_id = auth.uid() AND bm.role = 'owner'
    )
  );

CREATE POLICY "Owner uye silebilir veya uye kendi kaydini silebilir"
  ON public.budget_members FOR DELETE
  USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.budget_members bm
      WHERE bm.budget_id = budget_members.budget_id
        AND bm.user_id = auth.uid() AND bm.role = 'owner'
    )
  );

-- ── categories ──
CREATE POLICY "Kategorileri uye gorebilir"
  ON public.categories FOR SELECT
  USING (public.is_budget_member(budget_id));

CREATE POLICY "Editor/owner kategori olusturabilir"
  ON public.categories FOR INSERT
  WITH CHECK (public.can_edit_budget(budget_id));

CREATE POLICY "Editor/owner kategori guncelleyebilir"
  ON public.categories FOR UPDATE
  USING (public.can_edit_budget(budget_id));

CREATE POLICY "Editor/owner kategori silebilir"
  ON public.categories FOR DELETE
  USING (public.can_edit_budget(budget_id));

-- ── transactions ──
CREATE POLICY "Islemleri uye gorebilir"
  ON public.transactions FOR SELECT
  USING (public.is_budget_member(budget_id));

CREATE POLICY "Editor/owner islem ekleyebilir"
  ON public.transactions FOR INSERT
  WITH CHECK (public.can_edit_budget(budget_id) AND auth.uid() = created_by);

CREATE POLICY "Editor/owner islem guncelleyebilir"
  ON public.transactions FOR UPDATE
  USING (public.can_edit_budget(budget_id));

CREATE POLICY "Editor/owner islem silebilir"
  ON public.transactions FOR DELETE
  USING (public.can_edit_budget(budget_id));

-- ── bills ──
CREATE POLICY "Faturalari uye gorebilir"
  ON public.bills FOR SELECT
  USING (public.is_budget_member(budget_id));

CREATE POLICY "Editor/owner fatura olusturabilir"
  ON public.bills FOR INSERT
  WITH CHECK (public.can_edit_budget(budget_id));

CREATE POLICY "Editor/owner fatura guncelleyebilir"
  ON public.bills FOR UPDATE
  USING (public.can_edit_budget(budget_id));

CREATE POLICY "Editor/owner fatura silebilir"
  ON public.bills FOR DELETE
  USING (public.can_edit_budget(budget_id));

-- ── budget_limits ──
CREATE POLICY "Limitleri uye gorebilir"
  ON public.budget_limits FOR SELECT
  USING (public.is_budget_member(budget_id));

CREATE POLICY "Editor/owner limit ekleyebilir"
  ON public.budget_limits FOR INSERT
  WITH CHECK (public.can_edit_budget(budget_id));

CREATE POLICY "Editor/owner limit guncelleyebilir"
  ON public.budget_limits FOR UPDATE
  USING (public.can_edit_budget(budget_id));

CREATE POLICY "Editor/owner limit silebilir"
  ON public.budget_limits FOR DELETE
  USING (public.can_edit_budget(budget_id));

-- ── recurring_rules ──
CREATE POLICY "Tekrarlayan kurallari uye gorebilir"
  ON public.recurring_rules FOR SELECT
  USING (public.is_budget_member(budget_id));

CREATE POLICY "Editor/owner kural olusturabilir"
  ON public.recurring_rules FOR INSERT
  WITH CHECK (public.can_edit_budget(budget_id));

CREATE POLICY "Editor/owner kural guncelleyebilir"
  ON public.recurring_rules FOR UPDATE
  USING (public.can_edit_budget(budget_id));

CREATE POLICY "Editor/owner kural silebilir"
  ON public.recurring_rules FOR DELETE
  USING (public.can_edit_budget(budget_id));

-- ── attachments ──
CREATE POLICY "Ekleri islem uyeleri gorebilir"
  ON public.attachments FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.transactions t
      WHERE t.id = transaction_id
        AND public.is_budget_member(t.budget_id)
    )
  );

CREATE POLICY "Editor/owner ek yukleyebilir"
  ON public.attachments FOR INSERT
  WITH CHECK (
    auth.uid() = uploaded_by AND
    EXISTS (
      SELECT 1 FROM public.transactions t
      WHERE t.id = transaction_id
        AND public.can_edit_budget(t.budget_id)
    )
  );

CREATE POLICY "Yukleyen veya owner ek silebilir"
  ON public.attachments FOR DELETE
  USING (
    uploaded_by = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.transactions t
      JOIN public.budget_members bm ON bm.budget_id = t.budget_id
      WHERE t.id = transaction_id
        AND bm.user_id = auth.uid() AND bm.role = 'owner'
    )
  );

-- ── notifications ──
CREATE POLICY "Kullanici kendi bildirimlerini gorebilir"
  ON public.notifications FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY "Kullanici kendi bildirimlerini guncelleyebilir (okundu)"
  ON public.notifications FOR UPDATE
  USING (user_id = auth.uid());

-- ── exchange_rates (herkes okuyabilir, sadece servis hesabı yazabilir) ──
CREATE POLICY "Herkes doviz kurlarini okuyabilir"
  ON public.exchange_rates FOR SELECT
  USING (TRUE);


-- ============================================================
-- YARDIMCI VIEW'LAR
-- ============================================================

-- Kategori bazlı aylık harcama özeti
CREATE OR REPLACE VIEW public.v_monthly_category_summary AS
SELECT
  t.budget_id,
  t.category_id,
  c.name        AS category_name,
  c.type        AS category_type,
  EXTRACT(YEAR  FROM t.transaction_date)::INT AS year,
  EXTRACT(MONTH FROM t.transaction_date)::INT AS month,
  SUM(t.amount_base) AS total_amount,
  COUNT(*)            AS transaction_count
FROM public.transactions t
JOIN public.categories c ON c.id = t.category_id
WHERE t.status = 'completed'
GROUP BY t.budget_id, t.category_id, c.name, c.type, year, month;

-- Yaklaşan ve geciken faturalar
CREATE OR REPLACE VIEW public.v_bill_alerts AS
SELECT
  b.*,
  CASE
    WHEN b.due_date < CURRENT_DATE THEN 'overdue'
    WHEN b.due_date <= CURRENT_DATE + INTERVAL '7 days' THEN 'due_soon'
    ELSE 'upcoming'
  END AS alert_level,
  CURRENT_DATE - b.due_date AS days_overdue,
  b.due_date - CURRENT_DATE AS days_until_due
FROM public.bills b
WHERE b.status NOT IN ('paid', 'cancelled');

-- Kategori bazlı limit kullanım oranı (cari ay)
CREATE OR REPLACE VIEW public.v_budget_limit_usage AS
SELECT
  bl.id          AS limit_id,
  bl.budget_id,
  bl.category_id,
  c.name         AS category_name,
  bl.amount      AS limit_amount,
  bl.period,
  COALESCE(SUM(t.amount_base), 0) AS spent_amount,
  ROUND(COALESCE(SUM(t.amount_base), 0) / bl.amount * 100, 2) AS usage_percent
FROM public.budget_limits bl
JOIN public.categories c ON c.id = bl.category_id
LEFT JOIN public.transactions t
  ON  t.budget_id   = bl.budget_id
  AND t.category_id = bl.category_id
  AND t.type        = 'expense'
  AND t.status      = 'completed'
  AND EXTRACT(YEAR  FROM t.transaction_date) = EXTRACT(YEAR  FROM CURRENT_DATE)
  AND EXTRACT(MONTH FROM t.transaction_date) = EXTRACT(MONTH FROM CURRENT_DATE)
WHERE bl.period = 'monthly'
GROUP BY bl.id, bl.budget_id, bl.category_id, c.name, bl.amount, bl.period;


-- ============================================================
-- ÖRNEK VERİ (geliştirme ortamı için — production'da silin)
-- ============================================================

/*
-- Örnek kategoriler (bir bütçeye ait)
INSERT INTO public.categories (budget_id, name, icon, color, type) VALUES
  ('<budget-uuid>', 'Maaş',         'briefcase',      '#22c55e', 'income'),
  ('<budget-uuid>', 'Kira',          'home',           '#ef4444', 'expense'),
  ('<budget-uuid>', 'Market',        'shopping-cart',  '#f97316', 'expense'),
  ('<budget-uuid>', 'Ulaşım',        'car',            '#3b82f6', 'expense'),
  ('<budget-uuid>', 'Faturalar',     'zap',            '#a855f7', 'expense'),
  ('<budget-uuid>', 'Eğlence',       'music',          '#ec4899', 'expense'),
  ('<budget-uuid>', 'Sağlık',        'heart',          '#14b8a6', 'expense'),
  ('<budget-uuid>', 'Tasarruf',      'piggy-bank',     '#eab308', 'transfer');
*/
