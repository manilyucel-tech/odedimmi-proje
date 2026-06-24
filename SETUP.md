# Kurulum Rehberi — Budget App (Next.js + Supabase)

## Ön gereksinimler

- Node.js 20+
- pnpm (önerilen) ya da npm/yarn
- Supabase CLI (`npm i -g supabase`)
- Git

---

## 1. Projeyi oluştur

```bash
# Next.js uygulamasını başlat (App Router + TypeScript + Tailwind)
npx create-next-app@latest my-budget-app \
  --typescript \
  --tailwind \
  --app \
  --src-dir \
  --import-alias "@/*"

cd my-budget-app
```

> `--src-dir` bayrağı kullanmak isteğe bağlıdır. Bu rehberdeki yapı
> `src/` olmadan (proje kökünden) çalışır.

---

## 2. Supabase CLI kurulumu ve yerel geliştirme ortamı

```bash
# CLI'ı global kur
npm install -g supabase

# Projeyi başlat (docker gereklidir)
supabase init

# Yerel Supabase'i ayağa kaldır
supabase start
```

`supabase start` komutu tamamlandığında terminalde şunları göreceksin:

```
API URL:      http://127.0.0.1:54321
GraphQL URL:  http://127.0.0.1:54321/graphql/v1
Anon Key:     eyJ...
Service Role: eyJ...
Studio URL:   http://127.0.0.1:54323
```

---

## 3. Ortam değişkenlerini ayarla

```bash
cp .env.example .env.local
```

`.env.local` dosyasını düzenle:

```env
# Yerel geliştirme (supabase start çıktısından)
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJ...           # Anon Key
SUPABASE_SERVICE_ROLE_KEY=eyJ...               # Service Role (sadece server-side)

# Production'da Supabase dashboard'dan al
# NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
# NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJ...
# SUPABASE_SERVICE_ROLE_KEY=eyJ...

# Döviz API (ücretsiz: https://frankfurter.dev)
EXCHANGE_RATE_API_URL=https://api.frankfurter.app

# Next.js
NEXTAUTH_URL=http://localhost:3000
```

---

## 4. Veritabanı şemasını uygula

```bash
# schema.sql dosyasını supabase/migrations/ altına koy
cp schema.sql supabase/migrations/20240101_initial_schema.sql

# Migrations'ı uygula
supabase db reset
```

---

## 5. Bağımlılıkları yükle

```bash
# pnpm (önerilen)
pnpm install

# ya da npm
npm install
```

---

## 6. shadcn/ui kurulumu

```bash
# shadcn init (tailwind.config.ts ve globals.css güncellenir)
npx shadcn@latest init

# Kullanacağın bileşenleri ekle
npx shadcn@latest add button card dialog input label \
  select separator sheet skeleton switch table tabs \
  toast tooltip dropdown-menu popover avatar badge \
  form checkbox scroll-area
```

`components.json` örnek yapılandırması:

```json
{
  "$schema": "https://ui.shadcn.com/schema.json",
  "style": "default",
  "rsc": true,
  "tsx": true,
  "tailwind": {
    "config": "tailwind.config.ts",
    "css": "app/globals.css",
    "baseColor": "neutral",
    "cssVariables": true
  },
  "aliases": {
    "components": "@/components",
    "utils": "@/lib/utils"
  }
}
```

---

## 7. TypeScript tiplerini üret

```bash
# Supabase yerel çalışırken
pnpm db:types

# ya da doğrudan
supabase gen types typescript --local > types/database.types.ts
```

Bu komutu şema değişikliklerinde tekrarla.

---

## 8. Next.js middleware — auth session

`middleware.ts` (proje kökünde):

```typescript
import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll() },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()

  // Dashboard rotaları için auth kontrolü
  if (
    !user &&
    !request.nextUrl.pathname.startsWith('/login') &&
    !request.nextUrl.pathname.startsWith('/register') &&
    !request.nextUrl.pathname.startsWith('/auth')
  ) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
```

---

## 9. Supabase istemcilerini oluştur

**`lib/supabase/client.ts`** — Browser (Client Components):
```typescript
import { createBrowserClient } from '@supabase/ssr'
import type { Database } from '@/types/database.types'

export function createClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  )
}
```

**`lib/supabase/server.ts`** — Server Components / Actions:
```typescript
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import type { Database } from '@/types/database.types'

export async function createClient() {
  const cookieStore = await cookies()
  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll() },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {}
        },
      },
    }
  )
}
```

**`lib/supabase/admin.ts`** — Service Role (sadece Server Actions / API Routes):
```typescript
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database.types'

export const adminClient = createSupabaseClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)
```

---

## 10. Geliştirme sunucusunu başlat

```bash
pnpm dev
```

Uygulama `http://localhost:3000` adresinde çalışıyor olacak.
Supabase Studio: `http://localhost:54323`

---

## Kütüphane referansı

| Kütüphane | Versiyon | Kullanım |
|-----------|----------|----------|
| `next` | 15 | App Router, Server Actions, middleware |
| `@supabase/supabase-js` | 2.x | Veritabanı, Auth, Realtime, Storage |
| `@supabase/ssr` | 0.5 | Cookie tabanlı session yönetimi |
| `tailwindcss` | 3.x | Utility-first CSS |
| `shadcn/ui` (Radix) | latest | Erişilebilir UI bileşenleri |
| `lucide-react` | 0.462 | 1000+ ikon (tree-shakeable) |
| `recharts` | 2.x | Harcama grafikleri, pasta/çubuk/çizgi |
| `react-hook-form` | 7.x | Form state yönetimi |
| `zod` | 3.x | Şema validasyonu (form + server) |
| `zustand` | 5.x | Client state (aktif bütçe, UI) |
| `@tanstack/react-table` | 8.x | İşlem tablosu, sıralama, filtreleme |
| `date-fns` | 4.x | Tarih formatlama ve manipülasyon |
| `react-day-picker` | 9.x | Tarih seçici (date-fns entegrasyonu) |
| `sonner` | 1.x | Toast bildirimleri |
| `next-themes` | 0.4 | Dark/light mode |
| `swr` | 2.x | Client-side data fetching + cache |
| `numeral` | 2.x | Para birimi formatlama |

---

## Faydalı komutlar

```bash
# Yerel Supabase'i durdur
supabase stop

# Migration oluştur
supabase migration new add_notifications

# Production'a deploy et
supabase db push

# Edge Function'ı yerel test et
supabase functions serve process-recurring

# Edge Function'ı deploy et
supabase functions deploy process-recurring

# Tip üretimini izle (değişikliklerde otomatik)
supabase gen types typescript --local --watch > types/database.types.ts
```

---

## Önerilen VS Code eklentileri

- **Tailwind CSS IntelliSense** — sınıf önerileri
- **Supabase** (resmi) — Studio entegrasyonu
- **Prettier** — kod formatlama
- **ESLint** — lint
- **Error Lens** — satır içi hata gösterimi
